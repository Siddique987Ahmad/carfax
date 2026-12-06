import { useMutation } from '@tanstack/react-query';
import { ExternalLink, ImageOff, ZoomIn } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { errorMessage } from '@/lib/query';
import { fetchOriginalPhoto, type ReviewPhoto } from '@/lib/jobs';
import { cn } from '@/lib/utils';

const STATE_TEXT: Record<Exclude<ReviewPhoto['state'], 'ready'>, string> = {
  processing: 'The photo arrived and is being prepared. Check again in a minute.',
  not_uploaded: 'The photo never arrived from the phone.',
  invalid: 'The file isn’t a readable photo.',
};

/**
 * A job photo (admin/10): the display version, tap to open it large and tap again to zoom. The
 * untouched original is a separate, audited 5-minute link, only when asked for.
 */
export function PhotoViewer({ jobId, photo }: { jobId: string; photo: ReviewPhoto }) {
  const [open, setOpen] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const original = useMutation({
    mutationFn: () => fetchOriginalPhoto(jobId, photo.id),
    meta: { silent: true },
    onSuccess: ({ url }) => window.open(url, '_blank', 'noopener'),
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (photo.state !== 'ready' || !photo.displayUrl) {
    return (
      <div className="flex aspect-[4/3] flex-col items-center justify-center gap-2 rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">
        <ImageOff className="size-6" aria-hidden />
        <p>{STATE_TEXT[photo.state as keyof typeof STATE_TEXT] ?? 'No photo.'}</p>
        {photo.invalidReason && (
          <p className="text-xs">({photo.invalidReason.replace(/_/g, ' ')})</p>
        )}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        className="group relative overflow-hidden rounded-md border bg-black"
        onClick={() => setOpen(true)}
        aria-label={`Open the ${photo.kind} photo large`}
      >
        <img
          src={photo.displayUrl}
          alt={`${photo.kind} photo`}
          className="aspect-[4/3] w-full object-contain"
        />
        <ZoomIn className="absolute end-2 bottom-2 size-6 text-white opacity-80" aria-hidden />
      </button>
      <Button
        variant="ghost"
        size="sm"
        className="self-start"
        disabled={original.isPending}
        onClick={() => original.mutate()}
      >
        <ExternalLink aria-hidden /> Original file
      </Button>
      <Dialog open={open} onOpenChange={(v) => (setOpen(v), setZoomed(false))}>
        <DialogContent className="max-h-dvh max-w-[min(100vw,72rem)] overflow-auto p-2">
          <DialogTitle className="sr-only">The {photo.kind} photo</DialogTitle>
          <button
            type="button"
            className={cn('block overflow-auto', zoomed ? 'cursor-zoom-out' : 'cursor-zoom-in')}
            onClick={() => setZoomed((z) => !z)}
            aria-label={zoomed ? 'Zoom out' : 'Zoom in'}
          >
            <img
              src={photo.displayUrl}
              alt={`${photo.kind} photo, large`}
              className={cn('max-w-none transition-[width]', zoomed ? 'w-[200%]' : 'w-full')}
            />
          </button>
        </DialogContent>
      </Dialog>
    </div>
  );
}
