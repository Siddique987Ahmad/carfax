import { checkCarHandler, checkJobHandler, sweepHandler } from './jobs/flag-checks';
import { heartbeat } from './jobs/heartbeat';
import { messageSweepHandler, sendMessageHandler } from './jobs/messages';
import { photoSweepHandler, processPhotoHandler } from './jobs/photos';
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
  scheduled: { heartbeat },
};
