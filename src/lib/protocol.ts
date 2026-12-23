export type SignalingMode = "auto" | "local" | "cloud";
export type ResolvedTransport = "local" | "cloud";
export type Role = "host" | "client";

export type GridMode = "off" | "3x3" | "8x8" | "cross";
export type FilterMode = "original" | "sketch-dark" | "edge-cyan" | "edge-white";
export type BlendMode = "normal" | "multiply" | "screen";

export interface Point2D {
  x: number;
  y: number;
}

/** Four normalized corner positions [TL, TR, BR, BL] relative to overlay box (default 0..1) */
export type PerspectiveCorners = [Point2D, Point2D, Point2D, Point2D];

/** Physical wall/paper tape calibration pin normalized (0..1) relative to aspect-locked stage */
export interface AnchorPin {
  id: string;
  x: number;
  y: number;
}

export interface OverlayTransform {
  /** Normalized horizontal offset relative to Camera Frame Stage width (-1..1) */
  x: number;
  /** Normalized vertical offset relative to Camera Frame Stage height (-1..1) */
  y: number;
  /** Relative scale factor (1 = fits stage neatly) */
  scale: number;
  /** Rotation in degrees (-180..180 or free) */
  rotation: number;
  flipX: boolean;
  flipY: boolean;
  /** Base opacity configured on host (0..1) */
  opacity: number;
  /** Whether the host has locked the overlay against accidental moves */
  locked: boolean;
  /** Guide grid overlay */
  grid: GridMode;
  /** Filter currently applied to the transmitted image */
  filterMode: FilterMode;
  /** CSS blend mode for compositing overlay over live camera */
  blendMode?: BlendMode;
  /** Optional 4-corner perspective keystone warp [TL, TR, BR, BL] */
  perspective?: PerspectiveCorners;
  /** Optional physical wall/paper anchor crosshairs for tripod bump recovery */
  anchors?: AnchorPin[];
}

export const DEFAULT_OVERLAY_TRANSFORM: OverlayTransform = {
  x: 0,
  y: 0,
  scale: 0.72,
  rotation: 0,
  flipX: false,
  flipY: false,
  opacity: 0.6,
  locked: false,
  grid: "3x3",
  filterMode: "original",
  blendMode: "normal",
};

export interface ImageMeta {
  id: string;
  name: string;
  mimeType: string;
  width: number;
  height: number;
  totalChunks: number;
  byteLength: number;
}

export interface HostCapabilitiesState {
  torchSupported: boolean;
  torchOn: boolean;
  focusSupported: boolean;
  focusLocked: boolean;
}

export type RemoteCommandAction =
  | "toggle-torch"
  | "toggle-focus"
  | "cycle-grid"
  | "cycle-filter"
  | "nudge";

export interface ConnectionStats {
  width: number | null;
  height: number | null;
  fps: number | null;
  bitrateKbps: number | null;
  candidateType: string | null;
}

export type DataMessage =
  | { type: "hello"; role: Role; app: "tracelink-v1" }
  | { type: "transform"; state: OverlayTransform; ts: number }
  | { type: "camera-meta"; width: number; height: number; facing: "environment" | "user" }
  | { type: "host-status"; state: HostCapabilitiesState }
  | { type: "remote-cmd"; action: RemoteCommandAction; dx?: number; dy?: number }
  | { type: "image-start"; meta: ImageMeta }
  | { type: "image-chunk"; id: string; index: number; data: string }
  | { type: "image-complete"; id: string }
  | { type: "image-clear" }
  | { type: "request-sync" }
  | { type: "ping"; ts: number }
  | { type: "pong"; ts: number };

export type ConnectionStatus =
  | "idle"
  | "signaling"
  | "waiting"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "error";

export const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function generateRoomCode(length = 6): string {
  const bytes = new Uint8Array(length);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let code = "";
  for (let i = 0; i < length; i++) {
    code += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
  }
  return code;
}

export function normalizeRoomCode(input: string): string {
  return input
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 8);
}

export const CHUNK_SIZE = 16 * 1024; // 16 KB safe across all SCTP/WebRTC implementations

export function splitDataUrlIntoChunks(
  dataUrl: string,
  name: string,
  width: number,
  height: number
): { meta: ImageMeta; chunks: string[] } {
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const mimeMatch = dataUrl.match(/^data:([^;,]+)/);
  const mimeType = mimeMatch ? mimeMatch[1] : "image/webp";
  const chunks: string[] = [];
  for (let i = 0; i < dataUrl.length; i += CHUNK_SIZE) {
    chunks.push(dataUrl.slice(i, i + CHUNK_SIZE));
  }
  return {
    meta: {
      id,
      name,
      mimeType,
      width,
      height,
      totalChunks: chunks.length,
      byteLength: dataUrl.length,
    },
    chunks,
  };
}

export class ImageChunkAssembler {
  private activeId: string | null = null;
  private meta: ImageMeta | null = null;
  private parts: string[] = [];
  private received = 0;

  start(meta: ImageMeta): void {
    this.activeId = meta.id;
    this.meta = meta;
    this.parts = new Array(meta.totalChunks);
    this.received = 0;
  }

