import type { DataConnection, MediaConnection, Peer as PeerType } from "peerjs";
import {
  ConnectionStats,
  DataMessage,
  Role,
  extractWebRtcStats,
  getRtcConfiguration,
  peerIdForRoom,
  preferHighResolutionSender,
} from "./protocol";
import type { TraceTransport, TransportCallbacks } from "./rtcLocal";

interface CloudPeerEntry {
  peerId: string;
  dataConn: DataConnection | null;
  mediaConn: MediaConnection | null;
}

export class CloudPeerTransport implements TraceTransport {
  readonly mode = "cloud" as const;

  private peer: PeerType | null = null;
  private peers = new Map<string, CloudPeerEntry>();
  private stream: MediaStream | null;
  private destroyed = false;
  private pingTimer: number | null = null;
  private retryTimer: number | null = null;
  private unavailableRetries = 0;
  private latencyMs: number | null = null;
  private prevStatsSample: { bytes: number; ts: number } | undefined;

  constructor(
    private readonly roomCode: string,
    private readonly role: Role,
    initialStream: MediaStream | null,
    private readonly callbacks: TransportCallbacks
  ) {
    this.stream = initialStream;
  }

  getLatencyMs(): number | null {
    return this.latencyMs;
  }

  async getStats(): Promise<ConnectionStats | null> {
    const first = this.peers.values().next().value;
    const pc = first?.mediaConn?.peerConnection;
    if (!pc) return null;
    const res = await extractWebRtcStats(pc, this.role, this.prevStatsSample);
    if (!res) return null;
    if (res.nextSample) this.prevStatsSample = res.nextSample;
    return res.stats;
  }

  private applyHighResWhenReady(mediaConn: MediaConnection): void {
    const pc = mediaConn.peerConnection;
    if (!pc) {
      window.setTimeout(() => {
        if (!this.destroyed && mediaConn.peerConnection) {
          void preferHighResolutionSender(mediaConn.peerConnection);
        }
      }, 450);
      return;
    }

    const apply = () => {
      if (!this.destroyed) {
        void preferHighResolutionSender(pc);
      }
    };

    if (pc.connectionState === "connected") {
      apply();
    } else {
      const onChange = () => {
        if (pc.connectionState === "connected") {
          pc.removeEventListener("connectionstatechange", onChange);
          apply();
        }
      };
      pc.addEventListener("connectionstatechange", onChange);
      // Fallback in case browser skips straight to live media without state event
      window.setTimeout(apply, 600);
    }
  }

