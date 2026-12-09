// @vitest-environment jsdom
import { useState } from 'react';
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
import { meKey } from '../../lib/session-keys';
import { installFlowMocks, renderWithProviders, setupMockServer } from '../../test/setup';
import { Dialog, DialogPanel, Toaster, TooltipProvider } from '../../ui';
import { AlertComposer, type AlertSystem, type PickRequest } from './AlertComposer';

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
// Toasts follow a swipe with pointer capture, which jsdom lacks.
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.releasePointerCapture ??= () => {};
Element.prototype.scrollIntoView ??= () => {};

let presets: AlertPresetDto[] = [];
let sent: unknown[] = [];
let created: SaveAlertPresetInput[] = [];
let refusal: { status: number; code: string; message: string } | null = null;
let presetsFail = false;
let retracted: string[] = [];
let retractRefusal: { status: number; code: string; message: string } | null = null;

const server = setupMockServer(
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
    const body = (await request.json()) as { title: string };
    sent.push(body);
    return HttpResponse.json({ id: `n${sent.length}`, title: body.title }, { status: 201 });
  }),
  http.get(routes.notifications.fcs.path, () =>
    HttpResponse.json([
      { mapId: MAP_ID, subjectKind: 'character', subjectId: '9', name: 'Ayla Vex', addedAt: 1 },
    ]),
  ),
  http.get(routes.tracking.characters.path, () =>
    HttpResponse.json([
      {
        characterId: 8,
        accountId: 'a8',
        name: 'Asha Naskingar',
        solarSystemId: null,
        shipTypeId: null,
        shipName: null,
        online: true,
        updatedAt: 1,
      },
    ]),
  ),
  http.delete(routes.notifications.retract.path, ({ params }) => {
    if (retractRefusal)
      return HttpResponse.json(
        { error: { code: retractRefusal.code, message: retractRefusal.message } },
        { status: retractRefusal.status },
      );
    retracted.push(String(params.notificationId));
    return new HttpResponse(null, { status: 204 });
  }),
);

afterEach(() => {
  presets = [];
  sent = [];
  created = [];
  refusal = null;
  presetsFail = false;
  retracted = [];
  retractRefusal = null;
});

function compose(
  initialSystem: number | null = null,
  canStrategic = true,
  onPick?: (request: PickRequest) => void,
) {
  const onDone = vi.fn();
  // As the megaphone shows it: in its dialog, which closes once a ping went out.
  function Harness() {
    const [open, setOpen] = useState(true);
    return (
      <Dialog open={open}>
        <DialogPanel aria-describedby={undefined}>
          <AlertComposer
            mapId={MAP_ID}
            mapName="Home chain"
            systems={SYSTEMS}
            initialSystem={initialSystem}
            canStrategic={canStrategic}
            {...(onPick ? { onPick } : {})}
            onDone={() => {
              onDone();
              setOpen(false);
            }}
          />
        </DialogPanel>
      </Dialog>
    );
  }
  const view = renderWithProviders(
    <TooltipProvider>
      <Harness />
      <Toaster />
    </TooltipProvider>,
  );
  return { onDone, queryClient: view.queryClient };
}

/** A row by its text, after the key chip that numbers it. */
const pingRow = (name: RegExp) =>
  screen.findByRole('button', { name: (text) => name.test(text.replace(/^\d\s*/, '')) });

