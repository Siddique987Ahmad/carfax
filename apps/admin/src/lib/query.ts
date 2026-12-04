import { ApiRequestError } from '@carfax/api-client';
import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

declare module '@tanstack/react-query' {
  interface Register {
    /** `meta: { silent: true }` on a query or mutation: the page shows its own error, no toast. */
    queryMeta: { silent?: boolean };
    mutationMeta: { silent?: boolean };
  }
}

/** Called on any 401 (admin/06 will refresh the token or send the user to /login). */
let unauthorized: () => void = () => {};
export const onUnauthorized = (handler: () => void) => {
  unauthorized = handler;
};

/** A message for people from any error a query or mutation throws. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiRequestError) {
    if (error.status === 0) return 'Can’t reach the server. Check your connection.';
    return error.requestId ? `${error.message} (ref ${error.requestId})` : error.message;
  }
  return 'Something went wrong.';
}

function report(error: unknown, silent?: boolean) {
  if (error instanceof ApiRequestError && error.status === 401) unauthorized();
  if (!silent) toast.error(errorMessage(error));
}

/**
 * The admin app's query client (admin/03): failed calls show a toast; a 4xx is not retried (the
 * same request would fail again), anything else twice.
 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    queryCache: new QueryCache({ onError: (e, query) => report(e, query.meta?.silent) }),
    mutationCache: new MutationCache({
      onError: (e, _v, _c, mutation) => report(e, mutation.meta?.silent),
    }),
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        refetchOnWindowFocus: false,
        retry: (count, error) =>
          !(error instanceof ApiRequestError && error.status >= 400 && error.status < 500) &&
          count < 2,
      },
    },
  });
}
