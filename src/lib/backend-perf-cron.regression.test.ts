import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const migration = readFileSync(
  resolve(__dirname, '../../supabase/migrations/20261216183000_backend_perf_cron_and_onboarding.sql'),
  'utf8'
);
const regressionSql = resolve(__dirname, '../../supabase/tests/backend_perf_cron_regression.sql');
const port = '55441';
const dataDir = mkdtempSync('/tmp/traverion-perf-pg-');
let started = false;

function extractFunction(signature: string) {
  const marker = `create or replace function ${signature}`;
  const start = migration.toLowerCase().indexOf(marker.toLowerCase());
  if (start < 0) throw new Error(`missing function ${signature}`);
  const open = migration.indexOf('as $$', start);
  const close = migration.indexOf('$$;', open);
  if (open < 0 || close < 0) throw new Error(`could not extract ${signature}`);
  return migration.slice(start, close + 3);
}

const pgEnv = { ...process.env, LC_ALL: 'C', LANG: 'C' };

function psql(database: string, args: string[], input?: string) {
  return execFileSync(
    'psql',
    ['-h', '127.0.0.1', '-p', port, '-U', 'postgres', '-d', database, '-v', 'ON_ERROR_STOP=1', ...args],
    { input, encoding: 'utf8', env: { ...pgEnv, PGOPTIONS: '-c client_min_messages=warning' } }
  );
}

function stopCluster() {
  if (!started) return;
    spawnSync('pg_ctl', ['-D', dataDir, 'stop', '-m', 'immediate'], { encoding: 'utf8', env: pgEnv });
  started = false;
}

afterAll(() => {
  stopCluster();
  rmSync(dataDir, { recursive: true, force: true });
});

