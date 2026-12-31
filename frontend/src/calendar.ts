/** Reminders for a plan, as a calendar file made in this browser. */
import { day as say, units } from "./format";
import type { Step } from "./planner";

export interface Reminder {
  day: string;
  title: string;
  text: string;
  /** Days before at which the calendar speaks up. */
  notice: number;
}

export function reminders(steps: Step[], names: string[], today: string, yearEnd: string): Reminder[] {
  return steps.map((step, i) => {
    const moves = step.moves.map((m) => `${names[m.holding]}: ${units(m.units)} units`).join("\n");
    if (step.day === today) {
      return { day: yearEnd, notice: 14, title: "Last day to switch mutual fund units this tax year", text: `Switch from Regular to Direct before today:\n${moves}` };
    }
    const fresh = "Prices will have moved. Get a new statement and make a fresh plan before switching.";
    return { day: step.day, notice: 0, title: "New tax-free allowance: switch mutual fund units", text: i < 2 ? `${fresh}\nAs planned on ${say(today)}:\n${moves}` : fresh };
  });
}

const escape = (text: string) => text.replace(/[\\;,]/g, "\\$&").replace(/\n/g, "\\n");

/** Lines longer than 75 bytes have to be folded. Cutting at 60 characters also leaves room for "₹". */
const fold = (line: string) => [...line].reduce((out, c, i) => out + (i && i % 60 === 0 ? "\r\n " : "") + c, "");

const next = (day: string) => new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10);

export function calendarFile(items: Reminder[], today: string): string {
  const plain = (day: string) => day.replaceAll("-", "");
  const events = items.flatMap((r) => [
    "BEGIN:VEVENT",
    `UID:switch-${r.day}@quantara`,
    `DTSTAMP:${plain(today)}T000000Z`,
    `DTSTART;VALUE=DATE:${plain(r.day)}`,
    `DTEND;VALUE=DATE:${plain(next(r.day))}`,
    `SUMMARY:${escape(r.title)}`,
    `DESCRIPTION:${escape(r.text)}`,
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    `DESCRIPTION:${escape(r.title)}`,
    `TRIGGER:${r.notice ? `-P${r.notice}D` : "PT9H"}`,
    "END:VALARM",
    "END:VEVENT",
  ]);
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Quantara//Switch plan//EN", ...events, "END:VCALENDAR", ""].map(fold).join("\r\n");
}

export function download(name: string, type: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
