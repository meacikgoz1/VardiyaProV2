import { useEffect, useMemo } from 'react';
import { invert } from '../../cloud/mapping';
import { useApp } from '../../store/appStore';
import { useCloud } from '../../store/cloudStore';
import { useMonthPlan } from '../../store/hooks';
import type { MonthPlan } from '../../core/types';
import { monthHours, type PersonHours, type Viewer } from './earnings';
import { usePay } from './payStore';

/** Ücretler (cihaza özel); ilk kullanımda yüklenir. */
export function usePayRates() {
  const rates = usePay((s) => s.rates);
  const load = usePay((s) => s.load);
  useEffect(() => {
    void load();
  }, [load]);
  return rates;
}

/** Kazancı kimin göreceği: personel cihazında yalnızca bağlı üyenin kendi satırı. */
export function useViewer(): Viewer {
  const link = useCloud((s) => s.link);
  const linkLoaded = useCloud((s) => s.linkLoaded);
  return useMemo<Viewer>(() => {
    // Bağlantı henüz okunmadıysa kimse gösterilmez (personel cihazında başkasının kazancı bir an bile görünmesin)
    if (!linkLoaded) return { role: 'staff', staffId: null };
    if (!link || link.role === 'manager') return { role: 'manager' };
    if (!link.memberId) return { role: 'staff', staffId: null };
    return { role: 'staff', staffId: invert(link.members)[link.memberId] ?? link.memberId };
  }, [link, linkLoaded]);
}

/** Verilen ay planının kişi başı saatleri (önceki ay devri dahil). */
export function useMonthHours(plan: MonthPlan | null | undefined): PersonHours[] {
  const y = plan?.year ?? 2000;
  const m = plan?.month ?? 1;
  const prevPlan = useMonthPlan(m === 1 ? y - 1 : y, m === 1 ? 12 : m - 1);
  const staff = useApp((s) => s.staff);
  const settings = useApp((s) => s.settings);
  const holidayEdits = useApp((s) => s.holidayEdits);
  return useMemo(
    () => (plan?.cells ? monthHours({ plan, prevPlan, staff, settings, holidayEdits, now: new Date() }) : []),
    [plan, prevPlan, staff, settings, holidayEdits],
  );
}
