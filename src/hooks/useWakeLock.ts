"use client";

import { useCallback, useEffect, useRef, useState } from "react";

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
  addEventListener: (event: string, handler: () => void) => void;
}

export function useWakeLock(autoEnable = true) {
  const [wakeActive, setWakeActive] = useState(false);
  const [wakeSupported, setWakeSupported] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const sentinelRef = useRef<WakeLockSentinelLike | null>(null);
  const wantedRef = useRef(autoEnable);

  const requestWake = useCallback(async () => {
    if (typeof navigator === "undefined" || !("wakeLock" in navigator)) {
      setWakeSupported(false);
      return false;
    }
    setWakeSupported(true);
    wantedRef.current = true;
    try {
      const nav = navigator as Navigator & {
        wakeLock: { request: (type: "screen") => Promise<WakeLockSentinelLike> };
      };
      const sentinel = await nav.wakeLock.request("screen");
      sentinelRef.current = sentinel;
      setWakeActive(true);
      sentinel.addEventListener("release", () => {
        setWakeActive(false);
      });
      return true;
    } catch {
      setWakeActive(false);
      return false;
    }
  }, []);

  const releaseWake = useCallback(async () => {
    wantedRef.current = false;
    if (sentinelRef.current && !sentinelRef.current.released) {
      try {
        await sentinelRef.current.release();
      } catch {
        // ignore
      }
    }
    sentinelRef.current = null;
    setWakeActive(false);
  }, []);

  const toggleWake = useCallback(async () => {
    if (wakeActive) {
      await releaseWake();
    } else {
      await requestWake();
    }
  }, [wakeActive, releaseWake, requestWake]);

  const toggleFullscreen = useCallback(async () => {
    if (typeof document === "undefined") return;
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // iOS Safari may restrict fullscreen on non-video elements
    }
  }, []);

  useEffect(() => {
    setWakeSupported(typeof navigator !== "undefined" && "wakeLock" in navigator);
    if (autoEnable) {
      void requestWake();
    }

    const handleVisibility = () => {
      if (document.visibilityState === "visible" && wantedRef.current) {
        void requestWake();
      }
    };

    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };

    document.addEventListener("visibilitychange", handleVisibility);
    document.addEventListener("fullscreenchange", handleFsChange);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      document.removeEventListener("fullscreenchange", handleFsChange);
      if (sentinelRef.current && !sentinelRef.current.released) {
        void sentinelRef.current.release().catch(() => {});
      }
    };
  }, [autoEnable, requestWake]);

  return {
    wakeActive,
    wakeSupported,
    toggleWake,
    isFullscreen,
    toggleFullscreen,
  };
}
