import { describe, expect, it } from 'vitest';
import { PushSubscriptionRequest } from './notifications.js';

describe('PushSubscriptionRequest', () => {
  const keys = { p256dh: 'BPk', auth: 'aa' };

  it('takes only https endpoints, as every push service has', () => {
    expect(
      PushSubscriptionRequest.safeParse({ endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys }).success,
    ).toBe(true);
    for (const endpoint of ['http://127.0.0.1:5391/x', 'http://push.example/x', 'ftp://push.example/x'])
      expect(PushSubscriptionRequest.safeParse({ endpoint, keys }).success).toBe(false);
  });
});
