// @vitest-environment jsdom
import { Activity, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw/http';
import { ReactFlowProvider } from '@xyflow/react';
import { routes, type UniverseSystemDto } from '@darkbeacon/shared';
import { META, UNIVERSE } from '../jump/fixtures.test-support';
import { mapPermissions } from '../lib/roles';
import { JumpPage } from '../screens/JumpPage';
import { connectionFixture, MAP_ID, meFixture, systemFixture } from '../test/fixtures';
import { installFlowMocks, renderWithProviders, setupMockServer } from '../test/setup';
import { ToastProvider, TooltipProvider } from '../ui';
import { MapCanvas, systemAtRelease } from './MapCanvas';
import { emptyMapState, type MapState } from './mapState';

installFlowMocks();
// jsdom has no canvas: the jump planner's star map draws nothing.
HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext'];
const server = setupMockServer(
  http.get(routes.accounts.me.path, () => HttpResponse.json(meFixture())),
  http.get(routes.maps.getPreferences.path, () =>
    HttpResponse.json({ viewport: null, bookmarkTemplate: null, bookmarkOrder: null, updatedAt: 0 }),
  ),
  http.get(routes.jumps.universe.path, () => HttpResponse.json(UNIVERSE)),
  // Not what these tests are about: the canvas works without them.
  ...[
    routes.auth.providers.path,
    routes.intel.map.path,
    routes.intel.standings.path,
    routes.jumps.pilot.path,
  ].map((path) => http.get(path, () => new HttpResponse(null, { status: 404 }))),
);

const universe = new Map<number, UniverseSystemDto>(
  [31000001, 31000002].map((id) => [
    id,
    {
      id,
      name: `J${id}`,
      regionName: 'A-R00001',
      constellationName: 'A-C00001',
      security: -0.99,
      whClass: 3,
      statics: [],
      effect: null,
    },
  ]),
);

function chain(): MapState {
  const state = emptyMapState();
  state.systems = new Map([
    [31000001, systemFixture(31000001, { status: 'home' })],
    [31000002, systemFixture(31000002, { position: { x: 360, y: 0 } })],
  ]);
  state.connections = new Map([['c1', connectionFixture('c1', 31000001, 31000002)]]);
  return state;
}

describe('MapCanvas read-only (public view)', () => {
  it('shows the chain without edit controls, menus, account or preferences', async () => {
    const requests: string[] = [];
    server.events.on('request:start', ({ request }) => void requests.push(new URL(request.url).pathname));
    const onMenu = vi.fn();
    const store = { moveSystems: vi.fn(), addConnection: vi.fn() };
    const { container } = renderWithProviders(
      <TooltipProvider>
        <ToastProvider>
          <ReactFlowProvider>
            <div style={{ width: 800, height: 600 }}>
              <MapCanvas
                mapId={MAP_ID}
                state={chain()}
                loaded
                labels={[]}
                systemLabels={[]}
                universe={universe}
                can={mapPermissions('viewer')}
                store={store}
                onSelect={() => {}}
                focus={null}
                onMenu={onMenu}
                readOnly
              />
            </div>
          </ReactFlowProvider>
        </ToastProvider>
      </TooltipProvider>,
    );

    await waitFor(() => expect(container.querySelectorAll('.react-flow__node')).toHaveLength(2));
    // Viewing tools stay; what needs an account goes.
    expect(screen.getByRole('button', { name: 'Fit chain (F)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Show the legend (L)' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Center on me (C)' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Bookmark labels' })).toBeNull();
    // Nothing drags or connects, and right-clicks open nothing.
    const nodes = [...container.querySelectorAll('.react-flow__node')];
    expect(nodes.some((n) => n.classList.contains('draggable'))).toBe(false);
    expect(container.querySelector('.react-flow__handle.connectable')).toBeNull();
    fireEvent.contextMenu(nodes[0]!);
    fireEvent.contextMenu(container.querySelector('.react-flow__pane')!);
    fireEvent.keyDown(window, { key: 'c' });
    expect(onMenu).not.toHaveBeenCalled();
    expect(store.moveSystems).not.toHaveBeenCalled();
    // Neither the account nor the viewer's saved view is asked for.
    expect(requests.filter((p) => p !== '/api/themes')).toEqual([]);
  });
});

/** A chain where real ones are: thousands of pixels away from the origin. */
function farChain(): MapState {
  const state = chain();
  state.systems = new Map(
    [...state.systems].map(([id, s]) => [
      id,
      { ...s, position: { x: s.position.x + 6000, y: s.position.y + 4000 } },
    ]),
  );
  return state;
}

function SignedInMap() {
  return (
    <div style={{ width: 800, height: 600 }}>
      <MapCanvas
        mapId={MAP_ID}
        state={farChain()}
        loaded
        labels={[]}
        systemLabels={[]}
        universe={universe}
        can={mapPermissions('member')}
        store={{ moveSystems: vi.fn(), addConnection: vi.fn() }}
        onSelect={() => {}}
        focus={null}
        onMenu={() => {}}
      />
    </div>
  );
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <TooltipProvider>
      <ToastProvider>{children}</ToastProvider>
    </TooltipProvider>
  );
}

