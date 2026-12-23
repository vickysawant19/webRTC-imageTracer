"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Type, X } from "lucide-react";
import type { SyncedImage } from "@/hooks/useTraceSession";

interface TextTraceModalProps {
  open: boolean;
  onClose: () => void;
  onConfirm: (img: SyncedImage) => void;
}

type FontStyleId = "sans" | "serif" | "script" | "mono";

const FONT_OPTIONS: { id: FontStyleId; label: string; family: string; weight: string }[] = [
  {
    id: "sans",
    label: "Bold Sans",
    family: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
    weight: "800",
  },
  {
    id: "serif",
    label: "Classic Serif",
    family: 'Georgia, "Times New Roman", serif',
    weight: "700",
  },
  {
    id: "script",
    label: "Script",
    family: '"Brush Script MT", "Snell Roundhand", "Segoe Script", cursive',
    weight: "600",
  },
  {
    id: "mono",
    label: "Stencil Mono",
    family: '"Courier New", ui-monospace, monospace',
    weight: "700",
  },
];

const TEXT_COLORS = [
  { hex: "#0c0e14", label: "Ink" },
  { hex: "#22e8ff", label: "Cyan" },
  { hex: "#ffffff", label: "White" },
  { hex: "#facc15", label: "Gold" },
  { hex: "#f472b6", label: "Pink" },
];

