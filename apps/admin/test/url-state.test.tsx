import { act, cleanup, render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { useUrlState } from '@/hooks/useUrlState';

afterEach(cleanup);

function setup(url: string) {
  const api: {
    current?: ReturnType<typeof useUrlState<{ page: number; q: string; status: string }>>;
  } = {};
  function Probe() {
    api.current = useUrlState({ page: 1, q: '', status: '' });
    return null;
  }
  const router = createMemoryRouter([{ path: '/', element: <Probe /> }], { initialEntries: [url] });
  render(<RouterProvider router={router} />);
  return { router, api };
}

describe('useUrlState', () => {
  it('reads values from the URL, with types from the defaults; bad numbers fall back', () => {
    expect(setup('/?page=3&q=ali').api.current![0]).toEqual({ page: 3, q: 'ali', status: '' });
    cleanup();
    expect(setup('/?page=abc').api.current![0].page).toBe(1);
  });

  it('leaves defaults out of the URL, and a filter change goes back to page 1', () => {
    const { router, api } = setup('/?page=4');
    act(() => api.current![1]({ status: 'pending' }));
    expect(router.state.location.search).toBe('?status=pending');
    act(() => api.current![1]({ page: 2 }));
    expect(router.state.location.search).toBe('?status=pending&page=2');
    act(() => api.current![1]({ status: '' }));
    expect(router.state.location.search).toBe('');
  });
});
