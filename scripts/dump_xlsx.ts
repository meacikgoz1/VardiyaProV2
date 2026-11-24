import ExcelJS from 'exceljs';
const wb = new ExcelJS.Workbook();
(async()=>{await wb.xlsx.readFile(process.argv[2]);
const ws = wb.getWorksheet(1)!;
for (let r = 3; r <= 12; r++) {
  const name = String(ws.getCell(r, 1).value ?? '').split('\n')[0];
  if (!name) continue;
  const n: number[] = [], l: string[] = [];
  for (let d = 1; d <= 30; d++) {
    const v = String(ws.getCell(r, 1 + d).value ?? '');
    if (v === '08:30\n08:30') n.push(d); else if (v.includes('İZİN') || v === 'Y.İ.') l.push(String(d));
  }
  console.log(name, 'nöbet:', n.join(','), 'izin:', l.join(','));
}
})();
