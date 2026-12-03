import type { DbExecutor } from '../db/db.module.js';
import { chargePointLifecycleEvents } from '../db/schema/stations.js';

export async function recordChargePointLifecycle(
  tx: DbExecutor,
  entry: typeof chargePointLifecycleEvents.$inferInsert,
) {
  await tx.insert(chargePointLifecycleEvents).values(entry);
}
