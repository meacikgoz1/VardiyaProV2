import { describe, expect, it } from 'vitest';
import { access, claimFreeMonth, inferFreeMonth, INITIAL_BILLING, parseProduct, recommendedTier, tierFromEntitlements } from './policy';

const base = { moment: 'generate' as const, monthId: '2026-12', readOnly: false, activeStaff: 8 };

describe('ücretlendirme kuralları', () => {
  it('personele hiçbir zaman paywall çıkmaz', () => {
    for (const moment of ['generate', 'export', 'swapApproval'] as const)
      expect(access({ ...base, moment, readOnly: true, state: { tier: 'free', freeMonthId: '2026-01' } })).toBe('allowed');
  });

  it('ilk ay tam özellikli ücretsiz: oluşturma, çıktı ve onay açık', () => {
    expect(access({ ...base, state: INITIAL_BILLING })).toBe('allowed');
    const s = claimFreeMonth(INITIAL_BILLING, '2026-12');
    for (const moment of ['generate', 'export', 'swapApproval'] as const) expect(access({ ...base, moment, state: s })).toBe('allowed');
  });

  it('başka ayın çizelgesi, çıktısı ve onayı paywall anıdır', () => {
    const s = claimFreeMonth(INITIAL_BILLING, '2026-11');
    for (const moment of ['generate', 'export', 'swapApproval'] as const) expect(access({ ...base, moment, state: s })).toBe('needsPlan');
  });

  it('ücretsiz ay bir kez sabitlenir', () => {
    expect(claimFreeMonth(claimFreeMonth(INITIAL_BILLING, '2026-11'), '2026-12').freeMonthId).toBe('2026-11');
  });

  it('abone: yalnızca yeni çizelgede ekip paketi aşılırsa daha büyük paket', () => {
    expect(access({ ...base, activeStaff: 15, state: { tier: 'small', freeMonthId: '2026-11' } })).toBe('allowed');
    expect(access({ ...base, activeStaff: 16, state: { tier: 'small', freeMonthId: '2026-11' } })).toBe('needsBiggerPlan');
    expect(access({ ...base, moment: 'export', activeStaff: 16, state: { tier: 'small', freeMonthId: '2026-11' } })).toBe('allowed');
    expect(access({ ...base, activeStaff: 40, state: { tier: 'unit', freeMonthId: null } })).toBe('allowed');
  });

  it('mağaza ürün kimlikleri (Play base plan eki dahil) ve yetkiler', () => {
    expect(parseProduct('small_yearly')).toEqual({ tier: 'small', period: 'yearly' });
    expect(parseProduct('unit_monthly:p1m')).toEqual({ tier: 'unit', period: 'monthly' });
    expect(parseProduct('pro_monthly')).toBeNull();
    expect(tierFromEntitlements({ small: {}, unit: {} })).toBe('unit');
    expect(tierFromEntitlements({})).toBe('free');
  });

  it('önerilen paket ve eski kullanıcının ilk ayı', () => {
    expect(recommendedTier(15)).toBe('small');
    expect(recommendedTier(16)).toBe('unit');
    expect(inferFreeMonth(INITIAL_BILLING, ['2026-12', '2026-11']).freeMonthId).toBe('2026-11');
    expect(inferFreeMonth(INITIAL_BILLING, []).freeMonthId).toBeNull();
  });
});
