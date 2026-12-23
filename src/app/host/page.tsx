"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  Camera,
  History,
  ImagePlus,
  QrCode,
  RefreshCw,
} from "lucide-react";
import { CameraStage } from "@/components/CameraStage";
import { HostControls } from "@/components/HostControls";
import { PairingModal } from "@/components/PairingModal";
import { StatusHeader } from "@/components/StatusHeader";
import { TextTraceModal } from "@/components/TextTraceModal";
import { useCamera } from "@/hooks/useCamera";
import { useTimelapse } from "@/hooks/useTimelapse";
import { useTouchGestures, type GestureDelta } from "@/hooks/useTouchGestures";
import { useTraceSession, type SyncedImage } from "@/hooks/useTraceSession";
import { useWakeLock } from "@/hooks/useWakeLock";
import {
  applyTraceFilter,
  clearFilterCache,
  fileToNormalizedDataUrl,
} from "@/lib/imageFilters";
import {
  DEFAULT_OVERLAY_TRANSFORM,
  type FilterMode,
  type GridMode,
  type OverlayTransform,
  type PerspectiveCorners,
  type RemoteCommandAction,
  type SignalingMode,
  generateRoomCode,
  normalizeRoomCode,
} from "@/lib/protocol";
import {
  clearHostSession,
  loadHostSession,
  saveHostSession,
  type SavedHostSession,
} from "@/lib/sessionStore";
import {
  STARTER_TEMPLATES,
  renderStarterTemplate,
  type StarterTemplate,
} from "@/lib/starterTemplates";

const GRID_CYCLE: GridMode[] = ["off", "3x3", "8x8", "cross"];
const FILTER_CYCLE: FilterMode[] = [
  "original",
  "sketch-dark",
  "edge-cyan",
  "edge-white",
];
const SNAP_ANGLES = [-180, -90, 0, 90, 180];

function hapticPulse(ms = 10): void {
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    try {
      navigator.vibrate(ms);
    } catch {
      // ignore
    }
  }
}

