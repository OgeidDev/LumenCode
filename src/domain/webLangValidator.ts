import {
  getCSSLanguageService,
  getLESSLanguageService,
  getSCSSLanguageService,
  type LanguageService as CssLanguageService,
} from "vscode-css-languageservice";
import * as htmlLsNamespace from "vscode-html-languageservice";
import type { Node as HtmlNode } from "vscode-html-languageservice";
import { TextDocument } from "vscode-languageserver-textdocument";

const htmlLsNamespaceObj = Object(htmlLsNamespace) as Record<string, unknown>;
const htmlLs = (htmlLsNamespaceObj["default"] ?? htmlLsNamespace) as typeof htmlLsNamespace;
const HtmlTokenType = htmlLs.TokenType;

export type WebLangDiagnosticSeverity = "error" | "warning" | "info";

export interface WebLangDiagnostic {
  from: number;
  to: number;
  line: number; // 1-based
  column: number; // 1-based
  severity: WebLangDiagnosticSeverity;
  message: string;
}

export type WebLangKind = "css" | "scss" | "less" | "html";

const WEB_LANG_EXTS: Record<string, WebLangKind> = {
  css: "css",
  scss: "scss",
  less: "less",
  html: "html",
  htm: "html",
};

const MAX_VALIDATED_BYTES = 350_000;
const MAX_DIAGNOSTICS = 60;

// Elementos vacíos estándar HTML5 que nunca requieren etiqueta de cierre
const HTML_VOID_ELEMENTS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input",
  "link", "meta", "param", "source", "track", "wbr",
]);

// Elementos HTML cuya etiqueta de cierre es opcional según la especificación HTML5
const OPTIONAL_CLOSE_ELEMENTS = new Set([
  "html", "head", "body", "p", "dt", "dd", "li", "option",
  "thead", "tbody", "tfoot", "tr", "td", "th", "colgroup", "rt", "rp",
]);

let cssService: CssLanguageService | null = null;
let scssService: CssLanguageService | null = null;
let lessService: CssLanguageService | null = null;
let htmlService: ReturnType<typeof htmlLs.getLanguageService> | null = null;

function getCssService(kind: "css" | "scss" | "less"): CssLanguageService {
  const lintSettings = {
    validate: true,
    lint: {
      compatibleVendorPrefixes: "ignore" as const,
      vendorPrefix: "ignore" as const,
      duplicateProperties: "ignore" as const,
      emptyRules: "ignore" as const,
      importStatement: "ignore" as const,
      boxModel: "ignore" as const,
      universalSelector: "ignore" as const,
      zeroUnits: "ignore" as const,
      fontFaceProperties: "warning" as const,
      hexColorLength: "error" as const,
      argumentsInColorFunction: "error" as const,
      unknownProperties: "warning" as const,
      ieHack: "ignore" as const,
      unknownVendorSpecificProperties: "ignore" as const,
      propertyIgnoredDueToDisplay: "ignore" as const,
      important: "ignore" as const,
      float: "ignore" as const,
      idSelector: "ignore" as const,
      unknownAtRules: "warning" as const,
    },
  };

  if (kind === "scss") {
    if (!scssService) {
      scssService = getSCSSLanguageService();
      scssService.configure(lintSettings);
    }
    return scssService;
  }
  if (kind === "less") {
    if (!lessService) {
      lessService = getLESSLanguageService();
      lessService.configure(lintSettings);
    }
    return lessService;
  }
  if (!cssService) {
    cssService = getCSSLanguageService();
    cssService.configure(lintSettings);
  }
  return cssService;
}

function getHtmlService() {
  if (!htmlService) {
    htmlService = htmlLs.getLanguageService();
  }
  return htmlService;
}

export function webLangKindForPath(filePath: string): WebLangKind | null {
  const fileName = filePath.split(/[\\/]/).pop()?.toLowerCase() ?? "";
  const dot = fileName.lastIndexOf(".");
  if (dot < 0) return null;
  const ext = fileName.slice(dot + 1);
  return WEB_LANG_EXTS[ext] ?? null;
}

