import { describe, expect, it } from 'vitest';
import { sameOrigin } from './actor.js';

describe('sameOrigin', () => {
  const PUBLIC = 'https://app.darkbeacon.space';

  it('takes the public origin and clients that send no Origin', () => {
    expect(sameOrigin({ host: 'app.darkbeacon.space' }, PUBLIC)).toBe(true);
    expect(sameOrigin({ origin: PUBLIC, host: 'app.darkbeacon.space' }, PUBLIC)).toBe(true);
    // Origins are compared as origins: case and the default port do not matter.
    expect(sameOrigin({ origin: 'https://APP.darkbeacon.space:443' }, PUBLIC)).toBe(true);
  });

  it('refuses the public host on another scheme or port', () => {
    expect(sameOrigin({ origin: 'http://app.darkbeacon.space', host: 'app.darkbeacon.space' }, PUBLIC)).toBe(
      false,
    );
    expect(sameOrigin({ origin: 'https://app.darkbeacon.space:8443' }, PUBLIC)).toBe(false);
  });

  it('does not trust the Host header the client sends', () => {
    // DNS rebinding: the page and the Host both name the attacker's site.
    expect(sameOrigin({ origin: 'http://evil.example', host: 'evil.example' }, PUBLIC)).toBe(false);
    expect(sameOrigin({ origin: 'https://evil.example', host: 'evil.example' }, PUBLIC)).toBe(false);
  });

  it('refuses foreign, opaque and malformed origins', () => {
    for (const origin of [
      'https://evil.example',
      'https://sub.app.darkbeacon.space',
      'https://darkbeacon.space',
      'null',
      'file://',
      'not a url',
    ])
      expect(sameOrigin({ origin, host: 'app.darkbeacon.space' }, PUBLIC), origin).toBe(false);
  });
});
