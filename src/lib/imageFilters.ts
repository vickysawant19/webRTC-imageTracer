import type { FilterMode } from "./protocol";

export interface ProcessedImageResult {
  dataUrl: string;
  width: number;
  height: number;
}

const MAX_DIMENSION = 1400;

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

    // Preserve alpha if PNG/WebP/SVG, otherwise crisp JPEG keeps transfer ultra-fast
    const keepAlpha =
      file.type === "image/png" ||
      file.type === "image/webp" ||
      file.type === "image/svg+xml";
    const dataUrl = keepAlpha
      ? canvas.toDataURL("image/png")
      : canvas.toDataURL("image/jpeg", 0.86);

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

/**
 * Pure Canvas Sobel edge detector producing crisp transparent-background
 * line art so users can see their pencil tip and wall texture clearly.
 */
export async function applyTraceFilter(
  sourceDataUrl: string,
  mode: FilterMode,
  edgeThreshold = 38,
  invertContrast = false
): Promise<ProcessedImageResult> {
  const img = await loadImageElement(sourceDataUrl);
  const scale = Math.min(1, MAX_DIMENSION / Math.max(img.naturalWidth, img.naturalHeight));
  const width = Math.max(1, Math.round(img.naturalWidth * scale));
  const height = Math.max(1, Math.round(img.naturalHeight * scale));

  if (mode === "original") {
    return {
      dataUrl: sourceDataUrl,
      width,
      height,
    };
  }

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas 2D context unavailable.");

  ctx.drawImage(img, 0, 0, width, height);
  const srcData = ctx.getImageData(0, 0, width, height);
  const pixels = srcData.data;

  // Convert to grayscale luminance buffer
  const gray = new Float32Array(width * height);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    const a = pixels[p + 3] / 255;
    // Composite transparent areas onto white so PNG alpha edges behave nicely
    const r = pixels[p] * a + 255 * (1 - a);
    const g = pixels[p + 1] * a + 255 * (1 - a);
    const b = pixels[p + 2] * a + 255 * (1 - a);
    gray[i] = 0.299 * r + 0.587 * g + 0.114 * b;
  }

  const out = ctx.createImageData(width, height);
  const outData = out.data;

  // Target ink color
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

  // Sobel gradient magnitudes with soft anti-aliased edge ramp
  const low = Math.max(8, edgeThreshold * 0.65);
  const high = Math.max(low + 20, edgeThreshold * 1.9);

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const idx = y * width + x;

      const tl = gray[idx - width - 1];
      const tc = gray[idx - width];
      const tr = gray[idx - width + 1];
      const ml = gray[idx - 1];
      const mr = gray[idx + 1];
      const bl = gray[idx + width - 1];
      const bc = gray[idx + width];
      const br = gray[idx + width + 1];

      const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
      let mag = Math.hypot(gx, gy) * 0.35;

      if (invertContrast) {
        mag = 128 - mag;
      }

      const o = idx * 4;
      if (mag <= low) {
        outData[o + 3] = 0;
      } else {
        const alphaNorm = Math.min(1, (mag - low) / (high - low));
        outData[o] = inkR;
        outData[o + 1] = inkG;
        outData[o + 2] = inkB;
        outData[o + 3] = Math.round(alphaNorm * 255);
      }
    }
  }

  ctx.putImageData(out, 0, 0);
  return {
    dataUrl: canvas.toDataURL("image/png"),
    width,
    height,
  };
}
