import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Link } from 'react-router';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useUrlState } from '@/hooks/useUrlState';
import { canSearch, type CarSearchResult, MIN_SEARCH, searchCars } from '@/lib/cars';

const date = (iso: string) => new Date(iso).toLocaleDateString('en-PK', { dateStyle: 'medium' });

function MatchLine({ r }: { r: CarSearchResult }) {
  if (r.match.kind === 'chassis')
    return (
      <>
        Chassis <bdi className="font-mono">{r.chassisNo}</bdi>
      </>
    );
  if (r.match.current)
    return (
      <>
        Has plate <bdi className="font-mono">{r.match.regNo}</bdi> now
      </>
    );
  return (
    <span className="text-warning-700">
      Had plate <bdi className="font-mono">{r.match.regNo}</bdi>
      {r.match.from && r.match.to && ` from ${date(r.match.from)} to ${date(r.match.to)}`}
      {r.currentRegNo && (
        <>
          ; now <bdi className="font-mono">{r.currentRegNo}</bdi>
        </>
      )}
    </span>
  );
}

/**
 * Find a car by plate (current or past) or chassis, in any spelling (admin/11). The search is in
 * the URL, so a link to a search can be shared.
 */
export function CarsPage() {
  const [q, setQ] = useUrlState({ q: '' });
  const [draft, setDraft] = useState(q.q);
  const results = useQuery({
    queryKey: ['admin-cars', q.q],
    queryFn: () => searchCars(q.q),
    enabled: canSearch(q.q),
    meta: { silent: true },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setQ({ q: draft.trim() });
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Cars"
        description="Find a car by plate (current or past) or chassis number."
      />
      <form onSubmit={submit} role="search" className="flex gap-2">
        <Input
          aria-label="Plate or chassis number"
          placeholder="LEA-1234 or chassis number"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          autoFocus
          className="max-w-md"
        />
        <Button type="submit">
          <Search aria-hidden /> Search
        </Button>
      </form>
      {!q.q ? null : !canSearch(q.q) ? (
        <p className="text-sm text-muted-foreground">
          Type at least {MIN_SEARCH} letters or digits.
        </p>
      ) : results.isPending ? (
        <LoadingSkeleton rows={3} label="Searching" />
      ) : results.isError ? (
        <ErrorState error={results.error} onRetry={() => results.refetch()} />
      ) : results.data.items.length === 0 ? (
        <EmptyState
          title="No car found"
          description={`Nothing matches ${results.data.query}. Check the plate, or try the chassis number.`}
        />
      ) : (
        <ul className="flex flex-col divide-y rounded-md border" aria-label="Cars found">
          {results.data.items.map((r) => (
            <li key={`${r.carId}-${r.match.regNo ?? 'chassis'}-${r.match.from ?? ''}`}>
              <Link
                to={`/cars/${r.carId}`}
                className="flex flex-col gap-0.5 p-3 hover:bg-muted/50 sm:flex-row sm:items-center sm:justify-between"
              >
                <span>
                  <span className="font-medium">
                    {r.currentRegNo ? (
                      <bdi className="font-mono">{r.currentRegNo}</bdi>
                    ) : (
                      'No plate'
                    )}
                    {' · '}
                    {r.name ?? 'Unknown car'}
                    {r.year && ` ${r.year}`}
                  </span>
                  <span className="block text-sm text-muted-foreground">
                    <MatchLine r={r} />
                    {r.mergedIntoId && ' · merged into another car'}
                  </span>
                </span>
                <span className="text-sm text-muted-foreground">
                  {r.jobs} {r.jobs === 1 ? 'job' : 'jobs'}
                  {r.lastJobDate && ` · last ${r.lastJobDate}`}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
