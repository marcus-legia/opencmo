"use client";

import { useId } from "react";
import type { ReactNode } from "react";

import { Switch } from "@/components/shadcn/switch";

/** shadcn's Switch with its label beside it. */
export function Toggle({
  checked,
  onChange,
  children,
  disabled,
  title,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
  disabled?: boolean;
  /** Why it is disabled, when it is. */
  title?: string;
}) {
  const id = useId();
  return (
    <span className="inline-flex min-h-8 items-center gap-2 text-sm" title={title}>
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
      <label htmlFor={id} className="cursor-pointer peer-disabled:cursor-not-allowed peer-disabled:opacity-50">
        {children}
      </label>
    </span>
  );
}
