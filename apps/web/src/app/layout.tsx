import "@fontsource-variable/plus-jakarta-sans";
import "@fontsource/passion-one/700.css";
import "@fontsource-variable/noto-sans-khmer";
import "@fontsource-variable/noto-sans-thai";
import "./globals.css";
import type { Metadata, Viewport } from "next";
import Script from "next/script";
import { Providers } from "@/components/providers";

export const metadata: Metadata = { title: "Splitzy", description: "Split expenses, not friendships." };
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body suppressHydrationWarning>
        <Script src="https://telegram.org/js/telegram-web-app.js" strategy="beforeInteractive" />
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
