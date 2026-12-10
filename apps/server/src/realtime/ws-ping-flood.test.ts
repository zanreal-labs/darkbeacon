import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { connect, type AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import type * as Ws from 'ws';
import type { WebSocketServer as WsServer } from 'ws';

// GHSA-37g9-w4hg-h9qr: before ws 8.23.0 a peer that sent Pings and stopped reading made the
// server queue an automatic Pong for each one until the process ran out of memory. /ws takes
// such a peer without signing in, so every copy of `ws` the server runs must cut it off: the
// one @nestjs/platform-ws serves /ws with, and the one the server imports itself (the
// Wanderer session client).
const fromServer = createRequire(import.meta.url);
const fromNestWs = createRequire(fromServer.resolve('@nestjs/platform-ws'));
const copies = {
  'ws (apps/server)': fromServer('ws') as typeof Ws,
  'ws (@nestjs/platform-ws, serves /ws)': fromNestWs('ws') as typeof Ws,
};

/** Far more than the few hundred KB a patched server takes before it cuts the peer off. */
const FLOOD_CAP = 16 * 1024 * 1024;

/** Floods Pings at the server without reading a byte back; true when the server dropped us. */
async function pingFlood(server: WsServer): Promise<boolean> {
  const { port } = server.address() as AddressInfo;
  const serverClosed = new Promise<void>((resolve) =>
    server.on('connection', (ws) => ws.on('close', () => resolve())),
  );
  const socket = connect(port, '127.0.0.1');
  socket.on('error', () => {});
  await once(socket, 'connect');
  socket.write(
    'GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
      `Sec-WebSocket-Key: ${randomBytes(16).toString('base64')}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
  );
  await once(socket, 'data');
  socket.pause();
  // A masked Ping with the largest control payload (125 bytes); a zero mask keeps it as is.
  const ping = Buffer.concat([Buffer.from([0x89, 0x80 | 125, 0, 0, 0, 0]), Buffer.alloc(125)]);
  const batch = Buffer.concat(Array.from({ length: 1000 }, () => ping));
  let dropped = false;
  void serverClosed.then(() => (dropped = true));
  let sent = 0;
  while (!dropped && !socket.destroyed && sent < FLOOD_CAP) {
    sent += batch.length;
    if (!socket.write(batch)) {
      // A dropped peer sees ECONNRESET here; that ends the loop like a close does.
      await Promise.race([
        new Promise((resolve) => {
          socket.once('drain', resolve);
          socket.once('close', resolve);
        }),
        serverClosed,
      ]);
    } else {
      await new Promise((resolve) => setImmediate(resolve));
    }
  }
  // Let the server's close event land if the socket went down in the last write.
  await Promise.race([serverClosed, new Promise((resolve) => setTimeout(resolve, 200))]);
  socket.destroy();
  return dropped;
}

describe('ws ping flood (GHSA-37g9-w4hg-h9qr)', () => {
  for (const [name, ws] of Object.entries(copies)) {
    it(`${name} cuts off a peer that sends Pings and never reads the Pongs`, async () => {
      const server = new ws.WebSocketServer({ port: 0, host: '127.0.0.1' });
      await once(server, 'listening');
      try {
        expect(await pingFlood(server)).toBe(true);
      } finally {
        for (const client of server.clients) client.terminate();
        server.close();
      }
    });
  }
});
