/**
 * Reads a detailed Consolidated Account Statement (CAS) from CAMS or KFintech.
 *
 * The input is words with positions, so nothing here depends on a PDF library. Every row on a statement
 * prints the unit balance after it. That is used as a checksum: a fund whose rows do not add up is
 * marked, never guessed at.
 *
 * What is known about the layouts was learned from casparser (MIT), github.com/codereverser/casparser.
 */

export interface Word {
  text: string;
  /** Left and right edges, and the height of the baseline above the bottom of the page. */
  x: number;
  right: number;
  y: number;
}

export interface Row {
  date: string;
  text: string;
  amount: number | null;
  units: number | null;
  balance: number | null;
}

export interface Scheme {
  isin: string | null;
  name: string;
  folio: string;
  /** Which person on the statement: "1", "2" and so on. Told apart by PAN, which is then thrown away. */
  owner: string;
  holder: string;
  opening: number;
  closing: number;
  price: number | null;
  pricedOn: string | null;
  rows: Row[];
  /** False when a printed balance does not follow from the rows before it. */
  addsUp: boolean;
}

export interface Statement {
  from: string;
  to: string;
  schemes: Scheme[];
}

/** Something the visitor can put right, worded for them. */
export class StatementError extends Error {}

interface Line {
  y: number;
  words: Word[];
  text: string;
}
type Column = "amount" | "units" | "price" | "balance";
type Columns = Record<Column, number>;

const TOLERANCE = 0.0051; // Units are printed to three decimals.
const DATE = /^(\d{1,2})[-\s]([A-Za-z]{3})[-\s](\d{4})\b/;
const FOLIO = /Folio\s*No\s*[:.]\s*(\d+(?:\s*\/\s*\d+)?)/i;
const PAN = /PAN\s*:\s*([A-Z]{5}\d{4}[A-Z])/;
const ISIN = /\bINF[0-9A-Z]{8}\d\b/;
const PERIOD = /(\d{2}-[A-Za-z]{3}-\d{4})\s+To\s+(\d{2}-[A-Za-z]{3}-\d{4})/i;
const OPENING = /Opening\s+Unit\s+Balance\s*:?\s*([\d,.]+)/i;
const CLOSING = /Closing\s+Unit\s+Balance\s*:?\s*([\d,.]+)/i;
const PRICE = /NAV\s+on\s+(\d{2}-[A-Za-z]{3}-\d{4})\s*:\s*INR\s*([\d,.]+)/i;
const NUMBER = /^\(?-?(?:\d[\d,]*)?\.?\d+\)?$/;
const HOLDER = /^[A-Z][A-Za-z.'&-]*(?: [A-Za-z.'&-]+){0,7}$/;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function isoDate(text: string): string | null {
  const m = DATE.exec(text);
  const month = m ? MONTHS.indexOf(m[2]!.toLowerCase()) : -1;
  if (!m || month < 0) return null;
  return `${m[3]}-${String(month + 1).padStart(2, "0")}-${m[1]!.padStart(2, "0")}`;
}

