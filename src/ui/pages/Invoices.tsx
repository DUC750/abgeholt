import { Search } from "lucide";
import { createMemo, createSignal, For, Show } from "solid-js";
import { type Account, api, formatMonth, INVOICE_LIMIT, type Invoice } from "../api.ts";
import { Button } from "../components/button.tsx";
import { Icon } from "../components/icon.tsx";
import { Input } from "../components/input.tsx";
import { Select } from "../components/select.tsx";
import {
  type DocumentKindOption,
  documentKindFilterOptions,
  documentKindLabel,
} from "../document-kinds.ts";
import { byMonth, totals } from "../invoice-list.ts";
import { goTo } from "../navigation.ts";
import { m } from "../paraglide/messages.js";
import { createRecipes } from "../recipes.ts";
import { isWide } from "../wide.ts";
import { InvoiceCards, InvoicePreview, InvoiceTable } from "./InvoiceViews.tsx";
import { Empty, LoadingArea, LoadingText, PageHeader } from "./Shared.tsx";

/** So viele Zeilen auf einmal; „Mehr anzeigen“ holt die nächsten */
const PAGE_SIZE = 100;

const InvoiceFilters = (props: {
  query: string;
  account: string;
  month: string;
  kind: string;
  accounts: Account[];
  months: string[];
  kinds: DocumentKindOption[];
  onQuery: (value: string) => void;
  onAccount: (value: string) => void;
  onMonth: (value: string) => void;
  onKind: (value: string) => void;
}) => (
  <div class="grid grid-cols-2 gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)]">
    <div class="relative max-md:col-span-full">
      <Input
        label={m.search()}
        type="search"
        placeholder={m.search_placeholder()}
        spellcheck="false"
        autocapitalize="off"
        class="[&_input]:ps-9"
        value={props.query}
        onInput={(e) => props.onQuery(e.currentTarget.value)}
      />
      <Icon
        icon={Search}
        class="pointer-events-none absolute start-3 bottom-2.5 text-muted-foreground max-md:bottom-3.5"
      />
    </div>
    <Select label={m.column_account()} onChange={(e) => props.onAccount(e.currentTarget.value)}>
      <option value="">{m.all_accounts()}</option>
      <For each={props.accounts}>{(a) => <option value={a.id}>{a.name}</option>}</For>
    </Select>
    <Select label={m.month()} onChange={(e) => props.onMonth(e.currentTarget.value)}>
      <option value="">{m.all_months()}</option>
      <For each={props.months}>{(mo) => <option value={mo}>{formatMonth(mo)}</option>}</For>
    </Select>
    <Select label={m.document_kind()} onChange={(e) => props.onKind(e.currentTarget.value)}>
      <option value="">{m.all_kinds()}</option>
      <For each={props.kinds}>{(option) => <option value={option.id}>{option.label}</option>}</For>
    </Select>
  </div>
);

function filterInvoices(
  list: Invoice[],
  filter: {
    query: string;
    account: string;
    month: string;
    kind: string;
    nameOf: (accountId: string | null) => string;
  },
) {
  const q = filter.query.trim().toLowerCase();
  return list.filter(
    (i) =>
      (!filter.account || i.accountId === filter.account) &&
      (!filter.month || i.date.startsWith(filter.month)) &&
      (!filter.kind || i.documentKind === filter.kind) &&
      (!q ||
        [i.invoiceId, i.title ?? "", filter.nameOf(i.accountId)].some((t) =>
          t.toLowerCase().includes(q),
        )),
  );
}

const InvoiceResults = (props: {
  months: ReturnType<typeof byMonth<Invoice>>;
  nameOf: (accountId: string | null) => string;
  kindLabel: (kind: string) => string;
  selected: Invoice | null;
  onSelect: (invoice: Invoice) => void;
  total: number;
  shown: number;
  onShowMore: () => void;
}) => (
  <Show when={props.total > 0} fallback={<Empty>{m.no_matches()}</Empty>}>
    <Show
      when={isWide()}
      fallback={
        <InvoiceCards
          months={props.months}
          nameOf={props.nameOf}
          kindLabel={props.kindLabel}
          onSelect={props.onSelect}
        />
      }
    >
      <InvoiceTable
        months={props.months}
        nameOf={props.nameOf}
        kindLabel={props.kindLabel}
        selected={props.selected}
        onSelect={props.onSelect}
      />
    </Show>
    <Show when={props.total > props.shown}>
      <Button variant="outline" class="self-center" onClick={props.onShowMore}>
        {m.show_more({ count: Math.min(PAGE_SIZE, props.total - props.shown) })}
      </Button>
    </Show>
  </Show>
);

