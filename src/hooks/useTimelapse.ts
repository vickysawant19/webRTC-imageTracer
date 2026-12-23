"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type TimelapseIntervalSec = 1 | 2 | 5;

function pickSupportedMimeType(): { mimeType: string; ext: string } | null {
  if (typeof MediaRecorder === "undefined") return null;
  const candidates = [
    { mimeType: "video/webm;codecs=vp9", ext: "webm" },
    { mimeType: "video/webm;codecs=vp8", ext: "webm" },
    { mimeType: "video/webm", ext: "webm" },
    { mimeType: "video/mp4", ext: "mp4" },
  ];
  for (const c of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(c.mimeType)) return c;
    } catch {
      // ignore
    }
  }
  return { mimeType: "", ext: "webm" };
}

export function useTimelapse(stream: MediaStream | null, mirrored = false) {
  const [supported, setSupported] = useState(false);
  const [recording, setRecording] = useState(false);
  const [frameCount, setFrameCount] = useState(0);
  const [intervalSec, setIntervalSec] = useState<TimelapseIntervalSec>(2);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [downloadExt, setDownloadExt] = useState("webm");
  const [error, setError] = useState<string | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const pauseTimeoutRef = useRef<number | null>(null);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const captureStreamRef = useRef<MediaStream | null>(null);
  const downloadUrlRef = useRef<string | null>(null);

  useEffect(() => {
    setSupported(
      typeof window !== "undefined" &&
        typeof MediaRecorder !== "undefined" &&
        typeof HTMLCanvasElement !== "undefined" &&
        "captureStream" in HTMLCanvasElement.prototype
    );
  }, []);

  const cleanupCaptureResources = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (pauseTimeoutRef.current !== null) {
      window.clearTimeout(pauseTimeoutRef.current);
      pauseTimeoutRef.current = null;
    }
    if (captureStreamRef.current) {
      for (const track of captureStreamRef.current.getTracks()) {
        track.stop();
      }
      captureStreamRef.current = null;
    }
    if (videoElRef.current) {
      videoElRef.current.srcObject = null;
      videoElRef.current = null;
    }
    canvasRef.current = null;
  }, []);

  const stop = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (pauseTimeoutRef.current !== null) {
      window.clearTimeout(pauseTimeoutRef.current);
      pauseTimeoutRef.current = null;
    }
    const rec = recorderRef.current;
    if (rec && rec.state !== "inactive") {
      try {
        if (rec.state === "paused") {
          rec.resume();
        }
        rec.stop();
      } catch {
        cleanupCaptureResources();
        setRecording(false);
      }
    } else {
      cleanupCaptureResources();
      setRecording(false);
    }
  }, [cleanupCaptureResources]);

  const start = useCallback(
    async (stepSec: TimelapseIntervalSec = intervalSec) => {
      setError(null);
      if (!stream || !supported) {
        setError("Time-lapse recording requires an active camera stream.");
        return;
      }

      const format = pickSupportedMimeType();
      if (!format) {
        setError("MediaRecorder is not supported in this browser.");
        return;
      }

      // Revoke previous download blob URL
      if (downloadUrlRef.current) {
        URL.revokeObjectURL(downloadUrlRef.current);
        downloadUrlRef.current = null;
        setDownloadUrl(null);
      }

      const hiddenVideo = document.createElement("video");
      hiddenVideo.muted = true;
      hiddenVideo.playsInline = true;
      hiddenVideo.srcObject = stream;
      videoElRef.current = hiddenVideo;

      try {
        await hiddenVideo.play();
      } catch {
        cleanupCaptureResources();
        setError("Could not start clean camera feed for time-lapse.");
        return;
      }

      const vw = hiddenVideo.videoWidth || 1280;
      const vh = hiddenVideo.videoHeight || 720;
      const scale = Math.min(1, 1280 / Math.max(vw, vh));
      const cw = Math.max(2, Math.round((vw * scale) / 2) * 2);
      const ch = Math.max(2, Math.round((vh * scale) / 2) * 2);

      const canvas = document.createElement("canvas");
      canvas.width = cw;
      canvas.height = ch;
      canvasRef.current = canvas;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        cleanupCaptureResources();
        setError("Canvas 2D context unavailable.");
        return;
      }

      const canvasStream = canvas.captureStream(15);
      captureStreamRef.current = canvasStream;
      chunksRef.current = [];

      const recorder = format.mimeType
        ? new MediaRecorder(canvasStream, {
            mimeType: format.mimeType,
            videoBitsPerSecond: 2_500_000,
          })
        : new MediaRecorder(canvasStream);

      recorderRef.current = recorder;
      setDownloadExt(format.ext);
      setIntervalSec(stepSec);
      setFrameCount(0);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, {
          type: format.mimeType || "video/webm",
        });
        chunksRef.current = [];
        cleanupCaptureResources();
        setRecording(false);
        if (blob.size > 0) {
          const url = URL.createObjectURL(blob);
          downloadUrlRef.current = url;
          setDownloadUrl(url);
        }
      };

      const drawFrame = () => {
        if (!videoElRef.current || !canvasRef.current) return;
        ctx.save();
        if (mirrored) {
          ctx.translate(cw, 0);
          ctx.scale(-1, 1);
        }
        ctx.drawImage(videoElRef.current, 0, 0, cw, ch);
        ctx.restore();
      };

      const snapSingleFrame = () => {
        if (!recorderRef.current || recorderRef.current.state === "inactive") return;
        drawFrame();
        try {
          if (recorderRef.current.state === "paused") {
            recorderRef.current.resume();
          }
          setFrameCount((c) => c + 1);
          pauseTimeoutRef.current = window.setTimeout(() => {
            if (recorderRef.current && recorderRef.current.state === "recording") {
              try {
                recorderRef.current.pause();
              } catch {
                // ignore browsers that disallow rapid pause
              }
            }
          }, 70);
        } catch {
          // ignore
        }
      };

      drawFrame();
      recorder.start();
      setRecording(true);
      setFrameCount(1);
      pauseTimeoutRef.current = window.setTimeout(() => {
        if (recorder.state === "recording") {
          try {
            recorder.pause();
          } catch {
            // ignore
          }
        }
      }, 75);

      timerRef.current = window.setInterval(snapSingleFrame, stepSec * 1000);
    },
    [cleanupCaptureResources, intervalSec, mirrored, stream, supported]
  );

  const triggerDownload = useCallback(() => {
    if (!downloadUrlRef.current) return;
    const a = document.createElement("a");
    a.href = downloadUrlRef.current;
    a.download = `tracelink-timelapse-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.${downloadExt}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }, [downloadExt]);

  const dismissDownload = useCallback(() => {
    if (downloadUrlRef.current) {
      URL.revokeObjectURL(downloadUrlRef.current);
      downloadUrlRef.current = null;
    }
    setDownloadUrl(null);
  }, []);

  useEffect(() => {
    return () => {
      cleanupCaptureResources();
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        try {
          recorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      if (downloadUrlRef.current) {
        URL.revokeObjectURL(downloadUrlRef.current);
      }
    };
  }, [cleanupCaptureResources]);

  return {
    supported,
    recording,
    frameCount,
    intervalSec,
    setIntervalSec,
    downloadUrl,
    error,
    start,
    stop,
    triggerDownload,
    dismissDownload,
  };
}
