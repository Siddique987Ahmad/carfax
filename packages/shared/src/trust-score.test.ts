import { describe, expect, it } from 'vitest';
import { type GarageRiskStats, trustScore } from './trust-score';

const clean: GarageRiskStats = {
  jobs: 40,
  rejected: 0,
  flagged: 1,
  noPhoto: 0,
  photosWithLocation: 40,
  farPhotos: 0,
  topCarJobs: 2,
};

describe('trustScore', () => {
  it('a normal busy garage stays near 100', () => {
    const { score, reasons } = trustScore(clean);
    expect(score).toBeGreaterThanOrEqual(95);
    expect(reasons.every((r) => r.penalty <= 2)).toBe(true);
  });

  it('many flags, missing photos and far photos rank a garage low, biggest reason first', () => {
    const { score, reasons } = trustScore({
      ...clean,
      flagged: 15,
      rejected: 4,
      noPhoto: 20,
      farPhotos: 30,
    });
    expect(score).toBeLessThan(50);
    expect(reasons.map((r) => r.text)).toContain('38% of jobs flagged in 30 days');
    expect(reasons[0]!.penalty).toBeGreaterThanOrEqual(reasons.at(-1)!.penalty);
  });

  it('each sign is capped, and the score never goes below 0', () => {
    const worst = trustScore({
      jobs: 20,
      rejected: 20,
      flagged: 20,
      noPhoto: 20,
      photosWithLocation: 20,
      farPhotos: 20,
      topCarJobs: 20,
    });
    expect(worst.reasons.find((r) => r.code === 'rejected')!.penalty).toBe(40);
    expect(worst.score).toBe(0);
  });

  it('the same car repeatedly counts only above a fair share, and only with enough jobs', () => {
    expect(trustScore({ ...clean, jobs: 20, flagged: 0, topCarJobs: 4 }).reasons).toEqual([]);
    const repeat = trustScore({ ...clean, jobs: 20, flagged: 0, topCarJobs: 12 });
    expect(repeat.reasons[0]).toMatchObject({
      code: 'sameCar',
      text: '12 of 20 jobs on the same car in 30 days',
    });
    expect(trustScore({ ...clean, jobs: 8, topCarJobs: 8, flagged: 0 }).reasons).toEqual([]);
  });

  it('a new garage with a handful of jobs is not judged on rates', () => {
    expect(trustScore({ ...clean, jobs: 3, rejected: 3, photosWithLocation: 3 }).score).toBe(100);
  });
});
