/**
 * Python testlerinin ve `scripts/cpsat_check.py`'nin kullandığı Aralık 2026 tel modelleri TS'den üretilir.
 * Kural türetimi değişirse bu test düşer; `UPDATE_FIXTURES=1 npx vitest run src/engines/cpsat/fixture.test.ts` ile yenilenir.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { buildWireModel } from '../../core/wire';
import { decemberCases } from './testCases';

const FILE = 'ortools-service/fixtures/aralik2026.json';

it('Aralık 2026 tel modelleri güncel', () => {
  const now = decemberCases().map((c) => ({ name: c.name, model: buildWireModel(c.input).model }));
  const text = `${JSON.stringify(now, null, 1)}\n`;
  if (process.env.UPDATE_FIXTURES) writeFileSync(FILE, text);
  expect(JSON.parse(readFileSync(FILE, 'utf8'))).toEqual(now);
});
