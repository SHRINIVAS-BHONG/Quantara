/**
 * Fetches everything a plan needs before a statement is chosen. After that the page can be cut off
 * from the network and still work, which is the simplest proof that the statement goes nowhere.
 */
import { useEffect, useState } from "react";
import { get, type PlannedFund } from "./api";
import { warmPdf } from "./pdf";

const SAMPLE = "/sample-statement.pdf";

/** Remembers a successful answer, and tries again after a failed one. */
function once<T>(load: () => Promise<T>): () => Promise<T> {
  let kept: Promise<T> | null = null;
  return () =>
    (kept ??= load().catch((error: unknown) => {
      kept = null;
      throw error;
    }));
}

/** Every fund, not just the ones owned, so the request says nothing about the visitor. */
export const fundList = once(() => get<PlannedFund[]>("/api/plans"));

export const sampleStatement = once(async () => {
  const response = await fetch(SAMPLE);
  if (!response.ok) throw new Error("The sample could not be loaded. Try again.");
  return response.arrayBuffer();
});

/** The fonts for every script in use, because a sealed tab cannot fetch one it meets later. */
const fonts = () => Promise.all([...(document.fonts ?? [])].map((face) => face.load().catch(() => undefined)));

/** All that is needed before the tab is cut off. The Evidence page is a courtesy, so it may fail. */
export const everything = once(() =>
  Promise.all([
    fundList(),
    sampleStatement(),
    warmPdf(),
    fonts(),
    ...["/api/summary", "/api/evidence"].map((path) => get(path).catch(() => undefined)),
  ]),
);

/** The list of open funds, once it has arrived. */
export function useFunds(): { funds: PlannedFund[] | null; error: string | null } {
  const [state, setState] = useState<{ funds: PlannedFund[] | null; error: string | null }>({ funds: null, error: null });
  useEffect(() => {
    let here = true;
    fundList().then(
      (funds) => here && setState({ funds, error: null }),
      (error: Error) => here && setState({ funds: null, error: error.message }),
    );
    return () => {
      here = false;
    };
  }, []);
  return state;
}

export function useOffline(): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let here = true;
    everything().then(
      () => here && setReady(true),
      () => undefined, // Not a problem yet: each is fetched again when it is needed.
    );
    return () => {
      here = false;
    };
  }, []);
  return ready;
}
