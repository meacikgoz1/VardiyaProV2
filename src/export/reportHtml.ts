import { DOW_TR_SHORT, MONTHS_TR } from '../core/types';
import type { ExportArgs } from './excel';
import { COLORS, countDay, dayFill, dayText, formatDateTR, leaveRuns, netOvertime, round1, statOf } from './shared';

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const css = (argb: string) => '#' + argb.slice(2);

function overtimeChart(args: ExportArgs): string {
  const { staff, stats } = args;
  const rows = staff.map((s) => ({ name: s.name, v: netOvertime(statOf(stats, s.id)) }));
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.v)));
  const rowH = 22;
  const labelW = 190;
  const half = 260;
  const W = labelW + half * 2 + 60;
  const H = rows.length * rowH + 30;
  const zeroX = labelW + half;
  let body = `<line x1="${zeroX}" y1="10" x2="${zeroX}" y2="${H - 10}" stroke="#555" stroke-width="1"/>`;
  rows.forEach((r, i) => {
    const y = 15 + i * rowH;
    const w = (Math.abs(r.v) / max) * half;
    const pos = r.v >= 0;
    const x = pos ? zeroX : zeroX - w;
    const color = pos ? css(COLORS.pos) : css(COLORS.neg);
    const lx = pos ? zeroX + w + 4 : zeroX - w - 4;
    body +=
      `<text x="${labelW - 6}" y="${y + 12}" text-anchor="end" font-size="11">${escapeHtml(r.name)}</text>` +
      `<rect x="${x.toFixed(1)}" y="${y}" width="${w.toFixed(1)}" height="16" fill="${color}"/>` +
      `<text x="${lx.toFixed(1)}" y="${y + 12}" text-anchor="${pos ? 'start' : 'end'}" font-size="11">${round1(r.v)}</text>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Fazla mesai karşılaştırması">${body}</svg>`;
}

export function buildReportHtml(args: ExportArgs): string {
  const { cal, staff, cells, stats, settings } = args;
  const unit = settings.unitName || 'ANESTEZİ BİRİMİ';
  const title = `${unit} ${MONTHS_TR[cal.month - 1]} ${cal.year} MESAİ LİSTESİ`;
  const ids = staff.map((s) => s.id);

  const th = (inner: string, bg?: string, extra = '') =>
    `<th style="${bg ? `background:${css(bg)};` : ''}"${extra}>${inner}</th>`;
  let grid = '<table class="grid"><thead><tr>';
  grid += th('SIRA', COLORS.header, ' rowspan="2"') + th('ADI SOYADI', COLORS.header, ' rowspan="2"');
  for (const di of cal.days) grid += th(String(di.day), dayFill(di) ?? COLORS.white);
  const sh = ['NORMAL MESAİ SAATİ', 'NÖBET SAATİ', 'NÖBET SAYISI', 'FAZLA MESAİ SAATİ', 'YILLIK İZİN GÜNÜ', 'BOŞ GÜN SAYISI'];
  for (const h of sh) grid += th(h, COLORS.header, ' rowspan="2" class="sum"');
  grid += '</tr><tr>';
  for (const di of cal.days) grid += th(DOW_TR_SHORT[di.dow], dayFill(di) ?? COLORS.white, ' class="dow"');
  grid += '</tr></thead><tbody>';

  const totals = [0, 0, 0, 0, 0, 0];
  staff.forEach((s, i) => {
    const p = statOf(stats, s.id);
    const vals = [p?.mesaiHours ?? 0, p?.nobetHours ?? 0, p?.nobetCount ?? 0, netOvertime(p), p?.leaveDays ?? 0, p?.freeDays ?? 0].map(round1);
    vals.forEach((v, k) => (totals[k] += v));
    grid += `<tr><td>${i + 1}</td><td class="name">${escapeHtml(s.name)}</td>`;
    const runs = leaveRuns(cal, cells[s.id]);
    for (let d = 1; d <= cal.daysInMonth; d++) {
      const run = runs.find((r) => r.from === d);
      if (run) {
        grid += `<td colspan="${run.to - run.from + 1}" class="izin" style="background:${css(COLORS.izin)}">YILLIK İZİN</td>`;
        d = run.to;
        continue;
      }
      const di = cal.days[d - 1];
      const t = cells[s.id]?.[d]?.t;
      const bg = t === 'NOBET' ? COLORS.nobet : dayFill(di);
      grid += `<td${t === 'NOBET' ? ' class="n"' : ''}${bg ? ` style="background:${css(bg)}"` : ''}>${dayText(cells, s.id, d, settings).replace('\n', '<br>')}</td>`;
    }
    for (const v of vals) grid += `<td class="sum">${v}</td>`;
    grid += '</tr>';
  });
  grid += `<tr class="tot"><td colspan="2">TOPLAM</td><td colspan="${cal.daysInMonth}"></td>${totals.map((v) => `<td class="sum">${round1(v)}</td>`).join('')}</tr>`;
  for (const [label, t] of [['NÖBETÇİ SAYISI', 'NOBET'], ['MESAİ SAYISI', 'MESAI']] as const) {
    grid += `<tr class="tot"><td colspan="2">${label}</td>`;
    for (const di of cal.days) {
      const bg = dayFill(di);
      grid += `<td${bg ? ` style="background:${css(bg)}"` : ''}>${countDay(cells, ids, di.day, t)}</td>`;
    }
    grid += `<td colspan="6"></td></tr>`;
  }
  grid += '</tbody></table>';

  const hols = cal.days.filter((d) => d.holiday);
  const legend =
    `<div class="legend"><span><b class="sw" style="background:${css(COLORS.nobet)}"></b> Nöbet: ${escapeHtml(settings.nobetStart)} – ertesi gün ${escapeHtml(settings.nobetStart)} (24 saat)</span>` +
    `<span>Mesai: ${escapeHtml(settings.mesaiStart)} – ${escapeHtml(settings.mesaiEnd)}</span>` +
    `<span><b class="sw" style="background:${css(COLORS.yellow)}"></b> Hafta sonu / resmî tatil</span>` +
    `<span><b class="sw" style="background:${css(COLORS.izin)}"></b> YILLIK İZİN</span></div>` +
    (hols.length
      ? `<div class="legend"><b>Resmî tatiller:</b> ${hols
          .map((d) => `${escapeHtml(d.holiday!.name)} (${formatDateTR(d.date)})`)
          .join('; ')}</div>`
      : '');

  const heads = ['Personel', 'Nöbet Sayısı', 'Nöbet Saati', 'Mesai Sayısı', 'Mesai Saati', 'Hafta Sonu Çalışma (saat)', 'Resmî Tatil Çalışma (saat)', 'Toplam Fiilî Çalışma', 'Normal Hedef', 'İzin Günü', 'Düzeltilmiş Hedef', 'Fazla Mesai', 'Çalışma Eksiği', 'Boş Gün', 'Gün Aşırı Nöbet'];
  let rep = `<table class="rep"><thead><tr>${heads.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>`;
  for (const s of staff) {
    const p = statOf(stats, s.id);
    const v = [p?.nobetCount, p?.nobetHours, p?.mesaiCount, p?.mesaiHours, p?.weekendHours, p?.holidayHours, p?.totalHours, p?.baseTarget, p?.leaveDays, p?.target, p?.overtime, p?.deficit, p?.freeDays, p?.gunAsiriCount].map((x) => round1(x ?? 0));
    rep += `<tr><td class="name">${escapeHtml(s.name)}</td>${v.map((x) => `<td>${x}</td>`).join('')}</tr>`;
  }
  rep += '</tbody></table>';

  const r2 = (n: number) => Math.round(n * 100) / 100;
  const summary =
    `<table class="rep summ"><tbody>` +
    [
      ['Fazla mesai min', stats.overtimeMin],
      ['Fazla mesai max', stats.overtimeMax],
      ['Fazla mesai fark', stats.overtimeRange],
      ['Fazla mesai ortalama', stats.overtimeMean],
      ['Fazla mesai standart sapma', stats.overtimeStd],
      ['Toplam nöbet', stats.totalNobet],
      ['Toplam mesai', stats.totalMesai],
    ]
      .map(([l, v]) => `<tr><th>${l}</th><td>${r2(v as number)}</td></tr>`)
      .join('') +
    `</tbody></table>`;

  // İmza blokları (en çok 3: unvan + ad soyad) — resmî çıktı
  const signs = (args.settings.signatures ?? []).filter((x) => x && (x.title || x.name)).slice(0, 3);
  const signBlock = signs.length
    ? `<div class="signs">${signs
        .map((sg) => `<div class="sign"><div class="line"></div><b>${escapeHtml(sg.title)}</b><br>${escapeHtml(sg.name)}</div>`)
        .join('')}</div>`
    : '';

  return `<!DOCTYPE html>
<html lang="tr"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>
@page { size: A4 landscape; margin: 8mm; }
* { box-sizing: border-box; }
body { font-family: Arial, Helvetica, sans-serif; font-size: 9px; color: #000; margin: 0; }
h1 { text-align: center; font-size: 16px; margin: 0 0 6px; }
h2 { font-size: 12px; margin: 10px 0 4px; }
table { border-collapse: collapse; width: 100%; }
th, td { border: 1px solid #000; padding: 2px 1px; text-align: center; }
th { font-size: 8px; }
td.name { text-align: left; white-space: nowrap; padding: 2px 4px; }
table.grid td { font-size: 6.5px; line-height: 1.15; }
table.grid td.name { font-size: 9px; }
td.n, td.izin { font-weight: bold; }
td.izin { font-size: 8px; }
th.dow { font-size: 7px; }
th.sum { width: 38px; }
tr.tot td { font-weight: bold; background: #D9D9D9; }
tr.tot td[style] { background: inherit; }
.legend { margin-top: 6px; display: flex; gap: 14px; flex-wrap: wrap; font-size: 9px; }
.sw { display: inline-block; width: 10px; height: 10px; border: 1px solid #000; vertical-align: middle; }
table.rep th { background: #D9D9D9; }
table.summ { width: auto; margin-top: 8px; }
table.summ th { text-align: left; padding: 2px 6px; }
.pb { page-break-before: always; }
.signs { display: flex; justify-content: space-around; margin-top: 18px; font-size: 10px; text-align: center; }
.sign { min-width: 160px; }
.sign .line { border-top: 1px solid #000; margin: 26px 0 4px; }
* { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
</style></head><body>
<h1>${escapeHtml(title)}</h1>
${grid}
${legend}
${signBlock}
<div class="pb"></div>
<h2>Personel Raporu</h2>
${rep}
${summary}
<h2>Fazla Mesai Karşılaştırması (net saat)</h2>
${overtimeChart(args)}
</body></html>`;
}
