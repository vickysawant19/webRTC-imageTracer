"use client";

import { memo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Crosshair,
  Download,
  Film,
  Flashlight,
  FlipHorizontal2,
  FlipVertical2,
  Grid3x3,
  ImagePlus,
  Loader2,
  Lock,
  MapPin,
  Move,
  RotateCcw,
  RotateCw,
  Scan,
  SlidersHorizontal,
  Sparkles,
  Square,
  SwitchCamera,
  Trash2,
  Type,
  Unlock,
  Zap,
} from "lucide-react";
import type { CameraQualityPreset, CameraZoomRange } from "@/hooks/useCamera";
import type { TimelapseIntervalSec } from "@/hooks/useTimelapse";
import { isPerspectiveModified } from "@/lib/perspective";
import type {
  BlendMode,
  FilterMode,
  GridMode,
  OverlayTransform,
} from "@/lib/protocol";

interface HostControlsProps {
  hasImage: boolean;
  transform: OverlayTransform;
  edgeThreshold: number;
  invertEdge: boolean;
  lineColor: string | null;
  lineThickness: 1 | 2 | 3;
  isFiltering: boolean;
  torchSupported: boolean;
  torchOn: boolean;
  focusSupported: boolean;
  focusLocked: boolean;
  zoomRange: CameraZoomRange | null;
  cameraZoom: number;
  cameraQuality: CameraQualityPreset;
  strobeHz: number;
  perspectiveEditMode: boolean;
  anchorEditMode: boolean;
  timelapseSupported: boolean;
  timelapseRecording: boolean;
  timelapseFrames: number;
  timelapseInterval: TimelapseIntervalSec;
  timelapseReady: boolean;
  onChangeStrobe: (hz: number) => void;
  onPickFile: (file: File) => void;
  onOpenTextModal: () => void;
  onClearImage: () => void;
  onUpdateTransform: (
    updater: (prev: OverlayTransform) => OverlayTransform
  ) => void;
  onResetTransform: () => void;
  onTogglePerspectiveMode: () => void;
  onResetPerspective: () => void;
  onToggleAnchorMode: () => void;
  onClearAnchors: () => void;
  onChangeFilter: (mode: FilterMode) => void;
  onChangeEdgeThreshold: (value: number) => void;
  onToggleInvertEdge: () => void;
  onChangeLineColor: (hex: string | null) => void;
  onChangeLineThickness: (thickness: 1 | 2 | 3) => void;
  onFlipCamera: () => void;
  onToggleTorch: () => void;
  onToggleFocusLock: () => void;
  onChangeCameraZoom: (zoom: number) => void;
  onChangeCameraQuality: (preset: CameraQualityPreset) => void;
  onChangeTimelapseInterval: (sec: TimelapseIntervalSec) => void;
  onToggleTimelapse: () => void;
  onDownloadTimelapse: () => void;
}

type TabId = "align" | "filter" | "style";

const GRID_OPTIONS: { id: GridMode; label: string }[] = [
  { id: "off", label: "Off" },
  { id: "3x3", label: "3×3" },
  { id: "8x8", label: "8×8" },
  { id: "cross", label: "Cross" },
];

const FILTER_OPTIONS: { id: FilterMode; label: string; desc: string }[] = [
  { id: "original", label: "Original", desc: "Full photo" },
  { id: "sketch-dark", label: "Ink Lines", desc: "Light wall" },
  { id: "edge-cyan", label: "Cyan Glow", desc: "Dark wall" },
  { id: "edge-white", label: "White Line", desc: "High contrast" },
];

const BLEND_OPTIONS: { id: BlendMode; label: string }[] = [
  { id: "normal", label: "Normal" },
  { id: "multiply", label: "Multiply" },
  { id: "screen", label: "Screen" },
];

