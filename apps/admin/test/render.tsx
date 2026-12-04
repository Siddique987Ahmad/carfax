import { QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { type Me, type Session, setSessionForTests } from '@/auth/session';
import { createQueryClient } from '@/lib/query';
import { routes } from '@/router';

export const teamMember = (roles: string[], name = 'Test Admin'): Me => ({
  id: '00000000-0000-4000-8000-000000000001',
  phone: '+923001234567',
  name,
  roles,
  garages: [],
});

/**
 * Renders the app at a path, with a fresh query client (no retries). Signed in as a super admin
 * unless `session` says otherwise (e.g. `{ status: 'unknown' }` to restore from the cookie).
 */
export function renderApp(
  path: string,
  session: Session = { status: 'signedIn', user: teamMember(['admin']) },
) {
  setSessionForTests(session);
  const client = createQueryClient();
  client.setDefaultOptions({ queries: { ...client.getDefaultOptions().queries, retry: false } });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const result = render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { ...result, router, client };
}
