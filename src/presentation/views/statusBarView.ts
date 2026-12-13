import type { AppStore } from "../../application/reducer";
import type { UseCases } from "../../application/useCases";
import type { AppState } from "../../domain/types";
import { animateFadeSlide } from "../animate";
import { isImageFile } from "../../domain/path";
import { lspClient, type LspPathStatus } from "../../infraestructure/lspClient";
import { h } from "../dom";
import { languageFor } from "../editor/languages";
import { openBranchModal } from "./branchModal";

const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform);
let closeActiveLspModal: (() => void) | null = null;

function openLspInstallModal(status: LspPathStatus, activePath: string) {
  closeActiveLspModal?.();

  const cmdText = status.installHint ?? "";
  const copyBtn = h(
    "button",
    {
      class: "btn primary",
      onclick: async () => {
        try {
          await navigator.clipboard.writeText(cmdText);
          copyBtn.textContent = "¡Copiado!";
          setTimeout(() => {
            if (copyBtn.isConnected) copyBtn.textContent = "Copiar comando";
          }, 1600);
        } catch {
          // Fallback silencioso si el portapapeles no está disponible
        }
      },
    },
    "Copiar comando",
  ) as HTMLButtonElement;

  const retryBtn = h(
    "button",
    {
      class: "btn ghost",
      onclick: async () => {
        retryBtn.disabled = true;
        retryBtn.textContent = "Conectando...";
        try {
          const ok = await lspClient.retryServerForPath(activePath);
          if (ok) {
            close();
            return;
          }
        } catch {
          // Ignorar error y permitir reintento
        }
        if (retryBtn.isConnected) {
          retryBtn.disabled = false;
          retryBtn.textContent = "No detectado aún · Reintentar";
        }
      },
    },
    "Reintentar conexión",
  ) as HTMLButtonElement;

  const close = () => {
    if (closeActiveLspModal === close) closeActiveLspModal = null;
    window.removeEventListener("keydown", onKey);
    backdrop.remove();
  };
  closeActiveLspModal = close;
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") close();
  };

  const modal = h(
    "div",
    { class: "lsp-modal", role: "dialog", "aria-modal": "true" },
    h("div", { class: "lsp-modal-title" }, `Servidor de lenguaje: ${status.label}`),
    h(
      "p",
      { class: "lsp-modal-desc" },
      `LumenCode no inventa errores falsos: para obtener diagnósticos reales, tipos y autocompletado nivel VS Code en ${status.label}, instala su servidor LSP oficial en tu terminal:`,
    ),
    h("pre", { class: "lsp-modal-cmd" }, h("code", {}, cmdText)),
    h(
      "div",
      { class: "lsp-modal-actions" },
      copyBtn,
      retryBtn,
      h("button", { class: "btn ghost", onclick: close }, "Cerrar"),
    ),
  );

  const backdrop = h(
    "div",
    {
      class: "lsp-modal-backdrop",
      onclick: (e: MouseEvent) => {
        if (e.target === backdrop) close();
      },
    },
    modal,
  );

  window.addEventListener("keydown", onKey);
  document.body.append(backdrop);
}