describe('alerting the map', () => {
  it('sends a preset on its tap with the selected system by its real name, and offers Undo', async () => {
    const user = userEvent.setup();
    presets = [preset('p1')];
    const { onDone } = compose(31000399);
    // The list already shows the system it will name: one tap sends it.
    await user.click(await pingRow(/^Hostiles in J130256/));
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
    expect(await screen.findByText('Ping sent: Hostiles in J130256')).toBeTruthy();
    // Undo takes it back.
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(retracted).toEqual(['n1']));
    expect(await screen.findByText('Ping taken back')).toBeTruthy();
  });

  it('sends a preset that needs no system on its tap', async () => {
    const user = userEvent.setup();
    presets = [preset('p1', { title: 'Rolling the static', message: '', requiresSystem: false })];
    compose(null);
    await user.click(await pingRow(/^Rolling the static/));
    await waitFor(() => expect(sent).toMatchObject([{ title: 'Rolling the static', solarSystemId: null }]));
  });

  it('sends a strategic preset on its tap, with no toast: its card on the map has Undo', async () => {
    const user = userEvent.setup();
    presets = [preset('p1', { level: 'strategic' })];
    compose(31000399);
    await user.click(await pingRow(/^Hostiles in J130256/));
    await waitFor(() => expect(sent).toMatchObject([{ level: 'strategic', severity: 'danger' }]));
    expect(screen.queryByText(/Ping sent|Strategic ping sent/)).toBeNull();
  });

  it("fills in the sender's main as FC, and the picked system as Formup", async () => {
    const user = userEvent.setup();
    presets = [preset('p1', { title: 'Form up in {system}', message: '' })];
    const { queryClient } = compose(31000399);
    queryClient.setQueryData(meKey, {
      account: { id: 'a1', mainCharacterId: 7 },
      characters: [{ id: 7, name: 'Z4NR34L' }],
    });
    await screen.findByRole('list', { name: 'Presets' });
    await user.click(screen.getByRole('button', { name: 'Customize' }));
    await user.click(screen.getByRole('button', { name: 'Ping' }));
    await waitFor(() =>
      expect(sent).toMatchObject([
        { title: 'Form up in J130256', fields: { fc: 'Z4NR34L', formup: 31000399 }, solarSystemId: 31000399 },
      ]),
    );
  });

  it('says so when the Undo comes too late', async () => {
    const user = userEvent.setup();
    presets = [preset('p1', { requiresSystem: false })];
    retractRefusal = { status: 409, code: 'conflict', message: 'Too late to take this ping back' };
    compose();
    await user.click(await pingRow(/^Hostiles in/));
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('Could not take the ping back')).toBeTruthy();
    expect(screen.getByText('Too late to take this ping back')).toBeTruthy();
  });

  it('lets the sender review a preset first with its pencil, and turn it down to peacetime', async () => {
    const user = userEvent.setup();
    presets = [preset('p1', { level: 'strategic' })];
    compose(31000399);
    await screen.findByRole('list', { name: 'Presets' });
    await user.click(screen.getByRole('button', { name: 'Customize' }));
    // The level comes first, the preset's own chosen.
    expect(screen.getByRole('radio', { name: 'Strategic' }).getAttribute('aria-checked')).toBe('true');
    await user.click(screen.getByRole('radio', { name: 'Peacetime' }));
    expect(screen.getByRole('radio', { name: 'Peacetime' }).getAttribute('aria-checked')).toBe('true');
    await user.click(screen.getByRole('button', { name: 'Ping' }));
    await waitFor(() => expect(sent).toMatchObject([{ level: 'peacetime', severity: 'info' }]));
  });

  it('picks the system on the map when a preset needs one and none is selected', async () => {
    const user = userEvent.setup();
    presets = [preset('p1', { title: 'Form up', message: '' })];
    const picks: PickRequest[] = [];
    compose(null, true, (request) => picks.push(request));
    await user.click(await pingRow(/^Form up/));
    expect(picks).toMatchObject([{ preset: { title: 'Form up' }, level: 'peacetime', then: 'send' }]);
    expect(sent).toEqual([]);
  });

  it('keeps the list in the review for a system off screen, and Pick on map', async () => {
    const user = userEvent.setup();
    presets = [preset('p1', { title: 'Form up', message: '' })];
    const picks: PickRequest[] = [];
    compose(null, true, (request) => picks.push(request));
    await screen.findByRole('list', { name: 'Presets' });
    await user.click(screen.getByRole('button', { name: 'Customize' }));
    expect((screen.getByRole('button', { name: 'Ping' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('or choose from list')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Pick on map' }));
    expect(picks).toMatchObject([{ preset: { title: 'Form up' }, then: 'confirm' }]);
  });

  it('keeps a custom message one tap away, sent with Enter', async () => {
    const user = userEvent.setup();
    presets = [preset('p1')];
    compose();
    await user.click(await screen.findByRole('button', { name: /Custom message/ }));
    await user.type(screen.getByPlaceholderText('Hostiles in home, Loki fleet'), 'Lokis in home');
    // Enter sends it.
    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(sent).toEqual([{ title: 'Lokis in home', body: '', severity: 'info', level: 'peacetime' }]),
    );
  });

  it('lists the presets, then Custom message as the last row of the same list', async () => {
    presets = [preset('p1'), preset('p2', { title: 'Rolling the static', requiresSystem: false })];
    compose();
    expect(await screen.findByRole('heading', { name: 'Ping' })).toBeTruthy();
    const list = await screen.findByRole('list', { name: 'Presets' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    // Numbered like the presets, by the key that picks it.
    expect(rows[2]!.textContent).toBe('3Custom messageWrite your own');
    // A title still waiting for its system says so in words, never with the braces.
    expect(rows[0]!.textContent).toBe('1Hostiles in systemDock upCustomize');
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
    expect(screen.getByRole('button', { name: /Custom message/ })).toBeTruthy();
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
    await screen.findByRole('list', { name: 'Presets' });
    await user.click(screen.getByRole('button', { name: 'Customize' }));
    const doctrine = screen.getByRole('textbox', { name: /Doctrine/ });
    expect((doctrine as HTMLInputElement).value).toBe('Harpy fleet');
    await user.clear(doctrine);
    // Someone not in the list: what was typed.
    await user.type(screen.getByRole('combobox', { name: 'FC' }), 'Sonreir');
    await user.click(await screen.findByRole('option', { name: 'Use "Sonreir"' }));
    await user.click(screen.getByRole('button', { name: 'Ping' }));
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

  it("changes a preset's title and message for this ping only, in the review", async () => {
    const user = userEvent.setup();
    const updated: unknown[] = [];
    server.use(
      http.put(routes.notifications.updatePreset.path, async ({ request }) => {
        updated.push(await request.json());
        return HttpResponse.json(preset('p1'));
      }),
    );
    presets = [preset('p1', { message: 'Dock up or stay aligned until the all clear.' })];
    compose(31000399);
    await screen.findByRole('list', { name: 'Presets' });
    await user.click(screen.getByRole('button', { name: 'Customize' }));
    // A plain preview, and the title and message ready to change.
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('Hostiles in J130256');
    // Nothing changed yet: nothing to save.
    expect(screen.queryByRole('button', { name: /Save/ })).toBeNull();
    const what = screen.getByRole('textbox', { name: 'What' });
    expect((what as HTMLInputElement).value).toBe('Hostiles in J130256');
    await user.clear(what);
    await user.type(what, '5 Lokis in J130256');
    const message = screen.getByRole('textbox', { name: /Message/ });
    expect((message as HTMLTextAreaElement).value).toBe('Dock up or stay aligned until the all clear.');
    await user.clear(message);
    await user.type(message, 'Stay docked');
    await user.click(screen.getByRole('button', { name: 'Ping' }));
    await waitFor(() =>
      expect(sent).toMatchObject([
        { title: '5 Lokis in J130256', body: 'Stay docked', solarSystemId: 31000399 },
      ]),
    );
    // The preset itself is left as it is.
    expect(updated).toEqual([]);
  });

  it('keeps a changed text as the preset it came from, or as a new one', async () => {
    const user = userEvent.setup();
    const updated: unknown[] = [];
    server.use(
      http.put(routes.notifications.updatePreset.path, async ({ request, params }) => {
        updated.push({ id: params.presetId, ...((await request.json()) as object) });
        return HttpResponse.json(preset('p1'));
      }),
    );
    presets = [preset('p1', { level: 'peacetime' })];
    compose(31000399);
    await screen.findByRole('list', { name: 'Presets' });
    await user.click(screen.getByRole('button', { name: 'Customize' }));
    const what = screen.getByRole('textbox', { name: 'What' });
    await user.clear(what);
    await user.type(what, 'Lokis in J130256');
    // Kept as the preset: the system's name goes back to where it is filled in.
    await user.click(screen.getByRole('button', { name: 'Save preset' }));
    await waitFor(() =>
      expect(updated).toEqual([
        {
          id: 'p1',
          title: 'Lokis in {system}',
          message: 'Dock up',
          level: 'peacetime',
          requiresSystem: true,
        },
      ]),
    );
    expect(await screen.findByText('Preset saved')).toBeTruthy();
    // Saved: nothing differs any more.
    await waitFor(() => expect(screen.queryByRole('button', { name: /Save/ })).toBeNull());
    await user.type(screen.getByRole('textbox', { name: /Message/ }), ', now');
    await user.click(screen.getByRole('button', { name: 'Save as new preset' }));
    await waitFor(() =>
      expect(created).toEqual([
        {
          title: 'Lokis in {system}',
          message: 'Dock up, now',
          level: 'peacetime',
          requiresSystem: true,
        },
      ]),
    );
    expect(await screen.findByText('Saved as a new preset')).toBeTruthy();
    // Nothing was sent.
    expect(sent).toEqual([]);
  });

  it('offers only "Save as new preset" for an example, which is no preset yet', async () => {
    const user = userEvent.setup();
    compose(31000399);
    const examples = await screen.findByRole('list', { name: 'Examples' });
    await user.click(within(examples).getAllByRole('button', { name: 'Customize' })[0]!);
    await user.type(screen.getByRole('textbox', { name: /Message/ }), '!');
    expect(screen.queryByRole('button', { name: 'Save preset' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Save as new preset' })).toBeTruthy();
  });

  it('says where the system goes before one is picked, in words', async () => {
    const user = userEvent.setup();
    presets = [preset('p1')];
    compose(null);
    await screen.findByRole('list', { name: 'Presets' });
    await user.click(screen.getByRole('button', { name: 'Customize' }));
    expect(screen.getByText('pick a system')).toBeTruthy();
    expect(screen.getByRole('dialog').textContent).not.toContain('{system}');
  });

  it('takes Comms links over https only', async () => {
    const user = userEvent.setup();
    presets = [preset('p1', { requiresSystem: false })];
    compose();
    await screen.findByRole('list', { name: 'Presets' });
    await user.click(screen.getByRole('button', { name: 'Customize' }));
    await user.type(screen.getByRole('textbox', { name: /Comms/ }), 'Op 1 http://gnf.lt/x');
    expect(screen.getByText('Links must start with https://')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Ping' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('says in the composer why a ping was refused, too many at once', async () => {
    const user = userEvent.setup();
    presets = [preset('p1', { requiresSystem: false })];
    refusal = { status: 429, code: 'rate_limited', message: 'Too many pings: wait 40 s before the next one' };
    const { onDone } = compose();
    await user.click(await pingRow(/^Hostiles in/));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Too many pings: wait 40 s before the next one',
    );
    expect(onDone).not.toHaveBeenCalled();
  });

  it('sends peacetime only, with no level to pick, for someone the map keeps strategic pings from', async () => {
    const user = userEvent.setup();
    presets = [preset('p1', { level: 'strategic', requiresSystem: false })];
    compose(null, false);
    await user.click(await pingRow(/^Hostiles in/));
    await waitFor(() => expect(sent).toMatchObject([{ level: 'peacetime', severity: 'info' }]));
  });

  it('offers no level in the review to someone the map keeps strategic pings from', async () => {
    const user = userEvent.setup();
    presets = [preset('p1', { level: 'strategic', requiresSystem: false })];
    compose(null, false);
    await screen.findByRole('list', { name: 'Presets' });
    await user.click(screen.getByRole('button', { name: 'Customize' }));
    expect(screen.queryByRole('radio', { name: 'Strategic' })).toBeNull();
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

  describe('keys', () => {
    it('sends the preset its number picks, and opens Custom message after the presets', async () => {
      const user = userEvent.setup();
      presets = [
        preset('p1'),
        preset('p2', { title: 'Rolling the static', message: '', requiresSystem: false }),
      ];
      compose();
      await screen.findByRole('list', { name: 'Presets' });
      await user.keyboard('3');
      expect(await screen.findByRole('heading', { name: 'Custom message' })).toBeTruthy();
    });

    it('sends a preset with no system at once on its number', async () => {
      const user = userEvent.setup();
      presets = [
        preset('p1'),
        preset('p2', { title: 'Rolling the static', message: '', requiresSystem: false }),
      ];
      compose();
      await screen.findByRole('list', { name: 'Presets' });
      await user.keyboard('2');
      await waitFor(() => expect(sent).toMatchObject([{ title: 'Rolling the static' }]));
    });

    it('goes to pick on the map for a preset that needs a system', async () => {
      const user = userEvent.setup();
      presets = [preset('p1', { title: 'Form up in {system}', message: '' })];
      const picks: PickRequest[] = [];
      compose(null, true, (request) => picks.push(request));
      await screen.findByRole('list', { name: 'Presets' });
      await user.keyboard('1');
      expect(picks).toMatchObject([{ preset: { title: 'Form up in {system}' }, then: 'send' }]);
      expect(sent).toEqual([]);
    });

    it('does nothing while typing in a field', async () => {
      const user = userEvent.setup();
      presets = [preset('p1', { requiresSystem: false })];
      compose();
      await user.click(await screen.findByRole('button', { name: /Custom message/ }));
      await user.type(screen.getByPlaceholderText('Hostiles in home, Loki fleet'), '1 Loki');
      expect((screen.getByPlaceholderText('Hostiles in home, Loki fleet') as HTMLInputElement).value).toBe(
        '1 Loki',
      );
      expect(sent).toEqual([]);
    });
  });

  describe('the FC', () => {
    it("suggests the map's FCs first, then its characters, and takes one", async () => {
      const user = userEvent.setup();
      presets = [preset('p1', { requiresSystem: false })];
      compose();
      await user.click(await screen.findByRole('button', { name: /Custom message/ }));
      await user.click(screen.getByRole('combobox', { name: 'FC' }));
      await waitFor(() =>
        expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
          'Ayla Vex',
          'Asha Naskingar',
        ]),
      );
      // With their portraits from CCP's image server.
      expect(screen.getAllByRole('option').map((o) => o.querySelector('img')?.getAttribute('src'))).toEqual([
        'https://images.evetech.net/characters/9/portrait?size=64',
        'https://images.evetech.net/characters/8/portrait?size=64',
      ]);
      await user.type(screen.getByRole('combobox', { name: 'FC' }), 'ayl');
      await screen.findByRole('option', { name: 'Use "ayl"' });
      await user.keyboard('{Enter}');
      await user.type(screen.getByPlaceholderText('Hostiles in home, Loki fleet'), 'Form up{Enter}');
      await waitFor(() => expect(sent).toMatchObject([{ title: 'Form up', fields: { fc: 'Ayla Vex' } }]));
    });
  });
});
