export type SignalingMode = "auto" | "local" | "cloud";
export type ResolvedTransport = "local" | "cloud";
export type Role = "host" | "client";

export type GridMode = "off" | "3x3" | "8x8" | "cross";
export type FilterMode = "original" | "sketch-dark" | "edge-cyan" | "edge-white";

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

export type DataMessage =
  | { type: "hello"; role: Role; app: "tracelink-v1" }
  | { type: "transform"; state: OverlayTransform; ts: number }
  | { type: "camera-meta"; width: number; height: number; facing: "environment" | "user" }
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
  const mimeType = mimeMatch ? mimeMatch[1] : "image/png";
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

export function peerIdForRoom(roomCode: string): string {
  return `tracelink-host-${normalizeRoomCode(roomCode)}`;
}
