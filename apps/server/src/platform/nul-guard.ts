import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { isMcpPath } from './actor.js';

const MESSAGE = 'Text cannot contain NUL characters';

/**
 * True when a key or string anywhere in a parsed JSON body holds a NUL character, which no text
 * column can store (Postgres refuses it with a driver error). Raw bodies (strings, buffers) are
 * not looked into.
 */
export function containsNul(body: unknown): boolean {
  if (typeof body !== 'object' || body === null || ArrayBuffer.isView(body)) return false;
  const stack: unknown[] = [body];
  while (stack.length > 0) {
    const value = stack.pop();
    if (typeof value === 'string') {
      if (value.includes('\u0000')) return true;
    } else if (Array.isArray(value)) {
      for (const item of value) stack.push(item);
    } else if (typeof value === 'object' && value !== null && !ArrayBuffer.isView(value)) {
      for (const [key, item] of Object.entries(value)) {
        if (key.includes('\u0000')) return true;
        stack.push(item);
      }
    }
  }
  return false;
}

/**
 * Refuses JSON bodies with a NUL character before any route sees them: a 400 (a JSON-RPC error on
 * `/mcp`) instead of a database error deep in a write, whose text must never reach the caller.
 */
export function installNulGuard(app: NestFastifyApplication): void {
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('preValidation', (request, reply, done) => {
      if (!containsNul(request.body)) return done();
      void reply
        .status(400)
        .send(
          isMcpPath(request.url)
            ? { jsonrpc: '2.0', id: null, error: { code: -32602, message: MESSAGE } }
            : { error: { code: 'validation', message: MESSAGE } },
        );
    });
}
