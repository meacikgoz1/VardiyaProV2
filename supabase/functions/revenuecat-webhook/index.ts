// Supabase Edge Function (Deno): revenuecat-webhook
// Listens to RevenueCat server-to-server webhook events and updates public.profiles.plan_tier.
// Security:
//  - Verifies shared Authorization header against Deno.env.get('REVENUECAT_WEBHOOK_AUTH').
//  - Uses SUPABASE_SERVICE_ROLE_KEY strictly on the server (never in frontend).

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

interface RevenueCatEvent {
  type?: string;
  app_user_id?: string;
  entitlement_ids?: string[] | null;
  product_id?: string | null;
}

interface RevenueCatWebhookPayload {
  api_version?: string;
  event?: RevenueCatEvent;
}

const GRANT_EVENTS = new Set([
  'INITIAL_PURCHASE',
  'RENEWAL',
  'NON_RENEWING_PURCHASE',
  'PRODUCT_CHANGE',
  'UNCANCELLATION',
  'TRANSFER',
]);

const REVOKE_EVENTS = new Set(['EXPIRATION', 'BILLING_ISSUE', 'SUBSCRIPTION_PAUSED']);

function resolveTierFromEvent(ev: RevenueCatEvent): 'free' | 'pro' | 'team' | null {
  const type = (ev.type ?? '').toUpperCase();
  if (REVOKE_EVENTS.has(type)) return 'free';
  if (!GRANT_EVENTS.has(type)) return null;

  const entitlements = (ev.entitlement_ids ?? []).map((e) => e.toLowerCase());
  const product = (ev.product_id ?? '').toLowerCase();

  if (entitlements.includes('team') || product.includes('team')) return 'team';
  if (entitlements.includes('pro') || product.includes('pro') || product.includes('lifetime')) return 'pro';
  return 'pro';
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return json({ error: 'method_not_allowed' }, 405);
  }

  const expectedAuth = Deno.env.get('REVENUECAT_WEBHOOK_AUTH') ?? '';
  const incomingAuth = req.headers.get('Authorization') ?? '';

  if (!expectedAuth) {
    return json({ error: 'server_misconfigured', message: 'REVENUECAT_WEBHOOK_AUTH is not set.' }, 500);
  }
  if (incomingAuth !== expectedAuth && incomingAuth !== `Bearer ${expectedAuth}`) {
    return json({ error: 'unauthorized' }, 401);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!supabaseUrl || !serviceRoleKey) {
    return json({ error: 'server_misconfigured', message: 'Supabase service credentials missing.' }, 500);
  }

  let payload: RevenueCatWebhookPayload;
  try {
    payload = (await req.json()) as RevenueCatWebhookPayload;
  } catch {
    return json({ error: 'invalid_json' }, 400);
  }

  const ev = payload.event;
  if (!ev || !ev.app_user_id) {
    return json({ error: 'invalid_event', message: 'Missing event.app_user_id' }, 400);
  }

  const nextTier = resolveTierFromEvent(ev);
  if (!nextTier) {
    return json({ ok: true, ignored: true, eventType: ev.type ?? 'UNKNOWN' }, 200);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { error } = await admin
    .from('profiles')
    .update({
      plan_tier: nextTier,
      updated_at: new Date().toISOString(),
    })
    .eq('id', ev.app_user_id);

  if (error) {
    return json({ error: 'db_update_failed', message: error.message }, 500);
  }

  return json({ ok: true, userId: ev.app_user_id, planTier: nextTier, eventType: ev.type }, 200);
});
