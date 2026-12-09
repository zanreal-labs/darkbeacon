'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Search, X } from 'lucide-react';
import { Popover as P } from 'radix-ui';
import { Avatar } from './Avatar';
import { IconButton, Spinner } from './Button';
import { cx } from './cx';
import { useFieldControl } from './Field';
import fieldStyles from './field.module.css';
import styles from './picker.module.css';

export interface PickerOption {
  /** Unique within the results. */
  key: string;
  label: string;
  /** A ticker, a server name, a second line. */
  detail?: string | null;
  imageUrl?: string | null;
  /** Shown before the label, e.g. a system's security pill. */
  leading?: ReactNode;
  /** Rounded square images (logos), circles otherwise (people). */
  shape?: 'circle' | 'rounded';
}

export interface PickerResults<T extends PickerOption> {
  options: T[];
  /** Shown under the results, e.g. how to get better ones. */
  note?: ReactNode;
}

export interface SearchPickerProps<T extends PickerOption> {
  /** The picked option, or null. */
  value: T | null;
  onChange(value: T | null): void;
  /** Answers a search; `cacheKey` keeps answers apart (e.g. the kind of thing searched). */
  search(text: string): Promise<PickerResults<T>>;
  cacheKey: readonly unknown[];
  placeholder?: string;
  /**
   * Fewer characters than this are not searched. 0: `search('')` answers on focus, before
   * anything is typed (suggestions, shown in the same rows as results).
   */
  minLength?: number;
  /**
   * How long typing must pause before a search, in ms. 0 for searches that cost nothing (in the
   * browser): they show no spinner either.
   */
  debounce?: number;
  /** What to say when nothing matched. */
  empty?: ReactNode;
  disabled?: boolean;
  /** A control at the end of the empty field (e.g. removing a row), where × sits once picked. */
  trailing?: ReactNode;
  /** No border or fill of its own: the field is part of a card that draws them. */
  bare?: boolean;
  /** What × on a picked value does, for screen readers and tests (default "Choose another"). */
  clearLabel?: string;
  /**
   * The list opens when the field gets the focus (default). False: only on a click or typing, so
   * a picker a dialog focuses first does not cover the dialog with its list.
   */
  openOnFocus?: boolean;
  /** On the picker's outer box (its width where it sits). */
  className?: string;
  /** The list at least this wide, when the field may be narrower (a phone's top bar). */
  listMinWidth?: number;
  'aria-label'?: string;
}

/**
 * A search-as-you-type picker: names in, a choice of people, corporations, alliances or servers
 * out, never a raw id. The list opens under the input; arrows move, Enter picks, Escape closes.
 */
