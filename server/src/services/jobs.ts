import { sequelize } from '../db';
import { JobRun } from '../models';

/**
 * Runs a background job on at most one API instance at a time (N-016 horizontal scaling):
 * a transaction-scoped Postgres advisory lock is held while the job runs, so other replicas skip it.
 * The outcome is stored in job_run for the compliance report.
 */
export async function runExclusive<T>(job: string, fn: () => Promise<T>): Promise<T | 'skipped'> {
  return sequelize.transaction(async (t) => {
    const [row]: any = await sequelize.query('SELECT pg_try_advisory_xact_lock(hashtext(:job)) AS ok', { replacements: { job }, type: 'SELECT' as any, transaction: t });
    if (!row.ok) return 'skipped' as const;
    try {
      const result = await fn();
      await JobRun.upsert({ job, last_run_at: new Date(), last_status: 'ok', last_result: (result ?? null) as any });
      return result;
    } catch (e: any) {
      await JobRun.upsert({ job, last_run_at: new Date(), last_status: 'failed', last_result: { error: String(e?.message ?? e) } });
      throw e;
    }
  });
}

/** Schedules `fn` every `everyMs`, first run after `firstMs`. Errors are logged, never thrown. */
export function every(job: string, everyMs: number, firstMs: number, fn: () => Promise<unknown>) {
  const tick = () => runExclusive(job, fn).catch((e) => console.error(`job ${job} failed`, e));
  setTimeout(tick, firstMs);
  return setInterval(tick, everyMs);
}
