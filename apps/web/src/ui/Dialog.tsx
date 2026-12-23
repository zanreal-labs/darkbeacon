'use client';

import { useState, type ComponentProps, type CSSProperties, type ReactNode } from 'react';
import { Dialog as D } from 'radix-ui';
import { Drawer as Vaul } from 'vaul';
import { X } from 'lucide-react';
import { Button, IconButton, type ButtonVariant } from './Button';
import { cx } from './cx';
import { Drawer, DrawerContent, usePhone } from './Drawer';
import styles from './overlay.module.css';

/**
 * Every window of the app is a sheet: from the right edge, as tall as the screen, on wider screens,
 * and the bottom sheet (`Drawer`) on phones. Nothing opens centred over the page.
 */
export function Dialog({ children, ...props }: ComponentProps<typeof D.Root>) {
  return usePhone() ? <Vaul.Root {...props}>{children}</Vaul.Root> : <D.Root {...props}>{children}</D.Root>;
}
export const DialogTrigger = D.Trigger;
export const DialogClose = D.Close;
export const DialogTitle = D.Title;
export const DialogDescription = D.Description;

export interface DialogContentProps {
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  /** Buttons, right-aligned under a divider. */
  footer?: ReactNode;
  /** Max width in px (default 480). */
  width?: number;
  /** Escape was pressed; `event.preventDefault()` keeps the dialog open. */
  onEscapeKeyDown?(event: KeyboardEvent): void;
}

/** A sheet with a title, optional description, body and footer. Escape and the X close it. */
export function DialogContent({
  title,
  description,
  children,
  footer,
  width,
  onEscapeKeyDown,
}: DialogContentProps) {
  const phone = usePhone();
  const inside = (
    <>
      <div className={styles.dialogHeader}>
        <D.Title className={styles.dialogTitle}>{title}</D.Title>
        {description ? (
          <D.Description className={styles.dialogDescription}>{description}</D.Description>
        ) : (
          <D.Description className="sr-only">{title}</D.Description>
        )}
      </div>
      {children ? (
        <div className={styles.dialogBody}>{children}</div>
      ) : (
        <div style={{ height: 'var(--dbk-space-4)' }} />
      )}
      {footer && <div className={cx(styles.dialogFooter, styles.sheetFooter)}>{footer}</div>}
      <D.Close asChild>
        <IconButton className={styles.close} label="Close" icon={<X />} size="sm" tooltip={false} />
      </D.Close>
    </>
  );
  if (phone) return <DrawerContent onEscapeKeyDown={onEscapeKeyDown}>{inside}</DrawerContent>;
  return (
    <D.Portal>
      <D.Overlay className={styles.overlay} />
      <D.Content
        className={styles.dialog}
        data-side-sheet=""
        onEscapeKeyDown={onEscapeKeyDown}
        style={width ? ({ '--dialog-width': `${width}px` } as CSSProperties) : undefined}
      >
        {inside}
      </D.Content>
    </D.Portal>
  );
}

export interface DialogSheetProps extends Omit<ComponentProps<typeof D.Content>, 'asChild' | 'style'> {
  /** Width in px on wider screens (default 960). */
  width?: number;
}

/**
 * A wide sheet whose inside the caller lays out (map settings: sections beside their content); on
 * phones it fills the screen. Escape, a click outside and `DialogClose` close it. It needs a
 * `DialogTitle`.
 */
export function DialogSheet({ width, className, children, ...props }: DialogSheetProps) {
  const Part = usePhone() ? Vaul : D;
  return (
    <Part.Portal>
      <Part.Overlay className={styles.overlay} />
      <Part.Content
        className={cx(styles.dialog, styles.sheet, className)}
        data-side-sheet=""
        style={width ? ({ '--dialog-width': `${width}px` } as CSSProperties) : undefined}
        {...props}
      >
        {children}
      </Part.Content>
    </Part.Portal>
  );
}

export interface DialogPanelProps extends Omit<ComponentProps<typeof D.Content>, 'asChild' | 'style'> {
  open: boolean;
  onOpenChange(open: boolean): void;
  /** Max width in px on wider screens (default 480). */
  width?: number;
}

/**
 * A sheet whose inside the caller lays out (a `SheetHeader`, then its content, a `SheetBody` and a
 * `SheetFooter` where it has them). Escape, a click outside and `DialogClose` close it. It needs a
 * `DialogTitle`, which `SheetHeader` gives it.
 */
