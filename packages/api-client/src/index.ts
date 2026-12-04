import createClient, { type Client, type Middleware } from 'openapi-fetch';
import type { components, paths } from './schema';

export type { components, paths };
/** A response or request body by its OpenAPI schema name, e.g. `Schema<'HealthDto'>`. */
export type Schema<Name extends keyof components['schemas']> = components['schemas'][Name];
export type ApiClient = Client<paths>;

/** The API's error body (api/01): `{ error: { code, message, details?, requestId } }`. */
export interface ApiErrorBody {
  error: { code: string; message: string; details?: unknown; requestId?: string };
}

/**
 * Any failed API call (admin/03): the status (0 when the server couldn't be reached), the API's
 * error code (ERROR_CODES in @carfax/shared, or NETWORK / UNKNOWN), a message for people, and
 * the request id to quote to support.
 */
export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly requestId?: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }

  static fromBody(status: number, body: unknown): ApiRequestError {
    const e = (body as Partial<ApiErrorBody> | undefined)?.error;
    if (e && typeof e.code === 'string' && typeof e.message === 'string')
      return new ApiRequestError(status, e.code, e.message, e.requestId, e.details);
    return new ApiRequestError(status, 'UNKNOWN', `The server answered ${status}`);
  }
}

export interface ApiClientOptions {
  /** e.g. http://localhost:3000; paths already start with /v1. */
  baseUrl: string;
  /** The current access token, if signed in (admin/04 and admin/06). */
  getToken?: () => string | null | undefined;
  /** 'include' sends cookies to the API, e.g. the admin panel's refresh cookie (admin/06). */
  credentials?: RequestCredentials;
  /** Defaults to the global fetch, looked up at each call (so tests can replace it). */
  fetch?: (request: Request) => Promise<Response>;
}

/**
 * The typed API client (admin/03), generated from the API's OpenAPI spec (`openapi.json`, written
 * by the API's build): paths, parameters and bodies are checked by TypeScript, so a change in the
 * API breaks the apps' type-check until they're updated.
 *
 *   const { data, error, response } = await api.GET('/v1/health');
 *   const health = await unwrap(api.GET('/v1/cars/lookup', { params: { query: { q } } }));
 */
export function createApiClient(options: ApiClientOptions): ApiClient {
  const client = createClient<paths>({
    baseUrl: options.baseUrl.replace(/\/+$/, ''),
    ...(options.credentials ? { credentials: options.credentials } : {}),
    fetch: (input) => (options.fetch ?? globalThis.fetch)(input),
  });
  const auth: Middleware = {
    onRequest({ request }) {
      const token = options.getToken?.();
      if (token) request.headers.set('Authorization', `Bearer ${token}`);
      return request;
    },
  };
  client.use(auth);
  return client;
}

/**
 * The data of a successful call, or an ApiRequestError: for TanStack Query's queryFn and
 * mutationFn, which expect a thrown error. A network failure becomes status 0, code NETWORK.
 */
export async function unwrap<T>(
  call: Promise<{ data?: T; error?: unknown; response: Response }>,
): Promise<T> {
  let result: Awaited<typeof call>;
  try {
    result = await call;
  } catch (cause) {
    throw new ApiRequestError(
      0,
      'NETWORK',
      "Can't reach the server. Check your connection and try again.",
      undefined,
      cause instanceof Error ? cause.message : undefined,
    );
  }
  if (result.response.ok) return result.data as T;
  throw ApiRequestError.fromBody(result.response.status, result.error);
}
