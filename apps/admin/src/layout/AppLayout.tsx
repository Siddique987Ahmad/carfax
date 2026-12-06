import { LogOut, Menu, UserRound } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { NavLink, Outlet } from 'react-router';
import { signOut, useCan, useSession } from '@/auth/session';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { roleLabel } from '@/lib/format';
import { CORRECTIONS_BADGE_QUERY } from '@/lib/corrections';
import { DISPUTES_BADGE_QUERY } from '@/lib/disputes';
import { FLAGGED_BADGE_QUERY } from '@/lib/jobs';
import { cn } from '@/lib/utils';
import { BOTTOM_BAR_ITEMS, NAV_ITEMS, type NavItem } from './nav';

const linkClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    'flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors',
    isActive
      ? 'bg-accent text-accent-foreground'
      : 'text-muted-foreground hover:bg-muted hover:text-foreground',
  );

function UserMenu() {
  const session = useSession();
  const user = session.status === 'signedIn' ? session.user : null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Account">
          <UserRound />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        {user && (
          <DropdownMenuLabel className="grid font-normal">
            <span className="font-medium">{user.name ?? user.phone}</span>
            <span className="text-xs text-muted-foreground">
              {user.roles
                .filter((r) => r === 'admin' || r === 'ops' || r === 'support')
                .map(roleLabel)
                .join(', ')}
            </span>
          </DropdownMenuLabel>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void signOut()}>
          <LogOut /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The frame around every signed-in screen (admin/02): a sidebar from the `md` breakpoint up; on
 * phones a header and a bottom bar with the first sections and "More" for the rest.
 */
export function AppLayout() {
  const [moreOpen, setMoreOpen] = useState(false);
  const can = useCan();
  const items = NAV_ITEMS.filter((item) => !item.permission || can(item.permission));
  const bottom = items.slice(0, BOTTOM_BAR_ITEMS);
  const more = items.slice(BOTTOM_BAR_ITEMS);
  // The flagged-jobs count, refreshed every minute, so the queue is hard to ignore (admin/09).
  const flagged = useQuery({ ...FLAGGED_BADGE_QUERY, enabled: can('jobs.view') });
  // Open garage correction requests (admin/12).
  const corrections = useQuery({ ...CORRECTIONS_BADGE_QUERY, enabled: can('jobs.view') });
  // Open owner disputes (admin/19).
  const disputes = useQuery({ ...DISPUTES_BADGE_QUERY, enabled: can('disputes.manage') });
  const badgeFor = (item: NavItem) =>
    (item.badge === 'flagged'
      ? flagged.data?.total
      : item.badge === 'corrections'
        ? corrections.data?.total
        : item.badge === 'disputes'
          ? disputes.data?.total
          : 0) ?? 0;
  const navLink = (item: NavItem, onClick?: () => void) => (
    <NavLink
      key={item.to}
      to={item.to}
      end={item.to === '/'}
      className={linkClass}
      onClick={onClick}
    >
      <item.icon className="size-4" aria-hidden />
      {item.label}
      {badgeFor(item) > 0 && (
        <span
          className="ms-auto rounded-full bg-danger-600 px-1.5 text-xs text-white tabular-nums"
          aria-label={`${badgeFor(item)} waiting`}
        >
          {badgeFor(item)}
        </span>
      )}
    </NavLink>
  );

  return (
    <div className="min-h-dvh bg-muted/40 md:flex">
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col gap-1 border-r bg-background p-3 md:flex">
        <p className="px-3 py-2 text-lg font-bold">Carfax admin</p>
        <nav aria-label="Main" className="flex flex-col gap-1">
          {items.map((item) => navLink(item))}
        </nav>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-10 flex h-14 items-center justify-between gap-2 border-b bg-background px-4">
          <p className="font-bold md:hidden">Carfax admin</p>
          <div className="hidden md:block" />
          <UserMenu />
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 p-4 pb-24 sm:p-6 md:pb-6">
          <Outlet />
        </main>
      </div>

      <nav
        aria-label="Main (phone)"
        className="fixed inset-x-0 bottom-0 z-10 grid grid-cols-5 border-t bg-background pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        {bottom.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.to === '/'}
            className={({ isActive }) =>
              cn(
                'flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium',
                isActive ? 'text-primary' : 'text-muted-foreground',
              )
            }
          >
            <span className="relative">
              <item.icon className="size-5" aria-hidden />
              {badgeFor(item) > 0 && (
                <span
                  className="absolute -end-2.5 -top-1.5 rounded-full bg-danger-600 px-1 text-[10px] leading-4 text-white tabular-nums"
                  aria-label={`${badgeFor(item)} waiting`}
                >
                  {badgeFor(item) > 99 ? '99+' : badgeFor(item)}
                </span>
              )}
            </span>
            <span className="max-w-full truncate px-1">{item.shortLabel ?? item.label}</span>
          </NavLink>
        ))}
        <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
          <SheetTrigger asChild>
            <button
              type="button"
              className="flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium text-muted-foreground"
            >
              <Menu className="size-5" aria-hidden />
              More
            </button>
          </SheetTrigger>
          <SheetContent side="bottom" className="pb-[max(1rem,env(safe-area-inset-bottom))]">
            <SheetHeader>
              <SheetTitle>More</SheetTitle>
            </SheetHeader>
            <nav aria-label="More" className="flex flex-col gap-1 px-4">
              {more.map((item) => navLink(item, () => setMoreOpen(false)))}
            </nav>
          </SheetContent>
        </Sheet>
      </nav>
    </div>
  );
}
