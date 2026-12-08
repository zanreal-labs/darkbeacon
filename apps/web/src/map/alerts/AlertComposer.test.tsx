// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';
import { routes, type AlertPresetDto, type SaveAlertPresetInput } from '@darkbeacon/shared';
import { installFlowMocks, renderWithProviders, setupMockServer } from '../../test/setup';
import { ToastProvider, TooltipProvider } from '../../ui';
import { AlertComposer, EXAMPLE_PRESETS, type AlertSystem } from './AlertComposer';

const MAP_ID = 'map-1';
const SYSTEMS: AlertSystem[] = [
  { solarSystemId: 31000399, label: 'Farm', name: 'J130256' },
  { solarSystemId: 30002537, label: 'Amamake', name: 'Amamake' },
];

const preset = (id: string, over: Partial<AlertPresetDto> = {}): AlertPresetDto => ({
  id,
  mapId: MAP_ID,
  title: 'Hostiles in {system}',
  message: 'Dock up',
  level: 'peacetime',
  requiresSystem: true,
  createdAt: 1,
  updatedAt: 1,
  ...over,
});

// Radix measures controls with ResizeObserver, which jsdom lacks.
installFlowMocks();

let presets: AlertPresetDto[] = [];
let sent: unknown[] = [];
let created: SaveAlertPresetInput[] = [];

setupMockServer(
  http.get(routes.notifications.presets.path, () => HttpResponse.json(presets)),
  http.post(routes.notifications.createPreset.path, async ({ request }) => {
    const body = (await request.json()) as SaveAlertPresetInput;
    created.push(body);
    const made = preset(`p${created.length}`, {
      message: '',
      level: 'peacetime',
      requiresSystem: false,
      ...body,
    });
    return HttpResponse.json(made, { status: 201 });
  }),
  http.post(routes.notifications.send.path, async ({ request }) => {
    sent.push(await request.json());
    return HttpResponse.json({}, { status: 201 });
  }),
);

afterEach(() => {
  presets = [];
  sent = [];
  created = [];
});

function compose(initialSystem: number | null = null) {
  const onDone = vi.fn();
  renderWithProviders(
    <TooltipProvider>
      <ToastProvider>
        <AlertComposer
          mapId={MAP_ID}
          mapName="Home chain"
          systems={SYSTEMS}
          initialSystem={initialSystem}
          onDone={onDone}
        />
      </ToastProvider>
    </TooltipProvider>,
  );
  return { onDone };
}

describe('alerting the map', () => {
  it('sends a preset in two taps, the selected system named by its real name, and says who gets it', async () => {
    const user = userEvent.setup();
    presets = [preset('p1')];
    const { onDone } = compose(31000399);
    // The list already shows the system it will name.
    await user.click(await screen.findByRole('button', { name: /Hostiles in J130256/ }));
    expect(screen.getByText(/Everyone who can open Home chain gets it/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Send alert' }));
    await waitFor(() =>
      expect(sent).toEqual([
        {
          title: 'Hostiles in J130256',
          body: 'Dock up',
          severity: 'info',
          level: 'peacetime',
          solarSystemId: 31000399,
        },
      ]),
    );
    expect(onDone).toHaveBeenCalled();
  });

  it("sends at the preset's own level, strategic said to open on every viewer's map", async () => {
    const user = userEvent.setup();
    presets = [preset('p1', { level: 'strategic' })];
    compose(31000399);
    await user.click(await screen.findByRole('button', { name: /Hostiles in J130256/ }));
    expect(screen.getByText(/appears on every viewer's map/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Send strategic ping' }));
    await waitFor(() => expect(sent).toMatchObject([{ level: 'strategic', severity: 'danger' }]));
  });

  it('lets the sender turn a preset down to peacetime', async () => {
    const user = userEvent.setup();
    presets = [preset('p1', { level: 'strategic' })];
    compose(31000399);
    await user.click(await screen.findByRole('button', { name: /Hostiles in J130256/ }));
    await user.click(screen.getByRole('radio', { name: 'Peacetime' }));
    await user.click(screen.getByRole('button', { name: 'Send alert' }));
    await waitFor(() => expect(sent).toMatchObject([{ level: 'peacetime', severity: 'info' }]));
  });

  it('asks for a system when the preset needs one and none is selected', async () => {
    const user = userEvent.setup();
    presets = [preset('p1', { title: 'Form up', message: '' })];
    compose(null);
    await user.click(await screen.findByRole('button', { name: /Form up/ }));
    expect((screen.getByRole('button', { name: 'Send alert' }) as HTMLButtonElement).disabled).toBe(true);
    expect(sent).toEqual([]);
  });

  it('keeps a custom message one tap away', async () => {
    const user = userEvent.setup();
    presets = [preset('p1')];
    compose();
    await user.click(await screen.findByRole('button', { name: 'Custom message' }));
    await user.type(screen.getByPlaceholderText('Hostiles in home, Loki fleet'), 'Lokis in home');
    await user.click(screen.getByRole('button', { name: 'Send alert' }));
    await waitFor(() =>
      expect(sent).toEqual([{ title: 'Lokis in home', body: '', severity: 'info', level: 'peacetime' }]),
    );
  });

  it('shows examples on a map without presets and saves one only when it is added', async () => {
    const user = userEvent.setup();
    compose();
    const examples = await screen.findByRole('list', { name: 'Examples' });
    expect(within(examples).getAllByRole('listitem')).toHaveLength(EXAMPLE_PRESETS.length);
    expect(created).toEqual([]);
    await user.click(within(examples).getAllByRole('button', { name: 'Add' })[0]!);
    await waitFor(() => expect(created).toEqual([EXAMPLE_PRESETS[0]]));
    // Now the map has a preset: the list replaces the examples.
    expect(await screen.findByRole('list', { name: 'Presets' })).toBeTruthy();
  });

  it('writes a new preset', async () => {
    const user = userEvent.setup();
    compose();
    await user.click(await screen.findByRole('button', { name: 'New preset' }));
    await user.type(screen.getByRole('textbox', { name: 'Title' }), 'Bubbles on {{system}');
    await user.click(screen.getByRole('checkbox', { name: 'Needs a system' }));
    await user.click(screen.getByRole('button', { name: 'Save preset' }));
    await waitFor(() =>
      expect(created).toEqual([
        { title: 'Bubbles on {system}', message: '', level: 'peacetime', requiresSystem: true },
      ]),
    );
  });
});
