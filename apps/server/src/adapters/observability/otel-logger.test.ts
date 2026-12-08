import { logs } from '@opentelemetry/api';
import { InMemoryLogRecordExporter, LoggerProvider, SimpleLogRecordProcessor } from '@opentelemetry/sdk-logs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OtelBridgeLogger } from './otel-logger.js';

afterEach(() => {
  logs.disable();
  vi.restoreAllMocks();
});

describe('OtelBridgeLogger', () => {
  it('emits every line to the logger provider the SDK registers', () => {
    // NodeSDK (SDK 3) registers its LoggerProvider as the @opentelemetry/api logs global;
    // the bridge has to emit there, or OTLP log export stays empty.
    const exporter = new InMemoryLogRecordExporter();
    logs.setGlobalLoggerProvider(
      new LoggerProvider({ processors: [new SimpleLogRecordProcessor({ exporter })] }),
    );
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

    const logger = new OtelBridgeLogger({ logLevels: ['log', 'warn', 'error'] });
    logger.log('listening', 'Darkbeacon');
    logger.warn('slow poll', 'Tracking');

    const records = exporter.getFinishedLogRecords();
    expect(records.map((r) => [r.severityText, r.body, r.attributes['logger.name']])).toEqual([
      ['INFO', 'listening', 'Darkbeacon'],
      ['WARN', 'slow poll', 'Tracking'],
    ]);
  });
});
