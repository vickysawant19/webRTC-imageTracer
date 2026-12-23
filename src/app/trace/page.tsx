"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowRight, Loader2, QrCode, Radio } from "lucide-react";
import {
  CameraStage,
  type VideoEnhanceMode,
  type ViewerTransform,
} from "@/components/CameraStage";
import { ClientControls } from "@/components/ClientControls";
import {
  QrScannerModal,
  type ScannedRoomResult,
} from "@/components/QrScannerModal";
import { StatusHeader } from "@/components/StatusHeader";
import { useTouchGestures, type GestureDelta } from "@/hooks/useTouchGestures";
import { useTraceSession } from "@/hooks/useTraceSession";
import { useWakeLock } from "@/hooks/useWakeLock";
import {
  type RemoteCommandAction,
  type SignalingMode,
  normalizeRoomCode,
} from "@/lib/protocol";

const STROBE_CYCLE = [0, 0.5, 1, 2];
const VIDEO_FILTER_CYCLE: VideoEnhanceMode[] = ["none", "pencil-boost", "mono-boost"];

function clampViewer(
  x: number,
  y: number,
  scale: number,
  width: number,
  height: number
): ViewerTransform {
  if (scale <= 1.01) {
    return { x: 0, y: 0, scale: 1 };
  }
  const maxOffsetX = (width * (scale - 1)) / 2;
  const maxOffsetY = (height * (scale - 1)) / 2;
  return {
    scale,
    x: Math.max(-maxOffsetX, Math.min(maxOffsetX, x)),
    y: Math.max(-maxOffsetY, Math.min(maxOffsetY, y)),
  };
}

