import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from './render';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const garage = (id: string, name: string, score: number, reasons: string[], visited = false) => ({
  id: `00000000-0000-4000-8000-0000000000${id}`,
  name,
  city: 'Lahore',
  status: 'active',
  score,
  savedScore: score,
  reasons: reasons.map((text, i) => ({ code: ['flagged', 'noPhoto'][i], penalty: 10, text })),
  stats: {
    jobs: 13,
    rejected: 0,
    flagged: 5,
    noPhoto: 5,
    photosWithLocation: 8,
    farPhotos: 0,
    topCarJobs: 1,
  },
  lastSpotCheck: visited ? { visitedAt: '2026-11-20T09:00:00.000Z', result: 'ok' } : null,
});

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (r: Request) =>
      new URL(r.url).pathname === '/v1/admin/garages/risk'
        ? json(200, {
            items: [
              garage('a1', 'Shady Motors', 41, [
                '38% of jobs flagged in 30 days',
                '40% of jobs without an odometer photo in 30 days',
              ]),
              garage('a2', 'Honest Motors', 100, [], true),
            ],
          })
        : json(200, { total: 0, byCode: {}, items: [] }),
    ),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('garages to check (admin/15)', () => {
  it('lists the riskiest first with readable reasons and the last visit', async () => {
    renderApp('/garages/risk');
    const list = within(await screen.findByRole('list', { name: 'Garages by risk' }));
    const [first, second] = list.getAllByRole('link');
    expect(first!.getAttribute('href')).toBe('/garages/00000000-0000-4000-8000-0000000000a1');
    expect(first!.textContent).toMatch(/41.*Shady Motors.*38% of jobs flagged in 30 days/);
    expect(first!.textContent).toMatch(/Never visited/);
    expect(second!.textContent).toMatch(/No warning signs.*Last visit .*All fine/);
  });
});
