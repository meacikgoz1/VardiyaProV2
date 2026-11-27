/**
 * CP-SAT yolu: istemci, yedeğe düşme, gizlilik ve (Python + ortools varsa) gerçek çözücüyle uçtan uca
 * denklik. Python yoksa uçtan uca bölüm atlanır.
 */
import { spawn, spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { computeStats } from '../../core/hours';
import type { Cells, Settings, Staff } from '../../core/types';
import { validateSchedule } from '../../core/validate';
import { scheduleQuality } from '../../features/schedule/quality';
import { applyChange, candidates, compareAlternatives, suggestChanges } from '../../features/schedule/suggest';
import { runBuild, type BuildArgs, type BuildResult } from '../../store/buildRun';
import { fewerGunAsiriOrder, serviceInput } from '../../store/serviceBuild';
import { createSolverService, gunAsiriProven, normalizeSolverUrl, SolverUnavailable, type SolverService } from './client';
import { CAP_IMPOSSIBLE, CAP_NEEDS_ONE, CONFLICT, decemberArgs, decemberTeam, FORCED, phoneArgs, referenceArgs, type Requests } from './testCases';

const args = (requests: Requests = {}, extra: Partial<Settings> = {}, over: Partial<BuildArgs> = {}): BuildArgs => ({ ...decemberArgs(requests, extra), ...over });
function okOf(r: BuildResult) {
  if (!r.ok) throw new Error(JSON.stringify(r.diagnoses));
  return r;
}
const ctxOf = (a: BuildArgs) => {
  const { input } = serviceInput(a);
  return { calendar: input.calendar, staff: input.staff, settings: input.settings, prev: a.prev, overrides: input.nobetOverrides ?? {} };
};
const hardViolations = (a: BuildArgs, cells: Cells) => {
  const c = ctxOf(a);
  return validateSchedule(c.calendar, c.staff, cells, { ...c.settings, gunAsiriMode: 'soft' }, c.prev, c.overrides).filter((v) => v.severity === 'hard' && v.code !== 'DEMAND_MESAI');
};

describe('servis istemcisi', () => {
  it('yalnız https (geliştirmede yerel http) adresi kabul edilir', () => {
    expect(normalizeSolverUrl(' https://x.run.app/ ')).toBe('https://x.run.app');
    expect(normalizeSolverUrl('http://localhost:8080')).toBe('http://localhost:8080');
    for (const bad of ['', undefined, 'http://x.run.app', 'x.run.app', 'ftp://x', 'http://localhost.kotu.site']) expect(normalizeSolverUrl(bad)).toBe('');
  });

  it('gövdede ad ve kimlik yoktur; belirteç yalnız çözüm isteğinin başlığında gider', async () => {
    const team: Staff[] = decemberTeam().map((s, i) => ({ ...s, id: `kimlik-${i}`, name: `Gizli Soyad ${i}`, note: 'özel not' }));
    const seen: { body: string; headers: Record<string, string>; url: string }[] = [];
    const service = createSolverService('https://solver.test', {
      getToken: async () => 'kullanici-belirteci',
      fetchImpl: (async (url: string, init: RequestInit) => {
        seen.push({ url, body: String(init.body ?? ''), headers: (init.headers ?? {}) as Record<string, string> });
        return { ok: url.endsWith('/health'), json: async () => ({}) } as Response;
      }) as unknown as typeof fetch,
    });
    await runBuild(args({}, { unitName: 'GIZLI BIRIM', solverTimeMs: 300 }, { staff: team, overrides: {}, service }));
    expect(seen.map((x) => x.url)).toEqual(['https://solver.test/health', 'https://solver.test/v3/solve']);
    expect(seen[0].headers.Authorization).toBeUndefined();
    expect(seen[1].body).not.toMatch(/Gizli|kimlik-|GIZLI|özel not|belirteci/);
    expect(seen[1].headers.Authorization).toBe('Bearer kullanici-belirteci');
  });

  const model = { v: 3, D: 31, persons: [{}] } as never;
  const hang = (init: RequestInit) => new Promise<never>((_r, reject) => init.signal!.addEventListener('abort', () => reject(new Error('abort'))));
  /** /health yanıt verir, çözüm isteği verilen davranışı gösterir */
  const healthy = (solve: (init: RequestInit) => Promise<unknown>) => async (url: string, init: RequestInit) => (url.endsWith('/health') ? { ok: true, json: async () => ({}) } : solve(init));
  const run = (fetchImpl: unknown, o: { graceMs?: number; probeMs?: number } = {}) =>
    createSolverService('https://s', { fetchImpl: fetchImpl as typeof fetch, graceMs: 0, probeMs: 40, ...o }).solve({ model, timeMs: 30 });

  it('zaman aşımı, sunucu hatası ve bozuk yanıt "kullanılamıyor" sayılır', async () => {
    await expect(run(healthy(hang))).rejects.toMatchObject({ reason: 'timeout' });
    await expect(run(healthy(async () => ({ ok: false })))).rejects.toMatchObject({ reason: 'error' });
    await expect(run(healthy(async () => ({ ok: true, json: async () => ({ ok: true, rows: ['x'] }) })))).rejects.toMatchObject({ reason: 'error' });
    await expect(run(healthy(async () => Promise.reject(new TypeError('network'))))).rejects.toMatchObject({ reason: 'unreachable' });
  });

  it('kapalı sunucu kısa denetimde anlaşılır: çözüm isteği hiç gönderilmez', async () => {
    const seen: string[] = [];
    const started = Date.now();
    await expect(
      createSolverService('https://s', { probeMs: 60, fetchImpl: (async (url: string, init: RequestInit) => (seen.push(url), hang(init))) as unknown as typeof fetch }).solve({ model, timeMs: 5000 }),
    ).rejects.toMatchObject({ reason: 'unreachable' });
    expect(Date.now() - started).toBeLessThan(2000);
    expect(seen).toEqual(['https://s/health']);
    await expect(run(async () => ({ ok: false }))).rejects.toMatchObject({ reason: 'error' });
  });

  it('uyanık sunucuda uzun süren çözüm kısa denetim süresiyle kesilmez', async () => {
    const slow = healthy(() => new Promise((done) => setTimeout(() => done({ ok: true, json: async () => ({ ok: false, reason: 'timeout', ms: 1 }) }), 150)));
    await expect(run(slow, { probeMs: 40, graceMs: 2000 })).resolves.toMatchObject({ ok: false, reason: 'timeout' });
  });
});

describe('referans modelin Aralık verisi (uygulama girdisi olarak)', () => {
  it('telefon motoru: kesin kurallar ve haftalık kural tutar, referansa yakın kalır', async () => {
    const a = { ...referenceArgs(), acceptClamp: true };
    const r = okOf(await runBuild(a));
    const q = scheduleQuality(ctxOf(a), r.cells);
    expect(hardViolations(a, r.cells)).toEqual([]);
    expect(q.shortDays.map((d) => d.day)).toEqual([29, 30, 31]);
    expect(q.gunAsiri).toBeGreaterThanOrEqual(3);
    expect(q.gunAsiri).toBeLessThanOrEqual(4);
    expect(q.nobetRange).toBeLessThanOrEqual(1);
    expect(q.overtimeRange).toBeLessThanOrEqual(8);
    for (const d of [2, 9, 16, 23, 30]) expect(['NOBET', 'MESAI']).not.toContain(r.cells.p2[d].t);
    for (const [id, d] of [['p1', 7], ['p3', 30], ['p4', 17], ['p5', 31]] as const) expect(r.cells[id][d]).toMatchObject({ t: 'NOBET', locked: true });
  });
});

describe('telefonda denenen veri: hafta sonu eşitleme ve mesai sınırı', () => {
  const counts = (q: ReturnType<typeof scheduleQuality>) => q.weekend.map((w) => w.count).sort();

  const total = (list: { count: number }[]) => list.reduce((n, x) => n + x.count, 0);

  it('telefon motoru: kimse hafta sonusuz kalmaz, yoğun haftalardan kaçınır', async () => {
    const a = { ...phoneArgs(), acceptClamp: true };
    const r = okOf(await runBuild(a));
    const q = scheduleQuality(ctxOf(a), r.cells);
    expect(hardViolations(a, r.cells)).toEqual([]);
    expect(counts(q)).toEqual([1, 1, 1, 1, 2, 2]);
    expect(q.week).toMatchObject({ shifts: 2, duties: 1 });
    expect(total(q.week!.heavy)).toBeLessThanOrEqual(2);
    expect(q.overtimeRange).toBeLessThanOrEqual(8);
    expect(q.gunAsiri).toBeLessThanOrEqual(3);
  });

  it.skipIf(!pythonAvailable())('CP-SAT: aynı veri, bedeli ölçülür ve "önce gün aşırı az olsun" bunu geri alır', async () => {
    const a = { ...phoneArgs(), service: real(), acceptClamp: true };
    const r = okOf(await runBuild(a));
    const q = scheduleQuality(ctxOf(a), r.cells);
    expect(counts(q)).toEqual([1, 1, 1, 1, 2, 2]);
    expect([q.gunAsiri, q.nobetRange, q.overtimeRange]).toEqual([2, 1, 8]);
    // Karnedeki sayılar çözücünün adımlarıyla aynı tanımdan çıkar
    const heavy = r.engine!.stages!.find((s) => s.key === 'heavyWeek')!;
    expect(heavy.proven).toBe(true);
    expect(Math.floor(heavy.value! / 1000)).toBeLessThanOrEqual(999);
    expect(total(q.week!.heavy)).toBeLessThanOrEqual(1);
    expect(r.engine!.gunAsiriBeforeWeekend).toEqual({ value: 1, proven: true });
    const b = { ...a, settings: { ...a.settings, priority: fewerGunAsiriOrder(a.settings) } };
    expect(scheduleQuality(ctxOf(b), okOf(await runBuild(b)).cells).gunAsiri).toBe(1);
  });
});

describe('yedek motorda 8 saat sınırı', () => {
  for (const [name, requests, ga] of [['çatışma', CONFLICT, 3], ['bir gün aşırı gerek', CAP_NEEDS_ONE, 1]] as const)
    it(`${name}: farkı 8 saatte tutar`, async () => {
      const a = args(requests, {}, { acceptClamp: true });
      const r = okOf(await runBuild(a));
      const q = scheduleQuality(ctxOf(a), r.cells);
      expect(q.overtimeRange).toBeLessThanOrEqual(8);
      expect(q.gunAsiri).toBeGreaterThanOrEqual(ga);
      expect(q.gunAsiri).toBeLessThanOrEqual(ga + 1);
      expect(hardViolations(a, r.cells)).toEqual([]);
      expect(r.notes.filter((n) => n.kind === 'gunAsiri')).toHaveLength(q.gunAsiri);
    });

  it('"olmasın" iken gün aşırı yazmaz', async () => {
    const a = args(CAP_NEEDS_ONE, { gunAsiriRule: 'forbid' }, { acceptClamp: true });
    const r = okOf(await runBuild(a));
    expect(scheduleQuality(ctxOf(a), r.cells).gunAsiri).toBe(0);
  });

  it('"önce gün aşırı az olsun" seçiliyse sınır için gün aşırı eklemez', async () => {
    const base = args(CAP_NEEDS_ONE, {}, { acceptClamp: true });
    const a = { ...base, settings: { ...base.settings, priority: fewerGunAsiriOrder(base.settings) } };
    expect(scheduleQuality(ctxOf(a), okOf(await runBuild(a)).cells).gunAsiri).toBe(0);
  });
});

describe('yedek motor', () => {
  const dead: SolverService = {
    solve: async () => { throw new SolverUnavailable('unreachable'); },
    batch: async () => { throw new SolverUnavailable('unreachable'); },
  };
  it('servise ulaşılamazsa telefon motoru kurar ve sonuç çevrimdışı işaretlenir', async () => {
    const r = okOf(await runBuild(args({}, {}, { service: dead })));
    expect(r.engine).toMatchObject({ source: 'offline', offlineReason: 'unreachable' });
    expect(r.engine!.stages).toBeUndefined();
  });
  it('servis tanımlı değilse neden "yapılandırılmamış"', async () => {
    expect((await runBuild(args())).engine).toMatchObject({ source: 'offline', offlineReason: 'notConfigured' });
  });
  for (const [name, min, requests] of FORCED)
    it(`telefon motoru gün aşırıyı önce azaltır (${name}: kanıtlı en az ${min})`, async () => {
      const a = args(requests, {}, { acceptClamp: true });
      const r = okOf(await runBuild(a));
      const q = scheduleQuality(ctxOf(a), r.cells);
      expect(hardViolations(a, r.cells)).toEqual([]);
      expect(q.gunAsiri).toBeGreaterThanOrEqual(min);
      expect(q.gunAsiri).toBeLessThanOrEqual(min + 1);
      expect(q.nobetRange).toBeLessThanOrEqual(1);
    });
  it('"olmasın" iken eksik mesai günleri gün aşırı sorusunu gölgelemez', async () => {
    const r = await runBuild(args(CONFLICT, { gunAsiriRule: 'forbid', shortStaff: 'reduce' }));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.diagnoses.map((d) => d.code)).not.toContain('CAP_AFTER_REST');
      expect(r.diagnoses[0].relax).toContain('gunAsiriSoft');
    }
  });

  it('"serbest" düzende tek denemede kurar', async () => {
    const r = okOf(await runBuild(args(FORCED[0][2], { gunAsiriRule: 'free' }, { acceptClamp: true })));
    expect(r.gunAsiriHardApplied).toBe(false);
  });
});


