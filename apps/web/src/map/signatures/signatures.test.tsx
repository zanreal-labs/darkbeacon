// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';
import {
  buildPath,
  routes,
  type ConnectionDto,
  type MapDto,
  type SignatureDto,
  type UniverseSystemDto,
} from '@darkbeacon/shared';
import { mapPermissions } from '../../lib/roles';
import {
  connectionFixture,
  eventMessage,
  MAP_ID,
  meFixture,
  signatureFixture,
  systemFixture,
} from '../../test/fixtures';
import {
  FakeSocket,
  fakeRealtime,
  installFlowMocks,
  renderWithProviders,
  setupMockServer,
} from '../../test/setup';
import { signatureUndoables, subscribeSignatureUndo } from './undo';
import { Toaster, TooltipProvider } from '../../ui';
import { CommentsSection } from '../widgets/CommentsSection';
import { SignaturesSection, useSignaturePaste } from '../widgets/SignaturesSection';
import { countdown } from '../widgets/StructuresSection';
import { useMapStore } from '../useMapStore';
import { ageLabel, destinationChoices, freshness, leadsToChoices, signatureLeadsTo } from './facts';
import { DEFAULT_SIGNATURE_PREFS, setSignaturePrefs, SIGNATURE_PREFS_KEY } from './prefs';
import { onLinkChanges } from './onLink';
import { linkCandidates, SignatureLayer } from './SignatureLayer';
import { SignatureEditor } from './SignatureEditor';

const SYSTEM = 31000001;
const C5 = 31000002;
const HS = 30000142;
const server = setupMockServer();
const universe = new Map<number, UniverseSystemDto>([
  [SYSTEM, { id: SYSTEM, name: 'J100001', whClass: 3, statics: ['D845'] } as UniverseSystemDto],
  [C5, { id: C5, name: 'J100002', whClass: 5 } as UniverseSystemDto],
  [HS, { id: HS, name: 'Jita', whClass: 7 } as UniverseSystemDto],
]);

const render = (ui: ReactElement) =>
  renderWithProviders(
    <TooltipProvider>
      {ui}
      <Toaster />
    </TooltipProvider>,
  );

// Radix selects measure and scroll their items, which jsdom cannot.
installFlowMocks();
Element.prototype.scrollIntoView ??= () => {};
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.releasePointerCapture ??= () => {};

beforeEach(() => {
  window.localStorage.removeItem(SIGNATURE_PREFS_KEY);
  setSignaturePrefs(DEFAULT_SIGNATURE_PREFS);
});

describe('signature facts', () => {
  it('knows where a hole leads and which connected systems fit', () => {
    expect(signatureLeadsTo({ type: 'D845', destination: null })).toEqual(['hs']);
    expect(signatureLeadsTo({ type: 'K162', destination: 'c4_c5' })).toEqual(['c4', 'c5']);
    expect(signatureLeadsTo({ type: 'K162', destination: null })).toBeNull();
    expect(destinationChoices('C729')).toEqual(['hs', 'ls', 'ns', 'pochven']);
    const toC5 = connectionFixture('c1', SYSTEM, C5);
    const toHs = connectionFixture('c2', HS, SYSTEM);
    const sig = signatureFixture('s1', SYSTEM, 'ABC-123', { group: 'wormhole', type: 'D845' });
    expect(leadsToChoices(sig, [toC5, toHs], universe).map((c) => [c.systemId, c.fits])).toEqual([
      [HS, true],
      [C5, false],
    ]);
    expect(linkCandidates(SYSTEM, toHs, [sig], universe).map((s) => s.eveId)).toEqual(['ABC-123']);
    expect(linkCandidates(SYSTEM, toC5, [sig], universe)).toEqual([]);
  });

  it('counts ages and highlights new rows', () => {
    expect(ageLabel(0, 45_000)).toBe('45s');
    expect(ageLabel(0, 3 * 3_600_000 + 5 * 60_000)).toBe('3h 05m');
    expect(freshness(0, 30_000)).toBe('fresh');
    expect(freshness(0, 300_000)).toBe('recent');
    expect(freshness(0, 900_000)).toBeUndefined();
    expect(countdown(Date.UTC(2026, 0, 2), Date.UTC(2026, 0, 1))).toBe('24:00:00');
    expect(countdown(0, 5)).toBe('00:00:00');
  });
});

