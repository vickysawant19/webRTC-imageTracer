import {
  ConnectionStats,
  ConnectionStatus,
  DataMessage,
  Role,
  extractWebRtcStats,
  getRtcConfiguration,
  preferHighResolutionSender,
} from "./protocol";

export interface TransportCallbacks {
  onStatus: (status: ConnectionStatus, detail?: string) => void;
  onMessage: (msg: DataMessage, peerId: string) => void;
  onRemoteStream?: (stream: MediaStream) => void;
  onPeerCountChange?: (count: number) => void;
  onPeerReady?: (peerId: string) => void;
}

export interface TraceTransport {
  readonly mode: "local" | "cloud";
  start(): Promise<void>;
  updateStream(stream: MediaStream | null): Promise<void>;
  send(msg: DataMessage, peerId?: string): boolean;
  sendChunked(messages: DataMessage[], onProgress?: (fraction: number) => void): Promise<void>;
  getLatencyMs(): number | null;
  getStats(): Promise<ConnectionStats | null>;
  destroy(): void;
}

interface LocalPeerEntry {
  peerId: string;
  pc: RTCPeerConnection;
  dc: RTCDataChannel | null;
  pendingCandidates: RTCIceCandidateInit[];
}

type SignalPayload =
  | { kind: "offer"; sdp: RTCSessionDescriptionInit }
  | { kind: "answer"; sdp: RTCSessionDescriptionInit }
  | { kind: "candidate"; candidate: RTCIceCandidateInit };

export class LocalWsTransport implements TraceTransport {
  readonly mode = "local" as const;

