"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertCircle, Camera, ImagePlus, QrCode, RefreshCw } from "lucide-react";
import { CameraStage } from "@/components/CameraStage";
import { HostControls } from "@/components/HostControls";
import { PairingModal } from "@/components/PairingModal";
import { StatusHeader } from "@/components/StatusHeader";
import { useCamera } from "@/hooks/useCamera";
import { useTouchGestures, type GestureDelta } from "@/hooks/useTouchGestures";
import { useTraceSession, type SyncedImage } from "@/hooks/useTraceSession";
import { useWakeLock } from "@/hooks/useWakeLock";
import { applyTraceFilter, fileToNormalizedDataUrl } from "@/lib/imageFilters";
import {
  DEFAULT_OVERLAY_TRANSFORM,
  type FilterMode,
  type OverlayTransform,
  type SignalingMode,
  generateRoomCode,
  normalizeRoomCode,
} from "@/lib/protocol";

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
      router.replace(`/host?room=${code}${urlMode !== "auto" ? `&mode=${urlMode}` : ""}`);
    }
  }, [roomCode, router, urlMode]);

  const camera = useCamera(true);
  const wake = useWakeLock(true);

  const session = useTraceSession({
    role: "host",
    roomCode,
    preferredMode: urlMode,
    localStream: camera.stream,
  });

  const [transform, setTransform] = useState<OverlayTransform>(
    DEFAULT_OVERLAY_TRANSFORM
  );
  const transformRef = useRef<OverlayTransform>(DEFAULT_OVERLAY_TRANSFORM);
  const [rawImage, setRawImage] = useState<SyncedImage | null>(null);
  const [processedImage, setProcessedImage] = useState<SyncedImage | null>(null);
  const [edgeThreshold, setEdgeThreshold] = useState(38);
  const [invertEdge, setInvertEdge] = useState(false);
  const [isFiltering, setIsFiltering] = useState(false);
  const [strobeHz, setStrobeHz] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [pairingOpen, setPairingOpen] = useState(false);
  const [uiError, setUiError] = useState<string | null>(null);
  const filterJobRef = useRef(0);

  // Automatically close pairing modal once a client connects
  const prevPeersRef = useRef(0);
  useEffect(() => {
    if (prevPeersRef.current === 0 && session.peerCount > 0) {
      setPairingOpen(false);
    }
    prevPeersRef.current = session.peerCount;
  }, [session.peerCount]);

  // Keep transform synced to Trace Client(s) without side effects inside state updater
  const updateTransform = useCallback(
    (updater: (prev: OverlayTransform) => OverlayTransform) => {
      const next = updater(transformRef.current);
      if (next === transformRef.current) return;
      transformRef.current = next;
      setTransform(next);
      session.broadcastTransform(next);
    },
    [session]
  );

  // Run image filter whenever rawImage / filterMode / threshold / invert changes
  const runFilterAndSync = useCallback(
    async (
      source: SyncedImage,
      mode: FilterMode,
      threshold: number,
      invert: boolean
    ) => {
      const jobId = ++filterJobRef.current;
      if (mode === "original") {
        setProcessedImage(source);
        await session.broadcastImage(source);
        return;
      }
      setIsFiltering(true);
      try {
        const out = await applyTraceFilter(source.dataUrl, mode, threshold, invert);
        if (filterJobRef.current !== jobId) return;
        const result: SyncedImage = {
          dataUrl: out.dataUrl,
          width: out.width,
          height: out.height,
          name: source.name,
        };
        setProcessedImage(result);
        await session.broadcastImage(result);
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
    [session]
  );

  // Debounce edge threshold slider recalculations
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
          invertEdge
        );
      }, 160);
    },
    [invertEdge, rawImage, runFilterAndSync, transform.filterMode]
  );

  const handleToggleInvertEdge = useCallback(() => {
    const next = !invertEdge;
    setInvertEdge(next);
    if (rawImage && transform.filterMode !== "original") {
      void runFilterAndSync(
        rawImage,
        transform.filterMode,
        edgeThreshold,
        next
      );
    }
  }, [edgeThreshold, invertEdge, rawImage, runFilterAndSync, transform.filterMode]);

  const handleChangeFilter = useCallback(
    (mode: FilterMode) => {
      updateTransform((prev) => ({ ...prev, filterMode: mode }));
      if (rawImage) {
        void runFilterAndSync(rawImage, mode, edgeThreshold, invertEdge);
      }
    },
    [edgeThreshold, invertEdge, rawImage, runFilterAndSync, updateTransform]
  );

  const handlePickFile = useCallback(
    async (file: File) => {
      setUiError(null);
      try {
        const normalized = await fileToNormalizedDataUrl(file);
        const source: SyncedImage = {
          dataUrl: normalized.dataUrl,
          width: normalized.width,
          height: normalized.height,
          name: normalized.name,
        };
        setRawImage(source);
        await runFilterAndSync(
          source,
          transform.filterMode,
          edgeThreshold,
          invertEdge
        );
      } catch (err) {
        setUiError(
          err instanceof Error ? err.message : "Failed to load image file."
        );
      }
    },
    [edgeThreshold, invertEdge, runFilterAndSync, transform.filterMode]
  );

  const handleClearImage = useCallback(() => {
    setRawImage(null);
    setProcessedImage(null);
    void session.broadcastImage(null);
  }, [session]);

  const handleResetTransform = useCallback(() => {
    updateTransform((prev) => ({
      ...DEFAULT_OVERLAY_TRANSFORM,
      locked: prev.locked,
      filterMode: prev.filterMode,
      grid: prev.grid,
      opacity: prev.opacity,
    }));
  }, [updateTransform]);

  const handleGesture = useCallback(
    (delta: GestureDelta) => {
      updateTransform((prev) => {
        if (prev.locked) return prev;
        const nextScale = Math.max(0.15, Math.min(5, prev.scale * delta.scaleFactor));
        let nextRot = prev.rotation + delta.dRotationDeg;
        if (nextRot > 180) nextRot -= 360;
        if (nextRot < -180) nextRot += 360;
        return {
          ...prev,
          x: Math.max(-1.2, Math.min(1.2, prev.x + delta.dx / delta.width)),
          y: Math.max(-1.2, Math.min(1.2, prev.y + delta.dy / delta.height)),
          scale: nextScale,
          rotation: nextRot,
        };
      });
    },
    [updateTransform]
  );

  const gestureHandlers = useTouchGestures({
    disabled: transform.locked || !processedImage,
    allowRotate: true,
    onGesture: handleGesture,
    onGestureStart: () => setIsDragging(true),
    onGestureEnd: () => setIsDragging(false),
  });

  const handleRegenerateCode = () => {
    const next = generateRoomCode(6);
    setRoomCode(next);
    router.replace(`/host?room=${next}${urlMode !== "auto" ? `&mode=${urlMode}` : ""}`);
  };

  return (
    <main className="relative h-dvh w-full overflow-hidden bg-black">
      <StatusHeader
        role="host"
        roomCode={roomCode || "------"}
        status={session.status}
        transport={session.activeTransport}
        peerCount={session.peerCount}
        latencyMs={session.latencyMs}
        locked={transform.locked}
        wakeActive={wake.wakeActive}
        wakeSupported={wake.wakeSupported}
        isFullscreen={wake.isFullscreen}
        transferProgress={session.transferProgress}
        onToggleWake={() => void wake.toggleWake()}
        onToggleFullscreen={() => void wake.toggleFullscreen()}
        onOpenPairing={() => setPairingOpen(true)}
      />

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

      {/* Non-blocking upload prompt when camera is live but no image selected */}
      {camera.stream && !processedImage && !uiError && (
        <div className="pointer-events-none fixed inset-x-0 top-1/2 z-10 flex -translate-y-1/2 justify-center px-6">
          <div className="glass-panel rounded-2xl px-4 py-3 text-center text-xs text-slate-300 shadow-xl">
            <ImagePlus className="mx-auto mb-1.5 h-5 w-5 text-cyan-300" />
            Tap <strong className="text-white">Upload</strong> below to add an
            image to trace
          </div>
        </div>
      )}

      {/* Transient error toast */}
      {uiError && (
        <div className="fixed inset-x-4 top-20 z-40 mx-auto flex max-w-sm items-center justify-between gap-2 rounded-2xl border border-rose-500/40 bg-rose-950/90 px-3.5 py-2.5 text-xs text-rose-100 shadow-xl">
          <span className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-300" />
            {uiError}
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
        onVideoDimensions={(w, h) =>
          session.broadcastCameraMeta(w, h, camera.facing)
        }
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
        isFiltering={isFiltering}
        torchSupported={camera.torchSupported}
        torchOn={camera.torchOn}
        strobeHz={strobeHz}
        onChangeStrobe={setStrobeHz}
        onPickFile={(f) => void handlePickFile(f)}
        onClearImage={handleClearImage}
        onUpdateTransform={updateTransform}
        onResetTransform={handleResetTransform}
        onChangeFilter={handleChangeFilter}
        onChangeEdgeThreshold={handleEdgeThreshold}
        onToggleInvertEdge={handleToggleInvertEdge}
        onFlipCamera={() => void camera.flipCamera()}
        onToggleTorch={() => void camera.toggleTorch()}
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
