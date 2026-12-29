import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../..');

describe('supplier cancellation batch', () => {
  const sql = readFileSync(
    resolve(root, 'supabase/migrations/20261113204341_supplier_cancellation_batch.sql'),
    'utf8'
  );
  const outcomeSql = readFileSync(
    resolve(root, 'supabase/migrations/20261113212007_supplier_cancellation_batch_outcome.sql'),
    'utf8'
  );
  const client = readFileSync(resolve(root, 'src/data/supabase-booking-ops.ts'), 'utf8');
  const page = readFileSync(resolve(root, 'src/pages/supplier/SupplierBookings.tsx'), 'utf8');
  const screen = readFileSync(
    resolve(root, 'src/components/supplier/SupplierCancellationWorkflow.tsx'),
    'utf8'
  );

  it('cancels only the submitted ids through the existing function', () => {
    expect(sql).toContain('public.request_supplier_cancellation(');
    expect(sql).toContain('exception');
    expect(sql).toContain('idempotency_key');
    expect(sql).toContain('replayed');
    expect(sql).not.toMatch(/booking_date/);
    expect(sql).toContain('enable row level security');
    expect(sql).toContain('revoke all on table public.supplier_cancellation_batches from public, anon, authenticated');
    expect(sql).toContain('revoke all on function public.request_supplier_cancellation_batch(uuid[], text, text, text, text, jsonb) from anon');
    expect(sql).toContain('grant execute on function public.request_supplier_cancellation_batch(uuid[], text, text, text, text, jsonb) to authenticated');
  });

  it('the screen submits one snapshot and does not loop the old client batch', () => {
    expect(client).toContain("supabase.rpc('request_supplier_cancellation_batch'");
    expect(client).toContain('classifyCancellationBatchResponse');
    expect(page).toContain('requestSupplierCancellationBatch');
    expect(page).not.toContain('batchCancelBookings');
    expect(page).toContain('SupplierCancellationWorkflow');
    expect(screen).toContain('Continue');
    expect(screen).toContain('Select entire departure');
    expect(screen).toContain('Select all matching bookings');
    expect(screen).toContain('supplierCancellationExplanationHint');
    expect(screen).toContain('Confirm cancellation');
    expect(screen).toContain('Cancel ${count} bookings');
    expect(screen).toContain('cancellationStatusMessage');
    expect(screen).toContain('Not cancelled');
    expect(screen).toContain('createPortal');
    expect(screen).not.toContain('w-[300%]');
  });

  it('reports complete success, partial success, and complete failure from booking results', () => {
    expect(outcomeSql).toContain('public.request_supplier_cancellation(');
    expect(outcomeSql).toContain('exception');
    expect(outcomeSql).toContain("'replayed', true");
    expect(outcomeSql).toContain("nullif(trim(coalesce(elem.value->>'error', '')), '') is null");
    expect(outcomeSql).toContain("v_one := v_one || jsonb_build_object('ok', false)");
    expect(outcomeSql).toContain("'ok', v_succeeded > 0");
    expect(outcomeSql).toContain("when v_succeeded > 0 and v_failed = 0 then 'success'");
    expect(outcomeSql).toContain("when v_succeeded > 0 and v_failed > 0 then 'partial'");
    expect(outcomeSql).toContain("else 'failure'");
    expect(outcomeSql).not.toMatch(/return jsonb_build_object\(\s*'ok', true/);
    expect(outcomeSql).toContain('on conflict (actor_user_id, idempotency_key) do nothing');
    expect(outcomeSql).toContain('revoke all on function public.request_supplier_cancellation_batch(uuid[], text, text, text, text, jsonb) from anon');
    expect(outcomeSql).toContain('grant execute on function public.request_supplier_cancellation_batch(uuid[], text, text, text, text, jsonb) to authenticated');
  });

  it('closes emptied departures in the same cancel transaction and keeps the six-argument RPC', () => {
    const closeSql = readFileSync(
      resolve(root, 'supabase/migrations/20261228210000_supplier_cancellation_close_departures.sql'),
      'utf8'
    );
    expect(closeSql).toContain('p_close_full_departures boolean default false');
    expect(closeSql).toContain('close_fully_cancelled_supplier_inventory');
    expect(closeSql).toContain("'capacity', 0");
    expect(closeSql).toContain('lock_supplier_cancellation_inventory');
    expect(closeSql).toContain('schedule_offers_departure_hm');
    expect(closeSql).toContain('p_close_full_departures boolean default false');
    expect(closeSql).toContain('drop function if exists public.request_supplier_cancellation_batch(uuid[], text, text, text, text, jsonb);');
    expect(closeSql).toContain('Old clients that omit p_close_full_departures keep working');
    expect(client).toContain('p_close_full_departures');
    expect(client).toContain('cancellationRpcMissingCloseArg');
    expect(client).toContain('Entire-departure cancellation was not submitted');
    expect(client).not.toContain('closeApplied = false');
    expect(page).toContain('closeFullDepartures');
    expect(page).toContain('fetchAllSupplierBookingDeskRows');
    expect(page).toContain('poolComplete: rows.length > 0');
    expect(page).toContain('Entire-departure cancellation did not close the departure');
    expect(screen).toContain('Cancel selected bookings');
    expect(screen).toContain('Cancel entire departure');
    expect(screen).toContain('closeFullDepartures,');
    expect(screen).toContain('cancellationInventorySummary(inventoryPlan, closeFullDepartures)');
    expect(screen).toContain('{cancellationModeLabel}. {availabilitySummary}');
    expect(screen).not.toContain('closeFullDepartures: false');
  });
});