  private ws: WebSocket | null = null;
  private peers = new Map<string, LocalPeerEntry>();
  private stream: MediaStream | null;
  private destroyed = false;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private latencyMs: number | null = null;
  private hostId: string | null = null;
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
    if (!first) return null;
    const res = await extractWebRtcStats(first.pc, this.role, this.prevStatsSample);
    if (!res) return null;
    if (res.nextSample) this.prevStatsSample = res.nextSample;
    return res.stats;
  }

  async start(): Promise<void> {
    if (this.destroyed) return;
    this.callbacks.onStatus("signaling", "Connecting to local LAN signaling…");
    this.openSocket();
  }

  private getWsUrl(): string {
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    return `${protocol}//${window.location.host}/ws-signal`;
  }

  private openSocket(): void {
    if (this.destroyed) return;
    try {
      const ws = new WebSocket(this.getWsUrl());
      this.ws = ws;

      ws.addEventListener("open", () => {
        if (this.destroyed) {
          ws.close();
          return;
        }
        ws.send(
          JSON.stringify({
            type: "join",
            room: this.roomCode,
            role: this.role,
          })
        );
        this.startKeepAlive();
      });

      ws.addEventListener("message", (event) => {
        void this.handleWsMessage(String(event.data));
      });

      ws.addEventListener("close", () => {
        this.stopKeepAlive();
        if (this.destroyed) return;
        this.callbacks.onStatus("reconnecting", "Reconnecting to local server…");
        this.scheduleReconnect();
      });

      ws.addEventListener("error", () => {
        if (!this.destroyed && this.peers.size === 0) {
          this.callbacks.onStatus("error", "Local WebSocket signaling unavailable.");
        }
      });
    } catch (err) {
      this.callbacks.onStatus(
        "error",
        err instanceof Error ? err.message : "Failed to open signaling socket."
      );
    }
  }

  private startKeepAlive(): void {
    this.stopKeepAlive();
    this.pingTimer = window.setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: "ping" }));
      }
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

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null) return;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket();
    }, 1800);
  }

  private sendWs(payload: Record<string, unknown>): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  private async handleWsMessage(raw: string): Promise<void> {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }

    const type = msg.type as string;
    if (type === "pong") return;

    if (type === "error") {
      this.callbacks.onStatus("error", String(msg.message || "Signaling error"));
      return;
    }

    if (type === "joined") {
      if (this.role === "host") {
        this.callbacks.onStatus("waiting", "Ready — waiting for Trace Client…");
      } else {
        const hostPresent = Boolean(msg.hostPresent);
        this.hostId = (msg.hostId as string) || null;
        if (hostPresent) {
          this.callbacks.onStatus("connecting", "Host found — establishing WebRTC…");
        } else {
          this.callbacks.onStatus("waiting", "Waiting for Still Host to join…");
        }
      }
      return;
    }

    if (type === "host-ready") {
      this.hostId = String(msg.hostId || "");
      this.callbacks.onStatus("connecting", "Host ready — negotiating stream…");
      return;
    }

    if (type === "peer-joined" && this.role === "host") {
      const peerId = String(msg.peerId);
      await this.createHostOffer(peerId);
      return;
    }

    if (type === "peer-left") {
      const peerId = String(msg.peerId || "");
      if (this.role === "host") {
        this.closePeer(peerId);
        this.updatePeerCount();
        if (this.peers.size === 0) {
          this.callbacks.onStatus("waiting", "Client left — waiting to reconnect…");
        }
      } else {
        this.closeAllPeers();
        this.callbacks.onStatus("waiting", "Still Host disconnected — waiting…");
      }
      return;
    }

    if (type === "signal") {
      const from = String(msg.from || "");
      const payload = msg.payload as SignalPayload;
      if (!payload) return;
      await this.handleSignal(from, payload);
    }
  }

  private getOrCreatePeer(peerId: string): LocalPeerEntry {
    const existing = this.peers.get(peerId);
    if (existing) return existing;

    const pc = new RTCPeerConnection(getRtcConfiguration());
    const entry: LocalPeerEntry = {
      peerId,
      pc,
      dc: null,
      pendingCandidates: [],
    };
    this.peers.set(peerId, entry);

    if (this.role === "host" && this.stream) {
      for (const track of this.stream.getTracks()) {
        pc.addTrack(track, this.stream);
      }
    }

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        this.sendWs({
          type: "signal",
          target: this.role === "host" ? peerId : this.hostId || undefined,
          payload: {
            kind: "candidate",
            candidate: event.candidate.toJSON(),
          } satisfies SignalPayload,
        });
      }
    };

    pc.ontrack = (event) => {
      if (this.role === "client") {
        const stream = event.streams[0] ?? new MediaStream([event.track]);
        this.callbacks.onRemoteStream?.(stream);
      }
    };

    pc.onconnectionstatechange = () => {
      if (this.destroyed) return;
      const state = pc.connectionState;
      if (state === "connected") {
        this.callbacks.onStatus("connected", "Live via Local LAN");
        this.updatePeerCount();
        if (this.role === "host") {
          void preferHighResolutionSender(pc);
        }
      } else if (state === "connecting") {
        this.callbacks.onStatus("connecting", "Connecting video stream…");
      } else if (state === "disconnected") {
        this.callbacks.onStatus("reconnecting", "Connection interrupted…");
      } else if (state === "failed") {
        this.closePeer(peerId);
        this.updatePeerCount();
        this.callbacks.onStatus("waiting", "Connection lost — waiting for peer…");
      }
    };

    if (this.role === "host") {
      const dc = pc.createDataChannel("tracelink", { ordered: true });
      this.attachDataChannel(entry, dc);
    } else {
      pc.ondatachannel = (event) => {
        this.attachDataChannel(entry, event.channel);
      };
    }

    return entry;
  }

  private attachDataChannel(entry: LocalPeerEntry, dc: RTCDataChannel): void {
    entry.dc = dc;
    dc.bufferedAmountLowThreshold = 64 * 1024;

    dc.onopen = () => {
      if (this.destroyed) return;
      this.send({ type: "hello", role: this.role, app: "tracelink-v1" }, entry.peerId);
      this.callbacks.onStatus("connected", "Live via Local LAN");
      this.updatePeerCount();
      // Host pushes full state once via onPeerReady (avoids duplicate sync transfer)
      this.callbacks.onPeerReady?.(entry.peerId);
    };

    dc.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as DataMessage;
        if (msg.type === "ping") {
          this.send({ type: "pong", ts: msg.ts }, entry.peerId);
          return;
        }
        if (msg.type === "pong") {
          this.latencyMs = Math.max(1, Math.round(Date.now() - msg.ts));
          return;
        }
        this.callbacks.onMessage(msg, entry.peerId);
      } catch {
        // ignore malformed packet
      }
    };

    dc.onclose = () => {
      if (this.role === "host") {
        this.updatePeerCount();
      }
    };
  }

  private async createHostOffer(peerId: string): Promise<void> {
    // Recreate clean connection for this peer
    this.closePeer(peerId);
    this.callbacks.onStatus("connecting", "Trace Client joined — pairing…");
    const entry = this.getOrCreatePeer(peerId);

    const offer = await entry.pc.createOffer({
      offerToReceiveVideo: false,
      offerToReceiveAudio: false,
    });
    await entry.pc.setLocalDescription(offer);

    this.sendWs({
      type: "signal",
      target: peerId,
      payload: {
        kind: "offer",
        sdp: entry.pc.localDescription ?? offer,
      } satisfies SignalPayload,
    });
  }

  private async handleSignal(from: string, payload: SignalPayload): Promise<void> {
    if (payload.kind === "offer" && this.role === "client") {
      this.hostId = from;
      // Reuse existing connection when renegotiating (e.g., host camera started late)
      let entry = this.peers.get(from);
      if (
        !entry ||
        entry.pc.connectionState === "failed" ||
        entry.pc.connectionState === "closed"
      ) {
        this.closeAllPeers();
        entry = this.getOrCreatePeer(from);
      }
      await entry.pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
      await this.flushCandidates(entry);

      const answer = await entry.pc.createAnswer();
      await entry.pc.setLocalDescription(answer);
      this.sendWs({
        type: "signal",
        target: from,
        payload: {
          kind: "answer",
          sdp: entry.pc.localDescription ?? answer,
        } satisfies SignalPayload,
      });
      return;
    }

    const entry = this.peers.get(from);
    if (!entry) return;

    if (payload.kind === "answer" && this.role === "host") {
      if (entry.pc.signalingState === "have-local-offer") {
        await entry.pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        await this.flushCandidates(entry);
      }
      return;
    }

    if (payload.kind === "candidate") {
      if (entry.pc.remoteDescription) {
        try {
          await entry.pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
        } catch {
          // ignore stale candidate
        }
      } else {
        entry.pendingCandidates.push(payload.candidate);
      }
    }
  }

  private async flushCandidates(entry: LocalPeerEntry): Promise<void> {
    while (entry.pendingCandidates.length > 0) {
      const candidate = entry.pendingCandidates.shift();
      if (!candidate) continue;
      try {
        await entry.pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        // ignore stale candidate
      }
    }
  }

  async updateStream(stream: MediaStream | null): Promise<void> {
    this.stream = stream;
    if (this.role !== "host") return;

    const newVideoTrack = stream?.getVideoTracks()[0] ?? null;
    for (const entry of this.peers.values()) {
      const sender = entry.pc
        .getSenders()
        .find((s) => s.track?.kind === "video" || s.track === null);
      if (sender) {
        try {
          await sender.replaceTrack(newVideoTrack);
          await preferHighResolutionSender(entry.pc);
        } catch {
          // If replace fails, renegotiate on next reconnect
        }
      } else if (newVideoTrack && stream) {
        try {
          entry.pc.addTrack(newVideoTrack, stream);
          const offer = await entry.pc.createOffer();
          await entry.pc.setLocalDescription(offer);
          this.sendWs({
            type: "signal",
            target: entry.peerId,
            payload: { kind: "offer", sdp: offer } satisfies SignalPayload,
          });
        } catch {
          // ignore
        }
      }
    }
  }

  send(msg: DataMessage, peerId?: string): boolean {
    const serialized = JSON.stringify(msg);
    if (peerId) {
      const entry = this.peers.get(peerId);
      if (entry?.dc && entry.dc.readyState === "open") {
        entry.dc.send(serialized);
        return true;
      }
      return false;
    }

    let sent = false;
    for (const entry of this.peers.values()) {
      if (entry.dc && entry.dc.readyState === "open") {
        entry.dc.send(serialized);
        sent = true;
      }
    }
    return sent;
  }

  async sendChunked(
    messages: DataMessage[],
    onProgress?: (fraction: number) => void
  ): Promise<void> {
    const openChannels = [...this.peers.values()]
      .map((p) => p.dc)
      .filter((dc): dc is RTCDataChannel => Boolean(dc && dc.readyState === "open"));

    if (openChannels.length === 0) return;

    const total = messages.length;
    for (let i = 0; i < total; i++) {
      const serialized = JSON.stringify(messages[i]);
      for (const dc of openChannels) {
        if (dc.readyState !== "open") continue;
        // Simple backpressure guard so mobile buffers never overflow
        if (dc.bufferedAmount > 512 * 1024) {
          await new Promise<void>((resolve) => {
            const onLow = () => {
              dc.removeEventListener("bufferedamountlow", onLow);
              resolve();
            };
            dc.addEventListener("bufferedamountlow", onLow);
            window.setTimeout(() => {
              dc.removeEventListener("bufferedamountlow", onLow);
              resolve();
            }, 120);
          });
        }
        dc.send(serialized);
      }
      if (onProgress && (i % 4 === 0 || i === total - 1)) {
        onProgress((i + 1) / total);
      }
    }
  }

  private updatePeerCount(): void {
    let connected = 0;
    for (const entry of this.peers.values()) {
      if (
        entry.dc?.readyState === "open" ||
        entry.pc.connectionState === "connected"
      ) {
        connected += 1;
      }
    }
    this.callbacks.onPeerCountChange?.(connected);
  }

  private closePeer(peerId: string): void {
    const entry = this.peers.get(peerId);
    if (!entry) return;
    try {
      entry.dc?.close();
    } catch {
      // ignore
    }
    try {
      entry.pc.close();
    } catch {
      // ignore
    }
    this.peers.delete(peerId);
  }

  private closeAllPeers(): void {
    for (const peerId of [...this.peers.keys()]) {
      this.closePeer(peerId);
    }
    this.updatePeerCount();
  }

  destroy(): void {
    this.destroyed = true;
    this.stopKeepAlive();
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.closeAllPeers();
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }
}
