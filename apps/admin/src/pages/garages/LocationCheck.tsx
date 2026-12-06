import { ExternalLink } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { type GarageDetail, googleMapsUrl, plotAroundPin } from '@/lib/garages';

const SIZE = 220;

/**
 * Is the garage where it says (admin/08)? Its pin, and where its last odometer photos were taken.
 * Photos more than 2 km away are red: a warning sign. Drawn here without a map; each point opens
 * in Google Maps (no API key needed for links).
 */
export function LocationCheck({ garage }: { garage: GarageDetail }) {
  const { location, photoPoints, farPhotos } = garage;
  const dots = location ? plotAroundPin(location, photoPoints, SIZE) : [];
  const far = photoPoints.filter((p) => p.far);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Location check</CardTitle>
        <CardDescription>
          {!location
            ? 'No map pin set for this garage.'
            : photoPoints.length === 0
              ? 'No odometer photos with a location yet.'
              : farPhotos > 0
                ? `${farPhotos} of the last ${photoPoints.length} odometer photos were taken more than 2 km from the pin.`
                : `All ${photoPoints.length} recent odometer photos were taken near the pin.`}
        </CardDescription>
      </CardHeader>
      {location && (
        <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-start">
          <svg
            viewBox={`0 0 ${SIZE} ${SIZE}`}
            className="size-56 shrink-0 rounded-md border bg-muted/40"
            role="img"
            aria-label={`Garage pin and ${photoPoints.length} photo locations`}
          >
            {photoPoints.map((p, i) => (
              <circle
                key={`${p.jobId}-${p.takenAt}`}
                cx={dots[i]!.x}
                cy={dots[i]!.y}
                r={4}
                className={p.far ? 'fill-danger-600' : 'fill-brand-600/60'}
              />
            ))}
            <path
              d={`M${SIZE / 2} ${SIZE / 2 - 2} l-6 -12 a6 6 0 1 1 12 0 z`}
              className="fill-foreground"
            />
          </svg>
          <div className="flex min-w-0 flex-col gap-2 text-sm">
            <a
              className="inline-flex items-center gap-1 underline"
              href={googleMapsUrl(location)}
              target="_blank"
              rel="noreferrer"
            >
              Garage pin in Google Maps <ExternalLink className="size-3" aria-hidden />
            </a>
            {far.length > 0 && (
              <ul className="flex flex-col gap-1" aria-label="Photos far from the garage">
                {far.slice(0, 5).map((p) => (
                  <li key={`${p.jobId}-${p.takenAt}`}>
                    <a
                      className="text-danger-700 underline"
                      href={googleMapsUrl(p)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {p.distanceKm} km away
                    </a>{' '}
                    <span className="text-muted-foreground">
                      {new Date(p.takenAt).toLocaleDateString('en-PK', { dateStyle: 'medium' })}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </CardContent>
      )}
    </Card>
  );
}
