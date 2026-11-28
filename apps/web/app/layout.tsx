import type { Metadata, Viewport } from "next";
import "@fontsource-variable/inter";
import "./globals.css";

import { SITE } from "@/lib/site";
const TITLE = "Archymedes OS — make measurable progress on your goals";
const DESCRIPTION = "The operating system for goal-driven companies. Compare options in Orion, execute with Compass, measure every result and learn from it. Winning = Good decisions × Effective execution × Continuous learning.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE),
  title: { default: TITLE, template: "%s · Archymedes OS" },
  description: DESCRIPTION,
  applicationName: "Archymedes OS",
  keywords: ["decision making", "OKR software", "goal tracking", "task prioritization", "execution management", "forecasting", "decision intelligence", "business operating system", "Orion", "Compass", "competitive advantage"],
  authors: [{ name: "Archymedes" }],
  creator: "Archymedes",
  publisher: "Archymedes",
  category: "business",
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    url: "/",
    siteName: "Archymedes OS",
    title: TITLE,
    description: DESCRIPTION,
    locale: "en_US",
    images: [{ url: "/og.jpg", width: 1200, height: 630, alt: "Archymedes OS: make measurable progress on your goals" }],
  },
  twitter: { card: "summary_large_image", title: TITLE, description: DESCRIPTION, images: ["/og.jpg"] },
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "48x48" },
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }],
  },
  manifest: "/manifest.webmanifest",
  robots: { index: true, follow: true, googleBot: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1 } },
  formatDetection: { telephone: false, email: false, address: false },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0b111b", colorScheme: "dark" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
