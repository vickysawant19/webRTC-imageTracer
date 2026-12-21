"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export interface CameraResolution {
  width: number;
  height: number;
}

export function useCamera(autoStart = true) {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [facing, setFacing] = useState<"environment" | "user">("environment");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [resolution, setResolution] = useState<CameraResolution | null>(null);

  const streamRef = useRef<MediaStream | null>(null);

  const stop = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    setStream(null);
    setTorchOn(false);
    setTorchSupported(false);
  }, []);

  const start = useCallback(
    async (targetFacing: "environment" | "user" = facing) => {
      setLoading(true);
      setError(null);

      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices ||
        !navigator.mediaDevices.getUserMedia
      ) {
        const isInsecure =
          typeof window !== "undefined" &&
          !window.isSecureContext &&
          window.location.hostname !== "localhost" &&
          window.location.hostname !== "127.0.0.1";
        setError(
          isInsecure
            ? "Camera access requires HTTPS on mobile browsers. Use the https:// LAN URL printed by 'npm run lan' (or deploy to Vercel)."
            : "Camera API is unavailable in this browser."
        );
        setLoading(false);
        return null;
      }

      stop();

      const attempts: MediaStreamConstraints[] = [
        {
          video: {
            facingMode: { ideal: targetFacing },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        },
        {
          video: {
            facingMode: targetFacing,
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        },
        {
          video: true,
          audio: false,
        },
      ];

      let acquired: MediaStream | null = null;
      let lastError: unknown = null;

      for (const constraints of attempts) {
        try {
          acquired = await navigator.mediaDevices.getUserMedia(constraints);
          break;
        } catch (err) {
          lastError = err;
        }
      }

      if (!acquired) {
        const msg =
          lastError instanceof Error
            ? lastError.name === "NotAllowedError"
              ? "Camera permission denied. Please allow camera access in browser settings and tap Retry."
              : lastError.message
            : "Could not access camera.";
        setError(msg);
        setLoading(false);
        return null;
      }

      streamRef.current = acquired;
      setStream(acquired);
      setFacing(targetFacing);
      setTorchOn(false);

      const videoTrack = acquired.getVideoTracks()[0];
      if (videoTrack) {
        const settings = videoTrack.getSettings();
        if (settings.width && settings.height) {
          setResolution({ width: settings.width, height: settings.height });
        }
        try {
          const caps = videoTrack.getCapabilities() as MediaTrackCapabilities & {
            torch?: boolean;
          };
          setTorchSupported(Boolean(caps?.torch));
        } catch {
          setTorchSupported(false);
        }
      }

      setLoading(false);
      return acquired;
    },
    [facing, stop]
  );

  const flipCamera = useCallback(async () => {
    const next = facing === "environment" ? "user" : "environment";
    return start(next);
  }, [facing, start]);

  const toggleTorch = useCallback(async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || !torchSupported) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  }, [torchOn, torchSupported]);

  useEffect(() => {
    if (autoStart) {
      void start("environment");
    }
    return () => {
      stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    stream,
    facing,
    error,
    loading,
    resolution,
    torchSupported,
    torchOn,
    start,
    stop,
    flipCamera,
    toggleTorch,
  };
}
