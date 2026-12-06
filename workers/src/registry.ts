import { checkCarHandler, checkJobHandler, sweepHandler } from './jobs/flag-checks';
import { heartbeat } from './jobs/heartbeat';
import { messageSweepHandler, sendMessageHandler } from './jobs/messages';
import { photoSweepHandler, processPhotoHandler } from './jobs/photos';
import { cleanupHandler } from './jobs/cleanup';
import { renderReportHandler } from './jobs/pdfs';
import { reminderReturnsHandler, sendDueRemindersHandler } from './jobs/reminders';
import { dailyMetricsHandler } from './jobs/daily-metrics';
import { dealerCreditsHandler } from './jobs/dealer-credits';
import { paymentStatusHandler } from './jobs/payment-status';
import { trustScoresHandler } from './jobs/trust-scores';
import { buildReportHandler, reportSweepHandler } from './jobs/reports';
import type { Processors } from './processors';

/** Every job the workers run. Later plans add theirs. */
export const PROCESSORS: Processors = {
  'flag-checks': {
    'check-job': checkJobHandler,
    'check-car': checkCarHandler,
    sweep: sweepHandler,
  },
  photos: { 'process-photo': processPhotoHandler, sweep: photoSweepHandler },
  messages: { send: sendMessageHandler, sweep: messageSweepHandler },
  reports: { build: buildReportHandler, sweep: reportSweepHandler },
  pdfs: { 'render-report': renderReportHandler },
  scheduled: {
    heartbeat,
    'send-due-reminders': sendDueRemindersHandler,
    'reminder-returns': reminderReturnsHandler,
    cleanup: cleanupHandler,
    'trust-scores': trustScoresHandler,
    'dealer-credits': dealerCreditsHandler,
    'payment-status': paymentStatusHandler,
    'daily-metrics': dailyMetricsHandler,
  },
};
