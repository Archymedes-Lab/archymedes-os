import type { MetadataRoute } from "next";

export const dynamic = "force-static";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Archymedes OS",
    short_name: "Archymedes",
    description: "Decide with Orion, execute with Compass, learn from every result.",
    id: "/app/",
    start_url: "/app/",
    scope: "/",
    display: "standalone",
    background_color: "#0b111b",
    theme_color: "#0b111b",
    categories: ["business", "productivity"],
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml" },
    ],
    shortcuts: [
      { name: "Today", url: "/app/#today" },
      { name: "Compass", url: "/app/#compass" },
      { name: "Decisions", url: "/app/#decisions" },
    ],
  };
}
