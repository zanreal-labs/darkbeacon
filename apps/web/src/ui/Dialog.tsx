'use client';

import { useState, type ComponentProps, type CSSProperties, type ReactNode } from 'react';
import { Dialog as D } from 'radix-ui';
import { X } from 'lucide-react';
import { Button, IconButton, type ButtonVariant } from './Button';
import { cx } from './cx';
import styles from './overlay.module.css';

export const Dialog = D.Root;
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
  /** On phones, fill the screen (a full-height sheet) instead of floating; for long forms. */
  sheetOnPhone?: boolean;
  /** Escape was pressed; `event.preventDefault()` keeps the dialog open. */
  onEscapeKeyDown?(event: KeyboardEvent): void;
}

/** A centred modal with a title, optional description, body and footer. Escape and the X close it. */
export function DialogContent({
  title,
  description,
  children,
  footer,
  width,
  sheetOnPhone,
  onEscapeKeyDown,
}: DialogContentProps) {
  return (
    <D.Portal>
      <D.Overlay className={styles.overlay} />
      <D.Content
        className={cx(styles.dialog, sheetOnPhone && styles.phoneSheet)}
        onEscapeKeyDown={onEscapeKeyDown}
        style={width ? ({ '--dialog-width': `${width}px` } as CSSProperties) : undefined}
      >
        <div className={styles.dialogHeader}>
          <D.Title className={styles.dialogTitle}>{title}</D.Title>
          {description ? (
            <D.Description className={styles.dialogDescription}>{description}</D.Description>
          ) : (
            <D.Description className="sr-only">{title}</D.Description>
          )}
        </div>
        {children && <div className={styles.dialogBody}>{children}</div>}
        {!children && <div style={{ height: 'var(--dbk-space-4)' }} />}
        {footer && <div className={styles.dialogFooter}>{footer}</div>}
        <D.Close asChild>
          <IconButton className={styles.close} label="Close" icon={<X />} size="sm" tooltip={false} />
        </D.Close>
      </D.Content>
    </D.Portal>
  );
}

export interface DialogSheetProps extends Omit<ComponentProps<typeof D.Content>, 'asChild' | 'style'> {
  /** Width in px on wider screens (default 960). */
  width?: number;
  /** Height in px on wider screens (default 720); never more than the window. */
  height?: number;
}

/**
 * A large modal whose inside the caller lays out (map settings: sections beside their content).
 * It keeps one size whatever is inside, so switching sections does not make it jump; on phones it
 * fills the screen. Escape, a click outside and `DialogClose` close it. It needs a `DialogTitle`.
 */
export function DialogSheet({ width, height, className, children, ...props }: DialogSheetProps) {
  const size = {
    ...(width ? { '--dialog-width': `${width}px` } : {}),
    ...(height ? { '--dialog-height': `${height}px` } : {}),
  } as CSSProperties;
  return (
    <D.Portal>
      <D.Overlay className={styles.overlay} />
      <D.Content className={cx(styles.dialog, styles.sheet, className)} style={size} {...props}>
        {children}
      </D.Content>
    </D.Portal>
  );
}

export interface DialogPanelProps extends Omit<ComponentProps<typeof D.Content>, 'asChild' | 'style'> {
  /** Max width in px on wider screens (default 480). */
  width?: number;
}

/**
 * A modal whose inside the caller lays out, as tall as its content: centred on wider screens, on
 * phones the one panel over the map (`Sheet`, at the bottom edge). Escape, a click outside and
 * `DialogClose` close it. It needs a `DialogTitle`, which `SheetHeader` gives it.
 */
export function DialogPanel({ width, className, children, ...props }: DialogPanelProps) {
  return (
    <D.Portal>
      <D.Overlay className={styles.overlay} />
      <D.Content
        asChild
        className={cx(styles.dialog, className)}
        style={width ? ({ '--dialog-width': `${width}px` } as CSSProperties) : undefined}
        {...props}
      >
        <Sheet>{children}</Sheet>
      </D.Content>
    </D.Portal>
  );
}

export interface SheetProps extends ComponentProps<'section'> {
  /**
   * `edge` (DialogPanel): full width at the bottom of the screen, over a dimmed page. `pill`: a
   * card above the map widgets' pill, which stays in reach.
   */
  anchor?: 'edge' | 'pill';
}

/**
 * The one panel over the map on phones: a bottom sheet with a grabber, its header a `SheetHeader`.
 * Every panel opened over the map uses it there (the ping composer, On the map, the bell, the
 * widgets opened from the pill); wider screens keep their dialogs, popovers and windows, so its
 * look applies at phone widths only.
 */
export function Sheet({ anchor = 'edge', className, children, ...props }: SheetProps) {
  return (
    <section className={cx(styles.bottomSheet, className)} data-anchor={anchor} {...props}>
      <span className={styles.grabber} aria-hidden />
      {children}
    </section>
  );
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
    <header className={cx(styles.sheetHeader, className)} {...props}>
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

/** Replaces `window.confirm`: a small dialog with Cancel and one confirm button. */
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
