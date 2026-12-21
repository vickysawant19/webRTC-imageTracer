"use client";

import { useMemo, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import {
  Check,
  Copy,
  Globe,
  RefreshCw,
  Share2,
  Wifi,
  X,
} from "lucide-react";
import type { LanInfo } from "@/hooks/useTraceSession";
import type { ResolvedTransport } from "@/lib/protocol";

interface PairingModalProps {
  open: boolean;
  onClose: () => void;
  roomCode: string;
  transport: ResolvedTransport | null;
  lanInfo: LanInfo | null;
  peerCount: number;
  onRegenerateCode: () => void;
}

export function PairingModal({
  open,
  onClose,
  roomCode,
  transport,
  lanInfo,
  peerCount,
  onRegenerateCode,
}: PairingModalProps) {
  const [copied, setCopied] = useState(false);
  const [selectedIp, setSelectedIp] = useState<string>("");

  const isLocalhost =
    typeof window !== "undefined" &&
    (window.location.hostname === "localhost" ||
      window.location.hostname === "127.0.0.1");

  const activeLanIp =
    selectedIp ||
    (lanInfo?.lanIps && lanInfo.lanIps.length > 0 ? lanInfo.lanIps[0] : "");

  const joinUrl = useMemo(() => {
    if (typeof window === "undefined") return "";
    let base = window.location.origin;
    if (transport === "local" && isLocalhost && activeLanIp) {
      const proto = lanInfo?.protocol || window.location.protocol.replace(":", "");
      const port = lanInfo?.port || (window.location.port ? Number(window.location.port) : null);
      const portPart = port && port !== 80 && port !== 443 ? `:${port}` : "";
      base = `${proto}://${activeLanIp}${portPart}`;
    }
    const modeParam = transport ? `&mode=${transport}` : "";
    return `${base}/trace?room=${encodeURIComponent(roomCode)}${modeParam}`;
  }, [activeLanIp, isLocalhost, lanInfo?.port, lanInfo?.protocol, roomCode, transport]);

  if (!open) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(joinUrl || roomCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: `TraceLink Room ${roomCode}`,
          text: `Open Trace Client to trace with room code ${roomCode}`,
          url: joinUrl,
        });
      } catch {
        // cancelled
      }
    } else {
      await handleCopy();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="glass-panel relative w-full max-w-sm rounded-3xl p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-white">
              Pair Trace Client
            </h2>
            <p className="text-xs text-slate-400">
              Scan on your second phone or enter the room code
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close pairing dialog"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-slate-200 transition hover:bg-white/20"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode badge */}
        <div className="mb-4 flex items-center justify-between rounded-2xl border border-white/10 bg-white/5 px-3 py-2 text-xs">
          <div className="flex items-center gap-2 text-slate-200">
            {transport === "local" ? (
              <Wifi className="h-3.5 w-3.5 text-emerald-300" />
            ) : (
              <Globe className="h-3.5 w-3.5 text-cyan-300" />
            )}
            <span>
              {transport === "local"
                ? "Local Wi-Fi (Offline LAN)"
                : "Cloud WebRTC (Internet)"}
            </span>
          </div>
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
              peerCount > 0
                ? "bg-emerald-400/20 text-emerald-200"
                : "bg-white/10 text-slate-300"
            }`}
          >
            {peerCount > 0 ? `${peerCount} paired` : "Waiting"}
          </span>
        </div>

        {/* QR Code */}
        <div className="mx-auto mb-4 flex w-fit items-center justify-center rounded-2xl bg-white p-3.5 shadow-inner">
          {joinUrl && (
            <QRCodeSVG
              value={joinUrl}
              size={188}
              level="M"
              includeMargin={false}
            />
          )}
        </div>

        {/* Room Code */}
        <div className="mb-3 flex items-center justify-between rounded-2xl border border-cyan-400/25 bg-cyan-400/10 px-4 py-2.5">
          <div>
            <div className="text-[10px] uppercase tracking-widest text-cyan-300/80">
              Room Code
            </div>
            <div className="font-mono text-2xl font-bold tracking-[0.25em] text-white">
              {roomCode}
            </div>
          </div>
          <button
            type="button"
            onClick={onRegenerateCode}
            aria-label="Generate new room code"
            title="New room code"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-cyan-100 transition hover:bg-white/20 active:scale-95"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
        </div>

        {/* Optional LAN IP selector when multiple adapters exist (e.g. Wi-Fi vs Hotspot) */}
        {transport === "local" &&
          isLocalhost &&
          lanInfo &&
          lanInfo.lanIps.length > 1 && (
            <div className="mb-3 flex flex-wrap items-center justify-center gap-1">
              {lanInfo.lanIps.map((ip) => (
                <button
                  key={ip}
                  type="button"
                  onClick={() => setSelectedIp(ip)}
                  className={`rounded-full px-2.5 py-1 font-mono text-[10px] transition ${
                    activeLanIp === ip
                      ? "bg-cyan-400/25 text-cyan-200 ring-1 ring-cyan-300/40"
                      : "bg-white/5 text-slate-400 hover:bg-white/10"
                  }`}
                >
                  {ip}
                </button>
              ))}
            </div>
          )}

        {/* Link Preview */}
        <div className="mb-4 truncate rounded-xl bg-black/40 px-3 py-2 font-mono text-[11px] text-slate-300">
          {joinUrl}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={handleCopy}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/10 py-2.5 text-xs font-semibold text-white transition hover:bg-white/20 active:scale-[0.98]"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-300" />
                Copied!
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                Copy Link
              </>
            )}
          </button>
          <button
            type="button"
            onClick={handleShare}
            className="flex items-center justify-center gap-1.5 rounded-xl bg-cyan-400 py-2.5 text-xs font-semibold text-slate-950 transition hover:bg-cyan-300 active:scale-[0.98]"
          >
            <Share2 className="h-3.5 w-3.5" />
            Share Link
          </button>
        </div>

        {transport === "local" && (
          <p className="mt-3 text-center text-[11px] leading-snug text-slate-400">
            Both phones must be on the same Wi-Fi/hotspot. On first open, accept
            the local HTTPS certificate prompt.
          </p>
        )}
      </div>
    </div>
  );
}