export function DialogPanel({ open, onOpenChange, width, className, children, ...props }: DialogPanelProps) {
  const phone = usePhone();
  if (phone)
    return (
      <Drawer open={open} onOpenChange={onOpenChange} className={className} {...props}>
        {children}
      </Drawer>
    );
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className={styles.overlay} />
        <D.Content
          asChild
          className={cx(styles.dialog, className)}
          data-side-sheet=""
          style={width ? ({ '--dialog-width': `${width}px` } as CSSProperties) : undefined}
          {...props}
        >
          <section>{children}</section>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

/** A sheet's content that scrolls, 16 px from its sides (on phones; nothing of its own elsewhere). */
export function SheetBody({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cx(styles.sheetBody, className)} data-sheet-body {...props} />;
}

/**
 * A sheet's band of buttons at its bottom, the same in every sheet: real buttons, a finger's height,
 * sharing the width. Phones only: wider screens lay their own buttons out.
 */
export function SheetFooter({ className, ...props }: ComponentProps<'footer'>) {
  return <footer className={cx(styles.sheetFooter, className)} data-sheet-footer {...props} />;
}

export interface SheetHeaderProps extends Omit<ComponentProps<'header'>, 'title'> {
  /** Sentence case, as everywhere ("Signatures", "On the map"). */
  title: string;
  /** What stands for the title when it says more than a word (System info: the system). */
  heading?: ReactNode;
  /** Right after the title (signatures, pilots). */
  count?: number;
  /** A few muted words after the count ("1 online, 11 offline", "3 unscanned"). */
  summary?: ReactNode;
  /** Draws the summary in the warning colour: something there needs a look. */
  alert?: boolean;
  /** Draws the count in the danger colour (Local: a hostile pilot is here). */
  danger?: boolean;
  /** Before the title: Back, when there is a way back. */
  start?: ReactNode;
  /** Buttons between the title and the X. */
  actions?: ReactNode;
  /** The X. Without it the header is a dialog's (DialogPanel): its title names it, the X closes it. */
  onClose?(): void;
  /** The X's name (default "Close"). */
  closeLabel?: string;
}

/**
 * A panel's header, the same in every panel: Back if any, the title, its count and a few words,
 * the panel's buttons, then the X, always last and the same size. In a dialog the title is the
 * dialog's title and the X closes it.
 */
export function SheetHeader({
  title,
  heading,
  count,
  summary,
  alert,
  danger,
  start,
  actions,
  onClose,
  closeLabel = 'Close',
  className,
  ...props
}: SheetHeaderProps) {
  const close = (
    <IconButton
      size="sm"
      label={closeLabel}
      icon={<X />}
      tooltip={false}
      className={styles.sheetClose}
      {...(onClose ? { onClick: onClose } : {})}
    />
  );
  return (
    <header className={cx(styles.sheetHeader, className)} data-sheet-header {...props}>
      {start}
      <div className={styles.sheetHeading}>
        {heading ??
          (onClose ? (
            <h2 className={styles.sheetTitle}>{title}</h2>
          ) : (
            <D.Title className={styles.sheetTitle}>{title}</D.Title>
          ))}
        {count !== undefined && (
          <span
            className={styles.sheetCount}
            data-zero={count === 0 || undefined}
            data-danger={danger || undefined}
          >
            {count}
          </span>
        )}
        {summary ? (
          <span className={styles.sheetSummary} data-alert={alert || undefined}>
            {summary}
          </span>
        ) : null}
      </div>
      {actions && <div className={styles.sheetActions}>{actions}</div>}
      {onClose ? close : <D.Close asChild>{close}</D.Close>}
    </header>
  );
}

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  title: ReactNode;
  description?: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  /** `danger` for destructive actions. */
  tone?: 'default' | 'danger';
  /** May return a promise; the dialog stays open with a spinner until it settles. */
  onConfirm(): unknown;
}

/** Replaces `window.confirm`: a sheet with Cancel and one confirm button. */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Cancel',
  tone = 'default',
  onConfirm,
}: ConfirmDialogProps) {
  const [busy, setBusy] = useState(false);
  const variant: ButtonVariant = tone === 'danger' ? 'danger' : 'primary';
  const confirm = async () => {
    setBusy(true);
    try {
      await onConfirm();
      onOpenChange(false);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={title}
        description={description}
        width={420}
        footer={
          <>
            <DialogClose asChild>
              <Button variant="ghost">{cancelLabel}</Button>
            </DialogClose>
            <Button variant={variant} loading={busy} onClick={() => void confirm()}>
              {confirmLabel}
            </Button>
          </>
        }
      />
    </Dialog>
  );
}
