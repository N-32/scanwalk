import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Upload } from 'lucide-react';
import type {
  CameraTelemetry,
  CameraViewpoint,
  CaptureItem,
  NavMode,
  OrientationPreset,
  OrientationTransform,
  ViewerSettings,
} from './types/capture.ts';
import {
  DEFAULT_VIEWER_SETTINGS,
  IDENTITY_ORIENTATION,
} from './types/capture.ts';
import { BUILT_IN_DEMOS } from './loaders/demoScenes.ts';
import {
  scanDataTransfer,
  scanDirectoryHandle,
  scanFileList,
} from './library/folderScanner.ts';
import {
  getAllCaptureMeta,
  getCaptureMeta,
  getRecentFolderHandle,
  loadViewerSettings,
  saveCaptureMeta,
  saveRecentFolderHandle,
  saveViewerSettings,
} from './state/persistence.ts';
import { CaptureViewer } from './viewer/CaptureViewer.ts';
import type { MinimapSnapshot } from './viewer/minimap/MinimapRenderer.ts';
import {
  parseTourSidecar,
  serializeTourSidecar,
} from './viewer/tour/TourController.ts';
import { EmptyStateOverlay } from './components/EmptyStateOverlay.tsx';
import { LevelingPanel } from './components/LevelingPanel.tsx';
import { LibraryDrawer } from './components/LibraryDrawer.tsx';
import { MinimapWidget } from './components/MinimapWidget.tsx';
import { ShortcutsModal } from './components/ShortcutsModal.tsx';
import { TopBar } from './components/TopBar.tsx';
import { TouchControls } from './components/TouchControls.tsx';
import { TourDock } from './components/TourDock.tsx';

type WindowWithDirPicker = Window & {
  showDirectoryPicker?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
};

