import type { SyncedImage } from "@/hooks/useTraceSession";

export interface StarterTemplate {
  id: string;
  label: string;
  svg: string;
}

export const STARTER_TEMPLATES: StarterTemplate[] = [
  {
    id: "botanical",
    label: "Botanical Leaf",
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 800">
      <g fill="none" stroke="#22e8ff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round">
        <path d="M400 720 C395 540, 405 340, 400 110"/>
        <path d="M400 110 C250 170, 160 320, 175 470 C190 610, 300 660, 400 620"/>
        <path d="M400 110 C550 170, 640 320, 625 470 C610 610, 500 660, 400 620"/>
        <path d="M400 220 C330 240, 260 285, 220 345"/>
        <path d="M400 220 C470 240, 540 285, 580 345"/>
        <path d="M400 350 C315 375, 240 420, 200 485"/>
        <path d="M400 350 C485 375, 560 420, 600 485"/>
        <path d="M400 490 C330 515, 275 550, 240 595"/>
        <path d="M400 490 C470 515, 525 550, 560 595"/>
      </g>
    </svg>`,
  },
  {
    id: "mandala",
    label: "Mandala",
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 800">
      <g fill="none" stroke="#22e8ff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="400" cy="400" r="60"/>
        <circle cx="400" cy="400" r="140"/>
        <circle cx="400" cy="400" r="240"/>
        <circle cx="400" cy="400" r="320" stroke-dasharray="14 10"/>
        <path d="M400 80 C445 190, 445 270, 400 340 C355 270, 355 190, 400 80 Z"/>
        <path d="M400 720 C445 610, 445 530, 400 460 C355 530, 355 610, 400 720 Z"/>
        <path d="M80 400 C190 445, 270 445, 340 400 C270 355, 190 355, 80 400 Z"/>
        <path d="M720 400 C610 445, 530 445, 460 400 C530 355, 610 355, 720 400 Z"/>
        <path d="M174 174 C275 215, 330 270, 358 358 C270 330, 215 275, 174 174 Z"/>
        <path d="M626 174 C525 215, 470 270, 442 358 C530 330, 585 275, 626 174 Z"/>
        <path d="M174 626 C275 585, 330 530, 358 442 C270 470, 215 525, 174 626 Z"/>
        <path d="M626 626 C525 585, 470 530, 442 442 C530 470, 585 525, 626 626 Z"/>
      </g>
    </svg>`,
  },
  {
    id: "portrait-loomis",
    label: "Head Proportions",
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 900">
      <g fill="none" stroke="#22e8ff" stroke-width="5" stroke-linecap="round">
        <circle cx="400" cy="360" r="210"/>
        <path d="M210 420 C215 580, 290 730, 400 770 C510 730, 585 580, 590 420"/>
        <line x1="400" y1="120" x2="400" y2="800" stroke-dasharray="10 10"/>
        <line x1="170" y1="360" x2="630" y2="360"/>
        <line x1="190" y1="455" x2="610" y2="455"/>
        <line x1="230" y1="575" x2="570" y2="575"/>
        <line x1="290" y1="675" x2="510" y2="675"/>
        <ellipse cx="315" cy="455" rx="44" ry="20"/>
        <ellipse cx="485" cy="455" rx="44" ry="20"/>
        <path d="M370 575 Q400 595 430 575"/>
        <path d="M335 670 Q400 700 465 670"/>
      </g>
    </svg>`,
  },
  {
    id: "perspective-grid",
    label: "1-Pt Perspective",
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 700">
      <g fill="none" stroke="#22e8ff" stroke-width="4" stroke-linecap="round">
        <line x1="0" y1="350" x2="900" y2="350" stroke-width="6"/>
        <circle cx="450" cy="350" r="14"/>
        <line x1="450" y1="350" x2="0" y2="0"/>
        <line x1="450" y1="350" x2="900" y2="0"/>
        <line x1="450" y1="350" x2="0" y2="700"/>
        <line x1="450" y1="350" x2="900" y2="700"/>
        <line x1="450" y1="350" x2="225" y2="0"/>
        <line x1="450" y1="350" x2="675" y2="0"/>
        <line x1="450" y1="350" x2="225" y2="700"/>
        <line x1="450" y1="350" x2="675" y2="700"/>
        <rect x="270" y="210" width="360" height="280" stroke-dasharray="10 10"/>
        <rect x="135" y="105" width="630" height="490" stroke-dasharray="10 10"/>
      </g>
    </svg>`,
  },
];

export async function renderStarterTemplate(
  template: StarterTemplate
): Promise<SyncedImage> {
  const svgBlob = new Blob([template.svg], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(svgBlob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not render template."));
      el.src = url;
    });
    const width = 1024;
    const height = Math.round((img.naturalHeight / Math.max(1, img.naturalWidth)) * width) || 1024;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable.");
    ctx.drawImage(img, 0, 0, width, height);
    const webp = canvas.toDataURL("image/webp", 0.92);
    const dataUrl = webp.startsWith("data:image/webp")
      ? webp
      : canvas.toDataURL("image/png");
    return {
      dataUrl,
      width,
      height,
      name: template.label,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}
