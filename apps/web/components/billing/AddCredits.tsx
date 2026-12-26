"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";

/** The frame carries this on every page, so the sheet's own code loads on the first press that asks for it. */
const Sheet = dynamic(() => import("./AddCreditsSheet").then((m) => m.AddCreditsSheet), { ssr: false });

export function AddCredits(props: { open: boolean; onClose: () => void; action?: string }) {
  // Kept once opened, so closing still slides it out.
  const [used, setUsed] = useState(props.open);
  useEffect(() => {
    if (props.open) setUsed(true);
  }, [props.open]);
  return used || props.open ? <Sheet {...props} /> : null;
}
