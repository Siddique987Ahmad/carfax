import { ApiRequestError, type Schema } from '@carfax/api-client';
import { api } from '@/lib/api';

export type Health = Schema<'HealthDto'>;

/** GET /v1/health. A 503 still has the checks in its body: that's "degraded", not an error. */
export async function fetchHealth(): Promise<Health> {
  let result;
  try {
    result = await api.GET('/v1/health');
  } catch {
    throw new ApiRequestError(0, 'NETWORK', 'Can’t reach the server');
  }
  const { data, error, response } = result;
  if (data) return data;
  if (response.status === 503 && error && 'status' in error) return error as Health;
  throw ApiRequestError.fromBody(response.status, error);
}
