import type { JSX } from "@solidjs/web";
import { Check } from "lucide";
import { Show } from "solid-js";
import { Icon } from "./icon.tsx";
import { variants } from "./variants.ts";

const badgeClasses = variants({
  base: "inline-flex items-center gap-1 whitespace-nowrap rounded-sm py-0.5 text-meta font-medium",
  variants: {
    tone: {
      neutral: "bg-accent px-1.5 text-foreground",
      success: "text-muted-foreground",
      warning: "bg-warning-surface px-1.5 text-warning",
      danger: "bg-danger-surface px-1.5 text-danger",
    },
  },
  defaults: { tone: "neutral" },
});

export type BadgeProps = {
  tone?: "neutral" | "success" | "warning" | "danger";
  children: JSX.Element;
};

/**
 * A short state; the color is never the only sign, the text says it too (DESIGN.md, "Farben"). Success is the normal
 * case and stays quiet: a check mark without a surface, so that warnings and errors stand out.
 */
export const Badge = (props: BadgeProps) => (
  <span class={badgeClasses({ tone: props.tone ?? "neutral" })}>
    <Show when={props.tone === "success"}>
      <Icon icon={Check} size={14} class="text-success" />
    </Show>
    {props.children}
  </span>
);
