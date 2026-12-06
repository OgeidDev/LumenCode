import type { AppStore } from "../../application/reducer";
import type { UseCases } from "../../application/useCases";
import type { AppState } from "../../domain/types";
import { animateFadeSlide } from "../animate";
import { h } from "../dom";
import { languageFor } from "../editor/languages";
import { openBranchModal } from "./branchModal";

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
              title: "Ver cambios en Source Control (Ctrl+Shift+G)",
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

  function render(s: AppState) {
    const compact = Boolean(s.settings.compactMode);
    const lang = languageFor(s.activePath).name;

    // 1. Barra inferior clásica (visible cuando compactMode es false)
    leftEl.replaceChildren(...buildGitItems(s, false));
    rightEl.replaceChildren(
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

    // 3. Píldora translúcida flotante en la esquina inferior derecha del editor (solo en Modo Compacto con archivo abierto)
    if (editorPillEl) {
      const showPill = compact && Boolean(s.activePath);
      editorPillEl.hidden = !showPill;
      if (showPill) {
        editorPillEl.replaceChildren(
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
