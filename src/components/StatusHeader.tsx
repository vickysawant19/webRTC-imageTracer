"use client";

import Link from "next/link";
import {
  ArrowLeft,
  Lock,
  Maximize2,
  Minimize2,
  QrCode,
  Sun,
  Unlock,
  Wifi,
  Globe,
} from "lucide-react";
import type { ConnectionStatus, ResolvedTransport } from "@/lib/protocol";

interface StatusHeaderProps {
  role: "host" | "client";
  roomCode: string;
  status: ConnectionStatus;
  transport: ResolvedTransport | null;
  peerCount: number;
  latencyMs: number | null;
  locked: boolean;
  wakeActive: boolean;
  wakeSupported: boolean;
  isFullscreen: boolean;
  transferProgress: number | null;
  onToggleWake: () => void;
  onToggleFullscreen: () => void;
  onOpenPairing?: () => void;
}

function statusMeta(status: ConnectionStatus, role: "host" | "client", peerCount: number) {
  switch (status) {
    case "connected":
      return {
        dot: "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]",
        label: role === "host" && peerCount > 1 ? `Live (${peerCount})` : "Live",
      };
    case "connecting":
    case "signaling":
      return { dot: "bg-amber-400 animate-pulse", label: "Pairing" };
    case "reconnecting":
      return { dot: "bg-amber-400 animate-pulse", label: "Retry" };
    case "waiting":
      return { dot: "bg-sky-400 animate-pulse", label: "Waiting" };
    case "error":
      return { dot: "bg-rose-500", label: "Error" };
    default:
      return { dot: "bg-slate-400", label: "Idle" };
  }
}

export function StatusHeader({
  role,
  roomCode,
  status,
  transport,
  peerCount,
  latencyMs,
  locked,
  wakeActive,
  wakeSupported,
  isFullscreen,
  transferProgress,
  onToggleWake,
  onToggleFullscreen,
  onOpenPairing,
}: StatusHeaderProps) {
  const meta = statusMeta(status, role, peerCount);

  return (
    <header className="safe-top pointer-events-none fixed inset-x-0 top-0 z-30 flex items-start justify-between gap-2 px-3">
      {/* Left pill: Back + Role / Room */}
      <div className="glass-panel pointer-events-auto flex items-center gap-1.5 rounded-full py-1 pl-1.5 pr-2.5 text-xs shadow-lg">
        <Link
          href="/"
          aria-label="Back to home"
          className="flex h-7 w-7 items-center justify-center rounded-full bg-white/5 text-slate-200 transition hover:bg-white/15 active:scale-95"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
        </Link>

        {role === "host" && onOpenPairing ? (
          <button
            type="button"
            onClick={onOpenPairing}
            className="flex items-center gap-1.5 rounded-full bg-cyan-400/15 px-2.5 py-1 font-mono text-[11px] font-semibold tracking-wider text-cyan-200 transition hover:bg-cyan-400/25 active:scale-95"
            title="Show QR code & room code"
          >
            <QrCode className="h-3 w-3" />
            {roomCode}
          </button>
        ) : (
          <span className="rounded-full bg-white/10 px-2.5 py-1 font-mono text-[11px] font-semibold tracking-wider text-slate-100">
            {roomCode}
          </span>
        )}

        <div className="flex items-center gap-1.5 pl-0.5 text-[11px] text-slate-200">
          <span className={`h-2 w-2 rounded-full ${meta.dot}`} />
          <span className="font-medium">{meta.label}</span>
          {latencyMs !== null && status === "connected" && (
            <span className="hidden text-[10px] text-slate-400 sm:inline">
              {latencyMs}ms
            </span>
          )}
        </div>

        {transport && (
          <span
            className="hidden items-center gap-1 rounded-full bg-white/5 px-1.5 py-0.5 text-[10px] text-slate-300 sm:inline-flex"
            title={transport === "local" ? "Local LAN WebRTC" : "Cloud WebRTC"}
          >
            {transport === "local" ? (
              <Wifi className="h-2.5 w-2.5 text-emerald-300" />
            ) : (
              <Globe className="h-2.5 w-2.5 text-cyan-300" />
            )}
            {transport === "local" ? "LAN" : "Cloud"}
          </span>
        )}
      </div>

      {/* Right pill: Lock state + Wake Lock + Fullscreen */}
      <div className="glass-panel pointer-events-auto flex items-center gap-1 rounded-full p-1 text-xs shadow-lg">
        <span
          className={`flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-medium ${
            locked
              ? "bg-amber-400/20 text-amber-200"
              : "bg-white/5 text-slate-300"
          }`}
          title={locked ? "Host overlay is locked" : "Host overlay is unlocked"}
        >
          {locked ? (
            <Lock className="h-3 w-3" />
          ) : (
            <Unlock className="h-3 w-3" />
          )}
          <span className="hidden sm:inline">
            {locked ? "Locked" : "Open"}
          </span>
        </span>

        {wakeSupported && (
          <button
            type="button"
            onClick={onToggleWake}
            aria-label="Toggle keep screen awake"
            title={wakeActive ? "Screen Wake Lock ON" : "Screen Wake Lock OFF"}
            className={`flex h-7 w-7 items-center justify-center rounded-full transition active:scale-95 ${
              wakeActive
                ? "bg-cyan-400/20 text-cyan-200"
                : "bg-white/5 text-slate-400 hover:bg-white/15"
            }`}
          >
            <Sun className="h-3.5 w-3.5" />
          </button>
        )}

        <button
          type="button"
          onClick={onToggleFullscreen}
          aria-label="Toggle fullscreen"
          title={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
          className="flex h-7 w-7 items-center justify-center rounded-full bg-white/5 text-slate-200 transition hover:bg-white/15 active:scale-95"
        >
          {isFullscreen ? (
            <Minimize2 className="h-3.5 w-3.5" />
          ) : (
            <Maximize2 className="h-3.5 w-3.5" />
          )}
        </button>
      </div>

      {/* Subtle image transfer progress bar */}
      {transferProgress !== null && (
        <div className="pointer-events-none fixed inset-x-0 top-0 z-40 h-1 bg-white/10">
          <div
            className="h-full bg-cyan-400 transition-[width] duration-150"
            style={{ width: `${Math.round(Math.min(1, Math.max(0.02, transferProgress)) * 100)}%` }}
          />
        </div>
      )}
    </header>
  );
}