function mapLspSeverity(sev?: number): WebLangDiagnosticSeverity {
  if (sev === 1) return "error";
  if (sev === 2) return "warning";
  return "info";
}

function validateStylesheet(
  uri: string,
  kind: "css" | "scss" | "less",
  content: string,
  baseDoc?: TextDocument,
  baseOffset = 0,
): WebLangDiagnostic[] {
  const service = getCssService(kind);
  const styleDoc = TextDocument.create(uri, kind, 1, content);
  const stylesheet = service.parseStylesheet(styleDoc);
  const raw = service.doValidation(styleDoc, stylesheet);

  const out: WebLangDiagnostic[] = [];
  for (const d of raw) {
    if (out.length >= MAX_DIAGNOSTICS) break;
    const localFrom = styleDoc.offsetAt(d.range.start);
    const localTo = styleDoc.offsetAt(d.range.end);
    const from = baseOffset + localFrom;
    const to = Math.max(from + 1, baseOffset + localTo);
    const pos = baseDoc ? baseDoc.positionAt(from) : d.range.start;

    out.push({
      from,
      to: Math.min(to, baseDoc ? baseDoc.getText().length : content.length),
      line: pos.line + 1,
      column: pos.character + 1,
      severity: mapLspSeverity(d.severity),
      message: `[${kind.toUpperCase()}] ${d.message}`,
    });
  }
  return out;
}

