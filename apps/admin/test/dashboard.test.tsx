import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatMetric, formatTarget, targetMet, trend } from '@/lib/stats';
import { renderApp } from './render';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const metric = (over: Record<string, unknown>) => ({
  unit: 'count',
  help: 'help',
  pilotTarget: null,
  oneCityTarget: null,
  live: true,
  notLiveReason: null,
  value: 1,
  valueDate: '2026-12-04',
  previous: null,
  series: [
    { date: '2026-12-03', value: 1 },
    { date: '2026-12-04', value: 1 },
  ],
  ...over,
});
const stats = {
  from: '2026-09-05',
  to: '2026-12-04',
  city: 'all',
  cities: ['Karachi', 'Lahore'],
  lastSnapshot: '2026-12-04',
  queues: { flaggedJobs: 7, pendingGarages: 2, openCorrections: 1 },
  revenue: { orders: 12, paidOrders: 3, revenuePkr: 4500, refunds: 1, refundedPkr: 1500 },
  survey: [{ pricePkr: 1000, answers: 4, yes: 3, maybe: 1 }],
  metrics: [
    metric({
      metric: 'active_garages',
      label: 'Active garages',
      value: 6,
      previous: 4,
      pilotTarget: 5,
      oneCityTarget: 100,
    }),
    metric({
      metric: 'jobs_per_garage_week',
      label: 'Jobs per garage per week',
      unit: 'per_week',
      value: 8.25,
      pilotTarget: 10,
      oneCityTarget: 15,
    }),
    metric({
      metric: 'odometer_photo_share',
      label: 'Jobs with an odometer photo',
      unit: 'share',
      value: 0.93,
      pilotTarget: 0.9,
      oneCityTarget: 0.95,
    }),
    metric({
      metric: 'reminder_return_rate',
      label: 'Customers who came back after a reminder',
      unit: 'share',
      value: 0.4,
      pilotTarget: 'Measure baseline',
      oneCityTarget: 'Up vs baseline',
    }),
    metric({
      metric: 'report_search_hit_rate',
      label: 'Report searches that find a history',
      unit: 'share',
      live: false,
      value: null,
      series: [],
      notLiveReason: 'Not live yet: comes with api/15 and web/07',
      pilotTarget: 'Not yet measured',
      oneCityTarget: 0.3,
    }),
    metric({
      metric: 'paying_buyers',
      label: 'Paying report buyers and dealers',
      value: 0,
      pilotTarget: '0 (free tests)',
      oneCityTarget: 'First paying dealers',
    }),
    metric({ metric: 'cars_with_history', label: 'Cars with 2 or more records', value: 240 }),
    metric({
      metric: 'jobs',
      label: 'Jobs',
      series: [
        { date: '2026-12-03', value: 12 },
        { date: '2026-12-04', value: 9 },
      ],
    }),
  ],
};

const fetchMock = vi.fn<(r: Request) => Promise<Response>>();
beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (r) =>
    new URL(r.url).pathname === '/v1/admin/stats'
      ? json(200, stats)
      : json(200, { total: 0, byCode: {}, items: [], status: 'ok', checks: {} }),
  );
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('dashboard (admin/16)', () => {
  it('shows each metric with both product-doc targets, met or not', async () => {
    renderApp('/');
    const active = within(await screen.findByLabelText('Active garages'));
    expect(active.getByText('6')).toBeTruthy();
    expect(active.getByText(/4 30 days before/)).toBeTruthy();
    expect(active.getByText('Pilot target (month 4)').nextSibling!.textContent).toMatch(
      /5\+ \(met\)/,
    );
    expect(active.getByText('One city (month 12)').nextSibling!.textContent).toMatch(
      /100\+ \(not met\)/,
    );
    const photos = within(screen.getByLabelText('Jobs with an odometer photo'));
    expect(photos.getByText('93%')).toBeTruthy();
    expect(photos.getByText(/95%/)).toBeTruthy();
    const searches = within(screen.getByLabelText('Report searches that find a history'));
    expect(searches.getByText(/Not live yet/)).toBeTruthy();
    expect(searches.getByText('Not yet measured')).toBeTruthy();
    expect(screen.getByRole('img', { name: '21 jobs in 2 days' })).toBeTruthy();
    const revenue = within(screen.getByRole('region', { name: 'Report revenue' }));
    expect(revenue.getByText('Rs 4,500')).toBeTruthy();
    expect(revenue.getByText('1 · Rs 1,500')).toBeTruthy();
    const survey = within(screen.getByRole('table', { name: 'Survey answers by price' }));
    expect(survey.getByText('Rs 1,000')).toBeTruthy();
    expect(survey.getByText('3 (75%)')).toBeTruthy();
    const queues = within(screen.getByRole('region', { name: 'Waiting for the team' }));
    expect(queues.getByRole('link', { name: /7\s*Flagged jobs/ }).getAttribute('href')).toBe(
      '/jobs/flagged',
    );
  });

  it('the city filter and range go in the URL and the request', async () => {
    const { router } = renderApp('/');
    await screen.findByRole('option', { name: 'Lahore' });
    fireEvent.change(screen.getByRole('combobox', { name: 'City' }), {
      target: { value: 'Lahore' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Year' }));
    await waitFor(() => expect(router.state.location.search).toBe('?city=Lahore&days=365'));
    await waitFor(() => {
      const last = fetchMock.mock.calls.filter(([r]) => r.url.includes('/v1/admin/stats')).at(-1)!;
      expect(new URL(last[0].url).searchParams.get('city')).toBe('Lahore');
    });
  });

  it('formats values and targets in their unit', () => {
    expect(formatMetric(0.934, 'share')).toBe('93%');
    expect(formatMetric(8.25, 'per_week')).toBe('8.3');
    expect(formatMetric(null, 'count')).toBe('—');
    expect(formatTarget(0.9, 'share')).toBe('90%');
    expect(formatTarget(10, 'per_week')).toBe('10+');
    expect(targetMet(9, 10)).toBe(false);
    expect(targetMet(9, 'Measure baseline')).toBeNull();
    expect(trend({ value: 3, previous: 5 })).toBe('down');
  });
});
