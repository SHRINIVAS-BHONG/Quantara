/**
 * Cuts this tab off from the network before a statement is opened.
 *
 * The page adds a stricter Content-Security-Policy to itself. Browsers let a page tighten its policy
 * but never loosen it, so nothing that runs here afterwards can undo it, our own code included. Only
 * leaving or reloading the page ends it, and that also wipes the statement from memory.
 */
const RULES = [
  "default-src 'none'", // Every request: data, scripts, images, frames, workers.
  "style-src 'unsafe-inline'", // Charts set their own colours and sizes.
  "img-src data:",
  "form-action 'none'",
].join("; ");

let added: HTMLMetaElement | null = null;
export const isSealed = () => added?.isConnected ?? false;

export function seal(): void {
  if (isSealed()) return;
  const policy = document.createElement("meta");
  policy.httpEquiv = "Content-Security-Policy";
  policy.content = RULES;
  document.head.append(policy);
  added = policy;
}

/** Reloading is what ends the seal and clears the memory. Without a connection there is no page to reload. */
export function leave(otherwise: () => void): void {
  if (navigator.onLine) window.location.assign("/plan");
  else otherwise();
}

export interface Attempt {
  way: string;
  blocked: boolean;
}

/** Really tries to reach our own server. Counts as blocked only if the browser reports that it refused. */
export async function tryToSend(wait = 600): Promise<Attempt[]> {
  const to = `${window.location.origin}/healthz`;
  const ways: [way: string, mark: string, send: (url: string) => void][] = [
    ["Request", "fetch", (url) => void fetch(url, { method: "POST", body: "test" }).catch(() => undefined)],
    ["Beacon", "beacon", (url) => void navigator.sendBeacon(url, "test")],
    ["Image", "image", (url) => void (new Image().src = url)],
    ["Live connection", "socket", (url) => new WebSocket(url.replace(/^http/, "ws")).close()],
  ];
  const refused: string[] = [];
  const note = (e: SecurityPolicyViolationEvent) => void refused.push(e.blockedURI);
  document.addEventListener("securitypolicyviolation", note);
  for (const [, mark, send] of ways) {
    try {
      send(`${to}?${mark}`);
    } catch {
      // Some browsers throw as well as reporting. Only the report counts.
    }
  }
  await new Promise((done) => setTimeout(done, wait));
  document.removeEventListener("securitypolicyviolation", note);
  return ways.map(([way, mark]) => ({ way, blocked: refused.some((uri) => uri.endsWith(`?${mark}`)) }));
}
