"use client";

import { memo, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Crosshair,
  Eye,
  EyeOff,
  Flashlight,
  Grid3x3,
  Minus,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Zap,
} from "lucide-react";
import type {
  HostCapabilitiesState,
  RemoteCommandAction,
} from "@/lib/protocol";

interface ClientControlsProps {
  localOpacity: number;
  onChangeOpacity: (opacity: number) => void;
  strobeHz: number;
  onCycleStrobe: () => void;
  peeking: boolean;
  onPeekStart: () => void;
  onPeekEnd: () => void;
  viewerScale: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetZoom: () => void;
  onRequestSync: () => void;
  hostStatus: HostCapabilitiesState | null;
  onRemoteCommand: (action: RemoteCommandAction) => void;
}

function hapticTap(ms = 10): void {
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    try {
      navigator.vibrate(ms);
    } catch {
      // ignore
    }
  }
}

export const ClientControls = memo(function ClientControls({
  localOpacity,
  onChangeOpacity,
  strobeHz,
  onCycleStrobe,
  peeking,
  onPeekStart,
  onPeekEnd,
  viewerScale,
  onZoomIn,
  onZoomOut,
  onResetZoom,
  onRequestSync,
  hostStatus,
  onRemoteCommand,
}: ClientControlsProps) {
  const [minimized, setMinimized] = useState(false);
  const [remoteOpen, setRemoteOpen] = useState(false);

  if (minimized) {
    return (
      <div className="safe-bottom pointer-events-none fixed inset-x-0 bottom-0 z-30 flex items-center justify-between px-3">
        <button
          type="button"
          onPointerDown={() => {
            hapticTap(10);
            onPeekStart();
          }}
          onPointerUp={onPeekEnd}
          onPointerCancel={onPeekEnd}
          onPointerLeave={onPeekEnd}
          className={`glass-panel pointer-events-auto flex h-12 items-center gap-2 rounded-full px-4 text-xs font-semibold shadow-xl active:scale-95 ${
            peeking ? "bg-white text-slate-950" : "text-white"
          }`}
        >
          {peeking ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          Hold Peek
        </button>

        <button
          type="button"
          onClick={() => setMinimized(false)}
          className="glass-panel pointer-events-auto flex h-12 items-center gap-1.5 rounded-full px-4 text-xs font-semibold text-cyan-200 shadow-xl active:scale-95"
        >
          <ChevronUp className="h-4 w-4" />
          Controls
        </button>
      </div>
    );
  }

  return (
    <div className="dock-container safe-bottom pointer-events-none fixed inset-x-0 bottom-0 z-30 flex flex-col items-center px-3">
      <div className="dock-card glass-panel pointer-events-auto w-full max-w-md rounded-3xl p-3 shadow-2xl">
        {/* Collapsible Remote Host Drawer (control Phone 1 without touching tripod!) */}
        {remoteOpen && (
          <div className="mb-3 rounded-2xl border border-white/10 bg-black/40 p-2.5">
            <div className="mb-2 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              <span className="flex items-center gap-1.5 text-cyan-300">
                <Radio className="h-3 w-3" />
                Remote Host Control
              </span>
              <span>No tripod touch</span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {hostStatus?.torchSupported && (
                <button
                  type="button"
                  onClick={() => onRemoteCommand("toggle-torch")}
                  className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-medium transition active:scale-95 ${
                    hostStatus.torchOn
                      ? "bg-amber-300 text-slate-950"
                      : "bg-white/10 text-slate-200 hover:bg-white/15"
                  }`}
                >
                  <Flashlight className="h-3.5 w-3.5" />
                  {hostStatus.torchOn ? "Torch ON" : "Torch"}
                </button>
              )}

              {hostStatus?.focusSupported && (
                <button
                  type="button"
                  onClick={() => onRemoteCommand("toggle-focus")}
                  className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-medium transition active:scale-95 ${
                    hostStatus.focusLocked
                      ? "bg-amber-400/25 text-amber-200 ring-1 ring-amber-300/40"
                      : "bg-white/10 text-slate-200 hover:bg-white/15"
                  }`}
                >
                  <Crosshair className="h-3.5 w-3.5" />
                  {hostStatus.focusLocked ? "AF Locked" : "Lock AF"}
                </button>
              )}

              <button
                type="button"
                onClick={() => onRemoteCommand("cycle-filter")}
                className="flex items-center justify-center gap-1.5 rounded-xl bg-white/10 py-2 text-xs font-medium text-slate-200 transition hover:bg-white/15 active:scale-95"
              >
                <Sparkles className="h-3.5 w-3.5 text-cyan-300" />
                Cycle Filter
              </button>

              <button
                type="button"
                onClick={() => onRemoteCommand("cycle-grid")}
                className="flex items-center justify-center gap-1.5 rounded-xl bg-white/10 py-2 text-xs font-medium text-slate-200 transition hover:bg-white/15 active:scale-95"
              >
                <Grid3x3 className="h-3.5 w-3.5 text-cyan-300" />
                Cycle Grid
              </button>

              <button
                type="button"
                onClick={onRequestSync}
                className="col-span-2 flex items-center justify-center gap-1.5 rounded-xl bg-white/8 py-1.5 text-[11px] font-medium text-slate-300 transition hover:bg-white/15 active:scale-95"
              >
                <RefreshCw className="h-3 w-3" />
                Re-sync Image from Host
              </button>
            </div>
          </div>
        )}

        {/* Opacity slider row */}
        <div className="mb-2.5 flex items-center gap-3 px-1">
          <span className="w-12 shrink-0 text-[11px] font-medium text-slate-300">
            Opacity
          </span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={localOpacity}
            onChange={(e) => onChangeOpacity(Number(e.target.value))}
            className="tracer-slider flex-1"
          />
          <span className="w-9 shrink-0 text-right font-mono text-[11px] font-semibold text-cyan-300">
            {Math.round(localOpacity * 100)}%
          </span>
        </div>

        {/* Action row — generous Hold Peek zone + compact tools */}
        <div className="flex items-center justify-between gap-1.5">
          {/* Hold to peek */}
          <button
            type="button"
            onPointerDown={() => {
              hapticTap(10);
              onPeekStart();
            }}
            onPointerUp={onPeekEnd}
            onPointerCancel={onPeekEnd}
            onPointerLeave={onPeekEnd}
            className={`no-select flex h-11 min-w-[104px] flex-1 items-center justify-center gap-1.5 rounded-2xl text-xs font-bold transition active:scale-95 ${
              peeking
                ? "bg-white text-slate-950"
                : "bg-cyan-400 text-slate-950 shadow-[0_0_16px_rgba(34,211,238,0.28)]"
            }`}
          >
            {peeking ? (
              <>
                <EyeOff className="h-4 w-4" />
                Peeking…
              </>
            ) : (
              <>
                <Eye className="h-4 w-4" />
                Hold Peek
              </>
            )}
          </button>

          {/* Strobe / Blink toggle */}
          <button
            type="button"
            onClick={onCycleStrobe}
            title="Cycle overlay blink rate"
            className={`flex h-11 items-center gap-1 rounded-2xl px-2.5 text-xs font-semibold transition active:scale-95 ${
              strobeHz > 0
                ? "bg-amber-400/25 text-amber-200 ring-1 ring-amber-300/40"
                : "bg-white/10 text-slate-200 hover:bg-white/15"
            }`}
          >
            <Zap className="h-3.5 w-3.5" />
            <span className="font-mono text-[11px]">
              {strobeHz === 0 ? "Off" : `${strobeHz}Hz`}
            </span>
          </button>

          {/* Viewer Zoom Controls */}
          <div className="flex h-11 items-center gap-0.5 rounded-2xl bg-white/8 p-1">
            <button
              type="button"
              onClick={onZoomOut}
              aria-label="Zoom out viewer"
              className="flex h-9 w-7 items-center justify-center rounded-xl text-slate-200 hover:bg-white/15 active:scale-95"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onResetZoom}
              title="Reset viewer zoom (or double-tap canvas)"
              className="flex h-9 items-center gap-0.5 rounded-xl px-1.5 font-mono text-[11px] font-semibold text-cyan-200 hover:bg-white/15"
            >
              {viewerScale.toFixed(1)}×
              {viewerScale > 1.05 && <RotateCcw className="h-2.5 w-2.5" />}
            </button>
            <button
              type="button"
              onClick={onZoomIn}
              aria-label="Zoom in viewer"
              className="flex h-9 w-7 items-center justify-center rounded-xl text-slate-200 hover:bg-white/15 active:scale-95"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Remote Host Controls toggle */}
          <button
            type="button"
            onClick={() => setRemoteOpen((v) => !v)}
            aria-label="Remote host controls"
            title="Remote control Host Phone 1"
            className={`flex h-11 w-10 items-center justify-center rounded-2xl transition active:scale-95 ${
              remoteOpen
                ? "bg-cyan-400/25 text-cyan-200 ring-1 ring-cyan-300/40"
                : "bg-white/8 text-slate-300 hover:bg-white/15"
            }`}
          >
            <Radio className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => setMinimized(true)}
            aria-label="Minimize controls"
            title="Hide panel"
            className="flex h-11 w-9 items-center justify-center rounded-2xl bg-white/8 text-slate-300 hover:bg-white/15 active:scale-95"
          >
            <ChevronDown className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
});

