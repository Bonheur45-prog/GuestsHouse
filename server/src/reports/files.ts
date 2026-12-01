import { formatMoney, type ReportCell, type ReportCellKind, type ReportDoc, type ReportTable } from '@gh/contracts';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';

/** How a cell reads on paper: money with its currency, percents with %, days as dates. */
export function cellText(v: ReportCell, kind: ReportCellKind, currency: string): string {
  if (v === null || v === undefined || v === '') return kind === 'text' ? '' : '–';
  if (typeof v === 'string') return v;
  if (kind === 'money') return formatMoney(v, currency);
  if (kind === 'percent') return `${v}%`;
  return v.toLocaleString('en');
}

const NAVY = '#0b3a8f';
const INK = '#0d2a63';
const MUTED = '#5b6b86';
const LINE = '#d9e1ee';
const SOFT = '#eef3fb';

/** A report as a PDF: A4, landscape when the tables are wide. */
export async function reportPdf(doc: ReportDoc): Promise<Buffer> {
  const wide = doc.tables.some((t) => t.columns.length > 5);
  const pdf = new PDFDocument({
    size: 'A4',
    layout: wide ? 'landscape' : 'portrait',
    margin: 40,
    bufferPages: true,
    info: { Title: doc.title, Author: doc.companyName },
  });
  const chunks: Buffer[] = [];
  pdf.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => pdf.on('end', () => resolve(Buffer.concat(chunks))));
  const left = pdf.page.margins.left;
  const width = pdf.page.width - left - pdf.page.margins.right;
  const bottom = () => pdf.page.height - pdf.page.margins.bottom - 20;

  pdf.fillColor(MUTED).fontSize(9).text(doc.companyName.toUpperCase(), left, 40);
  pdf.fillColor(INK).font('Helvetica-Bold').fontSize(20).text(doc.title);
  pdf.font('Helvetica').fontSize(10).fillColor(MUTED).text(doc.subtitle);
  pdf.moveDown(0.8);

  if (doc.figures.length) {
    const w = width / doc.figures.length;
    const y = pdf.y;
    doc.figures.forEach((f, i) => {
      const x = left + i * w;
      pdf.rect(x + 2, y, w - 4, 46).fill(SOFT);
      pdf
        .fillColor(MUTED)
        .fontSize(8)
        .text(f.label, x + 10, y + 8, { width: w - 20 });
      pdf
        .fillColor(f.tone === 'bad' && f.value ? '#c0262d' : INK)
        .font('Helvetica-Bold')
        .fontSize(13)
        .text(cellText(f.value, f.kind, doc.currency), x + 10, y + 22, { width: w - 20 });
      pdf.font('Helvetica');
    });
    pdf.y = y + 58;
  }

  for (const table of doc.tables) drawTable(pdf, table, doc.currency, left, width, bottom);

  if (doc.notes.length) {
    pdf.moveDown(0.5);
    pdf.fillColor(MUTED).fontSize(8);
    for (const n of doc.notes) pdf.text(n, left, pdf.y, { width });
  }

  const range = pdf.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    pdf.switchToPage(i);
    pdf
      .fillColor(MUTED)
      .fontSize(7)
      .text(
        `GuestsHouse, made ${new Date(doc.generatedAt).toISOString().slice(0, 16).replace('T', ' ')} UTC. Page ${i + 1} of ${range.count}.`,
        left,
        pdf.page.height - 30,
        { width, align: 'center', lineBreak: false },
      );
  }
  pdf.end();
  return done;
}

