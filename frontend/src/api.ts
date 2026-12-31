import { useEffect, useState } from "react";
import type { components } from "./schema";

type S = components["schemas"];
export type Summary = S["Summary"];
export type Backtest = S["Backtest"];
export type Consensus = S["Consensus"];
export type Card = S["ForecasterCard"];
export type Page = S["ForecasterPage"];
export type Forecaster = S["ForecasterDetail"];
export type Signal = S["Signal"];
export type Market = S["MarketDetail"];
export type Interval = S["Interval"];
export type Verdict = Card["verdict"];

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

/** Keeps showing the previous data while new data loads, so filters do not flash. */
export function useApi<T>(path: string) {
  const [state, setState] = useState<{ data?: T; error?: string; path?: string }>({});
  useEffect(() => {
    const abort = new AbortController();
    get<T>(path, abort.signal).then(
      (data) => setState({ data, path }),
      (error: Error) => {
        if (!abort.signal.aborted) setState({ error: error.message, path });
      },
    );
    return () => abort.abort();
  }, [path]);
  return { ...state, loading: state.path !== path };
}

export type AskEvent =
  | { type: "lookup"; tool: string; args: Record<string, unknown> }
  | { type: "checking"; unverified: string[] }
  | { type: "answer"; text: string; unverified: string[] }
  | { type: "error"; message: string };

/** Splits a server-sent event stream into events, whatever way the bytes were chunked. */
export async function* parseEvents(chunks: AsyncIterable<string>): AsyncGenerator<AskEvent> {
  let buffer = "";
  for await (const chunk of chunks) {
    buffer += chunk;
    const parts = buffer.split("\n\n");
    buffer = parts.pop() ?? "";
    for (const part of parts) {
      if (part.startsWith("data: ")) yield JSON.parse(part.slice(6));
    }
  }
}

async function* read(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      yield decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

export async function* ask(question: string, signal: AbortSignal): AsyncGenerator<AskEvent> {
  const response = await fetch("/api/ask", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question }),
    signal,
  });
  if (!response.ok || !response.body) throw await failure(response);
  yield* parseEvents(read(response.body));
}
