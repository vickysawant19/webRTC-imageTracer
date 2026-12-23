"use client";

import { useEffect, useRef, useState } from "react";
import { AlertCircle, Camera, QrCode, X } from "lucide-react";
import { type SignalingMode, normalizeRoomCode } from "@/lib/protocol";

export interface ScannedRoomResult {
  roomCode: string;
  mode?: SignalingMode;
}

interface QrScannerModalProps {
  open: boolean;
  onClose: () => void;
  onDetected: (result: ScannedRoomResult) => void;
}

function parseScannedQr(raw: string): ScannedRoomResult | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Try parsing as TraceLink join URL first
  try {
    const url = new URL(trimmed);
    const roomParam = url.searchParams.get("room");
    if (roomParam) {
      const clean = normalizeRoomCode(roomParam);
      if (clean.length >= 4) {
        const modeParam = url.searchParams.get("mode");
        const mode: SignalingMode | undefined =
          modeParam === "local" || modeParam === "cloud" || modeParam === "auto"
            ? modeParam
            : undefined;
        return { roomCode: clean, mode };
      }
    }
  } catch {
    // Not a URL — fall through to raw room code check
  }

  const plain = normalizeRoomCode(trimmed);
  if (plain.length >= 4 && plain.length <= 8) {
    return { roomCode: plain };
  }
  return null;
}

export function QrScannerModal({
  open,
  onClose,
  onDetected,
}: QrScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let stream: MediaStream | null = null;
    let timerId: number | null = null;

    const boot = async () => {
      setError(null);
      setStarting(true);

      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices ||
        !navigator.mediaDevices.getUserMedia
      ) {
        setError("Camera access requires HTTPS on mobile browsers.");
        setStarting(false);
        return;
      }

      try {
        const [{ default: jsQR }, media] = await Promise.all([
          import("jsqr"),
          navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: "environment" },
              width: { ideal: 640 },
              height: { ideal: 480 },
            },
            audio: false,
          }),
        ]);

        if (cancelled) {
          for (const t of media.getTracks()) t.stop();
          return;
        }

        stream = media;
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = media;
        await video.play();
        setStarting(false);

        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) return;

        timerId = window.setInterval(() => {
          if (cancelled || !videoRef.current) return;
          const v = videoRef.current;
          if (v.readyState < 2 || v.videoWidth === 0 || v.videoHeight === 0) return;

          const scanW = Math.min(480, v.videoWidth);
          const scanH = Math.round((scanW / v.videoWidth) * v.videoHeight);
          if (canvas.width !== scanW || canvas.height !== scanH) {
            canvas.width = scanW;
            canvas.height = scanH;
          }
          ctx.drawImage(v, 0, 0, scanW, scanH);
          const imageData = ctx.getImageData(0, 0, scanW, scanH);
          const code = jsQR(imageData.data, scanW, scanH, {
            inversionAttempts: "dontInvert",
          });
          if (code?.data) {
            const parsed = parseScannedQr(code.data);
            if (parsed) {
              if (typeof navigator.vibrate === "function") {
                try {
                  navigator.vibrate(25);
                } catch {
                  // ignore
                }
              }
              cancelled = true;
              if (timerId !== null) window.clearInterval(timerId);
              if (stream) {
                for (const t of stream.getTracks()) t.stop();
              }
              onDetected(parsed);
            }
          }
        }, 140);
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.name === "NotAllowedError"
                ? "Camera permission denied. Allow camera access to scan QR codes."
                : err.message
              : "Could not start QR camera scanner."
          );
          setStarting(false);
        }
      }
    };

    void boot();

    return () => {
      cancelled = true;
      if (timerId !== null) {
        window.clearInterval(timerId);
      }
      if (stream) {
        for (const t of stream.getTracks()) t.stop();
      }
    };
  }, [onDetected, open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="glass-panel relative w-full max-w-sm overflow-hidden rounded-3xl p-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-400/15 text-emerald-300">
              <QrCode className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">Scan Host QR</h2>
              <p className="text-[11px] text-slate-400">
                Point at Phone 1&apos;s pairing QR code
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close QR scanner"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-slate-200 hover:bg-white/20"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="relative aspect-square w-full overflow-hidden rounded-2xl bg-black">
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className="h-full w-full object-cover"
          />

          {/* Glowing QR Target Frame */}
          {!error && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="relative h-52 w-52">
                <span className="absolute left-0 top-0 h-8 w-8 rounded-tl-xl border-l-4 border-t-4 border-emerald-400" />
                <span className="absolute right-0 top-0 h-8 w-8 rounded-tr-xl border-r-4 border-t-4 border-emerald-400" />
                <span className="absolute bottom-0 left-0 h-8 w-8 rounded-bl-xl border-b-4 border-l-4 border-emerald-400" />
                <span className="absolute bottom-0 right-0 h-8 w-8 rounded-br-xl border-b-4 border-r-4 border-emerald-400" />
              </div>
            </div>
          )}

          {starting && !error && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/60 text-xs text-slate-300">
              <Camera className="mb-2 h-6 w-6 animate-pulse text-emerald-300" />
              Starting camera…
            </div>
          )}

          {error && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/85 p-5 text-center text-xs text-rose-200">
              <AlertCircle className="mb-2 h-7 w-7 text-rose-400" />
              {error}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
