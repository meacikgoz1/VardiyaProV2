/**
 * Bulut bağlantısı (Faz 4): oturum, bağlantı durumu, arka plan eşitleme, yayınlama ve paylaşım linkleri.
 * Giriş isteğe bağlıdır; yapılandırma yoksa veya oturum açılmamışsa uygulama tamamen yerel çalışır.
 *
 * Eşitleme mantığı saf `src/cloud/engine.ts` içinde; burada yalnızca zamanlama ve yerel depoya uygulama var.
 * Yerel depoya uygulama `repository.importBackup` ile yapılır (dinleyiciler → appStore güncellenir).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Session } from '@supabase/supabase-js';
import { Platform } from 'react-native';
import { create } from 'zustand';
import { connect, setPublished, sync, type CloudLink, type SyncOutcome } from '../cloud/engine';
import { newUuid, supabaseRemote } from '../cloud/remote';
import { repository } from '../data';
import { getSupabaseClient, isSupabaseConfigured } from '../lib/supabase';

const K_LINK = 'vardiyapro:v3:cloudLink';
const K_PRE_BACKUP = 'vardiyapro:v3:preCloudBackup';
const SYNC_DELAY_MS = 1500;

export type CloudStatus = 'off' | 'signedOut' | 'idle' | 'syncing' | 'error';

export interface ShareLink {
  id: string;
  token: string;
  created_at: string;
  revoked_at: string | null;
}

interface CloudStore {
  configured: boolean;
  status: CloudStatus;
  email: string | null;
  link: CloudLink | null;
  lastError: string | null;
  /** Son eşitlemede sunucu sürümü kazanan aylar (bildirim için) */
  conflicts: string[];
  init: () => void;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  syncNow: () => Promise<SyncOutcome | null>;
  setMonthPublished: (monthId: string, published: boolean) => Promise<'ok' | 'conflict' | 'missing' | 'error'>;
  listShareLinks: (monthId: string) => Promise<ShareLink[]>;
  createShareLink: (monthId: string) => Promise<ShareLink | null>;
  revokeShareLink: (id: string) => Promise<boolean>;
}

let timer: ReturnType<typeof setTimeout> | null = null;
let running: Promise<SyncOutcome | null> | null = null;
let again = false;
let started = false;

async function saveLink(link: CloudLink | null) {
  try {
    if (link) await AsyncStorage.setItem(K_LINK, JSON.stringify(link));
    else await AsyncStorage.removeItem(K_LINK);
  } catch {
    /* depolama dolu: bir sonraki eşitlemede yeniden kurulur */
  }
}

