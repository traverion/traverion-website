import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  resolve(__dirname, '../../supabase/migrations/20261216183000_backend_perf_cron_and_onboarding.sql'),
  'utf8'
);
const rollback = readFileSync(
  resolve(__dirname, '../../supabase/rollbacks/20261216183000_backend_perf_cron_and_onboarding.sql'),
  'utf8'
);

function functionBody(sql: string, name: string) {
  const marker = `function ${name}`;
  const start = sql.indexOf(marker);
  expect(start).toBeGreaterThan(-1);
  const next = sql.indexOf('create or replace function', start + marker.length);
  return sql.slice(start, next === -1 ? undefined : next);
}

describe('backend performance migration', () => {
  it('launches for claimable jobs, stale running jobs, and profile backfill before Vault', () => {
    const invoke = functionBody(migration, 'internal.invoke_process_supplier_onboarding()');
    const ready = functionBody(migration, 'internal.onboarding_launch_required()');
    const vault = invoke.indexOf('decrypted_secret');
    const http = invoke.indexOf('net.http_post');
    expect(invoke.indexOf('onboarding_launch_required')).toBeGreaterThan(-1);
    expect(invoke.indexOf('onboarding_launch_required')).toBeLessThan(vault);
    expect(vault).toBeLessThan(http);
    const backfill = functionBody(migration, 'public.supplier_onboarding_backfill_ids(p_limit integer)');
    expect(ready).toContain("status in ('queued', 'retry', 'waiting')");
    expect(ready).toContain("j.status = 'running'");
    expect(ready).toContain("interval '3 minutes'");
    expect(ready).toContain('public.supplier_onboarding_backfill_ids(1)');
    expect(backfill.indexOf('where')).toBeLessThan(backfill.indexOf('limit least'));
    expect(backfill).toContain('live_custom_onboarding_allowlist');
    expect(backfill).toContain("p.verification_status = 'pending'");
    expect(backfill).toContain('p.verification_submitted_at is not null');
    expect(backfill).toContain('p.stripe_connected_account_id is null');
    expect(backfill).toContain('p.archived_at is null');
    expect(backfill).toContain('not exists');
    expect(migration).toContain('revoke all on function public.supplier_onboarding_backfill_ids(integer) from public, anon, authenticated');
    expect(migration).toContain('grant execute on function public.supplier_onboarding_backfill_ids(integer) to postgres, service_role');
    expect(invoke).toContain('pg_try_advisory_lock');
    expect(invoke).toContain('worker_leases');
    expect(invoke).toContain('timeout_milliseconds := 120000');
    expect(invoke.match(/pg_advisory_unlock/g)?.length).toBeGreaterThanOrEqual(4);
    expect(invoke).toContain('when others then');
  });

  it('keeps failed cron history longer than succeeded history and keeps open launches', () => {
    const body = functionBody(migration, 'internal.prune_cron_job_run_details(p_batch integer default 2000)');
    expect(body).toContain("status = 'succeeded'");
    expect(body).toContain("interval '7 days'");
    expect(body).toContain("status = 'failed'");
    expect(body).toContain("interval '30 days'");
    expect(body).not.toMatch(/status\s*=\s*'connecting'/);
    expect(body).not.toMatch(/supplier_profiles|commercial_runtime_config|stripe_/);
  });

  it('moves the dangling-team archive off the five-minute health check', () => {
    const health = functionBody(migration, 'internal.collect_ops_health()');
    const housekeeping = functionBody(migration, 'internal.run_ops_housekeeping()');
    expect(health).not.toContain('archive_dangling_supplier_team_members');
    expect(health).toContain("'dangling_team_archive', 'daily'");
    expect(health).toContain('sync_cron_stalled_launches');
    expect(health).not.toContain('- 4000');
    const sync = functionBody(migration, 'internal.sync_cron_stalled_launches()');
    const horizon = functionBody(migration, 'internal.xid_precedes_snapshot_xmin(p_xmin xid, p_horizon xid8, p_next xid8)');
    expect(sync).toContain('for update');
    expect(sync).toContain('last_runid');
    expect(sync).toContain('pg_snapshot_xmin');
    expect(sync).toContain('pg_snapshot_xmax');
    expect(sync).toContain('xid_precedes_snapshot_xmin');
    expect(sync).not.toContain('::text::bigint');
    expect(horizon).toContain('4294967296::bigint');
    expect(sync).toContain('cron_stalled_launch_watch');
    expect(sync).not.toContain('- 4000');
    expect(health).toContain("'financial_gate_opened'");
    expect(health).toContain("'money_movement', false");
    expect(housekeeping).toContain('archive_dangling_supplier_team_members');
    expect(migration).toContain("'17 3 * * *'");
    expect(migration).not.toMatch(/update\s+public\.supplier_profiles/i);
    expect(migration).not.toMatch(/set\s+value_int/i);
  });

  it('can be rolled back without restoring deleted cron rows', () => {
    expect(rollback).toContain("cron.unschedule('ops-housekeeping')");
    expect(rollback).toContain('drop function if exists internal.run_ops_housekeeping()');
    expect(rollback).toContain('drop function if exists internal.sync_cron_stalled_launches()');
    expect(rollback).toContain('drop function if exists internal.onboarding_launch_required()');
    expect(rollback).toContain('drop function if exists public.supplier_onboarding_backfill_ids(integer)');
    expect(rollback).toContain('drop function if exists internal.xid_precedes_snapshot_xmin(xid, xid8, xid8)');
    expect(rollback).toContain('drop table if exists internal.cron_stall_scan_cursor');
    expect(rollback).toContain('drop table if exists internal.cron_stalled_launch_watch');
    expect(functionBody(rollback, 'internal.invoke_process_supplier_onboarding()')).not.toContain(
      'onboarding_launch_required'
    );
    const restoredHealth = functionBody(rollback, 'internal.collect_ops_health()');
    expect(restoredHealth.slice(0, restoredHealth.indexOf('$$;'))).not.toContain(
      'sync_cron_stalled_launches'
    );
    expect(rollback).toContain('supplier_onboarding_jobs_due_idx');
    const restored = functionBody(rollback, 'internal.invoke_process_supplier_onboarding()');
    expect(restored.indexOf('decrypted_secret')).toBeLessThan(restored.indexOf('net.http_post'));
    expect(restored).not.toContain('supplier_onboarding_jobs');
    expect(restored).toContain('timeout_milliseconds := 120000');
    expect(functionBody(rollback, 'internal.collect_ops_health()')).toContain(
      'archive_dangling_supplier_team_members'
    );
    expect(rollback).toContain('Does not put back cron history rows');
  });
});
