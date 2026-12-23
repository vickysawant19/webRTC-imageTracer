"use client";

import type React from "react";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  IDENTITY_PERSPECTIVE,
  computePerspectiveMatrix3d,
  isConvexQuad,
} from "@/lib/perspective";
import type {
  AnchorPin,
  GridMode,
  OverlayTransform,
  PerspectiveCorners,
} from "@/lib/protocol";

export interface ViewerTransform {
  /** Normalized pan offset in viewport pixels */
  x: number;
  y: number;
  scale: number;
}

export type VideoEnhanceMode = "none" | "pencil-boost" | "mono-boost";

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
  /** Optional split-screen curtain position (0..1) comparing overlay vs live paper */
  splitWipe?: number | null;
  /** Optional live camera contrast boost to make faint pencil strokes pop */
  videoFilter?: VideoEnhanceMode;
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
  /** Enable interactive 4-corner keystone warp handles (Host) */
  perspectiveEditMode?: boolean;
  onUpdatePerspective?: (corners: PerspectiveCorners) => void;
  /** Enable tap-to-pin physical wall calibration crosshairs (Host) */
  anchorEditMode?: boolean;
  onAddAnchor?: (xNorm: number, yNorm: number) => void;
  onRemoveAnchor?: (id: string) => void;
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

const CORNER_LABELS = ["TL", "TR", "BR", "BL"] as const;

