import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import WebSocket from 'ws';
import { describeEachDialect } from '@darkbeacon/db/testing';
import type {
  ConnectionDto,
  MapDto,
  MapShareDto,
  MapSnapshot,
  MeDto,
  PublicLinkDto,
  PublicMapViewDto,
  ServerMessage,
  StreamSnapshotDto,
} from '@darkbeacon/shared';
import { createApp } from '../../app.js';
import { parseEnv } from '../../config/config.js';
import { Browser } from '../../test-support/browser.js';

const C2 = 31000399; // J130256: Alpha's own
const C5 = 31001924; // J130026: on both maps
const C1 = 31000220; // J121158: Bravo's only
const C3 = 31001269; // Bravo's only, added later
const PERIMETER = 30000144; // Bravo's exit to known space

/** Planted on Bravo, the map shared into Alpha: none of it may reach Alpha's public link. */
const CANARY = {
  jointNote: 'CANARY-bravo-note-on-shared-system',
  note: 'CANARY-bravo-note',
  name: 'CANARY-bravo-name',
  sig: 'CANARY-bravo-signature',
  later: 'CANARY-bravo-live-note',
  laterSig: 'CANARY-bravo-live-signature',
};
const canaries = (text: string) => Object.values(CANARY).filter((c) => text.includes(c));

type Client = {
  connect(transport: unknown): Promise<void>;
  close(): Promise<void>;
  callTool(params: { name: string; arguments: Record<string, unknown> }): Promise<unknown>;
  readResource(params: { uri: string }): Promise<{ contents: Array<{ text?: string }> }>;
};

/** Loaded at run time; see mcp.e2e.test.ts for why its types are not imported. */
const CLIENT_PACKAGE: string = '@modelcontextprotocol/client';
const { Client, StreamableHTTPClientTransport } = (await import(CLIENT_PACKAGE)) as {
  Client: new (info: { name: string; version: string }) => Client;
  StreamableHTTPClientTransport: new (url: URL, options?: unknown) => unknown;
};

/**
 * A map that merges another (Bravo shared into Alpha) publishes only its own objects: its members
 * see the merged chain, its public link (page, stream, agents) never anything that came from Bravo.
 */
