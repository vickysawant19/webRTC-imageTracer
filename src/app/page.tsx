"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Camera,
  Globe,
  Hand,
  Lock,
  QrCode,
  ScanLine,
  Sparkles,
  Wifi,
} from "lucide-react";
import {
  QrScannerModal,
  type ScannedRoomResult,
} from "@/components/QrScannerModal";
import {
  SignalingMode,
  generateRoomCode,
  normalizeRoomCode,
} from "@/lib/protocol";

interface LanStatus {
  localWsEnabled: boolean;
  lanIps: string[];
  originHint: string;
}

export default function HomePage() {
  const router = useRouter();
  const [joinCode, setJoinCode] = useState("");
  const [mode, setMode] = useState<SignalingMode>("auto");
  const [lanStatus, setLanStatus] = useState<LanStatus | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);

  useEffect(() => {
    fetch("/api/lan-info", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: LanStatus | null) => {
        if (data) setLanStatus(data);
      })
      .catch(() => {});
  }, []);

  const handleStartHost = () => {
    const code = generateRoomCode(6);
    const modeQuery = mode !== "auto" ? `&mode=${mode}` : "";
    router.push(`/host?room=${code}${modeQuery}`);
  };

  const handleJoinClient = (e?: React.FormEvent) => {
    e?.preventDefault();
    const cleaned = normalizeRoomCode(joinCode);
    if (cleaned.length < 4) return;
    const modeQuery = mode !== "auto" ? `&mode=${mode}` : "";
    router.push(`/trace?room=${cleaned}${modeQuery}`);
  };

  const handleQrDetected = useCallback(
    (res: ScannedRoomResult) => {
      setScannerOpen(false);
      const targetMode = res.mode ?? mode;
      const modeQuery = targetMode !== "auto" ? `&mode=${targetMode}` : "";
      router.push(`/trace?room=${res.roomCode}${modeQuery}`);
    },
    [mode, router]
  );

  const resolvedIsLocal =
    mode === "local" || (mode === "auto" && Boolean(lanStatus?.localWsEnabled));

  return (
    <main className="relative flex min-h-dvh w-full flex-col items-center justify-center overflow-hidden px-4 py-8">
      {/* Ambient subtle radial glow */}
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_top,rgba(34,211,238,0.12),transparent_55%),radial-gradient(ellipse_at_bottom,rgba(52,211,153,0.08),transparent_50%)]" />

      <div className="relative z-10 w-full max-w-md space-y-6">
        {/* Brand Header */}
        <header className="text-center">
          <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl border border-cyan-400/30 bg-cyan-400/10 shadow-[0_0_30px_rgba(34,211,238,0.18)]">
            <ScanLine className="h-7 w-7 text-cyan-300" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-white">
            TraceLink
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Dual-mobile WebRTC camera lucida for tracing on walls or paper
          </p>

          {/* Network Mode Status Pill */}
          <div className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[11px] text-slate-300">
            {resolvedIsLocal ? (
              <>
                <Wifi className="h-3 w-3 text-emerald-300" />
                <span>Local Wi-Fi Ready (Offline LAN)</span>
              </>
            ) : (
              <>
                <Globe className="h-3 w-3 text-cyan-300" />
                <span>Cloud WebRTC (Internet Mode)</span>
              </>
            )}
          </div>
        </header>

        {/* Primary Role Cards */}
        <div className="space-y-3">
          {/* Option 1: Still Host */}
          <button
            type="button"
            onClick={handleStartHost}
            className="glass-panel group w-full rounded-3xl p-5 text-left transition hover:border-cyan-400/45 hover:bg-cyan-400/5 active:scale-[0.99]"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-cyan-400/15 text-cyan-300 ring-1 ring-cyan-400/25">
                <Camera className="h-6 w-6" />
              </div>
              <span className="inline-flex items-center gap-1 rounded-full bg-cyan-400/15 px-2.5 py-1 text-[11px] font-semibold text-cyan-200">
                Phone 1
                <ArrowRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5" />
              </span>
            </div>
            <h2 className="mt-3.5 text-lg font-semibold text-white">
              Start Still Host
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-400">
              Keep this phone still on a tripod aimed at the wall or paper.
              Upload an image, convert to line art, warp perspective, and lock it
              in place.
            </p>
            <div className="mt-3 flex flex-wrap gap-1.5 text-[10px] text-slate-300">
              <span className="inline-flex items-center gap-1 rounded-full bg-white/5 px-2 py-0.5">
                <Lock className="h-2.5 w-2.5 text-amber-300" /> Lockable Overlay
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-white/5 px-2 py-0.5">
                <Sparkles className="h-2.5 w-2.5 text-cyan-300" /> Edge Filter & Warp
              </span>
            </div>
          </button>

          {/* Option 2: Trace Client */}
          <div className="glass-panel rounded-3xl p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-400/15 text-emerald-300 ring-1 ring-emerald-400/25">
                <Hand className="h-6 w-6" />
              </div>
              <span className="rounded-full bg-emerald-400/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-200">
                Phone 2
              </span>
            </div>
            <h2 className="mt-3.5 text-lg font-semibold text-white">
              Join as Trace Client
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-400">
              Hold this phone in your hand while tracing. Zoom into details,
              split-wipe compare, boost pencil contrast, or control Host remotely.
            </p>

            <form onSubmit={handleJoinClient} className="mt-4 flex gap-2">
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
                inputMode="text"
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                maxLength={8}
                placeholder="ROOM CODE"
                value={joinCode}
                onChange={(e) => setJoinCode(normalizeRoomCode(e.target.value))}
                className="min-w-0 flex-1 rounded-2xl border border-white/15 bg-black/50 px-3 py-3 text-center font-mono text-base font-bold tracking-[0.22em] text-white placeholder:font-sans placeholder:text-xs placeholder:font-medium placeholder:tracking-widest placeholder:text-slate-500 focus:border-emerald-400/60 focus:outline-none"
              />
              <button
                type="submit"
                disabled={normalizeRoomCode(joinCode).length < 4}
                className="flex shrink-0 items-center gap-1.5 rounded-2xl bg-emerald-400 px-4 py-3 text-sm font-bold text-slate-950 transition hover:bg-emerald-300 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Trace
                <ArrowRight className="h-4 w-4" />
              </button>
            </form>
          </div>
        </div>

        {/* Hybrid Connection Mode Toggle */}
        <div className="glass-panel flex items-center justify-between gap-2 rounded-2xl p-2 text-xs">
          <span className="pl-2 text-[11px] font-medium text-slate-400">
            Connection
          </span>
          <div className="flex gap-1">
            {(
              [
                { id: "auto", label: "Auto" },
                { id: "local", label: "LAN" },
                { id: "cloud", label: "Internet" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMode(opt.id)}
                disabled={opt.id === "local" && lanStatus !== null && !lanStatus.localWsEnabled}
                title={
                  opt.id === "local" && lanStatus !== null && !lanStatus.localWsEnabled
                    ? "Start with 'npm run lan' to enable offline LAN signaling"
                    : undefined
                }
                className={`rounded-xl px-3 py-1.5 text-[11px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-35 ${
                  mode === opt.id
                    ? "bg-white/15 text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {lanStatus?.localWsEnabled && lanStatus.lanIps.length > 0 && (
          <p className="text-center font-mono text-[11px] text-slate-500">
            LAN URL: {lanStatus.originHint}
          </p>
        )}
      </div>

      <QrScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={handleQrDetected}
      />
    </main>
  );
}

