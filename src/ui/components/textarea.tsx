import type { JSX } from "@solidjs/web";
import { createUniqueId, omit, Show } from "solid-js";
import { cn } from "./cn.ts";

export type TextareaProps = Omit<
  JSX.TextareaHTMLAttributes<HTMLTextAreaElement>,
  "class" | "id" | "value"
> & {
  label: string;
  hint?: string;
  value?: string;
  class?: string;
};

/** Mehrzeiliges Feld wie Input: Beschriftung, Hinweis per aria-describedby; in Mono für Header und Parameter */
export const Textarea = (props: TextareaProps) => {
  const id = createUniqueId();
  const rest = omit(props, "label", "hint", "class", "value");
  return (
    <div class={cn("flex flex-col gap-1.5", props.class)}>
      <label for={id} class="font-medium">
        {props.label}
      </label>
      <textarea
        id={id}
        aria-describedby={props.hint ? `${id}-hint` : undefined}
        spellcheck="false"
        autocapitalize="off"
        class="min-w-0 rounded-md border border-control-border bg-background px-3 py-2 font-mono text-meta outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-foreground"
        {...rest}
      >
        {props.value ?? ""}
      </textarea>
      <Show when={props.hint}>
        <p id={`${id}-hint`} class="text-meta text-muted-foreground">
          {props.hint}
        </p>
      </Show>
    </div>
  );
};
