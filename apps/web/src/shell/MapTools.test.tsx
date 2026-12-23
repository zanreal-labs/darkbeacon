// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TooltipProvider } from '../ui';
import { MapToolsRail } from './MapTools';

const path = vi.hoisted(() => ({ now: '/' }));
vi.mock('next/navigation', () => ({
  usePathname: () => path.now,
  useSearchParams: () => new URLSearchParams(),
}));

const show = () =>
  render(
    <TooltipProvider>
      <MapToolsRail />
    </TooltipProvider>,
  );
const names = () => screen.queryAllByRole('button').map((b) => b.getAttribute('aria-label'));

afterEach(cleanup);

it('is in the menu on a map only', () => {
  path.now = '/jump';
  show().unmount();
  expect(names()).toEqual([]);
  path.now = '/m/home-chain';
  show();
  expect(names()).toEqual(['Intel channels', 'Evictions', 'Site alerts', 'Bookmark labels', 'History']);
});

it('opens a tool of the open map', async () => {
  path.now = '/m/home-chain';
  const opened = vi.fn();
  window.addEventListener('dbk:open-evictions', opened, { once: true });
  show();
  await userEvent.click(screen.getByRole('button', { name: 'Evictions' }));
  expect(opened).toHaveBeenCalledOnce();
});
