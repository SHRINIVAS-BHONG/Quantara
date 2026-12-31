/** Turns a PDF into words with positions. The file is read in this browser and never sent anywhere. */
import type { TextItem } from "pdfjs-dist/types/src/display/api";
import { StatementError, type Word } from "./statement";

export class PasswordNeeded extends Error {
  constructor(readonly wasWrong: boolean) {
    super(wasWrong ? "That password did not open the file." : "This file needs its password.");
  }
}

/** One printed string can hold several words. Their positions are shared out by length. */
export function wordsIn(item: Pick<TextItem, "str" | "width" | "transform">): Word[] {
  const [a, b, , , x, y] = item.transform as number[];
  if (Math.abs(b!) > Math.abs(a!) * 0.05) return []; // Rotated text is a watermark.
  const each = item.width / Math.max(1, item.str.length);
  return [...item.str.matchAll(/\S+/g)].map((m) => ({
    text: m[0],
    x: x! + m.index * each,
    right: x! + (m.index + m[0].length) * each,
    y: y!,
  }));
}

let kept: ReturnType<typeof start> | null = null;

/** The reader and its worker, started once and kept, so that no later file needs the network. */
async function start() {
  const [pdf, worker] = await Promise.all([
    import("pdfjs-dist/legacy/build/pdf.mjs"),
    import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url"),
  ]);
  pdf.GlobalWorkerOptions.workerSrc ||= worker.default;
  const running = new pdf.PDFWorker();
  await running.promise;
  return { pdf, worker: running };
}

export const warmPdf = (): ReturnType<typeof start> =>
  (kept ??= start().catch((error: unknown) => {
    kept = null;
    throw error;
  }));

export async function readPdf(file: ArrayBuffer, password?: string, onPage?: (page: number, of: number) => void): Promise<Word[][]> {
  const { pdf, worker } = await warmPdf();
  const task = pdf.getDocument({ data: new Uint8Array(file.slice(0)), password, worker });
  try {
    const document = await task.promise;
    const pages: Word[][] = [];
    for (let i = 1; i <= document.numPages; i++) {
      onPage?.(i, document.numPages);
      const content = await (await document.getPage(i)).getTextContent();
      pages.push(content.items.flatMap((item) => ("str" in item ? wordsIn(item) : [])));
    }
    return pages;
  } catch (error) {
    if (error instanceof Error && error.name === "PasswordException") throw new PasswordNeeded(password != null);
    if (error instanceof Error && error.name === "InvalidPDFException") throw new StatementError("This file is not a PDF, or it is damaged.");
    throw error;
  } finally {
    await task.destroy();
  }
}
