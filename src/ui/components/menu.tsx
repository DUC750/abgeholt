import type { JSX } from "@solidjs/web";
import { Ellipsis } from "lucide";
import { createUniqueId } from "solid-js";
import { Button } from "./button.tsx";
import { Icon, type IconNode } from "./icon.tsx";

/** Below this distance to the lower edge the menu opens upwards */
const SPACE_BELOW = 240;

/** Puts the panel at the button: end edges aligned, below it, or above when there is no room */
const place = (panel: HTMLElement, trigger: HTMLElement) => {
  const box = trigger.getBoundingClientRect();
  const { clientWidth, clientHeight } = document.documentElement;
  const below = clientHeight - box.bottom > SPACE_BELOW;
  panel.style.right = `${clientWidth - box.right}px`;
  panel.style.top = below ? `${box.bottom + 4}px` : "auto";
  panel.style.bottom = below ? "auto" : `${clientHeight - box.top + 4}px`;
};

/**
 * Rarely needed actions behind one button, on the native Popover API: the browser closes it on Esc or a click
 * elsewhere and gives the focus back to the button. Scrolling closes it too, because it stands still.
 */
export const Menu = (props: { label: string; children: JSX.Element }) => {
  const id = createUniqueId();
  return (
    <>
      <Button
        size="sm"
        variant="icon"
        aria-label={props.label}
        title={props.label}
        popovertarget={id}
        onClick={(event) => {
          const panel = document.getElementById(id);
          if (panel) place(panel, event.currentTarget);
        }}
      >
        <Icon icon={Ellipsis} />
      </Button>
      <div
        id={id}
        popover="auto"
        class="fixed inset-auto m-0 min-w-48 rounded-md border border-border bg-background p-1 text-foreground shadow-lg"
        onToggle={(event) => {
          if (event.newState !== "open") return;
          const panel = event.currentTarget;
          addEventListener("scroll", () => panel.hidePopover(), { once: true, capture: true });
        }}
      >
        {props.children}
      </div>
    </>
  );
};

/** An entry of the menu; it closes the menu first, so a dialog gives the focus back to the menu button */
export const MenuItem = (props: {
  icon: IconNode;
  /** Full name for screen readers, beginning with the visible text's meaning */
  label?: string;
  disabled?: boolean;
  onSelect: () => void;
  children: JSX.Element;
}) => (
  <button
    type="button"
    aria-label={props.label}
    disabled={props.disabled}
    class="flex min-h-9 w-full items-center gap-2.5 rounded-sm px-2.5 text-start hover:bg-accent disabled:pointer-events-none disabled:opacity-50 max-md:min-h-11"
    onClick={(event) => {
      event.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover();
      props.onSelect();
    }}
  >
    <Icon icon={props.icon} class="text-muted-foreground" />
    {props.children}
  </button>
);
