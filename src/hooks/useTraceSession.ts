"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ConnectionStats,
  ConnectionStatus,
  DEFAULT_OVERLAY_TRANSFORM,
  DataMessage,
  HostCapabilitiesState,
  ImageChunkAssembler,
  OverlayTransform,
  RemoteCommandAction,
  ResolvedTransport,
  Role,
  SignalingMode,
  splitDataUrlIntoChunks,
} from "@/lib/protocol";
import { CloudPeerTransport } from "@/lib/rtcCloud";
import { LocalWsTransport, type TraceTransport } from "@/lib/rtcLocal";

export interface SyncedImage {
  dataUrl: string;
  name: string;
  width: number;
  height: number;
}

export interface LanInfo {
  localWsEnabled: boolean;
  lanIps: string[];
  protocol: string;
  port: number | null;
  originHint: string;
}

interface UseTraceSessionOptions {
  role: Role;
  roomCode: string;
  preferredMode?: SignalingMode;
  localStream?: MediaStream | null;
  onRemoteCommand?: (cmd: { action: RemoteCommandAction; dx?: number; dy?: number }) => void;
}

export function useTraceSession({
  role,
  roomCode,
  preferredMode = "auto",
  localStream = null,
  onRemoteCommand,
}: UseTraceSessionOptions) {
  const [status, setStatus] = useState<ConnectionStatus>("idle");
  const [statusDetail, setStatusDetail] = useState<string>("");
  const [activeTransport, setActiveTransport] = useState<ResolvedTransport | null>(null);
  const [lanInfo, setLanInfo] = useState<LanInfo | null>(null);
  const [peerCount, setPeerCount] = useState(0);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [connectionStats, setConnectionStats] = useState<ConnectionStats | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [cameraAspect, setCameraAspect] = useState<number | null>(null);

  const [remoteTransform, setRemoteTransform] = useState<OverlayTransform>(
    DEFAULT_OVERLAY_TRANSFORM
  );
  const [remoteImage, setRemoteImage] = useState<SyncedImage | null>(null);
  const [hostStatus, setHostStatus] = useState<HostCapabilitiesState | null>(null);
  const [transferProgress, setTransferProgress] = useState<number | null>(null);

  const transportRef = useRef<TraceTransport | null>(null);
  const assemblerRef = useRef(new ImageChunkAssembler());
  const localStreamRef = useRef<MediaStream | null>(localStream);
  const hostTransformRef = useRef<OverlayTransform>(DEFAULT_OVERLAY_TRANSFORM);
  const hostImageRef = useRef<SyncedImage | null>(null);
  const hostStatusRef = useRef<HostCapabilitiesState | null>(null);
  const hostCameraMetaRef = useRef<{
    width: number;
    height: number;
    facing: "environment" | "user";
  } | null>(null);
  const onRemoteCommandRef = useRef(onRemoteCommand);
  const lastTransformSendRef = useRef(0);
  const trailingTransformTimerRef = useRef<number | null>(null);

  useEffect(() => {
    onRemoteCommandRef.current = onRemoteCommand;
  }, [onRemoteCommand]);

  useEffect(() => {
    localStreamRef.current = localStream;
    if (transportRef.current && role === "host") {
      void transportRef.current.updateStream(localStream);
    }
  }, [localStream, role]);

  // Helper to push full Host state to a specific peer (or broadcast)
  const sendFullHostSync = useCallback(async (peerId?: string) => {
    const t = transportRef.current;
    if (!t || role !== "host") return;

    if (hostCameraMetaRef.current) {
      t.send(
        { type: "camera-meta", ...hostCameraMetaRef.current },
        peerId
      );
    }
    if (hostStatusRef.current) {
      t.send(
        { type: "host-status", state: hostStatusRef.current },
        peerId
      );
    }
    t.send(
      { type: "transform", state: hostTransformRef.current, ts: Date.now() },
      peerId
    );
    const currentImage = hostImageRef.current;
    if (currentImage) {
      const { meta, chunks } = splitDataUrlIntoChunks(
        currentImage.dataUrl,
        currentImage.name,
        currentImage.width,
        currentImage.height
      );
      const msgs: DataMessage[] = [
        { type: "image-start", meta },
        ...chunks.map(
          (data, index): DataMessage => ({
            type: "image-chunk",
            id: meta.id,
            index,
            data,
          })
        ),
        { type: "image-complete", id: meta.id },
      ];
      setTransferProgress(0.02);
      await t.sendChunked(msgs, (p) => setTransferProgress(p));
      window.setTimeout(() => setTransferProgress(null), 400);
    } else {
      t.send({ type: "image-clear" }, peerId);
    }
  }, [role]);

  // Initialize transport based on /api/lan-info probe
  useEffect(() => {
    if (!roomCode || roomCode.length < 4) return;
    let cancelled = false;

    const boot = async () => {
      let info: LanInfo | null = null;
      try {
        const res = await fetch("/api/lan-info", { cache: "no-store" });
        if (res.ok) {
          info = (await res.json()) as LanInfo;
          if (!cancelled) setLanInfo(info);
        }
      } catch {
        // Offline or static edge host
      }

      if (cancelled) return;

      const resolved: ResolvedTransport =
        preferredMode === "local"
          ? "local"
          : preferredMode === "cloud"
          ? "cloud"
          : info?.localWsEnabled
          ? "local"
          : "cloud";

      setActiveTransport(resolved);

      const callbacks = {
        onStatus: (nextStatus: ConnectionStatus, detail?: string) => {
          if (cancelled) return;
          setStatus(nextStatus);
          if (detail !== undefined) setStatusDetail(detail);
        },
        onPeerCountChange: (count: number) => {
          if (!cancelled) setPeerCount(count);
        },
        onRemoteStream: (stream: MediaStream) => {
          if (!cancelled) setRemoteStream(stream);
        },
        onPeerReady: (peerId: string) => {
          if (!cancelled && role === "host") {
            void sendFullHostSync(peerId);
          }
        },
        onMessage: (msg: DataMessage, peerId: string) => {
          if (cancelled) return;
          if (msg.type === "request-sync" && role === "host") {
            void sendFullHostSync(peerId);
            return;
          }
          if (msg.type === "remote-cmd" && role === "host") {
            onRemoteCommandRef.current?.({
              action: msg.action,
              dx: msg.dx,
              dy: msg.dy,
            });
            return;
          }
          if (role === "client") {
            switch (msg.type) {
              case "transform":
                setRemoteTransform(msg.state);
                break;
              case "host-status":
                setHostStatus(msg.state);
                break;
              case "camera-meta":
                if (msg.width > 0 && msg.height > 0) {
                  setCameraAspect(msg.width / msg.height);
                }
                break;
              case "image-start":
                assemblerRef.current.start(msg.meta);
                setTransferProgress(0.01);
                break;
              case "image-chunk": {
                const res = assemblerRef.current.addChunk(
                  msg.id,
                  msg.index,
                  msg.data
                );
                setTransferProgress(res.progress);
                if (res.done && res.dataUrl && res.meta) {
                  setRemoteImage({
                    dataUrl: res.dataUrl,
                    name: res.meta.name,
                    width: res.meta.width,
                    height: res.meta.height,
                  });
                  window.setTimeout(() => setTransferProgress(null), 350);
                }
                break;
              }
              case "image-complete":
                setTransferProgress(null);
                break;
              case "image-clear":
                assemblerRef.current.reset();
                setRemoteImage(null);
                setTransferProgress(null);
                break;
              default:
                break;
            }
          }
        },
      };

      const transport: TraceTransport =
        resolved === "local"
          ? new LocalWsTransport(roomCode, role, localStreamRef.current, callbacks)
          : new CloudPeerTransport(roomCode, role, localStreamRef.current, callbacks);

      transportRef.current = transport;
      await transport.start();
    };

    void boot();

    const statsTimer = window.setInterval(() => {
      const t = transportRef.current;
      if (!t) return;
      setLatencyMs(t.getLatencyMs());
      void t.getStats().then((s) => {
        if (!cancelled) setConnectionStats(s);
      });
    }, 2500);

    return () => {
      cancelled = true;
      window.clearInterval(statsTimer);
      if (trailingTransformTimerRef.current !== null) {
        window.clearTimeout(trailingTransformTimerRef.current);
        trailingTransformTimerRef.current = null;
      }
      transportRef.current?.destroy();
      transportRef.current = null;
      setRemoteStream(null);
      setPeerCount(0);
      setConnectionStats(null);
    };
  }, [preferredMode, role, roomCode, sendFullHostSync]);

  const broadcastTransform = useCallback((state: OverlayTransform) => {
    hostTransformRef.current = state;
    const t = transportRef.current;
    if (!t) return;

    const now = performance.now();
    const minInterval = 16; // ~60 Hz cap
    if (now - lastTransformSendRef.current >= minInterval) {
      lastTransformSendRef.current = now;
      t.send({ type: "transform", state, ts: Date.now() });
    } else if (trailingTransformTimerRef.current === null) {
      trailingTransformTimerRef.current = window.setTimeout(() => {
        trailingTransformTimerRef.current = null;
        lastTransformSendRef.current = performance.now();
        transportRef.current?.send({
          type: "transform",
          state: hostTransformRef.current,
          ts: Date.now(),
        });
      }, minInterval);
    }
  }, []);

  const broadcastImage = useCallback(async (img: SyncedImage | null) => {
    hostImageRef.current = img;
    const t = transportRef.current;
    if (!t) return;

    if (!img) {
      t.send({ type: "image-clear" });
      setTransferProgress(null);
      return;
    }

    const { meta, chunks } = splitDataUrlIntoChunks(
      img.dataUrl,
      img.name,
      img.width,
      img.height
    );
    const msgs: DataMessage[] = [
      { type: "image-start", meta },
      ...chunks.map(
        (data, index): DataMessage => ({
          type: "image-chunk",
          id: meta.id,
          index,
          data,
        })
      ),
      { type: "image-complete", id: meta.id },
    ];
    setTransferProgress(0.02);
    await t.sendChunked(msgs, (p) => setTransferProgress(p));
    window.setTimeout(() => setTransferProgress(null), 400);
  }, []);

  const broadcastCameraMeta = useCallback(
    (width: number, height: number, facing: "environment" | "user") => {
      hostCameraMetaRef.current = { width, height, facing };
      transportRef.current?.send({
        type: "camera-meta",
        width,
        height,
        facing,
      });
    },
    []
  );

  const broadcastHostStatus = useCallback((state: HostCapabilitiesState) => {
    hostStatusRef.current = state;
    transportRef.current?.send({ type: "host-status", state });
  }, []);

  const sendRemoteCommand = useCallback(
    (action: RemoteCommandAction, dx?: number, dy?: number) => {
      return transportRef.current?.send({ type: "remote-cmd", action, dx, dy }) ?? false;
    },
    []
  );

  const requestSync = useCallback(() => {
    transportRef.current?.send({ type: "request-sync" });
  }, []);

  return {
    status,
    statusDetail,
    activeTransport,
    lanInfo,
    peerCount,
    latencyMs,
    connectionStats,
    remoteStream,
    cameraAspect,
    remoteTransform,
    remoteImage,
    hostStatus,
    transferProgress,
    broadcastTransform,
    broadcastImage,
    broadcastCameraMeta,
    broadcastHostStatus,
    sendRemoteCommand,
    requestSync,
  };
}

