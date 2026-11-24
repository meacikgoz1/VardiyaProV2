import { getCurrentSupabaseSession, getSupabaseClient, isSupabaseConfigured } from '../../lib/supabase';
import { AiImportError, type AiImportPayload, type ParsedScheduleResponse } from './types';

/**
 * Supabase Edge Function (`parse-shift-schedule`) üzerinden AI çizelge ayrıştırma çağrısı.
 * GEMINI_API_KEY asla frontend'de yer almaz; JWT Authorization başlığı Supabase istemcisi tarafından eklenir.
 */
export async function invokeParseShiftSchedule(payload: AiImportPayload): Promise<ParsedScheduleResponse> {
  if (!isSupabaseConfigured) {
    throw new AiImportError('NOT_CONFIGURED', 'Supabase ortam değişkenleri yapılandırılmamış.');
  }
  const client = getSupabaseClient();
  const session = await getCurrentSupabaseSession();
  if (!client || !session?.access_token) {
    throw new AiImportError('NOT_SIGNED_IN', 'AI Liste Aktarıcı için önce Google ile giriş yapın.');
  }

  const { data, error } = await client.functions.invoke<ParsedScheduleResponse>('parse-shift-schedule', {
    body: payload,
  });

  if (error) {
    const ctx = (error as unknown as { context?: { status?: number } }).context;
    const status = ctx?.status;
    if (status === 402 || error.message.includes('AI_QUOTA_EXCEEDED') || error.message.includes('402')) {
      throw new AiImportError(
        'AI_QUOTA_EXCEEDED',
        'Ücretsiz planda aylık 1 AI tarama hakkınız doldu. Sınırsız tarama için Pro veya Team planına geçin.',
      );
    }
    if (status === 413 || error.message.includes('413')) {
      throw new AiImportError('FILE_TOO_LARGE', 'Dosya 5MB sınırını aşıyor.');
    }
    throw new AiImportError('PARSE_FAILED', error.message || 'AI çizelge ayrıştırma başarısız oldu.');
  }

  if (!data || !Array.isArray(data.detectedNames)) {
    throw new AiImportError('PARSE_FAILED', 'Sunucudan geçerli çizelge verisi dönmedi.');
  }

  return data;
}
