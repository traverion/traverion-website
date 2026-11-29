import { describe, expect, it } from 'vitest';
import { identityPrivateRecord } from './supplier-identity-private';
import { toServerPayoutWizardDraft, emptyPayoutWizardDraft } from './payout-setup-wizard';

describe('private identity dates', () => {
  it('keeps a valid date and drops an invalid one', () => {
    const record = identityPrivateRecord('1990-04-12', [
      { id: 'owner-1', dob: '1988-01-02' },
      { id: 'owner-1', dob: '1988-01-02' },
      { id: '', dob: '1988-01-02' },
      { id: 'owner-2', dob: 'not-a-date' },
    ]);
    expect(record.representative_date_of_birth).toBe('1990-04-12');
    expect(record.owners).toEqual([{ id: 'owner-1', date_of_birth: '1988-01-02' }]);
  });

  it('does not put the full date into the shared onboarding draft', () => {
    const draft = emptyPayoutWizardDraft({ step: 'person' });
    draft.rep_dob = '1990-04-12';
    draft.beneficial_owners = [
      {
        id: 'owner-1',
        first_name: 'Ada',
        last_name: 'Owner',
        email: '',
        dob: '1988-01-02',
        percent_ownership: '25',
        controls: false,
      },
    ];
    const server = JSON.stringify(toServerPayoutWizardDraft(draft));
    expect(server).not.toContain('1990-04-12');
    expect(server).not.toContain('1988-01-02');
    expect(server).toContain('1990');
  });
});