  addChunk(
    id: string,
    index: number,
    data: string
  ): { progress: number; done: boolean; dataUrl?: string; meta?: ImageMeta } {
    if (!this.meta || this.activeId !== id) {
      return { progress: 0, done: false };
    }
    if (index < 0 || index >= this.meta.totalChunks) {
      return { progress: this.received / this.meta.totalChunks, done: false };
    }
    if (this.parts[index] === undefined) {
      this.received += 1;
    }
    this.parts[index] = data;
    const progress = this.received / this.meta.totalChunks;
    if (this.received === this.meta.totalChunks) {
      const dataUrl = this.parts.join("");
      const completedMeta = this.meta;
      this.reset();
      return { progress: 1, done: true, dataUrl, meta: completedMeta };
    }
    return { progress, done: false };
  }

  reset(): void {
    this.activeId = null;
    this.meta = null;
    this.parts = [];
    this.received = 0;
  }
}

export function getRtcConfiguration(): RTCConfiguration {
  const iceServers: RTCIceServer[] = [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    { urls: "stun:stun.cloudflare.com:3478" },
  ];

  const turnUrl = process.env.NEXT_PUBLIC_TURN_URL;
  const turnUsername = process.env.NEXT_PUBLIC_TURN_USERNAME;
  const turnCredential = process.env.NEXT_PUBLIC_TURN_CREDENTIAL;

  if (turnUrl) {
    iceServers.push({
      urls: turnUrl,
      ...(turnUsername ? { username: turnUsername } : {}),
      ...(turnCredential ? { credential: turnCredential } : {}),
    });
  }

  return {
    iceServers,
    iceCandidatePoolSize: 4,
  };
}

export async function preferHighResolutionSender(pc: RTCPeerConnection): Promise<void> {
  const senders = pc.getSenders();
  for (const sender of senders) {
    if (sender.track && sender.track.kind === "video") {
      try {
        const params = sender.getParameters();
        if (!params.encodings || params.encodings.length === 0) {
          params.encodings = [{}];
        }
        // Keep line/paper details sharp rather than dropping resolution aggressively
        (params as RTCRtpSendParameters & { degradationPreference?: string }).degradationPreference =
          "maintain-resolution";
        params.encodings[0].maxBitrate = 2_500_000;
        await sender.setParameters(params);
      } catch {
        // Not all mobile browsers allow setting every parameter
      }
    }
  }
}

export async function extractWebRtcStats(
  pc: RTCPeerConnection,
  role: Role,
  prevSample?: { bytes: number; ts: number }
): Promise<{ stats: ConnectionStats; nextSample?: { bytes: number; ts: number } } | null> {
  try {
    const report = await pc.getStats();
    let width: number | null = null;
    let height: number | null = null;
    let fps: number | null = null;
    let bytes = 0;
    let ts = 0;
    let candidateType: string | null = null;

    const targetRtpType = role === "host" ? "outbound-rtp" : "inbound-rtp";
    const localCandidates = new Map<string, string>();
    let selectedLocalCandidateId: string | null = null;

    report.forEach((stat) => {
      const rec = stat as Record<string, unknown>;
      if (rec.type === targetRtpType && rec.kind === "video") {
        if (typeof rec.frameWidth === "number" && rec.frameWidth > 0) {
          width = rec.frameWidth;
        }
        if (typeof rec.frameHeight === "number" && rec.frameHeight > 0) {
          height = rec.frameHeight;
        }
        if (typeof rec.framesPerSecond === "number") {
          fps = Math.round(rec.framesPerSecond);
        }
        const byteVal = role === "host" ? rec.bytesSent : rec.bytesReceived;
        if (typeof byteVal === "number") {
          bytes = byteVal;
          ts = typeof rec.timestamp === "number" ? rec.timestamp : Date.now();
        }
      } else if (rec.type === "local-candidate" && typeof rec.id === "string") {
        if (typeof rec.candidateType === "string") {
          localCandidates.set(rec.id, rec.candidateType);
        }
      } else if (
        rec.type === "candidate-pair" &&
        (rec.selected === true || rec.state === "succeeded") &&
        typeof rec.localCandidateId === "string"
      ) {
        if (!selectedLocalCandidateId || rec.selected === true) {
          selectedLocalCandidateId = rec.localCandidateId;
        }
      }
    });

    if (selectedLocalCandidateId) {
      const rawType = localCandidates.get(selectedLocalCandidateId);
      if (rawType === "host") candidateType = "LAN Direct";
      else if (rawType === "srflx" || rawType === "prflx") candidateType = "P2P Direct";
      else if (rawType === "relay") candidateType = "TURN Relay";
    }

    let bitrateKbps: number | null = null;
    let nextSample: { bytes: number; ts: number } | undefined;
    if (bytes > 0 && ts > 0) {
      nextSample = { bytes, ts };
      if (prevSample && ts > prevSample.ts && bytes >= prevSample.bytes) {
        const dtSec = (ts - prevSample.ts) / 1000;
        if (dtSec > 0.2) {
          bitrateKbps = Math.round(((bytes - prevSample.bytes) * 8) / dtSec / 1000);
        }
      }
    }

    return {
      stats: { width, height, fps, bitrateKbps, candidateType },
      nextSample,
    };
  } catch {
    return null;
  }
}

export function peerIdForRoom(roomCode: string): string {
  return `tracelink-host-${normalizeRoomCode(roomCode)}`;
}

