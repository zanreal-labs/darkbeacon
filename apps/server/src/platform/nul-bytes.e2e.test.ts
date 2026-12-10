import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { describeEachDialect } from '@darkbeacon/db/testing';
import { startTestApp, type TestApp } from '../test-support/test-app.js';

describeEachDialect('a NUL byte in the URL', (t) => {
  let s: TestApp;

  beforeEach(async () => {
    s = await startTestApp(t.db);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await s.close();
  });

  // Postgres refuses 0x00 in text ("invalid byte sequence for encoding UTF8"), which left as a
  // 500 and a stack trace in the error log, anonymously and as often as the limiter allowed.
  it('is a 400 before any route or query runs, and logs no error', async () => {
    const logged = vi.spyOn(Logger.prototype, 'error');
    const requests: Array<[path: string, user: string | null]> = [
      ['/api/public/maps/%00', null],
      ['/api/v1/public/maps/%00', null],
      ['/api/public/jumps/x%00y', null],
      ['/api/maps/x%00', 'alice'],
      ['/api/maps/x%00/export', 'alice'],
      ['/api/streams/map:%00/snapshot', 'alice'],
      ['/api/maps?search=%00', 'alice'],
    ];
    for (const [path, user] of requests) {
      const response = await s.call('GET', path, user);
      expect({ path, status: response.status, body: response.body }).toEqual({
        path,
        status: 400,
        body: { error: { code: 'bad_request', message: 'Invalid request' } },
      });
    }
    expect(logged).not.toHaveBeenCalled();
  });

  it('leaves other escapes alone', async () => {
    expect((await s.call('GET', '/api/public/maps/%2500', null)).status).toBe(404);
    expect((await s.call('GET', '/api/health', null)).status).toBe(200);
  });
});
