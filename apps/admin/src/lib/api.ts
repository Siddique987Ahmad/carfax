import { createApiClient } from '@carfax/api-client';
import { config } from '@/config';

/**
 * The access token (15 minutes), in memory only, never in localStorage. The refresh token is in
 * an httpOnly cookie the page can't read (admin/06).
 */
let accessToken: string | null = null;
export const tokenStore = {
  get: () => accessToken,
  set: (token: string | null) => {
    accessToken = token;
  },
};

/** Called when a refresh fails while signed in: the session has ended (auth/session.ts). */
let sessionLost: () => void = () => {};
export const onSessionLost = (handler: () => void) => {
  sessionLost = handler;
};

const isAuthCall = (url: string) => new URL(url).pathname.startsWith('/v1/auth/');

/**
 * Fetch with a silent refresh: a 401 from the API gets one new access token (from the refresh
 * cookie) and the request is sent again. Calls to /v1/auth/* are left alone.
 */
async function fetchWithRefresh(request: Request): Promise<Response> {
  const retry = request.clone();
  const response = await fetch(request);
  if (response.status !== 401 || isAuthCall(request.url) || !accessToken) return response;
  if (!(await refreshAccessToken())) {
    sessionLost();
    return response;
  }
  retry.headers.set('Authorization', `Bearer ${accessToken}`);
  return fetch(retry);
}

/** The one typed API client the admin app uses. */
export const api = createApiClient({
  baseUrl: config.apiUrl,
  getToken: tokenStore.get,
  credentials: 'include',
  fetch: fetchWithRefresh,
});

let refreshing: Promise<boolean> | null = null;
/**
 * A new access token from the refresh cookie (which rotates). One at a time: requests that fail
 * together wait for the same refresh. False when the session is over (12 hours, signed out).
 */
export function refreshAccessToken(): Promise<boolean> {
  refreshing ??= (async () => {
    try {
      const { data } = await api.POST('/v1/auth/refresh', { body: { audience: 'admin' } });
      tokenStore.set(data?.accessToken ?? null);
      return Boolean(data);
    } catch {
      return false;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}
