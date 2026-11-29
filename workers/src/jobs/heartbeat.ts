import type { Handler } from '../processors';

/** The Redis key the heartbeat writes; monitoring (setup/10) alerts if it gets old. */
export const heartbeatKey = (keyPrefix: string) => `${keyPrefix}worker:heartbeat`;

/**
 * Records that the workers are alive and processing (workers/01's example job). Safe to run twice:
 * it only writes the current time.
 */
export const heartbeat: Handler<Record<string, never>> = async (_data, { redis, keyPrefix }) => {
  await redis.set(heartbeatKey(keyPrefix), new Date().toISOString(), 'EX', 24 * 3600);
};
