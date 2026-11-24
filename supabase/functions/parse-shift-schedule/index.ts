// Supabase Edge Function (Deno): parse-shift-schedule
// Security:
//  - Verifies JWT using supabase.auth.getUser() (never getSession()).
//  - Enforces free-tier monthly quota (profiles.plan_tier === 'free' -> 1 scan/month -> 402).
//  - Reads GEMINI_API_KEY exclusively from Deno.env.get().
//  - Enforces max 5MB payload limit (413) and strict CORS headers.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const MAX_BYTES = 5 * 1024 * 1024; // 5 MB
const GEMINI_MODEL = 'gemini-2.5-flash';

const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

interface ParseRequestBody {
  kind: 'file' | 'excel_text';
  mimeType?: string;
  fileName?: string;
  /** Base64 encoded image (JPG/PNG/WEBP) or PDF */
  base64Data?: string;
  /** Extracted tabular text from XLSX */
  excelText?: string;
  hintMonth?: number;
  hintYear?: number;
}

interface ParsedShiftItem {
  date: string;
  shiftType: string;
  hours: number;
  rawLabel: string;
}

interface ParsedScheduleResponse {
  detectedNames: string[];
  month: number;
  year: number;
  schedulesByPerson: Record<string, ParsedShiftItem[]>;
}

const ALLOWED_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);

function estimateBase64Bytes(b64: string): number {
  const cleaned = b64.replace(/\s+/g, '');
  const padding = cleaned.endsWith('==') ? 2 : cleaned.endsWith('=') ? 1 : 0;
  return Math.floor((cleaned.length * 3) / 4) - padding;
}

function buildSystemPrompt(hintMonth?: number, hintYear?: number): string {
  const hint =
    hintMonth && hintYear
      ? `If month/year is ambiguous, default to year=${hintYear}, month=${hintMonth}.`
      : 'Detect month and year from the document header.';

  return [
    'You are an expert hospital, security, and shift-schedule table parser.',
    'Extract EVERY person listed in the schedule and all of their shifts for the month.',
    hint,
    'Return ONLY valid JSON with the exact structure:',
    '{',
    '  "detectedNames": ["FULL NAME 1", "FULL NAME 2"],',
    '  "month": 11,',
    '  "year": 2026,',
    '  "schedulesByPerson": {',
    '    "FULL NAME 1": [',
    '      { "date": "YYYY-MM-DD", "shiftType": "24h" | "day" | "evening" | "night" | "on_call" | "leave" | "off", "hours": 24, "rawLabel": "N" }',
    '    ]',
    '  }',
    '}',
    'Mapping rules:',
    '- 24h duty (N, NÖBET, 24, 08:30-08:30) -> shiftType: "24h", hours: 24',
    '- Day shift (M, MESAİ, G, 08-16, 08-20) -> shiftType: "day", hours: 8 or 12',
    '- Evening shift (A, 16-00) -> shiftType: "evening", hours: 8',
    '- Night shift (GECE, 16-08, 20-08, 00-08) -> shiftType: "night", hours: 8, 12, or 16',
    '- On-call (İCAP, IC) -> shiftType: "on_call", hours: 16',
    '- Annual leave / sick leave (Yİ, İZİN, R, RAPOR) -> shiftType: "leave", hours: 0',
    '- Omit empty/rest/off days unless explicitly needed.',
    '- Output strictly JSON without markdown fences or commentary.',
  ].join('\n');
}

