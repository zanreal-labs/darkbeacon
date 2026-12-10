import type { IncomingMessage } from 'node:http';
import type { Socket } from 'node:net';
import { Inject, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { WebSocketGateway, type OnGatewayConnection, type OnGatewayDisconnect } from '@nestjs/websockets';
import type { WebSocket } from 'ws';
import type { AppConfig } from '../config/config.js';
import { asAdminReader, ForbiddenError, type Actor } from '@darkbeacon/core';
import { RESTORED_CLOSE_CODE } from '@darkbeacon/shared';
import {
  ActorResolverRegistry,
  bearerToken,
  sameOrigin as sameRequestOrigin,
  type RequestLike,
} from '../platform/actor.js';
import { clientAddress, isLoopback } from '../platform/client-address.js';
import { MaintenanceMode } from '../platform/maintenance.js';
import { LIMITS, RateLimiter } from '../platform/rate-limiter.js';
import { APP_CONFIG } from '../platform/tokens.js';
import { RealtimeHub, type HubConnection } from './realtime.hub.js';

const HEARTBEAT_MS = 30_000;
/** Client frames are small JSON commands; anything bigger is refused by `ws` (close 1009). */
export const MAX_FRAME_BYTES = 64 * 1024;
/** Close code for a refused origin or an ended session (policy violation). */
const POLICY_VIOLATION = 1008;
/** Close code for "try again later" (maintenance, too many sockets or messages). */
const TRY_AGAIN_LATER = 1013;

/**
 * Open sockets per client address (loopback not counted): a browser holds one per tab, the native
 * apps one each, so a household or an office stays well below. Client messages per socket: a
 * token bucket of `framesPerSecond` with bursts up to `frameBurst` (the subscribes and presence
 * joins sent at once after a reconnect); presence goes out at most `PRESENCE_HZ` (15) a second.
 * Over either, the socket is closed with 1013 and the client reconnects after its back-off.
 */
export const WS_LIMITS = { perAddress: 50, framesPerSecond: 50, frameBurst: 200 } as const;

/**
 * The `/ws` transport: one hub connection per socket, plus ping/pong liveness checks.
 *
 * No permessage-deflate: browsers then compress every frame they send, and inflating 150
 * cursors at 15 Hz each (zlib on libuv's thread pool, in order per socket) cost more than a
 * fifth of the server's CPU in load tests and held back the session hashing that shares the
 * pool. Snapshots, the only big frames, come over HTTP with the page (gzip) and are replayed
 * from there; a socket gets one only after a long disconnect.
 */
@WebSocketGateway({ path: '/ws', maxPayload: MAX_FRAME_BYTES, perMessageDeflate: false })
export class RealtimeGateway
  implements OnGatewayConnection, OnGatewayDisconnect, OnModuleInit, OnModuleDestroy
{
  private readonly sockets = new Map<
    WebSocket,
    { hub: HubConnection; alive: boolean; address: string | null; frames: { tokens: number; at: number } }
  >();
  /** Open sockets per counted client address. */
  private readonly perAddress = new Map<string, number>();
  private readonly heartbeat = setInterval(() => this.checkLiveness(), HEARTBEAT_MS).unref();
  private readonly publicOrigin: string;

  constructor(
    @Inject(RealtimeHub) private readonly hub: RealtimeHub,
    @Inject(ActorResolverRegistry) private readonly actors: ActorResolverRegistry,
    @Inject(APP_CONFIG) config: AppConfig,
    @Inject(MaintenanceMode) private readonly maintenance: MaintenanceMode,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
  ) {
    this.publicOrigin = new URL(config.publicUrl).origin;
  }

  onModuleInit(): void {
    // After a restore the seqs a client holds belong to the old database: it must start over.
    this.maintenance.register({
      name: 'realtime',
      resume: (restored) => {
        if (restored) this.closeAll(RESTORED_CLOSE_CODE, 'Database restored');
      },
    });
  }

  /** Closes every socket; clients reconnect on their own. */
  closeAll(code: number, reason: string): void {
    for (const socket of this.sockets.keys()) socket.close(code, reason);
  }

  handleConnection(socket: WebSocket, request: IncomingMessage): void {
    // The socket authenticates with the session cookie, so a page on another origin
    // (even a sibling subdomain, which SameSite lets through) must not open one.
    if (!sameOrigin(request, this.publicOrigin)) {
      socket.close(POLICY_VIOLATION, 'Origin not allowed');
      return;
    }
    if (this.maintenance.active) {
      socket.close(TRY_AGAIN_LATER, 'Restoring a backup');
      return;
    }
    const ip = clientAddress(request.socket.remoteAddress, request.headers['x-forwarded-for']);
    const address = ip && !isLoopback(ip) ? ip : null;
    if (address && (this.perAddress.get(address) ?? 0) >= WS_LIMITS.perAddress) {
      socket.close(TRY_AGAIN_LATER, 'Too many connections from this address');
      return;
    }
    const like: RequestLike = { headers: request.headers, ip, url: '/ws' };
    // Invalid bearer tokens count against the address as on HTTP, SSE and MCP (brute force).
    const failures = `auth-failures:${ip ?? 'unknown'}`;
    const token = bearerToken(like);
    if (token && this.limiter.exhausted(failures, LIMITS.authFailures)) {
      socket.close(POLICY_VIOLATION, 'Too many invalid API keys from this address; try again later');
      return;
    }
    let counted = false;
    const resolve = (): Promise<Actor | null> =>
      token
        ? this.actors.verifyBearer(token, like).then(
            (r) => r.actor,
            (error: unknown) => {
              // The API switch is off: not a wrong token, so not counted (as on HTTP).
              if (!counted && !(error instanceof ForbiddenError)) {
                counted = true;
                this.limiter.take(failures, LIMITS.authFailures);
              }
              return null;
            },
          )
        : this.actors.session(like);
    const flush = coalesceWrites(socket);
    const hub = this.hub.connect(
      // The socket only follows streams (reads); the one thing it sends, presence, is checked
      // per stream (`mayPublish`), so an admin's session reads as an admin here.
      () => resolve().then(asAdminReader),
      (message, text) => {
        if (socket.readyState !== socket.OPEN) return;
        flush();
        socket.send(text ?? JSON.stringify(message));
      },
      () => socket.close(POLICY_VIOLATION, 'Signed out'),
      { ip },
    );
    const entry = {
      hub,
      alive: true,
      address,
      frames: { tokens: WS_LIMITS.frameBurst, at: Date.now() },
    };
    this.sockets.set(socket, entry);
    if (address) this.perAddress.set(address, (this.perAddress.get(address) ?? 0) + 1);
    socket.on('pong', () => (entry.alive = true));
    socket.on('message', (data, isBinary) => {
      if (socket.readyState !== socket.OPEN) return;
      if (!takeFrame(entry.frames, Date.now())) {
        socket.close(TRY_AGAIN_LATER, 'Too many messages; slow down');
        return;
      }
      if (!isBinary) hub.receive(data.toString());
    });
  }

  handleDisconnect(socket: WebSocket): void {
    const entry = this.sockets.get(socket);
    if (!entry) return;
    entry.hub.close();
    this.sockets.delete(socket);
    if (entry.address) {
      const open = (this.perAddress.get(entry.address) ?? 1) - 1;
      if (open > 0) this.perAddress.set(entry.address, open);
      else this.perAddress.delete(entry.address);
    }
  }

  onModuleDestroy(): void {
    clearInterval(this.heartbeat);
    this.hub.close();
  }

  private checkLiveness(): void {
    for (const [socket, entry] of this.sockets) {
      if (!entry.alive) {
        socket.terminate();
        continue;
      }
      entry.alive = false;
      socket.ping();
    }
  }
}

/** Takes one message from a socket's bucket (`WS_LIMITS`); false when it has none left. */
export function takeFrame(bucket: { tokens: number; at: number }, now: number): boolean {
  bucket.tokens = Math.min(
    WS_LIMITS.frameBurst,
    bucket.tokens + ((now - bucket.at) / 1000) * WS_LIMITS.framesPerSecond,
  );
  bucket.at = now;
  if (bucket.tokens < 1) return false;
  bucket.tokens -= 1;
  return true;
}

/**
 * Browsers always send Origin on a WebSocket upgrade. It must be the instance's public origin,
 * as for HTTP (`sameOrigin` of the actor guard). Clients without an Origin header are not
 * browsers, so no cookie can be abused through them.
 */
export function sameOrigin(request: IncomingMessage, publicOrigin: string): boolean {
  return sameRequestOrigin(request.headers, publicOrigin);
}

/**
 * Frames sent to one socket in the same turn of the event loop (an event and the presence flush,
 * a 200-line signature paste) leave in one write instead of one system call each: the TCP
 * socket is corked at the first frame and uncorked once the turn is over. Returns what to call
 * before each send.
 */
export function coalesceWrites(socket: WebSocket): () => void {
  // ws keeps its TCP socket as `_socket`; without one (a test double) frames go out one by one.
  const tcp = (socket as unknown as { _socket?: Pick<Socket, 'cork' | 'uncork'> })._socket;
  let corked = false;
  return () => {
    if (!tcp || corked) return;
    corked = true;
    tcp.cork();
    setImmediate(() => {
      corked = false;
      tcp.uncork();
    });
  };
}