export default function App() {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<CaptureViewer | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const tourInputRef = useRef<HTMLInputElement | null>(null);

  const [library, setLibrary] = useState<CaptureItem[]>(() => [...BUILT_IN_DEMOS]);
  const [activeCapture, setActiveCapture] = useState<CaptureItem | null>(null);
  const activeCaptureRef = useRef<CaptureItem | null>(null);
  useEffect(() => {
    activeCaptureRef.current = activeCapture;
  }, [activeCapture]);

  const [navMode, setNavMode] = useState<NavMode>('walk');
  const [settings, setSettings] = useState<ViewerSettings>(() => ({
    ...DEFAULT_VIEWER_SETTINGS,
    showTouchControls:
      typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches,
  }));
  const settingsRef = useRef(settings);
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  const [orientation, setOrientation] = useState<OrientationTransform>({ ...IDENTITY_ORIENTATION });
  const [viewpoints, setViewpoints] = useState<CameraViewpoint[]>([]);
  const [importedCameras, setImportedCameras] = useState<CameraViewpoint[]>([]);
  const [tourPlaying, setTourPlaying] = useState(false);
  const [activeVpIndex, setActiveVpIndex] = useState(0);
  const [tourLoop, setTourLoop] = useState(true);

  const [minimapVisible, setMinimapVisible] = useState(true);
  const [minimapSnapshot, setMinimapSnapshot] = useState<MinimapSnapshot | null>(null);
  const [telemetry, setTelemetry] = useState<CameraTelemetry | null>(null);

  const [libraryOpen, setLibraryOpen] = useState(false);
  const [levelingOpen, setLevelingOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [floorPickCount, setFloorPickCount] = useState(-1);

  const [loadingMessage, setLoadingMessage] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [folderName, setFolderName] = useState<string | null>(null);
  const [recentFolderName, setRecentFolderName] = useState<string | null>(null);
  const recentFolderHandleRef = useRef<FileSystemDirectoryHandle | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3400);
  }, []);

  // Hydrate persisted settings, thumbnails, and recent folder handle on startup
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [loadedSettings, allMeta, recentFolder] = await Promise.all([
        loadViewerSettings(),
        getAllCaptureMeta(),
        getRecentFolderHandle(),
      ]);
      if (cancelled) return;
      setSettings((prev) => ({
        ...loadedSettings,
        showTouchControls: loadedSettings.showTouchControls || prev.showTouchControls,
      }));
      viewerRef.current?.applySettings(loadedSettings);

      if (allMeta.size > 0) {
        setLibrary((prev) =>
          prev.map((item) => {
            const meta = allMeta.get(item.id);
            return meta
              ? {
                  ...item,
                  thumbnailDataUrl: meta.thumbnailDataUrl ?? item.thumbnailDataUrl,
                  stats: meta.stats ?? item.stats,
                }
              : item;
          })
        );
      }

      if (recentFolder) {
        recentFolderHandleRef.current = recentFolder.handle;
        setRecentFolderName(recentFolder.name);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  // Mount Three.js + Spark CaptureViewer once
  useEffect(() => {
    const container = viewportRef.current;
    if (!container) return;

    const viewer = new CaptureViewer(container, {
      onTelemetry: (t) => setTelemetry(t),
      onOrientationChange: (ori) => {
        setOrientation(ori);
        const cur = activeCaptureRef.current;
        if (cur) {
          void saveCaptureMeta(cur.id, { orientation: ori });
        }
      },
      onMinimapReady: (snap) => setMinimapSnapshot(snap),
      onFloorPickProgress: (count) => {
        setFloorPickCount(count);
        if (count === 3) {
          showToast('Floor leveled from 3 picked points');
        }
      },
      onTourStateChange: (playing, idx) => {
        setTourPlaying(playing);
        setActiveVpIndex(idx);
      },
    });

    viewer.applySettings(settingsRef.current);
    viewerRef.current = viewer;

    return () => {
      viewer.dispose();
      viewerRef.current = null;
    };
  }, [showToast]);

  const openCapture = useCallback(
    async (item: CaptureItem) => {
      const viewer = viewerRef.current;
      if (!viewer) return;

      setLoadingMessage(`Loading ${item.name}...`);
      setImportedCameras([]);
      setFloorPickCount(-1);

      try {
        const saved = await getCaptureMeta(item.id);
        const loaded = await viewer.loadCapture(
          item,
          saved?.orientation,
          settingsRef.current,
          (msg) => setLoadingMessage(msg)
        );

        const updatedItem: CaptureItem = {
          ...item,
          kind: loaded.kind,
          format: loaded.format,
          stats: loaded.stats,
        };

        setActiveCapture(updatedItem);
        setOrientation(viewer.getOrientation());
        setImportedCameras(loaded.importedCameras);

        const initialVps =
          saved?.viewpoints && saved.viewpoints.length > 0
            ? saved.viewpoints
            : loaded.starterViewpoints ?? [];
        setViewpoints(initialVps);
        viewer.setTourViewpoints(initialVps);
        viewer.setTourLoop(tourLoop);
        setActiveVpIndex(0);

        // Capture a fresh cover thumbnail on first load (give Spark splats a brief beat to complete initial sort)
        const snapCover = () => {
          if (activeCaptureRef.current?.id !== item.id) return;
          const thumb = saved?.thumbnailDataUrl ?? viewer.captureThumbnail(320, 192);
          if (thumb) {
            setLibrary((prev) =>
              prev.map((c) =>
                c.id === item.id
                  ? { ...c, thumbnailDataUrl: thumb, stats: loaded.stats, kind: loaded.kind, format: loaded.format }
                  : c
              )
            );
            setActiveCapture((prev) =>
              prev && prev.id === item.id ? { ...prev, thumbnailDataUrl: thumb } : prev
            );
            void saveCaptureMeta(item.id, {
              thumbnailDataUrl: thumb,
              stats: loaded.stats,
              orientation: viewer.getOrientation(),
              viewpoints: initialVps,
            });
          }
        };
        if (loaded.kind === 'splat') {
          window.setTimeout(snapCover, 450);
        } else {
          requestAnimationFrame(snapCover);
        }

        if (loaded.stats.decimatedFrom) {
          showToast(
            `Decimated large cloud (${(loaded.stats.decimatedFrom / 1e6).toFixed(1)}M → ${(loaded.stats.elementCount / 1e6).toFixed(1)}M pts)`
          );
        } else if (loaded.importedCameras.length > 0) {
          showToast(`Detected ${loaded.importedCameras.length} capture cameras in bundle`);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to load capture.';
        showToast(msg);
      } finally {
        setLoadingMessage(null);
      }
    },
    [showToast, tourLoop]
  );

  const mergeIntoLibrary = useCallback(
    async (incoming: CaptureItem[], autoOpenFirst: boolean) => {
      if (incoming.length === 0) {
        showToast('No supported 3D capture files found.');
        return;
      }
      const allMeta = await getAllCaptureMeta();
      const hydrated = incoming.map((item) => {
        const meta = allMeta.get(item.id);
        return meta
          ? {
              ...item,
              thumbnailDataUrl: meta.thumbnailDataUrl ?? item.thumbnailDataUrl,
              stats: meta.stats ?? item.stats,
            }
          : item;
      });

      setLibrary((prev) => {
        const existingIds = new Set(hydrated.map((i) => i.id));
        const kept = prev.filter((p) => !existingIds.has(p.id));
        return [...hydrated, ...kept];
      });

      if (autoOpenFirst) {
        await openCapture(hydrated[0]);
      } else {
        setLibraryOpen(true);
        showToast(`Indexed ${hydrated.length} capture${hydrated.length === 1 ? '' : 's'}`);
      }
    },
    [openCapture, showToast]
  );

  const handleOpenFolder = useCallback(async () => {
    const picker = (window as WindowWithDirPicker).showDirectoryPicker;
    if (typeof picker === 'function') {
      try {
        const dirHandle = await picker({ mode: 'read' });
        setLoadingMessage(`Scanning "${dirHandle.name}"...`);
        const scanned = await scanDirectoryHandle(dirHandle);
        setFolderName(dirHandle.name);
        recentFolderHandleRef.current = dirHandle;
        setRecentFolderName(dirHandle.name);
        void saveRecentFolderHandle(dirHandle);
        setLoadingMessage(null);
        await mergeIntoLibrary(scanned, scanned.length === 1);
      } catch (err) {
        setLoadingMessage(null);
        if (err instanceof DOMException && err.name === 'AbortError') return;
        folderInputRef.current?.click();
      }
      return;
    }
    folderInputRef.current?.click();
  }, [mergeIntoLibrary]);

  const handleReconnectFolder = useCallback(async () => {
    const handle = recentFolderHandleRef.current;
    if (!handle) return;
    try {
      const h = handle as FileSystemDirectoryHandle & {
        requestPermission?: (opts: { mode: 'read' }) => Promise<PermissionState>;
      };
      const perm = (await h.requestPermission?.({ mode: 'read' })) ?? 'granted';
      if (perm !== 'granted') {
        showToast('Folder permission was not granted.');
        return;
      }
      setLoadingMessage(`Scanning "${handle.name}"...`);
      const scanned = await scanDirectoryHandle(handle);
      setFolderName(handle.name);
      setLoadingMessage(null);
      await mergeIntoLibrary(scanned, false);
    } catch {
      setLoadingMessage(null);
      showToast('Could not reconnect folder. Please pick it again.');
    }
  }, [mergeIntoLibrary, showToast]);

  const handleUpdateSettings = useCallback((patch: Partial<ViewerSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      viewerRef.current?.applySettings(next);
      void saveViewerSettings(next);
      return next;
    });
  }, []);

  const handleChangeNavMode = useCallback((mode: NavMode) => {
    setNavMode(mode);
    viewerRef.current?.setNavMode(mode);
  }, []);

  const handleToggleLeveling = useCallback(() => {
    setLevelingOpen((prev) => {
      const next = !prev;
      viewerRef.current?.setLevelingPanelOpen(next);
      return next;
    });
  }, []);

  const persistViewpoints = useCallback((next: CameraViewpoint[]) => {
    setViewpoints(next);
    viewerRef.current?.setTourViewpoints(next);
    const cur = activeCaptureRef.current;
    if (cur) {
      void saveCaptureMeta(cur.id, { viewpoints: next });
    }
  }, []);

  const handleAddViewpoint = useCallback(() => {
    const viewer = viewerRef.current;
    if (!viewer || !activeCaptureRef.current) return;
    const vp = viewer.captureCurrentViewpoint(`View ${viewpoints.length + 1}`);
    const next = [...viewpoints, vp];
    persistViewpoints(next);
    setActiveVpIndex(next.length - 1);
    showToast(`Saved "${vp.name}"`);
  }, [viewpoints, persistViewpoints, showToast]);

  const handleDeleteViewpoint = useCallback(
    (id: string) => {
      const next = viewpoints.filter((v) => v.id !== id);
      persistViewpoints(next);
    },
    [viewpoints, persistViewpoints]
  );

  const handleRenameViewpoint = useCallback(
    (id: string, name: string) => {
      const next = viewpoints.map((v) => (v.id === id ? { ...v, name } : v));
      persistViewpoints(next);
    },
    [viewpoints, persistViewpoints]
  );

  const handleSelectViewpoint = useCallback((vp: CameraViewpoint, index: number) => {
    viewerRef.current?.jumpToViewpoint(vp);
    setNavMode(vp.navMode);
    setActiveVpIndex(index);
  }, []);

  const handleStepViewpoint = useCallback(
    (delta: number) => {
      if (viewpoints.length === 0) return;
      const nextIdx = (activeVpIndex + delta + viewpoints.length) % viewpoints.length;
      handleSelectViewpoint(viewpoints[nextIdx], nextIdx);
    },
    [viewpoints, activeVpIndex, handleSelectViewpoint]
  );

  const handleImportBundleCameras = useCallback(() => {
    if (importedCameras.length === 0) return;
    const next = [...viewpoints, ...importedCameras];
    persistViewpoints(next);
    setImportedCameras([]);
    showToast(`Imported ${importedCameras.length} capture cameras into tour`);
  }, [importedCameras, viewpoints, persistViewpoints, showToast]);

  const handleExportTour = useCallback(() => {
    if (!activeCapture || viewpoints.length === 0) return;
    const json = serializeTourSidecar(activeCapture.name, orientation, viewpoints);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeCapture.name.replace(/[^a-z0-9_-]+/gi, '_')}.scanwalk.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('Exported tour & orientation JSON');
  }, [activeCapture, orientation, viewpoints, showToast]);

  const handleImportTourFile = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        const sidecar = parseTourSidecar(text);
        persistViewpoints(sidecar.viewpoints);
        if (viewerRef.current) {
          const ori = sidecar.orientation;
          viewerRef.current.setFineOrientation(
            ori.pitchDeg,
            ori.rollDeg,
            ori.yawDeg,
            ori.floorY
          );
        }
        showToast(`Loaded ${sidecar.viewpoints.length} viewpoints from tour`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Invalid tour JSON');
      }
    },
    [persistViewpoints, showToast]
  );

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
      ) {
        return;
      }

      if (e.key === '?' || (e.shiftKey && e.key === '/')) {
        e.preventDefault();
        setShortcutsOpen((prev) => !prev);
        return;
      }
      if (e.key === 'Escape') {
        setShortcutsOpen(false);
        if (floorPickCount >= 0) viewerRef.current?.cancelFloorPicking();
        return;
      }
      if (e.key === 'Tab') {
        e.preventDefault();
        setLibraryOpen((prev) => !prev);
        return;
      }
      if (!activeCaptureRef.current) return;

      switch (e.key.toLowerCase()) {
        case '1':
          handleChangeNavMode('walk');
          break;
        case '2':
          handleChangeNavMode('fly');
          break;
        case '3':
          handleChangeNavMode('orbit');
          break;
        case 'o':
          handleToggleLeveling();
          break;
        case 'b':
          e.preventDefault();
          handleAddViewpoint();
          break;
        case 'm':
          setMinimapVisible((prev) => !prev);
          break;
        case 'g':
          handleUpdateSettings({ showFloorGrid: !settingsRef.current.showFloorGrid });
          break;
        case 'l':
          viewerRef.current?.togglePointerLock();
          break;
        case 'r':
          viewerRef.current?.recenterView();
          break;
        case ' ':
          if (viewpoints.length >= 2 && navMode === 'orbit') {
            e.preventDefault();
            viewerRef.current?.toggleTourPlayback();
          }
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    floorPickCount,
    handleAddViewpoint,
    handleChangeNavMode,
    handleToggleLeveling,
    handleUpdateSettings,
    navMode,
    viewpoints.length,
  ]);

  return (
    <div
      className={`sw-app ${libraryOpen ? 'is-library-open' : ''} ${levelingOpen && activeCapture ? 'is-leveling-open' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingOver(false);
      }}
      onDrop={async (e) => {
        e.preventDefault();
        setIsDraggingOver(false);
        setLoadingMessage('Inspecting dropped captures...');
        try {
          const items = await scanDataTransfer(e.dataTransfer);
          setLoadingMessage(null);
          await mergeIntoLibrary(items, true);
        } catch (err) {
          setLoadingMessage(null);
          showToast(err instanceof Error ? err.message : 'Failed to inspect dropped files.');
        }
      }}
    >
      {/* Hidden native inputs for universal file/folder/tour picking */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".spz,.splat,.ksplat,.sog,.ply,.glb,.gltf,.obj,.mtl,.usdz,.fbx,.las,.laz,.xyz,.pts,.asc,.zip,.png,.jpg,.jpeg,.webp,.bin"
        hidden
        onChange={async (e) => {
          const files = e.target.files;
          if (!files || files.length === 0) return;
          const items = await scanFileList(files);
          e.target.value = '';
          await mergeIntoLibrary(items, true);
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        webkitdirectory=""
        hidden
        onChange={async (e) => {
          const files = e.target.files;
          if (!files || files.length === 0) return;
          const firstRel = (files[0] as File & { webkitRelativePath?: string }).webkitRelativePath;
          if (firstRel && firstRel.includes('/')) {
            setFolderName(firstRel.split('/')[0]);
          }
          const items = await scanFileList(files);
          e.target.value = '';
          await mergeIntoLibrary(items, items.length === 1);
        }}
      />
      <input
        ref={tourInputRef}
        type="file"
        accept=".json,.scanwalk.json"
        hidden
        onChange={async (e) => {
          const file = e.target.files?.[0];
          if (file) await handleImportTourFile(file);
          e.target.value = '';
        }}
      />

      {/* Full-bleed WebGL2 + Spark 3D Viewport */}
      <div ref={viewportRef} className="sw-viewport" />

      <TopBar
        activeCapture={activeCapture}
        libraryCount={library.length}
        navMode={navMode}
        levelingOpen={levelingOpen}
        libraryOpen={libraryOpen}
        settings={settings}
        onToggleLibrary={() => setLibraryOpen((o) => !o)}
        onOpenFiles={() => fileInputRef.current?.click()}
        onOpenFolder={handleOpenFolder}
        onChangeNavMode={handleChangeNavMode}
        onToggleLeveling={handleToggleLeveling}
        onRecenter={() => viewerRef.current?.recenterView()}
        onUpdateSettings={handleUpdateSettings}
        onTogglePointerLock={() => viewerRef.current?.togglePointerLock()}
        onOpenShortcuts={() => setShortcutsOpen(true)}
      />

      {!activeCapture && !loadingMessage && (
        <EmptyStateOverlay
          onOpenFiles={() => fileInputRef.current?.click()}
          onOpenFolder={handleOpenFolder}
          onSelectDemo={(demo) => void openCapture(demo)}
        />
      )}

      <LibraryDrawer
        open={libraryOpen}
        items={library}
        activeId={activeCapture?.id ?? null}
        recentFolderName={recentFolderName}
        folderName={folderName}
        onClose={() => setLibraryOpen(false)}
        onSelectCapture={(item) => void openCapture(item)}
        onOpenFolder={handleOpenFolder}
        onReconnectFolder={() => void handleReconnectFolder()}
        onOpenFiles={() => fileInputRef.current?.click()}
      />

      <LevelingPanel
        open={levelingOpen && Boolean(activeCapture)}
        orientation={orientation}
        floorPickCount={floorPickCount}
        onClose={() => {
          setLevelingOpen(false);
          viewerRef.current?.setLevelingPanelOpen(false);
        }}
        onAutoLevel={() => {
          const next = viewerRef.current?.runAutoLevel();
          if (next) showToast('Auto-leveled horizon and floor plane');
        }}
        onStartFloorPick={() => viewerRef.current?.startFloorPicking()}
        onCancelFloorPick={() => viewerRef.current?.cancelFloorPicking()}
        onPreset={(preset: OrientationPreset) => {
          viewerRef.current?.setOrientationPreset(preset);
        }}
        onRotateStep={(axis, deg) => {
          viewerRef.current?.rotateStep(axis, deg);
        }}
        onFineChange={(pitch, roll, yaw, floorY) => {
          viewerRef.current?.setFineOrientation(pitch, roll, yaw, floorY);
        }}
        onReset={() => {
          viewerRef.current?.resetOrientation();
          showToast('Reset orientation to capture default');
        }}
      />

      {activeCapture && (
        <>
          <TourDock
            viewpoints={viewpoints}
            importedCameraCount={importedCameras.length}
            isPlaying={tourPlaying}
            activeIndex={activeVpIndex}
            loop={tourLoop}
            onAddViewpoint={handleAddViewpoint}
            onSelectViewpoint={handleSelectViewpoint}
            onDeleteViewpoint={handleDeleteViewpoint}
            onRenameViewpoint={handleRenameViewpoint}
            onTogglePlay={() => viewerRef.current?.toggleTourPlayback()}
            onStep={handleStepViewpoint}
            onToggleLoop={() => {
              setTourLoop((prev) => {
                const next = !prev;
                viewerRef.current?.setTourLoop(next);
                return next;
              });
            }}
            onImportBundleCameras={handleImportBundleCameras}
            onExportTour={handleExportTour}
            onImportTour={() => tourInputRef.current?.click()}
          />

          <MinimapWidget
            visible={minimapVisible}
            snapshot={minimapSnapshot}
            telemetry={telemetry}
            viewpoints={viewpoints}
            onToggleVisible={() => setMinimapVisible((v) => !v)}
            onTeleportXZ={(x, z) => viewerRef.current?.teleportToXZ(x, z)}
          />

          <TouchControls
            visible={settings.showTouchControls}
            navMode={navMode}
            onStickMove={(x, y) => viewerRef.current?.setTouchStick(x, y)}
            onVerticalChange={(v) => viewerRef.current?.setTouchVertical(v)}
            onLookDelta={(dx, dy) => viewerRef.current?.applyTouchLook(dx, dy)}
          />
        </>
      )}

      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

      {loadingMessage && (
        <div className="sw-loading-overlay" role="status" aria-live="polite">
          <div className="sw-loading-pill">
            <Loader2 size={18} className="sw-spin" />
            <span>{loadingMessage}</span>
          </div>
        </div>
      )}

      {isDraggingOver && (
        <div className="sw-drop-overlay">
          <div className="sw-drop-box">
            <Upload size={34} />
            <strong>Drop 3D Capture Files, Folders, or ZIP Bundles</strong>
            <span>.spz · .splat · .ply · .glb · .obj+.mtl · .usdz · .fbx · .las/.laz · .xyz · .zip</span>
          </div>
        </div>
      )}

      {toast && (
        <div className="sw-toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}
