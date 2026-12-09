// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { dehydrate, HydrationBoundary, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useCachedData } from './maps';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const KEY = ['cached-data-test'];

/** The shell's way of reading what a page put in the cache (the bell, the rail's settings button). */
function Reader() {
  const value = useCachedData<string>(KEY);
  return <p>{value ?? 'empty'}</p>;
}

describe('useCachedData', () => {
  it('takes what a page hydrates later, without updating the shell while the page renders', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const server = new QueryClient();
    server.setQueryData(KEY, 'filled');
    const state = dehydrate(server);
    const client = new QueryClient();
    const app = (page: boolean) => (
      <QueryClientProvider client={client}>
        <Reader />
        {page && (
          <HydrationBoundary state={state}>
            <span />
          </HydrationBoundary>
        )}
      </QueryClientProvider>
    );
    const view = render(app(false));
    expect(screen.getByText('empty')).toBeTruthy();
    // The page arrives and hydrates the cache as it renders.
    view.rerender(app(true));
    await waitFor(() => expect(screen.getByText('filled')).toBeTruthy());
    const inRender = error.mock.calls.filter((call) =>
      String(call[0]).includes('while rendering a different component'),
    );
    expect(inRender).toEqual([]);
  });
});
