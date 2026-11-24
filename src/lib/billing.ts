/**
 * VardiyaPro Abonelik ve Ödeme Soyutlama Katmanı (RevenueCat + Web Mock/Fallback).
 *  - Capacitor Native (iOS/Android): `@revenuecat/purchases-capacitor` kullanır.
 *  - Web / Test: Yerel `AsyncStorage` tabanlı şeffaf mock/fallback ile çalışır.
 *  - GÜVENLİK: Yalnızca publishable RevenueCat SDK anahtarları (`EXPO_PUBLIC_RC_*`) kullanılır.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { PlanTier } from '../db/localDb';

export type BillingPackageId = 'pro_monthly' | 'pro_yearly' | 'pro_lifetime' | 'team_monthly';

export interface BillingPackage {
  id: BillingPackageId;
  tier: PlanTier;
  priceTr: string;
  priceGlobal: string;
  periodKey: string;
  hasFreeTrial: boolean;
  badgeKey?: string;
}

export const BILLING_PACKAGES: BillingPackage[] = [
  {
    id: 'pro_monthly',
    tier: 'pro',
    priceTr: '₺129 / ay',
    priceGlobal: '$6.99 / mo',
    periodKey: 'paywall.periodMonthly',
    hasFreeTrial: true,
  },
  {
    id: 'pro_yearly',
    tier: 'pro',
    priceTr: '₺990 / yıl',
    priceGlobal: '$49.99 / yr',
    periodKey: 'paywall.periodYearly',
    hasFreeTrial: true,
    badgeKey: 'paywall.bestValue',
  },
  {
    id: 'pro_lifetime',
    tier: 'pro',
    priceTr: '₺2.490 (Tek Sefer)',
    priceGlobal: '$119 (Lifetime)',
    periodKey: 'paywall.periodLifetime',
    hasFreeTrial: false,
  },
  {
    id: 'team_monthly',
    tier: 'team',
    priceTr: '₺349 / ay',
    priceGlobal: '$19.99 / mo',
    periodKey: 'paywall.periodTeam',
    hasFreeTrial: true,
    badgeKey: 'paywall.forManagers',
  },
];

const K_PLAN_TIER = 'vardiyapro:planTier';

let rcConfigured = false;

async function isCapacitorNative(): Promise<boolean> {
  try {
    const { Capacitor } = await import('@capacitor/core');
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export async function initBilling(appUserId?: string): Promise<void> {
  if (rcConfigured) return;
  if (!(await isCapacitorNative())) return;

  try {
    const { Capacitor } = await import('@capacitor/core');
    const platform = Capacitor.getPlatform();
    const apiKey =
      platform === 'ios'
        ? (process.env.EXPO_PUBLIC_RC_IOS_KEY ?? '').trim()
        : (process.env.EXPO_PUBLIC_RC_ANDROID_KEY ?? '').trim();

    if (!apiKey) return;

    const { Purchases } = await import('@revenuecat/purchases-capacitor');
    await Purchases.configure({
      apiKey,
      ...(appUserId ? { appUserID: appUserId } : {}),
    });
    rcConfigured = true;
  } catch {
    // Native eklenti hazır değilse fallback'e düş
  }
}

export async function getActivePlanTier(): Promise<PlanTier> {
  if (await isCapacitorNative()) {
    try {
      await initBilling();
      if (rcConfigured) {
        const { Purchases } = await import('@revenuecat/purchases-capacitor');
        const { customerInfo } = await Purchases.getCustomerInfo();
        const active = customerInfo?.entitlements?.active ?? {};
        if ('team' in active) return 'team';
        if ('pro' in active) return 'pro';
        return 'free';
      }
    } catch {
      // Fallback
    }
  }

  try {
    const saved = await AsyncStorage.getItem(K_PLAN_TIER);
    if (saved === 'pro' || saved === 'team' || saved === 'free') return saved;
  } catch {
    // ignore
  }
  return 'free';
}

export async function purchaseBillingPackage(pkgId: BillingPackageId): Promise<PlanTier> {
  const pkg = BILLING_PACKAGES.find((p) => p.id === pkgId);
  const targetTier: PlanTier = pkg?.tier ?? 'pro';

  if (await isCapacitorNative()) {
    try {
      await initBilling();
      if (rcConfigured) {
        const { Purchases } = await import('@revenuecat/purchases-capacitor');
        const offerings = await Purchases.getOfferings();
        const available = offerings.current?.availablePackages ?? [];
        const match = available.find((p) => p.identifier === pkgId || p.product?.identifier === pkgId);
        if (match) {
          await Purchases.purchasePackage({ aPackage: match });
          return await getActivePlanTier();
        }
      }
    } catch (e) {
      throw e instanceof Error ? e : new Error(String(e));
    }
  }

  // Web / Mock fallback
  await AsyncStorage.setItem(K_PLAN_TIER, targetTier).catch(() => {});
  return targetTier;
}

export async function restoreBillingPurchases(): Promise<PlanTier> {
  if (await isCapacitorNative()) {
    try {
      await initBilling();
      if (rcConfigured) {
        const { Purchases } = await import('@revenuecat/purchases-capacitor');
        await Purchases.restorePurchases();
        return await getActivePlanTier();
      }
    } catch {
      // fallback
    }
  }
  return getActivePlanTier();
}
