'use client';

import {
  createContext,
  useCallback,
  useContext,
  useState,
  type ComponentProps,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { DropdownMenu as D } from 'radix-ui';
import { Check, ChevronLeft, ChevronRight } from 'lucide-react';
import { KbdGroup } from './Badge';
import { Button, type ButtonVariant } from './Button';
import { cx } from './cx';
import { DismissContext, mergeRefs, useDismissOnOutsidePress } from './dismiss';
import styles from './overlay.module.css';

/*
 * Dropdown menus. Items take an optional lucide icon, a keyboard shortcut hint, quiet `trailing`
 * text (a count) and `tone="danger"` for destructive actions. (The map's right-click menu is
 * `components/ContextMenu`, opened at the pointer.)
 */

interface ItemExtras {
  icon?: ReactNode;
  shortcut?: string;
  /** Quiet text at the row's end, e.g. how many there are behind it. */
  trailing?: ReactNode;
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

/** Phones, where a submenu beside its menu has no room (the account menu's `phoneOnly` width). */
const PHONE_QUERY = '(max-width: 767px)';

/** Where a submenu opened on a phone covers its menu, measured from the row that opened it. */
interface InPlace {
  sideOffset: number;
  alignOffset: number;
  width: number;
  height: number;
}

const SubContext = createContext<{
  close(): void;
  inPlace: InPlace | null;
  measure(row: HTMLElement): void;
} | null>(null);

/**
 * Radix's submenu, which a back row can close (MenuSubContent's `inPlaceOnPhone`), and which on a
 * phone knows where its menu is.
 */
export function MenuSub({
  open: openProp,
  defaultOpen,
  onOpenChange,
  ...props
}: ComponentProps<typeof D.Sub>) {
  const [inner, setInner] = useState(defaultOpen ?? false);
  const [inPlace, setInPlace] = useState<InPlace | null>(null);
  const open = openProp ?? inner;
  const change = useCallback(
    (next: boolean) => {
      setInner(next);
      onOpenChange?.(next);
    },
    [onOpenChange],
  );
  const close = useCallback(() => change(false), [change]);
  const measure = useCallback((row: HTMLElement) => {
    const menu = row.closest<HTMLElement>('[role="menu"]');
    if (!menu || !window.matchMedia?.(PHONE_QUERY).matches) return setInPlace(null);
    const r = row.getBoundingClientRect();
    const m = menu.getBoundingClientRect();
    setInPlace({
      sideOffset: m.left - r.right,
      alignOffset: m.top - r.top,
      width: m.width,
      height: m.height,
    });
  }, []);
  return (
    <SubContext.Provider value={{ close, inPlace, measure }}>
      <D.Sub open={open} onOpenChange={change} {...props} />
    </SubContext.Provider>
  );
}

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
  trailing,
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
      {trailing !== undefined && <span className={styles.trailing}>{trailing}</span>}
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
  trailing,
  children,
  className,
  onClick,
  ...props
}: ComponentProps<typeof D.SubTrigger> & ItemExtras) {
  const sub = useContext(SubContext);
  return (
    <D.SubTrigger
      className={cx(styles.item, className)}
      onClick={(e: MouseEvent<HTMLDivElement>) => {
        sub?.measure(e.currentTarget);
        onClick?.(e);
      }}
      {...props}
    >
      {icon}
      <span>{children}</span>
      {trailing !== undefined && <span className={styles.trailing}>{trailing}</span>}
      <span className={styles.itemIndicator}>
        <ChevronRight />
      </span>
    </D.SubTrigger>
  );
}

/**
 * A submenu's panel, beside its row. With `inPlaceOnPhone` (a label for its back row), a tap on a
 * phone opens it over its menu instead, as wide and as tall, a back row first: like the map's
 * menus on phones, where a submenu replaces the rows.
 */
export function MenuSubContent({
  className,
  inPlaceOnPhone,
  style,
  children,
  ...props
}: ComponentProps<typeof D.SubContent> & { inPlaceOnPhone?: string }) {
  const sub = useContext(SubContext);
  const place = inPlaceOnPhone ? sub?.inPlace : null;
  return (
    <D.Portal>
      <D.SubContent
        className={cx(styles.surface, className)}
        sideOffset={place ? place.sideOffset : 4}
        alignOffset={place?.alignOffset}
        avoidCollisions={!place}
        collisionPadding={8}
        style={place ? { ...style, width: place.width, minHeight: place.height } : style}
        {...props}
      >
        {place && (
          <D.Item
            className={cx(styles.item, styles.back)}
            onSelect={(e) => {
              e.preventDefault();
              sub?.close();
            }}
          >
            <ChevronLeft />
            <span>{inPlaceOnPhone}</span>
          </D.Item>
        )}
        {children}
      </D.SubContent>
    </D.Portal>
  );
}

/**
 * A real button in a menu (the action at the foot of a list, e.g. Link character): the design
 * system's Button to the eye, a menu item to the arrow keys. `href` makes it a plain link (full
 * page navigation, e.g. OAuth).
 */
export function MenuButton({
  icon,
  href,
  variant = 'secondary',
  children,
  className,
  ...props
}: Omit<ComponentProps<typeof D.Item>, 'asChild'> & {
  icon?: ReactNode;
  href?: string;
  variant?: ButtonVariant;
}) {
  return (
    <div className={cx(styles.menuButton, className)}>
      <D.Item asChild {...props}>
        {href ? (
          <Button variant={variant} block icon={icon} asChild>
            <a href={href}>{children}</a>
          </Button>
        ) : (
          <Button variant={variant} block icon={icon}>
            {children}
          </Button>
        )}
      </D.Item>
    </div>
  );
}

export function MenuLabel({ className, ...props }: ComponentProps<typeof D.Label>) {
  return <D.Label className={cx(styles.label, className)} {...props} />;
}

export function MenuSeparator({ className, ...props }: ComponentProps<typeof D.Separator>) {
  return <D.Separator className={cx(styles.separator, className)} {...props} />;
}
