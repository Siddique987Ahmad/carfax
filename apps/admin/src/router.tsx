import { createBrowserRouter, type RouteObject } from 'react-router';
import { RequireAuth, RequirePermission } from './auth/guards';
import { AppLayout } from './layout/AppLayout';
import { NAV_ITEMS } from './layout/nav';
import { ComingSoonPage } from './pages/ComingSoonPage';
import { DemoListPage } from './pages/DemoListPage';
import { HomePage } from './pages/HomePage';
import { LoginPage } from './pages/login/LoginPage';
import { NotFoundPage } from './pages/NotFoundPage';

/** Built screens; every other section in the menu shows a placeholder until its plan is done. */
const BUILT: Record<string, RouteObject['element']> = {
  '/': <HomePage />,
  '/demo': <DemoListPage />,
};

/**
 * The admin routes: sign-in on its own, everything else signed in and inside the shell (admin/02),
 * each section behind its permission (admin/06).
 */
export const routes: RouteObject[] = [
  { path: '/login', element: <LoginPage /> },
  {
    element: <RequireAuth />,
    children: [
      {
        element: <AppLayout />,
        children: [
          ...NAV_ITEMS.map((item) => ({
            path: item.to,
            element: (
              <RequirePermission permission={item.permission}>
                {BUILT[item.to] ?? <ComingSoonPage title={item.label} plan={item.plan} />}
              </RequirePermission>
            ),
          })),
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
];

export const createRouter = () => createBrowserRouter(routes);
