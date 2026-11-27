/**
 * Uygulamanın CP-SAT servisi. Adres iki yerden gelir:
 *  - derlemeye gömülü `EXPO_PUBLIC_SOLVER_URL` (herkese açık değer; gizli anahtar değildir),
 *  - Ayarlar'dan bu cihaza yazılan adres (varsa o geçerlidir; ör. kendi bilgisayarın, sonra bulut sunucusu).
 * İkisi de boşsa her oluşturma telefon motoruyla yapılır ve "çevrimdışı" etiketi taşır.
 *
 * GÜVENLİK: kullanıcının Supabase oturum belirteci yalnız derlemeye gömülü adrese gönderilir; elle
 * yazılan bir adrese hiçbir kimlik bilgisi gitmez (gövde zaten adsızdır).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createSolverService, normalizeSolverUrl, type SolverService } from '../engines/cpsat/client';
import { getCurrentSupabaseSession } from '../lib/supabase';

export const SOLVER_STORAGE_KEY = 'vardiyapro:v3:device:solverUrl';
export const BUILT_IN_URL = normalizeSolverUrl(process.env.EXPO_PUBLIC_SOLVER_URL);

interface SolverStore {
  loaded: boolean;
  /** Ayarlar'dan yazılan adres; '' = derlemedeki adres */
  custom: string;
  load: () => Promise<void>;
  /** Geçersiz adres kaydedilmez (false döner); boş metin varsayılana döndürür */
  save: (raw: string) => Promise<boolean>;
}

export const useSolver = create<SolverStore>((set, get) => ({
  loaded: false,
  custom: '',
  load: async () => {
    if (get().loaded) return;
    let raw: string | null = null;
    try {
      raw = await AsyncStorage.getItem(SOLVER_STORAGE_KEY);
    } catch {
      raw = null;
    }
    if (!get().loaded) set({ loaded: true, custom: normalizeSolverUrl(raw ?? undefined) });
  },
  save: async (raw) => {
    const url = normalizeSolverUrl(raw);
    if (raw.trim() && !url) return false;
    const custom = url === BUILT_IN_URL ? '' : url;
    set({ custom, loaded: true });
    try {
      if (custom) await AsyncStorage.setItem(SOLVER_STORAGE_KEY, custom);
      else await AsyncStorage.removeItem(SOLVER_STORAGE_KEY);
    } catch {
      // Kaydedilemezse oturum boyunca bellekte kalır
    }
    return true;
  },
}));

export const solverUrl = (custom: string) => custom || BUILT_IN_URL;

const services = new Map<string, SolverService>();

export function serviceFor(url: string): SolverService | undefined {
  if (!url) return undefined;
  let service = services.get(url);
  if (!service) {
    service = createSolverService(url, url === BUILT_IN_URL ? { getToken: async () => (await getCurrentSupabaseSession())?.access_token ?? null } : {});
    services.set(url, service);
  }
  return service;
}

/** Ekranlar için: adres değişince yeni servis */
export function useSolverService(): SolverService | undefined {
  return serviceFor(useSolver((s) => solverUrl(s.custom)));
}

/** Oluşturma için: kayıtlı adres yüklendikten sonra */
export async function currentSolverService(): Promise<SolverService | undefined> {
  await useSolver.getState().load();
  return serviceFor(solverUrl(useSolver.getState().custom));
}

/** "Bağlantıyı sına": adres yanıt veriyor mu? (süre ms, ulaşılamıyorsa null) */
export async function checkSolver(raw: string, timeoutMs = 5000): Promise<number | null> {
  const url = normalizeSolverUrl(raw);
  if (!url) return null;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  const started = Date.now();
  try {
    const res = await fetch(`${url}/health`, { signal: ctl.signal });
    if (!res.ok) return null;
    const body = (await res.json()) as { status?: string };
    return body?.status === 'ok' ? Date.now() - started : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
