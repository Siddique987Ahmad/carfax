import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';
import { Toaster } from '@/components/ui/sonner';
import { expireSession, onSessionEnd } from '@/auth/session';
import { createQueryClient, onUnauthorized } from '@/lib/query';
import { createRouter } from './router';
import './index.css';

const queryClient = createQueryClient();
// Signed out or expired: no cached data from the last person stays in memory.
onSessionEnd(() => queryClient.clear());
// A 401 that a refresh couldn't fix.
onUnauthorized(expireSession);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={createRouter()} />
    </QueryClientProvider>
    <Toaster position="top-center" />
  </StrictMode>,
);
