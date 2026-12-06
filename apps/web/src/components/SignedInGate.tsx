'use client';

import type { ReactNode } from 'react';
import { useSession } from '@/auth/session';
import { LoginDialog, type LoginTexts } from './LoginDialog';

/**
 * Shows `children` to a signed-in buyer, and the sign-in step to everyone else (web/08). Private
 * pages render their data in the browser after sign-in; the API checks every call.
 */
export function SignedInGate({
  children,
  login,
  locale,
  loading,
}: {
  children: ReactNode;
  login: LoginTexts;
  locale: 'en' | 'ur';
  loading: string;
}) {
  const { session } = useSession();
  if (session.status === 'loading')
    return (
      <p aria-busy="true" className="text-slate-600">
        {loading}
      </p>
    );
  if (session.status === 'signed-out') return <LoginDialog texts={login} locale={locale} />;
  return <>{children}</>;
}
