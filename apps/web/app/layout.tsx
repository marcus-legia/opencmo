import type { Metadata } from "next";
import { SpeedInsights } from "@vercel/speed-insights/next";

import "./globals.css";
import "@/styles/design-system.css";
import "@/styles/marketing.css";
import "@/styles/landing.css";
import "@/styles/blog.css";
import "@/styles/app.css";
import "@/styles/cmo.css";

import { ClientErrorReporter } from "@/components/ClientErrorReporter";
import { SITE_DESCRIPTION, SITE_NAME, SITE_URL, blogUrl } from "@/lib/site";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  // Declaring `icons` drops the file-convention ones, so the apple icon is named here too. The .ico is for the crawlers
  // and tools that ask for `/favicon.ico` without reading the page.
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "16x16 32x32 48x48" },
      { url: "/icon.svg", type: "image/svg+xml", sizes: "any" },
    ],
    apple: { url: "/apple-icon.png", sizes: "180x180" },
  },
  title: { default: "Ferreto: All-in-One Sales and Marketing Platform for B2B SaaS", template: "%s · Ferreto" },
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  openGraph: { type: "website", siteName: SITE_NAME, locale: "en_US", url: "/" },
  twitter: { card: "summary_large_image" },
  alternates: { types: { "application/rss+xml": [{ url: blogUrl("/rss.xml"), title: "Ferreto Blog" }] } },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // The /app boot script (rail, theme) sets `data-*` on <html> before React hydrates;
    // suppress the attribute mismatch on this tag only, not its children.
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-screen antialiased">
        {children}
        {/* Real-user Core Web Vitals; only reports on Vercel deployments with Speed Insights enabled. */}
        <SpeedInsights />
        <ClientErrorReporter />
      </body>
    </html>
  );
}
