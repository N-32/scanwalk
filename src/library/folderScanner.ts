import type { CaptureItem } from '../types/capture.ts';
import {
  classifyByExtension,
  getExtension,
  isCompanionFile,
  isSupportedCaptureFile,
  sniffCaptureFile,
} from '../loaders/formatDetector.ts';

export interface ScannedFileEntry {
  relativePath: string;
  name: string;
  size: number;
  lastModified: number;
  file?: File;
  handle?: FileSystemFileHandle;
}

function isIgnoredPath(path: string): boolean {
  const lower = path.toLowerCase();
  return (
    lower.includes('__macosx/') ||
    lower.endsWith('.ds_store') ||
    lower.endsWith('thumbs.db')
  );
}

function getDirName(relativePath: string): string {
  const idx = relativePath.lastIndexOf('/');
  return idx >= 0 ? relativePath.slice(0, idx) : '';
}

function stripExtension(filename: string): string {
  const dot = filename.lastIndexOf('.');
  return dot > 0 ? filename.slice(0, dot) : filename;
}

/**
 * Pure grouping logic: takes a flat list of scanned file entries from a folder or drop event,
 * pairs sibling companion files (.mtl, .bin, textures) in the same directory (or subfolder
 * textures/ for glTF/OBJ), and returns clean CaptureItems.
 */
export async function groupScannedEntries(
  entries: ScannedFileEntry[]
): Promise<CaptureItem[]> {
  const byDir = new Map<string, ScannedFileEntry[]>();

  for (const entry of entries) {
    if (isIgnoredPath(entry.relativePath)) continue;
    const dir = getDirName(entry.relativePath);
    const list = byDir.get(dir) ?? [];
    list.push(entry);
    byDir.set(dir, list);
  }

  const items: CaptureItem[] = [];

  for (const [dir, dirEntries] of byDir.entries()) {
    const primaryEntries = dirEntries.filter((e) => isSupportedCaptureFile(e.name));
    const companionEntries = dirEntries.filter(
      (e) => !isSupportedCaptureFile(e.name) && isCompanionFile(e.name)
    );

    // Also include textures inside an immediate `textures/` or `images/` subfolder
    const subCompanions: ScannedFileEntry[] = [];
    for (const sub of ['textures', 'images', 'materials']) {
      const subDir = dir ? `${dir}/${sub}` : sub;
      const found = byDir.get(subDir);
      if (found) {
        for (const f of found) {
          if (isCompanionFile(f.name)) subCompanions.push(f);
        }
      }
    }

    const allCompanions = [...companionEntries, ...subCompanions];

    for (const primary of primaryEntries) {
      const ext = getExtension(primary.name);
      const needsCompanions = ext === 'obj' || ext === 'gltf' || ext === 'fbx';

      let classified = classifyByExtension(primary.name);
      if (ext === 'ply') {
        const f = primary.file ?? (primary.handle ? await primary.handle.getFile() : undefined);
        if (f) {
          classified = await sniffCaptureFile(f);
        }
      }
      if (!classified) continue;

      const companionFiles = new Map<string, File>();
      const companionHandles = new Map<string, FileSystemFileHandle>();
      let companionCount = 0;

      if (needsCompanions) {
        for (const comp of allCompanions) {
          const relKey = dir && comp.relativePath.startsWith(`${dir}/`)
            ? comp.relativePath.slice(dir.length + 1)
            : comp.name;
          if (comp.file) {
            companionFiles.set(relKey, comp.file);
            companionFiles.set(comp.name, comp.file);
            companionCount++;
          } else if (comp.handle) {
            companionHandles.set(relKey, comp.handle);
            companionHandles.set(comp.name, comp.handle);
            companionCount++;
          }
        }
      }

      const id = `file:${primary.relativePath}:${primary.size}:${primary.lastModified}`;
      items.push({
        id,
        name: stripExtension(primary.name),
        relativePath: primary.relativePath,
        kind: classified.kind,
        format: classified.format,
        sizeBytes: primary.size,
        lastModified: primary.lastModified,
        companionCount,
        appHint: classified.appHint,
        primaryFile: primary.file,
        primaryHandle: primary.handle,
        companionFiles: companionFiles.size > 0 ? companionFiles : undefined,
        companionHandles: companionHandles.size > 0 ? companionHandles : undefined,
      });
    }
  }

  items.sort((a, b) => b.lastModified - a.lastModified || a.name.localeCompare(b.name));
  return items;
}