function HostWorkspace() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlRoom = searchParams.get("room");
  const urlMode = (searchParams.get("mode") as SignalingMode | null) ?? "auto";

  const [roomCode, setRoomCode] = useState<string>(() => {
    const normalized = urlRoom ? normalizeRoomCode(urlRoom) : "";
    return normalized.length >= 4 ? normalized : "";
  });

  useEffect(() => {
    if (!roomCode) {
      const code = generateRoomCode(6);
      setRoomCode(code);
      router.replace(
        `/host?room=${code}${urlMode !== "auto" ? `&mode=${urlMode}` : ""}`
      );
    }
  }, [roomCode, router, urlMode]);

  const camera = useCamera(true);
  const wake = useWakeLock(true);
  const timelapse = useTimelapse(camera.stream, camera.facing === "user");

  const [transform, setTransform] = useState<OverlayTransform>(
    DEFAULT_OVERLAY_TRANSFORM
  );
  const transformRef = useRef<OverlayTransform>(DEFAULT_OVERLAY_TRANSFORM);
  const [rawImage, setRawImage] = useState<SyncedImage | null>(null);
  const [processedImage, setProcessedImage] = useState<SyncedImage | null>(null);
  const [savedSession, setSavedSession] = useState<SavedHostSession | null>(null);
  const [edgeThreshold, setEdgeThreshold] = useState(38);
  const [invertEdge, setInvertEdge] = useState(false);
  const [lineColor, setLineColor] = useState<string | null>(null);
  const [lineThickness, setLineThickness] = useState<1 | 2 | 3>(1);
  const [isFiltering, setIsFiltering] = useState(false);
  const [strobeHz, setStrobeHz] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [perspectiveEditMode, setPerspectiveEditMode] = useState(false);
  const [anchorEditMode, setAnchorEditMode] = useState(false);
  const [textModalOpen, setTextModalOpen] = useState(false);
  const [pairingOpen, setPairingOpen] = useState(false);
  const [uiError, setUiError] = useState<string | null>(null);

  const filterJobRef = useRef(0);
  const stageSizeRef = useRef<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const rawRotRef = useRef<number>(0);
  const lastSnappedAngleRef = useRef<number | null>(null);

  // Refs for stable remote-command dispatch without re-creating session
  const remoteHandlerRef = useRef<
    (cmd: { action: RemoteCommandAction; dx?: number; dy?: number }) => void
  >(() => {});

  const session = useTraceSession({
    role: "host",
    roomCode,
    preferredMode: urlMode,
    localStream: camera.stream,
    onRemoteCommand: useCallback(
      (cmd: { action: RemoteCommandAction; dx?: number; dy?: number }) => {
        remoteHandlerRef.current(cmd);
      },
      []
    ),
  });

  const {
    broadcastTransform,
    broadcastImage,
    broadcastCameraMeta,
    broadcastHostStatus,
  } = session;

  // Load any previously saved session from IndexedDB for 1-tap resume
  useEffect(() => {
    let active = true;
    void loadHostSession().then((saved) => {
      if (active && saved?.rawImage?.dataUrl) {
        setSavedSession(saved);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Broadcast camera capability state to Trace Client(s) whenever torch/focus changes
  useEffect(() => {
    broadcastHostStatus({
      torchSupported: camera.torchSupported,
      torchOn: camera.torchOn,
      focusSupported: camera.focusSupported,
      focusLocked: camera.focusLocked,
    });
  }, [
    broadcastHostStatus,
    camera.focusLocked,
    camera.focusSupported,
    camera.torchOn,
    camera.torchSupported,
  ]);

  // Automatically close pairing modal once a client connects
  const prevPeersRef = useRef(0);
  useEffect(() => {
    if (prevPeersRef.current === 0 && session.peerCount > 0) {
      setPairingOpen(false);
    }
    prevPeersRef.current = session.peerCount;
  }, [session.peerCount]);

  // Debounced auto-save to IndexedDB whenever Host image or alignment changes
  useEffect(() => {
    if (!rawImage) return;
    const timer = window.setTimeout(() => {
      void saveHostSession({
        rawImage,
        transform,
        edgeThreshold,
        invertEdge,
        lineColor,
        lineThickness,
        savedAt: Date.now(),
      });
    }, 500);
    return () => window.clearTimeout(timer);
  }, [edgeThreshold, invertEdge, lineColor, lineThickness, rawImage, transform]);

  // Keep transform synced to Trace Client(s) without side effects inside state updater
  const updateTransform = useCallback(
    (updater: (prev: OverlayTransform) => OverlayTransform) => {
      const next = updater(transformRef.current);
      if (next === transformRef.current) return;
      transformRef.current = next;
      setTransform(next);
      broadcastTransform(next);
    },
    [broadcastTransform]
  );

  // Run image filter whenever rawImage / filterMode / threshold / invert / color / thickness changes
  const runFilterAndSync = useCallback(
    async (
      source: SyncedImage,
      mode: FilterMode,
      threshold: number,
      invert: boolean,
      color: string | null,
      thickness: 1 | 2 | 3
    ) => {
      const jobId = ++filterJobRef.current;
      if (mode === "original") {
        setProcessedImage(source);
        await broadcastImage(source);
        return;
      }
      setIsFiltering(true);
      try {
        const out = await applyTraceFilter(source.dataUrl, mode, threshold, invert, {
          lineColor: color,
          thickness,
        });
        if (filterJobRef.current !== jobId) return;
        const result: SyncedImage = {
          dataUrl: out.dataUrl,
          width: out.width,
          height: out.height,
          name: source.name,
        };
        setProcessedImage(result);
        await broadcastImage(result);
      } catch (err) {
        if (filterJobRef.current === jobId) {
          setUiError(
            err instanceof Error ? err.message : "Could not process image filter."
          );
        }
      } finally {
        if (filterJobRef.current === jobId) {
          setIsFiltering(false);
        }
      }
    },
    [broadcastImage]
  );

  // Debounce edge threshold slider recalculations (fast thanks to cached Sobel magnitudes!)
  const edgeTimerRef = useRef<number | null>(null);
  const handleEdgeThreshold = useCallback(
    (value: number) => {
      setEdgeThreshold(value);
      if (!rawImage || transform.filterMode === "original") return;
      if (edgeTimerRef.current !== null) {
        window.clearTimeout(edgeTimerRef.current);
      }
      edgeTimerRef.current = window.setTimeout(() => {
        void runFilterAndSync(
          rawImage,
          transform.filterMode,
          value,
          invertEdge,
          lineColor,
          lineThickness
        );
      }, 90);
    },
    [
      invertEdge,
      lineColor,
      lineThickness,
      rawImage,
      runFilterAndSync,
      transform.filterMode,
    ]
  );

  const handleToggleInvertEdge = useCallback(() => {
    const next = !invertEdge;
    setInvertEdge(next);
    if (rawImage && transform.filterMode !== "original") {
      void runFilterAndSync(
        rawImage,
        transform.filterMode,
        edgeThreshold,
        next,
        lineColor,
        lineThickness
      );
    }
  }, [
    edgeThreshold,
    invertEdge,
    lineColor,
    lineThickness,
    rawImage,
    runFilterAndSync,
    transform.filterMode,
  ]);

  const handleChangeFilter = useCallback(
    (mode: FilterMode) => {
      updateTransform((prev) => ({ ...prev, filterMode: mode }));
      if (rawImage) {
        void runFilterAndSync(
          rawImage,
          mode,
          edgeThreshold,
          invertEdge,
          lineColor,
          lineThickness
        );
      }
    },
    [
      edgeThreshold,
      invertEdge,
      lineColor,
      lineThickness,
      rawImage,
      runFilterAndSync,
      updateTransform,
    ]
  );

  const handleChangeLineColor = useCallback(
    (hex: string | null) => {
      setLineColor(hex);
      if (rawImage && transform.filterMode !== "original") {
        void runFilterAndSync(
          rawImage,
          transform.filterMode,
          edgeThreshold,
          invertEdge,
          hex,
          lineThickness
        );
      }
    },
    [
      edgeThreshold,
      invertEdge,
      lineThickness,
      rawImage,
      runFilterAndSync,
      transform.filterMode,
    ]
  );

  const handleChangeLineThickness = useCallback(
    (thickness: 1 | 2 | 3) => {
      setLineThickness(thickness);
      if (rawImage && transform.filterMode !== "original") {
        void runFilterAndSync(
          rawImage,
          transform.filterMode,
          edgeThreshold,
          invertEdge,
          lineColor,
          thickness
        );
      }
    },
    [
      edgeThreshold,
      invertEdge,
      lineColor,
      rawImage,
      runFilterAndSync,
      transform.filterMode,
    ]
  );

  const handlePickFile = useCallback(
    async (file: File) => {
      setUiError(null);
      try {
        clearFilterCache();
        const normalized = await fileToNormalizedDataUrl(file);
        const source: SyncedImage = {
          dataUrl: normalized.dataUrl,
          width: normalized.width,
          height: normalized.height,
          name: normalized.name,
        };
        setSavedSession(null);
        setRawImage(source);
        await runFilterAndSync(
          source,
          transformRef.current.filterMode,
          edgeThreshold,
          invertEdge,
          lineColor,
          lineThickness
        );
      } catch (err) {
        setUiError(
          err instanceof Error ? err.message : "Failed to load image file."
        );
      }
    },
    [edgeThreshold, invertEdge, lineColor, lineThickness, runFilterAndSync]
  );

  const handleResumeSession = useCallback(async () => {
    if (!savedSession) return;
    const restoredTransform: OverlayTransform = {
      ...DEFAULT_OVERLAY_TRANSFORM,
      ...savedSession.transform,
    };
    transformRef.current = restoredTransform;
    setTransform(restoredTransform);
    broadcastTransform(restoredTransform);
    setEdgeThreshold(savedSession.edgeThreshold);
    setInvertEdge(savedSession.invertEdge);
    setLineColor(savedSession.lineColor ?? null);
    setLineThickness(savedSession.lineThickness ?? 1);
    setRawImage(savedSession.rawImage);
    setSavedSession(null);
    await runFilterAndSync(
      savedSession.rawImage,
      restoredTransform.filterMode,
      savedSession.edgeThreshold,
      savedSession.invertEdge,
      savedSession.lineColor ?? null,
      savedSession.lineThickness ?? 1
    );
  }, [broadcastTransform, runFilterAndSync, savedSession]);

  const handleClearImage = useCallback(() => {
    clearFilterCache();
    setRawImage(null);
    setProcessedImage(null);
    setSavedSession(null);
    void clearHostSession();
    void broadcastImage(null);
  }, [broadcastImage]);

  const handleResetTransform = useCallback(() => {
    updateTransform((prev) => ({
      ...DEFAULT_OVERLAY_TRANSFORM,
      locked: prev.locked,
      filterMode: prev.filterMode,
      grid: prev.grid,
      opacity: prev.opacity,
      blendMode: prev.blendMode,
    }));
  }, [updateTransform]);

  // Wire up remote commands sent from Trace Client (Phone 2)
  useEffect(() => {
    remoteHandlerRef.current = (cmd) => {
      if (cmd.action === "toggle-torch") {
        void camera.toggleTorch();
      } else if (cmd.action === "toggle-focus") {
        void camera.toggleFocusLock();
      } else if (cmd.action === "cycle-grid") {
        updateTransform((prev) => {
          const idx = GRID_CYCLE.indexOf(prev.grid);
          return { ...prev, grid: GRID_CYCLE[(idx + 1) % GRID_CYCLE.length] };
        });
      } else if (cmd.action === "cycle-filter") {
        const idx = FILTER_CYCLE.indexOf(transformRef.current.filterMode);
        const nextFilter = FILTER_CYCLE[(idx + 1) % FILTER_CYCLE.length];
        handleChangeFilter(nextFilter);
      } else if (cmd.action === "nudge" && !transformRef.current.locked) {
        updateTransform((prev) => ({
          ...prev,
          x: Math.max(-1.2, Math.min(1.2, prev.x + (cmd.dx ?? 0))),
          y: Math.max(-1.2, Math.min(1.2, prev.y + (cmd.dy ?? 0))),
        }));
      }
    };
  }, [camera, handleChangeFilter, updateTransform]);

  // Support clipboard paste & drag-and-drop image upload on Host
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) {
            void handlePickFile(file);
            break;
          }
        }
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [handlePickFile]);

  const handleStageResize = useCallback((size: { width: number; height: number }) => {
    stageSizeRef.current = size;
  }, []);

  const handleGesture = useCallback(
    (delta: GestureDelta) => {
      updateTransform((prev) => {
        if (prev.locked) return prev;
        const normW = stageSizeRef.current.width > 0 ? stageSizeRef.current.width : delta.width;
        const normH = stageSizeRef.current.height > 0 ? stageSizeRef.current.height : delta.height;
        const nextScale = Math.max(0.15, Math.min(5, prev.scale * delta.scaleFactor));

        // Magnetic snap to cardinal angles (0°, ±90°, ±180°) with haptic feedback
        let nextRot = prev.rotation;
        if (delta.dRotationDeg !== 0) {
          rawRotRef.current += delta.dRotationDeg;
          if (rawRotRef.current > 180) rawRotRef.current -= 360;
          if (rawRotRef.current < -180) rawRotRef.current += 360;
          const snapped = SNAP_ANGLES.find(
            (a) => Math.abs(rawRotRef.current - a) <= 3
          );
          if (snapped !== undefined) {
            nextRot = snapped === -180 ? 180 : snapped;
            if (lastSnappedAngleRef.current !== nextRot) {
              lastSnappedAngleRef.current = nextRot;
              hapticPulse(10);
            }
          } else {
            lastSnappedAngleRef.current = null;
            nextRot = rawRotRef.current;
          }
        }

        return {
          ...prev,
          x: Math.max(-1.2, Math.min(1.2, prev.x + delta.dx / normW)),
          y: Math.max(-1.2, Math.min(1.2, prev.y + delta.dy / normH)),
          scale: nextScale,
          rotation: nextRot,
        };
      });
    },
    [updateTransform]
  );

  const handleGestureStart = useCallback(() => {
    rawRotRef.current = transformRef.current.rotation;
    lastSnappedAngleRef.current = null;
    setIsDragging(true);
  }, []);

  const handleGestureEnd = useCallback(() => {
    setIsDragging(false);
  }, []);

  const gestureHandlers = useTouchGestures({
    disabled: transform.locked || !processedImage,
    allowRotate: true,
    onGesture: handleGesture,
    onGestureStart: handleGestureStart,
    onGestureEnd: handleGestureEnd,
  });

  // Auto-exit perspective edit mode when overlay is locked
  useEffect(() => {
    if (transform.locked && perspectiveEditMode) {
      setPerspectiveEditMode(false);
    }
  }, [perspectiveEditMode, transform.locked]);

  const handleUpdatePerspective = useCallback(
    (corners: PerspectiveCorners) => {
      updateTransform((prev) => ({ ...prev, perspective: corners }));
    },
    [updateTransform]
  );

  const handleResetPerspective = useCallback(() => {
    updateTransform((prev) => ({ ...prev, perspective: undefined }));
  }, [updateTransform]);

  const handleTogglePerspectiveMode = useCallback(() => {
    setAnchorEditMode(false);
    setPerspectiveEditMode((v) => !v);
  }, []);

  const handleToggleAnchorMode = useCallback(() => {
    setPerspectiveEditMode(false);
    setAnchorEditMode((v) => !v);
  }, []);

  const handleAddAnchor = useCallback(
    (x: number, y: number) => {
      hapticPulse(10);
      updateTransform((prev) => {
        const existing = prev.anchors ?? [];
        if (existing.length >= 6) return prev;
        return {
          ...prev,
          anchors: [
            ...existing,
            { id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`, x, y },
          ],
        };
      });
    },
    [updateTransform]
  );

  const handleRemoveAnchor = useCallback(
    (id: string) => {
      hapticPulse(8);
      updateTransform((prev) => ({
        ...prev,
        anchors: (prev.anchors ?? []).filter((a) => a.id !== id),
      }));
    },
    [updateTransform]
  );

  const handleClearAnchors = useCallback(() => {
    updateTransform((prev) => ({ ...prev, anchors: [] }));
  }, [updateTransform]);

  const handleConfirmTextOverlay = useCallback(
    async (img: SyncedImage) => {
      clearFilterCache();
      setSavedSession(null);
      setRawImage(img);
      updateTransform((prev) => ({ ...prev, filterMode: "original" }));
      await runFilterAndSync(
        img,
        "original",
        edgeThreshold,
        invertEdge,
        lineColor,
        lineThickness
      );
    },
    [edgeThreshold, invertEdge, lineColor, lineThickness, runFilterAndSync, updateTransform]
  );

  const handleSelectTemplate = useCallback(
    async (template: StarterTemplate) => {
      setUiError(null);
      try {
        const rendered = await renderStarterTemplate(template);
        await handleConfirmTextOverlay(rendered);
      } catch (err) {
        setUiError(
          err instanceof Error ? err.message : "Could not load template."
        );
      }
    },
    [handleConfirmTextOverlay]
  );

  const handleToggleTimelapse = useCallback(() => {
    if (timelapse.recording) {
      timelapse.stop();
    } else {
      void timelapse.start(timelapse.intervalSec);
    }
  }, [timelapse]);

  const handleRegenerateCode = useCallback(() => {
    const next = generateRoomCode(6);
    setRoomCode(next);
    router.replace(
      `/host?room=${next}${urlMode !== "auto" ? `&mode=${urlMode}` : ""}`
    );
  }, [router, urlMode]);

  const handleVideoDimensions = useCallback(
    (w: number, h: number) => {
      broadcastCameraMeta(w, h, camera.facing);
    },
    [broadcastCameraMeta, camera.facing]
  );

  return (
    <main
      className="relative h-dvh w-full overflow-hidden bg-black"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const file = e.dataTransfer.files?.[0];
        if (file && file.type.startsWith("image/")) {
          void handlePickFile(file);
        }
      }}
    >
      <StatusHeader
        role="host"
        roomCode={roomCode || "------"}
        status={session.status}
        transport={session.activeTransport}
        peerCount={session.peerCount}
        latencyMs={session.latencyMs}
        connectionStats={session.connectionStats}
        locked={transform.locked}
        wakeActive={wake.wakeActive}
        wakeSupported={wake.wakeSupported}
        isFullscreen={wake.isFullscreen}
        transferProgress={session.transferProgress}
        onToggleWake={() => void wake.toggleWake()}
        onToggleFullscreen={() => void wake.toggleFullscreen()}
        onOpenPairing={() => setPairingOpen(true)}
      />

      {/* Live transform HUD badge shown while pinching/rotating/dragging */}
      {isDragging && processedImage && !transform.locked && (
        <div className="pointer-events-none fixed left-1/2 top-16 z-30 -translate-x-1/2">
          <div className="glass-panel rounded-full border border-cyan-400/35 px-3 py-1 font-mono text-[11px] font-semibold text-cyan-200 shadow-lg">
            {Math.round(transform.scale * 100)}% · {Math.round(transform.rotation)}°
          </div>
        </div>
      )}

      {/* Active Mode Banner: 4-Corner Warp or Wall Calibration Pins */}
      {(perspectiveEditMode || anchorEditMode) && (
        <div className="fixed left-1/2 top-14 z-30 -translate-x-1/2">
          <div className="glass-panel flex items-center gap-2 rounded-full border border-cyan-400/40 px-3.5 py-1.5 text-[11px] font-medium text-slate-100 shadow-xl">
            <span>
              {perspectiveEditMode
                ? "Drag 4 cyan corners to match tilted wall"
                : "Tap wall marks to pin · Tap pin to remove"}
            </span>
            <button
              type="button"
              onClick={() => {
                setPerspectiveEditMode(false);
                setAnchorEditMode(false);
              }}
              className="rounded-full bg-cyan-400 px-2.5 py-0.5 text-[10px] font-bold text-slate-950"
            >
              Done
            </button>
          </div>
        </div>
      )}

      {/* Subtle Live Time-Lapse Recording Indicator */}
      {timelapse.recording && (
        <div className="pointer-events-none fixed left-3 top-14 z-20">
          <div className="glass-panel flex items-center gap-1.5 rounded-full border border-rose-500/40 px-2.5 py-1 font-mono text-[10px] font-semibold text-rose-200">
            <span className="h-2 w-2 animate-pulse rounded-full bg-rose-500" />
            REC {timelapse.frameCount}f
          </div>
        </div>
      )}

      {/* Quick floating pair pill when nobody is connected yet */}
      {session.peerCount === 0 && !pairingOpen && roomCode && (
        <button
          type="button"
          onClick={() => setPairingOpen(true)}
          className="glass-panel safe-top fixed right-3 top-14 z-20 flex items-center gap-2 rounded-full border border-cyan-400/35 px-3.5 py-2 text-xs font-semibold text-cyan-200 shadow-lg transition hover:bg-cyan-400/15 active:scale-95"
        >
          <QrCode className="h-3.5 w-3.5" />
          Pair Phone 2
        </button>
      )}

      {/* Non-blocking upload / resume / starter-template prompt when camera is live but no image selected */}
      {camera.stream && !processedImage && !uiError && (
        <div className="pointer-events-none fixed inset-x-0 top-1/2 z-10 flex -translate-y-1/2 flex-col items-center gap-2.5 px-6">
          <div className="glass-panel rounded-2xl px-4 py-3 text-center text-xs text-slate-300 shadow-xl">
            <ImagePlus className="mx-auto mb-1.5 h-5 w-5 text-cyan-300" />
            Tap <strong className="text-white">Upload</strong> or{" "}
            <strong className="text-white">T</strong> below to add an image or lettering
            <div className="pointer-events-auto mt-2.5 flex flex-wrap justify-center gap-1.5 border-t border-white/10 pt-2.5">
              {STARTER_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => void handleSelectTemplate(tpl)}
                  className="rounded-full border border-cyan-400/25 bg-cyan-400/10 px-2.5 py-1 text-[10px] font-medium text-cyan-200 transition hover:bg-cyan-400/20 active:scale-95"
                >
                  {tpl.label}
                </button>
              ))}
            </div>
          </div>
          {savedSession && (
            <button
              type="button"
              onClick={() => void handleResumeSession()}
              className="glass-panel pointer-events-auto flex items-center gap-2 rounded-full border border-emerald-400/40 bg-emerald-950/60 px-4 py-2 text-xs font-semibold text-emerald-200 shadow-xl transition hover:bg-emerald-900/70 active:scale-95"
            >
              <History className="h-3.5 w-3.5" />
              Resume &ldquo;{savedSession.rawImage.name.slice(0, 18)}&rdquo;
            </button>
          )}
        </div>
      )}

      {/* Transient error toast */}
      {(uiError || timelapse.error) && (
        <div className="fixed inset-x-4 top-20 z-40 mx-auto flex max-w-sm items-center justify-between gap-2 rounded-2xl border border-rose-500/40 bg-rose-950/90 px-3.5 py-2.5 text-xs text-rose-100 shadow-xl">
          <span className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-300" />
            {uiError || timelapse.error}
          </span>
          <button
            type="button"
            onClick={() => setUiError(null)}
            className="font-semibold text-rose-200 underline"
          >
            OK
          </button>
        </div>
      )}

      <CameraStage
        stream={camera.stream}
        mirrored={camera.facing === "user"}
        overlaySrc={processedImage?.dataUrl ?? null}
        overlayNaturalSize={
          processedImage
            ? { width: processedImage.width, height: processedImage.height }
            : null
        }
        transform={transform}
        strobeHz={strobeHz}
        gestureHandlers={gestureHandlers}
        showOutlineHint={isDragging}
        perspectiveEditMode={perspectiveEditMode}
        onUpdatePerspective={handleUpdatePerspective}
        anchorEditMode={anchorEditMode}
        onAddAnchor={handleAddAnchor}
        onRemoveAnchor={handleRemoveAnchor}
        onVideoDimensions={handleVideoDimensions}
        onStageResize={handleStageResize}
        emptyState={
          <div className="glass-panel max-w-xs rounded-3xl p-5 text-center">
            <Camera className="mx-auto mb-2 h-8 w-8 text-cyan-300" />
            {camera.error ? (
              <>
                <h2 className="text-sm font-semibold text-white">
                  Camera Unavailable
                </h2>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                  {camera.error}
                </p>
                <button
                  type="button"
                  onClick={() => void camera.start("environment")}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-cyan-400 px-4 py-2 text-xs font-bold text-slate-950"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Retry Camera
                </button>
              </>
            ) : (
              <>
                <h2 className="text-sm font-semibold text-white">
                  Starting Camera…
                </h2>
                <p className="mt-1 text-xs text-slate-400">
                  Allow camera access when prompted.
                </p>
              </>
            )}
          </div>
        }
      />

      <HostControls
        hasImage={Boolean(processedImage)}
        transform={transform}
        edgeThreshold={edgeThreshold}
        invertEdge={invertEdge}
        lineColor={lineColor}
        lineThickness={lineThickness}
        isFiltering={isFiltering}
        torchSupported={camera.torchSupported}
        torchOn={camera.torchOn}
        focusSupported={camera.focusSupported}
        focusLocked={camera.focusLocked}
        zoomRange={camera.zoomRange}
        cameraZoom={camera.cameraZoom}
        cameraQuality={camera.quality}
        strobeHz={strobeHz}
        perspectiveEditMode={perspectiveEditMode}
        anchorEditMode={anchorEditMode}
        timelapseSupported={timelapse.supported}
        timelapseRecording={timelapse.recording}
        timelapseFrames={timelapse.frameCount}
        timelapseInterval={timelapse.intervalSec}
        timelapseReady={Boolean(timelapse.downloadUrl)}
        onChangeStrobe={setStrobeHz}
        onPickFile={(f) => void handlePickFile(f)}
        onOpenTextModal={() => setTextModalOpen(true)}
        onClearImage={handleClearImage}
        onUpdateTransform={updateTransform}
        onResetTransform={handleResetTransform}
        onTogglePerspectiveMode={handleTogglePerspectiveMode}
        onResetPerspective={handleResetPerspective}
        onToggleAnchorMode={handleToggleAnchorMode}
        onClearAnchors={handleClearAnchors}
        onChangeFilter={handleChangeFilter}
        onChangeEdgeThreshold={handleEdgeThreshold}
        onToggleInvertEdge={handleToggleInvertEdge}
        onChangeLineColor={handleChangeLineColor}
        onChangeLineThickness={handleChangeLineThickness}
        onFlipCamera={() => void camera.flipCamera()}
        onToggleTorch={() => void camera.toggleTorch()}
        onToggleFocusLock={() => void camera.toggleFocusLock()}
        onChangeCameraZoom={(z) => void camera.setCameraZoom(z)}
        onChangeCameraQuality={(q) => void camera.setQuality(q)}
        onChangeTimelapseInterval={timelapse.setIntervalSec}
        onToggleTimelapse={handleToggleTimelapse}
        onDownloadTimelapse={timelapse.triggerDownload}
      />

      <TextTraceModal
        open={textModalOpen}
        onClose={() => setTextModalOpen(false)}
        onConfirm={(img) => void handleConfirmTextOverlay(img)}
      />

      <PairingModal
        open={pairingOpen}
        onClose={() => setPairingOpen(false)}
        roomCode={roomCode || "------"}
        transport={session.activeTransport}
        lanInfo={session.lanInfo}
        peerCount={session.peerCount}
        onRegenerateCode={handleRegenerateCode}
      />
    </main>
  );
}

export default function HostPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-dvh items-center justify-center bg-black text-xs text-slate-400">
          Loading Still Host…
        </div>
      }
    >
      <HostWorkspace />
    </Suspense>
  );
}

