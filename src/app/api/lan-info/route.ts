import os from "node:os";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

function detectLanIps(): string[] {
  const interfaces = os.networkInterfaces();
  const preferred: string[] = [];
  const other: string[] = [];

  for (const [name, list] of Object.entries(interfaces)) {
    if (!list) continue;
    for (const addr of list) {
      if (addr.family !== "IPv4" || addr.internal) continue;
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

  return [...new Set([...preferred, ...other])];
}

export async function GET(request: Request) {
  const g = globalThis as Record<string, unknown>;
  const localWsEnabled = Boolean(g.__TRACELINK_LOCAL_WS__);
  const lanIps =
    Array.isArray(g.__TRACELINK_LAN_IPS__) && g.__TRACELINK_LAN_IPS__.length > 0
      ? (g.__TRACELINK_LAN_IPS__ as string[])
      : detectLanIps();

  const url = new URL(request.url);
  const protocol = (g.__TRACELINK_PROTOCOL__ as string) || url.protocol.replace(":", "") || "https";
  const port = (g.__TRACELINK_PORT__ as number) || (url.port ? Number(url.port) : undefined);

  const originHint =
    lanIps.length > 0
      ? `${protocol}://${lanIps[0]}${port && port !== 80 && port !== 443 ? `:${port}` : ""}`
      : url.origin;

  return NextResponse.json({
    localWsEnabled,
    lanIps,
    protocol,
    port: port ?? null,
    originHint,
  });
}
