import type { MapNotification, NativeDevice, PushContent, PushSubscription } from '../domain/inbox.js';

export interface NotificationRepository {
  insert(notification: MapNotification): Promise<void>;
  /**
   * The newest notifications of these maps, newest first: those for everyone, and those for
   * `accountId` alone; none that account dismissed.
   */
  listForMaps(mapIds: readonly string[], limit: number, accountId: string): Promise<MapNotification[]>;
  /** Takes notifications out of an account's bell (ids it may not see are kept out by the caller). */
  dismiss(accountId: string, ids: readonly string[], at: number): Promise<void>;
  /** Puts them back. */
  restore(accountId: string, ids: readonly string[]): Promise<void>;
  /** When the account last opened the list (null: never). */
  seenAt(accountId: string): Promise<number | null>;
  markSeen(accountId: string, at: number): Promise<void>;
  /** Removes notifications older than this. */
  prune(before: number): Promise<void>;
  find(id: string): Promise<MapNotification | null>;
  remove(id: string): Promise<void>;
}

export interface PushSubscriptionRepository {
  save(subscription: PushSubscription, at: number): Promise<void>;
  /** Removes it for this account (another account's subscription of the endpoint stays). */
  remove(accountId: string, endpoint: string): Promise<void>;
  /** Forgets an endpoint its push service no longer knows. */
  forget(endpoint: string): Promise<void>;
  all(): Promise<PushSubscription[]>;
}

/** Sends a Web Push message; `gone` when the push service no longer knows the subscription. */
export interface PushSender {
  readonly publicKey: string;
  send(subscription: PushSubscription, payload: string): Promise<'sent' | 'gone'>;
}

/** The native apps' devices (APNs tokens), per account. */
export interface NativeDeviceRepository {
  /** Keeps the token for this account; the same token under another account goes. */
  save(device: NativeDevice, at: number): Promise<void>;
  /** Removes it for this account. */
  remove(accountId: string, token: string): Promise<void>;
  /** Forgets a token APNs no longer knows. */
  forget(token: string): Promise<void>;
  all(): Promise<NativeDevice[]>;
}

/** Sends to a native app through APNs; `gone` when APNs no longer knows the token. */
export interface NativePushSender {
  send(device: NativeDevice, content: PushContent): Promise<'sent' | 'gone'>;
}

/** Maps' names and slugs (their page is `/m/<slug>`), for lists across maps and devices. */
export interface MapNames {
  namesOf(mapIds: readonly string[]): Promise<Map<string, { name: string; slug: string }>>;
}
