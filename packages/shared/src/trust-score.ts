/**
 * A garage's activity over the last TRUST_WINDOW_DAYS days, the input to its trust score
 * (admin/15). Counted by `garageRiskStats` in @carfax/db.
 */
export interface GarageRiskStats {
  /** Synced jobs (not drafts). */
  jobs: number;
  rejected: number;
  /** Jobs that got at least one flag from the automatic checks. */
  flagged: number;
  /** Jobs with a reading but no uploaded odometer photo. */
  noPhoto: number;
  /** Odometer photos with a location, and how many were over 2 km from the garage's pin. */
  photosWithLocation: number;
  farPhotos: number;
  /** Jobs on the garage's most-serviced car: the product doc's "same car repeatedly". */
  topCarJobs: number;
}

export const TRUST_WINDOW_DAYS = 30;

/** Below this many jobs, rates say too little to count against a garage. */
export const TRUST_MIN_JOBS = 5;

/**
 * Each sign and how much it can take off, out of 100. One place to tune after the pilot.
 * `weight` multiplies the rate (0–1); `max` caps the penalty.
 */
export const TRUST_WEIGHTS = {
  rejected: { weight: 100, max: 40 },
  flagged: { weight: 60, max: 30 },
  noPhoto: { weight: 40, max: 20 },
  farPhotos: { weight: 40, max: 20 },
  /** Only the share above `allowed` counts: a regular customer is normal. */
  sameCar: { weight: 50, max: 15, allowed: 0.2, minJobs: 10 },
} as const;

export interface TrustReason {
  code: 'rejected' | 'flagged' | 'noPhoto' | 'farPhotos' | 'sameCar';
  /** Points taken off. */
  penalty: number;
  /** For people: "38% of jobs flagged in 30 days". */
  text: string;
}

const pct = (n: number) => `${Math.round(n * 100)}%`;

/**
 * The trust score (admin/15): 100, minus a capped penalty per warning sign, never below 0.
 * It ranks garages for spot-checks; it never suspends anyone by itself.
 */
export function trustScore(s: GarageRiskStats): { score: number; reasons: TrustReason[] } {
  const reasons: TrustReason[] = [];
  const days = `in ${TRUST_WINDOW_DAYS} days`;
  const add = (code: TrustReason['code'], rate: number, text: string) => {
    const w = TRUST_WEIGHTS[code];
    let effective = rate;
    if (code === 'sameCar') effective = Math.max(0, rate - TRUST_WEIGHTS.sameCar.allowed);
    const penalty = Math.min(w.max, Math.round(effective * w.weight));
    if (penalty > 0) reasons.push({ code, penalty, text });
  };
  if (s.jobs >= TRUST_MIN_JOBS) {
    add('rejected', s.rejected / s.jobs, `${pct(s.rejected / s.jobs)} of jobs rejected ${days}`);
    add('flagged', s.flagged / s.jobs, `${pct(s.flagged / s.jobs)} of jobs flagged ${days}`);
    add(
      'noPhoto',
      s.noPhoto / s.jobs,
      `${pct(s.noPhoto / s.jobs)} of jobs without an odometer photo ${days}`,
    );
    if (s.jobs >= TRUST_WEIGHTS.sameCar.minJobs)
      add(
        'sameCar',
        s.topCarJobs / s.jobs,
        `${s.topCarJobs} of ${s.jobs} jobs on the same car ${days}`,
      );
  }
  if (s.photosWithLocation >= TRUST_MIN_JOBS)
    add(
      'farPhotos',
      s.farPhotos / s.photosWithLocation,
      `${pct(s.farPhotos / s.photosWithLocation)} of odometer photos taken over 2 km from the garage ${days}`,
    );
  reasons.sort((a, b) => b.penalty - a.penalty);
  const score = Math.max(0, 100 - reasons.reduce((sum, r) => sum + r.penalty, 0));
  return { score, reasons };
}