export function mountStatusBar(
  el: HTMLElement,
  store: AppStore,
  uc: UseCases,
  onError: (msg: string) => Promise<void>,
  sidebarEl?: HTMLElement | null,
  editorPillEl?: HTMLElement | null,
) {
  const leftEl = h("div", { class: "status-left" });
  const rightEl = h("div", { class: "status-right" });
  el.append(leftEl, rightEl);

  const sidebarFooterEl = sidebarEl
    ? h("div", {
        class: "sidebar-git-footer",
        hidden: true,
        oncontextmenu: (e: MouseEvent) => {
          e.preventDefault();
          e.stopPropagation();
        },
      })
    : null;
  if (sidebarEl && sidebarFooterEl) {
    sidebarEl.append(sidebarFooterEl);
  }

  let indentLabel = `Espacios: ${store.getState().settings.tabSize}`;
  let pillWasVisible = false;

  function buildGitItems(s: AppState, isCompactFooter: boolean): HTMLElement[] {
    const items: HTMLElement[] = [];
    const g = s.git;

    if (g?.installed && g.is_repo) {
      items.push(
        h(
          "button",
          {
            class: "status-item status-branch",
            title: "Cambiar o crear rama",
            onclick: () => void openBranchModal(store, uc, onError),
          },
          `⎇ ${g.branch || "HEAD"}`,
        ),
      );

      if (g.op_state) {
        items.push(h("span", { class: "status-item status-op" }, g.op_state));
      }

      if (g.upstream) {
        items.push(
          h(
            "button",
            {
              class: "status-item",
              title: `Sincronizar con ${g.upstream}`,
              onclick: () => void uc.gitRemoteOp("sync"),
            },
            `↓${g.behind} ↑${g.ahead}`,
          ),
        );
      } else if (!g.detached) {
        items.push(
          h(
            "button",
            {
              class: "status-item",
              title: "Publicar rama en origin",
              onclick: () => void uc.gitRemoteOp("publish"),
            },
            "☁ Publicar",
          ),
        );
      }

      if (g.entries.length > 0) {
        items.push(
          h(
            "button",
            {
              class: "status-item status-changes",
              "data-git-toggle": "true",
              title: `Ver cambios en Source Control (${IS_MAC ? "⌘⇧G" : "Ctrl+Shift+G"})`,
              onclick: () => store.dispatch({ type: "git/toggle" }),
            },
            `● ${g.entries.length}`,
          ),
        );
      }
    } else if (g && !g.installed && !isCompactFooter) {
      items.push(h("span", { class: "status-item muted" }, "Git no instalado"));
    } else if (g && g.installed && !g.is_repo && s.rootPath) {
      items.push(
        h(
          "button",
          {
            class: "status-item",
            title: "Inicializar repositorio Git",
            onclick: () => void uc.gitInit(),
          },
          "+ Inicializar Git",
        ),
      );
    }

    return items;
  }

  function buildLspItem(path: string | null, isPill: boolean): HTMLElement | null {
    const status = lspClient.getStatusForPath(path);
    if (status.state === "none" || status.state === "idle") return null;

    const baseCls = isPill ? "pill-item pill-lsp" : "status-item status-lsp";
    if (status.state === "active") {
      return h(
        "span",
        { class: `${baseCls} lsp-ok`, title: `${status.label} (LSP activo)` },
        "● LSP",
      );
    }
    if (status.state === "builtin") {
      return h(
        "span",
        { class: `${baseCls} lsp-ok`, title: `Validador oficial integrado (${status.label})` },
        status.label === "JSON" ? "● JSON" : "● VS Code",
      );
    }
    if (status.state === "starting") {
      return h(
        "span",
        { class: `${baseCls} lsp-starting`, title: `Iniciando ${status.label}...` },
        "◌ LSP…",
      );
    }
    if (status.state === "missing" && path) {
      return h(
        "button",
        {
          class: `${baseCls} lsp-missing`,
          title: `${status.label} no encontrado · Clic para ver cómo instalarlo`,
          onclick: () => openLspInstallModal(status, path),
        },
        "○ Sin LSP",
      );
    }
    return null;
  }

  function render(s: AppState) {
    const compact = Boolean(s.settings.compactMode);
    const lang = languageFor(s.activePath).name;
    const barLsp = buildLspItem(s.activePath, false);

    // 1. Barra inferior clásica (visible cuando compactMode es false)
    leftEl.replaceChildren(...buildGitItems(s, false));
    rightEl.replaceChildren(
      ...(barLsp ? [barLsp] : []),
      h("span", { class: "status-item", title: "Indentación del archivo actual" }, indentLabel),
      h("span", { class: "status-item" }, lang),
      h("span", { class: "status-item muted" }, "UTF-8"),
    );

    // 2. Pie compacto de Git al fondo del Sidebar (solo en Modo Compacto)
    if (sidebarFooterEl) {
      const footerItems = compact ? buildGitItems(s, true) : [];
      sidebarFooterEl.hidden = !compact || footerItems.length === 0;
      sidebarFooterEl.replaceChildren(...footerItems);
    }

    // 3. Píldora translúcida flotante en la esquina inferior derecha del editor (solo en Modo Compacto en buffers de texto)
    if (editorPillEl) {
      const isDiffTab = Boolean(s.activePath && (s.activePath.startsWith("git-diff://") || s.activePath.startsWith("conflict:")));
      const isTextTab = Boolean(s.activePath && !isDiffTab && !isImageFile(s.activePath));
      const showPill = compact && isTextTab;
      editorPillEl.hidden = !showPill;
      if (showPill) {
        const pillLsp = buildLspItem(s.activePath, true);
        editorPillEl.replaceChildren(
          ...(pillLsp ? [pillLsp, h("span", { class: "pill-sep", "aria-hidden": "true" }, "·")] : []),
          h("span", { class: "pill-item", title: "Indentación del archivo actual" }, indentLabel),
          h("span", { class: "pill-sep", "aria-hidden": "true" }, "·"),
          h("span", { class: "pill-item pill-lang" }, lang),
          h("span", { class: "pill-sep", "aria-hidden": "true" }, "·"),
          h("span", { class: "pill-item pill-muted" }, "UTF-8"),
        );
        if (!pillWasVisible) {
          animateFadeSlide(editorPillEl, 6);
        }
      }
      pillWasVisible = showPill;
    }
  }

  render(store.getState());
  lspClient.onStatusChange(() => render(store.getState()));
  store.subscribe((s, p) => {
    if (s.settings.tabSize !== p.settings.tabSize) {
      indentLabel = `Espacios: ${s.settings.tabSize}`;
    }
    if (
      s.git !== p.git ||
      s.activePath !== p.activePath ||
      s.rootPath !== p.rootPath ||
      s.settings.tabSize !== p.settings.tabSize ||
      s.settings.compactMode !== p.settings.compactMode
    ) {
      render(s);
    }
  });

  return {
    setIndentation(label: string) {
      indentLabel = label;
      render(store.getState());
    },
  };
}