export const CameraStage = memo(function CameraStage({
  stream,
  mirrored = false,
  overlaySrc,
  overlayNaturalSize,
  transform,
  opacityOverride,
  strobeHz = 0,
  hideOverlay = false,
  splitWipe = null,
  videoFilter = "none",
  fallbackAspect = null,
  viewerTransform,
  gestureHandlers,
  onVideoDimensions,
  onStageResize,
  showOutlineHint = false,
  perspectiveEditMode = false,
  onUpdatePerspective,
  anchorEditMode = false,
  onAddAnchor,
  onRemoveAnchor,
  emptyState,
}: CameraStageProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [boxSize, setBoxSize] = useState({ width: 0, height: 0 });
  const [videoAspect, setVideoAspect] = useState<number | null>(null);

  // Active corner drag state (inverse-projected into local overlay coordinates)
  const cornerDragRef = useRef<{
    index: number;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startCorners: PerspectiveCorners;
  } | null>(null);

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

  const activeCorners: PerspectiveCorners = transform.perspective ?? IDENTITY_PERSPECTIVE;
  const perspectiveMatrix = useMemo(
    () =>
      computePerspectiveMatrix3d(
        overlayBaseSize.width,
        overlayBaseSize.height,
        transform.perspective
      ),
    [overlayBaseSize.height, overlayBaseSize.width, transform.perspective]
  );

  const blendMode = transform.blendMode ?? "normal";
  const anchors: AnchorPin[] = transform.anchors ?? [];

  const handleCornerPointerDown = (
    index: number,
    e: React.PointerEvent<HTMLButtonElement>
  ) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    cornerDragRef.current = {
      index,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startCorners: activeCorners.map((c) => ({ ...c })) as PerspectiveCorners,
    };
  };

  const handleCornerPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = cornerDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId || !onUpdatePerspective) return;
    if (overlayBaseSize.width <= 0 || overlayBaseSize.height <= 0) return;
    e.stopPropagation();

    const screenDx = e.clientX - drag.startClientX;
    const screenDy = e.clientY - drag.startClientY;

    // Inverse-project screen delta through outer overlay rotate + scale/flip
    const rad = (-transform.rotation * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const rx = screenDx * cos - screenDy * sin;
    const ry = screenDx * sin + screenDy * cos;

    const sx = transform.scale * (transform.flipX ? -1 : 1);
    const sy = transform.scale * (transform.flipY ? -1 : 1);
    const localDx = rx / (sx || 1);
    const localDy = ry / (sy || 1);

    const nextCorners = drag.startCorners.map((c, idx) => {
      if (idx !== drag.index) return c;
      return {
        x: Math.max(-0.35, Math.min(1.35, c.x + localDx / overlayBaseSize.width)),
        y: Math.max(-0.35, Math.min(1.35, c.y + localDy / overlayBaseSize.height)),
      };
    }) as PerspectiveCorners;

    if (isConvexQuad(nextCorners)) {
      onUpdatePerspective(nextCorners);
    }
  };

  const handleCornerPointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (cornerDragRef.current?.pointerId === e.pointerId) {
      e.stopPropagation();
      cornerDragRef.current = null;
    }
  };

  const handleStageTapForAnchor = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!anchorEditMode || !onAddAnchor || !stageRef.current) return;
    const rect = stageRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const xNorm = Math.max(0.02, Math.min(0.98, (e.clientX - rect.left) / rect.width));
    const yNorm = Math.max(0.02, Math.min(0.98, (e.clientY - rect.top) / rect.height));
    onAddAnchor(xNorm, yNorm);
  };

  // Suppress outer gesture handlers while actively editing perspective corners or placing anchors
  const effectiveGestureHandlers =
    perspectiveEditMode || anchorEditMode ? undefined : gestureHandlers;

  const videoCssFilter =
    videoFilter === "pencil-boost"
      ? "contrast(1.32) brightness(0.96)"
      : videoFilter === "mono-boost"
      ? "grayscale(1) contrast(1.42) brightness(0.98)"
      : undefined;

  const wipePct =
    splitWipe !== null ? Math.max(0, Math.min(1, splitWipe)) * 100 : null;

  return (
    <div
      ref={containerRef}
      className="no-select relative flex h-dvh w-full items-center justify-center overflow-hidden bg-black touch-none"
      style={{ touchAction: "none" }}
      {...(effectiveGestureHandlers ?? {})}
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
          ref={stageRef}
          onClick={handleStageTapForAnchor}
          className={`relative overflow-hidden bg-neutral-950 shadow-2xl ${
            anchorEditMode ? "cursor-crosshair" : ""
          }`}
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
              filter: videoCssFilter,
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
                clipPath:
                  wipePct !== null
                    ? `inset(0 ${100 - wipePct}% 0 0)`
                    : undefined,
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
                <div
                  className="h-full w-full"
                  style={{
                    transformOrigin: "0 0",
                    transform: perspectiveMatrix ?? undefined,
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
            </div>
          )}

          {/* Split-Wipe comparison curtain divider line */}
          {overlaySrc && wipePct !== null && !hideOverlay && (
            <div
              className="pointer-events-none absolute inset-y-0 z-10 w-0.5 bg-cyan-300 shadow-[0_0_12px_rgba(34,211,238,0.9)]"
              style={{ left: `${wipePct}%` }}
            />
          )}

          {/* Interactive 4-Corner Perspective Handles (Host warp mode only) */}
          {perspectiveEditMode &&
            overlaySrc &&
            !transform.locked &&
            overlayBaseSize.width > 0 && (
              <div className="pointer-events-none absolute inset-0 z-20">
                <div
                  className="pointer-events-none absolute left-1/2 top-1/2"
                  style={{
                    width: `${overlayBaseSize.width}px`,
                    height: `${overlayBaseSize.height}px`,
                    transform: overlayCssTransform,
                  }}
                >
                  {/* Dashed Quad Outline */}
                  <svg
                    className="pointer-events-none absolute inset-0 overflow-visible"
                    width={overlayBaseSize.width}
                    height={overlayBaseSize.height}
                  >
                    <polygon
                      points={activeCorners
                        .map(
                          (c) =>
                            `${c.x * overlayBaseSize.width},${c.y * overlayBaseSize.height}`
                        )
                        .join(" ")}
                      fill="rgba(34,211,238,0.06)"
                      stroke="#22d3ee"
                      strokeWidth={2 / Math.max(0.25, transform.scale)}
                      strokeDasharray={`${6 / Math.max(0.25, transform.scale)} ${4 / Math.max(0.25, transform.scale)}`}
                    />
                  </svg>

                  {/* 4 Draggable Corner Pins */}
                  {activeCorners.map((c, idx) => (
                    <button
                      key={CORNER_LABELS[idx]}
                      type="button"
                      aria-label={`Drag ${CORNER_LABELS[idx]} perspective corner`}
                      onPointerDown={(e) => handleCornerPointerDown(idx, e)}
                      onPointerMove={handleCornerPointerMove}
                      onPointerUp={handleCornerPointerUp}
                      onPointerCancel={handleCornerPointerUp}
                      style={{
                        left: `${c.x * 100}%`,
                        top: `${c.y * 100}%`,
                        transform: `translate(-50%, -50%) scale(${
                          1 / Math.max(0.35, transform.scale)
                        })`,
                      }}
                      className="pointer-events-auto absolute flex h-9 w-9 touch-none items-center justify-center rounded-full border-2 border-cyan-300 bg-slate-950/90 font-mono text-[9px] font-bold text-cyan-200 shadow-[0_0_16px_rgba(34,211,238,0.65)] active:scale-110"
                    >
                      {CORNER_LABELS[idx]}
                    </button>
                  ))}
                </div>
              </div>
            )}

          {/* Alignment Grid Overlay */}
          <AlignmentGrid mode={transform.grid} />

          {/* Physical Wall/Paper Anchor Crosshair Pins (Tripod Bump Recovery) */}
          {anchors.length > 0 && (
            <div className="pointer-events-none absolute inset-0 z-10">
              {anchors.map((pin, idx) => (
                <button
                  key={pin.id}
                  type="button"
                  disabled={!anchorEditMode}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (anchorEditMode) onRemoveAnchor?.(pin.id);
                  }}
                  title={
                    anchorEditMode
                      ? "Tap pin to remove"
                      : `Wall calibration anchor #${idx + 1}`
                  }
                  style={{
                    left: `${pin.x * 100}%`,
                    top: `${pin.y * 100}%`,
                  }}
                  className={`absolute -translate-x-1/2 -translate-y-1/2 ${
                    anchorEditMode
                      ? "pointer-events-auto cursor-pointer"
                      : "pointer-events-none"
                  }`}
                >
                  <span className="relative flex h-7 w-7 items-center justify-center">
                    <span className="absolute h-px w-7 bg-amber-300 shadow-[0_0_4px_#000]" />
                    <span className="absolute h-7 w-px bg-amber-300 shadow-[0_0_4px_#000]" />
                    <span className="h-3.5 w-3.5 rounded-full border border-amber-300 bg-black/40" />
                    <span className="absolute -right-2 -top-2 rounded-full bg-amber-400 px-1 font-mono text-[8px] font-bold text-slate-950">
                      {idx + 1}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}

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


