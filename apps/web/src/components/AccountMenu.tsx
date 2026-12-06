'use client';

import Link from 'next/link';
import { useSession } from '@/auth/session';

export interface AccountTexts {
  /** Has {phone}. */
  signedInAs: string;
  myReports: string;
  logout: string;
  menu: string;
}

/** Shows a local-looking number: +923001234567 → 0300 1234567. */
export const displayPhone = (phone: string) =>
  phone.startsWith('+92') ? `0${phone.slice(3, 6)} ${phone.slice(6)}` : phone;

/**
 * The header's account menu (web/08): only when signed in, since sign-in is asked for only when
 * opening a report. A native <details>, so it works on any phone without extra code.
 */
export function AccountMenu({ texts, reportsHref }: { texts: AccountTexts; reportsHref: string }) {
  const { session, logout } = useSession();
  if (session.status !== 'signed-in') return null;
  const [before, after] = texts.signedInAs.split('{phone}');
  return (
    <details className="relative">
      <summary className="cursor-pointer list-none rounded-md border border-slate-300 px-2 py-1 text-sm">
        {texts.menu}
      </summary>
      <div className="absolute end-0 z-10 mt-2 w-56 space-y-2 rounded-lg border border-slate-200 bg-white p-3 shadow">
        <p className="text-sm text-slate-600">
          {before}
          <span dir="ltr">{displayPhone(session.user.phone)}</span>
          {after}
        </p>
        <Link href={reportsHref} className="block text-brand-700 underline">
          {texts.myReports}
        </Link>
        <button type="button" onClick={() => void logout()} className="text-brand-700 underline">
          {texts.logout}
        </button>
      </div>
    </details>
  );
}
