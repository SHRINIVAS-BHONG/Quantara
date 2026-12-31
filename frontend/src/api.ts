import { useEffect, useState } from "react";
import type { components } from "./schema";

type S = components["schemas"];
export type Summary = S["Summary"];
export type Evidence = S["Evidence"];
export type FundCard = S["FundCard"];
export type FundPage = S["FundPage"];
export type FundDetail = S["FundDetail"];
export type PlannedFund = S["PlannedFund"];
export type Interval = S["Interval"];
export type Verdict = NonNullable<FundCard["direct_verdict"]>;

async function failure(response: Response): Promise<Error> {
  const body = await response.json().catch(() => null);
  const detail = typeof body?.detail === "string" ? body.detail : null;
  return new Error(detail ?? `The server replied with an error (${response.status}).`);
}

export async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, { signal });
  if (!response.ok) throw await failure(response);
  return response.json();
}

/** Keeps showing the previous data while new data loads, so filters do not flash. Asks nothing while the path is null. */
export function useApi<T>(path: string | null) {
  const [state, setState] = useState<{ data?: T; error?: string; path?: string }>({});
  useEffect(() => {
    if (path === null) return;
    const abort = new AbortController();
    get<T>(path, abort.signal).then(
      (data) => setState({ data, path }),
      (error: Error) => {
        if (!abort.signal.aborted) setState({ error: error.message, path });
      },
    );
    return () => abort.abort();
  }, [path]);
  return { ...state, loading: path !== null && state.path !== path };
}