  async start(): Promise<void> {
    if (this.destroyed) return;
    this.callbacks.onStatus("signaling", "Connecting to cloud signaling…");

    const { default: Peer } = await import("peerjs");
    if (this.destroyed) return;

    const myId =
      this.role === "host"
        ? peerIdForRoom(this.roomCode)
        : `tracelink-cli-${Math.random().toString(36).slice(2, 10)}`;

    const peer = new Peer(myId, {
      config: getRtcConfiguration(),
      debug: 0,
    });
    this.peer = peer;

    peer.on("open", () => {
      if (this.destroyed) return;
      this.unavailableRetries = 0;
      this.startKeepAlive();
      if (this.role === "host") {
        this.callbacks.onStatus("waiting", "Ready — waiting for Trace Client…");
      } else {
        this.connectClientToHost();
      }
    });

    peer.on("connection", (conn) => {
      if (this.role !== "host") return;
      this.registerDataConn(conn);
      if (this.stream && peer) {
        const mediaConn = peer.call(conn.peer, this.stream);
        const entry = this.getOrCreateEntry(conn.peer);
        entry.mediaConn = mediaConn;
        mediaConn.on("stream", () => {
          // Host doesn't render client stream
        });
        this.applyHighResWhenReady(mediaConn);
      }
    });

    peer.on("call", (mediaConn) => {
      if (this.role !== "client") return;
      const entry = this.getOrCreateEntry(mediaConn.peer);
      entry.mediaConn = mediaConn;
      mediaConn.answer();
      mediaConn.on("stream", (remoteStream) => {
        if (!this.destroyed) {
          this.callbacks.onRemoteStream?.(remoteStream);
          this.callbacks.onStatus("connected", "Live via Cloud WebRTC");
        }
      });
      mediaConn.on("close", () => {
        if (!this.destroyed) {
          this.callbacks.onStatus("waiting", "Host video ended — waiting…");
        }
      });
    });

    peer.on("error", (err: { type?: string; message?: string }) => {
      if (this.destroyed) return;
      if (err.type === "unavailable-id") {
        // After a fast page reload, PeerServer Cloud can briefly hold the old Host ID
        if (this.role === "host" && this.unavailableRetries < 3) {
          this.unavailableRetries += 1;
          this.callbacks.onStatus("reconnecting", "Reclaiming room code…");
          try {
            peer.destroy();
          } catch {
            // ignore
          }
          this.peer = null;
          this.retryTimer = window.setTimeout(() => {
            this.retryTimer = null;
            void this.start();
          }, 1600 * this.unavailableRetries);
          return;
        }
        this.callbacks.onStatus(
          "error",
          "Room code already in use. Regenerate a new room code."
        );
        return;
      }
      if (err.type === "peer-unavailable" && this.role === "client") {
        this.callbacks.onStatus("waiting", "Host not found yet — retrying…");
        this.retryTimer = window.setTimeout(() => {
          this.retryTimer = null;
          if (!this.destroyed) this.connectClientToHost();
        }, 2500);
        return;
      }
      this.callbacks.onStatus("error", err.message || "Cloud signaling error.");
    });

    peer.on("disconnected", () => {
      if (this.destroyed) return;
      this.callbacks.onStatus("reconnecting", "Reconnecting to cloud broker…");
      try {
        peer.reconnect();
      } catch {
        // ignore
      }
    });
  }

  private connectClientToHost(): void {
    if (!this.peer || this.destroyed || this.role !== "client") return;
    const hostId = peerIdForRoom(this.roomCode);
    this.callbacks.onStatus("connecting", "Connecting to Still Host…");
    const conn = this.peer.connect(hostId, { reliable: true });
    this.registerDataConn(conn);
  }

  private getOrCreateEntry(peerId: string): CloudPeerEntry {
    const existing = this.peers.get(peerId);
    if (existing) return existing;
    const created: CloudPeerEntry = {
      peerId,
      dataConn: null,
      mediaConn: null,
    };
    this.peers.set(peerId, created);
    return created;
  }

  private registerDataConn(conn: DataConnection): void {
    const entry = this.getOrCreateEntry(conn.peer);
    entry.dataConn = conn;

    conn.on("open", () => {
      if (this.destroyed) return;
      const rawDc = conn.dataChannel as RTCDataChannel | undefined;
      if (rawDc) {
        rawDc.bufferedAmountLowThreshold = 64 * 1024;
      }
      this.send({ type: "hello", role: this.role, app: "tracelink-v1" }, conn.peer);
      this.callbacks.onStatus("connected", "Live via Cloud WebRTC");
      this.updatePeerCount();
      // Host pushes full state once via onPeerReady (avoids duplicate sync transfer)
      this.callbacks.onPeerReady?.(conn.peer);
    });

    conn.on("data", (raw) => {
      try {
        const msg =
          typeof raw === "string"
            ? (JSON.parse(raw) as DataMessage)
            : (raw as DataMessage);
        if (!msg || typeof msg !== "object" || !("type" in msg)) return;
        if (msg.type === "ping") {
          this.send({ type: "pong", ts: msg.ts }, conn.peer);
          return;
        }
        if (msg.type === "pong") {
          this.latencyMs = Math.max(1, Math.round(Date.now() - msg.ts));
          return;
        }
        this.callbacks.onMessage(msg, conn.peer);
      } catch {
        // ignore
      }
    });

    conn.on("close", () => {
      this.peers.delete(conn.peer);
      this.updatePeerCount();
      if (!this.destroyed && this.peers.size === 0) {
        this.callbacks.onStatus("waiting", "Peer disconnected — waiting…");
      }
    });
  }