function renderTextToCanvas(
  canvas: HTMLCanvasElement,
  text: string,
  fontId: FontStyleId,
  outlineOnly: boolean,
  color: string,
  letterSpacing: number,
  curveDeg: number
) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);

  const fontMeta = FONT_OPTIONS.find((f) => f.id === fontId) ?? FONT_OPTIONS[0];
  const lines = (text.trim() ? text : "TRACE").split("\n").slice(0, 5);
  const longest = Math.max(...lines.map((l) => l.length), 1);

  const baseSize = Math.min(
    Math.floor((W * 0.82) / Math.max(longest * 0.62, 1)),
    Math.floor((H * 0.72) / Math.max(lines.length, 1)),
    210
  );
  const fontSize = Math.max(42, baseSize);
  const lineHeight = fontSize * 1.24;

  ctx.font = `${fontMeta.weight} ${fontSize}px ${fontMeta.family}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  const drawStyledChar = (ch: string, x: number, y: number) => {
    if (outlineOnly) {
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(3, Math.round(fontSize * 0.045));
      ctx.strokeText(ch, x, y);
    } else {
      ctx.fillStyle = color;
      ctx.fillText(ch, x, y);
    }
  };

  const totalH = (lines.length - 1) * lineHeight;
  const startY = H / 2 - totalH / 2;

  lines.forEach((line, lineIdx) => {
    const cy = startY + lineIdx * lineHeight;
    const chars = [...line];
    if (chars.length === 0) return;

    const widths = chars.map((ch) => ctx.measureText(ch).width);
    const totalW =
      widths.reduce((acc, w) => acc + w, 0) +
      Math.max(0, chars.length - 1) * letterSpacing;

    if (Math.abs(curveDeg) < 2) {
      let cursorX = W / 2 - totalW / 2;
      chars.forEach((ch, idx) => {
        const w = widths[idx];
        drawStyledChar(ch, cursorX + w / 2, cy);
        cursorX += w + letterSpacing;
      });
    } else {
      // Draw text smoothly along a circular arc
      const arcRad = (curveDeg * Math.PI) / 180;
      const radius = Math.max(180, totalW / Math.abs(arcRad));
      const sign = curveDeg > 0 ? 1 : -1;
      const arcCenterY = cy + sign * radius;
      let cursor = -totalW / 2;

      chars.forEach((ch, idx) => {
        const w = widths[idx];
        const mid = cursor + w / 2;
        const theta = (mid / radius) * sign;
        ctx.save();
        ctx.translate(W / 2, arcCenterY);
        ctx.rotate(theta);
        drawStyledChar(ch, 0, -sign * radius);
        ctx.restore();
        cursor += w + letterSpacing;
      });
    }
  });
}

export function TextTraceModal({ open, onClose, onConfirm }: TextTraceModalProps) {
  const [text, setText] = useState("HELLO\nWORLD");
  const [fontId, setFontId] = useState<FontStyleId>("sans");
  const [outlineOnly, setOutlineOnly] = useState(true);
  const [color, setColor] = useState("#22e8ff");
  const [letterSpacing, setLetterSpacing] = useState(4);
  const [curveDeg, setCurveDeg] = useState(0);

  const previewRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!open || !previewRef.current) return;
    renderTextToCanvas(
      previewRef.current,
      text,
      fontId,
      outlineOnly,
      color,
      letterSpacing,
      curveDeg
    );
  }, [color, curveDeg, fontId, letterSpacing, open, outlineOnly, text]);

  if (!open) return null;

  const handleApply = () => {
    const out = document.createElement("canvas");
    out.width = 1280;
    out.height = 960;
    renderTextToCanvas(
      out,
      text,
      fontId,
      outlineOnly,
      color,
      letterSpacing * 2,
      curveDeg
    );

    const webp = out.toDataURL("image/webp", 0.92);
    const dataUrl = webp.startsWith("data:image/webp")
      ? webp
      : out.toDataURL("image/png");

    const cleanName = (text.trim().split("\n")[0] || "Text").slice(0, 18);
    onConfirm({
      dataUrl,
      width: out.width,
      height: out.height,
      name: `Text: ${cleanName}`,
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="glass-panel relative max-h-[90dvh] w-full max-w-sm overflow-y-auto rounded-3xl p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-cyan-400/15 text-cyan-300">
              <Type className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">Text to Trace</h2>
              <p className="text-[11px] text-slate-400">
                Create crisp lettering or arched signage
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close text generator"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-slate-200 hover:bg-white/20"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Live Transparent Preview */}
        <div className="mb-3 overflow-hidden rounded-2xl border border-white/10 bg-[repeating-conic-gradient(#161b26_0%_25%,#0f131c_0%_50%)] bg-[length:18px_18px]">
          <canvas
            ref={previewRef}
            width={640}
            height={360}
            className="h-36 w-full object-contain"
          />
        </div>

        {/* Text input */}
        <textarea
          rows={2}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Enter lettering text..."
          className="mb-3 w-full resize-none rounded-2xl border border-white/15 bg-black/50 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-cyan-400/60 focus:outline-none"
        />

        {/* Font selector */}
        <div className="mb-3 grid grid-cols-2 gap-1.5">
          {FONT_OPTIONS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFontId(f.id)}
              className={`rounded-xl border px-2.5 py-1.5 text-xs font-medium transition ${
                fontId === f.id
                  ? "border-cyan-300/60 bg-cyan-400/15 text-white"
                  : "border-white/10 bg-white/5 text-slate-300 hover:bg-white/10"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        {/* Outline vs Fill + Color Swatches */}
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex gap-1">
            <button
              type="button"
              onClick={() => setOutlineOnly(true)}
              className={`rounded-lg px-2.5 py-1 text-[11px] font-medium ${
                outlineOnly
                  ? "bg-cyan-400/25 text-cyan-200 ring-1 ring-cyan-300/40"
                  : "bg-white/5 text-slate-300"
              }`}
            >
              Outline
            </button>
            <button
              type="button"
              onClick={() => setOutlineOnly(false)}
              className={`rounded-lg px-2.5 py-1 text-[11px] font-medium ${
                !outlineOnly
                  ? "bg-cyan-400/25 text-cyan-200 ring-1 ring-cyan-300/40"
                  : "bg-white/5 text-slate-300"
              }`}
            >
              Solid
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {TEXT_COLORS.map((c) => (
              <button
                key={c.hex}
                type="button"
                aria-label={c.label}
                onClick={() => setColor(c.hex)}
                className={`h-6 w-6 rounded-full border transition ${
                  color === c.hex
                    ? "scale-110 border-white ring-2 ring-cyan-400/70"
                    : "border-white/25 opacity-80"
                }`}
                style={{ backgroundColor: c.hex }}
              />
            ))}
          </div>
        </div>

        {/* Spacing & Curve sliders */}
        <div className="mb-4 grid grid-cols-2 gap-3">
          <div>
            <div className="mb-0.5 flex justify-between text-[11px] text-slate-300">
              <span>Spacing</span>
              <span className="font-mono text-cyan-300">{letterSpacing}</span>
            </div>
            <input
              type="range"
              min={-2}
              max={24}
              step={1}
              value={letterSpacing}
              onChange={(e) => setLetterSpacing(Number(e.target.value))}
              className="tracer-slider w-full"
            />
          </div>
          <div>
            <div className="mb-0.5 flex justify-between text-[11px] text-slate-300">
              <span>Arch Curve</span>
              <span className="font-mono text-cyan-300">{curveDeg}°</span>
            </div>
            <input
              type="range"
              min={-60}
              max={60}
              step={2}
              value={curveDeg}
              onChange={(e) => setCurveDeg(Number(e.target.value))}
              className="tracer-slider w-full"
            />
          </div>
        </div>

        <button
          type="button"
          onClick={handleApply}
          className="flex w-full items-center justify-center gap-1.5 rounded-2xl bg-cyan-400 py-2.5 text-xs font-bold text-slate-950 transition hover:bg-cyan-300 active:scale-[0.98]"
        >
          <Check className="h-4 w-4" />
          Use as Trace Overlay
        </button>
      </div>
    </div>
  );
}
