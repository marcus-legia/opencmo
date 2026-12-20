import Link from "next/link";
import type { ButtonHTMLAttributes, ReactNode } from "react";

import { Button as ShadcnButton, buttonVariants } from "@/components/shadcn/button";
import { cn } from "@/lib/utils";

export type ButtonVariant = "primary" | "secondary" | "quiet" | "danger" | "on-dark";

type Common = { variant?: ButtonVariant; compact?: boolean; icon?: boolean; className?: string; children: ReactNode };

/** The kit's names for shadcn's variants, kept so call sites read the same. */
const VARIANT = { primary: "default", secondary: "outline", quiet: "ghost", danger: "destructive", "on-dark": "secondary" } as const;

function shadcnProps({ variant = "secondary", compact, icon }: Omit<Common, "children" | "className">) {
  const size = icon ? (compact ? "icon-sm" : "icon") : compact ? "sm" : "default";
  return { variant: VARIANT[variant], size } as const;
}

export function Button({ variant, compact, icon, type = "button", ...rest }: Common & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <ShadcnButton type={type} {...shadcnProps({ variant, compact, icon })} {...rest} />;
}

/** A link styled as a button: navigation stays a real `<a>`. */
export function ButtonLink({ variant, compact, icon, className, href, ...rest }: Common & { href: string; target?: string; rel?: string; "aria-label"?: string }) {
  const props = shadcnProps({ variant, compact, icon });
  return <Link href={href} data-slot="button" data-variant={props.variant} className={cn(buttonVariants(props), className)} {...rest} />;
}