export const Invoices = () => {
  const invoices = createMemo(() => api.invoices());
  const accounts = createMemo(() => api.accounts());
  const recipes = createRecipes();
  const [selected, setSelected] = createSignal<Invoice | null>(null);
  const [query, setQuery] = createSignal("");
  const [account, setAccount] = createSignal("");
  const [month, setMonth] = createSignal("");
  const [kind, setKind] = createSignal("");
  const [shown, setShown] = createSignal(PAGE_SIZE);

  const nameOf = (id: string | null) => accounts().find((a) => a.id === id)?.name ?? "";
  const kindLabel = (id: string) => documentKindLabel(id, recipes());
  const monthChoices = createMemo(() => [
    ...new Set(invoices().data.map((i) => i.date.slice(0, 7))),
  ]);
  const kindChoices = createMemo(() =>
    documentKindFilterOptions(
      invoices().data.map((i) => i.documentKind),
      recipes(),
    ),
  );
  const matches = createMemo(() =>
    filterInvoices(invoices().data, {
      query: query(),
      account: account(),
      month: month(),
      kind: kind(),
      nameOf,
    }),
  );
  /** Der älteste geladene Monat, wenn es mehr Rechnungen gibt als geladen: Seine Summe wäre zu klein */
  const incomplete = () =>
    invoices().total > INVOICE_LIMIT ? invoices().data.at(-1)?.date.slice(0, 7) : undefined;
  const months = createMemo(() => byMonth(matches(), shown(), incomplete()));
  const applyFilter = (setter: (value: string) => void, value: string) => {
    setter(value);
    setShown(PAGE_SIZE);
  };

  return (
    <>
      <PageHeader title={m.invoices_title()} description={m.invoices_intro()} />
      <LoadingArea fallback={<LoadingText />}>
        <Show
          when={invoices().data.length > 0}
          fallback={
            <Empty>
              {m.invoices_empty()}{" "}
              <button
                type="button"
                class="font-medium text-foreground underline underline-offset-2"
                onClick={() => goTo("accounts")}
              >
                {m.go_to_accounts()}
              </button>
            </Empty>
          }
        >
          <div class="flex flex-col gap-4">
            <InvoiceFilters
              query={query()}
              account={account()}
              month={month()}
              kind={kind()}
              accounts={accounts()}
              months={monthChoices()}
              kinds={kindChoices()}
              onQuery={(value) => applyFilter(setQuery, value)}
              onAccount={(value) => applyFilter(setAccount, value)}
              onMonth={(value) => applyFilter(setMonth, value)}
              onKind={(value) => applyFilter(setKind, value)}
            />
            <p class="text-muted-foreground tabular-nums" aria-live="polite">
              {m.invoices_count({ count: matches().length })}
              <Show when={totals(matches())}>{(s) => ` · ${s()}`}</Show>
              <Show when={invoices().total > INVOICE_LIMIT}>
                {` · ${m.invoices_newest({ count: INVOICE_LIMIT })}`}
              </Show>
            </p>
            <InvoiceResults
              months={months()}
              nameOf={nameOf}
              kindLabel={kindLabel}
              selected={selected()}
              onSelect={(invoice) => setSelected(invoice)}
              total={matches().length}
              shown={shown()}
              onShowMore={() => setShown((n) => n + PAGE_SIZE)}
            />
          </div>
        </Show>
      </LoadingArea>
      <Show when={selected()}>
        {(invoice) => (
          <InvoicePreview
            invoice={invoice()}
            kindLabel={kindLabel}
            onClose={() => setSelected(null)}
          />
        )}
      </Show>
    </>
  );
};
