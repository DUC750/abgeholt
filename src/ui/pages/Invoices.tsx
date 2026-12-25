import { Download, Search } from "lucide";
import { createDeferred, createMemo, createSignal, For, Show } from "solid-js";
import {
  type Account,
  api,
  downloadExport,
  formatMonth,
  type Invoice,
  type InvoiceFilter,
  type InvoiceList,
  isDemo,
} from "../api.ts";
import { Button } from "../components/button.tsx";
import { Icon } from "../components/icon.tsx";
import { Input } from "../components/input.tsx";
import { Select } from "../components/select.tsx";
import {
  type DocumentKindOption,
  documentKindFilterOptions,
  documentKindLabel,
} from "../document-kinds.ts";
import { errorText } from "../errors.ts";
import { byMonth, periodRange, totals } from "../invoice-list.ts";
import { goTo } from "../navigation.ts";
import { m } from "../paraglide/messages.js";
import { createRecipes } from "../recipes.ts";
import { isWide } from "../wide.ts";
import { InvoiceCards, InvoicePreview, InvoiceTable } from "./InvoiceViews.tsx";
import {
  Empty,
  ErrorMessage,
  LoadingArea,
  LoadingText,
  PageHeader,
  StatusMessage,
} from "./Shared.tsx";

/** So viele Zeilen auf einmal; „Mehr anzeigen“ holt die nächsten */
const PAGE_SIZE = 100;

/** Zeitraum: alle, ein Jahr, ein Monat oder von Hand mit Von und Bis */
const PeriodSelect = (props: {
  value: string;
  months: string[];
  onChange: (value: string) => void;
}) => (
  <Select label={m.period()} onChange={(e) => props.onChange(e.currentTarget.value)}>
    <option value="">{m.all_time()}</option>
    <optgroup label={m.years()}>
      <For each={[...new Set(props.months.map((month) => month.slice(0, 4)))]}>
        {(year) => (
          <option value={year} selected={year === props.value}>
            {year}
          </option>
        )}
      </For>
    </optgroup>
    <optgroup label={m.months()}>
      <For each={props.months}>
        {(mo) => (
          <option value={mo} selected={mo === props.value}>
            {formatMonth(mo)}
          </option>
        )}
      </For>
    </optgroup>
    <option value="custom" selected={props.value === "custom"}>
      {m.custom_period()}
    </option>
  </Select>
);

