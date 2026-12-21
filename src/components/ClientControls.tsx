"use client";

import { useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Zap,
} from "lucide-react";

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
}

export function ClientControls({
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
}: ClientControlsProps) {
  const [minimized, setMinimized] = useState(false);

  if (minimized) {
    return (
      <div className="safe-bottom pointer-events-none fixed inset-x-0 bottom-0 z-30 flex items-center justify-between px-3">
        <button
          type="button"
          onPointerDown={onPeekStart}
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
    <div className="safe-bottom pointer-events-none fixed inset-x-0 bottom-0 z-30 flex flex-col items-center px-3">
      <div className="glass-panel pointer-events-auto w-full max-w-md rounded-3xl p-3 shadow-2xl">
        {/* Opacity slider row */}
        <div className="mb-2.5 flex items-center gap-3 px-1">
          <span className="w-14 shrink-0 text-[11px] font-medium text-slate-300">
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

        {/* Action row */}
        <div className="flex items-center justify-between gap-1.5">
          {/* Hold to peek */}
          <button
            type="button"
            onPointerDown={onPeekStart}
            onPointerUp={onPeekEnd}
            onPointerCancel={onPeekEnd}
            onPointerLeave={onPeekEnd}
            className={`no-select flex h-11 flex-1 items-center justify-center gap-1.5 rounded-2xl text-xs font-bold transition active:scale-95 ${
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
            className={`flex h-11 items-center gap-1 rounded-2xl px-3 text-xs font-semibold transition active:scale-95 ${
              strobeHz > 0
                ? "bg-amber-400/25 text-amber-200 ring-1 ring-amber-300/40"
                : "bg-white/10 text-slate-200 hover:bg-white/15"
            }`}
          >
            <Zap className="h-3.5 w-3.5" />
            <span className="font-mono">
              {strobeHz === 0 ? "Off" : `${strobeHz}Hz`}
            </span>
          </button>

          {/* Viewer Zoom Controls */}
          <div className="flex h-11 items-center gap-0.5 rounded-2xl bg-white/8 p-1">
            <button
              type="button"
              onClick={onZoomOut}
              aria-label="Zoom out viewer"
              className="flex h-9 w-8 items-center justify-center rounded-xl text-slate-200 hover:bg-white/15 active:scale-95"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onResetZoom}
              title="Reset viewer zoom"
              className="flex h-9 items-center gap-0.5 rounded-xl px-1.5 font-mono text-[11px] font-semibold text-cyan-200 hover:bg-white/15"
            >
              {viewerScale.toFixed(1)}×
              {viewerScale > 1.05 && <RotateCcw className="h-2.5 w-2.5" />}
            </button>
            <button
              type="button"
              onClick={onZoomIn}
              aria-label="Zoom in viewer"
              className="flex h-9 w-8 items-center justify-center rounded-xl text-slate-200 hover:bg-white/15 active:scale-95"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={onRequestSync}
            aria-label="Re-sync overlay"
            title="Re-sync image from host"
            className="flex h-11 w-10 items-center justify-center rounded-2xl bg-white/8 text-slate-300 hover:bg-white/15 active:scale-95"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setMinimized(true)}
            aria-label="Minimize controls"
            title="Hide panel"
            className="flex h-11 w-10 items-center justify-center rounded-2xl bg-white/8 text-slate-300 hover:bg-white/15 active:scale-95"
          >
            <ChevronDown className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
