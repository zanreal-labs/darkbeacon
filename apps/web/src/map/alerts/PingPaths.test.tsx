// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';
import { routes, type AlertPresetDto, type UniverseSystemDto } from '@darkbeacon/shared';
import { installFlowMocks, renderWithProviders, setupMockServer } from '../../test/setup';
import { Toaster, TooltipProvider } from '../../ui';
import { AlertButton, type AlertSystem } from './AlertComposer';
import { openAlertComposer } from './api';
import { usePickSystem } from './PickSystem';

/*
 * Every way to ping, counted in clicks: the fewest the owner asked for. A "click" is one press
 * the player makes; opening the dialog is the first.
 */

installFlowMocks();
// Toasts follow a swipe with pointer capture, which jsdom lacks.
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.releasePointerCapture ??= () => {};
Element.prototype.scrollIntoView ??= () => {};

const MAP_ID = 'map-1';
const SYSTEMS: AlertSystem[] = [
  { solarSystemId: 31000399, label: 'Farm', name: 'J130256' },
  { solarSystemId: 30002537, label: 'Amamake', name: 'Amamake' },
];
const preset = (id: string, over: Partial<AlertPresetDto>): AlertPresetDto => ({
  id,
  mapId: MAP_ID,
  title: 'Hostiles in {system}',
  message: '',
  level: 'peacetime',
  requiresSystem: true,
  createdAt: 1,
  updatedAt: 1,
  ...over,
});

const JITA: UniverseSystemDto = {
  id: 30000142,
  name: 'Jita',
  regionName: 'The Forge',
  constellationName: 'Kimotoro',
  security: 0.95,
  whClass: null,
  statics: [],
  effect: null,
};

let sent: Array<{ title: string; solarSystemId?: number | null; level?: string }> = [];
setupMockServer(
  http.get(routes.notifications.presets.path, () =>
    HttpResponse.json([
      preset('p1', {}),
      preset('p2', { title: 'Rolling the static', requiresSystem: false }),
      preset('p3', { title: 'Form up in {system}', level: 'strategic' }),
    ]),
  ),
  // The top bar's system search, which the pick bar shares: a system not on the map.
  http.get(routes.universe.searchSystems.path, () => HttpResponse.json([JITA])),
  http.post(routes.notifications.send.path, async ({ request }) => {
    const body = (await request.json()) as { title: string };
    sent.push(body);
    return HttpResponse.json({ id: `n${sent.length}`, title: body.title }, { status: 201 });
  }),
);

afterEach(() => {
  sent = [];
});

/** The map: its systems as React Flow draws them, the megaphone, and picking on the map. */
function Map({ selected = null }: { selected?: number | null }) {
  const { start, picking, attach, bar } = usePickSystem(SYSTEMS);
  const pressed = vi.fn();
  return (
    <div ref={attach} data-picking={picking || undefined}>
      <AlertButton
        mapId={MAP_ID}
        mapName="Home chain"
        systems={SYSTEMS}
        selected={selected}
        pickSystem={start}
      />
      {bar}
      <div className="react-flow" onClick={pressed} onContextMenu={pressed} data-testid="canvas">
        {SYSTEMS.map((s) => (
          <div
            key={s.solarSystemId}
            className="react-flow__node"
            data-id={s.solarSystemId}
            onPointerDown={pressed}
          >
            {s.label}
          </div>
        ))}
      </div>
      <output data-testid="pressed">{pressed.mock.calls.length}</output>
    </div>
  );
}

function render(selected: number | null = null) {
  return renderWithProviders(
    <TooltipProvider>
      <Map selected={selected} />
      <Toaster />
    </TooltipProvider>,
  );
}

/** A user who counts their clicks. */
function counting() {
  const user = userEvent.setup();
  let clicks = 0;
  return {
    get clicks() {
      return clicks;
    },
    async click(el: Element) {
      clicks += 1;
      await user.click(el);
    },
  };
}

const megaphone = () => screen.getByRole('button', { name: 'Ping' });
/** A preset's row by its text, after the key chip that numbers it. */
const row = (name: RegExp) =>
  screen.findByRole('button', { name: (text) => name.test(text.replace(/^\d\s*/, '')) });

