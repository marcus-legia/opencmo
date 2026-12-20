"use client";

import { useId } from "react";
import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";

import { Input, inputClassName } from "@/components/shadcn/input";
import { Label } from "@/components/shadcn/label";
import { Textarea } from "@/components/shadcn/textarea";
import { cn } from "@/lib/utils";

type Labelled = { label: ReactNode; hint?: ReactNode; error?: ReactNode };

function Wrap({ id, label, hint, error, children }: Labelled & { id: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error ? (
        <span id={`${id}-msg`} className="text-xs text-destructive" role="alert">
          {error}
        </span>
      ) : hint ? (
        <span id={`${id}-msg`} className="text-xs text-muted-foreground">
          {hint}
        </span>
      ) : null}
    </div>
  );
}

function describedBy(id: string, { hint, error }: Omit<Labelled, "label">) {
  return { "aria-invalid": error ? true : undefined, "aria-describedby": hint || error ? `${id}-msg` : undefined };
}

export function Field({ label, hint, error, ...rest }: Labelled & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <Wrap id={id} label={label} hint={hint} error={error}>
      <Input id={id} {...describedBy(id, { hint, error })} {...rest} />
    </Wrap>
  );
}

export function TextareaField({ label, hint, error, ...rest }: Labelled & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const id = useId();
  return (
    <Wrap id={id} label={label} hint={hint} error={error}>
      <Textarea id={id} {...describedBy(id, { hint, error })} {...rest} />
    </Wrap>
  );
}

/** A native select, drawn as shadcn's input: it keeps the platform's own picker on a phone. */
export function SelectField({ label, hint, error, children, className, ...rest }: Labelled & SelectHTMLAttributes<HTMLSelectElement>) {
  const id = useId();
  return (
    <Wrap id={id} label={label} hint={hint} error={error}>
      <select id={id} className={cn(inputClassName, className)} {...describedBy(id, { hint, error })} {...rest}>
        {children}
      </select>
    </Wrap>
  );
}
