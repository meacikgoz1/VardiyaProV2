import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type Settings, type SolveInput, type Staff } from '../../core/types';
import { validateSchedule } from '../../core/validate';
import { buildMonthCalendar } from '../../core/calendar';
import { recomputeDerivedCells } from '../../core/hours';
import en from '../../i18n/locales/en.json';
import tr from '../../i18n/locales/tr.json';
import { runBuild } from '../../store/buildRun';
import { effectiveSettings } from '../../store/planning';
import { defaultRules, lastNightSplit, monthTarget, RULES, type ExCell, type RuleId } from './rules';

const base: Settings = { ...DEFAULT_SETTINGS };
const rule = (id: RuleId) => RULES.find((r) => r.id === id)!;
const withOpt = (id: RuleId, v: string, s: Settings = base): Settings => ({ ...s, ...rule(id).set(s, v) });
const LETTER: Record<string, string> = { NOBET: 'N', MESAI: 'M', DINLENME: 'D', IZIN: 'İ', BOS: '-', FREE: '?' };
const draw = (cells: ExCell[]) => cells.map((c) => (typeof c === 'object' ? c.text : LETTER[c])).join('');
const ex = (id: RuleId, v: string, s: Settings = base) => rule(id).example(withOpt(id, v, s));

describe('seçenekler', () => {
  it('her seçenek yazılıp geri okunur; her biri için TR ve EN metin var', () => {
    for (const r of RULES)
      for (const o of r.options) {
        expect(r.get(withOpt(r.id, o)), `${r.id}/${o}`).toBe(o);
        for (const dict of [tr, en]) {
          const d = (dict as unknown as { v3: { rules: Record<string, Record<string, string>> } }).v3.rules[r.id];
          expect(d.q && d[`o_${o}`] && d[`ex_${o}`], `${r.id}/${o}`).toBeTruthy();
        }
      }
  });
  it('varsayılanlar bugünkü davranıştır', () => {
    const d = defaultRules(base);
    for (const r of RULES.filter((x) => x.section !== 'hours')) expect(r.get(d), r.id).toBe(r.get(base));
    expect(buildMonthCalendar(2026, 12, [], d)).toEqual(buildMonthCalendar(2026, 12, [], base));
  });
});

describe('izin örnekleri motorun hesabıdır (4 Aralık Cuma … 14 Aralık Pazartesi)', () => {
  it('izne yakın hafta sonu', () => {
    expect(draw(ex('leaveWeekend', 'both').rows[0].cells)).toBe('?--İİİİİ--?');
    expect(draw(ex('leaveWeekend', 'before').rows[0].cells)).toBe('?--İİİİİ???');
    expect(draw(ex('leaveWeekend', 'after').rows[0].cells)).toBe('???İİİİİ--?');
    expect(draw(ex('leaveWeekend', 'none').rows[0].cells)).toBe('???İİİİİ???');
  });
  it('hafta ortası izin', () => {
    expect(draw(ex('leaveTouch', 'ifNeeded').rows[0].cells)).toBe('?--??İ??--?');
    expect(draw(ex('leaveTouch', 'nearest').rows[0].cells)).toBe('?--??İ??--?');
    expect(draw(ex('leaveTouch', 'adjacent').rows[0].cells)).toBe('?????İ?????');
    // Pazartesi–cuma izin iki tarafa da değer: kural değişse de boş kalır
    expect(draw(rule('leaveWeekend').example(withOpt('leaveTouch', 'adjacent')).rows[0].cells)).toBe('?--İİİİİ--?');
  });
  it('cuma nöbeti: cumartesi dinlenme, pazar boş', () => {
    expect(draw(ex('friday', 'ifNeeded').rows[0].cells)).toBe('?ND-İİİİİ');
    expect(ex('friday', 'never').rows[0].verdict).toBe('no');
    expect(ex('friday', 'free').rows[0].verdict).toBe('yes');
  });
  it('saat örnekleri', () => {
    expect(lastNightSplit(base)).toEqual({ thisMonth: '24', nextMonth: '0' });
    expect(lastNightSplit(withOpt('attribution', 'split'))).toEqual({ thisMonth: '15.5', nextMonth: '8.5' });
    expect(monthTarget(base)).toBe(184);
  });
});

