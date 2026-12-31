/** Builds statement pages for tests, with the layout quirks of real ones. */
import type { Word } from "./statement";

const EDGE = { amount: 360, units: 425, price: 485, balance: 550 };
type Cells = Partial<Record<keyof typeof EDGE, string>>;

export class PageMaker {
  words: Word[] = [];
  y = 780;

  text(line: string, x = 30, drop = 10): this {
    for (const m of line.matchAll(/\S+/g)) {
      this.words.push({ text: m[0], x: x + m.index * 3.5, right: x + (m.index + m[0].length) * 3.5, y: this.y });
    }
    this.y -= drop;
    return this;
  }
  right(label: string, at: number): this {
    this.words.push({ text: label, x: at - label.length * 3.5, right: at, y: this.y });
    return this;
  }
  /** KFintech stacks its headings over four lines, CAMS over two. */
  headings(stacked = false): this {
    this.right("Amount", EDGE.amount).right("Price", EDGE.price);
    if (stacked) this.y -= 3;
    this.right("Unit", EDGE.balance);
    if (stacked) this.y -= 3;
    this.text("Date", 30, 0).text("Transaction", 75, 0).right("Units", EDGE.units);
    this.y -= stacked ? 5 : 8;
    this.right("(INR)", EDGE.amount).right("(INR)", EDGE.price).right("Balance", EDGE.balance);
    this.y -= 12;
    return this;
  }
  fund(about: { folio?: string; pan?: string; holder?: string; isin?: string; name?: string; opening?: string } = {}): this {
    const { folio = "123 / 45", pan = "AAAAA1111A", holder = "First Person", isin = "INF179K01CR2", name = "Star Fund - Regular Plan - Growth", opening = "0.000" } = about;
    return this.text(`Folio No: ${folio} PAN: ${pan} KYC: OK PAN: OK`)
      .text(holder)
      .text(`T123-${name} - ISIN: ${isin}(Advisor: ARN-1) Registrar : CAMS`)
      .text(`Opening Unit Balance: ${opening}`, 420);
  }
  row(date: string, text: string, cells: Cells = {}): this {
    this.text(date, 30, 0).text(text, 75, 0);
    for (const [key, value] of Object.entries(cells)) this.right(value, EDGE[key as keyof typeof EDGE]);
    this.y -= 10;
    return this;
  }
  close(units: string, price = "150.0000"): this {
    return this.text(`Closing Unit Balance: ${units} NAV on 30-Nov-2026: INR ${price} Total Cost Value: 1.00`);
  }
}

export const page = () =>
  new PageMaker().text("Consolidated Account Statement").text("01-Jan-2010 To 30-Nov-2026 Page 2");