const viewOf = (container: HTMLElement) =>
  container.querySelector<HTMLElement>('.react-flow__viewport')?.style.transform ?? null;

describe('MapCanvas after the jump planner', () => {
  // Next.js keeps a route the viewer left mounted but hidden (React Activity) and shows it again on
  // the way back; React Flow resets its view meanwhile. The map came back at the origin: empty.
  it('shows the chain again when the map was hidden for the jump planner and shown again', async () => {
    const page = (route: 'map' | 'jump') => (
      <Frame>
        <Activity mode={route === 'map' ? 'visible' : 'hidden'}>
          <ReactFlowProvider>
            <SignedInMap />
          </ReactFlowProvider>
        </Activity>
        {route === 'jump' && <JumpPage meta={META} />}
      </Frame>
    );
    const { container, rerender } = renderWithProviders(page('map'));
    await waitFor(() => expect(container.querySelectorAll('.react-flow__node')).toHaveLength(2));
    await waitFor(() => expect(viewOf(container)).not.toMatch(/^translate\(0px, ?0px\)/));
    const opened = viewOf(container);

    rerender(page('jump'));
    expect(await screen.findByRole('img', { name: /Star map of known space/ })).toBeTruthy();

    rerender(page('map'));
    await waitFor(() => expect(container.querySelectorAll('.react-flow__node')).toHaveLength(2));
    await waitFor(() => expect(viewOf(container)).toBe(opened));
  });

  it('opens on the chain again when the map was unmounted for the jump planner and mounted again', async () => {
    const page = (route: 'map' | 'jump') => (
      <Frame>
        {route === 'map' ? (
          <ReactFlowProvider>
            <SignedInMap />
          </ReactFlowProvider>
        ) : (
          <JumpPage meta={META} />
        )}
      </Frame>
    );
    const { container, rerender } = renderWithProviders(page('map'));
    await waitFor(() => expect(container.querySelectorAll('.react-flow__node')).toHaveLength(2));
    await waitFor(() => expect(viewOf(container)).not.toMatch(/^translate\(0px, ?0px\)/));
    const opened = viewOf(container);

    rerender(page('jump'));
    expect(await screen.findByRole('img', { name: /Star map of known space/ })).toBeTruthy();
    expect(container.querySelector('.react-flow')).toBeNull();

    rerender(page('map'));
    await waitFor(() => expect(container.querySelectorAll('.react-flow__node')).toHaveLength(2));
    await waitFor(() => expect(viewOf(container)).toBe(opened));
  });
});

describe('MapCanvas first view under widget windows', () => {
  const opened = async (props: { coveredLeft?: number; coveredRight?: number; coverReady?: boolean }) => {
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 1200,
      bottom: 800,
      width: 1200,
      height: 800,
      toJSON: () => ({}),
    } as DOMRect);
    const map = (ready: boolean) => (
      <Frame>
        <ReactFlowProvider>
          <div style={{ width: 1200, height: 800 }}>
            <MapCanvas
              mapId={MAP_ID}
              state={chain()}
              loaded
              labels={[]}
              systemLabels={[]}
              universe={universe}
              can={mapPermissions('member')}
              store={{ moveSystems: vi.fn(), addConnection: vi.fn() }}
              onSelect={() => {}}
              focus={null}
              onMenu={() => {}}
              coveredLeft={props.coveredLeft}
              coveredRight={props.coveredRight}
              coverReady={ready}
            />
          </div>
        </ReactFlowProvider>
      </Frame>
    );
    const { container, rerender, unmount } = renderWithProviders(map(props.coverReady ?? true));
    await waitFor(() => expect(container.querySelectorAll('.react-flow__node')).toHaveLength(2));
    if (props.coverReady === false) {
      // Not before the windows are measured: it would centre on the whole canvas.
      await new Promise((r) => setTimeout(r, 50));
      expect(viewOf(container)).toMatch(/^translate\(0px(, ?0px)?\)/);
      rerender(map(true));
    }
    await waitFor(() => expect(viewOf(container)).not.toMatch(/^translate\(0px(, ?0px)?\)/));
    const x = Number(/translate\((-?[\d.]+)px/.exec(viewOf(container)!)![1]);
    unmount();
    rect.mockRestore();
    return x;
  };

  it('centres the chain on what the windows leave free, once they are measured', async () => {
    const free = await opened({});
    // Windows on the left move the middle right by half their width, on the right left by half.
    expect(await opened({ coveredLeft: 400, coverReady: false })).toBeCloseTo(free + 200, 0);
    expect(await opened({ coveredRight: 400 })).toBeCloseTo(free - 200, 0);
  });
});