describe('örnekteki "yazılır / yazılmaz" doğrulayıcıyla aynı', () => {
  // Örneği 7 Aralık Pazartesi'den başlatıp doğrulayıcıya sorar
  const hardCodes = (cells: ExCell[], s: Settings) => {
    const st: Staff = { id: 'x', name: 'x', active: true, canNobet: true, leaves: [], requestsEnabled: false, requests: [], createdAt: '' };
    const eff = effectiveSettings(s, {});
    const cal = buildMonthCalendar(2026, 12, [], eff);
    const prev = { nobetOnLastDay: [], nobetOnSecondLastDay: [] };
    const row: Record<number, { t: 'NOBET' | 'MESAI' | 'BOS' }> = {};
    for (let d = 1; d <= 31; d++) row[d] = { t: 'MESAI' };
    cells.forEach((c, i) => {
      row[7 + i] = { t: c === 'NOBET' ? 'NOBET' : c === 'MESAI' ? 'MESAI' : 'BOS' };
    });
    const v = validateSchedule(cal, [st], recomputeDerivedCells(cal, [st], { x: row }, prev), eff, prev);
    return v.filter((x) => x.severity === 'hard' && (x.code === 'GUN_ASIRI' || x.code === 'LONG_GAP')).map((x) => x.code);
  };
  it('gün aşırı', () => {
    const [bad, good] = ex('gunAsiri', 'hard').rows;
    expect(hardCodes(bad.cells, base)).toContain('GUN_ASIRI');
    expect(hardCodes(good.cells, base)).not.toContain('GUN_ASIRI');
    expect(hardCodes(bad.cells, withOpt('gunAsiri', 'soft'))).not.toContain('GUN_ASIRI');
  });
  it('boşluk sınırı', () => {
    for (const days of [2, 4, 5]) {
      const s: Settings = { ...base, gapRule: { mode: 'max_days', maxDays: days }, maxGap: days };
      const [good, bad] = rule('gap').example(s).rows;
      expect(hardCodes(good.cells, s), `${days}`).toEqual([]);
      expect(hardCodes(bad.cells, s), `${days}`).toEqual(['LONG_GAP']);
      expect(hardCodes(bad.cells, { ...s, gapMode: 'soft' })).toEqual([]);
    }
  });
});

describe('seçimler oluşturmaya gerçekten yansır', () => {
  const mk = (id: string, canNobet = true): Staff => ({ id, name: id, active: true, canNobet, leaves: [], requestsEnabled: false, requests: [], createdAt: '' });
  const spy = async (s: Settings) => {
    const seen: SolveInput[] = [];
    await runBuild({
      year: 2026, month: 12, staff: [mk('a'), mk('b'), mk('c'), mk('e', false)], settings: effectiveSettings(s, {}), holidays: [], demand: {}, cells: null,
      overrides: { e: { days: [8] } }, prev: { nobetOnLastDay: [], nobetOnSecondLastDay: [] },
      solve: async (i) => {
        seen.push(i);
        return { ok: false, diagnoses: [{ day: 9, message: '', suggestion: '', code: 'SEARCH_FAILED' }] };
      },
    });
    return seen;
  };
  const friday = async (v: string) => [...new Set((await spy(withOpt('friday', v, withOpt('leaveTouch', 'nearest')))).map((i) => !!i.settings.nobetBeforeLeaveWeekend))];

  it('cuma nöbeti: gerekirse / serbest / hiç', async () => {
    expect(await friday('ifNeeded')).toEqual([false, true]);
    expect(await friday('free')).toEqual([true]);
    expect(await friday('never')).toEqual([false]);
  });
  it('hafta ortası izne yakın hafta sonu: gerekirse / hep boş / değiyorsa', async () => {
    const touch = async (v: string) => [...new Set((await spy(withOpt('leaveTouch', v))).map((i) => i.calendar.leaveWeekend?.touch ?? 'nearest'))];
    expect(await touch('ifNeeded')).toEqual(['nearest', 'adjacent']);
    expect(await touch('nearest')).toEqual(['nearest']);
    expect(await touch('adjacent')).toEqual(['adjacent']);
  });
  it('fazladan mesai', async () => {
    expect((await spy(base))[0].settings.mesaiDemandMode).toBe('exact');
    expect((await spy(withOpt('extraMesai', 'yes')))[0].settings.mesaiDemandMode).toBe('min');
  });
  it('sadece mesai kişiye nöbet verilince kalan günler', async () => {
    expect((await spy(base))[0].locks.e).toMatchObject({ 7: 'MESAI', 8: 'NOBET', 10: 'MESAI' });
    expect((await spy(withOpt('autoMesai', 'no')))[0].locks.e).toEqual({ 8: 'NOBET' });
  });
});
