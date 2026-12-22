"use client";

import { useState } from "react";

/** The token's contract address with a copy button. */
export function CopyAddress({ symbol, address }: { symbol: string; address: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard can be blocked (insecure origin, permissions); the address stays selectable.
    }
  };
  return (
    <p className="sf-token">
      <span>{symbol} contract</span>
      <code>{address}</code>
      <button type="button" onClick={copy} aria-label={`Copy the ${symbol} contract address`}>{copied ? "Copied" : "Copy"}</button>
    </p>
  );
}
