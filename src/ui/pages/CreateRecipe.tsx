/** Rezept erstellen mit dem eigenen Agenten: Portal eingeben, Auftrag kopieren, Schritte. */
import type { JSX } from "@solidjs/web";
import { createSignal } from "solid-js";
import { Button } from "../components/button.tsx";
import { Dialog } from "../components/dialog.tsx";
import { Input } from "../components/input.tsx";
import { goTo } from "../navigation.ts";
import { m } from "../paraglide/messages.js";
import { CopyField } from "./Shared.tsx";
export const CreateRecipe = (props: { portal: string; onClose: () => void }) => {
  const [portal, setPortal] = createSignal(props.portal);
  const [copied, setCopied] = createSignal(false);
  const task = () => m.create_task({ portal: portal().trim() || m.create_portal_empty() });
  return (
    <Dialog
      open
      title={m.create_title()}
      onClose={props.onClose}
      actions={
        <Button variant="outline" onClick={props.onClose}>
          {m.close()}
        </Button>
      }
    >
      <ol class="flex flex-col gap-5">
        <Step number={1}>
          <span>{m.create_step_1()}</span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              props.onClose();
              goTo("settings", "ai");
            }}
          >
            {m.create_access()}
          </Button>
        </Step>
        <Step number={2}>
          <Input
            class="w-full"
            label={m.create_portal()}
            hint={m.create_portal_hint()}
            value={portal()}
            spellcheck="false"
            autocapitalize="off"
            onInput={(e) => {
              setPortal(e.currentTarget.value);
              setCopied(false);
            }}
          />
          <CopyField
            label={m.create_step_2()}
            text={task()}
            prose
            copied={copied()}
            onCopy={() => void navigator.clipboard.writeText(task()).then(() => setCopied(true))}
          />
        </Step>
        <Step number={3}>{m.create_step_3()}</Step>
        <Step number={4}>{m.create_step_4()}</Step>
      </ol>
    </Dialog>
  );
};

const Step = (props: { number: number; children: JSX.Element }) => (
  <li class="flex gap-3">
    <span
      aria-hidden="true"
      class="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent font-semibold text-meta tabular-nums"
    >
      {props.number}
    </span>
    <div class="flex min-w-0 flex-1 flex-col items-start gap-3 pt-0.5">{props.children}</div>
  </li>
);
