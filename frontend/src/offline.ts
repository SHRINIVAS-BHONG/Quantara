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

export function useOffline(): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let here = true;
    Promise.all([fundList(), sampleStatement(), warmPdf()]).then(
      () => here && setReady(true),
      () => undefined, // Not a problem yet: each is fetched again when it is needed.
    );
    return () => {
      here = false;
    };
  }, []);
  return ready;
}
