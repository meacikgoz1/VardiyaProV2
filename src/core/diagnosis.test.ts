import { describe, expect, it } from 'vitest';
import { buildMonthCalendar } from './calendar';
import { solve } from './solver';
import type { Diagnosis, PrevMonthInfo, Settings, SolveInput, Staff } from './types';
import { DEFAULT_SETTINGS } from './types';

// Yapılandırılmış tanı: Sorunlar ekranı code / relax / need / available / unavailable alanlarına dayanır.

const mk = (id: string, extra: Partial<Staff> = {}): Staff => ({
  id, name: id.toUpperCase(), active: true, canNobet: true, leaves: [], requestsEnabled: false, requests: [], createdAt: '', ...extra,
});
const noPrev: PrevMonthInfo = { nobetOnLastDay: [], nobetOnSecondLastDay: [] };
const DEM: Settings['demandDefaults'] = {
  weekday: { nobet: 2, mesai: 0 },
  halfHoliday: { nobet: 2, mesai: 0 },
  saturday: { nobet: 2, mesai: 0 },
  sunday: { nobet: 2, mesai: 0 },
  holiday: { nobet: 2, mesai: 0 },
};
const settings: Settings = { ...DEFAULT_SETTINGS, demandDefaults: DEM, gunAsiriMode: 'soft', maxGap: 0, solverTimeMs: 500 };
const cal = buildMonthCalendar(2026, 12, [], settings);

async function fail(staff: Staff[], o: Partial<SolveInput> = {}): Promise<Diagnosis[]> {
  const r = await solve({ calendar: cal, staff, settings, prev: noPrev, locks: {}, seed: 1, ...o });
  if (r.ok) throw new Error('ok:false bekleniyordu');
  return r.diagnoses;
}


