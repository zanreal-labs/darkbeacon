import webpush from 'web-push';
import type { PushSender, PushSubscription } from '@darkbeacon/notifications';

/** How long a push service keeps a message for a device that is off (a day). */
const TTL_SECONDS = 24 * 60 * 60;

/** Web Push through the `web-push` library (VAPID, aes128gcm). */
export class WebPushSender implements PushSender {
  constructor(
    private readonly keys: { publicKey: string; privateKey: string },
    /** The contact push services may use (VAPID `sub`): the instance's address. */
    private readonly subject: string,
  ) {}

  get publicKey(): string {
    return this.keys.publicKey;
  }

  async send(subscription: PushSubscription, payload: string): Promise<'sent' | 'gone'> {
    try {
      await webpush.sendNotification(
        { endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } },
        payload,
        {
          TTL: TTL_SECONDS,
          urgency: 'high',
          vapidDetails: {
            subject: this.subject,
            publicKey: this.keys.publicKey,
            privateKey: this.keys.privateKey,
          },
        },
      );
      return 'sent';
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) return 'gone';
      throw error;
    }
  }
}

export const makeVapidKeys = (): { publicKey: string; privateKey: string } => webpush.generateVAPIDKeys();
