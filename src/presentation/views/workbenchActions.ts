import type { AppState } from "../../domain/types";
import type { AppStore } from "../../application/reducer";
import { h, iconButton } from "../dom";
import { ICONS } from "../icons";

const UPDATE_ICON_SVG = `<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M13.5 8a5.5 5.5 0 1 1-1.4-3.7"/><path d="M13.5 2.8v2.7h-2.7"/></svg>`;

export interface WorkbenchActionsBar {
  readonly el: HTMLElement;
  update(s: AppState): void;
}

/**
 * Acciones globales del workbench (Actualización, Git, Terminal/Panel, Preferencias)
 * que se montan en el extremo derecho de la barra de pestañas junto a "Dividir editor".
 */
export function createWorkbenchActions(
  store: AppStore,
  onInstallUpdate?: () => void,
): WorkbenchActionsBar {
  const updateFill = h("span", { class: "titlebar-update-fill", "aria-hidden": "true" });
  const updateIcon = h("span", { class: "titlebar-update-icon", "aria-hidden": "true" });
  updateIcon.innerHTML = UPDATE_ICON_SVG;
  const updateLabel = h("span", { class: "titlebar-update-label" });
  const updateBtn = h(
    "button",
    {
      class: "titlebar-update-btn",
      hidden: true,
      onclick: () => {
        if (store.getState().update.phase === "ready") {
          onInstallUpdate?.();
        }
      },
    },
    updateFill,
    h("span", { class: "titlebar-update-content" }, updateIcon, updateLabel),
  ) as HTMLButtonElement;

  const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform);
  const gitBadge = h("span", { class: "git-trigger-badge", hidden: true }, "0");
  const gitBtn = iconButton(ICONS.git, `Source Control (${isMac ? "⌘⇧G" : "Ctrl+Shift+G"})`, () =>
    store.dispatch({ type: "git/toggle" }),
  );
  gitBtn.classList.add("git-trigger-btn");
  gitBtn.dataset.gitTrigger = "true";
  gitBtn.append(gitBadge);

  const panelBtn = iconButton(ICONS.panel, `Mostrar/ocultar panel (${isMac ? "⌘`" : "Ctrl+`"})`, () =>
    store.dispatch({ type: "panel/toggle" }),
  );
  const gearBtn = iconButton(ICONS.gear, `Preferencias (${isMac ? "⌘," : "Ctrl + ,"})`, () =>
    store.dispatch({ type: "settings/open", open: true }),
  );

  const el = h(
    "div",
    { class: "tabbar-workbench-actions" },
    h("span", { class: "tabbar-actions-sep", "aria-hidden": "true" }),
    updateBtn,
    gitBtn,
    panelBtn,
    gearBtn,
  );

  const update = (s: AppState) => {
    panelBtn.classList.toggle("on", s.panelVisible);
    gitBtn.classList.toggle("on", s.gitOpen);

    const count = s.git?.is_repo ? s.git.entries.length : 0;
    gitBadge.hidden = count === 0;
    gitBadge.textContent = count > 99 ? "99+" : String(count);

    const u = s.update;
    updateBtn.hidden = u.phase === "idle";
    if (u.phase !== "idle") {
      updateBtn.dataset.phase = u.phase;
      updateBtn.disabled = u.phase !== "ready";
      const isIndeterminate = u.phase === "downloading" && u.progress < 0;
      updateBtn.classList.toggle("indeterminate", isIndeterminate);
      const pct = Math.max(0, Math.min(100, u.progress));
      updateBtn.style.setProperty("--update-progress", `${pct}%`);
      const verSuffix = u.version ? ` v${u.version}` : "";
      if (u.phase === "downloading") {
        updateLabel.textContent = isIndeterminate ? "Descargando..." : `${pct}%`;
        updateBtn.title = `Descargando actualización${verSuffix}...`;
      } else if (u.phase === "ready") {
        updateLabel.textContent = "Actualizar";
        updateBtn.title = `Instalar LumenCode${verSuffix} y reiniciar`;
      } else {
        updateLabel.textContent = "Instalando...";
        updateBtn.title = `Instalando LumenCode${verSuffix}...`;
      }
    }
  };

  update(store.getState());
  store.subscribe((s, p) => {
    if (
      s.panelVisible !== p.panelVisible ||
      s.gitOpen !== p.gitOpen ||
      s.git !== p.git ||
      s.update !== p.update
    ) {
      update(s);
    }
  });

  return { el, update };
}
