import * as XLSX from 'xlsx';

// Выгрузка листа/нескольких листов в .xlsx (этап 2 роадмапа).
// sheets: [{ name, rows: [[...], [...]] }]
export function exportExcel(filename, sheets) {
  const wb = XLSX.utils.book_new();
  for (const s of sheets) {
    const ws = XLSX.utils.aoa_to_sheet(s.rows);
    // ширины колонок по самой длинной ячейке (грубая оценка)
    const widths = (s.rows[0] || []).map((_, i) => {
      let max = 10;
      for (const row of s.rows) {
        const len = String(row[i] ?? '').length;
        if (len > max) max = len;
      }
      return { wch: Math.min(max + 2, 50) };
    });
    ws['!cols'] = widths;
    XLSX.utils.book_append_sheet(wb, ws, s.name);
  }
  XLSX.writeFile(wb, filename);
}