const InvoiceFilters = (props: {
  query: string;
  account: string;
  period: string;
  kind: string;
  from: string;
  to: string;
  accounts: Account[];
  months: string[];
  kinds: DocumentKindOption[];
  onQuery: (value: string) => void;
  onAccount: (value: string) => void;
  onPeriod: (value: string) => void;
  onFrom: (value: string) => void;
  onTo: (value: string) => void;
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
      <For each={props.accounts}>
        {(a) => (
          <option value={a.id} selected={a.id === props.account}>
            {a.name}
          </option>
        )}
      </For>
    </Select>
    <PeriodSelect value={props.period} months={props.months} onChange={props.onPeriod} />
    <Select label={m.document_kind()} onChange={(e) => props.onKind(e.currentTarget.value)}>
      <option value="">{m.all_kinds()}</option>
      <For each={props.kinds}>
        {(option) => (
          <option value={option.id} selected={option.id === props.kind}>
            {option.label}
          </option>
        )}
      </For>
    </Select>
    <Show when={props.period === "custom"}>
      <div class="col-span-full grid grid-cols-2 gap-3 sm:max-w-md">
        <Input
          label={m.date_from()}
          type="date"
          value={props.from}
          onInput={(e) => props.onFrom(e.currentTarget.value)}
        />
        <Input
          label={m.date_to()}
          type="date"
          value={props.to}
          onInput={(e) => props.onTo(e.currentTarget.value)}
        />
      </div>
    </Show>
  </div>
);

/** Zustand der Filter und die Anfrage an den Server, die daraus folgt */
function createFilter() {
  const [query, setQuery] = createSignal("");
  const [account, setAccount] = createSignal("");
  const [period, setPeriod] = createSignal("");
  const [from, setFrom] = createSignal("");
  const [to, setTo] = createSignal("");
  const [kind, setKind] = createSignal("");
  const [shown, setShown] = createSignal(PAGE_SIZE);

  const request = createMemo(
    (): InvoiceFilter => ({
      ...(query().trim() && { q: query().trim() }),
      ...(account() && { accountId: account() }),
      ...(kind() && { documentKind: kind() }),
      ...periodRange(period(), from(), to()),
    }),
  );
  /** Nach jeder Änderung wieder von vorn blättern */
  const applying = (setter: (value: string) => void) => (value: string) => {
    setter(value);
    setShown(PAGE_SIZE);
  };

  return {
    query,
    account,
    period,
    kind,
    from,
    to,
    request,
    shown,
    showMore: () => setShown((n) => n + PAGE_SIZE),
    onQuery: applying(setQuery),
    onAccount: applying(setAccount),
    onPeriod: applying(setPeriod),
    onFrom: applying(setFrom),
    onTo: applying(setTo),
    onKind: applying(setKind),
  };
}

/** Anzahl und Summen aller passenden Rechnungen, daneben ihr Export für die Steuerberatung */
const InvoiceSummary = (props: { list: InvoiceList; filter: () => InvoiceFilter }) => {
  const [note, setNote] = createSignal<string | null>(null);
  const [refusal, setRefusal] = createSignal<{ filter: string; text: string } | null>(null);
  // Die Absage gilt nur für den Filter, für den sie kam
  const error = () =>
    refusal()?.filter === JSON.stringify(props.filter()) ? (refusal()?.text ?? null) : null;
  const exportZip = () => {
    if (isDemo()) return setNote(m.export_demo());
    setRefusal(null);
    const filter = props.filter();
    downloadExport(filter).catch((caught: unknown) =>
      setRefusal({ filter: JSON.stringify(filter), text: errorText(caught) }),
    );
  };
  return (
    <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <p class="text-muted-foreground tabular-nums" aria-live="polite">
        {m.invoices_count({ count: props.list.total })}
        {/* Kein Show mit Funktion: die liefe nur einmal, die Summe bliebe beim Filtern stehen */}
        {totals(props.list.sums) && ` · ${totals(props.list.sums)}`}
        <Show when={props.list.total > props.list.data.length}>
          {` · ${m.invoices_newest({ count: props.list.data.length })}`}
        </Show>
      </p>
      <Button
        size="sm"
        variant="outline"
        class="max-md:h-11"
        disabled={props.list.total === 0}
        title={m.export_hint()}
        onClick={exportZip}
      >
        <Icon icon={Download} />
        {m.export_zip()}
      </Button>
      <StatusMessage text={note()} />
      <Show when={error()}>
        <div class="basis-full">
          <ErrorMessage text={error()} />
        </div>
      </Show>
    </div>
  );
};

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
  const filter = createFilter();
  // Die alte Liste bleibt stehen, bis die Antwort zum neuen Filter da ist; die Felder reagieren sofort
  const invoices = createDeferred(() => api.invoices(filter.request()));
  const accounts = createMemo(() => api.accounts());
  const recipes = createRecipes();
  const [selected, setSelected] = createSignal<Invoice | null>(null);

  const nameOf = (id: string | null) => accounts().find((a) => a.id === id)?.name ?? "";
  const kindLabel = (id: string) => documentKindLabel(id, recipes());
  const kindChoices = createMemo(() => documentKindFilterOptions(invoices().kinds, recipes()));
  /** Der älteste geladene Monat, wenn mehr passen als geladen: Seine Summe wäre zu klein */
  const incomplete = () =>
    invoices().total > invoices().data.length
      ? invoices().data.at(-1)?.date.slice(0, 7)
      : undefined;
  const months = createMemo(() => byMonth(invoices().data, filter.shown(), incomplete()));

  return (
    <>
      <PageHeader title={m.invoices_title()} description={m.invoices_intro()} />
      <LoadingArea fallback={<LoadingText />}>
        <Show
          when={invoices().months.length > 0}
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
              query={filter.query()}
              account={filter.account()}
              period={filter.period()}
              kind={filter.kind()}
              from={filter.from()}
              to={filter.to()}
              accounts={accounts()}
              months={invoices().months}
              kinds={kindChoices()}
              onQuery={filter.onQuery}
              onAccount={filter.onAccount}
              onPeriod={filter.onPeriod}
              onFrom={filter.onFrom}
              onTo={filter.onTo}
              onKind={filter.onKind}
            />
            <InvoiceSummary list={invoices()} filter={filter.request} />
            <InvoiceResults
              months={months()}
              nameOf={nameOf}
              kindLabel={kindLabel}
              selected={selected()}
              onSelect={(invoice) => setSelected(invoice)}
              total={invoices().data.length}
              shown={filter.shown()}
              onShowMore={filter.showMore}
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
