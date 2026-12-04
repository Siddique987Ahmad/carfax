import { QUEUES, type QueueClient, type QueueName } from '@carfax/queue';

/**
 * Everything that runs on a timer, in one place (workers/01), so it's clear what runs when.
 * Times are Pakistan time. Later plans add theirs: nightly
 * trust scores (admin/15), daily metrics (admin/16), monthly dealer credits (admin/18).
 */
export interface Schedule {
  id: string;
  queue: QueueName;
  /** The job name; the worker refuses names with no handler (see worker.ts). */
  name: string;
  /** Either a fixed interval in ms, or a cron pattern (e.g. '0 2 * * *' for 02:00). */
  every?: number;
  pattern?: string;
}

export const SCHEDULES: Schedule[] = [
  { id: 'heartbeat', queue: QUEUES.scheduled, name: 'heartbeat', every: 60_000 },
  // Jobs still `submitted` 5 minutes after syncing get their flag check (workers/02).
  { id: 'flag-check-sweep', queue: QUEUES.flagChecks, name: 'sweep', every: 60_000 },
  // Uploaded photos not processed 5 minutes later get processed (workers/03).
  { id: 'photo-sweep', queue: QUEUES.photos, name: 'sweep', every: 60_000 },
  // Messages still queued 5 minutes later get sent (workers/04).
  { id: 'message-sweep', queue: QUEUES.messages, name: 'sweep', every: 60_000 },
  // Report orders ready but not built after 30 seconds get built (workers/06).
  { id: 'report-sweep', queue: QUEUES.reports, name: 'sweep', every: 60_000 },
  // Auto service reminders, every 15 minutes from 10:00 to 18:45 (workers/05).
  {
    id: 'send-due-reminders',
    queue: QUEUES.scheduled,
    name: 'send-due-reminders',
    pattern: '*/15 10-18 * * *',
  },
  // Data past its retention period (workers/08): 02:30, when nobody is using the app.
  { id: 'cleanup', queue: QUEUES.scheduled, name: 'cleanup', pattern: '30 2 * * *' },
  // Reminders whose return window has passed: not returned (workers/05).
  {
    id: 'reminder-returns',
    queue: QUEUES.scheduled,
    name: 'reminder-returns',
    pattern: '30 3 * * *',
  },
];

/**
 * Makes the scheduler match SCHEDULES exactly: adds or updates every listed schedule, and removes
 * any that are no longer listed, so a deleted schedule doesn't keep running unnoticed.
 */
export async function registerSchedules(queues: QueueClient, schedules: Schedule[] = SCHEDULES) {
  const byQueue = new Map<QueueName, Schedule[]>();
  for (const queue of Object.values(QUEUES)) byQueue.set(queue, []);
  for (const s of schedules) byQueue.get(s.queue)!.push(s);

  for (const [queueName, list] of byQueue) {
    const queue = queues.queue(queueName);
    const wanted = new Set(list.map((s) => s.id));
    for (const existing of await queue.getJobSchedulers()) {
      if (existing.key && !wanted.has(existing.key)) await queue.removeJobScheduler(existing.key);
    }
    for (const s of list) {
      await queue.upsertJobScheduler(
        s.id,
        s.every ? { every: s.every } : { pattern: s.pattern!, tz: 'Asia/Karachi' },
        { name: s.name, data: {} },
      );
    }
  }
}
