import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PDFDocument } from 'pdf-lib';
import html2canvas from 'html2canvas';
import BookingVoucher, { BOOKING_VOUCHER_CSS } from '../components/BookingVoucher';
import { bookingVoucherFileStem, type BookingVoucherModel } from './booking-voucher';

const FONT_HREF =
  'https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,600;9..144,700&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap';

function voucherDocumentHtml(model: BookingVoucherModel): string {
  const markup = renderToStaticMarkup(createElement(BookingVoucher, { model }));
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>${bookingVoucherFileStem(model.reference)}</title>
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link href="${FONT_HREF}" rel="stylesheet" />
    <style>
      @page { size: A4; margin: 0; }
      html, body { margin: 0; padding: 0; background: #fff; }
      ${BOOKING_VOUCHER_CSS}
    </style>
  </head>
  <body>${markup}</body>
</html>`;
}

function waitForImages(doc: Document): Promise<void> {
  const images = [...doc.images];
  return Promise.all(
    images.map(
      (img) =>
        img.complete
          ? Promise.resolve()
          : new Promise<void>((resolve) => {
              img.addEventListener('load', () => resolve(), { once: true });
              img.addEventListener('error', () => resolve(), { once: true });
            })
    )
  ).then(() => undefined);
}

async function withVoucherFrame<T>(
  model: BookingVoucherModel,
  run: (frame: HTMLIFrameElement, doc: Document) => Promise<T>
): Promise<T> {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.position = 'fixed';
  frame.style.right = '0';
  frame.style.bottom = '0';
  frame.style.width = '210mm';
  frame.style.height = '297mm';
  frame.style.opacity = '0';
  frame.style.pointerEvents = 'none';
  frame.style.border = '0';
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  if (!doc) {
    frame.remove();
    throw new Error('Could not prepare the voucher.');
  }
  doc.open();
  doc.write(voucherDocumentHtml(model));
  doc.close();
  try {
    await waitForImages(doc);
    if (doc.fonts?.ready) await doc.fonts.ready;
    return await run(frame, doc);
  } finally {
    window.setTimeout(() => frame.remove(), 1500);
  }
}

export async function printBookingVoucher(model: BookingVoucherModel): Promise<void> {
  await withVoucherFrame(model, async (frame) => {
    const win = frame.contentWindow;
    if (!win) throw new Error('Could not open the voucher for printing.');
    win.focus();
    win.print();
  });
}

export async function downloadBookingVoucherPdf(model: BookingVoucherModel): Promise<void> {
  await withVoucherFrame(model, async (_frame, doc) => {
    const view = doc.defaultView;
    const node = doc.querySelector('[data-booking-voucher="true"]');
    const isElement =
      !!node &&
      (node instanceof HTMLElement || Boolean(view && node instanceof view.HTMLElement));
    if (!isElement) throw new Error('Could not render the voucher.');
    const canvas = await html2canvas(node as HTMLElement, {
      backgroundColor: '#ffffff',
      scale: 2,
      useCORS: true,
      windowWidth: node.scrollWidth,
      windowHeight: node.scrollHeight,
    });
    const png = canvas.toDataURL('image/png');
    const pdf = await PDFDocument.create();
    const pageWidth = 595.28;
    const pageHeight = 841.89;
    const page = pdf.addPage([pageWidth, pageHeight]);
    const image = await pdf.embedPng(png);
    const scale = Math.min(pageWidth / image.width, pageHeight / image.height);
    const drawWidth = image.width * scale;
    const drawHeight = image.height * scale;
    page.drawImage(image, {
      x: (pageWidth - drawWidth) / 2,
      y: pageHeight - drawHeight,
      width: drawWidth,
      height: drawHeight,
    });
    const bytes = await pdf.save();
    const blob = new Blob([bytes], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${bookingVoucherFileStem(model.reference)}.pdf`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  });
}
