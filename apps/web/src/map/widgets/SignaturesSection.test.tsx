// @vitest-environment jsdom
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';
import { buildPath, routes, type ConnectionDto, type SignatureDto } from '@darkbeacon/shared';
import { mapPermissions } from '../../lib/roles';
import { connectionFixture, MAP_ID, signatureFixture } from '../../test/fixtures';
import { renderWithProviders, setupMockServer } from '../../test/setup';
import { Toaster, TooltipProvider } from '../../ui';
import { useMapIntel } from '../connection/data';
import { useMapStore } from '../useMapStore';
import { DEFAULT_SIGNATURE_PREFS, setSignaturePrefs } from '../signatures/prefs';
import { pasteSummary, RemoveMissing, SignaturesSection, useSignaturePaste } from './SignaturesSection';
import { useMapPaste } from './useMapPaste';

const SYSTEM = 31000001;
const OTHER = 31000002;
const pastePath = buildPath(routes.signatures.paste.path, { mapId: MAP_ID, solarSystemId: SYSTEM });
const server = setupMockServer();

const SCANNER = [
  'ABC-123\tCosmic Signature\tWormhole\tUnstable Wormhole\t100.0%\t4.2 AU',
  'DEF-456\tCosmic Signature\tGas Site\tBarren Perimeter Reservoir\t100.0%\t9.1 AU',
].join('\n');

function Section({
  signatures,
  connections = new Map(),
  role = 'member' as const,
  onSelectSystem = () => {},
}: {
  signatures: SignatureDto[];
  connections?: Map<string, ConnectionDto>;
  role?: 'member' | 'viewer';
  onSelectSystem?: (id: number) => void;
}) {
  const store = useMapStore(MAP_ID);
  const paste = useSignaturePaste(MAP_ID, SYSTEM, store);
  // The map's one paste handler, which the paste field hands what is pasted to.
  useMapPaste({ enabled: role !== 'viewer', solarSystemId: SYSTEM, signatures: paste, structures: paste });
  return (
    <>
      <SignaturesSection
        mapId={MAP_ID}
        solarSystemId={SYSTEM}
        signatures={signatures}
        streamed
        connections={connections}
        universe={new Map([[OTHER, { id: OTHER, name: 'J100002' } as never]])}
        can={mapPermissions(role)}
        store={store}
        paste={paste}
        onSelectSystem={onSelectSystem}
      />
      <RemoveMissing paste={paste} />
    </>
  );
}

const render = (ui: ReactElement) =>
  renderWithProviders(
    <TooltipProvider>
      {ui}
      <Toaster />
    </TooltipProvider>,
  );

