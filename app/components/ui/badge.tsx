import type { HTMLAttributes } from "react";
import { cn } from "./utils";

type BadgeVariant =
  | "neutral"
  | "brand"
  | "success"
  | "warning"
  | "danger"
  | "info";

type BadgeSize = "sm" | "md";

const variantClass: Record<BadgeVariant, string> = {
  neutral:
    "border-slate-700/80 bg-slate-800/80 text-slate-200 hover:bg-slate-700/80 hover:text-white",
  brand:
    "border-emerald-700/40 bg-emerald-950/40 text-emerald-300 hover:bg-emerald-900/50 hover:text-emerald-200",
  success:
    "border-emerald-700/40 bg-emerald-950/40 text-emerald-300 hover:bg-emerald-900/50 hover:text-emerald-200",
  warning:
    "border-amber-700/40 bg-amber-950/40 text-amber-300 hover:bg-amber-900/50 hover:text-amber-200",
  danger:
    "border-rose-700/40 bg-rose-950/40 text-rose-300 hover:bg-rose-900/50 hover:text-rose-200",
  info:
    "border-cyan-700/40 bg-cyan-950/40 text-cyan-300 hover:bg-cyan-900/50 hover:text-cyan-200",
};

const sizeClass: Record<BadgeSize, string> = {
  sm: "px-2 py-0.5 text-[11px]",
  md: "px-2.5 py-1 text-xs",
};

export type BadgeProps = HTMLAttributes<HTMLSpanElement> & {
  variant?: BadgeVariant;
  size?: BadgeSize;
  withDot?: boolean;
};

export function Badge({
  variant = "neutral",
  size = "sm",
  withDot = true,
  className,
  children,
  ...props
}: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex w-fit items-center gap-1.5 rounded-full border font-bold uppercase leading-none tracking-wider",
        variantClass[variant],
        sizeClass[size],
        className,
      )}
      {...props}
    >
      {withDot && <span className="h-1.5 w-1.5 rounded-full bg-current opacity-70" aria-hidden="true" />}
      {children}
    </span>
  );
}