describeEachDialect('public link of a merged map', (t) => {
  let app: NestFastifyApplication;
  let base: string;
  const clients: Client[] = [];

  beforeEach(async () => {
    const config = {
      ...parseEnv({ NODE_ENV: 'test', PUBLIC_URL: 'http://dbk.test', DEMO_MODE: 'true' }),
      secretKey: 's'.repeat(32),
    };
    app = await createApp(config, { database: t.db, logger: false });
    await app.listen({ port: 0, host: '127.0.0.1' });
    base = `127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    for (const client of clients.splice(0)) await client.close().catch(() => {});
    await app.close();
  });

  const signIn = async (name: string) => {
    const browser = new Browser(base);
    await browser.json<MeDto>('/api/auth/dev', {
      method: 'POST',
      json: { name, character: { name: `${name} Main` } },
    });
    return browser;
  };

  const snapshotOf = async (browser: Browser, mapId: string) =>
    (await browser.json<StreamSnapshotDto>(`/api/streams/${encodeURIComponent(`map:${mapId}`)}/snapshot`))
      .data as MapSnapshot;

  /** Alpha (alice): C2 - C5. Bravo (bob): C5 - C1 - Perimeter, with intel planted, shared into Alpha. */
  const setup = async () => {
    const alice = await signIn('alice');
    const bob = await signIn('bob');

    const alpha = await alice.json<MapDto>('/api/maps', { method: 'POST', json: { name: 'Alpha' } });
    const a = `/api/maps/${alpha.id}`;
    for (const id of [C2, C5])
      await alice.json(`${a}/systems`, { method: 'POST', json: { solarSystemId: id } });
    const own = await alice.json<ConnectionDto>(`${a}/connections`, {
      method: 'POST',
      json: { source: C2, target: C5 },
    });

    const bravo = await bob.json<MapDto>('/api/maps', { method: 'POST', json: { name: 'Bravo' } });
    const b = `/api/maps/${bravo.id}`;
    for (const id of [C5, C1, PERIMETER])
      await bob.json(`${b}/systems`, { method: 'POST', json: { solarSystemId: id } });
    await bob.json(`${b}/connections`, { method: 'POST', json: { source: C5, target: C1 } });
    await bob.json(`${b}/connections`, { method: 'POST', json: { source: C1, target: PERIMETER } });
    // Bravo's copy of the system both maps hold, changed after Alpha's: the merged value is Bravo's.
    await bob.json(`${b}/systems/${C5}`, {
      method: 'PATCH',
      json: { description: CANARY.jointNote, status: 'hostile' },
    });
    await bob.json(`${b}/systems/${C1}`, {
      method: 'PATCH',
      json: { description: CANARY.note, customName: CANARY.name },
    });
    await bob.json(`${b}/systems/${C5}/signatures`, {
      method: 'POST',
      json: { eveId: 'CAN-001', name: CANARY.sig },
    });

    // Bob may open Alpha: a map is offered only to one its admin can see.
    const { account: bobAccount } = await bob.json<MeDto>('/api/accounts/me');
    await alice.json(`${a}/access-rules`, {
      method: 'POST',
      json: { subjectKind: 'account', subjectId: bobAccount.id, role: 'viewer' },
    });
    const offer = await bob.json<MapShareDto>(`${b}/shares`, {
      method: 'POST',
      json: {
        targetSlug: alpha.slug,
        level: 'read',
        scopes: ['topology', 'connectionStatus', 'signatures', 'intel', 'characters', 'labels'],
      },
    });
    await alice.json(`${a}/shares/${offer.id}/accept`, { method: 'POST', json: {} });

    // Alpha's members see the merged chain, Bravo's intel included.
    await vi.waitFor(async () => {
      const merged = await snapshotOf(alice, alpha.id);
      expect(merged.systems!.map((s) => s.solarSystemId).sort()).toEqual([C2, C5, C1, PERIMETER].sort());
      expect(merged.connections).toHaveLength(3);
      expect(JSON.stringify(merged)).toContain(CANARY.jointNote);
      expect(JSON.stringify(merged)).toContain(CANARY.sig);
    });

    const link = await alice.json<PublicLinkDto>(`${a}/public-link`, {
      method: 'PATCH',
      json: {
        enabled: true,
        slug: 'alpha-public',
        // Everything a link can show: still nothing of Bravo's.
        scopes: ['topology', 'connectionStatus', 'signatures', 'intel', 'characters', 'labels'],
        mcpMode: 'public',
      },
    });
    return { alice, bob, alpha, bravo, a, b, own, link };
  };

  const publicView = async (id: string) => {
    const response = await fetch(`http://${base}/api/public/maps/${id}`);
    expect(response.status).toBe(200);
    const body = await response.text();
    return { body, view: JSON.parse(body) as PublicMapViewDto };
  };

  it('shows the map’s own objects only, while its members see the merged chain', async () => {
    const { alice, alpha, own, link } = await setup();
    const { body, view } = await publicView(link.token!);

    expect(view.snapshot.systems.map((s) => s.solarSystemId).sort()).toEqual([C2, C5].sort());
    // Only Alpha's own connection: not Bravo's from the shared system C5 on to C1.
    expect(view.snapshot.connections.map((c) => [c.source, c.target].sort())).toEqual([[C2, C5].sort()]);
    expect(view.snapshot.connections[0]!.id).toBe(own.id);
    // The shared system shows Alpha's own copy, not Bravo's newer note and status.
    expect(view.snapshot.systems.find((s) => s.solarSystemId === C5)).toMatchObject({
      description: '',
      status: 'unknown',
    });
    expect(view.snapshot.signatures).toEqual([]);
    expect(view.snapshot.exits?.some((e) => e.solarSystemId === PERIMETER)).toBe(false);
    expect(canaries(body)).toEqual([]);
    for (const id of [C1, PERIMETER]) expect(body).not.toContain(String(id));
    expect(body).not.toContain('Bravo');
    expect(body).not.toContain('provenance');
    expect(view.universe.map((u) => u.id).sort()).toEqual([C2, C5].sort());

    // The members' view is unchanged by the link: still merged.
    const merged = await snapshotOf(alice, alpha.id);
    expect(merged.systems!.map((s) => s.solarSystemId)).toContain(C1);
    expect(merged.exits?.some((e) => e.solarSystemId === PERIMETER)).toBe(true);
  });

  it('sends public viewers nothing live of what the shared map changes', async () => {
    const { alice, alpha, a, b, bob, link } = await setup();
    const { view } = await publicView(link.token!);

    const socket = new WebSocket(`ws://${base}/ws`, { headers: { origin: 'http://dbk.test' } });
    const messages: ServerMessage[] = [];
    socket.on('message', (data) => messages.push(JSON.parse(String(data)) as ServerMessage));
    await new Promise((resolve, reject) => socket.once('open', resolve).once('error', reject));
    socket.send(JSON.stringify({ op: 'subscribe', stream: view.stream, sinceSeq: view.seq }));
    await vi.waitFor(() => expect(messages.some((x) => x.op === 'subscribed')).toBe(true));

    // Bravo grows and writes more intel; Alpha's members get all of it merged.
    await bob.json(`${b}/systems`, { method: 'POST', json: { solarSystemId: C3 } });
    await bob.json(`${b}/connections`, { method: 'POST', json: { source: C1, target: C3 } });
    await bob.json(`${b}/connections`, { method: 'POST', json: { source: C5, target: C3 } });
    await bob.json(`${b}/systems/${C5}`, { method: 'PATCH', json: { description: CANARY.later } });
    await bob.json(`${b}/systems/${C5}/signatures`, {
      method: 'POST',
      json: { eveId: 'CAN-002', name: CANARY.laterSig },
    });
    await vi.waitFor(async () => {
      const merged = await snapshotOf(alice, alpha.id);
      expect(merged.systems!.map((s) => s.solarSystemId)).toContain(C3);
      expect(JSON.stringify(merged)).toContain(CANARY.laterSig);
    });
    // Then Alpha changes its own system (through its merged view): that reaches the public page.
    const changed = await alice.request(`${a}/systems/${C2}`, {
      method: 'PATCH',
      json: { status: 'friendly' },
    });
    expect(changed.status).toBeLessThan(300);
    await vi.waitFor(() =>
      expect(
        messages.some(
          (x) =>
            x.op === 'event' &&
            x.event.type === 'system.updated' &&
            (x.event.data as { solarSystemId: number; status: string }).solarSystemId === C2 &&
            (x.event.data as { status: string }).status === 'friendly',
        ),
      ).toBe(true),
    );

    const events = messages.flatMap((x) => (x.op === 'event' ? [x.event] : []));
    const text = JSON.stringify(messages);
    expect(canaries(text)).toEqual([]);
    for (const id of [C1, C3, PERIMETER]) expect(text).not.toContain(String(id));
    expect(text).not.toContain('provenance');
    // Every object event is about Alpha's own systems.
    for (const event of events.filter((e) => /^(system|connection|signature)\./.test(e.type))) {
      const data = event.data as { solarSystemId?: number; source?: number; target?: number };
      for (const id of [data.solarSystemId, data.source, data.target].filter((x) => x !== undefined))
        expect([C2, C5]).toContain(id);
    }
    socket.close();
  });

  it('gives anonymous agents the same own objects, in tools and the snapshot export', async () => {
    const { alice, link } = await setup();
    await alice.json('/api/admin/settings', { method: 'PATCH', json: { mcpMode: 'public' } });
    const client = new Client({ name: 'darkbeacon-test', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://${base}/mcp`)));
    clients.push(client);

    const map = (await client.callTool({ name: 'get_map', arguments: { map: link.slug! } })) as {
      content: Array<{ text?: string }>;
    };
    const summary = map.content.map((c) => c.text ?? '').join('\n');
    expect(summary).toContain('J130256');
    expect(summary).not.toContain('J121158');
    expect(summary).not.toContain('Perimeter');
    expect(canaries(summary)).toEqual([]);

    const exported = await client.readResource({ uri: `darkbeacon://maps/${link.slug!}/snapshot` });
    const json = exported.contents.map((c) => c.text ?? '').join('\n');
    expect(json).toContain(String(C2));
    expect(json).not.toContain(String(C1));
    expect(json).not.toContain('J121158');
    expect(canaries(json)).toEqual([]);

    // Routes run over the map's own chain: nothing through Bravo's holes.
    const route = (await client.callTool({
      name: 'find_route',
      arguments: { map: link.slug!, from: 'J130256', to: 'Perimeter' },
    })) as { content: Array<{ text?: string }> };
    const routeText = route.content.map((c) => c.text ?? '').join('\n');
    expect(routeText).not.toContain('J121158');
  });
});
