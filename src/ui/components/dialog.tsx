import type { JSX } from "@solidjs/web";
import { X } from "lucide";
import { createEffect, createUniqueId, onCleanup, onSettled, Show } from "solid-js";
import { Button } from "./button.tsx";
import { cn } from "./cn.ts";
import { Icon } from "./icon.tsx";

export type DialogProps = {
  open: boolean;
  title: string;
  /** wide: für Vorschau und Protokoll */
  width?: "narrow" | "wide";
  onClose: () => void;
  children: JSX.Element;
  /** Buttons at the foot, the main action last */
  actions?: JSX.Element;
  /** Name of a close button at the top. It takes the first focus: from inside a PDF, Esc would not reach the dialog */
  closeLabel?: string;
};

/**
 * What had the focus when a dialog opened. Between the removal of a dialog and the next task, <body>
 * stands for it: a dialog opened in its place (a form chosen from a list) takes over its opener.
 */
const openers = new WeakMap<Element, Element>();

const rememberOpener = (dialog: Element) => {
  const active = document.activeElement ?? document.body;
  openers.set(dialog, active === document.body ? (openers.get(active) ?? active) : active);
};

/**
 * Focus back to where the dialog was opened from. The browser does that on close(), but not when the
 * dialog is simply removed ("Cancel" takes it out of the page).
 */
const restoreFocusAfterRemoval = (dialog: Element) => {
  const opener = openers.get(dialog);
  if (!opener) return;
  openers.set(document.body, opener);
  setTimeout(() => {
    openers.delete(document.body);
    if (document.activeElement === document.body && opener.isConnected)
      (opener as HTMLElement).focus();
  });
};

/**
 * A dialog taken out of the page and put back (an error boundary does that) is still `open`, but no longer modal:
 * open it as a modal again. Removing the attribute fires no `close` event, unlike close().
 */
const keepModal = (dialog: HTMLDialogElement) => {
  const observer = new MutationObserver(() => {
    if (!dialog.isConnected || !dialog.open || dialog.matches(":modal")) return;
    dialog.removeAttribute("open");
    dialog.showModal();
  });
  observer.observe(document.body, { childList: true, subtree: true });
  return () => observer.disconnect();
};

/**
 * A modal on the native <dialog> with showModal(): the browser traps focus, closes on Esc and puts
 * focus back (DESIGN.md, "Komponenten"). A click on the backdrop closes it too, but only one that
 * also began there: a text selection dragged out of the dialog ends in a click on it as well.
 */
export const Dialog = (props: DialogProps) => {
  const id = createUniqueId();
  let element: HTMLDialogElement | undefined;
  let pressedOnBackdrop = false;
  createEffect(
    () => props.open,
    (open) => {
      if (!element) return;
      if (open && !element.open) {
        rememberOpener(element);
        element.showModal();
      }
      if (!open && element.open) element.close();
    },
  );
  onSettled(() => element && keepModal(element));
  onCleanup(() => {
    if (element) restoreFocusAfterRemoval(element);
  });
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the click is on the backdrop; Esc, its keyboard twin, is the browser's own
    <dialog
      ref={(el) => {
        element = el;
      }}
      aria-labelledby={id}
      onClose={() => props.onClose()}
      onPointerDown={(event) => {
        pressedOnBackdrop = event.target === element;
      }}
      onClick={(event) => {
        if (pressedOnBackdrop && event.target === element) element?.close();
        pressedOnBackdrop = false;
      }}
      class={cn(
        "m-auto max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain rounded-lg border border-border bg-background p-0 text-foreground shadow-xl backdrop:bg-black/40",
        props.width === "wide"
          ? "w-[min(60rem,calc(100vw-2rem))]"
          : "w-[min(32rem,calc(100vw-2rem))]",
      )}
    >
      <div class="flex flex-col gap-4 p-5">
        <div class="flex items-start justify-between gap-4">
          <h2 id={id} class="min-w-0 break-words font-semibold text-title">
            {props.title}
          </h2>
          <Show when={props.closeLabel}>
            {(label) => (
              <Button
                size="sm"
                variant="icon"
                class="-my-1.5 shrink-0"
                aria-label={label()}
                title={label()}
                onClick={() => element?.close()}
              >
                <Icon icon={X} />
              </Button>
            )}
          </Show>
        </div>
        <div>{props.children}</div>
        <Show when={props.actions}>
          <div class="flex flex-wrap justify-end gap-2">{props.actions}</div>
        </Show>
      </div>
    </dialog>
  );
};
