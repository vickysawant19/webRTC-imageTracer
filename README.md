# TraceLink — Dual-Mobile WebRTC Image Tracer

A lightweight **Next.js** web application that turns two smartphones into a digital *Camera Lucida* for tracing images onto walls, canvases, or paper.

- **Phone 1 — Still Host (`/host`)**: Mount on a tripod/stand aimed at the wall or paper. Captures the rear camera, lets you upload an image, apply optional Sobel edge/line-art filters, drag/pinch-zoom/rotate/flip, align with a grid, and **Lock** the image in place.
- **Phone 2 — Trace Client (`/trace`)**: Hold in your hand while tracing. Receives the live WebRTC camera stream + pixel-locked overlay image, with local **Viewer Zoom & Pan**, **Opacity**, **Strobe/Blink**, and **Hold-to-Peek** controls — without moving the Host's locked alignment.

---

## Mode 1: Local Wi-Fi / Hotspot (100% Offline LAN)

Mobile browsers (Android Chrome & iOS Safari) block camera access on plain `http://192.168.x.x`. The included `server.mjs` automatically creates a self-signed TLS certificate for your detected LAN IP and runs local WebSocket signaling (`/ws-signal`) on the same port.

```bash
npm install
npm run lan
```

For faster production performance on your local network:

```bash
npm run lan:prod
```

1. Open the printed **`https://<YOUR-LAN-IP>:3000`** URL on **Phone 1** (tap *Advanced → Proceed* once to trust the local certificate).
2. Tap **Start Still Host** and tap **Pair Phone 2** to display the QR code.
3. Scan the QR code with **Phone 2** (or enter the 6-character Room Code on `/`). Accept the local certificate prompt once and start tracing!

---

## Mode 2: Cloud / Internet (Vercel — No Laptop Needed)

Standard Next.js deployments automatically detect that local `/ws-signal` is unavailable and switch seamlessly to **Cloud WebRTC (PeerJS signaling + public STUN)**.

```bash
npm run dev      # standard Next.js dev server
npm run build    # production build (Vercel-ready)
```

Deploy directly to Vercel and open the HTTPS URL on both phones from anywhere (even across different networks).

### Optional TURN Server (Strict Mobile/Corporate NATs)

If two phones on different cellular networks struggle to connect peer-to-peer, add these optional environment variables:

```env
NEXT_PUBLIC_TURN_URL=turn:your-turn-server:3478
NEXT_PUBLIC_TURN_USERNAME=your-username
NEXT_PUBLIC_TURN_CREDENTIAL=your-password
```

---

## Key Features

- **Sub-pixel alignment across different phone sizes**: Both phones lock the video stage to the intrinsic camera aspect ratio and normalize overlay coordinates (`x`, `y`, `scale`, `rotation`, `flipX`, `flipY`).
- **Low-latency raw video + crisp overlay sync**: Hardware-encoded camera `MediaStream` stays razor sharp; overlay images are sent in 16 KB chunks over `RTCDataChannel`.
- **Line-Art / Edge Filter**: Pure canvas Sobel edge extraction with transparent background (`Original`, `Ink Lines`, `Cyan Glow`, `White Line`), adjustable sensitivity, and invert toggle.
- **Tripod-friendly controls**: Touch gestures *plus* fine sliders and 4-way nudge buttons, 90° rotate, H/V flip, alignment grids (`3×3`, `8×8`, `Cross`), torch/flashlight toggle (when supported), and prominent **Lock Image** protection.
- **Tracing helpers**: Local Opacity override, Strobe/Blink (`0.5 / 1 / 2 Hz`), Hold-to-Peek, Screen Wake Lock, Fullscreen mode, and collapsible HUDs.
