// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { act, screen } from '@testing-library/react';
import { announceUpdate } from '../pwa/update';
import { renderWithProviders } from '../test/setup';
import { TooltipProvider } from '../ui';
import { NewVersion } from './NewVersion';

describe('the new version notice', () => {
  it('is the one notice when a new service worker waits, and shows once however often it is told', () => {
    renderWithProviders(
      <TooltipProvider>
        <NewVersion />
      </TooltipProvider>,
    );
    expect(screen.queryByText('Darkbeacon was updated')).toBeNull();
    act(() => {
      announceUpdate();
      announceUpdate();
    });
    expect(screen.getAllByText('Darkbeacon was updated')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
  });
});
