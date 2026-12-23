"use client";

import type React from "react";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { GridMode, OverlayTransform } from "@/lib/protocol";

export interface ViewerTransform {
  /** Normalized pan offset in viewport pixels */
  x: number;
  y: number;
  scale: number;
}

interface CameraStageProps {
  stream: MediaStream | null;
  mirrored?: boolean;
  overlaySrc: string | null;
  overlayNaturalSize?: { width: number; height: number } | null;
  transform: OverlayTransform;
  /** Effective opacity override (used by Client local slider) */
  opacityOverride?: number;
  /** Strobe frequency in Hz (0 = off) */
  strobeHz?: number;
  /** Temporarily hide overlay (hold-to-peek) */
  hideOverlay?: boolean;
  /** Fallback video aspect ratio before metadata loads */
  fallbackAspect?: number | null;
  /** Optional outer viewer zoom & pan (Trace Client) */
  viewerTransform?: ViewerTransform;
  /** Interactive gesture event handlers */
  gestureHandlers?: {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => void;
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => void;
    onPointerUp: (e: React.PointerEvent<HTMLElement>) => void;
    onPointerCancel: (e: React.PointerEvent<HTMLElement>) => void;
    onWheel: (e: React.WheelEvent<HTMLElement>) => void;
  };
  /** Notify parent when actual video stream dimensions become known */
  onVideoDimensions?: (width: number, height: number) => void;
  /** Notify parent of rendered aspect-locked stage size for 1:1 drag normalization */
  onStageResize?: (size: { width: number; height: number }) => void;
  /** Show subtle guide outline when unlocked and user is dragging */
  showOutlineHint?: boolean;
  /** Placeholder content when no stream is active yet */
  emptyState?: React.ReactNode;
}

const AlignmentGrid = memo(function AlignmentGrid({ mode }: { mode: GridMode }) {
  if (mode === "off") return null;

  if (mode === "cross") {
    return (
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-cyan-300/45" />
        <div className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-cyan-300/45" />
        <div className="absolute left-1/2 top-1/2 h-8 w-8 -translate-x-1/2 -translate-y-1/2 rounded-full border border-cyan-300/60" />
      </div>
    );
  }

  const cells = mode === "8x8" ? 8 : 3;
  const lines = Array.from({ length: cells - 1 }, (_, i) => ((i + 1) / cells) * 100);

  return (
    <div className="pointer-events-none absolute inset-0">
      {lines.map((pct) => (
        <div
          key={`v-${pct}`}
          className="absolute inset-y-0 w-px bg-cyan-200/30"
          style={{ left: `${pct}%` }}
        />
      ))}
      {lines.map((pct) => (
        <div
          key={`h-${pct}`}
          className="absolute inset-x-0 h-px bg-cyan-200/30"
          style={{ top: `${pct}%` }}
        />
      ))}
    </div>
  );
});

