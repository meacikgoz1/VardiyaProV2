/**
 * Mağaza sağlayıcısı: RevenueCat (`react-native-purchases`) ya da anahtar yoksa test (sandbox) modu.
 *
 * GÜVENLİK: Yalnızca RevenueCat'in herkese açık SDK anahtarları (`EXPO_PUBLIC_RC_ANDROID_KEY`,
 * `EXPO_PUBLIC_RC_IOS_KEY`) kullanılır. Gizli anahtar ve webhook doğrulaması sunucudadır.
 *
 * RevenueCat panelinde beklenen yapı:
 *   Entitlement: `small` (≤15 kişi), `unit` (≤40 kişi)
 *   Ürünler: small_monthly, small_yearly, unit_monthly, unit_yearly (varsayılan offering)
 */
import { Platform } from 'react-native';
import type { Period, Tier } from './policy';

export interface Offer {
  /** Ürün kimliği, ör. small_yearly */
  id: string;
  tier: Exclude<Tier, 'free'>;
  period: Period;
  /** Mağazanın yerelleştirdiği fiyat metni */
  price: string;
}

export interface Provider {
  mode: 'store' | 'sandbox';
  currentTier(): Promise<Tier | null>;
  offers(): Promise<Offer[]>;
  purchase(offerId: string): Promise<Tier | null>;
  restore(): Promise<Tier | null>;
}

const PRODUCT = /^(small|unit)_(monthly|yearly)$/;

export function parseProduct(id: string): Pick<Offer, 'tier' | 'period'> | null {
  const m = PRODUCT.exec(id);
  return m ? { tier: m[1] as Offer['tier'], period: m[2] as Period } : null;
}

/** Aktif yetkilerden en yüksek paket. */
export function tierFromEntitlements(active: Record<string, unknown>): Tier {
  if (active.unit) return 'unit';
  if (active.small) return 'small';
  return 'free';
}

/** Test modu: mağaza bağlı değilken akış uçtan uca denenebilsin; gerçek ödeme alınmaz. */
export const SANDBOX_OFFERS: Offer[] = [
  { id: 'small_yearly', tier: 'small', period: 'yearly', price: '1.249 ₺' },
  { id: 'small_monthly', tier: 'small', period: 'monthly', price: '149 ₺' },
  { id: 'unit_yearly', tier: 'unit', period: 'yearly', price: '2.499 ₺' },
  { id: 'unit_monthly', tier: 'unit', period: 'monthly', price: '299 ₺' },
];

function sandboxProvider(): Provider {
  return {
    mode: 'sandbox',
    currentTier: async () => null, // test satın alımı yerel durumda tutulur (billingStore)
    offers: async () => SANDBOX_OFFERS,
    purchase: async (id) => parseProduct(id)?.tier ?? null,
    restore: async () => null,
  };
}

type RC = typeof import('react-native-purchases').default;

function revenueCatProvider(apiKey: string): Provider {
  let ready: Promise<RC | null> | null = null;
  const sdk = () =>
    (ready ??= (async () => {
      try {
        const Purchases = (await import('react-native-purchases')).default;
        Purchases.configure({ apiKey });
        return Purchases;
      } catch {
        return null;
      }
    })());
  const tierOf = (info: { entitlements: { active: Record<string, unknown> } }) => tierFromEntitlements(info.entitlements.active);
  return {
    mode: 'store',
    currentTier: async () => {
      const p = await sdk();
      return p ? tierOf(await p.getCustomerInfo()) : null;
    },
    offers: async () => {
      const p = await sdk();
      if (!p) return [];
      const o = await p.getOfferings();
      return (o.current?.availablePackages ?? []).flatMap((pkg) => {
        const meta = parseProduct(pkg.product.identifier);
        return meta ? [{ id: pkg.product.identifier, ...meta, price: pkg.product.priceString }] : [];
      });
    },
    purchase: async (id) => {
      const p = await sdk();
      if (!p) return null;
      const o = await p.getOfferings();
      const pkg = o.current?.availablePackages.find((x) => x.product.identifier === id);
      if (!pkg) return null;
      const { customerInfo } = await p.purchasePackage(pkg);
      return tierOf(customerInfo);
    },
    restore: async () => {
      const p = await sdk();
      return p ? tierOf(await p.restorePurchases()) : null;
    },
  };
}

export function createProvider(): Provider {
  const key =
    Platform.OS === 'android' ? process.env.EXPO_PUBLIC_RC_ANDROID_KEY : Platform.OS === 'ios' ? process.env.EXPO_PUBLIC_RC_IOS_KEY : undefined;
  return key ? revenueCatProvider(key) : sandboxProvider();
}
