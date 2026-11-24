/**
 * Abonelik durumu (cihaz) ve paywall akışı. `requestAccess` izin verilirse hemen true döner; değilse
 * paywall'u açar ve kullanıcı abone olursa true, vazgeçerse false ile çözülür.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { repository } from '../../data';
import { useApp } from '../../store/appStore';
import { useCloud } from '../../store/cloudStore';
import { access, claimFreeMonth, inferFreeMonth, INITIAL_BILLING, type BillingState, type Moment, type Tier, type Verdict } from './policy';
import { createProvider, type Offer, type Provider } from './provider';

export const BILLING_KEY = 'vardiyapro:v3:device:billing';

interface PaywallRequest {
  /** browse: Ayarlar'dan paketlere göz atma (ödeme anı değil) */
  moment: Moment | 'browse';
  monthId: string;
  verdict: Exclude<Verdict, 'allowed'>;
}

interface BillingStore {
  loaded: boolean;
  state: BillingState;
  mode: Provider['mode'];
  offers: Offer[];
  paywall: PaywallRequest | null;
  busy: boolean;
  error: string | null;
  load: () => Promise<void>;
  requestAccess: (moment: Moment, monthId: string) => Promise<boolean>;
  /** Başarılı ilk oluşturmadan sonra çağrılır */
  markGenerated: (monthId: string) => Promise<void>;
  purchase: (offerId: string) => Promise<boolean>;
  restore: () => Promise<boolean>;
  closePaywall: () => void;
  browse: () => Promise<void>;
}

let provider: Provider | null = null;
let loading: Promise<void> | null = null;
/** Ücretsiz ay yalnızca gerçekten çizelgesi olan aylardan çıkarılır (çözülemeyen deneme sayılmaz). */
const HAS_SCHEDULE = new Set(['generated', 'edited']);
const prov = () => (provider ??= createProvider());
let pending: ((ok: boolean) => void) | null = null;

async function persist(s: BillingState) {
  try {
    await AsyncStorage.setItem(BILLING_KEY, JSON.stringify(s));
  } catch {
    // bellekte kalır
  }
}

export const useBilling = create<BillingStore>((set, get) => {
  const setState = async (s: BillingState) => {
    set({ state: s });
    await persist(s);
  };
  const applyTier = async (tier: Tier | null) => {
    if (tier == null) return;
    // Mağaza yalnızca ücretli yetkiyi bildirir; test modunda yerel durum korunur
    if (tier !== 'free' || get().mode === 'store') await setState({ ...get().state, tier });
  };
  const verdictFor = (moment: Moment, monthId: string): Verdict => {
    const link = useCloud.getState().link;
    const readOnly = !!link && link.role !== 'manager';
    const activeStaff = useApp.getState().staff.filter((s) => s.active).length;
    return access({ moment, monthId, readOnly, activeStaff, state: get().state });
  };
  /** Satın alma / geri yüklemeden sonra: paket ekibe yetmiyorsa paywall "daha büyük paket" ile açık kalır. */
  const settle = (): boolean => {
    const req = get().paywall;
    if (req && req.moment !== 'browse') {
      const v = verdictFor(req.moment, req.monthId);
      if (v !== 'allowed') {
        set({ paywall: { ...req, verdict: v }, busy: false });
        return false;
      }
    }
    finish(true);
    return true;
  };
  const finish = (ok: boolean) => {
    pending?.(ok);
    pending = null;
    set({ paywall: null, busy: false, error: null });
  };

  return {
    loaded: false,
    state: INITIAL_BILLING,
    mode: prov().mode,
    offers: [],
    paywall: null,
    busy: false,
    error: null,

    load: () => (loading ??= (async () => {
      let s = INITIAL_BILLING;
      try {
        const raw = await AsyncStorage.getItem(BILLING_KEY);
        if (raw) s = { ...INITIAL_BILLING, ...(JSON.parse(raw) as Partial<BillingState>) };
      } catch {
        s = INITIAL_BILLING;
      }
      const months = (await repository.listMonthPlans().catch(() => [])).filter((p) => HAS_SCHEDULE.has(p.status)).map((p) => p.id);
      const next = inferFreeMonth(s, months);
      set({ state: next });
      if (next !== s) await persist(next);
      try {
        // Karar vermeden önce mağazadaki güncel yetki beklenir (süresi dolan / başka cihazda alınan abonelik)
        await applyTier(await prov().currentTier());
        set({ offers: await prov().offers() });
      } catch {
        // Mağazaya ulaşılamazsa son bilinen durum geçerlidir
      }
      set({ loaded: true });
    })()),

    requestAccess: async (moment, monthId) => {
      await get().load();
      const verdict = verdictFor(moment, monthId);
      if (verdict === 'allowed') return true;
      pending?.(false);
      if (!get().offers.length) set({ offers: await prov().offers().catch(() => []) });
      set({ paywall: { moment, monthId, verdict }, error: null });
      return new Promise<boolean>((resolve) => {
        pending = resolve;
      });
    },

    markGenerated: async (monthId) => {
      const s = get().state;
      const next = claimFreeMonth(s, monthId);
      if (next !== s) await setState(next);
    },

    purchase: async (offerId) => {
      set({ busy: true, error: null });
      try {
        const tier = await prov().purchase(offerId);
        if (!tier || tier === 'free') {
          set({ busy: false });
          return false;
        }
        await setState({ ...get().state, tier });
        return settle();
      } catch (e) {
        // Kullanıcının iptali hata sayılmaz
        const cancelled = (e as { userCancelled?: boolean }).userCancelled;
        set({ busy: false, error: cancelled ? null : (e as Error).message });
        return false;
      }
    },

    restore: async () => {
      set({ busy: true, error: null });
      try {
        const tier = await prov().restore();
        if (tier && tier !== 'free') {
          await setState({ ...get().state, tier });
          return settle();
        }
      } catch (e) {
        set({ error: (e as Error).message });
      }
      set({ busy: false });
      return false;
    },

    closePaywall: () => finish(false),

    browse: async () => {
      await get().load();
      pending?.(false);
      pending = null;
      if (!get().offers.length) set({ offers: await prov().offers().catch(() => []) });
      const now = new Date();
      const id = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      set({ paywall: { moment: 'browse', monthId: id, verdict: 'needsPlan' }, error: null });
    },
  };
});