describe('SignaturesSection', () => {
  it('sends pasted probe scanner text and says what changed in a toast', async () => {
    const bodies: unknown[] = [];
    server.use(
      http.post(pastePath, async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json({ added: 2, updated: 0, removed: 1, skipped: ['garbage'] });
      }),
    );
    const user = userEvent.setup();
    render(<Section signatures={[signatureFixture('s1', SYSTEM, 'XYZ-999')]} />);

    // "Remove missing" starts on and turns itself off after a paste (Wanderer's lazy delete).
    const lazy = screen.getByRole('checkbox', { name: 'Remove missing' });
    expect(lazy.getAttribute('aria-checked')).toBe('true');
    await user.click(screen.getByRole('textbox', { name: 'Paste probe scanner results' }));
    await user.paste(SCANNER);

    expect(await screen.findByText('2 new / 0 updated / 1 removed')).toBeTruthy();
    expect(screen.getByText(/1 line not understood/)).toBeTruthy();
    expect(bodies).toEqual([{ text: SCANNER, mode: 'replace' }]);
    await waitFor(() => expect(lazy.getAttribute('aria-checked')).toBe('false'));
  });

  it('shows the server error and keeps the list', async () => {
    server.use(
      http.post(pastePath, () =>
        HttpResponse.json({ error: { code: 'forbidden', message: 'Viewers cannot edit.' } }, { status: 403 }),
      ),
    );
    const user = userEvent.setup();
    render(<Section signatures={[signatureFixture('s1', SYSTEM, 'XYZ-999')]} />);
    await user.click(screen.getByRole('textbox', { name: 'Paste probe scanner results' }));
    await user.paste(SCANNER);
    expect(await screen.findByText('Could not read the signatures: Viewers cannot edit.')).toBeTruthy();
    expect(screen.getByText('XYZ-999')).toBeTruthy();
  });

  it('lists signatures newest first, sorts by a column, read-only for viewers', async () => {
    const user = userEvent.setup();
    render(
      <Section
        role="viewer"
        signatures={[
          signatureFixture('s2', SYSTEM, 'QQQ-200', { group: 'relic', name: 'Forgotten Site', createdAt: 2 }),
          signatureFixture('s1', SYSTEM, 'AAA-100', { group: 'wormhole', type: 'B274', createdAt: 1 }),
        ]}
      />,
    );
    const ids = () =>
      screen
        .getAllByRole<HTMLTableRowElement>('row')
        .slice(1)
        .map((r) => r.cells[0]?.textContent);
    expect(ids()).toEqual(['QQQ-200', 'AAA-100']);
    await user.click(screen.getByRole('button', { name: 'ID' }));
    expect(ids()).toEqual(['AAA-100', 'QQQ-200']);
    expect(screen.queryByRole('textbox', { name: 'Paste probe scanner results' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Remove/ })).toBeNull();
    await waitFor(() => expect(screen.getByText('Forgotten Site')).toBeTruthy());
  });

  it('links a wormhole to where it leads and selects that system', async () => {
    const patches: unknown[] = [];
    server.use(
      http.patch(
        buildPath(routes.signatures.update.path, { mapId: MAP_ID, signatureId: 's1' }),
        async ({ request }) => {
          patches.push(await request.json());
          return HttpResponse.json(
            signatureFixture('s1', SYSTEM, 'AAA-100', {
              group: 'wormhole',
              type: 'H296',
              connectionId: 'c1',
            }),
          );
        },
      ),
    );
    const onSelectSystem = vi.fn();
    const user = userEvent.setup();
    const connection = connectionFixture('c1', SYSTEM, OTHER);
    render(
      <Section
        onSelectSystem={onSelectSystem}
        connections={new Map([[connection.id, connection]])}
        signatures={[signatureFixture('s1', SYSTEM, 'AAA-100', { group: 'wormhole', type: 'H296' })]}
      />,
    );
    // From the row's menu: no link button on the row.
    expect(screen.queryByRole('button', { name: 'Link AAA-100 to a connection' })).toBeNull();
    fireEvent.contextMenu(screen.getByText('AAA-100'));
    await user.click(await screen.findByRole('menuitem', { name: /Leads to/ }));
    await user.click(await screen.findByRole('menuitemradio', { name: /J100002/ }));
    await waitFor(() => expect(patches).toEqual([{ connectionId: 'c1' }]));
  });

  it('edits and removes from the row’s menu only, with no buttons on the row', async () => {
    render(<Section signatures={[signatureFixture('s1', SYSTEM, 'AAA-100', { group: 'gas' })]} />);
    const row = screen.getByText('AAA-100').closest('tr')!;
    expect(within(row).queryAllByRole('button')).toEqual([]);
    fireEvent.contextMenu(row);
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: /^Edit/ })).toBeTruthy();
    expect(within(menu).getByRole('menuitem', { name: /^Remove/ })).toBeTruthy();
  });

  it('shows where a linked wormhole leads and selects it', async () => {
    const onSelectSystem = vi.fn();
    const user = userEvent.setup();
    const connection = connectionFixture('c1', SYSTEM, OTHER);
    render(
      <Section
        onSelectSystem={onSelectSystem}
        connections={new Map([[connection.id, connection]])}
        signatures={[
          signatureFixture('s1', SYSTEM, 'AAA-100', { group: 'wormhole', type: 'H296', connectionId: 'c1' }),
        ]}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'J100002' }));
    expect(onSelectSystem).toHaveBeenCalledWith(OTHER);
  });

  it('names its state and group icons in tooltips', async () => {
    const user = userEvent.setup();
    const signatures = [
      signatureFixture('s1', SYSTEM, 'AAA-100', {
        group: 'wormhole',
        type: 'H296',
        bubbled: true,
        description: 'Bubbled on our side',
      }),
    ];
    // One at a time: jsdom does not see the first tooltip close.
    for (const [role, name, text] of [
      ['img', 'Hole is inside a bubble', 'Hole is inside a bubble'],
      ['img', 'Has notes', 'Bubbled on our side'],
      ['img', 'Wormhole', 'Wormhole. Cosmic signature: scanned down'],
    ] as const) {
      const view = render(<Section signatures={signatures} />);
      await user.hover(screen.getByRole(role, { name }));
      expect((await screen.findByRole('tooltip')).textContent).toBe(text);
      view.unmount();
    }
  });

  it('summarises a paste as new and updated', () => {
    expect(pasteSummary({ added: 3, updated: 1, removed: 0, skipped: [] })).toEqual({
      title: '3 new / 1 updated',
      description: undefined,
    });
  });

  it('marks each row with its scan state in the game colours, neutral when colour is off', async () => {
    const { container } = render(
      <Section
        signatures={[
          signatureFixture('s1', SYSTEM, 'AAA-100'),
          signatureFixture('s2', SYSTEM, 'BBB-200', { group: 'gas' }),
          signatureFixture('s3', SYSTEM, 'CCC-300', { group: 'wormhole', type: 'D845' }),
          signatureFixture('s5', SYSTEM, 'EEE-500', { group: 'wormhole', type: 'K162', connectionId: 'c1' }),
          signatureFixture('s4', SYSTEM, 'DDD-400', { kind: 'anomaly', group: 'combat', name: 'Solar Cell' }),
        ]}
      />,
    );
    const root = container.querySelector<HTMLElement>('[data-signatures]')!;
    expect(root.style.getPropertyValue('--scan-red')).toMatch(
      /^color-mix\(in oklab, light-dark\(#[0-9a-f]{6}, #[0-9a-f]{6}\) var\(--dbk-signal-strength, 100%\), var\(--dbk-color-text-muted\)\)$/,
    );
    const row = (id: string) => screen.getByText(id).closest('tr')!;
    expect(row('AAA-100').dataset).toMatchObject({ kind: 'signature', scan: 'red' });
    expect(row('BBB-200').dataset).toMatchObject({ kind: 'signature', scan: 'orange' });
    expect(row('CCC-300').dataset).toMatchObject({ kind: 'signature', scan: 'green', wormhole: 'true' });
    expect(row('CCC-300').getAttribute('data-kind')).toBe('signature');
    // Not linked yet: the identified wormhole stands out; once linked it is a row like the others.
    expect(row('CCC-300').dataset.unlinked).toBe('true');
    expect(row('EEE-500').dataset).toMatchObject({ wormhole: 'true' });
    expect(row('EEE-500').dataset.unlinked).toBeUndefined();
    expect(row('AAA-100').dataset.wormhole).toBeUndefined();
    expect(row('BBB-200').dataset.wormhole).toBeUndefined();
    expect(root.style.getPropertyValue('--scan-wormhole')).toMatch(
      /^color-mix\(in oklab, light-dark\(#[0-9a-f]{6}, #[0-9a-f]{6}\) var\(--dbk-signal-strength, 100%\), var\(--dbk-color-text-muted\)\)$/,
    );
    // The group as the game's icon, named for readers; how far it was scanned in its tooltip.
    const group = (id: string) => row(id).querySelector('td[data-group] [role="img"]')!;
    expect(group('AAA-100').getAttribute('aria-label')).toBe('Unknown');
    expect(group('BBB-200').getAttribute('aria-label')).toBe('Gas');
    expect(group('CCC-300').getAttribute('aria-label')).toBe('Wormhole');
    expect(row('AAA-100').querySelector('td[data-group]')?.hasAttribute('title')).toBe(false);
    expect(row('DDD-400').dataset).toMatchObject({ kind: 'anomaly', scan: 'green' });
    expect(row('DDD-400').getAttribute('data-kind')).toBe('anomaly');
    expect(root.dataset.color).toBe('true');
    // The icon in the game's scan colour, as the probe scanner tints it (not by group).
    const icon = (id: string) => row(id).querySelector<HTMLElement>('td[data-group] [aria-hidden]')!;
    expect(icon('AAA-100').dataset.tint).toBe('red');
    expect(icon('BBB-200').dataset.tint).toBe('orange');
    expect(icon('BBB-200').style.backgroundColor).toBe('var(--scan-orange)');
    // One element, masked by the shadowless glyph at 1x, 2x and 3x.
    expect(icon('BBB-200').getAttribute('style')).toContain('/eve-icons/tint/gas@3x.png) 3x');
    expect(row('BBB-200').querySelectorAll('td[data-group] [aria-hidden], td[data-group] img')).toHaveLength(
      1,
    );
    expect(icon('CCC-300').dataset.tint).toBe('green');
    expect(icon('DDD-400').dataset.tint).toBe('green');
    act(() => setSignaturePrefs({ colorByGroup: false }));
    expect(root.dataset.color).toBeUndefined();
    expect(icon('BBB-200').tagName).toBe('IMG');
    expect(icon('BBB-200').dataset.tint).toBeUndefined();
    setSignaturePrefs(DEFAULT_SIGNATURE_PREFS);
  });

  it('lists every result the settings show in one table, nothing folded, and marks custom entries', () => {
    render(
      <Section
        signatures={[
          signatureFixture('s1', SYSTEM, 'ABC-123', { group: 'wormhole' }),
          signatureFixture('s2', SYSTEM, 'Tower 3', { custom: true, name: 'Our Raitaru' }),
          signatureFixture('s3', SYSTEM, 'JKL-012', { kind: 'anomaly', group: 'combat', name: 'Sansha Hub' }),
          signatureFixture('s4', SYSTEM, 'MNO-345', {
            kind: 'anomaly',
            group: 'ore',
            name: 'Ordinary Deposit',
          }),
          signatureFixture('s5', SYSTEM, 'PQR-678', { kind: 'other', type: 'Ship · Frigate', name: 'Heron' }),
        ]}
      />,
    );
    // One table, nothing to unfold.
    expect(screen.getAllByRole('table')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /Anomalies/ })).toBeNull();
    const list = () => screen.getByRole('table', { name: 'Signatures' }).textContent;
    for (const id of ['ABC-123', 'JKL-012', 'MNO-345', 'PQR-678']) expect(list()).toContain(id);
    expect(list()).toContain('Tower 3?custom');
    // The signature settings decide what is shown, exactly.
    act(() => setSignaturePrefs({ groups: { combat: false } }));
    expect(list()).not.toContain('JKL-012');
    expect(list()).toContain('MNO-345');
    act(() => setSignaturePrefs({ kinds: { other: false } }));
    expect(list()).not.toContain('PQR-678');
    expect(list()).toContain('MNO-345');
    expect(screen.getByText('2 hidden by filters')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Settings' })).toBeTruthy();
    act(() => setSignaturePrefs(DEFAULT_SIGNATURE_PREFS));
  });
});

describe('connection intel on load', () => {
  /** What the map itself reads (its hover cards): the same query as the section. */
  function MapCards() {
    useMapIntel(MAP_ID);
    return null;
  }

  it('is one request for the map and the signatures, read again when a connection changes', async () => {
    // Requests the previous tests left in flight land first.
    await new Promise((resolve) => setTimeout(resolve, 200));
    let asked = 0;
    server.use(
      http.get(routes.connections.intel.path, () => {
        asked += 1;
        return HttpResponse.json([]);
      }),
    );
    const hole = connectionFixture('c1', SYSTEM, OTHER, { updatedAt: 1_000 });
    const { rerender } = render(
      <>
        <MapCards />
        <Section signatures={[]} connections={new Map([[hole.id, hole]])} />
      </>,
    );
    await waitFor(() => expect(asked).toBe(1));
    const changed = { ...hole, updatedAt: 2_000, timeStatus: 'eol' as const };
    rerender(
      <TooltipProvider>
        <>
          <MapCards />
          <Section signatures={[]} connections={new Map([[hole.id, changed]])} />
        </>
        <Toaster />
      </TooltipProvider>,
    );
    await waitFor(() => expect(asked).toBe(2));
  });
});
