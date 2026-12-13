import { RangeSetBuilder, StateEffect, StateField, Text, type Extension } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  GutterMarker,
  ViewPlugin,
  WidgetType,
  gutter,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import { lspClient, type LspDiagnostic } from "../../infraestructure/lspClient";
import { isWebLangFile, validateWebFileAsync } from "../../infraestructure/webLangClient";

export type DiagnosticSeverity = "error" | "warning" | "info";

export interface LumenDiagnostic {
  from: number;
  to: number;
  line: number; // 1-based
  column: number; // 1-based
  severity: DiagnosticSeverity;
  message: string;
}

export const setDiagnosticsEffect = StateEffect.define<LumenDiagnostic[]>();

const SEVERITY_RANK: Record<DiagnosticSeverity, number> = {
  error: 3,
  warning: 2,
  info: 1,
};

class ErrorLensWidget extends WidgetType {
  constructor(
    readonly severity: DiagnosticSeverity,
    readonly message: string,
    readonly fullTitle: string,
  ) {
    super();
  }

  eq(other: ErrorLensWidget) {
    return (
      other.severity === this.severity &&
      other.message === this.message &&
      other.fullTitle === this.fullTitle
    );
  }

  toDOM() {
    const span = document.createElement("span");
    span.className = `cm-el-inline cm-el-inline-${this.severity}`;
    span.textContent = this.message;
    span.title = this.fullTitle;
    span.setAttribute("aria-hidden", "true");
    return span;
  }

  ignoreEvent() {
    return true;
  }
}

class ErrorGutterMarker extends GutterMarker {
  constructor(
    readonly severity: DiagnosticSeverity,
    readonly message: string,
  ) {
    super();
  }

  eq(other: ErrorGutterMarker) {
    return other.severity === this.severity && other.message === this.message;
  }

  toDOM() {
    const span = document.createElement("span");
    span.className = `cm-el-gutter-icon cm-el-gutter-${this.severity}`;
    span.textContent = this.severity === "error" ? "✕" : this.severity === "warning" ? "▲" : "●";
    span.title = this.message;
    return span;
  }
}

function buildDecorations(doc: Text, diags: LumenDiagnostic[]): DecorationSet {
  if (diags.length === 0) return Decoration.none;

  const byLine = new Map<number, LumenDiagnostic[]>();
  for (const d of diags) {
    const list = byLine.get(d.line) ?? [];
    list.push(d);
    byLine.set(d.line, list);
  }

  const items: { from: number; to: number; deco: Decoration }[] = [];

  for (const [lineNum, lineDiags] of byLine.entries()) {
    if (lineNum < 1 || lineNum > doc.lines) continue;
    lineDiags.sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]);
    const primary = lineDiags[0];
    const lineObj = doc.line(lineNum);

    items.push({
      from: lineObj.from,
      to: lineObj.from,
      deco: Decoration.line({ class: `cm-el-line cm-el-line-${primary.severity}` }),
    });

    const extra = lineDiags.length > 1 ? ` (+${lineDiags.length - 1} más)` : "";
    const cleanMsg = `${primary.message.replace(/\s+/g, " ").trim().slice(0, 110)}${extra}`;
    const fullTitle = lineDiags.map((d) => d.message).join("\n");

    items.push({
      from: lineObj.to,
      to: lineObj.to,
      deco: Decoration.widget({
        widget: new ErrorLensWidget(primary.severity, cleanMsg, fullTitle),
        side: 1,
      }),
    });
  }

  for (const d of diags) {
    const from = Math.max(0, Math.min(d.from, doc.length));
    const to = Math.max(from, Math.min(d.to, doc.length));
    if (to > from) {
      items.push({
        from,
        to,
        deco: Decoration.mark({ class: `cm-el-mark cm-el-mark-${d.severity}` }),
      });
    }
  }

  items.sort((a, b) => a.from - b.from || a.deco.startSide - b.deco.startSide);

  const builder = new RangeSetBuilder<Decoration>();
  for (const it of items) {
    builder.add(it.from, it.to, it.deco);
  }
  return builder.finish();
}

