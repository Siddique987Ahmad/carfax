import type { AdminPermission } from '@carfax/shared';
import { type ReactNode, useEffect } from 'react';
import { Link, Navigate, Outlet, useLocation } from 'react-router';
import { EmptyState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { restoreSession, useCan, useSession } from './session';

const loginPath = (location: { pathname: string; search: string }) =>
  `/login?next=${encodeURIComponent(location.pathname + location.search)}`;

/** Every page but /login (admin/06): signed in, or off to /login and back here afterwards. */
export function RequireAuth() {
  const session = useSession();
  const location = useLocation();
  useEffect(() => {
    if (session.status === 'unknown') void restoreSession();
  }, [session.status]);

  if (session.status === 'signedIn') return <Outlet />;
  if (session.status === 'signedOut') return <Navigate to={loginPath(location)} replace />;
  if (session.status === 'expired') {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-muted p-4">
        <Card className="w-full max-w-sm">
          <CardHeader>
            <CardTitle>Session expired</CardTitle>
            <CardDescription>
              For safety you’re signed out after 12 hours, or when you sign out in another tab. Sign
              in again to carry on where you were.
            </CardDescription>
          </CardHeader>
          <CardFooter>
            <Button asChild className="w-full">
              <Link to={loginPath(location)} replace>
                Sign in again
              </Link>
            </Button>
          </CardFooter>
        </Card>
      </main>
    );
  }
  return (
    <main className="flex min-h-dvh items-center justify-center text-sm text-muted-foreground">
      <p role="status">Loading…</p>
    </main>
  );
}

/** A screen only some roles may open; the API refuses the others anyway. */
export function RequirePermission(props: { permission?: AdminPermission; children: ReactNode }) {
  const can = useCan();
  if (props.permission && !can(props.permission)) {
    return (
      <EmptyState
        title="Not allowed"
        description="Your role can’t open this page. Ask a super admin if you need it."
      />
    );
  }
  return props.children;
}
