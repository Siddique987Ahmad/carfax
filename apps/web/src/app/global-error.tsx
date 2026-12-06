'use client';

import * as Sentry from '@sentry/nextjs';
import { useEffect } from 'react';

/**
 * The last resort when a page crashes (web/11): reports the error to Sentry and offers a reload.
 * It replaces the whole layout, so it has its own <html>, and both languages, since the locale
 * may be what failed.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);
  return (
    <html lang="en">
      <body style={{ fontFamily: 'sans-serif', padding: 24 }}>
        <h1>Something went wrong</h1>
        <p dir="rtl" lang="ur">
          کچھ غلط ہو گیا۔
        </p>
        <button type="button" onClick={reset} style={{ marginTop: 16, padding: '8px 16px' }}>
          Try again · دوبارہ کوشش کریں
        </button>
      </body>
    </html>
  );
}
