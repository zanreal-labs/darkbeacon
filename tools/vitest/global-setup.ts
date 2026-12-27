import type { TestProject } from 'vitest/node';
import { resetWorkerDatabases } from '@darkbeacon/db/testing';

// One Postgres database per worker (worker-database.ts points each worker at its own).
export async function setup({ config }: TestProject): Promise<() => Promise<void>> {
  const workers = Number(config.maxWorkers);
  await resetWorkerDatabases(workers, { create: true });
  return () => resetWorkerDatabases(workers, { create: false });
}
