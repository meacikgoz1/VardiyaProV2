// Örnek çıktı üretir: npx tsx scripts/sample_excel.ts
import { writeFileSync } from 'node:fs';
import { buildMonthCalendar } from '../src/core/calendar';
import { getHolidays } from '../src/core/holidays';
import { solve } from '../src/core/solver';
import { DEFAULT_SETTINGS, Staff } from '../src/core/types';
import { validateSchedule } from '../src/core/validate';
import { buildScheduleWorkbook, excelFileName } from '../src/export/excel';

const mk = (i: number, name: string, canNobet: boolean, extra: Partial<Staff> = {}): Staff => ({
  id: 'p' + i, name, active: true, canNobet, leaves: [], requestsEnabled: false, requests: [],
  createdAt: new Date(2026, 0, 1, 0, i).toISOString(), ...extra,
});
const staff = [
  mk(1, 'SABRİ ÇAYIR', true, { note: 'BİRİM SORUMLUSU' }),
  mk(2, 'MEHMET EMİN AÇIKGÖZ', true, { leaves: [{ start: '2026-11-09', end: '2026-11-13' }] }),
  mk(3, 'ABDULLAH TOKAT', true),
  mk(4, 'FATMANUR İLDEN YILDIRAN', true),
  mk(5, 'GİZEM NUR YAMAN', true),
  mk(6, 'ŞADİYE ARMUT', false, { leaves: [{ start: '2026-11-30', end: '2026-11-30' }] }),
  mk(7, 'SAMED VARLIK', false),
];
(async () => {
  const settings = DEFAULT_SETTINGS;
  const cal = buildMonthCalendar(2026, 11, getHolidays(2026), settings);
  const prev = { nobetOnLastDay: [], nobetOnSecondLastDay: [] };
  const res = await solve({ calendar: cal, staff, settings, prev, locks: {} });
  if (!res.ok) { console.log(JSON.stringify(res.diagnoses, null, 1)); return; }
  const ch: Record<string, string> = { NOBET: 'N', MESAI: 'm', IZIN: 'I', DINLENME: '.', BOS: '.', ISTEK: 'R', TATIL: '.' };
  for (const s of staff) {
    const p = res.stats.persons.find((x) => x.staffId === s.id)!;
    const row = cal.days.map((d) => ch[res.cells[s.id][d.day].t]).join('');
    console.log(row, `gereken=${p.target} toplam=${p.totalHours} nobet=${p.nobetCount} fazla=${p.net}`, s.name);
  }
  console.log('gunAsiri', res.stats.gunAsiriTotal, 'nobet-bos-mesai', res.stats.restThenMesaiTotal, 'warnings', res.warnings);
  console.log('hard violations', validateSchedule(cal, staff, res.cells, settings, prev).filter((v) => v.severity === 'hard').length);
  const bytes = await buildScheduleWorkbook({ cal, staff, cells: res.cells, stats: res.stats, settings });
  writeFileSync('ornek/' + excelFileName(2026, 11), bytes);
})();
