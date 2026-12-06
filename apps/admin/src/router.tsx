import { createBrowserRouter, type RouteObject } from 'react-router';
import { RequireAuth, RequirePermission } from './auth/guards';
import { AppLayout } from './layout/AppLayout';
import { NAV_ITEMS } from './layout/nav';
import { ComingSoonPage } from './pages/ComingSoonPage';
import { AuditPage } from './pages/audit/AuditPage';
import { CarDetailPage } from './pages/cars/CarDetailPage';
import { CarsPage } from './pages/cars/CarsPage';
import { DuplicatesPage } from './pages/cars/DuplicatesPage';
import { MergePage } from './pages/cars/MergePage';
import { DemoListPage } from './pages/DemoListPage';
import { GarageDetailPage } from './pages/garages/GarageDetailPage';
import { CorrectionRequestsPage } from './pages/jobs/CorrectionRequestsPage';
import { FlaggedJobsPage } from './pages/jobs/FlaggedJobsPage';
import { JobReviewPage } from './pages/jobs/JobReviewPage';
import { DisputeDetailPage } from './pages/disputes/DisputeDetailPage';
import { DisputesPage } from './pages/disputes/DisputesPage';
import { DealerDetailPage } from './pages/dealers/DealerDetailPage';
import { DealersPage } from './pages/dealers/DealersPage';
import { OrderDetailPage } from './pages/orders/OrderDetailPage';
import { OrdersPage } from './pages/orders/OrdersPage';
import { RiskPage } from './pages/garages/RiskPage';
import { GaragesPage } from './pages/garages/GaragesPage';
import { HomePage } from './pages/HomePage';
import { LoginPage } from './pages/login/LoginPage';
import { TeamPage } from './pages/team/TeamPage';
import { NotFoundPage } from './pages/NotFoundPage';

/** Built screens; every other section in the menu shows a placeholder until its plan is done. */
export const BUILT: Record<string, RouteObject['element']> = {
  '/': <HomePage />,
  '/demo': <DemoListPage />,
  '/garages': <GaragesPage />,
  '/jobs/flagged': <FlaggedJobsPage />,
  '/cars': <CarsPage />,
  '/jobs/corrections': <CorrectionRequestsPage />,
  '/team': <TeamPage />,
  '/orders': <OrdersPage />,
  '/dealers': <DealersPage />,
  '/disputes': <DisputesPage />,
  '/audit': <AuditPage />,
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
          {
            path: '/disputes/:id',
            element: (
              <RequirePermission permission="disputes.manage">
                <DisputeDetailPage />
              </RequirePermission>
            ),
          },
          {
            path: '/dealers/:id',
            element: (
              <RequirePermission permission="dealers.manage">
                <DealerDetailPage />
              </RequirePermission>
            ),
          },
          {
            path: '/orders/:id',
            element: (
              <RequirePermission permission="orders.view">
                <OrderDetailPage />
              </RequirePermission>
            ),
          },
          {
            path: '/garages/risk',
            element: (
              <RequirePermission permission="garages.view">
                <RiskPage />
              </RequirePermission>
            ),
          },
          {
            path: '/garages/:id',
            element: (
              <RequirePermission permission="garages.view">
                <GarageDetailPage />
              </RequirePermission>
            ),
          },
          {
            path: '/cars/duplicates',
            element: (
              <RequirePermission permission="cars.view">
                <DuplicatesPage />
              </RequirePermission>
            ),
          },
          {
            path: '/cars/merge',
            element: (
              <RequirePermission permission="cars.edit">
                <MergePage />
              </RequirePermission>
            ),
          },
          {
            path: '/cars/:id',
            element: (
              <RequirePermission permission="cars.view">
                <CarDetailPage />
              </RequirePermission>
            ),
          },
          {
            path: '/jobs/:id',
            element: (
              <RequirePermission permission="jobs.view">
                <JobReviewPage />
              </RequirePermission>
            ),
          },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
];

export const createRouter = () => createBrowserRouter(routes);
