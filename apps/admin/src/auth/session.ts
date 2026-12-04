import { type Schema, unwrap } from '@carfax/api-client';
import { type AdminPermission, can, type PlatformRole } from '@carfax/shared';
import { useSyncExternalStore } from 'react';
import { api, onSessionLost, refreshAccessToken, tokenStore } from '@/lib/api';

export type Me = Schema<'MeDto'>;
export type Session =
  /** Not looked at yet: the first guard restores it from the refresh cookie. */
  | { status: 'unknown' }
  | { status: 'loading' }
  | { status: 'signedOut' }
  /** Was signed in, and a refresh failed (12 hours up, signed out elsewhere, role removed). */
  | { status: 'expired' }
  | { status: 'signedIn'; user: Me };

let session: Session = { status: 'unknown' };
const listeners = new Set<() => void>();
const endListeners = new Set<() => void>();
function set(next: Session) {
  session = next;
  for (const l of listeners) l();
}

/** Other tabs: signing out in one signs out all; signing in lets the others pick it up. */
const channel =
  typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('carfax-admin-session');
channel?.addEventListener('message', (event: MessageEvent<'signed-out' | 'signed-in'>) => {
  if (event.data === 'signed-out') endLocally({ status: 'signedOut' });
  if (event.data === 'signed-in' && session.status !== 'signedIn') void restoreSession();
});

function endLocally(next: Session) {
  tokenStore.set(null);
  set(next);
  for (const l of endListeners) l();
}

async function loadMe(): Promise<Me | null> {
  try {
    return await unwrap(api.GET('/v1/auth/me'));
  } catch {
    return null;
  }
}

/** On app load: the refresh cookie gives a new access token, if the session is still valid. */
export async function restoreSession(): Promise<void> {
  set({ status: 'loading' });
  const user = (await refreshAccessToken()) ? await loadMe() : null;
  if (user) set({ status: 'signedIn', user });
  else endLocally({ status: 'signedOut' });
}

/** After both sign-in steps (the access token is already in the token store). */
export async function startSession(): Promise<void> {
  const user = await loadMe();
  if (!user) return endLocally({ status: 'signedOut' });
  set({ status: 'signedIn', user });
  channel?.postMessage('signed-in');
}

/** Signs out here and in every other tab; the API revokes the refresh token. */
export async function signOut(): Promise<void> {
  try {
    await api.POST('/v1/auth/logout', { body: { audience: 'admin' } });
  } finally {
    endLocally({ status: 'signedOut' });
    channel?.postMessage('signed-out');
  }
}

/** A refresh failed while signed in: show "session expired". */
export function expireSession(): void {
  if (session.status === 'signedIn') endLocally({ status: 'expired' });
}
onSessionLost(expireSession);

/** When a session ends (sign-out, expiry): e.g. clear cached data. */
export const onSessionEnd = (listener: () => void) => {
  endListeners.add(listener);
  return () => endListeners.delete(listener);
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const useSession = () => useSyncExternalStore(subscribe, () => session);

/** For tests: start in a given state. */
export const setSessionForTests = (next: Session) => set(next);

/** Whether the signed-in person's roles allow a permission (ADMIN_PERMISSIONS in @carfax/shared). */
export function useCan(): (permission: AdminPermission) => boolean {
  const current = useSession();
  return (permission) =>
    current.status === 'signedIn' && can(current.user.roles as PlatformRole[], permission);
}

/** `/login?next=…` only ever sends people to a page of this app. */
export function safeNext(next: string | null | undefined): string {
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/';
}