describe('backend performance sql regression', () => {
  it('covers crash recovery, backfill, idle launch, concurrency, downtime and stalls', () => {
    execFileSync('initdb', ['-D', dataDir, '-U', 'postgres', '--locale=C', '--encoding=UTF8', '--auth=trust', '--auth-host=trust', '--no-instructions'], {
      encoding: 'utf8',
      env: pgEnv,
    });
    const startedResult = spawnSync(
      'pg_ctl',
      ['-D', dataDir, '-l', join(dataDir, 'server.log'), '-o', `-p ${port} -k ${dataDir} -c listen_addresses=127.0.0.1`, 'start'],
      { encoding: 'utf8', env: pgEnv }
    );
    if (startedResult.status !== 0) {
      const log = readFileSync(join(dataDir, 'server.log'), 'utf8');
      throw new Error(`${startedResult.stderr || startedResult.stdout}\n${log}`);
    }
    started = true;
    execFileSync('createdb', ['-h', '127.0.0.1', '-p', port, '-U', 'postgres', 'perfreg'], { env: pgEnv });

    const setup = `
      create schema if not exists internal;
      create schema if not exists vault;
      create schema if not exists net;
      create schema if not exists cron;
      create extension if not exists dblink;
      create table vault.decrypted_secrets (name text primary key, decrypted_secret text);
      insert into vault.decrypted_secrets values ('email_delivery_cron_secret', repeat('s', 32));
      create table net.http_log (timeout_milliseconds integer, body jsonb);
      create table net.http_control (fail boolean not null);
      insert into net.http_control values (false);
      create or replace function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds integer)
      returns bigint language plpgsql as $fn$
      begin
        if exists (select 1 from net.http_control where fail) then
          raise exception 'forced http failure';
        end if;
        insert into net.http_log (timeout_milliseconds, body) values (timeout_milliseconds, body);
        return 42;
      end;
      $fn$;
      create table internal.worker_leases (name text primary key, locked_until timestamptz not null, owner uuid);
      create table public.supplier_profiles (
        id uuid primary key,
        verification_submitted_at timestamptz,
        stripe_connected_account_id text,
        archived_at timestamptz,
        verification_status text
      );
      create table public.live_custom_onboarding_allowlist (supplier_id uuid primary key);
      create table public.supplier_onboarding_jobs (
        supplier_id uuid primary key,
        status text not null,
        next_attempt_at timestamptz not null default now(),
        locked_at timestamptz,
        attempts integer not null default 0
      );
      create index supplier_onboarding_jobs_due_idx
        on public.supplier_onboarding_jobs (next_attempt_at)
        where status in ('queued', 'retry', 'waiting');
      create table cron.job_run_details (
        runid bigint primary key,
        jobid bigint,
        status text,
        start_time timestamptz,
        end_time timestamptz
      );
      create table public.financial_audit_log (id integer primary key, action text);
      insert into public.financial_audit_log values (1, 'supplier_recipient_agreement_accepted');
      create table public.stripe_webhook_events (id integer primary key, status text);
      insert into public.stripe_webhook_events values (1, 'processed');
      create table public.regression_results (check_name text primary key, ok boolean not null, detail text not null);
      create table internal.cron_stalled_launch_watch (
        runid bigint primary key,
        jobid bigint,
        noticed_at timestamptz not null default now()
      );
      create table internal.cron_stall_scan_cursor (
        singleton boolean primary key default true check (singleton),
        last_runid bigint not null,
        updated_at timestamptz not null default now()
      );
      insert into internal.cron_stall_scan_cursor (singleton, last_runid) values (true, 0);
    `;

    const functions = [
      'public.supplier_onboarding_backfill_ids(p_limit integer)',
      'internal.onboarding_launch_required()',
      'internal.invoke_process_supplier_onboarding()',
      'internal.prune_cron_job_run_details(p_batch integer default 2000)',
      'internal.xid_precedes_snapshot_xmin(p_xmin xid, p_horizon xid8, p_next xid8)',
      'internal.sync_cron_stalled_launches()',
    ].map(extractFunction).join(';\n');

    try {
      psql('perfreg', ['-c', setup]);
      psql('perfreg', ['-c', functions]);
      const output = psql('perfreg', ['-f', regressionSql, '-v', `port=${port}`, '-v', 'dbname=perfreg']);
      expect(output).toContain('idle returns before http');
      expect(output).toContain('stale running job launches crash recovery');
      expect(output).toContain('allowlisted pending profile without a job launches backfill');
      expect(output).toContain('allowlisted profile is selected ahead of ineligible rows');
      expect(output).toContain('the oldest eligible profiles fill the batch');
      expect(output).toContain('profiles behind the first batch are selected next');
      expect(output).toContain('current-epoch xid does not look ancient after wrap');
      expect(output).toContain('second session does not launch while the advisory lock is held');
      expect(output).toContain('an open older run stops the cursor');
      expect(output).toContain('prolonged downtime still reports the stall');
      expect(output).not.toMatch(/\(0 rows\)/);

      const stopped = spawnSync('pg_ctl', ['-D', dataDir, 'stop', '-m', 'fast', '-w', '-t', '20'], { encoding: 'utf8', env: pgEnv });
      if (stopped.status !== 0) throw new Error(stopped.stderr || stopped.stdout || 'postgres did not stop');
      const restarted = spawnSync(
        'pg_ctl',
        ['-D', dataDir, '-l', join(dataDir, 'server.log'), '-w', '-t', '20', '-o', `-p ${port} -k ${dataDir} -c listen_addresses=127.0.0.1`, 'start'],
        { encoding: 'utf8', env: pgEnv }
      );
      if (restarted.status !== 0) throw new Error(restarted.stderr || restarted.stdout || readFileSync(join(dataDir, 'server.log'), 'utf8'));
      const afterRestart = psql('perfreg', ['-c', `
        select count(*)::integer as stalls,
               (select last_runid from internal.cron_stall_scan_cursor) as cursor,
               internal.sync_cron_stalled_launches() as still_reported
        from internal.cron_stalled_launch_watch
        where runid = 21000
      `]);
      expect(afterRestart).toMatch(/1\s+\|\s+21000\s+\|\s+1/);
      writeFileSync('/tmp/traverion-perf-regression.txt', `${output}\n--- restart ---\n${afterRestart}`);
    } catch (error) {
      const log = readFileSync(join(dataDir, 'server.log'), 'utf8').split('\n').slice(-30).join('\n');
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`${message}\n--- postgres log ---\n${log}`);
    }
  }, 120000);
});