describe('yapılandırılmış tanı', () => {
  it('personel yoksa NO_STAFF ve addStaff önerir', async () => {
    const [d] = await fail([]);
    expect(d.code).toBe('NO_STAFF');
    expect(d.relax).toContain('addStaff');
  });

  it('izin yüzünden nöbetçi yetmeyen günde gerekli/uygun sayısını ve kimin neden uygun olmadığını verir', async () => {
    const leave = { start: '2026-12-10', end: '2026-12-10' };
    const staff = [
      mk('a', { leaves: [leave] }),
      mk('b', { leaves: [leave] }),
      mk('c', { leaves: [leave] }),
      mk('d'),
    ];
    const diags = await fail(staff);
    const d = diags.find((x) => x.day === 10 && x.code === 'CAP_NOBET');
    expect(d, JSON.stringify(diags)).toBeDefined();
    expect(d!.need).toBe(2);
    expect(d!.available).toBeLessThan(2);
    const onLeave = d!.unavailable!.filter((u) => u.reason === 'IZIN');
    expect(onLeave.map((u) => u.staffId).sort()).toEqual(['a', 'b', 'c']);
    expect(onLeave.every((u) => u.legal)).toBe(true);
    // Yıllık izin yasal: değiştirilmesi önerilmez; ihtiyaç azaltma önerilir.
    expect(d!.relax).toContain('reduceDemand');
    expect(d!.relax).not.toContain('editRequest');
  });

  it('izinli güne konan kilit LOCK_ON_BLOCKED ve removeLock önerir', async () => {
    const staff = [mk('a', { leaves: [{ start: '2026-12-05', end: '2026-12-05' }] }), mk('b'), mk('c'), mk('d'), mk('e')];
    const diags = await fail(staff, { locks: { a: { 5: 'NOBET' } } });
    const d = diags.find((x) => x.code === 'LOCK_ON_BLOCKED');
    expect(d, JSON.stringify(diags)).toBeDefined();
    expect(d!.day).toBe(5);
    expect(d!.staffId).toBe('a');
    expect(d!.relax).toEqual(['removeLock']); // izin değiştirme önerilmez
  });

  it('nöbet tutamayan personele nöbet kilidi LOCK_CANNOT_NOBET verir', async () => {
    const staff = [mk('a', { canNobet: false }), mk('b'), mk('c'), mk('d'), mk('e')];
    const diags = await fail(staff, { locks: { a: { 3: 'NOBET' } } });
    expect(diags.some((x) => x.code === 'LOCK_CANNOT_NOBET' && x.relax?.includes('enableNobet'))).toBe(true);
  });

  it('istek (yasal değil) yasal izinden ayrılır ve yalnızca isteği düzenleme önerilir', async () => {
    const day = { start: '2026-12-10', end: '2026-12-10' };
    const staff = [
      mk('a', { leaves: [day] }),
      mk('b', { requestsEnabled: true, requests: [day] }),
      mk('c', { requestsEnabled: true, requests: [day] }),
      mk('d'),
    ];
    const d = (await fail(staff)).find((x) => x.day === 10 && x.code === 'CAP_NOBET')!;
    expect(d).toBeDefined();
    const by = Object.fromEntries(d.unavailable!.map((u) => [u.staffId, u]));
    expect(by.a).toMatchObject({ reason: 'IZIN', legal: true });
    expect(by.b).toMatchObject({ reason: 'ISTEK', legal: false });
    expect(d.relax).toContain('editRequest');
  });

  it('ertesi gün istek varsa NEXT_DAY_BLOCKED yasal sayılmaz, izin varsa sayılır', async () => {
    const d11 = { start: '2026-12-11', end: '2026-12-11' };
    const staff = [mk('a', { leaves: [d11] }), mk('b', { requestsEnabled: true, requests: [d11] }), mk('c', { canNobet: false })];
    const diags = await fail(staff);
    const d = diags.find((x) => x.day === 10 && x.code === 'CAP_NOBET');
    expect(d, JSON.stringify(diags)).toBeDefined();
    const by = Object.fromEntries(d!.unavailable!.map((u) => [u.staffId, u]));
    expect(by.a).toMatchObject({ reason: 'NEXT_DAY_BLOCKED', legal: true });
    expect(by.b).toMatchObject({ reason: 'NEXT_DAY_BLOCKED', legal: false });
    expect(by.c).toMatchObject({ reason: 'CANNOT_NOBET', legal: false });
  });

  it('kilit sayısı ihtiyacı aşınca ihtiyacı artırmayı önerir (azaltmayı değil)', async () => {
    const staff = [mk('a'), mk('b'), mk('c'), mk('d'), mk('e'), mk('f')];
    const diags = await fail(staff, { locks: { a: { 4: 'NOBET' }, b: { 4: 'NOBET' }, c: { 4: 'NOBET' } } });
    const d = diags.find((x) => x.code === 'LOCK_NOBET_EXCESS')!;
    expect(d).toBeDefined();
    expect(d.relax).toContain('increaseDemand');
    expect(d.relax).not.toContain('reduceDemand');
  });

  it('önceden iptal edilmiş sinyal hiçbir şey denemeden CANCELLED döner', async () => {
    const ac = new AbortController();
    ac.abort();
    const r = await solve({ calendar: cal, staff: [], settings, prev: noPrev, locks: {}, signal: ac.signal });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('cancelled');
  });

  it('AbortSignal ile iptal edilince hızlıca CANCELLED döner', async () => {
    const staff = Array.from({ length: 10 }, (_, i) => mk(`s${i}`));
    const ac = new AbortController();
    const long: Settings = { ...settings, solverTimeMs: 20000 };
    const t0 = Date.now();
    const p = solve({ calendar: cal, staff, settings: long, prev: noPrev, locks: {}, seed: 1, signal: ac.signal });
    setTimeout(() => ac.abort(), 150);
    const r = await p;
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe('cancelled');
      expect(r.diagnoses[0].code).toBe('CANCELLED');
    }
  });

  it('kurulamayan her durumda tüm tanıların bir kodu vardır', async () => {
    const cases: Array<[Staff[], Partial<SolveInput>]> = [
      [[], {}],
      [[mk('a'), mk('b')], {}], // 2 kişi, günde 2 nöbet: dinlenme yüzünden imkânsız
      [[mk('a', { canNobet: false }), mk('b'), mk('c'), mk('d')], { locks: { a: { 1: 'NOBET' } } }],
    ];
    for (const [staff, o] of cases) {
      const diags = await fail(staff, o);
      expect(diags.length).toBeGreaterThan(0);
      for (const d of diags) expect(d.code, JSON.stringify(d)).toBeTruthy();
    }
  });
});