function validateHtmlDocument(uri: string, content: string): WebLangDiagnostic[] {
  const service = getHtmlService();
  const doc = TextDocument.create(uri, "html", 1, content);
  const htmlDoc = service.parseHTMLDocument(doc);
  const out: WebLangDiagnostic[] = [];

  // 1. Validar etiquetas sin cerrar y bloques <style> embebidos con vscode-css-languageservice
  const visitNode = (node: HtmlNode) => {
    if (out.length >= MAX_DIAGNOSTICS) return;
    const tagLower = node.tag?.toLowerCase() ?? "";

    // Bloque <style> embebido: delegar su CSS real a vscode-css-languageservice
    if (tagLower === "style" && node.startTagEnd !== undefined) {
      const cssEnd = node.endTagStart ?? node.end;
      if (cssEnd > node.startTagEnd) {
        const cssText = content.slice(node.startTagEnd, cssEnd);
        const typeAttr = node.attributes?.["type"]?.replace(/^['"]|['"]$/g, "").toLowerCase() ?? "";
        const langAttr = node.attributes?.["lang"]?.replace(/^['"]|['"]$/g, "").toLowerCase() ?? "";
        const styleKind: "css" | "scss" | "less" =
          langAttr === "scss" || typeAttr.includes("scss")
            ? "scss"
            : langAttr === "less" || typeAttr.includes("less")
              ? "less"
              : "css";
        const cssDiags = validateStylesheet(
          `${uri}#style-${node.startTagEnd}`,
          styleKind,
          cssText,
          doc,
          node.startTagEnd,
        );
        for (const d of cssDiags) {
          if (out.length >= MAX_DIAGNOSTICS) break;
          out.push(d);
        }
      }
    }

    // Etiqueta no-void abierta y nunca cerrada (excluyendo self-closing como <rect ... />)
    const tagClosePos = node.startTagEnd ?? node.end;
    const isSelfClosing = tagClosePos >= 2 && content.slice(tagClosePos - 2, tagClosePos) === "/>";
    const isClosed = node.endTagStart !== undefined || isSelfClosing;
    if (
      tagLower &&
      !isClosed &&
      !HTML_VOID_ELEMENTS.has(tagLower) &&
      !OPTIONAL_CLOSE_ELEMENTS.has(tagLower)
    ) {
      const from = node.start;
      const to = Math.min(node.startTagEnd ?? node.start + tagLower.length + 2, content.length);
      const pos = doc.positionAt(from);
      out.push({
        from,
        to,
        line: pos.line + 1,
        column: pos.character + 1,
        severity: "error",
        message: `[HTML] Etiqueta <${node.tag}> sin cerrar (se esperaba </${node.tag}>)`,
      });
    }

    for (const child of node.children) {
      visitNode(child);
    }
  };

  for (const root of htmlDoc.roots) {
    visitNode(root);
  }

  // 2. Escáner ligero para detectar etiquetas de cierre huérfanas y atributos duplicados
  const scanner = service.createScanner(content);
  const openStack: string[] = [];
  let currentTagAttrs: Set<string> | null = null;
  let currentTagName = "";
  let inSelfClosingCheck = false;

  let token = scanner.scan();
  while (token !== HtmlTokenType.EOS && out.length < MAX_DIAGNOSTICS) {
    if (token === HtmlTokenType.StartTagOpen) {
      currentTagAttrs = new Set();
      currentTagName = "";
      inSelfClosingCheck = false;
    } else if (token === HtmlTokenType.StartTag) {
      currentTagName = scanner.getTokenText().toLowerCase();
      inSelfClosingCheck = true;
    } else if (token === HtmlTokenType.AttributeName && currentTagAttrs) {
      const attr = scanner.getTokenText().toLowerCase();
      if (currentTagAttrs.has(attr)) {
        const from = scanner.getTokenOffset();
        const to = scanner.getTokenEnd();
        const pos = doc.positionAt(from);
        out.push({
          from,
          to,
          line: pos.line + 1,
          column: pos.character + 1,
          severity: "warning",
          message: `[HTML] Atributo duplicado '${attr}' en <${currentTagName || "elemento"}>`,
        });
      } else {
        currentTagAttrs.add(attr);
      }
    } else if (token === HtmlTokenType.StartTagClose) {
      if (inSelfClosingCheck && currentTagName && !HTML_VOID_ELEMENTS.has(currentTagName)) {
        openStack.push(currentTagName);
      }
      currentTagAttrs = null;
      inSelfClosingCheck = false;
    } else if (token === HtmlTokenType.StartTagSelfClose) {
      currentTagAttrs = null;
      inSelfClosingCheck = false;
    } else if (token === HtmlTokenType.EndTag) {
      const closeName = scanner.getTokenText().toLowerCase();
      let idx = -1;
      for (let i = openStack.length - 1; i >= 0; i--) {
        if (openStack[i] === closeName) {
          idx = i;
          break;
        }
      }
      if (idx === -1) {
        if (!HTML_VOID_ELEMENTS.has(closeName)) {
          const from = Math.max(0, scanner.getTokenOffset() - 2);
          const to = Math.min(content.length, scanner.getTokenEnd() + 1);
          const pos = doc.positionAt(from);
          out.push({
            from,
            to,
            line: pos.line + 1,
            column: pos.character + 1,
            severity: "error",
            message: `[HTML] Etiqueta de cierre </${closeName}> sin apertura correspondiente`,
          });
        }
      } else {
        openStack.length = idx;
      }
    }
    token = scanner.scan();
  }

  out.sort((a, b) => a.from - b.from);
  return out.slice(0, MAX_DIAGNOSTICS);
}

/**
 * Valida archivos HTML, CSS, SCSS y LESS usando los servicios oficiales de VS Code.
 */
export function validateWebDocument(filePath: string, content: string): WebLangDiagnostic[] {
  if (!content || content.length > MAX_VALIDATED_BYTES) return [];
  const kind = webLangKindForPath(filePath);
  if (!kind) return [];

  const uri = `file:///${filePath.replace(/\\/g, "/").replace(/^\/+/, "")}`;
  try {
    if (kind === "html") {
      return validateHtmlDocument(uri, content);
    }
    return validateStylesheet(uri, kind, content);
  } catch {
    return [];
  }
}
