/**
 * CP-SAT servisinin (ortools-service) HTTP istemcisi.
 * Gövdede ad, birim adı ya da kimlik yoktur (bkz. core/wire.ts). Uygulamada gizli anahtar tutulmaz:
 * servis oturum istiyorsa yalnız kullanıcının kendi Supabase erişim belirteci gönderilir.
 */
import type { StageKey } from '../../core/types';
import type { WireModel } from '../../core/wire';

export interface StageResult {
  key: StageKey;
  value: number | null;
  bound: number | null;
  /** bu adım ve önceki tüm adımlar kanıtlı en iyi */
  proven: boolean;
  ms: number;
}

export interface WireMetrics {
  gunAsiri: number;
  gunAsiriPeak: number;
  nobetRange: number;
  overtimeRangeMin: number;
  overtimeGroupRangeMin: number;
  shortTotal: number;
  shortDays: { day: number; want: number; got: number }[];
  longestGap: number;
  gapExcess: number;
  /** nöbet tutanlar arasındaki farkın sınırı aşan kısmı */
  overtimeCapExcessMin: number;
  /** nöbet tutabilen kişi başına hafta sonu nöbeti */
  weekendCounts: number[];
  /** eşitlik grubunda kişi başına yoğun hafta ve haftalık düzeni aşan hafta sayısı */
  heavyWeeks: number[];
  overWeeks: number[];
}

export type SolveResponse =
  | { ok: true; rows: string[]; stages: StageResult[]; order: StageKey[]; metrics: WireMetrics; ms: number; gunAsiriBase?: { value: number; proven: boolean }; gunAsiriBeforeWeekend?: { value: number; proven: boolean } }
  | { ok: false; reason: 'infeasible' | 'timeout'; nobetShortDays?: { day: number; need: number; available: number }[]; proven?: boolean; ms: number };

export interface Variant {
  id: string;
  model?: WireModel;
  order?: StageKey[];
  stopAfter?: StageKey;
}

export interface VariantResult {
  id: string;
  ok: boolean;
  metrics?: WireMetrics;
  stages?: StageResult[];
  gunAsiriBase?: { value: number; proven: boolean };
  gunAsiriBeforeWeekend?: { value: number; proven: boolean };
}

export interface SolverService {
  solve(req: { model: WireModel; timeMs: number; order?: StageKey[] }, signal?: AbortSignal): Promise<SolveResponse>;
  batch(req: { model: WireModel; variants: Variant[]; timeMs: number }, signal?: AbortSignal): Promise<VariantResult[]>;
}

/** Servis kullanılamadı: çağıran telefon motoruna döner. */
export class SolverUnavailable extends Error {
  constructor(public reason: 'unreachable' | 'timeout' | 'error') {
    super(`solver ${reason}`);
    this.name = 'SolverUnavailable';
  }
}

/** Ağ gecikmesi ve uyuyan sunucunun uyanması için tanınan ek süre */
const GRACE_MS = 8000;
/** Çözümden önceki "orada mısın?" denetimi: sunucu kapalıysa uzun süre beklenmeden telefon motoruna geçilir */
const PROBE_MS = 3000;

/** Yalnız https; geliştirme için yerel adreste http de olur. Boş ya da geçersizse '' */
export function normalizeSolverUrl(raw: string | undefined): string {
  const url = (raw ?? '').trim().replace(/\/+$/, '');
  return /^https:\/\/\S+$/.test(url) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/\S*)?$/.test(url) ? url : '';
}

export function createSolverService(
  url: string,
  opts: { getToken?: () => Promise<string | null>; fetchImpl?: typeof fetch; graceMs?: number; probeMs?: number } = {},
): SolverService {
  const doFetch = opts.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const grace = opts.graceMs ?? GRACE_MS;

  /** Süre dolarsa ya da çağıran vazgeçerse isteği keser; yanıt kullanılamıyorsa SolverUnavailable atar. */
  async function request<T>(path: string, init: () => Promise<RequestInit>, timeoutMs: number, signal?: AbortSignal): Promise<T> {
    const ctl = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      ctl.abort();
    }, timeoutMs);
    const stop = () => ctl.abort();
    signal?.addEventListener('abort', stop);
    if (signal?.aborted) ctl.abort();
    try {
      const res = await doFetch(`${url}${path}`, { ...(await init()), signal: ctl.signal });
      if (!res.ok) throw new SolverUnavailable('error');
      return (await res.json()) as T;
    } catch (e) {
      if (e instanceof SolverUnavailable) throw e;
      throw new SolverUnavailable(timedOut ? 'timeout' : 'unreachable');
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
    }
  }

  const post = <T,>(path: string, body: unknown, timeoutMs: number, signal?: AbortSignal) =>
    request<T>(
      path,
      async () => {
        const token = await opts.getToken?.().catch(() => null);
        return { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) };
      },
      timeoutMs,
      signal,
    );
  /** Kısa denetim yalnız sunucunun yanıt verdiğine bakar; asıl çözümün süresini kısaltmaz. */
  const probe = async (signal?: AbortSignal) => {
    try {
      await request('/health', async () => ({ method: 'GET' }), opts.probeMs ?? PROBE_MS, signal);
    } catch (e) {
      throw e instanceof SolverUnavailable && e.reason === 'error' ? e : new SolverUnavailable('unreachable');
    }
  };

  return {
    async solve(req, signal) {
      await probe(signal);
      const r = await post<SolveResponse>('/v3/solve', req, req.timeMs + grace, signal);
      const { D, persons } = req.model;
      const valid =
        r && typeof r.ok === 'boolean' &&
        (!r.ok || (Array.isArray(r.rows) && r.rows.length === persons.length && r.rows.every((x) => typeof x === 'string' && x.length === D && /^[NM.]+$/.test(x)) && Array.isArray(r.stages) && !!r.metrics));
      if (!valid) throw new SolverUnavailable('error');
      return r;
    },
    async batch(req, signal) {
      const r = await post<{ ok: boolean; results: VariantResult[] }>('/v3/batch', req, req.timeMs * req.variants.length + grace, signal);
      if (!r?.ok || !Array.isArray(r.results)) throw new SolverUnavailable('error');
      return r.results;
    },
  };
}

/** Gün aşırı sayısının "daha azı olamaz" diye kanıtlandığı durum: yalnız yasal ve ihtiyaç adımlarından sonra gelmişse. */
export function gunAsiriProven(stages: { key: StageKey; proven: boolean }[] | undefined): boolean {
  if (!stages) return false;
  const i = stages.findIndex((s) => s.key === 'gunAsiri');
  return i >= 0 && stages[i].proven && stages.slice(0, i).every((s) => BEFORE_GUN_ASIRI.has(s.key));
}

const BEFORE_GUN_ASIRI: ReadonlySet<StageKey> = new Set(['short', 'shortAsk', 'gap', 'nobetCap', 'overtimeCap', 'weekend']);