export const diagnosticsField = StateField.define<{
  list: LumenDiagnostic[];
  decorations: DecorationSet;
}>({
  create() {
    return { list: [], decorations: Decoration.none };
  },
  update(value, tr) {
    for (const e of tr.effects) {
      if (e.is(setDiagnosticsEffect)) {
        return {
          list: e.value,
          decorations: buildDecorations(tr.state.doc, e.value),
        };
      }
    }
    if (tr.docChanged && value.list.length > 0) {
      const remapped = value.list.map((d) => {
        const nextFrom = Math.min(tr.state.doc.length, tr.changes.mapPos(d.from, 1));
        const nextTo = Math.max(nextFrom, Math.min(tr.state.doc.length, tr.changes.mapPos(d.to, -1)));
        const nextLineObj = tr.state.doc.lineAt(nextFrom);
        const nextLine = nextLineObj.number;
        const nextCol = nextFrom - nextLineObj.from + 1;
        return nextFrom === d.from && nextTo === d.to && nextLine === d.line && nextCol === d.column
          ? d
          : { ...d, from: nextFrom, to: nextTo, line: nextLine, column: nextCol };
      });
      return {
        list: remapped,
        decorations: buildDecorations(tr.state.doc, remapped),
      };
    }
    return value;
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.decorations),
});

const errorLensGutter = gutter({
  class: "cm-el-gutter",
  lineMarker(view, line) {
    const diags = view.state.field(diagnosticsField, false)?.list;
    if (!diags || diags.length === 0) return null;
    const lineNum = view.state.doc.lineAt(line.from).number;
    const lineDiags = diags.filter((d) => d.line === lineNum);
    if (lineDiags.length === 0) return null;
    lineDiags.sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]);
    return new ErrorGutterMarker(lineDiags[0].severity, lineDiags.map((d) => d.message).join("\n"));
  },
  lineMarkerChange(update) {
    return update.docChanged || update.transactions.some((tr) => tr.effects.some((e) => e.is(setDiagnosticsEffect)));
  },
});

function posToOffset(doc: Text, lineZero: number, charZero: number): number {
  const lineNum = Math.max(1, Math.min(lineZero + 1, doc.lines));
  const line = doc.line(lineNum);
  return Math.min(line.from + Math.max(0, charZero), line.to);
}

export function lspDiagnosticsToLumen(doc: Text, lspDiags: LspDiagnostic[]): LumenDiagnostic[] {
  return lspDiags.slice(0, 80).map((d) => {
    const from = posToOffset(doc, d.range.start.line, d.range.start.character);
    const to = posToOffset(doc, d.range.end.line, d.range.end.character);
    const lineObj = doc.lineAt(from);
    const severity: DiagnosticSeverity =
      d.severity === 1 ? "error" : d.severity === 2 ? "warning" : "info";
    return {
      from,
      to,
      line: lineObj.number,
      column: from - lineObj.from + 1,
      severity,
      message: d.message,
    };
  });
}

function isStrictJsonFile(filePath: string): boolean {
  const fileName = filePath.split(/[\\/]/).pop()?.toLowerCase() ?? "";
  if (!fileName.endsWith(".json")) return false;
  if (fileName === "package-lock.json") return false;
  if (fileName.startsWith("tsconfig") || fileName.startsWith("jsconfig")) return false;
  return true;
}

