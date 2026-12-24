/** Die leere Seite „Konten“ (#204): der Weg in drei Schritten, Konto, Anmelden, Ziel. */
import { createUniqueId, For } from "solid-js";
import { Button } from "../components/button.tsx";
import { goTo } from "../navigation.ts";
import { m } from "../paraglide/messages.js";

const STEPS = [
  { title: m.account_add, text: m.first_step_account },
  { title: m.sign_in, text: m.first_step_sign_in },
  { title: m.first_step_target_title, text: m.first_step_target },
];

export const AccountsEmpty = () => {
  const titleId = createUniqueId();
  return (
    <section class="flex flex-col gap-4 rounded-lg border border-dashed border-border px-4 py-6 md:px-6">
      <h2 id={titleId} class="font-semibold text-title">
        {m.first_steps_title()}
      </h2>
      <ol aria-labelledby={titleId} class="flex flex-col gap-4">
        <For each={STEPS}>
          {(step, i) => (
            <li class="flex gap-3">
              <span
                aria-hidden="true"
                class="flex size-6 shrink-0 items-center justify-center rounded-full border border-control-border text-meta tabular-nums"
              >
                {i() + 1}
              </span>
              <div class="flex min-w-0 max-w-2xl flex-col gap-0.5">
                <h3 class="font-medium">{step.title()}</h3>
                <p class="text-muted-foreground">{step.text()}</p>
              </div>
            </li>
          )}
        </For>
      </ol>
      <div>
        <Button variant="outline" onClick={() => goTo("forwarding")}>
          {m.first_step_target_link()}
        </Button>
      </div>
    </section>
  );
};
