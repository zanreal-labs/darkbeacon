// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';
import {
  DEFAULT_ALERT_PRESETS,
  routes,
  type AlertPresetDto,
  type SaveAlertPresetInput,
} from '@darkbeacon/shared';
import { installFlowMocks, renderWithProviders, setupMockServer } from '../../test/setup';
import { Dialog, DialogPanel, ToastProvider, TooltipProvider } from '../../ui';
import { AlertComposer, type AlertSystem } from './AlertComposer';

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
let refusal: { status: number; code: string; message: string } | null = null;
let presetsFail = false;

setupMockServer(
  http.get(routes.notifications.presets.path, () =>
    presetsFail
      ? HttpResponse.json({ error: { code: 'internal', message: 'down' } }, { status: 500 })
      : HttpResponse.json(presets),
  ),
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
    if (refusal)
      return HttpResponse.json(
        { error: { code: refusal.code, message: refusal.message } },
        { status: refusal.status },
      );
    sent.push(await request.json());
    return HttpResponse.json({}, { status: 201 });
  }),
);

afterEach(() => {
  presets = [];
  sent = [];
  created = [];
  refusal = null;
  presetsFail = false;
});

function compose(initialSystem: number | null = null, canStrategic = true) {
  const onDone = vi.fn();
  renderWithProviders(
    <TooltipProvider>
      <ToastProvider>
        {/* As the megaphone shows it: in its dialog. */}
        <Dialog open>
          <DialogPanel aria-describedby={undefined}>
            <AlertComposer
              mapId={MAP_ID}
              mapName="Home chain"
              systems={SYSTEMS}
              initialSystem={initialSystem}
              canStrategic={canStrategic}
              onDone={onDone}
            />
          </DialogPanel>
        </Dialog>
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
    await user.click(await screen.findByRole('button', { name: /^Custom message/ }));
    await user.type(screen.getByPlaceholderText('Hostiles in home, Loki fleet'), 'Lokis in home');
    await user.click(screen.getByRole('button', { name: 'Send alert' }));
    await waitFor(() =>
      expect(sent).toEqual([{ title: 'Lokis in home', body: '', severity: 'info', level: 'peacetime' }]),
    );
  });

  it('lists the presets, then Custom message as the last row of the same list', async () => {
    presets = [preset('p1'), preset('p2', { title: 'Rolling the static', requiresSystem: false })];
    compose();
    expect(await screen.findByRole('heading', { name: 'Ping Home chain' })).toBeTruthy();
    const list = await screen.findByRole('list', { name: 'Presets' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(rows[2]!.textContent).toBe('Custom messageWrite your own');
    // One kind of row: the custom one is a preset row like the others.
    expect(rows.map((r) => r.className)).toEqual([
      rows[0]!.className,
      rows[0]!.className,
      rows[0]!.className,
    ]);
    expect(screen.getByRole('button', { name: 'Edit presets' })).toBeTruthy();
  });

  it('offers the defaults as examples once every preset was removed, sendable and addable', async () => {
    const user = userEvent.setup();
    compose(31000399);
    const examples = await screen.findByRole('list', { name: 'Examples' });
    // The three defaults and Custom message.
    expect(within(examples).getAllByRole('listitem')).toHaveLength(DEFAULT_ALERT_PRESETS.length + 1);
    expect(screen.queryByText(/No presets on this map yet/)).toBeNull();
    await user.click(within(examples).getAllByRole('button', { name: 'Add to presets' })[0]!);
    await waitFor(() => expect(created).toEqual([DEFAULT_ALERT_PRESETS[0]]));
    // Now the map has a preset: the list replaces the examples.
    expect(await screen.findByRole('list', { name: 'Presets' })).toBeTruthy();
  });

  it('says so when the presets do not load, never offering examples then', async () => {
    presetsFail = true;
    compose();
    expect((await screen.findByRole('alert')).textContent).toBe('The presets did not load');
    expect(screen.queryByRole('list', { name: 'Examples' })).toBeNull();
    expect(screen.getByRole('button', { name: /^Custom message/ })).toBeTruthy();
  });

  it("fills in a preset's details, editable before it goes, and sends only those set", async () => {
    const user = userEvent.setup();
    presets = [
      preset('p1', {
        title: 'Form up',
        message: 'Bring logi',
        level: 'strategic',
        requiresSystem: false,
        fields: { formup: 31000399, comms: 'Op 1', doctrine: 'Harpy fleet' },
      }),
    ];
    compose();
    await user.click(await screen.findByRole('button', { name: /Form up/ }));
    const doctrine = screen.getByRole('textbox', { name: /Doctrine/ });
    expect((doctrine as HTMLInputElement).value).toBe('Harpy fleet');
    await user.clear(doctrine);
    await user.type(screen.getByRole('textbox', { name: /^FC/ }), 'Sonreir');
    await user.click(screen.getByRole('button', { name: 'Send strategic ping' }));
    await waitFor(() =>
      expect(sent).toEqual([
        {
          title: 'Form up',
          body: 'Bring logi',
          severity: 'danger',
          level: 'strategic',
          solarSystemId: null,
          fields: { fc: 'Sonreir', formup: 31000399, comms: 'Op 1' },
        },
      ]),
    );
  });

  it('takes Comms links over https only', async () => {
    const user = userEvent.setup();
    presets = [preset('p1', { requiresSystem: false })];
    compose();
    await user.click(await screen.findByRole('button', { name: /Hostiles in/ }));
    await user.type(screen.getByRole('textbox', { name: /Comms/ }), 'Op 1 http://gnf.lt/x');
    expect(screen.getByText('Links must start with https://')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Send alert' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('says in the composer why a ping was refused, too many at once', async () => {
    const user = userEvent.setup();
    presets = [preset('p1', { requiresSystem: false })];
    refusal = { status: 429, code: 'rate_limited', message: 'Too many pings: wait 40 s before the next one' };
    const { onDone } = compose();
    await user.click(await screen.findByRole('button', { name: /Hostiles in/ }));
    await user.click(screen.getByRole('button', { name: 'Send alert' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Too many pings: wait 40 s before the next one',
    );
    expect(onDone).not.toHaveBeenCalled();
  });

  it('sends peacetime only, with no level to pick, for someone the map keeps strategic pings from', async () => {
    const user = userEvent.setup();
    presets = [preset('p1', { level: 'strategic', requiresSystem: false })];
    compose(null, false);
    await user.click(await screen.findByRole('button', { name: /Hostiles in/ }));
    expect(screen.queryByRole('radio', { name: 'Strategic' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Send alert' }));
    await waitFor(() => expect(sent).toMatchObject([{ level: 'peacetime', severity: 'info' }]));
  });

  it('writes a new preset', async () => {
    const user = userEvent.setup();
    presets = [preset('p1')];
    compose();
    await user.click(await screen.findByRole('button', { name: 'Edit presets' }));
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