function collectJsonParseError(doc: Text): LumenDiagnostic[] {
  const raw = doc.toString();
  if (!raw.trim()) return [];
  try {
    JSON.parse(raw);
    return [];
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const posMatch = /position\s+(\d+)/i.exec(msg);
    const lcMatch = /line\s+(\d+)\s+column\s+(\d+)/i.exec(msg);
    let offset = 0;
    if (lcMatch) {
      offset = posToOffset(doc, Number(lcMatch[1]) - 1, Number(lcMatch[2]) - 1);
    } else if (posMatch) {
      offset = Math.max(0, Math.min(Number(posMatch[1]), doc.length));
    }
    const lineObj = doc.lineAt(offset);
    return [
      {
        from: offset,
        to: Math.min(offset + 1, doc.length),
        line: lineObj.number,
        column: offset - lineObj.from + 1,
        severity: "error",
        message: msg,
      },
    ];
  }
}

const MAX_HEADLESS_DIAG_BYTES = 160_000;

/**
 * Validación integrada estricta (cero heurísticas ni falsos positivos de Lezer):
 * - JSON estricto: JSON.parse
 * - HTML / CSS / SCSS / LESS: servicios oficiales de VS Code en Web Worker
 * - Todos los demás lenguajes: 100% vía servidor LSP real.
 */
export async function analyzeFileDiagnosticsAsync(
  filePath: string,
  content: string,
): Promise<LumenDiagnostic[]> {
  if (!content || content.length > MAX_HEADLESS_DIAG_BYTES) return [];
  if (isWebLangFile(filePath)) {
    return validateWebFileAsync(filePath, content);
  }
  if (isStrictJsonFile(filePath)) {
    try {
      return collectJsonParseError(Text.of(content.split(/\r?\n/)));
    } catch {
      return [];
    }
  }
  return [];
}

function createBuiltinValidatorPlugin(
  getPath: () => string,
  onDiagnostics?: (path: string, diags: LumenDiagnostic[]) => void,
) {
  return ViewPlugin.fromClass(
    class {
      private timer: ReturnType<typeof setTimeout> | null = null;
      private runGen = 0;
      private destroyed = false;
      private unsubscribeLsp: () => void;

      constructor(private view: EditorView) {
        this.unsubscribeLsp = lspClient.onStatusChange(() => {
          if (this.destroyed) return;
          const path = getPath();
          if ((isWebLangFile(path) || isStrictJsonFile(path)) && !lspClient.hasActiveServerFor(path)) {
            this.schedule();
          }
        });
        this.schedule();
      }

      update(u: ViewUpdate) {
        if (u.docChanged) this.schedule();
      }

      private schedule() {
        if (this.timer) clearTimeout(this.timer);
        const gen = ++this.runGen;
        this.timer = setTimeout(() => {
          this.timer = null;
          if (this.destroyed || gen !== this.runGen) return;
          const path = getPath();
          if (lspClient.hasActiveServerFor(path)) return;

          if (isWebLangFile(path)) {
            const text = this.view.state.doc.toString();
            void validateWebFileAsync(path, text).then((diags) => {
              if (this.destroyed || gen !== this.runGen) return;
              if (getPath() !== path || lspClient.hasActiveServerFor(path)) return;
              this.view.dispatch({ effects: setDiagnosticsEffect.of(diags) });
              onDiagnostics?.(path, diags);
            });
            return;
          }

          if (isStrictJsonFile(path)) {
            if (this.view.state.doc.length > MAX_HEADLESS_DIAG_BYTES) {
              this.view.dispatch({ effects: setDiagnosticsEffect.of([]) });
              onDiagnostics?.(path, []);
              return;
            }
            const diags = collectJsonParseError(this.view.state.doc);
            this.view.dispatch({ effects: setDiagnosticsEffect.of(diags) });
            onDiagnostics?.(path, diags);
          }
        }, 320);
      }

      destroy() {
        this.destroyed = true;
        this.runGen++;
        this.unsubscribeLsp();
        if (this.timer) clearTimeout(this.timer);
      }
    },
  );
}

export function errorLensExtension(
  getPath: () => string,
  onDiagnostics?: (path: string, diags: LumenDiagnostic[]) => void,
): Extension {
  return [diagnosticsField, errorLensGutter, createBuiltinValidatorPlugin(getPath, onDiagnostics)];
}
