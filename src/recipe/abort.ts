/** Abbruch eines Abrufs: auch ein Rezept, das nicht zurückkommt, hält ihn nicht auf */

/**
 * Wie `task`, scheitert aber mit dem Grund, sobald `signal` abbricht; danach startet `task` nicht mehr. `afterSteps`
 * für den Aufruf um ein ganzes `listInvoices` oder `download`: erst einen Takt später, damit der Schritt darin zuerst
 * scheitert und der Fehler seinen Namen trägt.
 */
export function untilAborted<T>(
  signal: AbortSignal | undefined,
  task: () => T | Promise<T>,
  { afterSteps = false } = {},
): Promise<T> {
  if (!signal) return Promise.resolve().then(task);
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const fail = () => reject(signal.reason);
    const onAbort = afterSteps ? () => setTimeout(fail, 0) : fail;
    signal.addEventListener("abort", onAbort, { once: true });
    Promise.resolve()
      .then(task)
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", onAbort));
  });
}

/** fetch, dessen Anfragen mit `signal` abbrechen, zusätzlich zum eigenen Signal der Anfrage */
export function abortableFetch(base: typeof fetch, signal: AbortSignal | undefined): typeof fetch {
  if (!signal) return base;
  return ((input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const own = init?.signal ?? (input instanceof Request ? input.signal : null);
    return base(input, { ...init, signal: own ? AbortSignal.any([own, signal]) : signal });
  }) as typeof fetch;
}