describe('SignatureEditor', () => {
  it('saves the wormhole fields and the link in one change', async () => {
    const onSave = vi.fn(async () => {});
    const user = userEvent.setup();
    const toHs = connectionFixture('c2', SYSTEM, HS);
    render(
      <SignatureEditor
        signature={signatureFixture('s1', SYSTEM, 'ABC-123', { group: 'wormhole', type: 'D845' })}
        system={universe.get(SYSTEM)}
        connections={new Map<string, ConnectionDto>([[toHs.id, toHs]])}
        universe={universe}
        systemName={(id) => universe.get(id)?.name ?? '?'}
        onSave={onSave}
        onClose={() => {}}
      />,
    );
    await user.click(screen.getByRole('combobox', { name: 'Leads to system' }));
    await user.click(await screen.findByRole('option', { name: /Jita/ }));
    await user.type(screen.getByRole('textbox', { name: 'Temporary name' }), 'Exit');
    await user.click(screen.getByRole('checkbox', { name: 'Hole is inside a bubble' }));
    await user.click(screen.getByRole('radio', { name: 'EOL' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({
        group: 'wormhole',
        description: '',
        type: 'D845',
        destination: null,
        tempName: 'Exit',
        bubbled: true,
        connectionId: 'c2',
        timeStatus: 'eol',
      }),
    );
  });
});

function Section({ signatures }: { signatures: SignatureDto[] }) {
  const store = useMapStore(MAP_ID);
  const paste = useSignaturePaste(MAP_ID, SYSTEM, store);
  return (
    <SignaturesSection
      mapId={MAP_ID}
      solarSystemId={SYSTEM}
      signatures={signatures}
      streamed
      connections={new Map()}
      universe={universe}
      can={mapPermissions('member')}
      store={store}
      paste={paste}
      onSelectSystem={() => {}}
    />
  );
}

describe('selecting and removing signatures', () => {
  // Ctrl+Z is the map's: its undo stack takes these removals too (map/undo/signatureBridge).
  it('removes the selected rows with Delete and puts them back with the undo button', async () => {
    const removed: unknown[] = [];
    const restored: unknown[] = [];
    const a = signatureFixture('s1', SYSTEM, 'AAA-111', { createdAt: 2 });
    const b = signatureFixture('s2', SYSTEM, 'BBB-222', { createdAt: 1 });
    server.use(
      http.post(
        buildPath(routes.signatures.removeMany.path, { mapId: MAP_ID, solarSystemId: SYSTEM }),
        async ({ request }) => {
          removed.push(await request.json());
          return HttpResponse.json({ signatures: [a, b], connectionIds: [] });
        },
      ),
      http.post(buildPath(routes.signatures.restore.path, { mapId: MAP_ID }), async ({ request }) => {
        restored.push(await request.json());
        return HttpResponse.json([a, b]);
      }),
    );
    const user = userEvent.setup();
    render(<Section signatures={[a, b]} />);
    await user.click(screen.getByText('AAA-111'));
    await user.keyboard('{Control>}a{/Control}');
    expect(screen.getAllByRole('row', { selected: true })).toHaveLength(2);
    await user.keyboard('{Delete}');
    await waitFor(() =>
      expect(removed).toEqual([{ ids: ['s1', 's2'], withConnections: false, backLinks: true }]),
    );
    expect(await screen.findByRole('button', { name: /Undo/ })).toBeTruthy();
    expect(signatureUndoables(MAP_ID).map((u) => u.label)).toEqual(['2 signatures removed']);
    await user.click(screen.getByRole('button', { name: /Undo/ }));
    await waitFor(() => expect(restored).toEqual([{ signatures: [a, b] }]));
    expect(signatureUndoables(MAP_ID)).toEqual([]);
  });

  it('hands its removals to a shared undo stack, whose undo clears the bar too', async () => {
    const restored: unknown[] = [];
    const a = signatureFixture('s1', SYSTEM, 'AAA-111');
    server.use(
      http.post(buildPath(routes.signatures.removeMany.path, { mapId: MAP_ID, solarSystemId: SYSTEM }), () =>
        HttpResponse.json({ signatures: [a], connectionIds: [] }),
      ),
      http.post(buildPath(routes.signatures.restore.path, { mapId: MAP_ID }), async ({ request }) => {
        restored.push(await request.json());
        return HttpResponse.json([a]);
      }),
    );
    const changes = vi.fn();
    const unsubscribe = subscribeSignatureUndo(changes);
    const user = userEvent.setup();
    render(<Section signatures={[a]} />);
    await user.click(screen.getByText('AAA-111'));
    await user.keyboard('{Delete}');
    expect(await screen.findByRole('button', { name: /Undo/ })).toBeTruthy();
    expect(changes).toHaveBeenCalled();
    const [action] = signatureUndoables(MAP_ID);
    expect(action).toMatchObject({ mapId: MAP_ID, solarSystemId: SYSTEM, label: '1 signature removed' });
    expect(signatureUndoables('another-map')).toEqual([]);
    await act(async () => {
      expect(await action!.undo()).toEqual({ restored: 1, missed: 0 });
    });
    expect(restored).toEqual([{ signatures: [a] }]);
    await waitFor(() => expect(screen.queryByRole('button', { name: /Undo/ })).toBeNull());
    unsubscribe();
  });
});

describe('Updated and By columns', () => {
  it('shows when a signature last changed and the character who changed it', async () => {
    const now = Date.now();
    const sig = signatureFixture('s1', SYSTEM, 'AAA-111', {
      createdAt: now - 3 * 3_600_000,
      updatedAt: now - 5 * 60_000,
      createdBy: { accountId: 'a', characterId: 90000001, name: 'Ayla Vex' },
      updatedBy: { accountId: 'b', characterId: 90000002, name: 'Kaelen Rho' },
    });
    render(<Section signatures={[sig]} />);
    const headers = screen.getAllByRole('columnheader').map((h) => h.textContent);
    expect(headers).toEqual(['ID', 'Group', 'Info', 'Added', 'Updated', 'By']);
    const cells = screen.getAllByRole('cell').map((c) => c.textContent);
    expect(cells.slice(3)).toEqual(['3h 00m', '5m', 'Kaelen Rho']);
    // The exact times are in our tooltips, not in native titles.
    expect(document.querySelectorAll('[data-signatures] td[title]')).toHaveLength(0);
  });

  it('shows them once to preferences saved before they were defaults; hiding them again sticks', async () => {
    const stored = {
      ...DEFAULT_SIGNATURE_PREFS,
      columns: { description: false, added: true, updated: false, author: false },
    };
    delete (stored as Partial<typeof stored>).columnsRev;
    window.localStorage.setItem(SIGNATURE_PREFS_KEY, JSON.stringify(stored));
    vi.resetModules();
    const fresh = await import('./prefs');
    expect(fresh.signaturePrefs().columns).toMatchObject({ updated: true, author: true });
    fresh.setSignaturePrefs({ columns: { ...fresh.signaturePrefs().columns, author: false } });
    vi.resetModules();
    const again = await import('./prefs');
    expect(again.signaturePrefs().columns).toMatchObject({ updated: true, author: false });
  });
});

describe('saved signature settings', () => {
  const load = async (saved: unknown) => {
    window.localStorage.setItem(SIGNATURE_PREFS_KEY, JSON.stringify(saved));
    vi.resetModules();
    return (await import('./prefs')).signaturePrefs();
  };

  it('falls back to the default columns and sort for anything it cannot read', async () => {
    for (const columns of [[], null, 'added', 7]) {
      expect((await load({ columns })).columns).toEqual(DEFAULT_SIGNATURE_PREFS.columns);
    }
    expect((await load({ columns: { group: false, added: 'yes', bogus: true } })).columns).toEqual(
      DEFAULT_SIGNATURE_PREFS.columns,
    );
    expect((await load([1, 2])).columns).toEqual(DEFAULT_SIGNATURE_PREFS.columns);
    expect((await load({ sort: { field: 'nope', dir: 'up' } })).sort).toEqual(DEFAULT_SIGNATURE_PREFS.sort);
    expect((await load({ sort: { field: 'updated', dir: 'asc' } })).sort).toEqual({
      field: 'updated',
      dir: 'asc',
    });
  });

  it('shows every column of settings saved before Updated and By, in a wide window too', async () => {
    // As main saved them before: no columnsRev, the old `group` key, Notes on, two groups hidden.
    const prefs = await load({
      columns: { group: true, description: true, added: true, updated: false, author: false },
      groups: { combat: false, ore: false },
      sort: { field: 'added', dir: 'desc' },
    });
    act(() => setSignaturePrefs(prefs));
    const at = Date.now() - 60_000;
    const rows = [
      signatureFixture('s1', SYSTEM, 'AAA-111', {
        group: 'relic',
        name: 'Forgotten Frontier Conversion Module',
        createdAt: at,
        updatedAt: at,
      }),
      signatureFixture('s2', SYSTEM, 'BBB-222', {
        group: 'combat',
        name: 'Sansha Military Outpost',
        createdAt: at,
        updatedAt: at,
      }),
    ];
    const { container } = render(
      <div style={{ width: 1200 }}>
        <Section signatures={rows} />
      </div>,
    );
    const headers = screen.getAllByRole('columnheader').map((h) => h.textContent);
    expect(headers).toEqual(['ID', 'Group', 'Info', 'Notes', 'Added', 'Updated', 'By']);
    expect(screen.getByText('Forgotten Frontier Conversion Module')).toBeTruthy();
    expect(screen.getByText('1 hidden by filters')).toBeTruthy();
    expect(container.querySelector('[data-signatures] table')).not.toBeNull();
  });
});

describe('signature table CSS', () => {
  // Production loads the stylesheets in another order than dev: the widgets' shared `.table` is
  // `table-layout: fixed`, one class. A one-class override of it is a coin toss, and a fixed layout
  // takes `width: 1px` cells as they are (the 0bd26d9d collapse).
  const css = readFileSync(
    join(process.cwd(), 'apps/web/src/map/signatures/signatures.module.css'),
    'utf8',
  ).replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({
    selector: selector!.trim(),
    body: body!,
  }));

  it('sets the table layout under [data-signatures], never on one class', () => {
    const layout = rules.filter((r) => /table-layout\s*:/.test(r.body));
    expect(layout.length).toBeGreaterThan(0);
    for (const r of layout) expect(r.selector).toMatch(/^\[data-signatures\]\s/);
  });

  it('gives no table cell a 1 px width', () => {
    // The ID's hairline (::after) is 1 px wide on purpose: it is not a cell.
    for (const r of rules.filter((r) => /\b(th|td|col)\b/.test(r.selector) && !r.selector.includes('::')))
      expect(r.body, r.selector).not.toMatch(/(^|[\s;])width\s*:\s*1px/);
  });
});

describe('CommentsSection', () => {
  it('lists the thread and sends with Ctrl+Enter', async () => {
    const sent: unknown[] = [];
    server.use(
      http.get(buildPath(routes.comments.list.path, { mapId: MAP_ID, solarSystemId: SYSTEM }), () =>
        HttpResponse.json([
          {
            id: 'c1',
            mapId: MAP_ID,
            solarSystemId: SYSTEM,
            text: 'Keepstar **here**',
            author: { accountId: 'a', characterId: 90000001, name: 'Ayla Vex' },
            createdAt: Date.now(),
          },
        ]),
      ),
      http.post(
        buildPath(routes.comments.add.path, { mapId: MAP_ID, solarSystemId: SYSTEM }),
        async ({ request }) => {
          sent.push(await request.json());
          return HttpResponse.json({}, { status: 201 });
        },
      ),
    );
    const user = userEvent.setup();
    render(<CommentsSection mapId={MAP_ID} solarSystemId={SYSTEM} can={mapPermissions('member')} />);
    expect(await screen.findByText('Ayla Vex')).toBeTruthy();
    expect(screen.getByText('here').tagName).toBe('STRONG');
    await user.type(screen.getByRole('textbox', { name: 'New comment' }), 'Gone now');
    await user.keyboard('{Control>}{Enter}{/Control}');
    await waitFor(() => expect(sent).toEqual([{ text: 'Gone now' }]));
  });
});

describe('link signature after a jump', () => {
  function jumpSetup(signatures: SignatureDto[], connection: ConnectionDto) {
    setSignaturePrefs({ linkOnJump: true });
    server.use(
      http.get(routes.accounts.me.path, () => HttpResponse.json(meFixture())),
      http.get(buildPath(routes.maps.getPreferences.path, { mapId: MAP_ID }), () =>
        HttpResponse.json({ viewport: null, bookmarkTemplate: null, bookmarkOrder: null, updatedAt: 0 }),
      ),
    );
    const updateSignature = vi.fn(async () => true);
    const { queryClient } = renderWithProviders(
      <TooltipProvider>
        <SignatureLayer
          mapId={MAP_ID}
          state={{
            map: null,
            systems: new Map([
              [SYSTEM, systemFixture(SYSTEM)],
              [HS, systemFixture(HS)],
            ]),
            connections: new Map([[connection.id, connection]]),
            signatures: new Map(signatures.map((s) => [s.id, s])),
          }}
          universe={universe}
          store={{ updateSignature, updateSystem: vi.fn(async () => true) }}
          canEdit
        />
        <Toaster />
      </TooltipProvider>,
      { realtime: fakeRealtime() },
    );
    const socket = FakeSocket.last!;
    act(() => socket.open());
    const stream = `map:${MAP_ID}`;
    const me = meFixture().characters[0]!.id;
    return {
      updateSignature,
      ready: () => waitFor(() => expect(queryClient.getQueryData(['me'])).toBeTruthy()),
      jump: () =>
        act(() =>
          socket.push(
            eventMessage(stream, 'character.jumped', {
              characterId: me,
              from: SYSTEM,
              to: HS,
              shipTypeId: null,
            }),
          ),
        ),
      added: () => act(() => socket.push(eventMessage(stream, 'connection.added', connection))),
    };
  }

  it('links the one signature that fits at once when your jump made a connection', async () => {
    const fresh = connectionFixture('c9', SYSTEM, HS);
    const sig = signatureFixture('s1', SYSTEM, 'ABC-123', { group: 'wormhole', type: 'D845' });
    const t = jumpSetup([sig], fresh);
    await t.ready();
    t.jump();
    t.added();
    await waitFor(() => expect(t.updateSignature).toHaveBeenCalledWith('s1', { connectionId: 'c9' }));
    expect(await screen.findByText('Linked ABC-123 to Jita')).toBeTruthy();
    expect(screen.queryByText('Which signature did you jump through?')).toBeNull();
  });

  it('picks the one whose type leads to the class you landed in', async () => {
    const fresh = connectionFixture('c9', SYSTEM, HS);
    const t = jumpSetup(
      [
        signatureFixture('s1', SYSTEM, 'ABC-123', { group: 'wormhole', type: 'D845' }),
        signatureFixture('s2', SYSTEM, 'DEF-456', { group: 'wormhole' }),
      ],
      fresh,
    );
    await t.ready();
    t.added();
    t.jump();
    await waitFor(() => expect(t.updateSignature).toHaveBeenCalledWith('s1', { connectionId: 'c9' }));
  });

  it('asks which when several fit', async () => {
    const fresh = connectionFixture('c9', SYSTEM, HS);
    const t = jumpSetup(
      [
        signatureFixture('s1', SYSTEM, 'ABC-123', { group: 'wormhole' }),
        signatureFixture('s2', SYSTEM, 'DEF-456', { group: 'unknown' }),
      ],
      fresh,
    );
    const user = userEvent.setup();
    await t.ready();
    t.jump();
    t.added();
    expect(await screen.findByText('Which signature did you jump through?')).toBeTruthy();
    expect(t.updateSignature).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: /DEF-456/ }));
    expect(t.updateSignature).toHaveBeenCalledWith('s2', { connectionId: 'c9' });
  });

  it('links on a jump through a wormhole already on the map, unless that end is linked', async () => {
    const known = connectionFixture('c9', SYSTEM, HS, { type: 'wormhole' });
    const sig = signatureFixture('s1', SYSTEM, 'ABC-123', { group: 'wormhole' });
    const t = jumpSetup([sig], known);
    await t.ready();
    t.jump();
    await waitFor(() => expect(t.updateSignature).toHaveBeenCalledWith('s1', { connectionId: 'c9' }));
  });
});

