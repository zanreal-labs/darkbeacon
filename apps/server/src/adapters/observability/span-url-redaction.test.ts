import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SpanKind } from '@opentelemetry/api';
import { UndiciInstrumentation } from '@opentelemetry/instrumentation-undici';
import { InMemorySpanExporter, TracerProvider } from '@opentelemetry/sdk-trace';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { traceProcessors } from './otel-sdk.js';

// With an OTLP traces exporter on, spans carried URLs as they were: a Discord webhook's token,
// a Web Push endpoint, a map webhook URL, a public link's token, the OAuth code and state.
describe('trace export, URLs in spans', () => {
  const exporter = new InMemorySpanExporter();
  const provider = new TracerProvider({ spanProcessors: traceProcessors(exporter, false) });
  const tracer = provider.getTracer('test');
  const exported = () => exporter.getFinishedSpans().map((span) => span.attributes);

  afterEach(() => exporter.reset());

  describe('a call out', () => {
    let server: Server;
    let origin: string;
    const undici = new UndiciInstrumentation();

    beforeAll(async () => {
      server = createServer((_request, response) => response.end('{}'));
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      undici.setTracerProvider(provider);
      undici.enable();
    });
    afterAll(async () => {
      undici.disable();
      await new Promise((resolve) => server.close(resolve));
    });

    it('keeps only the origin of a webhook URL (fetch, as discord-notify delivers)', async () => {
      await (await fetch(`${origin}/api/webhooks/1234567890/WEBHOOK-TOKEN?wait=true`)).text();
      await provider.forceFlush();
      const [span] = exported();
      expect(span).toBeDefined();
      expect(JSON.stringify(span)).not.toMatch(/WEBHOOK-TOKEN|1234567890|wait=true/);
      expect(span!['url.full']).toMatch(new RegExp(`^${origin}/… \\([0-9a-f]{6}\\)$`));
      expect(span!['server.address']).toBe('127.0.0.1');
    });
  });

  it('keeps a served path without a public link token, the OAuth code or the query', async () => {
    const served = {
      '/p/PUBLIC-TOKEN': '/p/:token',
      '/j/JUMP-TOKEN?x=1': '/j/:token',
      '/api/public/maps/PUBLIC-TOKEN': '/api/public/maps/:token',
      '/api/v1/public/maps/PUBLIC-TOKEN/intel': '/api/v1/public/maps/:token/intel',
      '/api/public/jumps/JUMP-TOKEN': '/api/public/jumps/:token',
      '/api/public/jumps/universe': '/api/public/jumps/universe',
      '/api/auth/eve/callback?code=OAUTH-CODE&state=OAUTH-STATE': '/api/auth/eve/callback',
      '/login?invite=INVITE-TOKEN': '/login',
      '/api/maps/42/systems': '/api/maps/42/systems',
    };
    for (const [path, kind] of Object.entries(served).flatMap(([p]) => [
      [p, SpanKind.SERVER] as const,
      [p, SpanKind.INTERNAL] as const,
    ])) {
      tracer
        .startSpan('GET', {
          kind,
          attributes: {
            'url.full': `https://dbk.test${path}`,
            'url.path': path,
            'url.query': path.split('?')[1] ?? '',
          },
        })
        .end();
    }
    const spans = exported();
    expect(JSON.stringify(spans)).not.toMatch(/PUBLIC-TOKEN|JUMP-TOKEN|OAUTH-CODE|OAUTH-STATE|INVITE-TOKEN/);
    expect(spans.map((span) => span['url.path'])).toEqual(
      Object.values(served).flatMap((path) => [path, path]),
    );
    expect(spans[0]!['url.full']).toBe('https://dbk.test/p/:token');
  });
});
