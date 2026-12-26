import type { MetadataRoute } from "next";

/**
 * The web app manifest (P6 C1): on iPhone and iPad, push reaches only a site added to the Home Screen and opened from
 * there, which needs a manifest with `display: standalone`. It opens the queue.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Ferreto",
    short_name: "Ferreto",
    start_url: "/app",
    scope: "/",
    display: "standalone",
    background_color: "#f3f3ee",
    theme_color: "#2b2723",
    icons: [
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml" },
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
