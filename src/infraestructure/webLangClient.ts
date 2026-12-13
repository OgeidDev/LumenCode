import type { WebLangDiagnostic } from "../domain/webLangValidator";
import type { WebLangValidateResponse } from "./webLangWorker";

interface PendingJob {
  resolve: (diags: WebLangDiagnostic[]) => void;
}

const WEB_LANG_EXT_SET = new Set(["css", "scss", "less", "html", "htm"]);

let worker: Worker | null = null;
let workerFailed = false;
let nextReqId = 1;
const pending = new Map<number, PendingJob>();

function ensureWorker(): Worker | null {
  if (workerFailed || typeof Worker === "undefined") return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL("./webLangWorker.ts", import.meta.url), { type: "module" });
    worker.addEventListener("message", (ev: MessageEvent<WebLangValidateResponse>) => {
      const job = pending.get(ev.data.id);
      if (!job) return;
      pending.delete(ev.data.id);
      job.resolve(ev.data.diagnostics);
    });
    const failWorker = () => {
      workerFailed = true;
      worker?.terminate();
      worker = null;
      for (const job of pending.values()) job.resolve([]);
      pending.clear();
    };
    worker.addEventListener("error", failWorker);
    worker.addEventListener("messageerror", failWorker);
    return worker;
  } catch {
    workerFailed = true;
    return null;
  }
}

export function isWebLangFile(filePath: string): boolean {
  const fileName = filePath.split(/[\\/]/).pop()?.toLowerCase() ?? "";
  const dot = fileName.lastIndexOf(".");
  if (dot <= 0) return false;
  return WEB_LANG_EXT_SET.has(fileName.slice(dot + 1));
}

/**
 * Valida HTML / CSS / SCSS / LESS en un Web Worker dedicado (lazy-loaded, +0 KB en el bundle principal).
 */
export function validateWebFileAsync(filePath: string, content: string): Promise<WebLangDiagnostic[]> {
  if (!isWebLangFile(filePath)) return Promise.resolve([]);

  const w = ensureWorker();
  if (!w) return Promise.resolve([]);

  return new Promise((resolve) => {
    const id = nextReqId++;
    pending.set(id, { resolve });
    try {
      w.postMessage({ id, filePath, content });
    } catch {
      pending.delete(id);
      resolve([]);
    }
  });
}