function sanitizeParsedResult(raw: unknown, fallbackMonth: number, fallbackYear: number): ParsedScheduleResponse {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const month = typeof obj.month === 'number' && obj.month >= 1 && obj.month <= 12 ? obj.month : fallbackMonth;
  const year = typeof obj.year === 'number' && obj.year >= 2020 && obj.year <= 2040 ? obj.year : fallbackYear;

  const schedulesRaw =
    obj.schedulesByPerson && typeof obj.schedulesByPerson === 'object'
      ? (obj.schedulesByPerson as Record<string, unknown>)
      : {};

  const schedulesByPerson: Record<string, ParsedShiftItem[]> = {};
  const nameSet = new Set<string>();

  if (Array.isArray(obj.detectedNames)) {
    for (const n of obj.detectedNames) {
      if (typeof n === 'string' && n.trim()) nameSet.add(n.trim());
    }
  }

  for (const [person, items] of Object.entries(schedulesRaw)) {
    const cleanName = person.trim();
    if (!cleanName || !Array.isArray(items)) continue;
    nameSet.add(cleanName);
    const validItems: ParsedShiftItem[] = [];
    for (const entry of items) {
      if (!entry || typeof entry !== 'object') continue;
      const e = entry as Record<string, unknown>;
      const date = typeof e.date === 'string' ? e.date.trim() : '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
      const shiftType = typeof e.shiftType === 'string' ? e.shiftType.trim() : '24h';
      const hours = typeof e.hours === 'number' && Number.isFinite(e.hours) && e.hours >= 0 ? e.hours : 24;
      const rawLabel = typeof e.rawLabel === 'string' ? e.rawLabel.trim() : '';
      validItems.push({ date, shiftType, hours, rawLabel });
    }
    schedulesByPerson[cleanName] = validItems;
  }

  return {
    detectedNames: [...nameSet],
    month,
    year,
    schedulesByPerson,
  };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'method_not_allowed', message: 'Only POST is supported.' }, 405);
  }

  // 1. Authorization JWT kontrolü (KESİNLİKLE getUser() ile)
  const authHeader = req.headers.get('Authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return jsonResponse({ error: 'unauthorized', message: 'Missing or invalid Authorization header.' }, 401);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
  const geminiApiKey = Deno.env.get('GEMINI_API_KEY') ?? '';

  if (!supabaseUrl || !supabaseAnonKey) {
    return jsonResponse({ error: 'server_misconfigured', message: 'Supabase environment variables are missing.' }, 500);
  }
  if (!geminiApiKey) {
    return jsonResponse({ error: 'missing_gemini_key', message: 'GEMINI_API_KEY secret is not configured.' }, 500);
  }

  const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userData, error: userErr } = await supabase.auth.getUser();
  if (userErr || !userData?.user) {
    return jsonResponse({ error: 'unauthorized', message: 'Invalid or expired authentication token.' }, 401);
  }
  const user = userData.user;

  // 2. Payload boyut sınırı (max 5MB)
  const contentLength = Number(req.headers.get('content-length') ?? '0');
  if (contentLength > MAX_BYTES * 1.4) {
    return jsonResponse({ error: 'payload_too_large', message: 'File exceeds the 5MB limit.' }, 413);
  }

  let body: ParseRequestBody;
  try {
    body = (await req.json()) as ParseRequestBody;
  } catch {
    return jsonResponse({ error: 'invalid_json', message: 'Request body must be valid JSON.' }, 400);
  }

  if (body.kind === 'file') {
    if (!body.base64Data || !body.mimeType || !ALLOWED_MIMES.has(body.mimeType)) {
      return jsonResponse({ error: 'unsupported_file', message: 'Supported formats: JPG, PNG, WEBP, PDF.' }, 400);
    }
    const byteSize = estimateBase64Bytes(body.base64Data);
    if (byteSize > MAX_BYTES) {
      return jsonResponse({ error: 'payload_too_large', message: 'File exceeds the 5MB limit.' }, 413);
    }
  } else if (body.kind === 'excel_text') {
    if (!body.excelText || !body.excelText.trim()) {
      return jsonResponse({ error: 'empty_excel', message: 'Extracted Excel text is empty.' }, 400);
    }
    const byteSize = new TextEncoder().encode(body.excelText).length;
    if (byteSize > MAX_BYTES) {
      return jsonResponse({ error: 'payload_too_large', message: 'Excel text exceeds the 5MB limit.' }, 413);
    }
  } else {
    return jsonResponse({ error: 'invalid_kind', message: 'kind must be "file" or "excel_text".' }, 400);
  }

  // 3. Kota kontrolü (profiles.plan_tier & ai_scans_used_month)
  const { data: profile, error: profileErr } = await supabase
    .from('profiles')
    .select('plan_tier, ai_scans_used_month')
    .eq('id', user.id)
    .maybeSingle();

  if (profileErr) {
    return jsonResponse({ error: 'profile_error', message: profileErr.message }, 500);
  }

  const planTier = (profile?.plan_tier as string | undefined) ?? 'free';
  const scansUsed = typeof profile?.ai_scans_used_month === 'number' ? profile.ai_scans_used_month : 0;

  if (planTier === 'free' && scansUsed >= 1) {
    return jsonResponse(
      {
        error: 'quota_exceeded',
        code: 'AI_QUOTA_EXCEEDED',
        message: 'Free plan includes 1 AI schedule scan per month. Upgrade to Pro or Team for unlimited scans.',
        planTier,
        aiScansUsedMonth: scansUsed,
      },
      402,
    );
  }

  // 4. Gemini 2.5 Flash çağrısı
  const prompt = buildSystemPrompt(body.hintMonth, body.hintYear);
  const parts: Record<string, unknown>[] = [{ text: prompt }];

  if (body.kind === 'file' && body.base64Data && body.mimeType) {
    parts.push({
      inline_data: {
        mime_type: body.mimeType,
        data: body.base64Data,
      },
    });
  } else if (body.kind === 'excel_text' && body.excelText) {
    parts.push({
      text: `Extracted spreadsheet data (${body.fileName ?? 'schedule.xlsx'}):\n\n${body.excelText}`,
    });
  }

  const geminiEndpoint = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(geminiApiKey)}`;

  const geminiRes = await fetch(geminiEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
      },
    }),
  });

  if (!geminiRes.ok) {
    const errText = await geminiRes.text();
    return jsonResponse(
      { error: 'gemini_failed', message: `Gemini API returned ${geminiRes.status}`, details: errText.slice(0, 400) },
      502,
    );
  }

  const geminiJson = (await geminiRes.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
  };
  const rawText = geminiJson.candidates?.[0]?.content?.parts?.[0]?.text ?? '';

  let parsedRaw: unknown;
  try {
    const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
    parsedRaw = JSON.parse(cleaned);
  } catch {
    return jsonResponse({ error: 'invalid_ai_json', message: 'AI model did not return valid JSON.' }, 502);
  }

  const now = new Date();
  const result = sanitizeParsedResult(
    parsedRaw,
    body.hintMonth ?? now.getMonth() + 1,
    body.hintYear ?? now.getFullYear(),
  );

  // 5. Başarılı tarama sonrası kota sayacını güncelle
  if (profile) {
    await supabase
      .from('profiles')
      .update({ ai_scans_used_month: scansUsed + 1 })
      .eq('id', user.id);
  } else {
    await supabase.from('profiles').insert({
      id: user.id,
      full_name: (user.email ?? '').split('@')[0] ?? '',
      ai_scans_used_month: 1,
    });
  }

  return jsonResponse(result, 200);
});
