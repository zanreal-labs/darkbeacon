import { describe, expect, it } from 'vitest';
import { fullScreenHeight } from './viewport';

const iphone = { screenWidth: 430, screenHeight: 932, portrait: true, safeTop: 59 };

describe('fullScreenHeight', () => {
  it('is the screen height when the viewport falls short of it by the status bar', () => {
    expect(fullScreenHeight({ ...iphone, innerHeight: 873 })).toBe(932);
  });

  it('is null when the viewport already fills the screen', () => {
    expect(fullScreenHeight({ ...iphone, innerHeight: 932 })).toBeNull();
  });

  it('is null for any other shortfall (a browser tab, split view, the keyboard)', () => {
    expect(fullScreenHeight({ ...iphone, innerHeight: 745 })).toBeNull();
    expect(fullScreenHeight({ ...iphone, innerHeight: 500 })).toBeNull();
  });

  it('is null without a top inset (landscape, no notch)', () => {
    expect(fullScreenHeight({ ...iphone, portrait: false, safeTop: 0, innerHeight: 371 })).toBeNull();
    expect(fullScreenHeight({ ...iphone, safeTop: 0, innerHeight: 873 })).toBeNull();
  });

  it('reads the screen the way the phone is held', () => {
    expect(fullScreenHeight({ ...iphone, portrait: false, safeTop: 20, innerHeight: 410 })).toBe(430);
  });
});
