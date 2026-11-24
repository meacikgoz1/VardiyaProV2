import { useCallback, useEffect, useState } from 'react';
import type { PlanTier } from '../db/localDb';
import {
  getActivePlanTier,
  purchaseBillingPackage,
  restoreBillingPurchases,
  type BillingPackageId,
} from '../lib/billing';

export type PaywallTrigger = 'ai_scan' | 'payroll_pdf' | 'tax_sim' | 'team_publish' | 'settings';

let sharedTier: PlanTier = 'free';
let paywallOpenState = false;
let paywallTriggerState: PaywallTrigger = 'settings';

const listeners = new Set<() => void>();
function emit() {
  for (const l of listeners) l();
}

export function openPaywallModal(trigger: PaywallTrigger = 'settings'): void {
  paywallTriggerState = trigger;
  paywallOpenState = true;
  emit();
}

export function closePaywallModal(): void {
  paywallOpenState = false;
  emit();
}

export function useEntitlements() {
  const [, setTick] = useState(0);

  useEffect(() => {
    const onUpdate = () => setTick((n) => n + 1);
    listeners.add(onUpdate);
    void getActivePlanTier().then((tier) => {
      if (tier !== sharedTier) {
        sharedTier = tier;
        emit();
      }
    });
    return () => {
      listeners.delete(onUpdate);
    };
  }, []);

  const purchase = useCallback(async (pkgId: BillingPackageId) => {
    const next = await purchaseBillingPackage(pkgId);
    sharedTier = next;
    paywallOpenState = false;
    emit();
    return next;
  }, []);

  const restore = useCallback(async () => {
    const next = await restoreBillingPurchases();
    sharedTier = next;
    emit();
    return next;
  }, []);

  const isPro = sharedTier === 'pro' || sharedTier === 'team';
  const isTeam = sharedTier === 'team';

  return {
    planTier: sharedTier,
    isPro,
    isTeam,
    canUseUnlimitedAi: isPro,
    canExportPayrollPdf: isPro,
    canUseDetailedTaxSim: isPro,
    canPublishTeam: isTeam,
    paywallOpen: paywallOpenState,
    paywallTrigger: paywallTriggerState,
    openPaywall: openPaywallModal,
    closePaywall: closePaywallModal,
    purchase,
    restore,
  };
}