/**
 * Recursively scans a Chromium FileSystemDirectoryHandle without reading file contents upfront.
 */
export async function scanDirectoryHandle(
  dirHandle: FileSystemDirectoryHandle,
  prefix = ''
): Promise<CaptureItem[]> {
  const entries: ScannedFileEntry[] = [];

  async function walk(handle: FileSystemDirectoryHandle, basePath: string, depth: number) {
    if (depth > 6) return;
    // FileSystemDirectoryHandle is async-iterable in modern browsers
    const iter = (handle as unknown as {
      values: () => AsyncIterable<FileSystemHandle>;
    }).values();

    for await (const child of iter) {
      const relPath = basePath ? `${basePath}/${child.name}` : child.name;
      if (isIgnoredPath(relPath)) continue;
      if (child.kind === 'directory') {
        await walk(child as FileSystemDirectoryHandle, relPath, depth + 1);
      } else if (child.kind === 'file') {
        const fileHandle = child as FileSystemFileHandle;
        if (isSupportedCaptureFile(child.name) || isCompanionFile(child.name)) {
          try {
            const file = await fileHandle.getFile();
            entries.push({
              relativePath: relPath,
              name: child.name,
              size: file.size,
              lastModified: file.lastModified,
              handle: fileHandle,
            });
          } catch {
            // Skip unreadable entry
          }
        }
      }
    }
  }

  await walk(dirHandle, prefix || dirHandle.name, 0);
  return groupScannedEntries(entries);
}

/**
 * Scans a FileList or File[] (from <input multiple>, <input webkitdirectory>, or drag-and-drop).
 */
export async function scanFileList(files: FileList | File[]): Promise<CaptureItem[]> {
  const list = Array.from(files);
  const entries: ScannedFileEntry[] = list.map((file) => {
    const webkitPath = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
    return {
      relativePath: webkitPath && webkitPath.length > 0 ? webkitPath : file.name,
      name: file.name,
      size: file.size,
      lastModified: file.lastModified,
      file,
    };
  });
  return groupScannedEntries(entries);
}

/**
 * Traverses dropped DataTransferItemList including dropped folders via webkitGetAsEntry().
 */
export async function scanDataTransfer(dataTransfer: DataTransfer): Promise<CaptureItem[]> {
  const items = Array.from(dataTransfer.items ?? []);
  const entries: ScannedFileEntry[] = [];

  type WebkitEntry = {
    isFile: boolean;
    isDirectory: boolean;
    name: string;
    fullPath: string;
    file?: (cb: (file: File) => void, err?: (e: unknown) => void) => void;
    createReader?: () => {
      readEntries: (cb: (entries: WebkitEntry[]) => void, err?: (e: unknown) => void) => void;
    };
  };

  const readEntry = async (entry: WebkitEntry, depth: number): Promise<void> => {
    if (depth > 6) return;
    if (entry.isFile && entry.file) {
      const file = await new Promise<File | null>((resolve) => {
        entry.file!(
          (f) => resolve(f),
          () => resolve(null)
        );
      });
      if (file) {
        const relPath = entry.fullPath.replace(/^\/+/, '') || file.name;
        entries.push({
          relativePath: relPath,
          name: file.name,
          size: file.size,
          lastModified: file.lastModified,
          file,
        });
      }
    } else if (entry.isDirectory && entry.createReader) {
      const reader = entry.createReader();
      let batch: WebkitEntry[] = [];
      do {
        batch = await new Promise<WebkitEntry[]>((resolve) => {
          reader.readEntries(
            (res) => resolve(res),
            () => resolve([])
          );
        });
        for (const child of batch) {
          await readEntry(child, depth + 1);
        }
      } while (batch.length > 0);
    }
  };

  let usedEntriesApi = false;
  for (const item of items) {
    const getEntry = (item as DataTransferItem & { webkitGetAsEntry?: () => WebkitEntry | null })
      .webkitGetAsEntry;
    if (typeof getEntry === 'function') {
      const entry = getEntry.call(item);
      if (entry) {
        usedEntriesApi = true;
        await readEntry(entry, 0);
      }
    }
  }

  if (usedEntriesApi && entries.length > 0) {
    return groupScannedEntries(entries);
  }
  return scanFileList(dataTransfer.files);
}
