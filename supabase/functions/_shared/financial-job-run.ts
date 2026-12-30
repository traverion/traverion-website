/** Persist scheduled financial job outcomes for admin visibility. Never stores secrets. */

type AdminClient = {
  rpc: (
    fn: string,
    args: Record<string, unknown>
  ) => Promise<{ error: { message: string } | null }>;
};

export async function recordFinancialJobRun(
  admin: AdminClient,
  input: {
    jobName: string;
    triggeredBy?: string;
    ok: boolean;
    httpStatus?: number;
    liveMoney?: boolean;
    dryRun?: boolean | null;
    result?: Record<string, unknown>;
    errorMessage?: string | null;
  }
): Promise<void> {
  try {
    await admin.rpc('record_financial_job_run', {
      p_job_name: input.jobName,
      p_triggered_by: input.triggeredBy ?? 'scheduler',
      p_ok: input.ok,
      p_http_status: input.httpStatus ?? null,
      p_live_money: input.liveMoney === true,
      p_dry_run: input.dryRun ?? null,
      p_result: input.result ?? {},
      p_error_message: input.errorMessage ?? null,
    });
  } catch {
    // Job logging must never change money-movement outcomes.
  }
}
