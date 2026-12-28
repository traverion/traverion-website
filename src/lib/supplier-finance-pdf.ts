import { PDFDocument, rgb, type PDFFont, type PDFPage, type RGB } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { formatBpsAsPercent } from './commercial-money';
import { formatIncomeMoney } from './money';
import { formatMinorMoney } from './supplier-income';

export type EarningsStatementInput = {
  reference: string;
  issueDate: string;
  supplierName: string | null;
  supplierAddress: string | null;
  businessId: string | null;
  vatId: string | null;
  bookingReference: string;
  experience: string;
  activityDate: string | null;
  purchaseDate: string | null;
  currency: string;
  grossMinor: number;
  commissionMinor: number;
  commissionBps: number;
  netMinor: number;
  payoutStatus: string;
};

export type PayoutStatementLine = {
  reference: string;
  experience: string;
  grossMinor: number | null;
  commissionMinor: number | null;
  commissionBps: number | null;
  netMinor: number;
  refundsMinor?: number | null;
  remainingGrossMinor?: number | null;
};

export type PayoutStatementInput = {
  reference: string;
  issueDate: string;
  supplierName: string | null;
  currency: string;
  periodStart: string;
  periodEnd: string;
  statusLabel: string;
  paidAt: string | null;
  paymentReference?: string | null;
  lines: PayoutStatementLine[];
  totalNetMinor: number;
  originalBookingRevenueMinor?: number | null;
  customerRefundsMinor?: number | null;
  remainingBookingRevenueMinor?: number | null;
  platformCommissionMinor?: number | null;
  supplierEarningsMinor?: number | null;
  previousNegativeBalanceMinor?: number | null;
  recoveryAppliedMinor?: number | null;
  otherAdjustmentsMinor?: number | null;
  outstandingDebtMinor?: number | null;
};

export type StatementPdfAssets = {
  regular: Uint8Array;
  semibold: Uint8Array;
  bold: Uint8Array;
  logoPng?: Uint8Array | null;
};

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN_X = 42;
const CONTENT_W = PAGE_W - MARGIN_X * 2;
const NAVY = rgb(0 / 255, 53 / 255, 128 / 255);
const INK = rgb(12 / 255, 17 / 255, 24 / 255);
const MUTED = rgb(71 / 255, 85 / 255, 105 / 255);
const LINE = rgb(226 / 255, 232 / 255, 240 / 255);
const SURFACE = rgb(244 / 255, 247 / 255, 251 / 255);
const WHITE = rgb(1, 1, 1);

