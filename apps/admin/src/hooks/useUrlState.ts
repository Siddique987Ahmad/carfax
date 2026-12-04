import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';

export type UrlValue = string | number;

/**
 * Filters, sorting and the page number kept in the URL (admin/02), so a filtered list survives a
 * reload and can be sent to a teammate as a link. Values at their default are left out of the URL.
 * A default's type sets how a value is read: numbers stay numbers (a bad one falls back).
 *
 *   const [q, setQ] = useUrlState({ page: 1, search: '', status: '' });
 *   setQ({ status: 'pending' });  // also goes back to page 1
 */
export function useUrlState<T extends Record<string, UrlValue>>(
  defaults: T,
): [T, (patch: Partial<T>, opts?: { replace?: boolean }) => void] {
  const [params, setParams] = useSearchParams();
  // Callers pass a fresh literal each render; key on its contents.
  const defaultsKey = JSON.stringify(defaults);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const base = useMemo(() => defaults, [defaultsKey]);

  const state = useMemo(() => {
    const out = { ...base } as Record<string, UrlValue>;
    for (const [key, fallback] of Object.entries(base)) {
      const raw = params.get(key);
      if (raw === null) continue;
      if (typeof fallback === 'number') {
        const n = Number(raw);
        if (Number.isFinite(n)) out[key] = n;
      } else out[key] = raw;
    }
    return out as T;
  }, [params, base]);

  const set = useCallback(
    (patch: Partial<T>, opts: { replace?: boolean } = {}) => {
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          const changed = { ...patch } as Record<string, UrlValue | undefined>;
          // A new filter or sort starts again from the first page.
          if ('page' in base && !('page' in patch) && Object.keys(patch).length)
            changed.page = base.page;
          for (const [key, value] of Object.entries(changed)) {
            if (value === undefined || value === '' || value === base[key]) next.delete(key);
            else next.set(key, String(value));
          }
          return next;
        },
        { replace: opts.replace },
      );
    },
    [setParams, base],
  );

  return [state, set];
}
