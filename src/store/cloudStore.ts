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
import { connect, reconcileMidSync, setPublished, sync, type CloudLink, type SyncOutcome } from '../cloud/engine';
import type { BackupFile } from '../data/repository';
import { newUuid, supabaseRemote } from '../cloud/remote';
import * as req from '../cloud/requests';
import { EMPTY_INBOX, type Inbox } from '../cloud/requests';
import { repository } from '../data';
import { t as tr } from '../i18n';
import { getSupabaseClient, isSupabaseConfigured } from '../lib/supabase';

const K_LINK = 'vardiyapro:v3:cloudLink';
const K_PRE_BACKUP = 'vardiyapro:v3:preCloudBackup';
/** Sunucu sürümü kazandığında ezilen yerel ayların son hâli (elle kurtarma için) */
const K_CONFLICT_BACKUP = 'vardiyapro:v3:conflictBackup';
const SYNC_DELAY_MS = 1500;

/** noUnit: giriş yapıldı ama kullanıcı henüz bir birime bağlı değil (oluştur veya davetle katıl). */
export type CloudStatus = 'off' | 'signedOut' | 'noUnit' | 'idle' | 'syncing' | 'error';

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
  /** Açık talepler (yönetici: onay bekleyenler; personel: kendisine gelen/kendi açtığı) */
  inbox: Inbox;
  /** Davet koduyla katılma isteği yönetici onayı bekliyor (noUnit durumunda) */
  joinPending: boolean;
  /** Kayıtlı bulut bağlantısı okundu mu (okunana kadar personel/yönetici ayrımı bilinmez) */
  linkLoaded: boolean;
  init: () => void;
  /** Bu cihazdaki ekiple yeni birim kurar (yönetici olur) */
  createUnit: () => Promise<void>;
  /** Davet koduyla katılma isteği; yönetici onaylayınca birim açılır */
  joinUnit: (code: string, displayName: string) => Promise<'ok' | 'already' | 'invalid' | 'error'>;
  /** Talep işlemleri; başarılıysa eşitleme ve kutu yenilemesi yapılır */
  act: (fn: (db: NonNullable<ReturnType<typeof getSupabaseClient>>) => Promise<unknown>) => Promise<boolean>;
  /** OAuth ile giriş (Google / Apple); hesap yoksa otomatik oluşur */
  signIn: (provider?: 'google' | 'apple') => Promise<void>;
  /** E-postaya tek kullanımlık giriş bağlantısı gönderir */
  signInWithEmail: (email: string) => Promise<'sent' | 'error'>;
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
let wantCreate = false;

const authRedirect = () =>
  Platform.OS === 'web' && typeof window !== 'undefined' ? `${window.location.origin}/ayarlar` : 'vardiyapro://ayarlar';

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

/** Kullanıcıya gösterilecek hata metni (ham Postgres/ağ mesajı yerine). */
function errText(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  const code = (e as { code?: string } | null)?.code;
  if (/fetch|network|timeout/i.test(msg)) return tr('v3.cloud.errOffline');
  if (code === '42501' || /row-level security|not permitted/i.test(msg)) return tr('v3.cloud.errDenied');
  if (code === '40001' || /changed since/i.test(msg)) return tr('v3.cloud.errChanged');
  if (code === '22023') return tr('v3.cloud.errInvalid');
  return tr('v3.cloud.errGeneric');
}

/** Birim adı boşsa dile göre varsayılan ad (sunucuya Türkçe sabit gitmesin). */
function withUnitName(b: BackupFile): BackupFile {
  if (!b.settings || b.settings.unitName.trim()) return b;
  return { ...b, settings: { ...b.settings, unitName: tr('v3.today.unitFallback') } };
}

