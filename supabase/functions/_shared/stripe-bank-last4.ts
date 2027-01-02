/** Persist only the bank-account last four reported by Stripe. Never store a full account number. */

export function payoutBankLast4(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const last4 = value.replace(/\s+/g, '');
  return /^[0-9A-Za-z]{4}$/.test(last4) ? last4 : null;
}

export async function readStripeBankLast4(
  stripe: {
    accounts: {
      listExternalAccounts: (
        accountId: string,
        params: { object: 'bank_account'; limit: number }
      ) => Promise<{ data?: Array<{ last4?: string | null }> }>;
    };
  },
  accountId: string
): Promise<string | null> {
  try {
    const listed = await stripe.accounts.listExternalAccounts(accountId, { object: 'bank_account', limit: 1 });
    return payoutBankLast4(listed.data?.[0]?.last4);
  } catch {
    return null;
  }
}
