/**
 * Die Hülle der App wie in den anderen Speicherstadt-Apps: ab md eine Seitenleiste mit den Bereichen, darunter eine
 * Leiste am unteren Rand (Ziele mindestens 44 px). Ein Punkt am Bereich zeigt, wo etwas auf dich wartet.
 */
import { PackageCheck } from "lucide";
import { createEffect, For, Match, onSettled, Show, Switch } from "solid-js";
import { isDemo } from "./api.ts";
import { Icon, type IconNode } from "./components/icon.tsx";
import { goTo, type SectionId, section, sections } from "./navigation.ts";
import { overview, watchOverview } from "./overview.ts";
import { Accounts } from "./pages/Accounts.tsx";
import { Forwarding } from "./pages/Forwarding.tsx";
import { Invoices } from "./pages/Invoices.tsx";
import { Recipes } from "./pages/Recipes.tsx";
import { Settings } from "./pages/Settings.tsx";
import { m } from "./paraglide/messages.js";
import { UpdateLink, watchUpdate } from "./update.tsx";

// i18n-ignore: Produktname
const PRODUCT = "Abgeholt";

/** Braucht der Bereich Aufmerksamkeit? */
const needsAttention = (id: SectionId) =>
  (id === "accounts" && overview().accountsNeedingAttention > 0) ||
  (id === "forwarding" && overview().failedDeliveries > 0);

const AttentionDot = (props: { id: SectionId; class?: string }) => (
  <Show when={needsAttention(props.id)}>
    <span
      class={`size-2 shrink-0 rounded-full bg-warning ${props.class ?? ""}`}
      aria-hidden="true"
    />
    <span class="sr-only">{m.nav_attention()}</span>
  </Show>
);

const Brand = () => (
  <span class="flex items-center gap-2.5">
    <span
      aria-hidden="true"
      class="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground"
    >
      <Icon icon={PackageCheck} size={18} />
    </span>
    <span class="flex min-w-0 flex-col leading-tight">
      <span class="font-semibold text-title" translate="no">
        {PRODUCT}
      </span>
      <span class="text-meta text-muted-foreground">{m.app_subtitle()}</span>
    </span>
  </span>
);

const NavItem = (props: { id: SectionId; name: string; icon: IconNode }) => (
  <button
    type="button"
    onClick={() => goTo(props.id)}
    aria-current={section() === props.id ? "page" : undefined}
    class="flex min-h-9 items-center text-start gap-2.5 rounded-sm px-2.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-foreground aria-[current=page]:bg-accent aria-[current=page]:text-foreground"
  >
    <Icon icon={props.icon} />
    <span class="flex-1">{props.name}</span>
    <AttentionDot id={props.id} />
  </button>
);

const Sidebar = () => (
  <nav
    aria-label={m.nav_sections()}
    class="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col gap-1 border-e border-border bg-muted px-3 py-5 md:flex"
  >
    <div class="px-2 pb-5">
      <Brand />
    </div>
    <For each={sections.filter((b) => b.id !== "settings")}>
      {(b) => <NavItem id={b.id} name={b.name()} icon={b.icon} />}
    </For>
    <div class="mt-auto flex flex-col gap-3 border-t border-border pt-3">
      <NavItem id="settings" name={m.tab_settings()} icon={sections[4].icon} />
      <p class="px-1 text-mini text-muted-foreground tabular-nums" translate="no">
        {PRODUCT} {__APP_VERSION__}
      </p>
      <UpdateLink class="px-1 text-mini" />
    </div>
  </nav>
);

const TabBar = () => (
  <nav
    aria-label={m.nav_sections()}
    class="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-border bg-background pb-[env(safe-area-inset-bottom)] md:hidden"
  >
    <For each={sections}>
      {(b) => (
        <button
          type="button"
          onClick={() => goTo(b.id)}
          aria-current={section() === b.id ? "page" : undefined}
          class="flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 px-0.5 text-mini text-muted-foreground aria-[current=page]:text-foreground"
        >
          <span class="relative">
            <Icon icon={b.icon} size={22} />
            <AttentionDot id={b.id} class="absolute -end-1 -top-0.5 ring-2 ring-background" />
          </span>
          <span class="max-w-full truncate">{b.name()}</span>
        </button>
      )}
    </For>
  </nav>
);

export const App = () => {
  onSettled(watchOverview);
  onSettled(watchUpdate);
  createEffect(
    () => sections.find((b) => b.id === section())?.name(),
    (name) => {
      document.title = `${name} · ${PRODUCT}`;
    },
  );
  let content: HTMLElement | undefined;
  return (
    <div class="flex min-h-dvh">
      <button
        type="button"
        class="sr-only z-50 rounded-md bg-primary px-3 py-2 text-primary-foreground focus:not-sr-only focus:fixed focus:start-3 focus:top-3"
        // Kein Link: der Anker der Adresse gehört der Navigation; der Sprung setzt nur den Fokus
        onClick={() => content?.focus()}
      >
        {m.skip_to_content()}
      </button>
      <Sidebar />
      <div class="flex min-w-0 flex-1 flex-col">
        <Show when={isDemo()}>
          <p class="border-b border-border bg-warning-surface px-4 py-2 text-center text-foreground md:px-8">
            {m.demo_hint()}
          </p>
        </Show>
        <header class="flex h-14 shrink-0 items-center border-b border-border px-4 md:hidden">
          <Brand />
        </header>
        <main
          id="content"
          tabindex={-1}
          ref={(el) => {
            content = el;
          }}
          class="mx-auto flex w-full min-w-0 max-w-6xl flex-1 flex-col gap-6 px-4 pt-6 pb-24 outline-none md:px-8 md:pt-8 md:pb-10"
        >
          <Switch>
            <Match when={section() === "accounts"}>
              <Accounts />
            </Match>
            <Match when={section() === "invoices"}>
              <Invoices />
            </Match>
            <Match when={section() === "forwarding"}>
              <Forwarding />
            </Match>
            <Match when={section() === "recipes"}>
              <Recipes />
            </Match>
            <Match when={section() === "settings"}>
              <Settings />
            </Match>
          </Switch>
        </main>
      </div>
      <TabBar />
    </div>
  );
};
