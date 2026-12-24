/** Rückfrage vor dem Verwerfen offener Zustellungen in den Ziel-Dialogen. */
import { Show } from "solid-js";
import { type Discard, discardText } from "./discard-text.ts";
import { ConfirmDialog } from "./pages/Shared.tsx";
import { m } from "./paraglide/messages.js";

export const DiscardConfirmDialog = (props: {
  pending: { body: Record<string, unknown>; discard: Discard } | null;
  targetName: string;
  onCancel: () => void;
  onConfirm: () => Promise<unknown>;
}) => (
  <Show when={props.pending}>
    {(pending) => (
      <ConfirmDialog
        title={m.target_accounts_discard_title()}
        text={discardText(pending().discard, props.targetName)}
        confirmLabel={m.target_accounts_discard_confirm()}
        onCancel={props.onCancel}
        onConfirm={props.onConfirm}
      />
    )}
  </Show>
);