describe('what linking does for the system it leads to', () => {
  it('copies its bookmark label and fills temporary name, custom label and Label from templates', () => {
    const hole = connectionFixture('c1', SYSTEM, HS, { bookmarkNumber: 2, bookmarkParent: SYSTEM });
    const sig = signatureFixture('s1', SYSTEM, 'ABC-123', {
      group: 'wormhole',
      type: 'D845',
      connectionId: 'c1',
    });
    const map = {
      settings: { scopes: ['wormhole'], bookmarkNumbering: { order: 'found', renumberOnClose: false } },
      systemLabels: [
        { id: 'l1', name: 'WH1', description: '' },
        { id: 'l2', name: 'WH2', description: '' },
      ],
    } as unknown as MapDto;
    const changes = onLinkChanges(
      sig,
      {
        map,
        systems: new Map([
          [SYSTEM, systemFixture(SYSTEM, { status: 'home' })],
          [HS, systemFixture(HS)],
        ]),
        connections: new Map([[hole.id, hole]]),
        signatures: new Map([[sig.id, sig]]),
      },
      universe,
      {
        template: '{sig3} {destClass}',
        prefs: { copyLabel: true, tempName: '{sig3} out', customLabel: '{spawn}', label: 'WH{n}' },
      },
    );
    expect(changes).toEqual({
      target: HS,
      label: 'ABC out',
      patch: { temporaryName: 'ABC out', customLabel: 'Static', systemLabelIds: ['l2'] },
    });
  });
});