export const useCloud = create<CloudStore>((set, get) => {
  /**
   * Sonucu yerele uygular. Eşitleme sürerken kullanıcı kaydettiyse yeni yerel değişiklik ezilmez
   * (`reconcileMidSync`), bir tur daha eşitlenir.
   */
  const apply = async (out: SyncOutcome, snapshot: BackupFile, before: CloudLink | null) => {
    const current = out.local ? await repository.exportBackup() : snapshot;
    const r = reconcileMidSync(snapshot, current, out, before);
    if (out.conflicts.length) {
      const lost = snapshot.monthPlans.filter((p) => out.conflicts.includes(p.id));
      await AsyncStorage.setItem(K_CONFLICT_BACKUP, JSON.stringify({ at: new Date().toISOString(), monthPlans: lost })).catch(() => {});
    }
    if (r.local) await repository.importBackup(r.local);
    // Yönetici başka cihazın yazdığı ayı aldıysa, yeniden hesaplanan dinlenme günleri hemen geri gönderilir
    if (r.rerun || (out.pulled > 0 && out.link.role === 'manager')) again = true;
    await saveLink(r.link);
    set({ link: r.link, conflicts: out.conflicts, status: 'idle', lastError: null });
  };

  const runSync = async (session: Session): Promise<SyncOutcome | null> => {
    const db = getSupabaseClient();
    if (!db) return null;
    const remote = supabaseRemote(db);
    set({ status: 'syncing' });
    try {
      const local = withUnitName(await repository.exportBackup());
      let link = get().link;
      if (link && link.userId !== session.user.id) link = null;
      let out: SyncOutcome;
      if (!link) {
        // Birim yalnızca açık 'birim kur' isteğiyle açılır (personel yanlışlıkla yönetici olmasın)
        const create = wantCreate;
        wantCreate = false;
        const c = await connect(remote, session.user.id, local, newUuid, create);
        if (c === 'no_unit') {
          const pending = await req.myPendingJoin(db, session.user.id).catch(() => false);
          set({ status: 'noUnit', joinPending: pending, link: null, inbox: EMPTY_INBOX });
          return null;
        }
        out = c;
        // Sunucu verisi yereli değiştirecekse önce yerel yedek alınır
        if (out.local) await AsyncStorage.setItem(K_PRE_BACKUP, JSON.stringify(local)).catch(() => {});
      } else out = await sync(remote, link, local, newUuid);
      await apply(out, local, link);
      const inbox = await req.loadInbox(db, out.link.unitId, out.link.role === 'manager').catch(() => get().inbox);
      set({ inbox, joinPending: false });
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
    linkLoaded: !isSupabaseConfigured,
    status: isSupabaseConfigured ? 'signedOut' : 'off',
    email: null,
    link: null,
    lastError: null,
    conflicts: [],
    inbox: EMPTY_INBOX,
    joinPending: false,

    createUnit: async () => {
      wantCreate = true;
      await syncNow();
    },

    joinUnit: async (code, displayName) => {
      const db = getSupabaseClient();
      if (!db) return 'error';
      try {
        const r = await req.requestJoin(db, code.trim(), displayName.trim());
        if (!r) return 'error';
        if (r.status === 'already_member') {
          await syncNow();
          return 'already';
        }
        set({ joinPending: true });
        return 'ok';
      } catch (e) {
        const code_ = (e as { code?: string }).code;
        if (code_ === '22023') return 'invalid';
        set({ lastError: errText(e) });
        return 'error';
      }
    },

    act: async (fn) => {
      const db = getSupabaseClient();
      if (!db) return false;
      // Önce bekleyen yerel değişiklikler gönderilir; aksi hâlde işlemden sonraki gönderim sunucuda
      // yeni onaylanan izni yerelde yok sayıp silebilirdi.
      await syncNow();
      try {
        await fn(db);
      } catch (e) {
        set({ lastError: errText(e) });
        return false;
      }
      await syncNow();
      return true;
    },

    init: () => {
      if (started || !isSupabaseConfigured) return;
      started = true;
      const db = getSupabaseClient();
      if (!db) {
        set({ linkLoaded: true });
        return;
      }
      // Bağlantı bilgisi okunmadan eşitleme başlamaz: aksi hâlde ilk bağlanma sanılıp sunucu
      // verisi çevrimdışı yapılmış yerel değişikliklerin üzerine yazılırdı.
      void loadLink().then((link) => {
        set({ link, linkLoaded: true });
        db.auth.onAuthStateChange((event, session) => {
        if (!session) {
          set({ email: null, status: 'signedOut' });
          return;
        }
        set({ email: session.user.email ?? null, ...(get().status === 'signedOut' ? { status: 'idle' as const } : {}) });
        if (event === 'INITIAL_SESSION' || event === 'SIGNED_IN') requestCloudSync(0);
        });
      });
    },

    signIn: async (provider = 'google') => {
      const db = getSupabaseClient();
      if (!db) return;
      const { error } = await db.auth.signInWithOAuth({ provider, options: { redirectTo: authRedirect() } });
      if (error) set({ status: 'error', lastError: error.message });
    },

    signInWithEmail: async (email) => {
      const db = getSupabaseClient();
      if (!db) return 'error';
      const { error } = await db.auth.signInWithOtp({ email: email.trim(), options: { emailRedirectTo: authRedirect(), shouldCreateUser: true } });
      if (error) {
        set({ lastError: error.message });
        return 'error';
      }
      return 'sent';
    },

    signOut: async () => {
      const db = getSupabaseClient();
      if (!db) return;
      await db.auth.signOut();
      // Yerel veri cihazda kalır; bağlantı bilgisi silinir (başka hesapla karışmasın)
      await saveLink(null);
      set({ link: null, email: null, status: 'signedOut', inbox: EMPTY_INBOX, joinPending: false });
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
  if (!configured || status === 'off' || status === 'signedOut' || status === 'noUnit') return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void useCloud.getState().syncNow();
  }, delay);
}

/** Herkese açık salt-okunur çizelge adresi; native'de site adresi ayarlı değilse null. */
export function shareUrl(token: string): string | null {
  const base =
    Platform.OS === 'web' && typeof window !== 'undefined'
      ? window.location.origin
      : (process.env.EXPO_PUBLIC_SITE_URL ?? '').trim().replace(/\/$/, '');
  return /^https?:\/\//.test(base) ? `${base}/share/${token}` : null;
}

/** Personel / izleyici cihazı: veri yöneticiden gelir, yerel düzenleme kapalı. */
export const useReadOnly = (): boolean => useCloud((s) => !!s.link && s.link.role !== 'manager');
