// Checks in a real browser that a tab with an open statement cannot reach the network.
// Usage: node scripts/check_privacy.mjs <address of a running Quantara> [path to Chrome or Edge]
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [address = "http://127.0.0.1:8000", browser = "google-chrome"] = process.argv.slice(2);
const PORT = 9437;
const profile = mkdtempSync(join(tmpdir(), "quantara-"));
const chrome = spawn(browser, ["--headless=new", "--disable-gpu", "--no-first-run", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" });
chrome.on("error", (error) => { console.error(`Could not start the browser: ${error.message}`); process.exit(2); });
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(what, ready, seconds = 20) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(100)) {
    const value = await Promise.resolve().then(ready).catch(() => null);
    if (value) return value;
  }
  throw new Error(`Timed out waiting for ${what}`);
}

let failed = 0;
const expect = (claim, ok, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${claim}${ok || !detail ? "" : `: ${detail}`}`);
};

try {
  const target = await until("the browser", async () => (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((t) => t.type === "page"));
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((open) => { socket.onopen = open; });
  const waiting = new Map();
  const workers = [];
  const requests = [];
  let id = 0;
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    waiting.get(message.id)?.(message.result ?? message.error);
    if (message.method === "Target.attachedToTarget" && message.params.targetInfo.type === "worker") workers.push(message.params.sessionId);
    if (message.method === "Network.requestWillBeSent" && !/^(data|blob):/.test(message.params.request.url)) requests.push(message.params.request.url);
  };
  const send = (method, params = {}, sessionId) => new Promise((done) => {
    waiting.set(++id, done);
    socket.send(JSON.stringify({ id, method, params, sessionId }));
  });
  const run = async (expression, session) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, session)).result?.value;
  const press = (text) => run(`[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === ${JSON.stringify(text)})?.click()`);
  const reaches = (session) => run(`fetch("${address}/healthz", { cache: "no-store" }).then((r) => r.ok, () => false)`, session);

  await send("Network.enable");
  await send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  await send("Page.navigate", { url: `${address}/plan` });
  await until("the page to be ready", () => run(`document.querySelector(".ready.on") !== null`));
  expect("before a statement is opened, the page can reach its server", await reaches() === true);
  await until("the PDF reader", () => workers.length);
  for (const worker of workers) expect("the PDF reader can never reach the network", await reaches(worker) === false);

  requests.length = 0;
  await press("See an example");
  await until("a result", () => run(`document.querySelector(".parts") !== null`));
  await sleep(500);
  expect("opening a statement makes no request", requests.length === 0, requests.join(", "));
  expect("the page can no longer reach its server", await reaches() === false);
  await run(`document.querySelectorAll("meta[http-equiv]").forEach((m) => m.remove())`);
  expect("removing the policy from the page does not bring the network back", await reaches() === false);
  await run(`document.querySelector('.parts a[href*="part=privacy"]').click()`);
  await until("the privacy part", () => run(`[...document.querySelectorAll("button")].some((b) => b.textContent === "Try to send something out")`));
  await press("Try to send something out");
  const verdict = await until("the attempts", () => run(`document.querySelector(".sealed-result")?.parentElement.innerText`));
  expect("the page's own test reports every way out as blocked", verdict.includes("blocked every attempt"), verdict);
  const up = await fetch(`${address}/healthz`).then((r) => r.ok, () => false);
  expect("the server was up the whole time, so the browser did the blocking", up);
  await send("Browser.close");
} catch (error) {
  failed++;
  console.error(error.message);
} finally {
  chrome.kill();
}
process.exit(failed ? 1 : 0);
