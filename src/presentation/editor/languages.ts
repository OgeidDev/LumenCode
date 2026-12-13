import { type Extension } from "@codemirror/state";
import { StreamLanguage } from "@codemirror/language";
import { fileExtensionOf } from "../../domain/path";

import { javascript } from "@codemirror/lang-javascript";
import { rust } from "@codemirror/lang-rust";
import { python } from "@codemirror/lang-python";
import { html } from "@codemirror/lang-html";
import { css } from "@codemirror/lang-css";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { cpp } from "@codemirror/lang-cpp";
import { java } from "@codemirror/lang-java";
import { go } from "@codemirror/lang-go";
import { php } from "@codemirror/lang-php";
import { sql } from "@codemirror/lang-sql";
import { yaml } from "@codemirror/lang-yaml";
import { xml } from "@codemirror/lang-xml";

// Gramáticas adicionales oficiales de CodeMirror (Dart, Kotlin, C#, Swift, Ruby, Lua, Shell, PowerShell, TOML)
import { dart, kotlin, csharp } from "@codemirror/legacy-modes/mode/clike";
import { swift } from "@codemirror/legacy-modes/mode/swift";
import { ruby } from "@codemirror/legacy-modes/mode/ruby";
import { lua } from "@codemirror/legacy-modes/mode/lua";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { powerShell } from "@codemirror/legacy-modes/mode/powershell";
import { toml } from "@codemirror/legacy-modes/mode/toml";
import { dockerFile } from "@codemirror/legacy-modes/mode/dockerfile";

// ---------------------------------------------------------------------------
// Lenguajes por extensión
// ---------------------------------------------------------------------------

export interface Lang {
  name: string;
  support: Extension;
}

export const PLAIN: Lang = { name: "Texto plano", support: [] };

export function languageFor(path: string | null): Lang {
  if (!path) return PLAIN;
  const fileName = path.split(/[\\/]/).pop()?.toLowerCase() ?? "";
  if (fileName === "dockerfile" || fileName.startsWith("dockerfile.")) {
    return { name: "Dockerfile", support: StreamLanguage.define(dockerFile) };
  }
  if (fileName === "makefile" || fileName === ".gitignore" || fileName === ".dockerignore" || fileName === ".npmignore" || fileName.startsWith(".env")) {
    return { name: fileName.startsWith(".env") ? "Env" : "Config", support: StreamLanguage.define(shell) };
  }
  if (fileName === ".editorconfig") {
    return { name: "EditorConfig", support: StreamLanguage.define(toml) };
  }

  const ext = fileExtensionOf(fileName);
  switch (ext) {
    // Web / JS / TS
    case "js":
    case "mjs":
    case "cjs":
      return { name: "JavaScript", support: javascript({ jsx: true }) };
    case "jsx":
      return { name: "JSX", support: javascript({ jsx: true }) };
    case "ts":
    case "mts":
    case "cts":
      return { name: "TypeScript", support: javascript({ typescript: true }) };
    case "tsx":
      return { name: "TSX", support: javascript({ typescript: true, jsx: true }) };
    case "html":
    case "htm":
    case "astro":
    case "vue":
    case "svelte":
      return { name: "HTML", support: html() };
    case "css":
    case "scss":
    case "less":
      return { name: "CSS", support: css() };
    case "json":
    case "jsonc":
      return { name: "JSON", support: json() };

    // Móvil y Multiplataforma (Flutter / Android / iOS)
    case "dart":
      return { name: "Dart", support: StreamLanguage.define(dart) };
    case "kt":
    case "kts":
      return { name: "Kotlin", support: StreamLanguage.define(kotlin) };
    case "java":
    case "gradle":
      return { name: "Java", support: java() };
    case "swift":
      return { name: "Swift", support: StreamLanguage.define(swift) };

    // Sistemas y Backend
    case "rs":
      return { name: "Rust", support: rust() };
    case "py":
    case "pyw":
      return { name: "Python", support: python() };
    case "go":
      return { name: "Go", support: go() };
    case "cs":
      return { name: "C#", support: StreamLanguage.define(csharp) };
    case "php":
      return { name: "PHP", support: php() };
    case "rb":
      return { name: "Ruby", support: StreamLanguage.define(ruby) };
    case "lua":
      return { name: "Lua", support: StreamLanguage.define(lua) };
    case "c":
    case "h":
    case "cpp":
    case "hpp":
    case "cc":
    case "cxx":
      return { name: "C / C++", support: cpp() };

    // Datos, Configuración y Scripts
    case "sql":
      return { name: "SQL", support: sql() };
    case "yml":
    case "yaml":
      return { name: "YAML", support: yaml() };
    case "toml":
    case "lock":
      return { name: "TOML", support: StreamLanguage.define(toml) };
    case "xml":
    case "svg":
    case "plist":
    case "iml":
      return { name: "XML", support: xml() };
    case "md":
    case "markdown":
      return { name: "Markdown", support: markdown() };
    case "sh":
    case "bash":
    case "zsh":
    case "env":
      return { name: "Shell", support: StreamLanguage.define(shell) };
    case "ps1":
      return { name: "PowerShell", support: StreamLanguage.define(powerShell) };

    default:
      return PLAIN;
  }
}