  private startKeepAlive(): void {
    this.stopKeepAlive();
    this.pingTimer = window.setInterval(() => {
      if (this.peers.size > 0) {
        this.send({ type: "ping", ts: Date.now() });
      }
    }, 5000);
  }

  private stopKeepAlive(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  async updateStream(stream: MediaStream | null): Promise<void> {
    this.stream = stream;
    if (this.role !== "host") return;
    const newTrack = stream?.getVideoTracks()[0] ?? null;

    for (const entry of this.peers.values()) {
      const pc = entry.mediaConn?.peerConnection;
      if (pc) {
        const sender = pc
          .getSenders()
          .find((s) => s.track?.kind === "video" || s.track === null);
        if (sender && newTrack) {
          try {
            await sender.replaceTrack(newTrack);
            await preferHighResolutionSender(pc);
          } catch {
            // ignore
          }
          continue;
        }
      }
      if (stream && this.peer) {
        const mediaConn = this.peer.call(entry.peerId, stream);
        entry.mediaConn = mediaConn;
        this.applyHighResWhenReady(mediaConn);
      }
    }
  }

  send(msg: DataMessage, peerId?: string): boolean {
    const serialized = JSON.stringify(msg);
    if (peerId) {
      const entry = this.peers.get(peerId);
      if (entry?.dataConn?.open) {
        entry.dataConn.send(serialized);
        return true;
      }
      return false;
    }

    let sent = false;
    for (const entry of this.peers.values()) {
      if (entry.dataConn?.open) {
        entry.dataConn.send(serialized);
        sent = true;
      }
    }
    return sent;
  }

  async sendChunked(
    messages: DataMessage[],
    onProgress?: (fraction: number) => void
  ): Promise<void> {
    const openConns = [...this.peers.values()]
      .map((p) => p.dataConn)
      .filter((dc): dc is DataConnection => Boolean(dc && dc.open));

    if (openConns.length === 0) return;

    const total = messages.length;
    for (let i = 0; i < total; i++) {
      const serialized = JSON.stringify(messages[i]);
      for (const conn of openConns) {
        if (!conn.open) continue;
        const rawDc = conn.dataChannel as RTCDataChannel | undefined;
        if (rawDc && rawDc.bufferedAmount > 512 * 1024) {
          await new Promise<void>((resolve) => {
            const onLow = () => {
              rawDc.removeEventListener("bufferedamountlow", onLow);
              resolve();
            };
            rawDc.addEventListener("bufferedamountlow", onLow);
            window.setTimeout(() => {
              rawDc.removeEventListener("bufferedamountlow", onLow);
              resolve();
            }, 100);
          });
        }
        conn.send(serialized);
      }
      if (onProgress && (i % 4 === 0 || i === total - 1)) {
        onProgress((i + 1) / total);
      }
      if (i % 16 === 0) {
        await new Promise<void>((r) => window.setTimeout(r, 0));
      }
    }
  }

  private updatePeerCount(): void {
    let connected = 0;
    for (const entry of this.peers.values()) {
      if (entry.dataConn?.open) connected += 1;
    }
    this.callbacks.onPeerCountChange?.(connected);
  }

  destroy(): void {
    this.destroyed = true;
    this.stopKeepAlive();
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    for (const entry of this.peers.values()) {
      try {
        entry.dataConn?.close();
      } catch {
        // ignore
      }
      try {
        entry.mediaConn?.close();
      } catch {
        // ignore
      }
    }
    this.peers.clear();
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // ignore
      }
      this.peer = null;
    }
  }
}

