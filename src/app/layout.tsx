import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "TraceLink — WebRTC Image Tracer",
  description:
    "Dual-mobile WebRTC image tracing app. Mount one phone as a Still Host with a locked image overlay and trace effortlessly using a second hand-held Trace Client.",
  manifest: "/manifest.json",
  icons: {
    icon: "/icon.svg",
    apple: "/icon.svg",
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "TraceLink",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  themeColor: "#07090d",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark h-full">
      <body className="min-h-dvh w-full overflow-x-hidden bg-[#07090d] text-slate-100 antialiased">
        {children}
      </body>
    </html>
  );
}