describe('MapCanvas drawing a connection', () => {
  /** Draws from the right dot of J31000001 and lets go on what `dropOn` picks. */
  const draw = async (dropOn: (node: (id: number) => HTMLElement) => Element) => {
    const store = { moveSystems: vi.fn(), addConnection: vi.fn() };
    const { container, unmount } = renderWithProviders(
      <Frame>
        <ReactFlowProvider>
          <div style={{ width: 800, height: 600 }}>
            <MapCanvas
              mapId={MAP_ID}
              state={chain()}
              loaded
              labels={[]}
              systemLabels={[]}
              universe={universe}
              can={mapPermissions('member')}
              store={store}
              onSelect={() => {}}
              focus={null}
              onMenu={() => {}}
            />
          </div>
        </ReactFlowProvider>
      </Frame>,
    );
    const node = (id: number) => container.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)!;
    await waitFor(() => expect(node(31000002)?.style.visibility).toBe('visible'));
    const dot = node(31000001).querySelector('.react-flow__handle[data-handleid="right"]')!;
    const drop = dropOn(node);
    // jsdom lays nothing out: what is under the pointer is said here, the dot first, then the drop.
    const elementFromPoint = document.elementFromPoint;
    document.elementFromPoint = (x: number) => (x === 1 ? dot : drop);
    try {
      fireEvent.mouseDown(dot, { button: 0, clientX: 1, clientY: 1 });
      fireEvent.mouseMove(document, { clientX: 4000, clientY: 4000 });
      fireEvent.mouseUp(document, { clientX: 4000, clientY: 4000 });
    } finally {
      document.elementFromPoint = elementFromPoint;
      unmount();
    }
    return store.addConnection;
  };

  it('links two systems when let go anywhere on the other system, not only on its dot', async () => {
    const add = await draw((node) => within(node(31000002)).getByText('J31000002'));
    expect(add).toHaveBeenCalledOnce();
    expect(add).toHaveBeenCalledWith(31000001, 31000002);
  });

  it('links once when let go on a dot of the other system, as before', async () => {
    const add = await draw((node) =>
      node(31000002).querySelector('.react-flow__handle[data-handleid="left"]')!,
    );
    expect(add).toHaveBeenCalledOnce();
    expect(add).toHaveBeenCalledWith(31000001, 31000002);
  });

  it('links a dot tapped, then anywhere on the other system tapped', async () => {
    const store = { moveSystems: vi.fn(), addConnection: vi.fn() };
    const { container } = renderWithProviders(
      <Frame>
        <ReactFlowProvider>
          <div style={{ width: 800, height: 600 }}>
            <MapCanvas
              mapId={MAP_ID}
              state={chain()}
              loaded
              labels={[]}
              systemLabels={[]}
              universe={universe}
              can={mapPermissions('member')}
              store={store}
              onSelect={() => {}}
              focus={null}
              onMenu={() => {}}
            />
          </div>
        </ReactFlowProvider>
      </Frame>,
    );
    const node = (id: number) => container.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)!;
    await waitFor(() => expect(node(31000002)?.style.visibility).toBe('visible'));
    fireEvent.click(node(31000001).querySelector('.react-flow__handle[data-handleid="right"]')!);
    expect(store.addConnection).not.toHaveBeenCalled();
    fireEvent.click(within(node(31000002)).getByText('J31000002'));
    expect(store.addConnection).toHaveBeenCalledOnce();
    expect(store.addConnection).toHaveBeenCalledWith(31000001, 31000002);
    // The tap linked: the next tap on a system is an ordinary one.
    fireEvent.click(within(node(31000001)).getByText('J31000001'));
    expect(store.addConnection).toHaveBeenCalledOnce();
  });

  it('links nothing when let go on the same system or on the empty canvas', async () => {
    expect(await draw((node) => within(node(31000001)).getByText('J31000001'))).not.toHaveBeenCalled();
    expect(
      await draw((node) => node(31000001).closest('.react-flow')!.querySelector('.react-flow__pane')!),
    ).not.toHaveBeenCalled();
  });
});

describe('systemAtRelease', () => {
  it('finds the system under a finger let go anywhere on its box, and nothing beside it', () => {
    const node = document.createElement('div');
    node.className = 'react-flow__node';
    node.dataset.id = '31000002';
    const name = node.appendChild(document.createElement('span'));
    const elementFromPoint = vi.fn((): Element => name);
    const touch = { changedTouches: [{ clientX: 30, clientY: 40 }] } as unknown as TouchEvent;
    expect(systemAtRelease(touch, { elementFromPoint } as unknown as Document)).toBe('31000002');
    expect(elementFromPoint).toHaveBeenCalledWith(30, 40);
    elementFromPoint.mockReturnValue(document.createElement('div'));
    expect(systemAtRelease(touch, { elementFromPoint } as unknown as Document)).toBeNull();
  });
});
