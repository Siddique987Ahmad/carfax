/**
 * The admin app's settings (admin/01), read once. Vite puts VITE_* variables into the bundle at
 * build time, so a missing one fails `vite build` (vite.config.ts) and, in dev, the first page load.
 */
export interface AdminConfig {
  /** The API's base URL, without a trailing slash, e.g. http://localhost:3000. */
  apiUrl: string;
}

export function readConfig(env: Record<string, unknown>): AdminConfig {
  const raw = env.VITE_API_URL;
  if (typeof raw !== 'string' || !raw)
    throw new Error('VITE_API_URL is not set (see .env.example)');
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`VITE_API_URL is not a URL: ${raw}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    throw new Error('VITE_API_URL must be an http(s) URL');
  return { apiUrl: url.toString().replace(/\/+$/, '') };
}

export const config = readConfig(import.meta.env);