describe('pinging in the fewest clicks', () => {
  it('a preset that needs no system: megaphone, preset. 2 clicks', async () => {
    const user = counting();
    render();
    await user.click(megaphone());
    await user.click(await row(/^Rolling the static/));
    await waitFor(() => expect(sent).toMatchObject([{ title: 'Rolling the static' }]));
    expect(user.clicks).toBe(2);
    expect(await screen.findByText('Ping sent: Rolling the static')).toBeTruthy();
  });

  it('a preset that needs a system, one selected on the map: megaphone, preset. 2 clicks', async () => {
    const user = counting();
    render(30002537);
    await user.click(megaphone());
    await user.click(await row(/^Hostiles in Amamake/));
    await waitFor(() =>
      expect(sent).toMatchObject([{ title: 'Hostiles in Amamake', solarSystemId: 30002537 }]),
    );
    expect(user.clicks).toBe(2);
  });

  it('a preset that needs a system, none selected: megaphone, preset, the system on the map. 3 clicks', async () => {
    const user = counting();
    render();
    await user.click(megaphone());
    await user.click(await row(/^Hostiles in system/));
    // The dialog stepped aside: a bar says what to do, the map is free.
    expect(await screen.findByText('Click a system on the map')).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.click(screen.getByText('Farm'));
    await waitFor(() =>
      expect(sent).toMatchObject([{ title: 'Hostiles in J130256', solarSystemId: 31000399 }]),
    );
    expect(user.clicks).toBe(3);
    expect(screen.queryByText('Click a system on the map')).toBeNull();
  });

  it('a strategic preset still goes in one click from the list, its card on the map says so', async () => {
    const user = counting();
    render(31000399);
    await user.click(megaphone());
    await user.click(await row(/^Form up in J130256/));
    await waitFor(() => expect(sent).toMatchObject([{ level: 'strategic' }]));
    expect(user.clicks).toBe(2);
    // No toast of its own: the ping's card (with Undo) is what opens on the map.
    expect(screen.queryByText(/Strategic ping sent/)).toBeNull();
  });

  it('A system\'s "Ping": the system is known, the preset sends it. 2 clicks from the menu', async () => {
    const user = counting();
    render();
    // The menu's item (the first click) opens the dialog with the system asked about.
    openAlertComposer({ solarSystemId: 30002537 });
    await user.click(await row(/^Hostiles in Amamake/));
    await waitFor(() => expect(sent).toMatchObject([{ solarSystemId: 30002537 }]));
    expect(user.clicks + 1).toBe(2);
  });
});

describe('pinging from the keyboard', () => {
  it('A, 1, the system on the map: sent, with Undo', async () => {
    const user = userEvent.setup();
    render();
    await user.keyboard('a');
    await screen.findByRole('list', { name: 'Presets' });
    await user.keyboard('1');
    await screen.findByText('Click a system on the map');
    await user.click(screen.getByText('Farm'));
    await waitFor(() =>
      expect(sent).toMatchObject([{ title: 'Hostiles in J130256', solarSystemId: 31000399 }]),
    );
    expect(await screen.findByRole('button', { name: 'Undo' })).toBeTruthy();
  });

  it('A, 1, Escape: nothing sent, back to the presets', async () => {
    const user = userEvent.setup();
    render();
    await user.keyboard('a');
    await screen.findByRole('list', { name: 'Presets' });
    await user.keyboard('1');
    await screen.findByText('Click a system on the map');
    await user.keyboard('{Escape}');
    expect(screen.queryByText('Click a system on the map')).toBeNull();
    expect(await screen.findByRole('dialog', { name: 'Ping' })).toBeTruthy();
    expect(sent).toEqual([]);
  });
});

describe('pinging about a signature', () => {
  it('opens "Custom message" written and about its system: the menu item, then Enter. 2 clicks', async () => {
    const user = userEvent.setup();
    render();
    // The signature menu's "Ping".
    openAlertComposer({ solarSystemId: 31000399, message: { title: 'Gas site in Farm', body: 'GHZ-417' } });
    const title = await screen.findByRole('textbox', { name: 'What' });
    expect((title as HTMLInputElement).value).toBe('Gas site in Farm');
    expect(screen.getByRole('heading', { name: 'Custom message' })).toBeTruthy();
    await user.type(title, '{Enter}');
    await waitFor(() =>
      expect(sent).toMatchObject([{ title: 'Gas site in Farm', body: 'GHZ-417', solarSystemId: 31000399 }]),
    );
  });
});

