import { redactPhoneNumbers } from '@carfax/shared';
import pino, { type DestinationStream, type Logger } from 'pino';

/**
 * JSON logs, like the API's (api/01): every line is scrubbed of Pakistani phone numbers before it's
 * written, because job errors can carry them (e.g. a Postgres duplicate-key message).
 */
export function createLogger(level: string, stream?: DestinationStream): Logger {
  return pino(
    { level, base: { service: 'workers' }, hooks: { streamWrite: redactPhoneNumbers } },
    stream,
  );
}