export function SearchPicker<T extends PickerOption>({
  value,
  onChange,
  search,
  cacheKey,
  placeholder,
  minLength = 1,
  debounce = 250,
  empty = 'Nothing found',
  disabled,
  trailing,
  bare,
  clearLabel = 'Choose another',
  openOnFocus = true,
  className,
  listMinWidth,
  ...aria
}: SearchPickerProps<T>) {
  const field = useFieldControl();
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [debounced, setDebounced] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  // Inside a modal dialog the list must stay in the dialog (the dialog blocks pointer and focus
  // outside itself), so it is portalled there; anywhere else to the end of the page.
  const [dialog, setDialog] = useState<HTMLElement | null>(null);
  // A new ref callback each render is called with null first: that is no move out of the dialog
  // (it would mount the list anew, losing the press on an option).
  const placeIn = (el: HTMLDivElement | null) => {
    if (!el) return;
    const host = el.closest<HTMLElement>('[role="dialog"]');
    if (host !== dialog) setDialog(host);
  };

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(text.trim()), debounce);
    return () => clearTimeout(timer);
  }, [text, debounce]);

  const enabled = debounced.length >= minLength;
  const results = useQuery({
    queryKey: ['picker', ...cacheKey, debounced],
    queryFn: () => search(debounced),
    enabled,
    staleTime: 5 * 60_000,
    retry: false,
    // The previous answer stays while the next one comes, so the list never blinks empty.
    placeholderData: keepPreviousData,
  });
  const options = enabled ? (results.data?.options ?? []) : [];
  const waiting = results.isPending || (results.isPlaceholderData && options.length === 0);

  const pick = (option: T) => {
    onChange(option);
    setText('');
    setDebounced('');
    setOpen(false);
  };

  if (value) {
    return (
      <div
        className={cx(fieldStyles.control, styles.chosen, className)}
        data-disabled={disabled || undefined}
        data-bare={bare || undefined}
      >
        {value.imageUrl !== undefined && (
          <Avatar src={value.imageUrl} name={value.label} size={22} shape={value.shape ?? 'circle'} />
        )}
        {value.leading}
        <span className={styles.chosenLabel} id={field?.id}>
          {value.label}
          {value.detail && <span className={styles.detail}>{value.detail}</span>}
        </span>
        <IconButton
          size="sm"
          label={clearLabel}
          icon={<X />}
          disabled={disabled}
          tooltip={false}
          onClick={() => {
            onChange(null);
            requestAnimationFrame(() => inputRef.current?.focus());
          }}
        />
      </div>
    );
  }

  const keyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((i) => Math.min(i + 1, Math.max(options.length - 1, 0)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      // Not while the list still shows the answer to earlier text.
      if (open && options[active] && !results.isPlaceholderData) {
        e.preventDefault();
        pick(options[active]);
      }
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  // Nothing to suggest before typing: no list at all, rather than "nothing found".
  const nothingToSuggest = text.trim() === '' && !waiting && options.length === 0 && !results.isError;
  const showList = open && text.trim().length >= minLength && !nothingToSuggest;
  // The list floats over the page (a portal), so a picker inside a scrolling panel neither
  // stretches that panel nor gets cut off by it; it flips above the field when there is no room.
  return (
    <P.Root open={showList}>
      <div className={cx(styles.picker, className)} ref={placeIn}>
        <P.Anchor asChild>
          <div className={fieldStyles.control} data-bare={bare || undefined}>
            <Search aria-hidden />
            <input
              ref={inputRef}
              id={field?.id}
              aria-describedby={field?.describedBy}
              aria-invalid={field?.invalid || undefined}
              aria-label={aria['aria-label']}
              role="combobox"
              aria-expanded={showList}
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={showList && options[active] ? `${listId}-${active}` : undefined}
              className={fieldStyles.bare}
              placeholder={placeholder}
              disabled={disabled}
              autoComplete="off"
              spellCheck={false}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setActive(0);
                setOpen(true);
              }}
              onFocus={() => openOnFocus && setOpen(true)}
              onClick={() => setOpen(true)}
              onBlur={() => setTimeout(() => setOpen(false), 120)}
              onKeyDown={keyDown}
            />
            {results.isFetching && enabled && debounce > 0 && <Spinner label="Searching" />}
            {trailing}
          </div>
        </P.Anchor>
      </div>
      <P.Portal container={dialog}>
        <P.Content
          className={styles.list}
          style={listMinWidth ? { minWidth: listMinWidth } : undefined}
          id={listId}
          role="listbox"
          aria-label="Results"
          side="bottom"
          align="start"
          sideOffset={4}
          collisionPadding={12}
          // The input keeps the focus and the keys; the list is only looked at and clicked.
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
        >
          {options.map((o, i) => (
            <div
              key={o.key}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              data-active={i === active || undefined}
              className={styles.option}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(i)}
              onClick={() => pick(o)}
            >
              {o.imageUrl !== undefined && (
                <Avatar src={o.imageUrl} name={o.label} size={24} shape={o.shape ?? 'circle'} />
              )}
              {o.leading}
              <span className={styles.optionLabel}>{o.label}</span>
              {o.detail && <span className={styles.detail}>{o.detail}</span>}
            </div>
          ))}
          {enabled && results.isSuccess && !waiting && options.length === 0 && (
            <div className={styles.status}>{empty}</div>
          )}
          {(!enabled || waiting) && <div className={styles.status}>Searching…</div>}
          {results.isError && (
            <div className={styles.status} role="alert">
              {results.error instanceof Error ? results.error.message : 'Search failed. Try again.'}
            </div>
          )}
          {results.data?.note && <div className={styles.note}>{results.data.note}</div>}
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}
