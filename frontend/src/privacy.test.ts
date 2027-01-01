import { afterEach, expect, test, vi } from "vitest";
import { get, type PlannedFund } from "./api";
import { findFunds } from "./search";
import { isSealed, seal, tryToSend } from "./seal";
import { parseStatement } from "./statement";
import { page } from "./testing";

afterEach(() => {
  document.head.querySelectorAll("meta").forEach((m) => m.remove());
  vi.unstubAllGlobals();
});

test("sealing adds one policy that allows no request of any kind", () => {
  seal();
  seal();
  const policies = document.head.querySelectorAll<HTMLMetaElement>("meta[http-equiv='Content-Security-Policy']");
  expect(policies).toHaveLength(1);
  expect(policies[0]!.content).toContain("default-src 'none'");
  // Anything that names a host or a scheme that can reach one would be a way out.
  expect(policies[0]!.content).not.toMatch(/'self'|https?:|\*|connect-src|blob:/);
  expect(isSealed()).toBe(true);
});

test("a sealed tab answers from what it has and asks for nothing new", async () => {
  const fetched = vi.fn(async () => new Response('{"a":1}'));
  vi.stubGlobal("fetch", fetched);
  await get("/api/known");
  seal();
  expect(await get("/api/known")).toEqual({ a: 1 });
  await expect(get("/api/other")).rejects.toThrow("cut off from the network");
  expect(fetched).toHaveBeenCalledTimes(1);
});

test("an attempt that the browser does not refuse is never reported as blocked", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
  vi.stubGlobal("WebSocket", class { close() {} });
  expect((await tryToSend(5)).some((a) => a.blocked)).toBe(false);
});

test("PAN numbers are used to tell people apart and then thrown away", () => {
  const buy = { amount: "1,000.00", units: "10.000", price: "100.0000", balance: "10.000" };
  const made = page().headings()
    .fund({ folio: "1", pan: "AAAAA1111A" }).row("01-Jan-2020", "Purchase", buy).close("10.000")
    .fund({ folio: "2", pan: "BBBBB2222B" }).row("01-Jan-2020", "Purchase", buy).close("10.000")
    .fund({ folio: "3", pan: "AAAAA1111A" }).row("01-Jan-2020", "Purchase", buy).close("10.000");
  const statement = parseStatement([made.words]);
  expect(statement.schemes.map((s) => s.owner)).toEqual(["1", "2", "1"]);
  expect(JSON.stringify(statement)).not.toMatch(/[A-Z]{5}\d{4}[A-Z]/);
});

test("funds are found in the browser, by any words in any order, closest name first", () => {
  const fund = (name: string, search = "") => ({ name, search: `${name.toLowerCase().replace(/\W/g, "")} ${search}` }) as PlannedFund;
  const funds = [fund("HDFC Large and Mid Cap Fund"), fund("HDFC Mid Cap Fund", "hdfcmidcapopportunities"), fund("Axis Mid Cap Fund")];
  expect(findFunds(funds, "midcap HDFC").map((f) => f.name)).toEqual(["HDFC Mid Cap Fund", "HDFC Large and Mid Cap Fund"]);
  expect(findFunds(funds, "opportunities").map((f) => f.name)).toEqual(["HDFC Mid Cap Fund"]);
  expect(findFunds(funds, "?? ")).toEqual([]);
});