function pdfEscape(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function pdfSafe(value: string): string {
  return pdfEscape(value.replace(/[^\x20-\x7E]/g, '?'));
}

/** Legacy Helvetica fallback used only when branded fonts cannot load. */
export function buildTextPdf(pages: string[][]): Uint8Array {
  const objects: string[] = [];
  const pageIds: number[] = [];
  let nextId = 3;
  const fontId = 3 + pages.length * 2;
  for (const lines of pages) {
    const pageId = nextId++;
    const contentId = nextId++;
    pageIds.push(pageId);
    const commands = ['BT', '/F1 10 Tf', '13 TL', '48 790 Td'];
    lines.forEach((line, index) => {
      if (index === 0) commands.push(`(${pdfSafe(line)}) Tj`);
      else commands.push(`T* (${pdfSafe(line)}) Tj`);
    });
    commands.push('ET');
    const stream = commands.join('\n');
    objects[contentId] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
    objects[pageId] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${contentId} 0 R /Resources << /Font << /F1 ${fontId} 0 R >> >> >>`;
  }
  objects[1] = `<< /Type /Catalog /Pages 2 0 R >>`;
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;
  objects[fontId] = `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>`;
  let body = '%PDF-1.4\n';
  const offsets: number[] = [0];
  const maxId = fontId;
  for (let id = 1; id <= maxId; id += 1) {
    offsets[id] = body.length;
    body += `${id} 0 obj\n${objects[id] ?? '<< >>'}\nendobj\n`;
  }
  const xrefAt = body.length;
  body += `xref\n0 ${maxId + 1}\n`;
  body += '0000000000 65535 f \n';
  for (let id = 1; id <= maxId; id += 1) {
    body += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  }
  body += `trailer << /Size ${maxId + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF`;
  return new TextEncoder().encode(body);
}

export function earningsStatementLines(input: EarningsStatementInput): string[] {
  const rate = formatBpsAsPercent(input.commissionBps);
  return [
    'TRAVERION',
    'Supplier earnings statement',
    `Reference: ${input.reference}`,
    `Issue date: ${input.issueDate}`,
    '',
    'This statement reports the commercial split frozen on the booking record.',
    'It is not a VAT invoice. Traverion does not add tax on this statement.',
    'It is not proof that money was transferred to the supplier.',
    '',
    'Supplier',
    input.supplierName || 'Legal name not on file',
    input.supplierAddress || 'Registered address not on file',
    input.businessId ? `Business ID: ${input.businessId}` : 'Business ID: not on file',
    input.vatId ? `VAT ID: ${input.vatId}` : 'VAT ID: not on file',
    '',
    `Booking: ${input.bookingReference}`,
    `Experience: ${input.experience}`,
    `Activity date: ${input.activityDate || 'Not set'}`,
    `Purchase date: ${input.purchaseDate || 'Not set'}`,
    `Payout status: ${input.payoutStatus}`,
    '',
    `Customer booking amount: ${formatMinorMoney(input.grossMinor, input.currency)}`,
    `Traverion commission (${rate}): -${formatMinorMoney(input.commissionMinor, input.currency)}`,
    `Net supplier earnings: ${formatMinorMoney(input.netMinor, input.currency)}`,
  ];
}

export function payoutStatementLines(input: PayoutStatementInput): string[] {
  const lines = [
    'TRAVERION',
    'Supplier payout statement',
    `Reference: ${input.reference}`,
    `Issue date: ${input.issueDate}`,
    '',
    input.paidAt
      ? 'This statement lists net booking earnings included in a confirmed payout record.'
      : 'This preparation statement lists the amounts included in a prepared payout period. It is not a bank payout.',
    'It is not a VAT invoice. Tax and VAT figures are not invented on this statement.',
    input.paidAt
      ? `Payment recorded at ${input.paidAt}.`
      : 'No completion time is recorded. This is not proof of transfer.',
    input.paymentReference
      ? `Payment confirmation reference: ${input.paymentReference}`
      : 'Payment confirmation reference: not on file',
    '',
    'Supplier',
    input.supplierName || 'Legal name not on file',
    '',
    `Period: ${input.periodStart} to ${input.periodEnd}`,
    `Status: ${input.statusLabel}`,
    `Currency: ${input.currency.toUpperCase()}`,
    '',
    'Included earnings',
  ];
  if (input.lines.length === 0) {
    lines.push('Itemized bookings are not on this record.');
  }
  for (const line of input.lines) {
    lines.push(`${line.reference}  ${line.experience}`);
    if (line.grossMinor != null) {
      lines.push(
        `  Original booking revenue ${formatMinorMoney(line.grossMinor, input.currency)}`
      );
    }
    if (line.refundsMinor != null) {
      lines.push(`  Customer refunds ${formatMinorMoney(line.refundsMinor, input.currency)}`);
    }
    if (line.remainingGrossMinor != null) {
      lines.push(
        `  Remaining booking revenue ${formatMinorMoney(line.remainingGrossMinor, input.currency)}`
      );
    }
    if (line.commissionMinor != null && line.commissionBps != null) {
      lines.push(
        `  Platform commission (${formatBpsAsPercent(line.commissionBps)}) -${formatMinorMoney(line.commissionMinor, input.currency)}`
      );
    }
    lines.push(`  Supplier earnings ${formatMinorMoney(line.netMinor, input.currency)}`);
  }
  lines.push('');
  if (input.originalBookingRevenueMinor != null) {
    lines.push(`Original booking revenue: ${formatMinorMoney(input.originalBookingRevenueMinor, input.currency)}`);
  }
  if (input.customerRefundsMinor != null) {
    lines.push(`Customer refunds: ${formatMinorMoney(input.customerRefundsMinor, input.currency)}`);
  }
  if (input.remainingBookingRevenueMinor != null) {
    lines.push(`Remaining booking revenue: ${formatMinorMoney(input.remainingBookingRevenueMinor, input.currency)}`);
  }
  if (input.platformCommissionMinor != null) {
    lines.push(`Platform commission: ${formatMinorMoney(input.platformCommissionMinor, input.currency)}`);
  }
  if (input.supplierEarningsMinor != null) {
    lines.push(`Supplier earnings: ${formatMinorMoney(input.supplierEarningsMinor, input.currency)}`);
  }
  if (input.previousNegativeBalanceMinor != null) {
    lines.push(`Previous negative balance: ${formatMinorMoney(input.previousNegativeBalanceMinor, input.currency)}`);
  }
  if (input.recoveryAppliedMinor != null) {
    lines.push(`Recovery applied: ${formatMinorMoney(input.recoveryAppliedMinor, input.currency)}`);
  }
  if (input.otherAdjustmentsMinor != null) {
    lines.push(`Other adjustments: ${formatMinorMoney(input.otherAdjustmentsMinor, input.currency)}`);
  }
  lines.push(`Final payable amount: ${formatMinorMoney(input.totalNetMinor, input.currency)}`);
  lines.push(`Net amount payable to supplier: ${formatMinorMoney(input.totalNetMinor, input.currency)}`);
  if (input.outstandingDebtMinor != null) {
    lines.push(`Outstanding debt: ${formatMinorMoney(input.outstandingDebtMinor, input.currency)}`);
  }
  return lines;
}

function money(minor: number, currency: string): string {
  return formatIncomeMoney(minor / 100, currency);
}

function wrapText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];
  const lines: string[] = [];
  let current = words[0] ?? '';
  for (const word of words.slice(1)) {
    const next = `${current} ${word}`;
    if (font.widthOfTextAtSize(next, size) <= maxWidth) current = next;
    else {
      lines.push(current);
      current = word;
    }
  }
  lines.push(current);
  return lines;
}

class StatementDoc {
  doc: PDFDocument;
  page: PDFPage;
  y: number;
  pageIndex = 1;
  regular: PDFFont;
  semibold: PDFFont;
  bold: PDFFont;
  logo: Awaited<ReturnType<PDFDocument['embedPng']>> | null;
  title: string;
  reference: string;

  constructor(
    doc: PDFDocument,
    fonts: { regular: PDFFont; semibold: PDFFont; bold: PDFFont },
    logo: Awaited<ReturnType<PDFDocument['embedPng']>> | null,
    title: string,
    reference: string
  ) {
    this.doc = doc;
    this.regular = fonts.regular;
    this.semibold = fonts.semibold;
    this.bold = fonts.bold;
    this.logo = logo;
    this.title = title;
    this.reference = reference;
    this.page = doc.addPage([PAGE_W, PAGE_H]);
    this.y = PAGE_H;
    this.drawHeader(true);
  }

  drawHeader(first: boolean) {
    this.page.drawRectangle({ x: 0, y: PAGE_H - 78, width: PAGE_W, height: 78, color: NAVY });
    let textX = MARGIN_X;
    if (this.logo) {
      const h = 34;
      const w = (this.logo.width / this.logo.height) * h;
      this.page.drawImage(this.logo, { x: MARGIN_X, y: PAGE_H - 56, width: w, height: h });
      textX = MARGIN_X + w + 10;
    }
    this.page.drawText('TRAVERION', {
      x: textX,
      y: PAGE_H - 36,
      size: 11,
      font: this.bold,
      color: WHITE,
    });
    this.page.drawText(first ? this.title : `${this.title} · continued`, {
      x: textX,
      y: PAGE_H - 54,
      size: 13,
      font: this.semibold,
      color: WHITE,
    });
    const ref = this.reference;
    const refW = this.regular.widthOfTextAtSize(ref, 9);
    this.page.drawText(ref, {
      x: PAGE_W - MARGIN_X - refW,
      y: PAGE_H - 42,
      size: 9,
      font: this.regular,
      color: WHITE,
    });
    this.y = PAGE_H - 102;
  }

  ensure(space: number) {
    if (this.y - space > 56) return;
    this.drawFooter();
    this.pageIndex += 1;
    this.page = this.doc.addPage([PAGE_W, PAGE_H]);
    this.drawHeader(false);
  }

  drawFooter() {
    this.page.drawLine({
      start: { x: MARGIN_X, y: 36 },
      end: { x: PAGE_W - MARGIN_X, y: 36 },
      thickness: 0.6,
      color: LINE,
    });
    this.page.drawText('Traverion · Supplier finance', {
      x: MARGIN_X,
      y: 22,
      size: 8,
      font: this.regular,
      color: MUTED,
    });
    const label = `Page ${this.pageIndex}`;
    this.page.drawText(label, {
      x: PAGE_W - MARGIN_X - this.regular.widthOfTextAtSize(label, 8),
      y: 22,
      size: 8,
      font: this.regular,
      color: MUTED,
    });
  }

  section(label: string) {
    this.ensure(28);
    this.y -= 8;
    this.page.drawText(label.toUpperCase(), {
      x: MARGIN_X,
      y: this.y,
      size: 8.5,
      font: this.bold,
      color: NAVY,
    });
    this.y -= 8;
    this.page.drawLine({
      start: { x: MARGIN_X, y: this.y },
      end: { x: PAGE_W - MARGIN_X, y: this.y },
      thickness: 0.8,
      color: LINE,
    });
    this.y -= 16;
  }

  metaRow(label: string, value: string) {
    this.ensure(16);
    this.page.drawText(label, { x: MARGIN_X, y: this.y, size: 9, font: this.regular, color: MUTED });
    const lines = wrapText(value, this.semibold, 9.5, CONTENT_W - 150);
    lines.forEach((line, index) => {
      if (index > 0) {
        this.y -= 13;
        this.ensure(16);
      }
      this.page.drawText(line, {
        x: MARGIN_X + 150,
        y: this.y,
        size: 9.5,
        font: this.semibold,
        color: INK,
      });
    });
    this.y -= 16;
  }

  paragraph(text: string, color: RGB = MUTED) {
    const lines = wrapText(text, this.regular, 8.5, CONTENT_W);
    for (const line of lines) {
      this.ensure(13);
      this.page.drawText(line, { x: MARGIN_X, y: this.y, size: 8.5, font: this.regular, color });
      this.y -= 12;
    }
  }

  tableHeader(columns: Array<{ label: string; x: number; align?: 'left' | 'right'; width: number }>) {
    this.ensure(22);
    this.page.drawRectangle({
      x: MARGIN_X,
      y: this.y - 6,
      width: CONTENT_W,
      height: 20,
      color: SURFACE,
    });
    for (const col of columns) {
      const textW = this.semibold.widthOfTextAtSize(col.label, 8);
      const x = col.align === 'right' ? col.x + col.width - textW : col.x;
      this.page.drawText(col.label, { x, y: this.y, size: 8, font: this.semibold, color: MUTED });
    }
    this.y -= 20;
  }

  tableRow(
    cells: Array<{ text: string; x: number; align?: 'left' | 'right'; width: number; bold?: boolean }>,
    emphasize = false
  ) {
    this.ensure(18);
    if (emphasize) {
      this.page.drawRectangle({
        x: MARGIN_X,
        y: this.y - 5,
        width: CONTENT_W,
        height: 18,
        color: SURFACE,
      });
    }
    for (const cell of cells) {
      const font = cell.bold || emphasize ? this.semibold : this.regular;
      const clipped = wrapText(cell.text, font, 9, cell.width)[0] ?? '';
      const textW = font.widthOfTextAtSize(clipped, 9);
      const x = cell.align === 'right' ? cell.x + cell.width - textW : cell.x;
      this.page.drawText(clipped, { x, y: this.y, size: 9, font, color: INK });
    }
    this.y -= 16;
  }

  finish(): Promise<Uint8Array> {
    this.drawFooter();
    return this.doc.save();
  }
}

async function createDoc(title: string, reference: string, assets: StatementPdfAssets): Promise<StatementDoc> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const regular = await doc.embedFont(assets.regular, { subset: true });
  const semibold = await doc.embedFont(assets.semibold, { subset: true });
  const bold = await doc.embedFont(assets.bold, { subset: true });
  let logo = null;
  if (assets.logoPng && assets.logoPng.byteLength > 0) {
    try {
      logo = await doc.embedPng(assets.logoPng);
    } catch {
      logo = null;
    }
  }
  return new StatementDoc(doc, { regular, semibold, bold }, logo, title, reference);
}

export async function loadStatementPdfAssets(): Promise<StatementPdfAssets> {
  const read = async (path: string) => {
    const res = await fetch(path);
    if (!res.ok) throw new Error(`Could not load ${path}`);
    return new Uint8Array(await res.arrayBuffer());
  };
  const [regular, semibold, bold, logoPng] = await Promise.all([
    read('/fonts/PlusJakartaSans-Regular.ttf'),
    read('/fonts/PlusJakartaSans-SemiBold.ttf'),
    read('/fonts/PlusJakartaSans-Bold.ttf'),
    read('/traverionlogotransparent.png').catch(() => null),
  ]);
  return { regular, semibold, bold, logoPng };
}

export async function earningsStatementPdf(
  input: EarningsStatementInput,
  assets?: StatementPdfAssets
): Promise<Uint8Array> {
  try {
    const loaded = assets ?? (await loadStatementPdfAssets());
    const doc = await createDoc('Supplier earnings statement', input.reference, loaded);
    doc.metaRow('Issue date', input.issueDate);
    doc.metaRow('Booking', input.bookingReference);
    doc.section('Supplier');
    doc.metaRow('Legal name', input.supplierName || 'Legal name not on file');
    doc.metaRow('Registered address', input.supplierAddress || 'Registered address not on file');
    doc.metaRow('Business ID', input.businessId || 'Not on file');
    doc.metaRow('VAT ID', input.vatId || 'Not on file');
    doc.section('Booking');
    doc.metaRow('Experience', input.experience);
    doc.metaRow('Activity date', input.activityDate || 'Not set');
    doc.metaRow('Purchase date', input.purchaseDate || 'Not set');
    doc.metaRow('Payout status', input.payoutStatus);
    doc.section('Amounts');
    const descX = MARGIN_X + 8;
    const amountX = PAGE_W - MARGIN_X - 118;
    doc.tableHeader([
      { label: 'Description', x: descX, width: 300 },
      { label: 'Amount', x: amountX, width: 110, align: 'right' },
    ]);
    doc.tableRow([
      { text: 'Customer booking amount', x: descX, width: 300 },
      { text: money(input.grossMinor, input.currency), x: amountX, width: 110, align: 'right' },
    ]);
    doc.tableRow([
      { text: `Traverion commission (${formatBpsAsPercent(input.commissionBps)})`, x: descX, width: 300 },
      { text: `−${money(input.commissionMinor, input.currency)}`, x: amountX, width: 110, align: 'right' },
    ]);
    doc.tableRow(
      [
        { text: 'Net supplier earnings', x: descX, width: 300, bold: true },
        { text: money(input.netMinor, input.currency), x: amountX, width: 110, align: 'right', bold: true },
      ],
      true
    );
    doc.y -= 10;
    doc.section('Disclosures');
    doc.paragraph('This statement reports the commercial split frozen on the booking record.');
    doc.paragraph('It is not a VAT invoice. Traverion does not add tax on this statement.');
    doc.paragraph('It is not proof that money was transferred to the supplier.');
    return await doc.finish();
  } catch {
    return statementPdf(earningsStatementLines(input));
  }
}

export async function payoutStatementPdf(
  input: PayoutStatementInput,
  assets?: StatementPdfAssets
): Promise<Uint8Array> {
  try {
    const loaded = assets ?? (await loadStatementPdfAssets());
    const title = input.paidAt ? 'Supplier payout statement' : 'Supplier payout preparation statement';
    const doc = await createDoc(title, input.reference, loaded);
    doc.metaRow('Issue date', input.issueDate);
    doc.metaRow('Period', `${input.periodStart} to ${input.periodEnd}`);
    doc.metaRow('Status', input.statusLabel);
    doc.metaRow('Currency', input.currency.toUpperCase());
    if (input.paidAt) doc.metaRow('Payment recorded', input.paidAt);
    doc.metaRow(
      'Payment confirmation',
      input.paymentReference || 'Not on file'
    );
    doc.section('Supplier');
    doc.metaRow('Legal name', input.supplierName || 'Legal name not on file');
    doc.section('Included earnings');
    if (input.lines.length === 0) {
      doc.paragraph('Itemized bookings are not on this record.');
    } else {
      const refX = MARGIN_X + 8;
      const expX = MARGIN_X + 92;
      const grossX = MARGIN_X + 268;
      const commX = MARGIN_X + 348;
      const netX = PAGE_W - MARGIN_X - 86;
      doc.tableHeader([
        { label: 'Booking', x: refX, width: 80 },
        { label: 'Experience', x: expX, width: 168 },
        { label: 'Revenue', x: grossX, width: 72, align: 'right' },
        { label: 'Commission', x: commX, width: 78, align: 'right' },
        { label: 'Earnings', x: netX, width: 78, align: 'right' },
      ]);
      for (const line of input.lines) {
        doc.tableRow([
          { text: line.reference, x: refX, width: 80 },
          { text: line.experience, x: expX, width: 168 },
          {
            text: line.grossMinor == null ? '—' : money(line.grossMinor, input.currency),
            x: grossX,
            width: 72,
            align: 'right',
          },
          {
            text: line.commissionMinor == null ? '—' : money(line.commissionMinor, input.currency),
            x: commX,
            width: 78,
            align: 'right',
          },
          { text: money(line.netMinor, input.currency), x: netX, width: 78, align: 'right' },
        ]);
        if (line.refundsMinor != null || line.remainingGrossMinor != null) {
          const bits = [
            line.refundsMinor != null ? `Refunds ${money(line.refundsMinor, input.currency)}` : null,
            line.remainingGrossMinor != null
              ? `Remaining ${money(line.remainingGrossMinor, input.currency)}`
              : null,
            line.commissionBps != null ? `Rate ${formatBpsAsPercent(line.commissionBps)}` : null,
          ].filter(Boolean);
          if (bits.length) doc.paragraph(bits.join(' · '));
        }
      }
    }
    doc.section('Totals');
    const labelX = MARGIN_X + 8;
    const valueX = PAGE_W - MARGIN_X - 130;
    const totals: Array<[string, number | null | undefined, boolean?]> = [
      ['Original booking revenue', input.originalBookingRevenueMinor],
      ['Customer refunds', input.customerRefundsMinor],
      ['Remaining booking revenue', input.remainingBookingRevenueMinor],
      ['Platform commission', input.platformCommissionMinor],
      ['Supplier earnings', input.supplierEarningsMinor],
      ['Previous negative balance', input.previousNegativeBalanceMinor],
      ['Recovery applied', input.recoveryAppliedMinor],
      ['Other adjustments', input.otherAdjustmentsMinor],
      ['Final payable amount', input.totalNetMinor, true],
      ['Net amount payable to supplier', input.totalNetMinor, true],
      ['Outstanding debt', input.outstandingDebtMinor],
    ];
    for (const [label, minor, emphasize] of totals) {
      if (minor == null && label !== 'Final payable amount' && label !== 'Net amount payable to supplier') continue;
      doc.tableRow(
        [
          { text: label, x: labelX, width: 300, bold: Boolean(emphasize) },
          {
            text: money(Number(minor ?? input.totalNetMinor), input.currency),
            x: valueX,
            width: 122,
            align: 'right',
            bold: Boolean(emphasize),
          },
        ],
        Boolean(emphasize)
      );
    }
    doc.y -= 10;
    doc.section('Disclosures');
    doc.paragraph(
      input.paidAt
        ? 'This statement lists net booking earnings included in a confirmed payout record.'
        : 'This preparation statement lists the amounts included in a prepared payout period. It is not a bank payout.'
    );
    doc.paragraph('It is not a VAT invoice. Tax and VAT figures are not invented on this statement.');
    doc.paragraph(
      input.paidAt
        ? `Payment recorded at ${input.paidAt}.`
        : 'No completion time is recorded. This is not proof of transfer.'
    );
    return await doc.finish();
  } catch {
    return statementPdf(payoutStatementLines(input));
  }
}

export function statementPdf(lines: string[]): Uint8Array {
  const pages: string[][] = [];
  for (let i = 0; i < lines.length; i += 46) pages.push(lines.slice(i, i + 46));
  return buildTextPdf(pages.length > 0 ? pages : [['TRAVERION', 'Empty statement']]);
}

export function downloadPdf(filename: string, bytes: Uint8Array): void {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function openPdf(bytes: Uint8Array): void {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  window.open(url, '_blank', 'noopener,noreferrer');
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
