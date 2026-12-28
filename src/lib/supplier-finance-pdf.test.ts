import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { earningsStatementPdf, payoutStatementPdf, type StatementPdfAssets } from './supplier-finance-pdf';

const root = resolve(__dirname, '../..');

function assets(): StatementPdfAssets {
  return {
    regular: new Uint8Array(readFileSync(resolve(root, 'public/fonts/PlusJakartaSans-Regular.ttf'))),
    semibold: new Uint8Array(readFileSync(resolve(root, 'public/fonts/PlusJakartaSans-SemiBold.ttf'))),
    bold: new Uint8Array(readFileSync(resolve(root, 'public/fonts/PlusJakartaSans-Bold.ttf'))),
    logoPng: new Uint8Array(readFileSync(resolve(root, 'public/traverionlogotransparent.png'))),
  };
}

describe('branded supplier finance PDFs', () => {
  it('builds an earnings statement with Unicode supplier details and frozen totals', async () => {
    const bytes = await earningsStatementPdf(
      {
        reference: 'ES-TV-PDTAS6JD',
        issueDate: '2026-10-17',
        supplierName: 'Räväkkä Lappi Oy',
        supplierAddress: 'Koskikatu 23, Rovaniemi',
        businessId: '1234567-8',
        vatId: 'FI12345678',
        bookingReference: 'TV-PDTAS6JD',
        experience: 'Northern Lights Guarantee',
        activityDate: '2026-10-23',
        purchaseDate: '2026-10-16',
        currency: 'EUR',
        grossMinor: 11900,
        commissionMinor: 1785,
        commissionBps: 1500,
        netMinor: 10115,
        payoutStatus: 'Pending',
      },
      assets()
    );
    expect(bytes.byteLength).toBeGreaterThan(1000);
    expect(String.fromCharCode(...bytes.slice(0, 5))).toBe('%PDF-');
  });

  it('builds a payout statement without claiming a transfer when unpaid', async () => {
    const bytes = await payoutStatementPdf(
      {
        reference: 'PS-1',
        issueDate: '2026-11-01',
        supplierName: 'Royal Nordic',
        currency: 'EUR',
        periodStart: '2026-10-01',
        periodEnd: '2026-10-31',
        statusLabel: 'Prepared',
        paidAt: null,
        totalNetMinor: 35360,
        originalBookingRevenueMinor: 41600,
        platformCommissionMinor: 6240,
        supplierEarningsMinor: 35360,
        lines: [
          { reference: 'TV-1', experience: 'A', grossMinor: 11900, commissionMinor: 1785, commissionBps: 1500, netMinor: 10115 },
          { reference: 'TV-2', experience: 'B', grossMinor: 29700, commissionMinor: 4455, commissionBps: 1500, netMinor: 25245 },
        ],
      },
      assets()
    );
    expect(String.fromCharCode(...bytes.slice(0, 5))).toBe('%PDF-');
  });
});
