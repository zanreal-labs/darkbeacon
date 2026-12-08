/**
 * Puts text on the clipboard: the Clipboard API where the page may use it, else the old way
 * through a hidden text field and `execCommand('copy')` (plain http on a LAN address, older
 * embedded browsers). Resolves to whether it worked.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    // Outside a secure context the API is missing or refuses: the fallback takes over either way.
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Refused (no permission, the document lost focus): try the fallback.
  }
  return copyWithSelection(text);
}

function copyWithSelection(text: string): boolean {
  if (typeof document === 'undefined') return false;
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  // Off screen and out of the layout, so nothing scrolls or flashes.
  field.style.position = 'fixed';
  field.style.top = '-1000px';
  field.style.opacity = '0';
  const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  document.body.appendChild(field);
  field.select();
  let copied: boolean;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  }
  field.remove();
  focused?.focus();
  return copied;
}