describe('picking a system on the map', () => {
  it('enters on a preset that needs one, and leaves the map alone but for the pick', async () => {
    const user = userEvent.setup();
    render();
    await user.click(megaphone());
    await user.click(await row(/^Hostiles in system/));
    await screen.findByText('Click a system on the map');
    // A press on a system starts nothing (no drag, no selection); a right click opens no menu.
    fireEvent.pointerDown(screen.getByText('Amamake'));
    fireEvent.contextMenu(screen.getByTestId('canvas'));
    fireEvent.click(screen.getByTestId('canvas'));
    expect(screen.getByTestId('pressed').textContent).toBe('0');
    expect(screen.getByText('Click a system on the map')).toBeTruthy();
    expect(sent).toEqual([]);
  });

  it('gives up on Escape and on Cancel, back to the presets', async () => {
    const user = userEvent.setup();
    render();
    await user.click(megaphone());
    await user.click(await row(/^Hostiles in system/));
    await screen.findByText('Click a system on the map');
    await user.keyboard('{Escape}');
    expect(screen.queryByText('Click a system on the map')).toBeNull();
    expect(await screen.findByRole('dialog', { name: 'Ping' })).toBeTruthy();
    await user.click(await row(/^Hostiles in system/));
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('Click a system on the map')).toBeNull();
    expect(await screen.findByRole('dialog', { name: 'Ping' })).toBeTruthy();
    expect(sent).toEqual([]);
  });

  it('from a review, puts the picked system into it', async () => {
    const user = userEvent.setup();
    render();
    await user.click(megaphone());
    await screen.findByRole('list', { name: 'Presets' });
    await user.click(screen.getAllByRole('button', { name: 'Customize' })[0]!);
    await user.click(screen.getByRole('button', { name: 'Pick on map' }));
    await user.click(await screen.findByText('Amamake'));
    const dialog = await screen.findByRole('dialog', { name: 'Ping' });
    expect(dialog.textContent).toContain('Hostiles in Amamake');
    expect(sent).toEqual([]);
  });

  it('picks by searching, a system not on the map too, and never adds it', async () => {
    const user = userEvent.setup();
    render();
    await user.click(megaphone());
    await user.click(await row(/^Hostiles in system/));
    const search = await screen.findByRole('combobox', { name: 'Search for a system to ping' });
    expect((search as HTMLInputElement).placeholder).toBe('or search');
    await user.type(search, 'Jit');
    await user.click(await screen.findByRole('option', { name: /Jita/ }));
    await waitFor(() => expect(sent).toMatchObject([{ title: 'Hostiles in Jita', solarSystemId: 30000142 }]));
    expect(screen.queryByText('Click a system on the map')).toBeNull();
  });

  it('puts a searched system into a review', async () => {
    const user = userEvent.setup();
    render();
    await user.click(megaphone());
    await screen.findByRole('list', { name: 'Presets' });
    await user.click(screen.getAllByRole('button', { name: 'Customize' })[0]!);
    await user.click(screen.getByRole('button', { name: 'Pick on map' }));
    await user.type(await screen.findByRole('combobox', { name: 'Search for a system to ping' }), 'Jita');
    await screen.findByRole('option', { name: /Jita/ });
    await user.keyboard('{Enter}');
    const dialog = await screen.findByRole('dialog', { name: 'Ping' });
    expect(dialog.textContent).toContain('Hostiles in Jita');
    expect(sent).toEqual([]);
  });

  it('gives up on Escape while the search has the keyboard', async () => {
    const user = userEvent.setup();
    render();
    await user.click(megaphone());
    await user.click(await row(/^Hostiles in system/));
    await user.type(await screen.findByRole('combobox', { name: 'Search for a system to ping' }), 'Am');
    await user.keyboard('{Escape}');
    expect(screen.queryByText('Click a system on the map')).toBeNull();
    expect(await screen.findByRole('dialog', { name: 'Ping' })).toBeTruthy();
    expect(sent).toEqual([]);
  });
});