function TraceWorkspace() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const rawRoom = searchParams.get("room") ?? "";
  const urlMode = (searchParams.get("mode") as SignalingMode | null) ?? "auto";
  const roomCode = normalizeRoomCode(rawRoom);

  const [manualCode, setManualCode] = useState("");
  const [scannerOpen, setScannerOpen] = useState(false);
  const [viewer, setViewer] = useState<ViewerTransform>({
    x: 0,
    y: 0,
    scale: 1,
  });
  const [localOpacity, setLocalOpacity] = useState<number>(0.6);
  const [hasCustomOpacity, setHasCustomOpacity] = useState(false);
  const [strobeHz, setStrobeHz] = useState(0);
  const [peeking, setPeeking] = useState(false);
  const [splitWipe, setSplitWipe] = useState<number | null>(null);
  const [videoFilter, setVideoFilter] = useState<VideoEnhanceMode>("none");

  const wake = useWakeLock(true);

  const session = useTraceSession({
    role: "client",
    roomCode: roomCode.length >= 4 ? roomCode : "",
    preferredMode: urlMode,
  });

  // Follow host's base opacity until user adjusts their local Trace Client slider
  useEffect(() => {
    if (!hasCustomOpacity) {
      setLocalOpacity(session.remoteTransform.opacity);
    }
  }, [hasCustomOpacity, session.remoteTransform.opacity]);

  // Pinch-around-focal-point zoom + smooth pan
  const handleViewerGesture = useCallback((delta: GestureDelta) => {
    setViewer((prev) => {
      const nextScale = Math.max(1, Math.min(6, prev.scale * delta.scaleFactor));
      if (nextScale <= 1.01) {
        return { x: 0, y: 0, scale: 1 };
      }
      const ratio = nextScale / prev.scale;
      const nextX = (prev.x - delta.focalX) * ratio + delta.focalX + delta.dx;
      const nextY = (prev.y - delta.focalY) * ratio + delta.focalY + delta.dy;
      return clampViewer(nextX, nextY, nextScale, delta.width, delta.height);
    });
  }, []);

  // Double-tap anywhere to toggle 1.0x <-> 2.5x anchored around the tap point
  const handleDoubleTap = useCallback(
    (point: { focalX: number; focalY: number; width: number; height: number }) => {
      setViewer((prev) => {
        if (prev.scale > 1.05) {
          return { x: 0, y: 0, scale: 1 };
        }
        const targetScale = 2.5;
        const nextX = -point.focalX * (targetScale - 1);
        const nextY = -point.focalY * (targetScale - 1);
        return clampViewer(nextX, nextY, targetScale, point.width, point.height);
      });
    },
    []
  );

  const gestureHandlers = useTouchGestures({
    disabled: false,
    allowRotate: false, // keep wall orientation faithful to host camera
    onGesture: handleViewerGesture,
    onDoubleTap: handleDoubleTap,
  });

  const handleZoomIn = useCallback(() => {
    setViewer((prev) => ({
      ...prev,
      scale: Math.min(6, Math.round((prev.scale + 0.5) * 10) / 10),
    }));
  }, []);

  const handleZoomOut = useCallback(() => {
    setViewer((prev) => {
      const nextScale = Math.max(1, Math.round((prev.scale - 0.5) * 10) / 10);
      return nextScale <= 1.01
        ? { x: 0, y: 0, scale: 1 }
        : { ...prev, scale: nextScale };
    });
  }, []);

  const handleResetZoom = useCallback(() => {
    setViewer({ x: 0, y: 0, scale: 1 });
  }, []);

  const handleCycleStrobe = useCallback(() => {
    setStrobeHz((prev) => {
      const idx = STROBE_CYCLE.indexOf(prev);
      return STROBE_CYCLE[(idx + 1) % STROBE_CYCLE.length];
    });
  }, []);

  const handleCycleVideoFilter = useCallback(() => {
    setVideoFilter((prev) => {
      const idx = VIDEO_FILTER_CYCLE.indexOf(prev);
      return VIDEO_FILTER_CYCLE[(idx + 1) % VIDEO_FILTER_CYCLE.length];
    });
  }, []);

  const handleChangeOpacity = useCallback((val: number) => {
    setHasCustomOpacity(true);
    setLocalOpacity(val);
  }, []);

  const handlePeekStart = useCallback(() => setPeeking(true), []);
  const handlePeekEnd = useCallback(() => setPeeking(false), []);

  const { sendRemoteCommand } = session;

  const handleRemoteCommand = useCallback(
    (action: RemoteCommandAction, dx?: number, dy?: number) => {
      sendRemoteCommand(action, dx, dy);
    },
    [sendRemoteCommand]
  );

  const handleQrDetected = useCallback(
    (res: ScannedRoomResult) => {
      setScannerOpen(false);
      const targetMode = res.mode ?? urlMode;
      router.replace(
        `/trace?room=${res.roomCode}${targetMode !== "auto" ? `&mode=${targetMode}` : ""}`
      );
    },
    [router, urlMode]
  );

  // Show quick join card if no room code in URL
  if (roomCode.length < 4) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-[#07090d] px-4">
        <div className="glass-panel w-full max-w-sm rounded-3xl p-6 text-center">
          <Radio className="mx-auto mb-3 h-8 w-8 text-emerald-300" />
          <h1 className="text-lg font-bold text-white">Join Still Host</h1>
          <p className="mt-1 text-xs text-slate-400">
            Scan Phone 1&apos;s QR code or enter the 6-character Room Code
          </p>
          <form
            className="mt-5 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const clean = normalizeRoomCode(manualCode);
              if (clean.length >= 4) {
                router.replace(
                  `/trace?room=${clean}${urlMode !== "auto" ? `&mode=${urlMode}` : ""}`
                );
              }
            }}
          >
            <button
              type="button"
              onClick={() => setScannerOpen(true)}
              aria-label="Scan Host QR code"
              title="Scan Host QR code"
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-emerald-400/35 bg-emerald-400/15 text-emerald-200 transition hover:bg-emerald-400/25 active:scale-95"
            >
              <QrCode className="h-5 w-5" />
            </button>
            <input
              type="text"
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={8}
              value={manualCode}
              onChange={(e) => setManualCode(normalizeRoomCode(e.target.value))}
              placeholder="ROOM CODE"
              className="min-w-0 flex-1 rounded-2xl border border-white/15 bg-black/50 px-3 py-3 text-center font-mono text-base font-bold tracking-[0.22em] text-white placeholder:font-sans placeholder:text-xs placeholder:text-slate-500 focus:border-emerald-400/60 focus:outline-none"
            />
            <button
              type="submit"
              disabled={normalizeRoomCode(manualCode).length < 4}
              className="flex shrink-0 items-center gap-1 rounded-2xl bg-emerald-400 px-4 py-3 text-sm font-bold text-slate-950 disabled:opacity-40"
            >
              Join
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>
        </div>

        <QrScannerModal
          open={scannerOpen}
          onClose={() => setScannerOpen(false)}
          onDetected={handleQrDetected}
        />
      </main>
    );
  }

  return (
    <main className="relative h-dvh w-full overflow-hidden bg-black">
      <StatusHeader
        role="client"
        roomCode={roomCode}
        status={session.status}
        transport={session.activeTransport}
        peerCount={session.peerCount}
        latencyMs={session.latencyMs}
        connectionStats={session.connectionStats}
        locked={session.remoteTransform.locked}
        wakeActive={wake.wakeActive}
        wakeSupported={wake.wakeSupported}
        isFullscreen={wake.isFullscreen}
        transferProgress={session.transferProgress}
        onToggleWake={() => void wake.toggleWake()}
        onToggleFullscreen={() => void wake.toggleFullscreen()}
      />

      <CameraStage
        stream={session.remoteStream}
        overlaySrc={session.remoteImage?.dataUrl ?? null}
        overlayNaturalSize={
          session.remoteImage
            ? {
                width: session.remoteImage.width,
                height: session.remoteImage.height,
              }
            : null
        }
        transform={session.remoteTransform}
        opacityOverride={localOpacity}
        strobeHz={strobeHz}
        hideOverlay={peeking}
        splitWipe={splitWipe}
        videoFilter={videoFilter}
        fallbackAspect={session.cameraAspect}
        viewerTransform={viewer}
        gestureHandlers={gestureHandlers}
        emptyState={
          <div className="glass-panel max-w-xs rounded-3xl p-5 text-center">
            <Loader2 className="mx-auto mb-2.5 h-7 w-7 animate-spin text-emerald-300" />
            <h2 className="text-sm font-semibold text-white">
              {session.status === "connected"
                ? "Receiving Video Stream…"
                : session.status === "error"
                ? "Connection Issue"
                : "Connecting to Still Host"}
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
              {session.statusDetail ||
                `Looking for room ${roomCode}. Keep Phone 1 open on Still Host.`}
            </p>
            <div className="mt-3 rounded-xl bg-white/5 px-3 py-1.5 font-mono text-sm font-bold tracking-[0.22em] text-cyan-200">
              {roomCode}
            </div>
          </div>
        }
      />

      <ClientControls
        localOpacity={localOpacity}
        onChangeOpacity={handleChangeOpacity}
        strobeHz={strobeHz}
        onCycleStrobe={handleCycleStrobe}
        peeking={peeking}
        onPeekStart={handlePeekStart}
        onPeekEnd={handlePeekEnd}
        viewerScale={viewer.scale}
        onZoomIn={handleZoomIn}
        onZoomOut={handleZoomOut}
        onResetZoom={handleResetZoom}
        onRequestSync={session.requestSync}
        hostStatus={session.hostStatus}
        hostLocked={session.remoteTransform.locked}
        onRemoteCommand={handleRemoteCommand}
        splitWipe={splitWipe}
        onChangeSplitWipe={setSplitWipe}
        videoFilter={videoFilter}
        onCycleVideoFilter={handleCycleVideoFilter}
      />
    </main>
  );
}

export default function TracePage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-dvh items-center justify-center bg-black text-xs text-slate-400">
          Loading Trace Client…
        </div>
      }
    >
      <TraceWorkspace />
    </Suspense>
  );
}


