/** Versand mit dem Zugang des Postfachs: die übernommene Anmeldung und die Bestätigung für einen neuen Server */
import { Input } from "../components/input.tsx";
import { m } from "../paraglide/messages.js";

/**
 * Die aus dem Postfach übernommene Anmeldung, nicht bearbeitbar; das Passwort nur als „übernommen“, ein mit Microsoft
 * verbundenes Konto als „mit Microsoft verbunden“
 */
export const MailboxLogin = (props: { user: string; microsoft: boolean }) => (
  <div class="flex flex-col gap-2 rounded-lg border border-border bg-muted px-4 py-3">
    <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
      <dt class="text-muted-foreground">{m.mailbox_user()}</dt>
      <dd class="truncate font-mono text-meta leading-5" translate="no">
        {props.user}
      </dd>
      <dt class="text-muted-foreground">
        {props.microsoft ? m.smtp_mailbox_login() : m.mailbox_password()}
      </dt>
      <dd>{props.microsoft ? m.smtp_mailbox_microsoft() : m.smtp_mailbox_password()}</dd>
    </dl>
    <p class="text-meta text-muted-foreground">
      {props.microsoft ? m.smtp_mailbox_microsoft_hint() : m.smtp_mailbox_user()}{" "}
      <a href="#settings/fetching" class="text-foreground underline underline-offset-4">
        {m.smtp_mailbox_change()}
      </a>
    </p>
  </div>
);

/** Ein frei eingetragener neuer Server bekäme das Passwort des Postfachs: die Person gibt es noch einmal ein */
export const ConfirmPassword = () => (
  <Input
    label={m.smtp_confirm_password()}
    name="password"
    type="password"
    autocomplete="off"
    required
    hint={m.smtp_confirm_password_hint()}
  />
);