const COLOR_SWATCHES: { hex: string | null; label: string; bg: string }[] = [
  { hex: null, label: "Auto", bg: "linear-gradient(135deg,#0c0e14 50%,#22e8ff 50%)" },
  { hex: "#0c0e14", label: "Ink", bg: "#0c0e14" },
  { hex: "#22e8ff", label: "Cyan", bg: "#22e8ff" },
  { hex: "#ffffff", label: "White", bg: "#ffffff" },
  { hex: "#f472b6", label: "Pink", bg: "#f472b6" },
  { hex: "#facc15", label: "Yellow", bg: "#facc15" },
  { hex: "#fb7185", label: "Red", bg: "#fb7185" },
];

const STROBE_OPTIONS = [0, 0.5, 1, 2];
const TIMELAPSE_INTERVALS: TimelapseIntervalSec[] = [1, 2, 5];

function hapticTap(ms = 12): void {
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    try {
      navigator.vibrate(ms);
    } catch {
      // ignore
    }
  }
}

export const HostControls = memo(function HostControls({
  hasImage,
  transform,
  edgeThreshold,
  invertEdge,
  lineColor,
  lineThickness,
  isFiltering,
  torchSupported,
  torchOn,
  focusSupported,
  focusLocked,
  zoomRange,
  cameraZoom,
  cameraQuality,
  strobeHz,
  perspectiveEditMode,
  anchorEditMode,
  timelapseSupported,
  timelapseRecording,
  timelapseFrames,
  timelapseInterval,
  timelapseReady,
  onChangeStrobe,
  onPickFile,
  onOpenTextModal,
  onClearImage,
  onUpdateTransform,
  onResetTransform,
  onTogglePerspectiveMode,
  onResetPerspective,
  onToggleAnchorMode,
  onClearAnchors,
  onChangeFilter,
  onChangeEdgeThreshold,
  onToggleInvertEdge,
  onChangeLineColor,
  onChangeLineThickness,
  onFlipCamera,
  onToggleTorch,
  onToggleFocusLock,
  onChangeCameraZoom,
  onChangeCameraQuality,
  onChangeTimelapseInterval,
  onToggleTimelapse,
  onDownloadTimelapse,
}: HostControlsProps) {
  const [expanded, setExpanded] = useState(false);
  const [tab, setTab] = useState<TabId>("align");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const locked = transform.locked;
  const currentBlend: BlendMode = transform.blendMode ?? "normal";
  const hasWarp = isPerspectiveModified(transform.perspective);
  const anchorCount = transform.anchors?.length ?? 0;

  const nudge = (dx: number, dy: number) => {
    if (locked) return;
    onUpdateTransform((prev) => ({
      ...prev,
      x: Math.max(-1.2, Math.min(1.2, prev.x + dx)),
      y: Math.max(-1.2, Math.min(1.2, prev.y + dy)),
    }));
  };

  return (
    <div className="dock-container safe-bottom pointer-events-none fixed inset-x-0 bottom-0 z-30 flex flex-col items-center px-3">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            onPickFile(file);
          }
          e.target.value = "";
        }}
      />

      <div className="dock-card glass-panel pointer-events-auto w-full max-w-md overflow-hidden rounded-3xl shadow-2xl">
        {/* Expanded Drawer Content */}
        {expanded && (
          <div className="max-h-[58dvh] overflow-y-auto border-b border-white/10 px-4 pb-4 pt-3">
            {/* Tabs */}
            <div className="mb-3 grid grid-cols-3 gap-1 rounded-2xl bg-black/40 p-1">
              {(
                [
                  { id: "align", label: "Align", icon: Move },
                  { id: "filter", label: "Line Art", icon: Sparkles },
                  { id: "style", label: "Cam & Rec", icon: SlidersHorizontal },
                ] as const
              ).map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTab(id)}
                  className={`flex items-center justify-center gap-1.5 rounded-xl py-1.5 text-xs font-medium transition ${
                    tab === id
                      ? "bg-white/15 text-white shadow"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {label}
                </button>
              ))}
            </div>

            {tab === "align" && (
              <div className="space-y-3">
                {locked && (
                  <div className="flex items-center gap-2 rounded-xl border border-amber-400/25 bg-amber-400/10 px-3 py-1.5 text-[11px] text-amber-200">
                    <Lock className="h-3.5 w-3.5 shrink-0" />
                    Overlay is locked. Tap Unlock below to move, scale, or warp.
                  </div>
                )}

                {/* Zoom & Rotate fine sliders (great for tripods!) */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <div className="mb-0.5 flex justify-between text-[11px] text-slate-300">
                      <span>Zoom</span>
                      <span className="font-mono text-cyan-300">
                        {Math.round(transform.scale * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.15}
                      max={4}
                      step={0.01}
                      disabled={locked}
                      value={transform.scale}
                      onChange={(e) =>
                        onUpdateTransform((prev) => ({
                          ...prev,
                          scale: Number(e.target.value),
                        }))
                      }
                      className="tracer-slider w-full disabled:opacity-40"
                    />
                  </div>
                  <div>
                    <div className="mb-0.5 flex justify-between text-[11px] text-slate-300">
                      <span>Rotate</span>
                      <span className="font-mono text-cyan-300">
                        {Math.round(transform.rotation)}°
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-180}
                      max={180}
                      step={0.5}
                      disabled={locked}
                      value={transform.rotation}
                      onChange={(e) =>
                        onUpdateTransform((prev) => ({
                          ...prev,
                          rotation: Number(e.target.value),
                        }))
                      }
                      className="tracer-slider w-full disabled:opacity-40"
                    />
                  </div>
                </div>

                {/* Fine nudge buttons + quick transforms */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1 rounded-xl bg-black/35 p-1">
                    <button
                      type="button"
                      disabled={locked}
                      onClick={() => nudge(-0.01, 0)}
                      aria-label="Nudge left"
                      className="h-8 w-8 rounded-lg bg-white/5 text-xs font-bold text-slate-200 hover:bg-white/15 disabled:opacity-35"
                    >
                      ←
                    </button>
                    <button
                      type="button"
                      disabled={locked}
                      onClick={() => nudge(0, -0.01)}
                      aria-label="Nudge up"
                      className="h-8 w-8 rounded-lg bg-white/5 text-xs font-bold text-slate-200 hover:bg-white/15 disabled:opacity-35"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      disabled={locked}
                      onClick={() => nudge(0, 0.01)}
                      aria-label="Nudge down"
                      className="h-8 w-8 rounded-lg bg-white/5 text-xs font-bold text-slate-200 hover:bg-white/15 disabled:opacity-35"
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      disabled={locked}
                      onClick={() => nudge(0.01, 0)}
                      aria-label="Nudge right"
                      className="h-8 w-8 rounded-lg bg-white/5 text-xs font-bold text-slate-200 hover:bg-white/15 disabled:opacity-35"
                    >
                      →
                    </button>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={locked}
                      onClick={() =>
                        onUpdateTransform((prev) => ({
                          ...prev,
                          rotation: ((prev.rotation + 90 + 180) % 360) - 180,
                        }))
                      }
                      title="Rotate 90°"
                      className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/8 text-slate-200 hover:bg-white/15 disabled:opacity-35"
                    >
                      <RotateCw className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      disabled={locked}
                      onClick={() =>
                        onUpdateTransform((prev) => ({
                          ...prev,
                          flipX: !prev.flipX,
                        }))
                      }
                      title="Flip horizontal"
                      className={`flex h-9 w-9 items-center justify-center rounded-xl transition disabled:opacity-35 ${
                        transform.flipX
                          ? "bg-cyan-400/25 text-cyan-200"
                          : "bg-white/8 text-slate-200 hover:bg-white/15"
                      }`}
                    >
                      <FlipHorizontal2 className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      disabled={locked}
                      onClick={() =>
                        onUpdateTransform((prev) => ({
                          ...prev,
                          flipY: !prev.flipY,
                        }))
                      }
                      title="Flip vertical"
                      className={`flex h-9 w-9 items-center justify-center rounded-xl transition disabled:opacity-35 ${
                        transform.flipY
                          ? "bg-cyan-400/25 text-cyan-200"
                          : "bg-white/8 text-slate-200 hover:bg-white/15"
                      }`}
                    >
                      <FlipVertical2 className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      disabled={locked}
                      onClick={onResetTransform}
                      title="Reset alignment"
                      className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/8 text-slate-200 hover:bg-white/15 disabled:opacity-35"
                    >
                      <RotateCcw className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {/* Pro Alignment Tools: 4-Corner Perspective Warp & Wall Anchor Pins */}
                <div className="grid grid-cols-2 gap-1.5">
                  <div className="flex gap-1">
                    <button
                      type="button"
                      disabled={locked || !hasImage}
                      onClick={onTogglePerspectiveMode}
                      className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl border py-2 text-[11px] font-semibold transition disabled:opacity-35 ${
                        perspectiveEditMode
                          ? "border-cyan-300/70 bg-cyan-400/25 text-cyan-100"
                          : hasWarp
                          ? "border-cyan-400/35 bg-cyan-400/10 text-cyan-200"
                          : "border-white/10 bg-white/5 text-slate-200 hover:bg-white/10"
                      }`}
                    >
                      <Scan className="h-3.5 w-3.5" />
                      {perspectiveEditMode ? "Done Warp" : "4-Corner Warp"}
                    </button>
                    {hasWarp && !locked && (
                      <button
                        type="button"
                        onClick={onResetPerspective}
                        title="Reset perspective warp"
                        className="flex w-8 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-slate-300 hover:bg-white/15"
                      >
                        <RotateCcw className="h-3 w-3" />
                      </button>
                    )}
                  </div>

                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={onToggleAnchorMode}
                      className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl border py-2 text-[11px] font-semibold transition ${
                        anchorEditMode
                          ? "border-amber-300/70 bg-amber-400/25 text-amber-100"
                          : anchorCount > 0
                          ? "border-amber-400/35 bg-amber-400/10 text-amber-200"
                          : "border-white/10 bg-white/5 text-slate-200 hover:bg-white/10"
                      }`}
                    >
                      <MapPin className="h-3.5 w-3.5" />
                      {anchorEditMode
                        ? `Done (${anchorCount})`
                        : anchorCount > 0
                        ? `Pins (${anchorCount})`
                        : "Wall Pins"}
                    </button>
                    {anchorCount > 0 && (
                      <button
                        type="button"
                        onClick={onClearAnchors}
                        title="Clear wall pins"
                        className="flex w-8 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-slate-300 hover:bg-white/15"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Alignment grid selector */}
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-[11px] text-slate-400">
                    <Grid3x3 className="h-3.5 w-3.5" /> Grid
                  </span>
                  <div className="flex gap-1">
                    {GRID_OPTIONS.map((g) => (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() =>
                          onUpdateTransform((prev) => ({ ...prev, grid: g.id }))
                        }
                        className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                          transform.grid === g.id
                            ? "bg-cyan-400/25 text-cyan-200 ring-1 ring-cyan-300/40"
                            : "bg-white/5 text-slate-300 hover:bg-white/10"
                        }`}
                      >
                        {g.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {tab === "filter" && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-1.5">
                  {FILTER_OPTIONS.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      disabled={!hasImage || isFiltering}
                      onClick={() => onChangeFilter(f.id)}
                      className={`rounded-xl border px-3 py-2 text-left transition disabled:opacity-40 ${
                        transform.filterMode === f.id
                          ? "border-cyan-300/60 bg-cyan-400/15 text-white"
                          : "border-white/10 bg-white/5 text-slate-200 hover:bg-white/10"
                      }`}
                    >
                      <div className="flex items-center justify-between text-xs font-semibold">
                        <span>{f.label}</span>
                        {isFiltering && transform.filterMode === f.id && (
                          <Loader2 className="h-3 w-3 animate-spin text-cyan-300" />
                        )}
                      </div>
                      <div className="text-[10px] text-slate-400">{f.desc}</div>
                    </button>
                  ))}
                </div>

                {transform.filterMode !== "original" && (
                  <div className="space-y-2.5">
                    {/* Custom Ink Color Swatches */}
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-400">Ink Color</span>
                      <div className="flex items-center gap-1.5">
                        {COLOR_SWATCHES.map((swatch) => {
                          const active = lineColor === swatch.hex;
                          return (
                            <button
                              key={swatch.label}
                              type="button"
                              disabled={!hasImage}
                              title={swatch.label}
                              aria-label={`Line color ${swatch.label}`}
                              onClick={() => onChangeLineColor(swatch.hex)}
                              className={`h-6 w-6 rounded-full border transition active:scale-90 ${
                                active
                                  ? "scale-110 border-white ring-2 ring-cyan-400/70"
                                  : "border-white/25 opacity-80 hover:opacity-100"
                              }`}
                              style={{ background: swatch.bg }}
                            />
                          );
                        })}
                      </div>
                    </div>

                    {/* Line Thickness Selector */}
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-400">Thickness</span>
                      <div className="flex gap-1">
                        {([1, 2, 3] as const).map((level) => (
                          <button
                            key={level}
                            type="button"
                            disabled={!hasImage}
                            onClick={() => onChangeLineThickness(level)}
                            className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                              lineThickness === level
                                ? "bg-cyan-400/25 text-cyan-200 ring-1 ring-cyan-300/40"
                                : "bg-white/5 text-slate-300 hover:bg-white/10"
                            }`}
                          >
                            {level === 1 ? "Fine" : level === 2 ? "Med" : "Bold"}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <div className="mb-0.5 flex justify-between text-[11px] text-slate-300">
                        <span>Edge Sensitivity</span>
                        <span className="font-mono text-cyan-300">
                          {edgeThreshold}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={12}
                        max={95}
                        step={1}
                        disabled={!hasImage}
                        value={edgeThreshold}
                        onChange={(e) =>
                          onChangeEdgeThreshold(Number(e.target.value))
                        }
                        className="tracer-slider w-full"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={onToggleInvertEdge}
                      className={`w-full rounded-xl border py-1.5 text-xs font-medium transition ${
                        invertEdge
                          ? "border-cyan-300/50 bg-cyan-400/20 text-cyan-100"
                          : "border-white/10 bg-white/5 text-slate-300 hover:bg-white/10"
                      }`}
                    >
                      {invertEdge ? "Inverted Edges: ON" : "Invert Edge Detail"}
                    </button>
                  </div>
                )}
              </div>
            )}

            {tab === "style" && (
              <div className="space-y-3">
                <div>
                  <div className="mb-0.5 flex justify-between text-[11px] text-slate-300">
                    <span>Overlay Opacity</span>
                    <span className="font-mono text-cyan-300">
                      {Math.round(transform.opacity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={transform.opacity}
                    onChange={(e) =>
                      onUpdateTransform((prev) => ({
                        ...prev,
                        opacity: Number(e.target.value),
                      }))
                    }
                    className="tracer-slider w-full"
                  />
                </div>

                {/* Blend Mode */}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-400">Blend</span>
                  <div className="flex gap-1">
                    {BLEND_OPTIONS.map((b) => (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() =>
                          onUpdateTransform((prev) => ({ ...prev, blendMode: b.id }))
                        }
                        className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                          currentBlend === b.id
                            ? "bg-cyan-400/25 text-cyan-200 ring-1 ring-cyan-300/40"
                            : "bg-white/5 text-slate-300 hover:bg-white/10"
                        }`}
                      >
                        {b.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Hardware Optical Zoom (if device supports it) */}
                {zoomRange && (
                  <div>
                    <div className="mb-0.5 flex justify-between text-[11px] text-slate-300">
                      <span>Lens Zoom (Optical)</span>
                      <span className="font-mono text-cyan-300">
                        {cameraZoom.toFixed(1)}×
                      </span>
                    </div>
                    <input
                      type="range"
                      min={zoomRange.min}
                      max={zoomRange.max}
                      step={zoomRange.step}
                      value={cameraZoom}
                      onChange={(e) => onChangeCameraZoom(Number(e.target.value))}
                      className="tracer-slider w-full"
                    />
                  </div>
                )}

                {/* Stream Quality Preset */}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-400">Stream</span>
                  <div className="flex gap-1">
                    {(
                      [
                        { id: "sharp", label: "Sharp 1080p" },
                        { id: "smooth", label: "Smooth 720p" },
                      ] as const
                    ).map((q) => (
                      <button
                        key={q.id}
                        type="button"
                        onClick={() => onChangeCameraQuality(q.id)}
                        className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                          cameraQuality === q.id
                            ? "bg-cyan-400/25 text-cyan-200 ring-1 ring-cyan-300/40"
                            : "bg-white/5 text-slate-300 hover:bg-white/10"
                        }`}
                      >
                        {q.label}
                      </button>
                    ))}
                  </div>
                </div>

                {focusSupported && (
                  <button
                    type="button"
                    onClick={onToggleFocusLock}
                    className={`flex w-full items-center justify-center gap-1.5 rounded-xl border py-2 text-xs font-medium transition ${
                      focusLocked
                        ? "border-amber-300/50 bg-amber-400/20 text-amber-100"
                        : "border-white/10 bg-white/5 text-slate-200 hover:bg-white/10"
                    }`}
                  >
                    <Crosshair className="h-3.5 w-3.5" />
                    {focusLocked
                      ? "AF / Exposure Locked (Tap to Unlock)"
                      : "Lock Camera Focus & Exposure"}
                  </button>
                )}

                {/* Clean-Camera Drawing Time-Lapse Recorder */}
                {timelapseSupported && (
                  <div className="rounded-2xl border border-white/10 bg-black/35 p-2.5">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-200">
                        <Film className="h-3.5 w-3.5 text-rose-400" />
                        Drawing Time-Lapse
                      </span>
                      <div className="flex gap-1">
                        {TIMELAPSE_INTERVALS.map((sec) => (
                          <button
                            key={sec}
                            type="button"
                            disabled={timelapseRecording}
                            onClick={() => onChangeTimelapseInterval(sec)}
                            className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] transition disabled:opacity-45 ${
                              timelapseInterval === sec
                                ? "bg-rose-400/25 text-rose-200 ring-1 ring-rose-300/40"
                                : "bg-white/5 text-slate-400"
                            }`}
                          >
                            {sec}s
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={onToggleTimelapse}
                        className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl py-1.5 text-xs font-semibold transition active:scale-95 ${
                          timelapseRecording
                            ? "bg-rose-500 text-white"
                            : "bg-white/10 text-slate-100 hover:bg-white/15"
                        }`}
                      >
                        {timelapseRecording ? (
                          <>
                            <Square className="h-3 w-3 fill-current" />
                            Stop ({timelapseFrames}f)
                          </>
                        ) : (
                          <>
                            <span className="h-2 w-2 rounded-full bg-rose-400" />
                            Record Clean Feed
                          </>
                        )}
                      </button>
                      {timelapseReady && !timelapseRecording && (
                        <button
                          type="button"
                          onClick={onDownloadTimelapse}
                          className="flex items-center gap-1 rounded-xl bg-emerald-400 px-3 py-1.5 text-xs font-bold text-slate-950 transition hover:bg-emerald-300 active:scale-95"
                        >
                          <Download className="h-3.5 w-3.5" />
                          Save
                        </button>
                      )}
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-[11px] text-slate-400">
                    <Zap className="h-3.5 w-3.5" /> Local Blink
                  </span>
                  <div className="flex gap-1">
                    {STROBE_OPTIONS.map((hz) => (
                      <button
                        key={hz}
                        type="button"
                        onClick={() => onChangeStrobe(hz)}
                        className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                          strobeHz === hz
                            ? "bg-cyan-400/25 text-cyan-200 ring-1 ring-cyan-300/40"
                            : "bg-white/5 text-slate-300 hover:bg-white/10"
                        }`}
                      >
                        {hz === 0 ? "Off" : `${hz}Hz`}
                      </button>
                    ))}
                  </div>
                </div>

                {hasImage && (
                  <button
                    type="button"
                    onClick={onClearImage}
                    className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 py-2 text-xs font-medium text-rose-200 transition hover:bg-rose-500/20"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Remove Image
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Always-Visible Primary Dock */}
        <div className="flex items-center justify-between gap-1.5 p-2">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex h-11 items-center gap-1.5 rounded-2xl bg-white/10 px-2.5 text-xs font-semibold text-white transition hover:bg-white/20 active:scale-95"
          >
            <ImagePlus className="h-4 w-4 text-cyan-300" />
            <span>{hasImage ? "Img" : "Upload"}</span>
          </button>

          <button
            type="button"
            onClick={onOpenTextModal}
            aria-label="Create text to trace"
            title="Text to Trace generator"
            className="flex h-11 w-10 items-center justify-center rounded-2xl bg-white/8 text-cyan-200 transition hover:bg-white/15 active:scale-95"
          >
            <Type className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => {
              hapticTap(15);
              onUpdateTransform((prev) => ({ ...prev, locked: !prev.locked }));
            }}
            className={`flex h-11 flex-1 items-center justify-center gap-1.5 rounded-2xl text-xs font-bold tracking-wide transition active:scale-95 ${
              locked
                ? "bg-amber-400 text-slate-950 shadow-[0_0_20px_rgba(251,191,36,0.35)]"
                : "bg-cyan-400 text-slate-950 shadow-[0_0_20px_rgba(34,211,238,0.28)]"
            }`}
          >
            {locked ? (
              <>
                <Lock className="h-4 w-4" />
                Locked
              </>
            ) : (
              <>
                <Unlock className="h-4 w-4" />
                Lock
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onFlipCamera}
            aria-label="Switch camera"
            title="Switch rear/front camera"
            className="flex h-11 w-10 items-center justify-center rounded-2xl bg-white/8 text-slate-200 transition hover:bg-white/15 active:scale-95"
          >
            <SwitchCamera className="h-4 w-4" />
          </button>

          {torchSupported && (
            <button
              type="button"
              onClick={onToggleTorch}
              aria-label="Toggle flashlight"
              title="Flashlight"
              className={`flex h-11 w-10 items-center justify-center rounded-2xl transition active:scale-95 ${
                torchOn
                  ? "bg-amber-300 text-slate-950"
                  : "bg-white/8 text-slate-200 hover:bg-white/15"
              }`}
            >
              <Flashlight className="h-4 w-4" />
            </button>
          )}

          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-label={expanded ? "Collapse controls" : "Expand controls"}
            className={`relative flex h-11 w-10 items-center justify-center rounded-2xl transition active:scale-95 ${
              expanded
                ? "bg-white/20 text-white"
                : "bg-white/8 text-slate-200 hover:bg-white/15"
            }`}
          >
            {timelapseRecording && (
              <span className="absolute right-1.5 top-1.5 h-2 w-2 animate-pulse rounded-full bg-rose-500" />
            )}
            {expanded ? (
              <ChevronDown className="h-4 w-4" />
            ) : (
              <ChevronUp className="h-4 w-4" />
            )}
          </button>
        </div>
      </div>
    </div>
  );
});


