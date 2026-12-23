"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export interface CameraResolution {
  width: number;
  height: number;
}

export type CameraQualityPreset = "sharp" | "smooth";

export interface CameraZoomRange {
  min: number;
  max: number;
  step: number;
}

interface ExtendedTrackCapabilities extends MediaTrackCapabilities {
  torch?: boolean;
  focusMode?: string[];
  exposureMode?: string[];
  zoom?: { min: number; max: number; step?: number };
}

interface ExtendedTrackSettings extends MediaTrackSettings {
  zoom?: number;
}

export function useCamera(autoStart = true) {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [facing, setFacing] = useState<"environment" | "user">("environment");
  const [quality, setQualityState] = useState<CameraQualityPreset>("sharp");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [focusSupported, setFocusSupported] = useState(false);
  const [focusLocked, setFocusLocked] = useState(false);
  const [zoomRange, setZoomRange] = useState<CameraZoomRange | null>(null);
  const [cameraZoom, setCameraZoomState] = useState<number>(1);
  const [resolution, setResolution] = useState<CameraResolution | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const qualityRef = useRef<CameraQualityPreset>("sharp");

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
    setFocusLocked(false);
    setFocusSupported(false);
    setZoomRange(null);
    setCameraZoomState(1);
  }, []);

  const start = useCallback(
    async (
      targetFacing: "environment" | "user" = facing,
      targetQuality: CameraQualityPreset = qualityRef.current
    ) => {
      setLoading(true);
      setError(null);
      qualityRef.current = targetQuality;
      setQualityState(targetQuality);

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

      // Cap FPS to 24fps in Sharp mode so WebRTC allocates more bits per frame for fine pencil lines
      const primaryConstraint: MediaStreamConstraints =
        targetQuality === "sharp"
          ? {
              video: {
                facingMode: { ideal: targetFacing },
                width: { ideal: 1920 },
                height: { ideal: 1080 },
                frameRate: { ideal: 24, max: 30 },
              },
              audio: false,
            }
          : {
              video: {
                facingMode: { ideal: targetFacing },
                width: { ideal: 1280 },
                height: { ideal: 720 },
                frameRate: { ideal: 30, max: 30 },
              },
              audio: false,
            };

      const attempts: MediaStreamConstraints[] = [
        primaryConstraint,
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
      setFocusLocked(false);

      const videoTrack = acquired.getVideoTracks()[0];
      if (videoTrack) {
        const settings = videoTrack.getSettings() as ExtendedTrackSettings;
        if (settings.width && settings.height) {
          setResolution({ width: settings.width, height: settings.height });
        }
        try {
          const caps = videoTrack.getCapabilities() as ExtendedTrackCapabilities;
          setTorchSupported(Boolean(caps?.torch));

          const canLockFocus =
            Array.isArray(caps?.focusMode) &&
            (caps.focusMode.includes("manual") || caps.focusMode.includes("single-shot"));
          const canLockExposure =
            Array.isArray(caps?.exposureMode) && caps.exposureMode.includes("manual");
          setFocusSupported(canLockFocus || canLockExposure);

          if (caps?.zoom && typeof caps.zoom.min === "number" && typeof caps.zoom.max === "number" && caps.zoom.max > caps.zoom.min) {
            setZoomRange({
              min: caps.zoom.min,
              max: Math.min(caps.zoom.max, 6),
              step: caps.zoom.step || 0.1,
            });
            setCameraZoomState(
              typeof settings.zoom === "number" ? settings.zoom : caps.zoom.min
            );
          } else {
            setZoomRange(null);
            setCameraZoomState(1);
          }
        } catch {
          setTorchSupported(false);
          setFocusSupported(false);
          setZoomRange(null);
        }
      }

      setLoading(false);
      return acquired;
    },
    [facing, stop]
  );

  const flipCamera = useCallback(async () => {
    const next = facing === "environment" ? "user" : "environment";
    return start(next, qualityRef.current);
  }, [facing, start]);

  const setQuality = useCallback(
    async (nextQuality: CameraQualityPreset) => {
      if (nextQuality === qualityRef.current) return streamRef.current;
      return start(facing, nextQuality);
    },
    [facing, start]
  );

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

  const toggleFocusLock = useCallback(async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || !focusSupported) return;
    const next = !focusLocked;
    try {
      const caps = track.getCapabilities() as ExtendedTrackCapabilities;
      const advancedConstraint: Record<string, unknown> = {};
      if (Array.isArray(caps?.focusMode)) {
        if (next) {
          advancedConstraint.focusMode = caps.focusMode.includes("manual")
            ? "manual"
            : "single-shot";
        } else if (caps.focusMode.includes("continuous")) {
          advancedConstraint.focusMode = "continuous";
        }
      }
      if (Array.isArray(caps?.exposureMode)) {
        if (next && caps.exposureMode.includes("manual")) {
          advancedConstraint.exposureMode = "manual";
        } else if (!next && caps.exposureMode.includes("continuous")) {
          advancedConstraint.exposureMode = "continuous";
        }
      }
      await track.applyConstraints({
        advanced: [advancedConstraint as MediaTrackConstraintSet],
      });
      setFocusLocked(next);
    } catch {
      // Some Android browsers advertise focusMode without permitting manual lock
      setFocusSupported(false);
    }
  }, [focusLocked, focusSupported]);

  const setCameraZoom = useCallback(
    async (value: number) => {
      const track = streamRef.current?.getVideoTracks()[0];
      if (!track || !zoomRange) return;
      const clamped = Math.max(zoomRange.min, Math.min(zoomRange.max, value));
      setCameraZoomState(clamped);
      try {
        await track.applyConstraints({
          advanced: [{ zoom: clamped } as MediaTrackConstraintSet],
        });
      } catch {
        // ignore transient camera constraint errors
      }
    },
    [zoomRange]
  );

  useEffect(() => {
    if (autoStart) {
      void start("environment", "sharp");
    }
    return () => {
      stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    stream,
    facing,
    quality,
    error,
    loading,
    resolution,
    torchSupported,
    torchOn,
    focusSupported,
    focusLocked,
    zoomRange,
    cameraZoom,
    start,
    stop,
    flipCamera,
    setQuality,
    toggleTorch,
    toggleFocusLock,
    setCameraZoom,
  };
}

