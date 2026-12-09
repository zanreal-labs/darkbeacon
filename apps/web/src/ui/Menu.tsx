'use client';

import { useCallback, useState, type ComponentProps, type ReactNode } from 'react';
import { DropdownMenu as D } from 'radix-ui';
import { Check, ChevronRight } from 'lucide-react';
import { KbdGroup } from './Badge';
import { cx } from './cx';
import { DismissContext, mergeRefs, useDismissOnOutsidePress } from './dismiss';
import styles from './overlay.module.css';

/*
 * Dropdown menus. Items take an optional lucide icon, a keyboard shortcut hint and
 * `tone="danger"` for destructive actions. (The map's right-click menu is
 * `components/ContextMenu`, opened at the pointer.)
 */

interface ItemExtras {
  icon?: ReactNode;
  shortcut?: string;
  tone?: 'default' | 'danger';
}

/** Radix's dropdown menu root, which also closes on a press or tap outside (see `useDismissOnOutsidePress`). */
export function Menu({ open: openProp, defaultOpen, onOpenChange, ...props }: ComponentProps<typeof D.Root>) {
  const [inner, setInner] = useState(defaultOpen ?? false);
  const open = openProp ?? inner;
  const change = useCallback(
    (next: boolean) => {
      setInner(next);
      onOpenChange?.(next);
    },
    [onOpenChange],
  );
  const dismiss = useCallback(() => change(false), [change]);
  return (
    <DismissContext.Provider value={dismiss}>
      <D.Root open={open} onOpenChange={change} {...props} />
    </DismissContext.Provider>
  );
}
export const MenuTrigger = D.Trigger;
export const MenuGroup = D.Group;
export const MenuRadioGroup = D.RadioGroup;
export const MenuSub = D.Sub;

export function MenuContent({
  className,
  sideOffset = 6,
  align = 'end',
  ref,
  ...props
}: ComponentProps<typeof D.Content>) {
  const outside = useDismissOnOutsidePress();
  return (
    <D.Portal>
      <D.Content
        ref={mergeRefs(outside as never, ref)}
        className={cx(styles.surface, className)}
        sideOffset={sideOffset}
        align={align}
        collisionPadding={8}
        {...props}
      />
    </D.Portal>
  );
}

export function MenuItem({
  icon,
  shortcut,
  tone,
  href,
  children,
  className,
  ...props
}: Omit<ComponentProps<typeof D.Item>, 'asChild'> & ItemExtras & { href?: string }) {
  const content = (
    <>
      {icon}
      <span>{children}</span>
      {shortcut && <KbdGroup className={styles.shortcut} keys={shortcut} />}
    </>
  );
  // A plain link (full page navigation, e.g. OAuth); for app routes use onSelect + navigate.
  if (href) {
    return (
      <D.Item className={cx(styles.item, className)} data-tone={tone} asChild {...props}>
        <a href={href}>{content}</a>
      </D.Item>
    );
  }
  return (
    <D.Item className={cx(styles.item, className)} data-tone={tone} {...props}>
      {content}
    </D.Item>
  );
}

export function MenuCheckboxItem({
  icon,
  children,
  className,
  ...props
}: ComponentProps<typeof D.CheckboxItem> & ItemExtras) {
  return (
    <D.CheckboxItem className={cx(styles.item, className)} {...props}>
      {icon}
      <span>{children}</span>
      <D.ItemIndicator className={styles.itemIndicator}>
        <Check />
      </D.ItemIndicator>
    </D.CheckboxItem>
  );
}

export function MenuRadioItem({
  icon,
  children,
  className,
  ...props
}: ComponentProps<typeof D.RadioItem> & ItemExtras) {
  return (
    <D.RadioItem className={cx(styles.item, className)} {...props}>
      {icon}
      <span>{children}</span>
      <D.ItemIndicator className={styles.itemIndicator}>
        <Check />
      </D.ItemIndicator>
    </D.RadioItem>
  );
}

export function MenuSubTrigger({
  icon,
  children,
  className,
  ...props
}: ComponentProps<typeof D.SubTrigger> & ItemExtras) {
  return (
    <D.SubTrigger className={cx(styles.item, className)} {...props}>
      {icon}
      <span>{children}</span>
      <span className={styles.itemIndicator}>
        <ChevronRight />
      </span>
    </D.SubTrigger>
  );
}

export function MenuSubContent({ className, ...props }: ComponentProps<typeof D.SubContent>) {
  return (
    <D.Portal>
      <D.SubContent
        className={cx(styles.surface, className)}
        sideOffset={4}
        collisionPadding={8}
        {...props}
      />
    </D.Portal>
  );
}

export function MenuLabel({ className, ...props }: ComponentProps<typeof D.Label>) {
  return <D.Label className={cx(styles.label, className)} {...props} />;
}

export function MenuSeparator({ className, ...props }: ComponentProps<typeof D.Separator>) {
  return <D.Separator className={cx(styles.separator, className)} {...props} />;
}
