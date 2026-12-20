"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";

import { tourAllows } from "@/lib/paywall";

/**
 * A founder without a plan who has not finished the setup tour (owner, 2026-11-30): only Setup opens; any other page
 * sends them back to it. The layout decides who is on the tour; the path is only known here.
 */
export function TourGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const params = useSearchParams();
  const allowed = tourAllows(pathname);
  // The landing's `?site=` goes along, so Setup still starts reading it at once.
  const site = params.get("site");

  useEffect(() => {
    if (!allowed) router.replace(site ? `/app/setup?site=${encodeURIComponent(site)}` : "/app/setup");
  }, [allowed, router, site]);

  return allowed ? <>{children}</> : <p className="text-[12.5px] text-subtle" style={{ padding: "48px 24px" }}>Taking you to setup…</p>;
}
