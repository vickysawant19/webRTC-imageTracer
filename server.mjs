import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import next from "next";
import selfsigned from "selfsigned";
import { WebSocket, WebSocketServer } from "ws";

const args = process.argv.slice(2);
const prod = args.includes("--prod");
const useHttp = args.includes("--http");
const portArg = args.find((a) => a.startsWith("--port="));
const PORT = Number(portArg ? portArg.split("=")[1] : process.env.PORT || 3000);
const HOST = "0.0.0.0";

function getLanIPv4Addresses() {
  const interfaces = os.networkInterfaces();
  const preferred = [];
  const other = [];

  for (const [name, list] of Object.entries(interfaces)) {
    if (!list) continue;
    for (const addr of list) {
      if (addr.family !== "IPv4" || addr.internal) continue;
      // Skip link-local APIPA addresses
      if (addr.address.startsWith("169.254.")) continue;
      const lower = name.toLowerCase();
      const isVirtual =
        lower.includes("virtual") ||
        lower.includes("vmware") ||
        lower.includes("vbox") ||
        lower.includes("hyper-v") ||
        lower.includes("wsl") ||
        lower.includes("docker") ||
        lower.includes("loopback");
      if (isVirtual) {
        other.push(addr.address);
      } else {
        preferred.push(addr.address);
      }
    }
  }

  const unique = [...new Set([...preferred, ...other])];
  const score = (ip) => {
    if (ip === "192.168.137.1") return 2; // Windows ICS / Hotspot adapter
    if (ip.startsWith("192.168.")) return 0; // Typical home Wi-Fi LAN
    if (ip.startsWith("10.")) return 1;
    if (ip.startsWith("172.")) return 3;
    return 4;
  };
  return unique.sort((a, b) => score(a) - score(b));
}

function getOrCreateCert(lanIps) {
  const certDir = path.join(process.cwd(), ".certs");
  const certPath = path.join(certDir, "lan-cert.json");
  const sortedIps = [...new Set(["127.0.0.1", ...lanIps])].sort();
  const ipSignature = sortedIps.join(",");

  try {
    if (fs.existsSync(certPath)) {
      const saved = JSON.parse(fs.readFileSync(certPath, "utf8"));
      const ageMs = Date.now() - (saved.createdAt || 0);
      const maxAgeMs = 1000 * 60 * 60 * 24 * 30; // 30 days
      if (
        saved.ipSignature === ipSignature &&
        saved.key &&
        saved.cert &&
        ageMs < maxAgeMs
      ) {
        return { key: saved.key, cert: saved.cert, reused: true };
      }
    }
  } catch {
    // Regenerate on any parse/read issue
  }

  const altNames = [
    { type: 2, value: "localhost" },
    ...sortedIps.map((ip) => ({ type: 7, ip })),
  ];

  const pems = selfsigned.generate([{ name: "commonName", value: "TraceLink Local" }], {
    days: 365,
    keySize: 2048,
    algorithm: "sha256",
    extensions: [
      {
        name: "basicConstraints",
        cA: true,
      },
      {
        name: "keyUsage",
        keyCertSign: true,
        digitalSignature: true,
        keyEncipherment: true,
      },
      {
        name: "extKeyUsage",
        serverAuth: true,
      },
      {
        name: "subjectAltName",
        altNames,
      },
    ],
  });

  fs.mkdirSync(certDir, { recursive: true });
  fs.writeFileSync(
    certPath,
    JSON.stringify(
      {
        key: pems.private,
        cert: pems.cert,
        ipSignature,
        createdAt: Date.now(),
      },
      null,
      2
    ),
    "utf8"
  );

  return { key: pems.private, cert: pems.cert, reused: false };
}

function sendJson(ws, message) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(message));
  }
}