function drawTable(
  pdf: PDFKit.PDFDocument,
  table: ReportTable,
  currency: string,
  left: number,
  width: number,
  bottom: () => number,
) {
  const textCols = table.columns.filter((c) => c.kind === 'text').length;
  const numCols = table.columns.length - textCols;
  // Text columns get twice the room of number columns.
  const unit = width / (textCols * 2 + numCols);
  const widths = table.columns.map((c) => (c.kind === 'text' ? unit * 2 : unit));
  const rowHeight = (cells: string[], bold: boolean) => {
    pdf.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);
    return Math.max(...cells.map((c, i) => pdf.heightOfString(c, { width: widths[i]! - 8 }))) + 8;
  };
  const header = () => {
    const y = pdf.y;
    pdf.rect(left, y, width, 18).fill(NAVY);
    let x = left;
    table.columns.forEach((c, i) => {
      pdf
        .fillColor('#ffffff')
        .font('Helvetica-Bold')
        .fontSize(8)
        .text(c.label, x + 4, y + 5, {
          width: widths[i]! - 8,
          align: c.kind === 'text' ? 'left' : 'right',
          lineBreak: false,
        });
      x += widths[i]!;
    });
    pdf.y = y + 18;
  };
  if (pdf.y > bottom() - 60) pdf.addPage();
  pdf.fillColor(INK).font('Helvetica-Bold').fontSize(12).text(table.title, left, pdf.y);
  pdf.moveDown(0.3);
  header();
  const rows = table.rows.length ? table.rows : [];
  if (!rows.length) {
    pdf
      .fillColor(MUTED)
      .font('Helvetica')
      .fontSize(9)
      .text(table.empty ?? 'Nothing to show.', left + 4, pdf.y + 6);
    pdf.moveDown(1);
  }
  const all: { cells: Record<string, ReportCell>; bold: boolean }[] = [
    ...rows.map((r) => ({ cells: r, bold: false })),
    ...(table.total && rows.length ? [{ cells: table.total, bold: true }] : []),
  ];
  all.forEach((r, n) => {
    const texts = table.columns.map((c) => cellText(r.cells[c.key] ?? null, c.kind, currency));
    const h = rowHeight(texts, r.bold);
    if (pdf.y + h > bottom()) {
      pdf.addPage();
      header();
    }
    const y = pdf.y;
    if (r.bold) pdf.rect(left, y, width, h).fill(SOFT);
    else if (n % 2) pdf.rect(left, y, width, h).fill('#f9fbfe');
    let x = left;
    table.columns.forEach((c, i) => {
      pdf
        .fillColor(INK)
        .font(r.bold ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(8)
        .text(texts[i]!, x + 4, y + 4, { width: widths[i]! - 8, align: c.kind === 'text' ? 'left' : 'right' });
      x += widths[i]!;
    });
    pdf
      .moveTo(left, y + h)
      .lineTo(left + width, y + h)
      .strokeColor(LINE)
      .lineWidth(0.5)
      .stroke();
    pdf.y = y + h;
  });
  pdf.moveDown(1.2);
}

/** A report as an Excel workbook: one sheet, real numbers (money in whole units) so sums work. */
export async function reportXlsx(doc: ReportDoc): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'GuestsHouse';
  wb.created = new Date(doc.generatedAt);
  const ws = wb.addWorksheet(doc.title.slice(0, 31));
  ws.addRow([doc.companyName]).font = { size: 10, color: { argb: 'FF5B6B86' } };
  ws.addRow([doc.title]).font = { size: 16, bold: true, color: { argb: 'FF0D2A63' } };
  ws.addRow([doc.subtitle]).font = { color: { argb: 'FF5B6B86' } };
  ws.addRow([`Amounts in ${doc.currency}`]).font = { italic: true, color: { argb: 'FF5B6B86' } };
  ws.addRow([]);
  for (const f of doc.figures) {
    const r = ws.addRow([f.label, f.value]);
    r.getCell(1).font = { color: { argb: 'FF5B6B86' } };
    r.getCell(2).font = { bold: true };
    r.getCell(2).numFmt = f.kind === 'percent' ? '0"%"' : '#,##0';
  }
  if (doc.figures.length) ws.addRow([]);
  let widest = 1;
  for (const table of doc.tables) {
    widest = Math.max(widest, table.columns.length);
    ws.addRow([table.title]).font = { bold: true, size: 12, color: { argb: 'FF0D2A63' } };
    const head = ws.addRow(table.columns.map((c) => c.label));
    head.eachCell((cell, i) => {
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B3A8F' } };
      cell.alignment = { horizontal: table.columns[i - 1]!.kind === 'text' ? 'left' : 'right' };
    });
    const add = (cells: Record<string, ReportCell>, bold: boolean) => {
      const r = ws.addRow(table.columns.map((c) => (cells[c.key] === undefined ? null : cells[c.key])));
      table.columns.forEach((c, i) => {
        const cell = r.getCell(i + 1);
        if (c.kind === 'money' || c.kind === 'number') cell.numFmt = '#,##0.###';
        if (c.kind === 'percent') cell.numFmt = '0"%"';
        if (bold) cell.font = { bold: true };
      });
    };
    if (!table.rows.length)
      ws.addRow([table.empty ?? 'Nothing to show.']).font = { italic: true, color: { argb: 'FF5B6B86' } };
    for (const row of table.rows) add(row, false);
    if (table.total && table.rows.length) add(table.total, true);
    ws.addRow([]);
  }
  for (const n of doc.notes) ws.addRow([n]).font = { italic: true, color: { argb: 'FF5B6B86' } };
  for (let i = 1; i <= widest; i++) ws.getColumn(i).width = i === 1 ? 34 : 18;
  return Buffer.from(await wb.xlsx.writeBuffer());
}
