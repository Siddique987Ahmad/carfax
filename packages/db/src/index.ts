export { createDb, type CreateDbOptions, type Db } from './client';
export { type Tx, withGarage, withSystem } from './scope';
export * as schema from './schema/index';
export { phoneHash } from './opt-outs';
export { countReportRecords, REPORTABLE_JOB, reportCarIds } from './reports';
export { buildReportSnapshot } from './report-snapshot';
export { garageRiskStats } from './trust';
export { computeDailyMetrics, type MetricRow, writeDailyMetrics } from './metrics';
export {
  creditPeriod,
  dealerBalance,
  dealersDueForMonth,
  refundDealerCredit,
  type SpendResult,
  spendDealerCredit,
  previousPeriod,
  startDealerMonth,
} from './dealers';
