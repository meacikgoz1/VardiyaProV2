// Kullanım: node scripts/i18n/merge.mjs <tr-parça.json> <en-parça.json>
// Parçaları src/i18n/locales/{tr,en}.json içindeki kökle derin birleştirir (var olanın üzerine yazar).
import { readFileSync, writeFileSync } from 'node:fs';
const merge = (a, b) => {
  for (const [k, v] of Object.entries(b)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) a[k] = merge(a[k] && typeof a[k] === 'object' ? a[k] : {}, v);
    else a[k] = v;
  }
  return a;
};
const [trPart, enPart] = process.argv.slice(2);
for (const [lang, part] of [['tr', trPart], ['en', enPart]]) {
  const file = `src/i18n/locales/${lang}.json`;
  const base = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify(merge(base, JSON.parse(readFileSync(part, 'utf8'))), null, 2) + '\n');
}
console.log('ok');
