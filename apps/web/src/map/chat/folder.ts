/*
 * The Chatlogs folder, chosen once and remembered by the browser (the File System Access API of
 * Chrome and Edge). Read only; the handle never leaves this browser.
 */

interface PickerWindow {
  showDirectoryPicker?(options: {
    id: string;
    mode: 'read';
    startIn: 'documents';
  }): Promise<FileSystemDirectoryHandle>;
}
/** Not in TypeScript's DOM types yet. */
interface Asked {
  queryPermission(options: { mode: 'read' }): Promise<PermissionState>;
  requestPermission(options: { mode: 'read' }): Promise<PermissionState>;
}

export const canReadFolders = (): boolean =>
  typeof window !== 'undefined' && typeof (window as PickerWindow).showDirectoryPicker === 'function';

/** The folder of the logs in what was picked: Chatlogs itself, or a folder above it. */
async function chatlogsIn(picked: FileSystemDirectoryHandle): Promise<FileSystemDirectoryHandle> {
  let at = picked;
  for (const name of ['EVE', 'logs', 'Chatlogs']) at = await at.getDirectoryHandle(name).catch(() => at);
  return at;
}

export async function pickFolder(): Promise<FileSystemDirectoryHandle | null> {
  try {
    const picked = await (window as PickerWindow).showDirectoryPicker!({
      id: 'eve-chatlogs',
      mode: 'read',
      startIn: 'documents',
    });
    const folder = await chatlogsIn(picked);
    await remember(folder);
    return folder;
  } catch (error) {
    if ((error as Error).name === 'AbortError') return null;
    throw error;
  }
}

export const mayRead = async (folder: FileSystemDirectoryHandle, ask: boolean): Promise<boolean> => {
  const asked = folder as unknown as Asked;
  return (await asked[ask ? 'requestPermission' : 'queryPermission']({ mode: 'read' })) === 'granted';
};

function store<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('dbk-chat', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('folder');
    open.onerror = () => reject(open.error ?? new Error('Storage is blocked'));
    open.onsuccess = () => {
      const db = open.result;
      const request = work(db.transaction('folder', mode).objectStore('folder'));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('Storage is blocked'));
      request.transaction!.oncomplete = () => db.close();
    };
  });
}

const remember = (folder: FileSystemDirectoryHandle) =>
  store('readwrite', (s) => s.put(folder, 'chatlogs')).catch(() => undefined);

export const rememberedFolder = (): Promise<FileSystemDirectoryHandle | null> =>
  store<FileSystemDirectoryHandle | undefined>('readonly', (s) => s.get('chatlogs')).then(
    (folder) => folder ?? null,
    () => null,
  );

export const forgetFolder = () => store('readwrite', (s) => s.delete('chatlogs')).catch(() => undefined);
