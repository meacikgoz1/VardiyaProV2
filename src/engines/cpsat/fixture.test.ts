/**
 * Python testlerinin ve `scripts/cpsat_check.py`'nin kullandığı Aralık 2026 tel modelleri TS'den üretilir.
 * Kural türetimi değişirse bu test düşer; `UPDATE_FIXTURES=1 npx vitest run src/engines/cpsat/fixture.test.ts` ile yenilenir.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { buildWireModel } from '../../core/wire';
import { runBuild } from '../../store/buildRun';
import { decemberCases } from './testCases';

const FILE = 'ortools-service/fixtures/aralik2026.json';

/** `DUMP_TS=1`: `scripts/cpsat_check.py` için telefon motorunun sonuçlarıyla birlikte döker. */
it.skipIf(!process.env.DUMP_TS)('telefon motoru sonuçlarını dök', async () => {
  const out = [];
  for (const c of decemberCases()) {
    const r = await runBuild({ ...c.args, acceptClamp: true });
    const rows = r.ok ? c.input.staff.map((s) => c.input.calendar.days.map((d) => ({ NOBET: 'N', MESAI: 'M' } as Record<string, string>)[r.cells[s.id][d.day].t] ?? '.').join('')) : null;
    out.push({ name: c.name, model: buildWireModel(c.input).model, ts: { ok: r.ok, rows } });
  }
  writeFileSync('scripts/lex_instances.json', `${JSON.stringify(out)}\n`);
}, 60000);

it('Aralık 2026 tel modelleri güncel', () => {
  const now = decemberCases().map((c) => ({ name: c.name, model: buildWireModel(c.input).model }));
  const text = `${JSON.stringify(now, null, 1)}\n`;
  if (process.env.UPDATE_FIXTURES) writeFileSync(FILE, text);
  expect(JSON.parse(readFileSync(FILE, 'utf8'))).toEqual(now);
});