async function loadLink(): Promise<CloudLink | null> {
  try {
    const raw = await AsyncStorage.getItem(K_LINK);
    const v = raw ? (JSON.parse(raw) as CloudLink) : null;
    return v && typeof v.unitId === 'string' && typeof v.userId === 'string' ? v : null;
  } catch {
    return null;
  }
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export const useCloud = create<CloudStore>((set, get) => {
  const apply = async (out: SyncOutcome) => {
    if (out.local) await repository.importBackup(out.local);
    await saveLink(out.link);
    set({ link: out.link, conflicts: out.conflicts, status: 'idle', lastError: null });
  };

  const runSync = async (session: Session): Promise<SyncOutcome | null> => {
    const db = getSupabaseClient();
    if (!db) return null;
    const remote = supabaseRemote(db);
    set({ status: 'syncing' });
    try {
      const local = await repository.exportBackup();
      let link = get().link;
      if (link && link.userId !== session.user.id) link = null;
      let out: SyncOutcome;
      if (!link) {
        out = await connect(remote, session.user.id, local, newUuid);
        // Sunucu verisi yereli değiştirecekse önce yerel yedek alınır
        if (out.local) await AsyncStorage.setItem(K_PRE_BACKUP, JSON.stringify(local)).catch(() => {});
      } else out = await sync(remote, link, local, newUuid);
      await apply(out);
      return out;
    } catch (e) {
      set({ status: 'error', lastError: errText(e) });
      return null;
    }
  };

  const currentSession = async (): Promise<Session | null> => {
    const db = getSupabaseClient();
    if (!db) return null;
    const { data } = await db.auth.getSession();
    return data.session;
  };

  const syncNow = async (): Promise<SyncOutcome | null> => {
    if (running) {
      again = true;
      return running;
    }
    const session = await currentSession();
    if (!session) {
      set({ status: isSupabaseConfigured ? 'signedOut' : 'off' });
      return null;
    }
    running = runSync(session);
    try {
      return await running;
    } finally {
      running = null;
      if (again) {
        again = false;
        requestCloudSync();
      }
    }
  };

  return {
    configured: isSupabaseConfigured,
    status: isSupabaseConfigured ? 'signedOut' : 'off',
    email: null,
    link: null,
    lastError: null,
    conflicts: [],

    init: () => {
      if (started || !isSupabaseConfigured) return;
      started = true;
      const db = getSupabaseClient();
      if (!db) return;
      void loadLink().then((link) => set({ link }));
      db.auth.onAuthStateChange((event, session) => {
        if (!session) {
          set({ email: null, status: 'signedOut' });
          return;
        }
        set({ email: session.user.email ?? null, ...(get().status === 'signedOut' ? { status: 'idle' as const } : {}) });
        if (event === 'INITIAL_SESSION' || event === 'SIGNED_IN') requestCloudSync(0);
      });
    },

    signIn: async () => {
      const db = getSupabaseClient();
      if (!db) return;
      const redirectTo = Platform.OS === 'web' && typeof window !== 'undefined' ? `${window.location.origin}/ayarlar` : 'vardiyapro://ayarlar';
      const { error } = await db.auth.signInWithOAuth({ provider: 'google', options: { redirectTo } });
      if (error) set({ status: 'error', lastError: error.message });
    },

    signOut: async () => {
      const db = getSupabaseClient();
      if (!db) return;
      await db.auth.signOut();
      // Yerel veri cihazda kalır; bağlantı bilgisi silinir (başka hesapla karışmasın)
      await saveLink(null);
      set({ link: null, email: null, status: 'signedOut' });
    },

    syncNow,

    setMonthPublished: async (monthId, published) => {
      const db = getSupabaseClient();
      if (!db) return 'error';
      // Önce güncel hâl gönderilir (ay sunucuda yoksa oluşturulur)
      const out = await syncNow();
      const link = out?.link ?? get().link;
      if (!link) return 'error';
      try {
        const r = await setPublished(supabaseRemote(db), link, monthId, published);
        if (typeof r === 'string') return r;
        await saveLink(r);
        set({ link: r });
        return 'ok';
      } catch (e) {
        set({ lastError: errText(e) });
        return 'error';
      }
    },

    listShareLinks: async (monthId) => {
      const db = getSupabaseClient();
      const s = get().link?.schedules[monthId];
      if (!db || !s) return [];
      const { data, error } = await db
        .from('share_links')
        .select('id, token, created_at, revoked_at')
        .eq('schedule_id', s.id)
        .is('revoked_at', null)
        .order('created_at', { ascending: false });
      if (error) {
        set({ lastError: error.message });
        return [];
      }
      return (data ?? []) as ShareLink[];
    },

    createShareLink: async (monthId) => {
      const db = getSupabaseClient();
      const link = get().link;
      const s = link?.schedules[monthId];
      if (!db || !link || !s) return null;
      // Token sunucuda üretilir (share_links_guard); okuma yöneticiye açık olduğundan returning çalışır
      const { data, error } = await db
        .from('share_links')
        .insert({ unit_id: link.unitId, schedule_id: s.id })
        .select('id, token, created_at, revoked_at')
        .single();
      if (error) {
        set({ lastError: error.message });
        return null;
      }
      return data as ShareLink;
    },

    revokeShareLink: async (id) => {
      const db = getSupabaseClient();
      if (!db) return false;
      const { error } = await db.from('share_links').update({ revoked_at: new Date().toISOString() }).eq('id', id);
      if (error) set({ lastError: error.message });
      return !error;
    },
  };
});

/** Yerel değişiklikten sonra çağrılır; kısa bir gecikmeyle tek eşitleme çalıştırır. */
export function requestCloudSync(delay = SYNC_DELAY_MS): void {
  const { status, configured } = useCloud.getState();
  if (!configured || status === 'off' || status === 'signedOut') return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void useCloud.getState().syncNow();
  }, delay);
}

/** Herkese açık salt-okunur çizelge adresi. */
export function shareUrl(token: string): string {
  const base =
    Platform.OS === 'web' && typeof window !== 'undefined'
      ? window.location.origin
      : (process.env.EXPO_PUBLIC_SITE_URL ?? '').trim().replace(/\/$/, '');
  return `${base}/share/${token}`;
}
