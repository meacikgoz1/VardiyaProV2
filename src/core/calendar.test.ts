import { describe, expect, it } from 'vitest';
import { buildMonthCalendar as _bmc } from './calendar';
import { DEFAULT_SETTINGS as _DS } from './types';
describe('dowDemand', () => {
  it('haftanın gününe göre ihtiyaç; tatil ve güne özel ayar önceliklidir', () => {
    const s = { ..._DS, dowDemand: { 1: { nobet: 2, mesai: 5 }, 2: { nobet: 1, mesai: 4 } } };
    const cal = _bmc(2026, 11, [{ date: '2026-11-10', name: 'T', half: false, kind: 'official', tentative: false }], s, { 9: { nobet: 3, mesai: 1 } });
    expect(cal.days[1].demand).toEqual({ nobet: 2, mesai: 5 }); // 2 Kasım Pzt
    expect(cal.days[2].demand).toEqual({ nobet: 1, mesai: 4 }); // 3 Kasım Sal
    expect(cal.days[3].demand).toEqual(_DS.demandDefaults.weekday); // 4 Kasım Çar: tanımsız
    expect(cal.days[8].demand).toEqual({ nobet: 3, mesai: 1 }); // 9 Kasım Pzt: güne özel
    expect(cal.days[9].demand).toEqual(_DS.demandDefaults.holiday); // 10 Kasım Salı tatil
  });
});