function toNumber(text: string): number {
  const size = Number(text.replace(/[(),-]/g, ""));
  return /^[(-]/.test(text) ? -size : size;
}

function linesOf(page: Word[]): Line[] {
  const lines: Line[] = [];
  for (const word of [...page].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const line = lines.at(-1);
    if (!line || line.y - word.y > 2) lines.push({ y: word.y, words: [word], text: "" });
    // Some statements print a word twice, a hair apart, to make it bold.
    else if (!line.words.some((w) => w.text === word.text && Math.abs(w.x - word.x) < 1)) line.words.push(word);
  }
  for (const line of lines) {
    line.words.sort((a, b) => a.x - b.x);
    line.text = line.words.map((w) => w.text).join(" ");
  }
  return lines;
}

/** The right edges of the number columns, from headings that can be stacked over several lines. */
function columnsAt(lines: Line[], start: number): Columns | null {
  if (start < 0) return null;
  const words = lines.slice(start).flatMap((l) => (lines[start]!.y - l.y <= 15 ? l.words : []));
  const edge = (...labels: string[]) => words.find((w) => labels.includes(w.text))?.right;
  const [amount, units, price, balance] = [edge("Amount"), edge("Units"), edge("Price", "NAV"), edge("Balance")];
  if (amount == null || units == null || balance == null || !edge("Date", "Transaction")) return null;
  if (!(amount < units && units < balance)) return null;
  return { amount, units, price: price ?? NaN, balance };
}

/** Splits a line into its number columns and the words that are left. */
function cellsOf(line: Line, columns: Columns) {
  const cells: Partial<Record<Column, number>> = {};
  const text: string[] = [];
  for (const word of line.words) {
    // Numbers line up on their right edge. One that lines up with no heading belongs to the text.
    const near = (Object.entries(columns) as [Column, number][])
      .map(([column, right]) => ({ column, off: Math.abs(right - word.right) }))
      .filter((c) => c.off < 25)
      .sort((a, b) => a.off - b.off)[0];
    if (near && NUMBER.test(word.text)) cells[near.column] = toNumber(word.text);
    else text.push(word.text);
  }
  return { cells, text: text.join(" ") };
}

function rowOf(line: Line, columns: Columns): Row | null {
  const date = isoDate(line.text);
  if (!date) return null;
  const { cells, text } = cellsOf(line, columns);
  return {
    date,
    text: text.replace(DATE, "").trim(),
    amount: cells.amount ?? null,
    units: cells.units ?? null,
    balance: cells.balance ?? null,
  };
}

/** Checks the rows against the printed balances, and corrects signs that were only for show. */
function check(scheme: Scheme): void {
  let units = scheme.opening;
  for (const row of scheme.rows) {
    if (row.units != null && row.balance != null) {
      const fits = (sign: number) => Math.abs(units + sign * row.units! - row.balance!) < TOLERANCE;
      if (!fits(1) && fits(-1)) {
        row.units = -row.units;
        row.amount = row.amount == null ? null : -row.amount;
      }
    }
    units += row.units ?? 0;
    if (row.balance != null) {
      if (Math.abs(units - row.balance) > TOLERANCE) scheme.addsUp = false;
      units = row.balance;
    }
  }
  if (Math.abs(units - scheme.closing) > TOLERANCE) scheme.addsUp = false;
}

function nameIn(heading: string[]): string {
  const at = heading.findIndex((l) => /ISIN|Registrar|Advisor/i.test(l));
  // The heading starts with the registrar's own code, as in "HMCRG-HDFC Mid Cap Fund".
  const line = (heading[at] ?? "").replace(/^\s*[A-Z0-9 ]{1,12}-(?=\S)/, "");
  return line.replace(/[-\s(]*(?:ISIN|\(?Advisor|Registrar|\((?:Non-)?Demat).*$/i, "").trim() || "Unnamed fund";
}

function wrongKind(text: string): string | null {
  if (/NSDL Consolidated Account Statement|About NSDL|Central Depository Services/i.test(text)) {
    return "This is a demat statement from NSDL or CDSL. It does not list your purchases, so tax cannot be worked out from it. Ask CAMS or KFintech for a detailed statement instead.";
  }
  if (/Consolidated Account Summary/i.test(text)) {
    return "This is a summary, which leaves out your purchases. Ask for the statement again and choose Detailed.";
  }
  return null;
}

export function parseStatement(pages: Word[][]): Statement {
  const all = pages.map(linesOf);
  const text = all.flat().map((l) => l.text).join("\n");
  if (!text.trim()) throw new StatementError("There is no text in this file. A scan or photo cannot be read. Use the PDF you were emailed.");
  const wrong = wrongKind(text);
  if (wrong) throw new StatementError(wrong);
  const period = PERIOD.exec(text);

  const schemes: Scheme[] = [];
  const owners = new Map<string, string>([["", ""]]);
  const ownerOf = (pan: string) => owners.get(pan) ?? owners.set(pan, String(owners.size)).get(pan)!;
  let [folio, pan, holder] = ["", "", ""];
  let heading: string[] | null = null; // The lines between one fund's closing balance and the next one's opening.
  let scheme: Scheme | null = null;
  let columns: Columns | null = null;

  for (const lines of all) {
    // Page headings hold dates and page numbers, which can pass for a row.
    const headings = lines.findIndex((_, i) => columnsAt(lines, i));
    columns = columnsAt(lines, headings) ?? columns;
    lines.forEach((line, i) => {
      const row = columns && i > headings && !PERIOD.test(line.text) ? rowOf(line, columns) : null;
      const found = FOLIO.exec(line.text);
      if (found && !row) {
        const same = found[1]!.replace(/\s/g, "") === folio;
        folio = found[1]!.replace(/\s/g, "");
        pan = PAN.exec(line.text)?.[1] ?? (same ? pan : "");
        const next = lines[i + 1]?.text.trim() ?? "";
        holder = HOLDER.test(next) ? next : same ? holder : "";
        heading = [];
        scheme = null;
        return;
      }
      const opening = OPENING.exec(line.text);
      if (opening && heading) {
        const isin = ISIN.exec(heading.join(" "))?.[0] ?? null;
        scheme = {
          isin, name: nameIn(heading), folio, owner: ownerOf(pan), holder, opening: toNumber(opening[1]!), closing: NaN,
          price: null, pricedOn: null, rows: [], addsUp: true,
        };
        schemes.push(scheme);
        heading = null;
        return;
      }
      if (scheme) {
        const closing = CLOSING.exec(line.text);
        const price = PRICE.exec(line.text);
        if (closing) {
          scheme.closing = toNumber(closing[1]!);
          heading = [];
        }
        if (price) [scheme.pricedOn, scheme.price] = [isoDate(price[1]!), toNumber(price[2]!)];
        if (closing || price) return;
      }
      if (heading) heading.push(line.text);
      else if (scheme && row && (row.units != null || row.amount != null || row.balance != null)) scheme.rows.push(row);
      else if (scheme && !row) {
        // A long description continues just below its row. It can hold the word that matters.
        const last = scheme.rows.at(-1);
        const near = i > 0 && lines[i - 1]!.y - line.y < 12;
        if (last && near && columns && !Object.keys(cellsOf(line, columns).cells).length) last.text += ` ${line.text}`;
      }
    });
  }

  if (!period || !schemes.length) {
    throw new StatementError("This does not look like a mutual fund account statement from CAMS or KFintech.");
  }
  schemes.forEach(check);
  return { from: isoDate(period[1]!)!, to: isoDate(period[2]!)!, schemes };
}
