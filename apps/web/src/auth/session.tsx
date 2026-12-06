'use client';

import { type ApiClient, createApiClient, unwrap } from '@carfax/api-client';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { publicConfig } from '@/lib/config';

export interface SessionUser {
  id: string;
  phone: string;
  name: string | null;
  roles: string[];
}

export type Session =
  { status: 'loading' } | { status: 'signed-out' } | { status: 'signed-in'; user: SessionUser };

/** What the API answers to a code check or a refresh, for the website. */
export interface WebTokens {
  accessToken: string;
  expiresIn: number;
}

interface SessionContext {
  session: Session;
  /** After a successful code check (LoginDialog). */
  signedIn: (tokens: WebTokens) => Promise<void>;
  logout: () => Promise<void>;
  /** An API client that sends the current access token. */
  api: ApiClient;
}

/**
 * The access token, in memory only (never localStorage), read by the API client at each call. One
 * per page, like the provider.
 */
const accessToken: { value: string | null } = { value: null };
const setAccessToken = (value: string | null) => {
  accessToken.value = value;
};

/**
 * A hint, not a secret: '1' after a sign-in on this browser, removed on logout. Without it the page
 * doesn't ask the API for a refresh, so most visitors (never signed in) cost no extra request.
 */
export const SIGNED_IN_HINT = 'carfax.signedIn';
const hint = {
  get: () => {
    try {
      return localStorage.getItem(SIGNED_IN_HINT) === '1';
    } catch {
      return true; // Storage blocked: just ask the API.
    }
  },
  set: (on: boolean) => {
    try {
      if (on) localStorage.setItem(SIGNED_IN_HINT, '1');
      else localStorage.removeItem(SIGNED_IN_HINT);
    } catch {
      // Storage blocked: fine, the API decides.
    }
  },
};

const Context = createContext<SessionContext | null>(null);

/** Refresh this long before the 15-minute access token runs out. */
const REFRESH_EARLY_SECONDS = 60;

/**
 * The buyer's session (web/08). The refresh token is the API's httpOnly `carfax_refresh` cookie
 * (path `/v1/auth`), which neither this page nor the website's server can read; the access token
 * lives only in memory here. On load the provider asks the API for a fresh access token with the
 * cookie (credentials included); no cookie means signed out. It refreshes again a minute before
 * the token expires. Every private API call is still checked by the API.
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session>({ status: 'loading' });
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const baseUrl = publicConfig().NEXT_PUBLIC_API_URL;

  const [api] = useState(() =>
    createApiClient({ baseUrl, credentials: 'include', getToken: () => accessToken.value }),
  );

  const signedOut = useCallback(() => {
    setAccessToken(null);
    hint.set(false);
    clearTimeout(timer.current);
    setSession({ status: 'signed-out' });
  }, []);

  const refreshRef = useRef<() => Promise<void>>(async () => {});

  const signedIn = useCallback(
    async (tokens: WebTokens) => {
      setAccessToken(tokens.accessToken);
      clearTimeout(timer.current);
      timer.current = setTimeout(
        () => void refreshRef.current(),
        Math.max(tokens.expiresIn - REFRESH_EARLY_SECONDS, 10) * 1000,
      );
      try {
        const me = await unwrap(api.GET('/v1/auth/me'));
        hint.set(true);
        setSession({
          status: 'signed-in',
          user: { id: me.id, phone: me.phone, name: me.name, roles: me.roles },
        });
      } catch {
        signedOut();
      }
    },
    [api, signedOut],
  );

  useEffect(() => {
    refreshRef.current = async () => {
      try {
        const tokens = await unwrap(api.POST('/v1/auth/refresh', { body: { audience: 'web' } }));
        await signedIn(tokens);
      } catch {
        signedOut();
      }
    };
  }, [api, signedIn, signedOut]);

  useEffect(() => {
    if (hint.get()) void refreshRef.current();
    else void Promise.resolve().then(signedOut);
    return () => clearTimeout(timer.current);
  }, [signedOut]);

  const logout = useCallback(async () => {
    try {
      await api.POST('/v1/auth/logout', { body: { audience: 'web' } });
    } finally {
      signedOut();
    }
  }, [api, signedOut]);

  const value = useMemo(
    () => ({ session, signedIn, logout, api }),
    [session, signedIn, logout, api],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useSession(): SessionContext {
  const value = useContext(Context);
  if (!value) throw new Error('useSession needs a SessionProvider');
  return value;
}
