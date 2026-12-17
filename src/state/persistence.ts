import type { PersistedCaptureMeta, ViewerSettings } from '../types/capture.ts';
import { DEFAULT_VIEWER_SETTINGS } from '../types/capture.ts';

const DB_NAME = 'scanwalk-db';
const DB_VERSION = 1;
const STORE_META = 'captureMeta';
const STORE_HANDLES = 'folderHandles';
const STORE_PREFS = 'preferences';

interface FolderHandleRecord {
  id: string;
  name: string;
  handle: FileSystemDirectoryHandle;
  savedAt: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB unavailable'));
  }
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_HANDLES)) {
          db.createObjectStore(STORE_HANDLES, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_PREFS)) {
          db.createObjectStore(STORE_PREFS, { keyPath: 'id' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB'));
    });
  }
  return dbPromise;
}

export async function getCaptureMeta(id: string): Promise<PersistedCaptureMeta | null> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_META, 'readonly');
      const req = tx.objectStore(STORE_META).get(id);
      req.onsuccess = () => resolve((req.result as PersistedCaptureMeta | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function getAllCaptureMeta(): Promise<Map<string, PersistedCaptureMeta>> {
  const map = new Map<string, PersistedCaptureMeta>();
  try {
    const db = await openDb();
    const items = await new Promise<PersistedCaptureMeta[]>((resolve, reject) => {
      const tx = db.transaction(STORE_META, 'readonly');
      const req = tx.objectStore(STORE_META).getAll();
      req.onsuccess = () => resolve((req.result as PersistedCaptureMeta[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    for (const item of items) {
      map.set(item.id, item);
    }
  } catch {
    // Graceful no-op when IndexedDB is unavailable
  }
  return map;
}

export async function saveCaptureMeta(
  id: string,
  patch: Partial<Omit<PersistedCaptureMeta, 'id' | 'updatedAt'>>
): Promise<void> {
  try {
    const existing = (await getCaptureMeta(id)) ?? { id, updatedAt: Date.now() };
    const merged: PersistedCaptureMeta = {
      ...existing,
      ...patch,
      id,
      updatedAt: Date.now(),
    };
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_META, 'readwrite');
      tx.objectStore(STORE_META).put(merged);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore quota / private browsing errors
  }
}

export async function saveRecentFolderHandle(handle: FileSystemDirectoryHandle): Promise<void> {
  try {
    const db = await openDb();
    const record: FolderHandleRecord = {
      id: 'last-folder',
      name: handle.name,
      handle,
      savedAt: Date.now(),
    };
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_HANDLES, 'readwrite');
      tx.objectStore(STORE_HANDLES).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage errors
  }
}

export async function getRecentFolderHandle(): Promise<FolderHandleRecord | null> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_HANDLES, 'readonly');
      const req = tx.objectStore(STORE_HANDLES).get('last-folder');
      req.onsuccess = () => resolve((req.result as FolderHandleRecord | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function loadViewerSettings(): Promise<ViewerSettings> {
  try {
    const db = await openDb();
    const record = await new Promise<{ id: string; value: Partial<ViewerSettings> } | undefined>(
      (resolve, reject) => {
        const tx = db.transaction(STORE_PREFS, 'readonly');
        const req = tx.objectStore(STORE_PREFS).get('viewer-settings');
        req.onsuccess = () =>
          resolve(req.result as { id: string; value: Partial<ViewerSettings> } | undefined);
        req.onerror = () => reject(req.error);
      }
    );
    if (record?.value) {
      return { ...DEFAULT_VIEWER_SETTINGS, ...record.value };
    }
  } catch {
    // Fallback to defaults
  }
  return { ...DEFAULT_VIEWER_SETTINGS };
}

export async function saveViewerSettings(settings: ViewerSettings): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PREFS, 'readwrite');
      tx.objectStore(STORE_PREFS).put({ id: 'viewer-settings', value: settings });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage errors
  }
}