let found: string | null | undefined;
/** Python + ortools varsa komutun adı (bir kez aranır) */
function pythonAvailable(): string | null {
  if (found === undefined) found = ['python', 'python3'].find((p) => spawnSync(p, ['-c', 'import ortools'], { encoding: 'utf8' }).status === 0) ?? null;
  return found;
}

function runPython(body: unknown): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const p = spawn(pythonAvailable()!, ['ortools-service/lexsolver.py'], { env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('close', (code) => (code === 0 ? resolve(JSON.parse(out)) : reject(new Error(err))));
    p.stdin.end(JSON.stringify(body));
  });
}
/** HTTP yerine aynı çözücü modülünü çalıştırır; istemci doğrulaması da devrededir */
const real = () =>
  createSolverService('https://yerel.test', {
    graceMs: 20000,
    fetchImpl: (async (url: string, init: RequestInit) => {
      if (url.endsWith('/health')) return { ok: true, json: async () => ({}) } as Response;
      const json = await runPython(JSON.parse(String(init.body)));
      return { ok: true, json: async () => json } as Response;
    }) as unknown as typeof fetch,
  });

describe.skipIf(!pythonAvailable())('gerçek CP-SAT ile uçtan uca', () => {
  it('referans model verisi: aynı sayılar, hepsi kanıtlı', async () => {
    const a = { ...referenceArgs(), service: real(), acceptClamp: true };
    const r = okOf(await runBuild(a));
    const q = scheduleQuality(ctxOf(a), r.cells);
    expect(r.engine!.source).toBe('cpsat');
    expect([q.gunAsiri, q.nobetRange, q.overtimeRange]).toEqual([3, 1, 8]);
    expect(q.shortDays.map((d) => d.day)).toEqual([29, 30, 31]);
    expect(q.blocks.filter((b) => b.count === 0)).toHaveLength(2);
    expect(hardViolations(a, r.cells)).toEqual([]);
    expect(r.engine!.stages!.filter((s) => !s.proven && s.key !== 'tidy')).toEqual([]);
  });

  it('Aralık 2026: gün aşırı 0 (kanıtlı), nöbet farkı ≤ 1, nöbetçiler arasında fazla mesai farkı 0', async () => {
    const a = args({}, {}, { service: real() });
    const r = okOf(await runBuild(a));
    expect(r.engine!.source).toBe('cpsat');
    expect(gunAsiriProven(r.engine!.stages)).toBe(true);
    expect(hardViolations(a, r.cells)).toEqual([]);
    expect(r.notes).toEqual([]);
    const q = scheduleQuality(ctxOf(a), r.cells);
    expect(q.gunAsiri).toBe(0);
    expect(q.nobetRange).toBeLessThanOrEqual(1);
    expect(q.overtimeRange).toBe(0);
    expect(q.shortDays).toEqual([]);
    expect(q.longestGap).toBeLessThanOrEqual(4);
    // Sunucunun saat hesabı telefonunkiyle aynı
    const nets = computeStats(ctxOf(a).calendar, ctxOf(a).staff, r.cells, ctxOf(a).settings, a.prev, a.overrides).persons.map((p) => p.net);
    const all = r.engine!.stages!.find((s) => s.key === 'overtime')!;
    expect((Math.max(...nets) - Math.min(...nets)) * 60).toBe(all.value);
    expect(Object.values(r.cells).flatMap((x) => Object.values(x)).filter((c) => c.locked)).toHaveLength(0);
  });

  for (const [name, min, requests] of FORCED)
    it(`${name}: gün aşırı kanıtlı en az sayıda (${min}), doğrulayıcıdan geçer`, async () => {
      const a = args(requests, {}, { service: real(), acceptClamp: true });
      const r = okOf(await runBuild(a));
      const q = scheduleQuality(ctxOf(a), r.cells);
      expect(r.engine!.source).toBe('cpsat');
      expect(gunAsiriProven(r.engine!.stages)).toBe(true);
      expect(q.gunAsiri).toBe(min);
      expect(q.nobetRange).toBeLessThanOrEqual(1);
      expect(hardViolations(a, r.cells)).toEqual([]);
    });

  it('"olmasın" iken yazmaz, en az sayıyı ve kanıtı söyleyip izin ister', async () => {
    const [, min, requests] = FORCED[0];
    const r = await runBuild(args(requests, { gunAsiriRule: 'forbid' }, { service: real(), acceptClamp: true }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.diagnoses).toEqual([expect.objectContaining({ code: 'GUN_ASIRI_INFEASIBLE', min, proven: true, relax: ['gunAsiriSoft'] })]);
  });

  it('2 kişiden fazla eksik kalan günde önce izin ister (telefon motoruyla aynı günler); izinle kurar', async () => {
    const staff = decemberTeam().map((s) => (s.id === 'p7' ? { ...s, leaves: [[7, 11], [14, 18], [21, 25], [28, 31]].map(([x, y]) => ({ start: `2026-12-${String(x).padStart(2, '0')}`, end: `2026-12-${String(y).padStart(2, '0')}` })) } : s));
    const weekdays = [1, 4, 7, 8, 9, 10, 11, 14, 15, 16, 17, 18, 21, 22, 23, 24, 25, 28, 29, 30, 31];
    const over = { staff, demand: {}, overrides: { p7: { days: [2, 5], mesaiDays: weekdays } } };
    const phone = await runBuild(args({}, {}, over));
    const ask = await runBuild(args({}, {}, { ...over, service: real() }));
    expect(ask.ok).toBe(false);
    if (!ask.ok && !phone.ok) {
      expect(ask.diagnoses.map((d) => d.day)).toEqual(phone.diagnoses.map((d) => d.day));
      for (const d of ask.diagnoses) expect(d.need! - d.available!).toBeGreaterThan(0);
    }
    const done = okOf(await runBuild(args({}, {}, { ...over, service: real(), acceptClamp: true })));
    expect(done.engine!.source).toBe('cpsat');
    if (!ask.ok)
      for (const d of ask.diagnoses) {
        const n = done.notes.find((x) => x.kind === 'clamp' && x.day === d.day);
        expect(n && n.kind === 'clamp' && n.want - n.got).toBe(d.need! - d.available!);
      }
    expect(done.notes).toContainEqual({ kind: 'pinDropped', staffId: 'p7', days: weekdays.slice(2) });
  });

  it('öneri: kaldırılınca gün aşırıyı kanıtlı düşüren istek bulunur ve uygulanınca sayı gerçekten düşer', async () => {
    const [, min, requests] = FORCED[0];
    const a = args(requests, {}, { service: real(), acceptClamp: true });
    const first = okOf(await runBuild(a));
    const near = first.notes.flatMap((n) => (n.kind === 'gunAsiri' ? [n.day] : []));
    expect(candidates(a, near).length).toBeGreaterThan(2);
    const short = first.notes.reduce((n, x) => n + (x.kind === 'clamp' ? x.want - x.got : 0), 0);
    const list = await suggestChanges(a.service!, a, { value: min, shortTotal: short }, near);
    expect(list.length).toBeGreaterThan(0);
    expect(list[0].value).toBeLessThan(min);
    const next = { ...a, ...applyChange(a, list[0].change) };
    const r = okOf(await runBuild(next));
    expect(scheduleQuality(ctxOf(next), r.cells).gunAsiri).toBe(list[0].value);
  });

  it('fark 8 saatte kalsın diye bir gün aşırı fazla yazar ve bedeli ölçer (2 gün aşırı + 16 sa → 3 + 8)', async () => {
    const a = args(CONFLICT, {}, { service: real(), acceptClamp: true });
    const r = okOf(await runBuild(a));
    const q = scheduleQuality(ctxOf(a), r.cells);
    expect([q.gunAsiri, q.overtimeRange]).toEqual([3, 8]);
    expect(r.engine!.gunAsiriBase).toEqual({ value: 2, proven: true });
    expect(gunAsiriProven(r.engine!.stages)).toBe(true);
    expect(hardViolations(a, r.cells)).toEqual([]);
  });

  it('eşitleme kapalıysa sınır uygulanmaz', async () => {
    const a = args(CONFLICT, { equalizeOvertime: false }, { service: real(), acceptClamp: true });
    const r = okOf(await runBuild(a));
    expect(scheduleQuality(ctxOf(a), r.cells).gunAsiri).toBe(2);
    expect(r.engine!.stages!.map((s) => s.key)).not.toContain('overtimeCap');
    expect(r.engine!.gunAsiriBase).toBeUndefined();
  });

  it('karşılaştırma: "önce gün aşırı az olsun" satırı bedeli gösterir; seçilince liste o bedelle kurulur', async () => {
    const a = args(CONFLICT, {}, { service: real(), acceptClamp: true });
    const rows = await compareAlternatives(a.service!, a);
    expect(rows[0]).toMatchObject({ id: 'default', metrics: { gunAsiri: 3, overtimeGroupRangeMin: 480 } });
    const fewer = rows.find((r) => r.id === 'fewerGA')!;
    expect(fewer.metrics).toMatchObject({ gunAsiri: 2, overtimeGroupRangeMin: 960 });
    const b = { ...a, settings: { ...a.settings, priority: fewer.order } };
    const r = okOf(await runBuild(b));
    const q = scheduleQuality(ctxOf(b), r.cells);
    expect([q.gunAsiri, q.overtimeRange]).toEqual([2, 16]);
    // Öncelik değiştiyse "kaçınılmaz" yalnız gün aşırı sınırdan önce geldiyse söylenir
    expect(gunAsiriProven(r.engine!.stages)).toBe(true);
  });

  it('"olmasın" iken sınır için gereken gün aşırıyı yazmaz; bedeliyle sorar, istenirse gün aşırısız kurar', async () => {
    const a = args(CAP_NEEDS_ONE, { gunAsiriRule: 'forbid' }, { service: real(), acceptClamp: true });
    const r = await runBuild(a);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.diagnoses).toEqual([expect.objectContaining({ code: 'GUN_ASIRI_INFEASIBLE', min: 1, base: 0, proven: true, relax: ['gunAsiriSoft', 'overtimeLoose'] })]);
    const loose = r.diagnoses[0].looseHours!;
    expect(loose).toBeGreaterThan(8);
    const b = { ...a, settings: { ...a.settings, priority: fewerGunAsiriOrder(a.settings) } };
    const ok = okOf(await runBuild(b));
    const q = scheduleQuality(ctxOf(b), ok.cells);
    expect([q.gunAsiri, q.overtimeRange]).toEqual([0, loose]);
  });

  it('fark 8 saate inemiyorsa ulaşılabilen en az fark kanıtlı yazılır', async () => {
    const a = args(CAP_IMPOSSIBLE, {}, { service: real(), acceptClamp: true });
    const r = okOf(await runBuild(a));
    expect(r.engine!.stages!.find((s) => s.key === 'overtimeCap')).toMatchObject({ value: 480, proven: true });
    expect(scheduleQuality(ctxOf(a), r.cells).overtimeRange).toBe(16);
  });

  it('karşılaştırma: aynı sonucu veren öncelikler tek satırda kalır', async () => {
    const [, min, requests] = FORCED[0];
    const a = args(requests, {}, { service: real() });
    const rows = await compareAlternatives(a.service!, a);
    expect(rows[0]).toMatchObject({ id: 'default', metrics: { gunAsiri: min } });
    const none = rows.find((r) => r.id === 'noGunAsiri');
    if (none) expect(none.metrics.gunAsiri).toBeLessThanOrEqual(min);
  });
});
