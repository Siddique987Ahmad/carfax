import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { BOTTOM_BAR_ITEMS, NAV_ITEMS } from '@/layout/nav';
import { renderApp } from './render';

afterEach(cleanup);
const at = (path: string) => renderApp(path).router;

describe('the shell', () => {
  it('the sidebar lists every section; the phone bar the first four and "More"', () => {
    at('/');
    const sidebar = screen.getByRole('navigation', { name: 'Main' });
    expect(within(sidebar).getAllByRole('link')).toHaveLength(NAV_ITEMS.length);
    const phone = screen.getByRole('navigation', { name: 'Main (phone)' });
    expect(within(phone).getAllByRole('link')).toHaveLength(BOTTOM_BAR_ITEMS);
    expect(within(phone).getByRole('button', { name: 'More' })).toBeTruthy();
    // The breakpoint: the sidebar shows from md up, the bottom bar below it.
    expect(sidebar.closest('aside')!.className).toMatch(/\bhidden\b.*\bmd:flex\b/);
    expect(phone.className).toMatch(/\bmd:hidden\b/);
  });

  it('a section not built yet says which plan builds it', () => {
    at('/garages');
    expect(screen.getByRole('heading', { name: 'Garages' })).toBeTruthy();
    expect(screen.getByText('This screen comes with admin/07.')).toBeTruthy();
  });
});

describe('the demo list', () => {
  it('shows a table from md up and cards below, with the same rows', () => {
    at('/demo');
    const table = screen.getByTestId('datalist-table');
    const cards = screen.getByTestId('datalist-cards');
    expect(table.className).toMatch(/\bhidden\b.*\bmd:block\b/);
    expect(cards.className).toMatch(/\bmd:hidden\b/);
    expect(within(table).getAllByRole('row')).toHaveLength(11); // header + 10
    expect(within(cards).getAllByRole('listitem')).toHaveLength(10);
    expect(screen.getByText(/Page 1 of 3 · 25 in all/)).toBeTruthy();
  });

  it('filters and the page come from the URL, so a reload or a shared link keeps them', () => {
    at('/demo?status=active&city=Lahore');
    const cards = screen.getByTestId('datalist-cards');
    const rows = within(cards).getAllByRole('listitem');
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.textContent).toMatch(/Lahore/);
      expect(row.textContent).toMatch(/Active/);
    }
    cleanup();
    at('/demo?page=3');
    expect(screen.getByText(/Page 3 of 3/)).toBeTruthy();
    expect(within(screen.getByTestId('datalist-cards')).getAllByRole('listitem')).toHaveLength(5);
  });

  it('paging and sorting write the URL; a new sort goes back to page 1', () => {
    const router = at('/demo?page=2');
    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    expect(router.state.location.search).toBe('?page=3');
    fireEvent.click(
      within(screen.getByTestId('datalist-table')).getByRole('button', { name: /Jobs/ }),
    );
    expect(router.state.location.search).toBe('?sort=jobs');
    fireEvent.click(
      within(screen.getByTestId('datalist-table')).getByRole('button', { name: /Jobs/ }),
    );
    expect(router.state.location.search).toBe('?sort=jobs&dir=desc');
    const jobs = within(screen.getByTestId('datalist-table'))
      .getAllByRole('row')
      .slice(1)
      .map((r) => Number(r.querySelectorAll('td')[3]!.textContent));
    expect(jobs).toEqual([...jobs].sort((a, b) => b - a));
  });

  it('a filter with no matches shows the empty state', () => {
    at('/demo?search=zzz');
    expect(screen.getByText('No garages match')).toBeTruthy();
  });
});
