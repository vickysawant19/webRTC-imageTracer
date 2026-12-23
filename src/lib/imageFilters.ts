import type { FilterMode } from "./protocol";

export interface ProcessedImageResult {
  dataUrl: string;
  width: number;
  height: number;
}

export interface TraceFilterOptions {
  edgeThreshold?: number;
  invertContrast?: boolean;
  /** Optional custom hex color (e.g. "#22e8ff") overriding preset ink color */
  lineColor?: string | null;
  /** Line thickness / dilation level: 1 = thin, 2 = medium, 3 = bold */
  thickness?: 1 | 2 | 3;
}

const MAX_DIMENSION = 1400;

interface CachedSobelEntry {
  sourceDataUrl: string;
  width: number;
  height: number;
  /** Normalized gradient magnitudes (0..255) computed once per uploaded image */
  magnitudes: Uint8Array;
}

// Single-entry cache for the active Host image so slider/color tweaks run in ~10ms
let sobelCache: CachedSobelEntry | null = null;
let webpAlphaSupported: boolean | null = null;

function supportsWebpEncoding(): boolean {
  if (webpAlphaSupported !== null) return webpAlphaSupported;
  if (typeof document === "undefined") return false;
  try {
    const probe = document.createElement("canvas");
    probe.width = 2;
    probe.height = 2;
    webpAlphaSupported = probe.toDataURL("image/webp").startsWith("data:image/webp");
  } catch {
    webpAlphaSupported = false;
  }
  return webpAlphaSupported;
}

function encodeCanvasCompact(canvas: HTMLCanvasElement, preserveAlpha: boolean): string {
  if (supportsWebpEncoding()) {
    // WebP with alpha is typically 3x-6x smaller than PNG for transparent line art
    return canvas.toDataURL("image/webp", preserveAlpha ? 0.9 : 0.86);
  }
  return preserveAlpha
    ? canvas.toDataURL("image/png")
    : canvas.toDataURL("image/jpeg", 0.86);
}

function parseHexColor(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace(/^#/, "");
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) return [r, g, b];
  } else if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) return [r, g, b];
  }
  return null;
}

export function clearFilterCache(): void {
  sobelCache = null;
}

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not decode the selected image."));
    img.src = src;
  });
}

