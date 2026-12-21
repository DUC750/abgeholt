/**
 * Die Frage am Konto nach seinem ersten Abruf (#84): „N Rechnungen von <Konto> abgeholt. An <Ziele> senden?“ mit
 * „Senden“ und „Nicht senden, nur künftige“. Beide Knöpfe sind gleich gewichtet: Keine Antwort ist die Vorgabe.
 */
import type { Account } from "../api.ts";
import { Button } from "../components/button.tsx";
import { m } from "../paraglide/messages.js";
import { getLocale } from "../paraglide/runtime.js";

type Question = NonNullable<Account["heldInvoices"]>;

/** „„A“, „B“ und „C““: Namen in Anführungszeichen, als Liste der Sprache der Oberfläche */
const targetList = (names: string[]) =>
  new Intl.ListFormat(getLocale(), { type: "conjunction" }).format(
    names.map((name) => m.quoted({ name })),
  );

export const HeldInvoices = (props: {
  account: Account;
  question: Question;
  disabled: boolean;
  onAnswer: (send: boolean) => void;
}) => {
  const id = () => `held-${props.account.id}`;
  return (
    <div class="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md bg-warning-surface px-3 py-2 @md:col-span-full">
      <p id={id()} class="min-w-0 flex-1 basis-64 break-words">
        {m.held_question({
          count: props.question.count,
          name: props.account.name,
          targets: targetList(props.question.targets.map((t) => t.name)),
        })}
      </p>
      <div class="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          aria-describedby={id()}
          disabled={props.disabled}
          onClick={() => props.onAnswer(true)}
        >
          {m.held_send()}
        </Button>
        <Button
          size="sm"
          variant="outline"
          aria-describedby={id()}
          disabled={props.disabled}
          onClick={() => props.onAnswer(false)}
        >
          {m.held_keep()}
        </Button>
      </div>
    </div>
  );
};
