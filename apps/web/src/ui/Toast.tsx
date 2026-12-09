'use client';

import { useSyncExternalStore, type CSSProperties, type ReactElement, type ReactNode } from 'react';
import { Toaster as Sonner, toast as sonner } from 'sonner';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { useColorScheme } from '../theme/ThemeProvider';
import { cx } from './cx';
import buttonStyles from './button.module.css';
import styles from './toast.module.css';

export type ToastTone = 'info' | 'success' | 'warning' | 'danger';

export interface ToastInput {
  title: ReactNode;
  description?: ReactNode;
  tone?: ToastTone;
  /** Milliseconds; errors stay longer by default. `Infinity` stays until closed. */
  duration?: number;
  /** One button under the text (e.g. Undo); pressing it closes the toast. */
  action?: { label: string; onClick(): void };
  /** Showing the same id again updates that toast instead of adding a second one. */
  id?: string;
  /** Called when it is closed with its X or a swipe (not when it times out or by its action). */
  onClose?(): void;
}

const TYPE = { info: 'info', success: 'success', warning: 'warning', danger: 'error' } as const;

/** Shows a short notice: `toast({ title: 'Saved', tone: 'success' })`. Works outside React too. */
export function toast({
  title,
  description,
  tone = 'info',
  duration,
  action,
  id,
  onClose,
}: ToastInput): string | number {
  return sonner[TYPE[tone]](title, {
    id,
    description,
    onDismiss: onClose && (() => onClose()),
    duration: duration ?? (tone === 'danger' ? 8000 : 4000),
    action: action && { label: action.label, onClick: () => action.onClick() },
  });
}

/** Closes a toast shown with an `id` (it is no longer true), without calling its `onClose`. */
export function dismissToast(id: string): void {
  sonner.dismiss(id);
}

/** The toaster that hosts pings: bottom left beside the bell on a desktop, under the top bar on a phone. */
export const PINGS_TOASTER = 'pings';

export interface PingToastOptions {
  /** The ping's id: showing the same id again updates its card instead of adding a second one. */
  id: string;
  /** Stays until its card's X calls `close` (strategic pings); otherwise leaves after `duration`. */
  persistent?: boolean;
  /** Milliseconds for a ping that is not persistent; 8 s by default. */
  duration?: number;
  /** Called once the card is gone by `close`, `closePing` or a swipe (not when it times out). */
  onClose?(): void;
}

/**
 * Shows a ping as a card of its own in the pings toaster; Sonner places, stacks and animates it,
 * the card draws everything else. `render` gets `close` for the card's X.
 * `showPing((close) => <PingCard ping={ping} onClose={close} />, { id: ping.id, persistent: true })`
 */
export function showPing(
  render: (close: () => void) => ReactElement,
  { id, persistent = false, duration = 8000, onClose }: PingToastOptions,
): string | number {
  return sonner.custom(() => render(() => sonner.dismiss(id)), {
    id,
    toasterId: PINGS_TOASTER,
    duration: persistent ? Infinity : duration,
    // A persistent card closes only with its X: no swipe away.
    dismissible: !persistent,
    onDismiss: onClose && (() => onClose()),
  });
}

/** Closes a ping's card (e.g. when its sender takes it back). */
export function closePing(id: string): void {
  sonner.dismiss(id);
}

/** `const toast = useToast(); toast({ title: 'Saved', tone: 'success' })` */
export function useToast(): (toast: ToastInput) => void {
  return toast;
}

const PHONE = '(max-width: 767px)';

function subscribePhone(onChange: () => void) {
  const media = window.matchMedia?.(PHONE);
  media?.addEventListener('change', onChange);
  return () => media?.removeEventListener('change', onChange);
}

const usePhone = () =>
  useSyncExternalStore(
    subscribePhone,
    () => window.matchMedia?.(PHONE).matches ?? false,
    () => false,
  );

const ICONS = {
  info: <Info />,
  success: <CheckCircle2 />,
  warning: <AlertTriangle />,
  error: <XCircle />,
  close: <X />,
};

// The same buttons as everywhere else: Undo is a small primary Button, the close X a small ghost IconButton.
const CLASS_NAMES = {
  toast: styles.toast,
  icon: styles.icon,
  content: styles.content,
  title: styles.title,
  description: styles.description,
  actionButton: cx(buttonStyles.button, buttonStyles.primary, buttonStyles.sm, styles.action),
  closeButton: cx(buttonStyles.button, buttonStyles.ghost, buttonStyles.sm, buttonStyles.icon, styles.close),
};

// A desktop: the bottom right corner, clear of the home indicator.
const OFFSET = {
  right: 'var(--dbk-space-4)',
  bottom: 'calc(var(--dbk-space-4) + env(safe-area-inset-bottom, 0px))',
};
// A phone: just above the bottom pill (the map's widget dock, 56px, floating over the home
// indicator band; see `.dock` in widgets/window.module.css), which also clears the tab bar.
const PHONE_OFFSET = {
  right: 'var(--dbk-space-3)',
  bottom:
    'calc(var(--bottom-pill-height, 56px) + max(10px, env(safe-area-inset-bottom, 0px) - 8px) + var(--dbk-space-2))',
  left: 'var(--dbk-space-3)',
};
// Pings on a desktop: bottom left, beside the rail and its bell, stacked upwards above the map's
// view controls (their column, 228px, stands 12px off the bottom; the minimap sits right of it).
const PINGS_OFFSET = {
  left: 'calc(var(--rail-width, 56px) + var(--dbk-space-3))',
  bottom: 'calc(var(--map-controls-height, 228px) + var(--dbk-space-3) + var(--dbk-space-2))',
};
// Pings on a phone: under the top bar (`--topbar-height`, styles.css).
const PINGS_PHONE_OFFSET = {
  top: 'calc(var(--topbar-height, 48px) + env(safe-area-inset-top, 0px) + var(--dbk-space-2))',
  right: 'var(--dbk-space-3)',
  left: 'var(--dbk-space-3)',
};

/**
 * Mount once in the app shell. Two toasters: action results bottom right on a desktop and bottom
 * centre on a phone, above the bottom pill; pings (`showPing`) bottom left beside the bell on a
 * desktop, above the map's view controls, and under the top bar on a phone.
 */
export function Toaster() {
  // Outside ThemeProvider (component tests) a fixed scheme: 'system' needs matchMedia.
  const scheme = useColorScheme() ?? 'dark';
  const phone = usePhone();
  return (
    <>
      <Sonner
        theme={scheme}
        position={phone ? 'bottom-center' : 'bottom-right'}
        closeButton
        gap={8}
        offset={phone ? PHONE_OFFSET : OFFSET}
        mobileOffset={PHONE_OFFSET}
        icons={ICONS}
        className={styles.toaster}
        style={{ '--width': '360px' } as CSSProperties}
        toastOptions={{ unstyled: true, closeButtonAriaLabel: 'Dismiss', classNames: CLASS_NAMES }}
      />
      <Sonner
        id={PINGS_TOASTER}
        theme={scheme}
        position={phone ? 'top-center' : 'bottom-left'}
        expand
        visibleToasts={3}
        gap={8}
        hotkey={[]}
        containerAriaLabel="Pings"
        offset={phone ? PINGS_PHONE_OFFSET : PINGS_OFFSET}
        mobileOffset={PINGS_PHONE_OFFSET}
        className={styles.toaster}
        style={{ '--width': '380px' } as CSSProperties}
        toastOptions={{ unstyled: true, className: styles.ping }}
      />
    </>
  );
}
