import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, type Session, type SupabaseClient, type User } from '@supabase/supabase-js';
import { Platform } from 'react-native';

/**
 * Supabase istemci yapılandırması.
 * GÜVENLİK: Yalnızca anon (publishable) anahtar kullanılır; service_role veya GEMINI_API_KEY
 * asla frontend kodunda yer almaz.
 */
const SUPABASE_URL = (process.env.EXPO_PUBLIC_SUPABASE_URL ?? '').trim();
const SUPABASE_ANON_KEY = (process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '').trim();

export const isSupabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

let clientInstance: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient | null {
  if (!isSupabaseConfigured) return null;
  if (!clientInstance) {
    clientInstance = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: Platform.OS === 'web',
        ...(Platform.OS !== 'web' ? { storage: AsyncStorage } : {}),
      },
    });
  }
  return clientInstance;
}

export const supabase: SupabaseClient | null = getSupabaseClient();

export async function getCurrentSupabaseSession(): Promise<Session | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  const { data, error } = await client.auth.getSession();
  if (error) return null;
  return data.session;
}

export async function getCurrentSupabaseUser(): Promise<User | null> {
  const session = await getCurrentSupabaseSession();
  return session?.user ?? null;
}

export async function signInWithGoogleOAuth(): Promise<void> {
  const client = getSupabaseClient();
  if (!client) {
    throw new Error('Supabase yapılandırılmamış.');
  }
  const redirectTo =
    Platform.OS === 'web' && typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}`
      : 'vardiyapro://ayarlar';

  const { error } = await client.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo,
      queryParams: {
        access_type: 'offline',
        prompt: 'consent',
      },
    },
  });
  if (error) throw error;
}

export async function signOutSupabase(): Promise<void> {
  const client = getSupabaseClient();
  if (!client) return;
  const { error } = await client.auth.signOut();
  if (error) throw error;
}