function setupSignaling(wss) {
  /** @type {Map<string, { host: { id: string, ws: WebSocket } | null, clients: Map<string, WebSocket> }>} */
  const rooms = new Map();

  function getRoom(code) {
    const normalized = String(code || "").toUpperCase().trim();
    if (!rooms.has(normalized)) {
      rooms.set(normalized, { host: null, clients: new Map() });
    }
    return { code: normalized, room: rooms.get(normalized) };
  }

  function cleanupSocket(ws) {
    const meta = ws._traceMeta;
    if (!meta) return;
    const room = rooms.get(meta.roomCode);
    if (!room) return;

    if (meta.role === "host") {
      if (room.host && room.host.id === meta.peerId) {
        room.host = null;
        for (const clientWs of room.clients.values()) {
          sendJson(clientWs, {
            type: "peer-left",
            peerId: meta.peerId,
            role: "host",
          });
        }
      }
    } else if (meta.role === "client") {
      if (room.clients.get(meta.peerId) === ws) {
        room.clients.delete(meta.peerId);
        if (room.host) {
          sendJson(room.host.ws, {
            type: "peer-left",
            peerId: meta.peerId,
            role: "client",
          });
        }
      }
    }

    if (!room.host && room.clients.size === 0) {
      rooms.delete(meta.roomCode);
    }
    ws._traceMeta = null;
  }

  wss.on("connection", (ws) => {
    const peerId = crypto.randomBytes(6).toString("hex");
    ws._traceMeta = null;
    ws.isAlive = true;

    ws.on("pong", () => {
      ws.isAlive = true;
    });

    ws.on("message", (raw) => {
      let msg;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }

      if (msg.type === "ping") {
        sendJson(ws, { type: "pong" });
        return;
      }

      if (msg.type === "join") {
        cleanupSocket(ws);
        const role = msg.role === "host" ? "host" : "client";
        const { code, room } = getRoom(msg.room);
        if (!code || code.length < 4 || code.length > 16) {
          sendJson(ws, { type: "error", message: "Invalid room code." });
          return;
        }

        ws._traceMeta = { roomCode: code, role, peerId };

        if (role === "host") {
          // Replace any previous stale host socket for this room code
          if (room.host && room.host.ws !== ws) {
            sendJson(room.host.ws, {
              type: "error",
              message: "Another host claimed this room.",
            });
            try {
              room.host.ws.close();
            } catch {
              // ignore
            }
          }
          room.host = { id: peerId, ws };
          sendJson(ws, {
            type: "joined",
            room: code,
            role: "host",
            peerId,
            peerCount: room.clients.size,
          });
          // Notify host of any clients already waiting
          for (const [clientId, clientWs] of room.clients.entries()) {
            sendJson(ws, {
              type: "peer-joined",
              peerId: clientId,
              role: "client",
            });
            sendJson(clientWs, {
              type: "host-ready",
              hostId: peerId,
            });
          }
        } else {
          room.clients.set(peerId, ws);
          sendJson(ws, {
            type: "joined",
            room: code,
            role: "client",
            peerId,
            hostPresent: Boolean(room.host),
            hostId: room.host ? room.host.id : null,
          });
          if (room.host) {
            sendJson(room.host.ws, {
              type: "peer-joined",
              peerId,
              role: "client",
            });
          }
        }
        return;
      }

      if (msg.type === "signal") {
        const meta = ws._traceMeta;
        if (!meta) return;
        const room = rooms.get(meta.roomCode);
        if (!room) return;

        if (meta.role === "client") {
          if (room.host) {
            sendJson(room.host.ws, {
              type: "signal",
              from: meta.peerId,
              role: "client",
              payload: msg.payload,
            });
          }
        } else if (meta.role === "host") {
          if (msg.target) {
            const targetWs = room.clients.get(msg.target);
            if (targetWs) {
              sendJson(targetWs, {
                type: "signal",
                from: meta.peerId,
                role: "host",
                payload: msg.payload,
              });
            }
          } else {
            for (const clientWs of room.clients.values()) {
              sendJson(clientWs, {
                type: "signal",
                from: meta.peerId,
                role: "host",
                payload: msg.payload,
              });
            }
          }
        }
      }
    });

    ws.on("close", () => cleanupSocket(ws));
    ws.on("error", () => cleanupSocket(ws));
  });

  // Periodic heartbeat to prune dropped mobile sockets
  const interval = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) {
        cleanupSocket(ws);
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, 25000);

  wss.on("close", () => clearInterval(interval));
}

async function main() {
  const lanIps = getLanIPv4Addresses();
  globalThis.__TRACELINK_LOCAL_WS__ = true;
  globalThis.__TRACELINK_LAN_IPS__ = lanIps;
  globalThis.__TRACELINK_PROTOCOL__ = useHttp ? "http" : "https";
  globalThis.__TRACELINK_PORT__ = PORT;

  const app = next({ dev: !prod, hostname: HOST, port: PORT });
  const handle = app.getRequestHandler();
  await app.prepare();

  const upgradeHandler =
    typeof app.getUpgradeHandler === "function" ? app.getUpgradeHandler() : null;

  const requestListener = (req, res) => {
    handle(req, res);
  };

  let server;
  let protocol = "https";

  if (useHttp) {
    protocol = "http";
    server = http.createServer(requestListener);
  } else {
    const { key, cert } = getOrCreateCert(lanIps);
    server = https.createServer({ key, cert }, requestListener);
  }

  const wss = new WebSocketServer({ noServer: true });
  setupSignaling(wss);

  server.on("upgrade", (req, socket, head) => {
    try {
      const parsed = new URL(req.url || "/", `${protocol}://${req.headers.host || "localhost"}`);
      if (parsed.pathname === "/ws-signal") {
        wss.handleUpgrade(req, socket, head, (ws) => {
          wss.emit("connection", ws, req);
        });
        return;
      }
    } catch {
      // fall through
    }
    if (upgradeHandler) {
      upgradeHandler(req, socket, head);
    } else {
      socket.destroy();
    }
  });

  server.listen(PORT, HOST, () => {
    console.log("");
    console.log("  TraceLink — Dual-Mobile WebRTC Image Tracer");
    console.log("  --------------------------------------------");
    console.log(`  Mode:       ${prod ? "Production" : "Development"} + Local WebSocket Signaling (/ws-signal)`);
    console.log(`  Local:      ${protocol}://localhost:${PORT}`);
    if (lanIps.length > 0) {
      for (const ip of lanIps) {
        console.log(`  On Phone:   ${protocol}://${ip}:${PORT}`);
      }
    } else {
      console.log("  On Phone:   (No LAN IPv4 detected — connect to Wi-Fi or hotspot)");
    }
    if (protocol === "https") {
      console.log("");
      console.log("  Note: Phones need HTTPS for camera access on local Wi-Fi.");
      console.log("        On first open, tap 'Advanced' -> 'Proceed' to accept the local cert.");
    }
    console.log("");
  });
}

main().catch((err) => {
  console.error("Failed to start TraceLink server:", err);
  process.exit(1);
});
