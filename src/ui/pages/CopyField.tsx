/** Text zum Kopieren (Token, Befehl, Auftrag) und das Kopieren selbst. */
import { Copy } from "lucide";
import { createSignal, Show } from "solid-js";
import { Button } from "../components/button.tsx";
import { Icon } from "../components/icon.tsx";
import { m } from "../paraglide/messages.js";

/**
 * In die Zwischenablage kopieren. „Kopiert“ gilt erst, wenn sie den Text angenommen hat; ohne sicheren Kontext (http
 * über das Netz) fehlt sie ganz, dann steht in `error`, dass es nicht geht.
 */
export function createCopy() {
  const [copied, setCopied] = createSignal<string | null>(null);
  const [failed, setFailed] = createSignal(false);
  // async: Auch das fehlende navigator.clipboard wird so zur Absage
  const write = async (text: string) => navigator.clipboard.writeText(text);
  return {
    copied: (text: string) => copied() === text,
    error: () => (failed() ? m.copy_failed() : null),
    copy: (text: string) => {
      setFailed(false);
      void write(text).then(
        () => setCopied(text),
        () => {
          setCopied(null);
          setFailed(true);
        },
      );
    },
  };
}

/** Der Text mit Knopf daneben */
export const CopyField = (props: {
  label: string;
  text: string;
  /** Satz statt Token oder Befehl: normale Schrift, Umbruch zwischen Wörtern */
  prose?: boolean;
  copied: boolean;
  onCopy: () => void;
}) => (
  <div class="flex w-full flex-col gap-1.5">
    <span class="font-medium">{props.label}</span>
    <div class="flex items-start gap-2">
      <Show
        when={props.prose}
        fallback={
          <code
            class="min-w-0 flex-1 break-all rounded-md bg-muted px-3 py-2 font-mono text-meta"
            translate="no"
          >
            {props.text}
          </code>
        }
      >
        <p class="min-w-0 flex-1 rounded-md bg-muted px-3 py-2">{props.text}</p>
      </Show>
      <Button
        size="sm"
        variant="icon"
        aria-label={props.copied ? m.copied() : m.copy()}
        title={props.copied ? m.copied() : m.copy()}
        onClick={props.onCopy}
      >
        <Icon icon={Copy} />
      </Button>
    </div>
  </div>
);
