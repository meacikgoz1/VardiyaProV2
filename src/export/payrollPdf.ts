import { Platform } from 'react-native';
import { MONTHS_TR } from '../core/types';
import type { PayrollSummary } from '../engines/payrollEngine';
import { CURRENCY_SYMBOL, type Currency, type Locale } from '../i18n';

const MONTHS_EN = [
  'JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE',
  'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER',
];

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtMoney(amount: number, currency: Currency, locale: Locale): string {
  const sym = CURRENCY_SYMBOL[currency];
  const formatted = amount.toLocaleString(locale === 'en' ? 'en-US' : 'tr-TR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return locale === 'en' ? `${sym}${formatted}` : `${formatted} ${sym}`;
}

function shiftLabel(type: string, locale: Locale): string {
  const mapTr: Record<string, string> = {
    '24h': '24 Saat Nöbet',
    day: 'Gündüz',
    evening: 'Akşam',
    night: 'Gece',
    on_call: 'İcap Nöbeti',
    leave: 'Yıllık İzin',
    off: 'Boş',
  };
  const mapEn: Record<string, string> = {
    '24h': '24h Shift',
    day: 'Day Shift',
    evening: 'Evening Shift',
    night: 'Night Shift',
    on_call: 'On-Call',
    leave: 'Annual Leave',
    off: 'Off',
  };
  return (locale === 'en' ? mapEn[type] : mapTr[type]) ?? type;
}

export interface PayrollPdfMeta {
  unitName: string;
  templateName: string;
  currency: Currency;
  locale: Locale;
}

export function buildPayrollProofHtml(summary: PayrollSummary, meta: PayrollPdfMeta): string {
  const isEn = meta.locale === 'en';
  const monthName = isEn ? MONTHS_EN[summary.month - 1] : MONTHS_TR[summary.month - 1];
  const m = (v: number) => fmtMoney(v, meta.currency, meta.locale);
  const generatedAt = new Date().toLocaleString(isEn ? 'en-US' : 'tr-TR');

  const rowsHtml = summary.rows.length
    ? summary.rows
        .map((r) => {
          const flags: string[] = [];
          if (r.isHazardUnit) flags.push(isEn ? 'Hazard (+50%)' : 'Özellikli (+%50)');
          if (r.isHoliday) flags.push(r.holidayName ? r.holidayName : isEn ? 'Holiday' : 'Resmî Tatil');
          if (r.isWeekend) flags.push(isEn ? 'Weekend' : 'Hafta Sonu');
          return `<tr>
            <td>${esc(r.date)}</td>
            <td>${esc(shiftLabel(r.shiftType, meta.locale))}</td>
            <td>${esc(r.startTime)} – ${esc(r.endTime)}</td>
            <td class="num">${r.hours > 0 ? r.hours : '—'}</td>
            <td class="num">${r.nightHours > 0 ? r.nightHours : '—'}</td>
            <td class="num">${r.onCallHours > 0 ? r.onCallHours : '—'}</td>
            <td>${esc(flags.join(' · ') || '—')}</td>
          </tr>`;
        })
        .join('')
    : `<tr><td colspan="7" style="text-align:center;color:#666;">${isEn ? 'No recorded shifts for this month.' : 'Bu ay için kayıtlı vardiya bulunmuyor.'}</td></tr>`;

  const taxRows = summary.taxSimulation.slices
    .map(
      (s) =>
        `<tr>
          <td>${isEn ? 'Tax Bracket' : 'Vergi Dilimi'} (%${Math.round(s.rate * 100)})</td>
          <td class="num">${esc(m(s.taxableAmount))}</td>
          <td class="num">-${esc(m(s.taxAmount))}</td>
        </tr>`,
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="${isEn ? 'en' : 'tr'}">
<head>
  <meta charset="UTF-8" />
  <title>${esc(isEn ? 'Payroll & Overtime Proof Report' : 'Bordro & Mesai Kanıt Raporu')} — ${esc(monthName)} ${summary.year}</title>
  <style>
    @page { size: A4 portrait; margin: 14mm; }
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      color: #141414;
      background: #ffffff;
      margin: 0;
      padding: 0;
      font-size: 11px;
      line-height: 1.45;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #F26A0F;
      padding-bottom: 10px;
      margin-bottom: 14px;
    }
    .brand { font-size: 18px; font-weight: 900; color: #141414; letter-spacing: -0.3px; }
    .brand span { color: #F26A0F; }
    .meta { text-align: right; color: #555; font-size: 10px; }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 8px;
      margin-bottom: 14px;
    }
    .kpi {
      border: 1px solid #e5e5e5;
      border-radius: 8px;
      padding: 8px 10px;
      background: #fafafa;
    }
    .kpi.primary { border-color: #F26A0F; background: #fff7f0; }
    .kpi-label { font-size: 9.5px; color: #666; font-weight: 700; text-transform: uppercase; }
    .kpi-value { font-size: 15px; font-weight: 900; color: #141414; margin-top: 2px; }
    .kpi.primary .kpi-value { color: #d45500; }
    h2 {
      font-size: 12px;
      font-weight: 800;
      margin: 14px 0 6px;
      text-transform: uppercase;
      letter-spacing: 0.4px;
      color: #222;
    }
    table { width: 100%; border-collapse: collapse; margin-bottom: 10px; }
    th, td { border: 1px solid #ddd; padding: 5px 7px; text-align: left; }
    th { background: #141414; color: #fff; font-weight: 700; font-size: 10px; }
    td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
    tr:nth-child(even) td { background: #fafafa; }
    .total-row td { font-weight: 800; background: #fff7f0 !important; border-top: 2px solid #F26A0F; }
    .footer {
      margin-top: 18px;
      padding-top: 8px;
      border-top: 1px solid #ddd;
      display: flex;
      justify-content: space-between;
      color: #666;
      font-size: 9.5px;
    }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <div class="brand">Vardiya<span>Pro</span> — ${esc(isEn ? 'Payroll & Overtime Proof Report' : 'Bordro & Mesai Kanıt Raporu')}</div>
      <div style="margin-top:4px;color:#444;font-weight:600;">${esc(meta.unitName)} · ${esc(meta.templateName)} · ${esc(monthName)} ${summary.year}</div>
    </div>
    <div class="meta">
      <div>${esc(isEn ? 'Profile' : 'Profil')}: ${summary.profile}</div>
      <div>${esc(isEn ? 'Generated' : 'Oluşturulma')}: ${esc(generatedAt)}</div>
    </div>
  </div>

  <div class="kpi-grid">
    <div class="kpi primary">
      <div class="kpi-label">${esc(isEn ? 'Estimated Net Extra Pay' : 'Tahmini Net Ek Ödeme')}</div>
      <div class="kpi-value">${esc(m(summary.netExtraPay))}</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">${esc(isEn ? 'Overtime / Worked' : 'Fazla Mesai / Fiilî')}</div>
      <div class="kpi-value">${summary.overtimeHours}h / ${summary.totalWorkedHours}h</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">${esc(isEn ? 'Night / Holiday' : 'Gece / Tatil')}</div>
      <div class="kpi-value">${summary.nightHours}h / ${summary.holidayHours}h</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">${esc(isEn ? 'Mandatory / Leave Left' : 'Zorunlu / Kalan İzin')}</div>
      <div class="kpi-value">${summary.mandatoryHours}h · ${summary.remainingLeaveDays}d</div>
    </div>
  </div>

  <h2>${esc(isEn ? '1. Monthly Payroll Verification Summary' : '1. Ay Sonu Bordro Kontrol Özeti')}</h2>
  <table>
    <thead>
      <tr>
        <th>${esc(isEn ? 'Item' : 'Kalem')}</th>
        <th class="num">${esc(isEn ? 'Hours / Base' : 'Saat / Matrah')}</th>
        <th class="num">${esc(isEn ? 'Amount' : 'Tutar')}</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>${esc(isEn ? 'Normal Overtime Pay' : 'Normal Fazla Mesai / Nöbet')}</td>
        <td class="num">${summary.normalOvertimeHours} sa</td>
        <td class="num">${esc(m(summary.normalOvertimePay))}</td>
      </tr>
      ${
        summary.hazardOvertimePay > 0
          ? `<tr>
              <td>${esc(isEn ? 'Hazard Unit Overtime (+50%)' : 'Özellikli Birim Artırımlı (+%50)')}</td>
              <td class="num">${summary.hazardOvertimeHours} sa</td>
              <td class="num">${esc(m(summary.hazardOvertimePay))}</td>
            </tr>`
          : ''
      }
      ${
        summary.onCallPay > 0
          ? `<tr>
              <td>${esc(isEn ? 'On-Call Duty (40%)' : 'İcap Nöbeti (%40)')}</td>
              <td class="num">${summary.onCallHours} sa</td>
              <td class="num">${esc(m(summary.onCallPay))}</td>
            </tr>`
          : ''
      }
      ${
        summary.holidayBonusPay > 0
          ? `<tr>
              <td>${esc(isEn ? 'Public Holiday Bonus' : 'Bayram / Resmî Tatil Artırımı')}</td>
              <td class="num">${summary.holidayHours} sa</td>
              <td class="num">${esc(m(summary.holidayBonusPay))}</td>
            </tr>`
          : ''
      }
      ${
        summary.nightDiffPay > 0
          ? `<tr>
              <td>${esc(isEn ? 'Night Shift Differential' : 'Gece Çalışma Farkı')}</td>
              <td class="num">${summary.nightHours} sa</td>
              <td class="num">${esc(m(summary.nightDiffPay))}</td>
            </tr>`
          : ''
      }
      ${
        summary.weekendDiffPay > 0
          ? `<tr>
              <td>${esc(isEn ? 'Weekend Rate Differential' : 'Hafta Sonu Farkı')}</td>
              <td class="num">${summary.weekendHours} sa</td>
              <td class="num">${esc(m(summary.weekendDiffPay))}</td>
            </tr>`
          : ''
      }
      <tr class="total-row">
        <td>${esc(isEn ? 'Gross Total Extra Pay' : 'Brüt Toplam Ek Ödeme')}</td>
        <td class="num">—</td>
        <td class="num">${esc(m(summary.grossExtraPay))}</td>
      </tr>
      ${taxRows}
      ${
        summary.taxSimulation.stampTax > 0
          ? `<tr>
              <td>${esc(isEn ? 'Stamp Tax' : 'Damga Vergisi')}</td>
              <td class="num">—</td>
              <td class="num">-${esc(m(summary.taxSimulation.stampTax))}</td>
            </tr>`
          : ''
      }
      <tr class="total-row">
        <td>${esc(isEn ? 'Estimated Net Take-Home Pay' : 'Tahmini Net Ele Geçecek Tutar')}</td>
        <td class="num">—</td>
        <td class="num">${esc(m(summary.netExtraPay))}</td>
      </tr>
    </tbody>
  </table>

  <h2>${esc(isEn ? '2. Date-by-Date Shift Ledger' : '2. Tarih Tarih Vardiya ve Nöbet Dökümü')}</h2>
  <table>
    <thead>
      <tr>
        <th>${esc(isEn ? 'Date' : 'Tarih')}</th>
        <th>${esc(isEn ? 'Shift Type' : 'Vardiya Türü')}</th>
        <th>${esc(isEn ? 'Hours Range' : 'Saat Aralığı')}</th>
        <th class="num">${esc(isEn ? 'Worked (h)' : 'Çalışma (sa)')}</th>
        <th class="num">${esc(isEn ? 'Night (h)' : 'Gece (sa)')}</th>
        <th class="num">${esc(isEn ? 'On-Call (h)' : 'İcap (sa)')}</th>
        <th>${esc(isEn ? 'Tags / Flags' : 'Kırılım / Etiket')}</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
    </tbody>
  </table>

  <div class="footer">
    <div>VardiyaPro · ${esc(isEn ? 'Informational payroll verification document' : 'Bilgilendirme amaçlı kişisel bordro kontrol dökümü')}</div>
    <div>${esc(isEn ? 'Signature' : 'İmza')}: ________________________</div>
  </div>
</body>
</html>`;
}

export async function exportPayrollProofPdf(summary: PayrollSummary, meta: PayrollPdfMeta): Promise<void> {
  const html = buildPayrollProofHtml(summary, meta);

  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);
    const doc = iframe.contentWindow?.document;
    if (doc) {
      doc.open();
      doc.write(html);
      doc.close();
      iframe.contentWindow?.focus();
      setTimeout(() => {
        iframe.contentWindow?.print();
        setTimeout(() => {
          if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
        }, 1500);
      }, 200);
    }
    return;
  }

  const Print = await import('expo-print');
  const Sharing = await import('expo-sharing');
  const { uri } = await Print.printToFileAsync({ html });
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(uri, {
      mimeType: 'application/pdf',
      dialogTitle: `VardiyaPro_Bordro_${summary.year}_${String(summary.month).padStart(2, '0')}.pdf`,
    });
  }
}