export const CameraStage = memo(function CameraStage({
  stream,
  mirrored = false,
  overlaySrc,
  overlayNaturalSize,
  transform,
  opacityOverride,
  strobeHz = 0,
  hideOverlay = false,
  fallbackAspect = null,
  viewerTransform,
  gestureHandlers,
  onVideoDimensions,
  onStageResize,
  showOutlineHint = false,
  emptyState,
}: CameraStageProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [boxSize, setBoxSize] = useState({ width: 0, height: 0 });
  const [videoAspect, setVideoAspect] = useState<number | null>(null);

  // Attach MediaStream cleanly
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.srcObject !== stream) {
      video.srcObject = stream;
    }
    if (stream) {
      const playPromise = video.play();
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch(() => {
          // Autoplay policies handled via muted + playsInline
        });
      }
    }
  }, [stream]);

  // Measure viewport container dynamically (handles mobile rotation cleanly)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      setBoxSize({
        width: entry.contentRect.width,
        height: entry.contentRect.height,
      });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Compute exact aspect-locked Camera Frame Stage size so Host & Client never crop differently
  const effectiveAspect = videoAspect ?? fallbackAspect ?? 9 / 16;

  const stageSize = useMemo(() => {
    if (boxSize.width <= 0 || boxSize.height <= 0) {
      return { width: 0, height: 0 };
    }
    const containerAspect = boxSize.width / boxSize.height;
    if (containerAspect > effectiveAspect) {
      const height = boxSize.height;
      return { width: height * effectiveAspect, height };
    }
    const width = boxSize.width;
    return { width, height: width / effectiveAspect };
  }, [boxSize.height, boxSize.width, effectiveAspect]);

  useEffect(() => {
    if (stageSize.width > 0 && stageSize.height > 0) {
      onStageResize?.(stageSize);
    }
  }, [onStageResize, stageSize]);

  // Fit overlay image base dimensions relative to the Camera Frame Stage so scale=1 is identical on any phone
  const overlayBaseSize = useMemo(() => {
    if (stageSize.width <= 0 || stageSize.height <= 0) {
      return { width: 0, height: 0 };
    }
    const imgAspect =
      overlayNaturalSize && overlayNaturalSize.height > 0
        ? overlayNaturalSize.width / overlayNaturalSize.height
        : 1;
    const stageAspect = stageSize.width / stageSize.height;
    if (imgAspect > stageAspect) {
      return {
        width: stageSize.width,
        height: stageSize.width / imgAspect,
      };
    }
    return {
      width: stageSize.height * imgAspect,
      height: stageSize.height,
    };
  }, [overlayNaturalSize, stageSize.height, stageSize.width]);

  const effectiveOpacity = hideOverlay
    ? 0
    : opacityOverride !== undefined
    ? opacityOverride
    : transform.opacity;

  const strobeDurationSec = strobeHz > 0 ? 1 / strobeHz : 0;

  const vScale = viewerTransform?.scale ?? 1;
  const vX = viewerTransform?.x ?? 0;
  const vY = viewerTransform?.y ?? 0;

  const overlayCssTransform = `translate(${transform.x * stageSize.width}px, ${
    transform.y * stageSize.height
  }px) translate(-50%, -50%) rotate(${transform.rotation}deg) scale(${
    transform.scale * (transform.flipX ? -1 : 1)
  }, ${transform.scale * (transform.flipY ? -1 : 1)})`;

  const blendMode = transform.blendMode ?? "normal";

  return (
    <div
      ref={containerRef}
      className="no-select relative flex h-dvh w-full items-center justify-center overflow-hidden bg-black touch-none"
      style={{ touchAction: "none" }}
      {...(gestureHandlers ?? {})}
    >
      {/* Outer Viewer Zoom/Pan wrapper (scales video + overlay rigidly together) */}
      <div
        className="relative flex items-center justify-center will-change-transform"
        style={{
          transform: `translate(${vX}px, ${vY}px) scale(${vScale})`,
          transformOrigin: "center center",
        }}
      >
        {/* Aspect-Locked Camera Frame Stage */}
        <div
          className="relative overflow-hidden bg-neutral-950 shadow-2xl"
          style={{
            width: stageSize.width > 0 ? `${stageSize.width}px` : "100vw",
            height: stageSize.height > 0 ? `${stageSize.height}px` : "100dvh",
          }}
        >
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            onLoadedMetadata={(e) => {
              const v = e.currentTarget;
              if (v.videoWidth > 0 && v.videoHeight > 0) {
                setVideoAspect(v.videoWidth / v.videoHeight);
                onVideoDimensions?.(v.videoWidth, v.videoHeight);
              }
            }}
            onResize={(e) => {
              const v = e.currentTarget;
              if (v.videoWidth > 0 && v.videoHeight > 0) {
                setVideoAspect(v.videoWidth / v.videoHeight);
                onVideoDimensions?.(v.videoWidth, v.videoHeight);
              }
            }}
            className="h-full w-full object-fill"
            style={{
              transform: mirrored ? "scaleX(-1)" : undefined,
            }}
          />

          {/* Reference Image Overlay Layer */}
          {overlaySrc && stageSize.width > 0 && (
            <div
              className={`pointer-events-none absolute inset-0 transition-opacity duration-75 ${
                strobeDurationSec > 0 && !hideOverlay ? "strobe-active" : ""
              }`}
              style={{
                animationDuration:
                  strobeDurationSec > 0 ? `${strobeDurationSec}s` : undefined,
                mixBlendMode: blendMode,
              }}
            >
              <div
                className="pointer-events-none absolute left-1/2 top-1/2 will-change-transform"
                style={{
                  width: `${overlayBaseSize.width}px`,
                  height: `${overlayBaseSize.height}px`,
                  transform: overlayCssTransform,
                  opacity: effectiveOpacity,
                }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={overlaySrc}
                  alt="Trace overlay"
                  draggable={false}
                  className={`h-full w-full object-contain ${
                    showOutlineHint && !transform.locked
                      ? "ring-1 ring-cyan-300/70"
                      : ""
                  }`}
                />
              </div>
            </div>
          )}

          {/* Alignment Grid Overlay */}
          <AlignmentGrid mode={transform.grid} />

          {/* Subtle stage boundary indicator when zoomed in on Trace Client */}
          {vScale > 1.05 && (
            <div className="pointer-events-none absolute inset-0 ring-1 ring-inset ring-white/20" />
          )}

          {/* Empty state overlay inside stage */}
          {!stream && emptyState && (
            <div className="absolute inset-0 flex items-center justify-center p-6">
              {emptyState}
            </div>
          )}
        </div>
      </div>
    </div>
  );
});

