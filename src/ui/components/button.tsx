import type { JSX } from "@solidjs/web";
import { omit } from "solid-js";
import { cn } from "./cn.ts";
import { variants } from "./variants.ts";

/** Klassen eines Knopfs, auch für Links, die wie ein Knopf aussehen (Herunterladen) */
export const buttonClasses = variants({
  base: "inline-flex items-center justify-center gap-2 rounded-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground disabled:pointer-events-none disabled:opacity-50 aria-disabled:cursor-default aria-disabled:opacity-50",
  variants: {
    variant: {
      primary: "bg-primary text-primary-foreground hover:opacity-90",
      outline: "border border-control-border bg-background hover:bg-accent",
      /** The step an account or a delivery waits for (DESIGN.md, "Komponenten") */
      attention: "border border-warning bg-warning-surface text-warning hover:opacity-80",
      danger: "border border-control-border bg-background text-danger hover:bg-accent",
      ghost: "hover:bg-accent",
      icon: "hover:bg-accent",
    },
    size: {
      sm: "h-8 px-3 text-meta max-md:h-11 max-md:px-4",
      md: "h-9 px-4 max-md:h-11",
      lg: "h-11 px-5 text-title",
    },
  },
  defaults: { variant: "primary", size: "md" },
});

const ICON_SIZES = {
  sm: "size-8 max-md:size-11",
  md: "size-9 max-md:size-11",
  lg: "size-11",
} as const;

type BaseProps = Omit<JSX.ButtonHTMLAttributes<HTMLButtonElement>, "class" | "onClick"> & {
  size?: "sm" | "md" | "lg";
  class?: string;
  /** Locked while an action runs: like `disabled`, but the button keeps the keyboard focus */
  locked?: boolean;
  onClick?: (event: MouseEvent & { currentTarget: HTMLButtonElement }) => void;
};

/** An icon button has no text of its own, so it must carry a name (DESIGN.md, "Komponenten") */
export type ButtonProps =
  | (BaseProps & { variant?: "primary" | "outline" | "ghost" | "danger" | "attention" })
  | (BaseProps & { variant: "icon"; "aria-label": string });

/** One main action per view is `primary`; everything else `outline`, `ghost` or `icon` */
export const Button = (props: ButtonProps) => {
  const rest = omit(props, "variant", "size", "class", "type", "locked", "onClick");
  return (
    <button
      type={props.type ?? "button"}
      class={cn(
        buttonClasses({ variant: props.variant ?? "primary", size: props.size ?? "md" }),
        // cn() does not merge classes: px-0 must win over the padding of the size, or the icon shrinks
        props.variant === "icon" && cn(ICON_SIZES[props.size ?? "md"], "px-0!"),
        props.class,
      )}
      {...rest}
      aria-disabled={props.locked ? "true" : undefined}
      onClick={(event) => {
        if (props.locked) event.preventDefault();
        else props.onClick?.(event);
      }}
    />
  );
};
