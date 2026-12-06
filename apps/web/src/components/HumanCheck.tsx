'use client';

import { useEffect, useRef } from 'react';
import { publicConfig } from '@/lib/config';

/** A placeholder token: accepted only by an API without a Turnstile secret (api/14). */
export const DEV_TURNSTILE_TOKEN = 'local-development';

declare global {
  interface Window {
    turnstile?: {
      render: (
        el: HTMLElement,
        options: {
          sitekey: string;
          callback: (t: string) => void;
          'expired-callback'?: () => void;
        },
      ) => string;
      remove: (id: string) => void;
    };
  }
}

const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

/**
 * Cloudflare Turnstile, the "not a robot" check (web/05, web/07). Calls `onToken` with a fresh
 * token; mount a new one (change its `key`) after each use, since a token works once. Without a
 * site key (local, CI) it hands over the placeholder token at once and shows nothing.
 */
export function HumanCheck({ onToken }: { onToken: (token: string | null) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const sitekey = publicConfig().NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  const callback = useRef(onToken);
  useEffect(() => {
    callback.current = onToken;
  }, [onToken]);

  useEffect(() => {
    if (!sitekey) {
      callback.current(DEV_TURNSTILE_TOKEN);
      return;
    }
    let id: string | undefined;
    const render = () => {
      if (window.turnstile && box.current && !id)
        id = window.turnstile.render(box.current, {
          sitekey,
          callback: (t) => callback.current(t),
          'expired-callback': () => callback.current(null),
        });
    };
    if (window.turnstile) render();
    else {
      let script = document.querySelector<HTMLScriptElement>(`script[src="${SCRIPT}"]`);
      if (!script) {
        script = document.createElement('script');
        script.src = SCRIPT;
        script.async = true;
        document.head.appendChild(script);
      }
      script.addEventListener('load', render);
    }
    return () => {
      if (id) window.turnstile?.remove(id);
    };
  }, [sitekey]);

  return sitekey ? <div ref={box} className="min-h-16" /> : null;
}