export interface LspServerSpec {
  /** Clave compartida del proceso (ej. "typescript" para js/jsx/ts/tsx) */
  serverKey: string;
  /** Nombre legible para mostrar en la barra de estado */
  label: string;
  /** languageId estándar LSP */
  languageId: string;
  /** Candidatos [comando, args] ordenados por preferencia */
  candidates: [string, string[]][];
  /** Comando oficial sugerido para instalar el servidor LSP */
  installHint: string;
}

export function lspSpecFor(path: string | null): LspServerSpec | null {
  if (!path) return null;
  const fileName = path.split(/[\\/]/).pop()?.toLowerCase() ?? "";
  if (fileName === "dockerfile" || fileName.startsWith("dockerfile.")) {
    return {
      serverKey: "dockerfile",
      label: "Dockerfile",
      languageId: "dockerfile",
      candidates: [["docker-langserver", ["--stdio"]]],
      installHint: "npm i -g dockerfile-language-server-nodejs",
    };
  }

  const ext = fileExtensionOf(fileName);
  switch (ext) {
    case "js":
    case "mjs":
    case "cjs":
    case "jsx":
      return {
        serverKey: "typescript",
        label: "TypeScript / JS",
        languageId: "javascriptreact",
        candidates: [
          ["typescript-language-server", ["--stdio"]],
          ["vtsls", ["--stdio"]],
        ],
        installHint: "npm i -g typescript-language-server typescript",
      };
    case "ts":
    case "mts":
    case "cts":
      return {
        serverKey: "typescript",
        label: "TypeScript / JS",
        languageId: "typescript",
        candidates: [
          ["typescript-language-server", ["--stdio"]],
          ["vtsls", ["--stdio"]],
        ],
        installHint: "npm i -g typescript-language-server typescript",
      };
    case "tsx":
      return {
        serverKey: "typescript",
        label: "TypeScript / React",
        languageId: "typescriptreact",
        candidates: [
          ["typescript-language-server", ["--stdio"]],
          ["vtsls", ["--stdio"]],
        ],
        installHint: "npm i -g typescript-language-server typescript",
      };
    case "vue":
      return {
        serverKey: "vue",
        label: "Vue (Volar)",
        languageId: "vue",
        candidates: [["vue-language-server", ["--stdio"]]],
        installHint: "npm i -g @vue/language-server",
      };
    case "svelte":
      return {
        serverKey: "svelte",
        label: "Svelte",
        languageId: "svelte",
        candidates: [["svelteserver", ["--stdio"]]],
        installHint: "npm i -g svelte-language-server",
      };
    case "astro":
      return {
        serverKey: "astro",
        label: "Astro",
        languageId: "astro",
        candidates: [["astro-ls", ["--stdio"]]],
        installHint: "npm i -g @astrojs/language-server",
      };
    case "html":
    case "htm":
      return {
        serverKey: "html",
        label: "HTML",
        languageId: "html",
        candidates: [["vscode-html-language-server", ["--stdio"]]],
        installHint: "npm i -g vscode-langservers-extracted",
      };
    case "css":
    case "scss":
    case "less":
      return {
        serverKey: "css",
        label: "CSS / SCSS / LESS",
        languageId: ext === "scss" ? "scss" : ext === "less" ? "less" : "css",
        candidates: [["vscode-css-language-server", ["--stdio"]]],
        installHint: "npm i -g vscode-langservers-extracted",
      };
    case "json":
    case "jsonc":
      return {
        serverKey: "json",
        label: "JSON",
        languageId: ext === "jsonc" ? "jsonc" : "json",
        candidates: [["vscode-json-language-server", ["--stdio"]]],
        installHint: "npm i -g vscode-langservers-extracted",
      };
    case "dart":
      return {
        serverKey: "dart",
        label: "Dart / Flutter",
        languageId: "dart",
        candidates: [["dart", ["language-server", "--protocol=lsp"]]],
        installHint: "Instala el Dart / Flutter SDK (incluye dart language-server)",
      };
    case "kt":
    case "kts":
      return {
        serverKey: "kotlin",
        label: "Kotlin",
        languageId: "kotlin",
        candidates: [["kotlin-language-server", []]],
        installHint: "Instala kotlin-language-server (brew / pacman / GitHub Releases)",
      };
    case "java":
      return {
        serverKey: "java",
        label: "Java (JDTLS)",
        languageId: "java",
        candidates: [["jdtls", []]],
        installHint: "Instala Eclipse jdtls (pacman -S jdtls / brew install jdtls)",
      };
    case "swift":
      return {
        serverKey: "swift",
        label: "Swift",
        languageId: "swift",
        candidates: [["sourcekit-lsp", []]],
        installHint: "Instala Xcode Command Line Tools o Swift toolchain (incluye sourcekit-lsp)",
      };
    case "rs":
      return {
        serverKey: "rust",
        label: "Rust Analyzer",
        languageId: "rust",
        candidates: [["rust-analyzer", []]],
        installHint: "rustup component add rust-analyzer",
      };
    case "py":
    case "pyw":
      return {
        serverKey: "python",
        label: "Python (Pyright)",
        languageId: "python",
        candidates: [
          ["basedpyright-langserver", ["--stdio"]],
          ["pyright-langserver", ["--stdio"]],
          ["pylsp", []],
        ],
        installHint: "pip install basedpyright  (o: npm i -g pyright)",
      };
    case "go":
      return {
        serverKey: "go",
        label: "Go (gopls)",
        languageId: "go",
        candidates: [["gopls", []]],
        installHint: "go install golang.org/x/tools/gopls@latest",
      };
    case "cs":
      return {
        serverKey: "csharp",
        label: "C#",
        languageId: "csharp",
        candidates: [
          ["csharp-ls", []],
          ["omnisharp", ["-lsp"]],
        ],
        installHint: "dotnet tool install --global csharp-ls",
      };
    case "php":
      return {
        serverKey: "php",
        label: "PHP",
        languageId: "php",
        candidates: [
          ["intelephense", ["--stdio"]],
          ["phpactor", ["language-server"]],
        ],
        installHint: "npm i -g intelephense",
      };
    case "rb":
      return {
        serverKey: "ruby",
        label: "Ruby",
        languageId: "ruby",
        candidates: [
          ["ruby-lsp", []],
          ["solargraph", ["stdio"]],
        ],
        installHint: "gem install ruby-lsp",
      };
    case "lua":
      return {
        serverKey: "lua",
        label: "Lua",
        languageId: "lua",
        candidates: [["lua-language-server", []]],
        installHint: "pacman -S lua-language-server  (o: brew install lua-language-server)",
      };
    case "c":
    case "h":
    case "cpp":
    case "hpp":
    case "cc":
    case "cxx":
      return {
        serverKey: "cpp",
        label: "C / C++ (clangd)",
        languageId: ext === "c" || ext === "h" ? "c" : "cpp",
        candidates: [["clangd", []]],
        installHint: "pacman -S clang  (o: apt install clangd / brew install llvm)",
      };
    case "sql":
      return {
        serverKey: "sql",
        label: "SQL",
        languageId: "sql",
        candidates: [["sqls", []]],
        installHint: "go install github.com/sqls-server/sqls@latest",
      };
    case "yml":
    case "yaml":
      return {
        serverKey: "yaml",
        label: "YAML",
        languageId: "yaml",
        candidates: [["yaml-language-server", ["--stdio"]]],
        installHint: "npm i -g yaml-language-server",
      };
    case "toml":
      return {
        serverKey: "toml",
        label: "TOML (Taplo)",
        languageId: "toml",
        candidates: [["taplo", ["lsp", "stdio"]]],
        installHint: "cargo install taplo-cli --features lsp",
      };
    case "xml":
    case "svg":
    case "plist":
    case "iml":
      return {
        serverKey: "xml",
        label: "XML",
        languageId: "xml",
        candidates: [["lemminx", []]],
        installHint: "Instala lemminx (brew install lemminx / GitHub Releases)",
      };
    case "md":
    case "markdown":
      return {
        serverKey: "markdown",
        label: "Markdown",
        languageId: "markdown",
        candidates: [["marksman", ["server"]]],
        installHint: "pacman -S marksman  (o: brew install marksman)",
      };
    case "sh":
    case "bash":
    case "zsh":
      return {
        serverKey: "shell",
        label: "Shell / Bash",
        languageId: "shellscript",
        candidates: [["bash-language-server", ["start"]]],
        installHint: "npm i -g bash-language-server",
      };
    default:
      return null;
  }
}