export async function fileToNormalizedDataUrl(file: File): Promise<{
  dataUrl: string;
  width: number;
  height: number;
  name: string;
}> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(objectUrl);
    const scale = Math.min(1, MAX_DIMENSION / Math.max(img.naturalWidth, img.naturalHeight));
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context unavailable.");
    ctx.drawImage(img, 0, 0, width, height);

    const keepAlpha =
      file.type === "image/png" ||
      file.type === "image/webp" ||
      file.type === "image/svg+xml";
    const dataUrl = encodeCanvasCompact(canvas, keepAlpha);

    return {
      dataUrl,
      width,
      height,
      name: file.name || "reference-image",
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function getOrComputeSobel(sourceDataUrl: string): Promise<CachedSobelEntry> {
  if (sobelCache && sobelCache.sourceDataUrl === sourceDataUrl) {
    return sobelCache;
  }

  const img = await loadImageElement(sourceDataUrl);
  const scale = Math.min(1, MAX_DIMENSION / Math.max(img.naturalWidth, img.naturalHeight));
  const width = Math.max(1, Math.round(img.naturalWidth * scale));
  const height = Math.max(1, Math.round(img.naturalHeight * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas 2D context unavailable.");

  ctx.drawImage(img, 0, 0, width, height);
  const pixels = ctx.getImageData(0, 0, width, height).data;
  const pixelCount = width * height;

  // Convert to grayscale luminance buffer (integer math avoids extra GC/boxing)
  const gray = new Float32Array(pixelCount);
  for (let i = 0, p = 0; i < pixelCount; i++, p += 4) {
    const a = pixels[p + 3];
    if (a === 255) {
      gray[i] = 0.299 * pixels[p] + 0.587 * pixels[p + 1] + 0.114 * pixels[p + 2];
    } else {
      const af = a / 255;
      const inv = 255 * (1 - af);
      const r = pixels[p] * af + inv;
      const g = pixels[p + 1] * af + inv;
      const b = pixels[p + 2] * af + inv;
      gray[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    }
  }

  const magnitudes = new Uint8Array(pixelCount);
  for (let y = 1; y < height - 1; y++) {
    const rowOffset = y * width;
    const prevRow = rowOffset - width;
    const nextRow = rowOffset + width;
    for (let x = 1; x < width - 1; x++) {
      const tl = gray[prevRow + x - 1];
      const tc = gray[prevRow + x];
      const tr = gray[prevRow + x + 1];
      const ml = gray[rowOffset + x - 1];
      const mr = gray[rowOffset + x + 1];
      const bl = gray[nextRow + x - 1];
      const bc = gray[nextRow + x];
      const br = gray[nextRow + x + 1];

      const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
      // Math.sqrt(gx*gx + gy*gy) is 3x-5x faster than Math.hypot in JS engines
      const mag = Math.sqrt(gx * gx + gy * gy) * 0.35;
      magnitudes[rowOffset + x] = mag >= 255 ? 255 : mag | 0;
    }
  }

  sobelCache = {
    sourceDataUrl,
    width,
    height,
    magnitudes,
  };
  return sobelCache;
}

/** Fast 3x3 dilation pass to thicken thin Sobel outlines for easier wall tracing */
function dilateAlpha(src: Uint8Array, width: number, height: number, passes: number): Uint8Array {
  let current = src;
  for (let pass = 0; pass < passes; pass++) {
    const next = new Uint8Array(current.length);
    for (let y = 1; y < height - 1; y++) {
      const row = y * width;
      const up = row - width;
      const dn = row + width;
      for (let x = 1; x < width - 1; x++) {
        let m = current[row + x];
        const n1 = current[row + x - 1];
        const n2 = current[row + x + 1];
        const n3 = current[up + x];
        const n4 = current[dn + x];
        if (n1 > m) m = n1;
        if (n2 > m) m = n2;
        if (n3 > m) m = n3;
        if (n4 > m) m = n4;
        next[row + x] = m;
      }
    }
    current = next;
  }
  return current;
}

/**
 * Pure Canvas Sobel edge detector with cached gradient magnitudes,
 * custom ink colors, thickness dilation, and compact WebP-with-alpha output.
 */
export async function applyTraceFilter(
  sourceDataUrl: string,
  mode: FilterMode,
  edgeThreshold = 38,
  invertContrast = false,
  options?: Pick<TraceFilterOptions, "lineColor" | "thickness">
): Promise<ProcessedImageResult> {
  if (mode === "original") {
    const img = await loadImageElement(sourceDataUrl);
    const scale = Math.min(1, MAX_DIMENSION / Math.max(img.naturalWidth, img.naturalHeight));
    return {
      dataUrl: sourceDataUrl,
      width: Math.max(1, Math.round(img.naturalWidth * scale)),
      height: Math.max(1, Math.round(img.naturalHeight * scale)),
    };
  }

  const cached = await getOrComputeSobel(sourceDataUrl);
  const { width, height, magnitudes } = cached;
  const pixelCount = width * height;

  // Target ink color (preset or custom override)
  let inkR = 12;
  let inkG = 14;
  let inkB = 20;
  if (mode === "edge-cyan") {
    inkR = 34;
    inkG = 232;
    inkB = 255;
  } else if (mode === "edge-white") {
    inkR = 255;
    inkG = 255;
    inkB = 255;
  }

  if (options?.lineColor) {
    const parsed = parseHexColor(options.lineColor);
    if (parsed) {
      [inkR, inkG, inkB] = parsed;
    }
  }

  const low = Math.max(8, edgeThreshold * 0.65);
  const high = Math.max(low + 20, edgeThreshold * 1.9);
  const invRange = 1 / (high - low);

  let alphaBuf: Uint8Array = new Uint8Array(pixelCount);
  for (let i = 0; i < pixelCount; i++) {
    let mag = magnitudes[i];
    if (invertContrast) {
      mag = 128 - mag;
    }
    if (mag > low) {
      const norm = (mag - low) * invRange;
      alphaBuf[i] = norm >= 1 ? 255 : (norm * 255) | 0;
    }
  }

  const thickness = options?.thickness ?? 1;
  if (thickness > 1) {
    alphaBuf = dilateAlpha(alphaBuf, width, height, thickness - 1);
  }

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable.");

  const out = ctx.createImageData(width, height);
  const outData = out.data;

  for (let i = 0, o = 0; i < pixelCount; i++, o += 4) {
    const a = alphaBuf[i];
    if (a > 0) {
      outData[o] = inkR;
      outData[o + 1] = inkG;
      outData[o + 2] = inkB;
      outData[o + 3] = a;
    }
  }

  ctx.putImageData(out, 0, 0);
  return {
    dataUrl: encodeCanvasCompact(canvas, true),
    width,
    height,
  };
}

