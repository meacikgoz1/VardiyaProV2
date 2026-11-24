/**
 * Ücretlendirme kuralları (docs/PLAN-v3.md §3) — saf TypeScript, vitest ile test edilir.
 *
 * - Personel her zaman ücretsiz: personel cihazında paywall hiç çıkmaz.
 * - İlk ay kartsız ve tam özellikli ücretsiz: yöneticinin oluşturduğu ilk ayın çizelgesi, o ayın
 *   imzalı çıktısı ve değişim onayı ücretsizdir. Ayrı bir deneme süresi yoktur.
 * - Paywall yalnızca doğal ödeme anlarında: başka bir ayın çizelgesi, imzalı PDF/Excel, değişim onayı.
 * - Paketler kişi sayısına göre: Küçük ekip (≤15), Birim (≤40); daha büyüğü kurum teklifi.
 */

export type Tier = 'free' | 'small' | 'unit';
export type Period = 'monthly' | 'yearly';
export type Moment = 'generate' | 'export' | 'swapApproval';

export const SEAT_LIMIT: Record<Exclude<Tier, 'free'>, number> = { small: 15, unit: 40 };

export interface BillingState {
  tier: Tier;
  /** Ücretsiz kullanılan ilk ay ('YYYY-MM'); henüz çizelge oluşturulmadıysa null */
  freeMonthId: string | null;
}

export const INITIAL_BILLING: BillingState = { tier: 'free', freeMonthId: null };

export type Verdict = 'allowed' | 'needsPlan' | 'needsBiggerPlan';

export interface AccessInput {
  moment: Moment;
  /** İlgili çizelgenin ayı ('YYYY-MM') */
  monthId: string;
  /** Personel / izleyici cihazı */
  readOnly: boolean;
  activeStaff: number;
  state: BillingState;
}

export function access({ moment, monthId, readOnly, activeStaff, state }: AccessInput): Verdict {
  if (readOnly) return 'allowed';
  if (state.tier === 'free') {
    // Henüz hiç çizelge yoksa bu ay ücretsiz ay olur; ücretsiz ayın her şeyi açıktır
    if (state.freeMonthId == null || state.freeMonthId === monthId) return 'allowed';
    return 'needsPlan';
  }
  // Ücretli: yalnızca yeni çizelgede ekip paketi aşıyorsa daha büyük paket önerilir (çıktı/onay engellenmez)
  if (moment === 'generate' && activeStaff > SEAT_LIMIT[state.tier]) return 'needsBiggerPlan';
  return 'allowed';
}

/** İlk başarılı oluşturmada ücretsiz ay sabitlenir. */
export function claimFreeMonth(state: BillingState, monthId: string): BillingState {
  return state.freeMonthId == null ? { ...state, freeMonthId: monthId } : state;
}

/** Kişi sayısına göre önerilen paket (40'tan fazlası için de Birim önerilir; kurum teklifi ayrıca belirtilir). */
export function recommendedTier(activeStaff: number): Exclude<Tier, 'free'> {
  return activeStaff <= SEAT_LIMIT.small ? 'small' : 'unit';
}

/**
 * Önceki sürümden gelen kullanıcı: kayıt yoksa ilk ücretsiz ay, var olan en eski çizelgedir
 * (yeni kullanıcıda boş kalır ve ilk oluşturmada sabitlenir).
 */
export function inferFreeMonth(state: BillingState, generatedMonthIds: string[]): BillingState {
  if (state.freeMonthId != null || generatedMonthIds.length === 0) return state;
  return { ...state, freeMonthId: [...generatedMonthIds].sort()[0] };
}

// Mağaza ürün kimlikleri: small|unit _ monthly|yearly (RevenueCat / Play)
const PRODUCT = /^(small|unit)_(monthly|yearly)$/;

export function parseProduct(id: string): { tier: Exclude<Tier, 'free'>; period: Period } | null {
  // Google Play (Billing 5+) kimliği "small_monthly:p1m" gibi base plan eki taşıyabilir
  const m = PRODUCT.exec(id.split(':')[0]);
  return m ? { tier: m[1] as Exclude<Tier, 'free'>, period: m[2] as Period } : null;
}

/** Aktif yetkilerden en yüksek paket. */
export function tierFromEntitlements(active: Record<string, unknown>): Tier {
  if (active.unit) return 'unit';
  if (active.small) return 'small';
  return 'free';
}

