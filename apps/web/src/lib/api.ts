import { createApiClient } from '@carfax/api-client';
import { publicConfig } from './config';

/**
 * The typed API client (admin/03's `@carfax/api-client`). `credentials: 'include'` sends the
 * buyer's login cookie: the site and the API share a parent domain (web/01).
 */
export const api = () =>
  createApiClient({ baseUrl: publicConfig().NEXT_PUBLIC_API_URL, credentials: 'include' });
