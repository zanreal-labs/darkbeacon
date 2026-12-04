'use client';

import {
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { Check, ChevronDown, X } from 'lucide-react';
import { Popover as P } from 'radix-ui';
import { cx } from './cx';
import fieldStyles from './field.module.css';
import pickerStyles from './picker.module.css';
import styles from './multiCombobox.module.css';

export interface ComboOption {
  /** Unique among the options; what `value` holds. */
  key: string;
  label: string;
  /** A second line in the list (and the chip's tooltip). */
  description?: string | null;
  /** Shown before the label in the list, e.g. a colour swatch. */
  leading?: ReactNode;
  /** How the chosen option's chip looks (e.g. a tag's colour). */
  chipClassName?: string;
  chipStyle?: CSSProperties;
}

export interface MultiComboboxProps {
  options: readonly ComboOption[];
  /** The chosen options' keys. */
  value: readonly string[];
  onChange(value: string[]): void;
  placeholder?: string;
  /** What to say when typing matches nothing. */
  empty?: ReactNode;
  disabled?: boolean;
  'aria-label': string;
}

/**
 * Several of a short list, in one field: the chosen ones are chips (× takes one off), typing
 * filters the list, arrows move, Enter or a click puts one on or takes it off and the list stays
 * open; Backspace in the empty field takes the last chip off, Escape closes the list.
 */
export function MultiCombobox({
  options,
  value,
  onChange,
  placeholder = 'Add…',
  empty = 'No match',
  disabled,
  'aria-label': label,
}: MultiComboboxProps) {
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  // Inside a modal dialog the list must stay in the dialog (it blocks pointer and focus outside).
  const [dialog, setDialog] = useState<HTMLElement | null>(null);
  // A new ref callback each render is called with null first: that is no move out of the dialog.
  const placeIn = (el: HTMLDivElement | null) => {
    if (!el) return;
    const host = el.closest<HTMLElement>('[role="dialog"]');
    if (host !== dialog) setDialog(host);
  };

  const chosen = useMemo(() => options.filter((o) => value.includes(o.key)), [options, value]);
  const shown = useMemo(() => {
    const q = text.trim().toLowerCase();
    return q ? options.filter((o) => o.label.toLowerCase().includes(q)) : [...options];
  }, [options, text]);
  const at = Math.min(active, Math.max(shown.length - 1, 0));

  const toggle = (key: string) => {
    onChange(value.includes(key) ? value.filter((k) => k !== key) : [...value, key]);
    setText('');
  };

  const keyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) setOpen(true);
      else setActive(Math.min(at + 1, Math.max(shown.length - 1, 0)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(Math.max(at - 1, 0));
    } else if (e.key === 'Enter') {
      const option = shown[at];
      if (open && option) {
        e.preventDefault();
        toggle(option.key);
      }
    } else if (e.key === 'Backspace' && text === '' && chosen.length > 0) {
      toggle(chosen[chosen.length - 1]!.key);
    } else if (e.key === 'Escape') {
      if (open) setOpen(false);
    }
  };

  const showList = open && !disabled;
  return (
    <P.Root open={showList}>
      <div className={pickerStyles.picker} ref={placeIn}>
        <P.Anchor asChild>
          <div
            className={cx(fieldStyles.control, styles.control)}
            data-disabled={disabled || undefined}
            // A click anywhere in the field (not on a chip's ×) types into it.
            onMouseDown={(e) => {
              if (e.target === inputRef.current || (e.target as HTMLElement).closest('button')) return;
              e.preventDefault();
              inputRef.current?.focus();
              setOpen(true);
            }}
          >
            <ul className={styles.chips} aria-label={`${label}: chosen`}>
              {chosen.map((o) => (
                <li
                  key={o.key}
                  className={cx(styles.chip, o.chipClassName)}
                  style={o.chipStyle}
                  title={o.description || undefined}
                >
                  {o.label}
                  <button
                    type="button"
                    className={styles.remove}
                    aria-label={`Remove ${o.label}`}
                    tabIndex={-1}
                    disabled={disabled}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => toggle(o.key)}
                  >
                    <X aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
            <input
              ref={inputRef}
              role="combobox"
              aria-label={label}
              aria-expanded={showList}
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={showList && shown[at] ? `${listId}-${at}` : undefined}
              // An open list takes Escape first; the dialog around it closes on the next one.
              data-dirty={showList || undefined}
              className={cx(fieldStyles.bare, styles.input)}
              placeholder={chosen.length === 0 ? placeholder : undefined}
              disabled={disabled}
              autoComplete="off"
              spellCheck={false}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setActive(0);
                setOpen(true);
              }}
              onFocus={() => setOpen(true)}
              onBlur={() => {
                setOpen(false);
                setText('');
              }}
              onKeyDown={keyDown}
            />
            <ChevronDown aria-hidden className={styles.chevron} />
          </div>
        </P.Anchor>
      </div>
      <P.Portal container={dialog}>
        <P.Content
          className={pickerStyles.list}
          id={listId}
          role="listbox"
          aria-label={label}
          aria-multiselectable
          side="bottom"
          align="start"
          sideOffset={4}
          collisionPadding={12}
          // The input keeps the focus and the keys; the list is only looked at and clicked.
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
        >
          {shown.map((o, i) => {
            const on = value.includes(o.key);
            return (
              <div
                key={o.key}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={on}
                aria-labelledby={`${listId}-${i}-label`}
                aria-describedby={o.description ? `${listId}-${i}-detail` : undefined}
                data-active={i === at || undefined}
                className={pickerStyles.option}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActive(i)}
                onClick={() => toggle(o.key)}
              >
                <span className={styles.check} aria-hidden>
                  {on && <Check />}
                </span>
                {o.leading}
                <span className={pickerStyles.optionLabel} id={`${listId}-${i}-label`}>
                  {o.label}
                </span>
                {o.description && (
                  <span className={pickerStyles.detail} id={`${listId}-${i}-detail`}>
                    {o.description}
                  </span>
                )}
              </div>
            );
          })}
          {shown.length === 0 && <div className={pickerStyles.status}>{empty}</div>}
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}
