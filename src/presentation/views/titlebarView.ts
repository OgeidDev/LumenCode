import { getCurrentWindow } from "@tauri-apps/api/window";
import type { AppState } from "../../domain/types";
import { fileNameOf } from "../../domain/path";
import type { AppStore } from "../../application/reducer";
import { h } from "../dom";

const TITLEBAR_LOGO_SVG = `<svg width="16" height="16" viewBox="0 0 96 96"><rect x="10" y="10" width="76" height="76" rx="22" fill="var(--bg)" stroke="var(--border)" stroke-width="4"/><path d="M36 30 V62 H56" fill="none" stroke="var(--fg)" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/><circle cx="58" cy="35" r="6.5" fill="var(--accent)"/></svg>`;

const WIN_ICONS = {
  min: `<svg width="10" height="10" viewBox="0 0 10 10"><path d="M1 5h8" stroke="currentColor" stroke-width="1.2"/></svg>`,
  max: `<svg width="10" height="10" viewBox="0 0 10 10" fill="none"><rect x="1.5" y="1.5" width="7" height="7" stroke="currentColor" stroke-width="1.1"/></svg>`,
  close: `<svg width="10" height="10" viewBox="0 0 10 10"><path d="M1.5 1.5l7 7M8.5 1.5l-7 7" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>`,
};

export function mountTitlebar(el: HTMLElement, store: AppStore) {
  const appWin = getCurrentWindow();
  const isMac = /Mac/i.test(navigator.platform || navigator.userAgent);
  if (isMac) el.classList.add("is-mac");

  const iconEl = h("span", {
    class: "titlebar-icon",
    "data-tauri-drag-region": "",
  });
  iconEl.innerHTML = TITLEBAR_LOGO_SVG;
  const titleEl = h("span", { class: "titlebar-title", "data-tauri-drag-region": "" }, "LumenCode");

  const left = h(
    "div",
    { class: "titlebar-left", "data-tauri-drag-region": "" },
    iconEl,
    h("span", { class: "titlebar-brand", "data-tauri-drag-region": "" }, "LumenCode"),
    titleEl,
  );

  const mkBtn = (svg: string, title: string, cls: string, onclick: () => void) => {
    const btn = h("button", { class: `titlebar-btn ${cls}`, title, onclick });
    btn.innerHTML = svg;
    return btn;
  };

  const controls = h(
    "div",
    { class: "titlebar-controls" },
    mkBtn(WIN_ICONS.min, "Minimizar", "", () => void appWin.minimize()),
    mkBtn(WIN_ICONS.max, "Maximizar / Restaurar", "", () => void appWin.toggleMaximize()),
    mkBtn(WIN_ICONS.close, "Cerrar", "close", () => void appWin.close()),
  );

  if (isMac) {
    el.replaceChildren(left);
  } else {
    el.replaceChildren(left, h("div", { class: "titlebar-right" }, controls));
  }

  // Sensor superior estilo Zen Browser para revelar la barra al acercar el cursor en Modo Compacto
  const hoverZone = h("div", { id: "titlebar-hover-zone", class: "titlebar-hover-zone", "aria-hidden": "true" });
  document.body.append(hoverZone);

  let inZone = false;
  let inBar = false;
  let pointerDown = false;
  let hideTimer: ReturnType<typeof setTimeout> | null = null;

  const isCompact = () => Boolean(store.getState().settings.compactMode);

  const clearHideTimer = () => {
    if (hideTimer !== null) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
  };

  const reveal = () => {
    if (!isCompact()) return;
    clearHideTimer();
    el.classList.add("compact-revealed");
  };

  const scheduleHide = (delayMs = 260) => {
    clearHideTimer();
    if (!isCompact() || inZone || inBar || pointerDown) return;
    hideTimer = setTimeout(() => {
      hideTimer = null;
      if (!inZone && !inBar && !pointerDown && isCompact()) {
        el.classList.remove("compact-revealed");
      }
    }, delayMs);
  };

  hoverZone.addEventListener("pointerenter", (e) => {
    if (e.buttons !== 0) return; // Evita activar mientras se arrastra/redimensiona desde el borde
    inZone = true;
    reveal();
  });
  hoverZone.addEventListener("pointerleave", (e) => {
    if (e.buttons === 0) pointerDown = false;
    inZone = false;
    scheduleHide();
  });

  el.addEventListener("pointerenter", (e) => {
    if (e.buttons === 0) pointerDown = false;
    inBar = true;
    reveal();
  });
  el.addEventListener("pointerleave", (e) => {
    if (e.buttons === 0) pointerDown = false;
    inBar = false;
    scheduleHide();
  });
  el.addEventListener("pointerdown", (e) => {
    const target = e.target as HTMLElement | null;
    // Solo fija pointerDown en botones interactivos; en drag-region Tauri toma el control nativo y no emite pointerup.
    if (target?.closest("button")) {
      pointerDown = true;
      clearHideTimer();
    }
  });

  const releasePointer = () => {
    if (!pointerDown) return;
    pointerDown = false;
    scheduleHide(180);
  };
  window.addEventListener("pointerup", releasePointer);
  window.addEventListener("pointercancel", releasePointer);
  window.addEventListener("blur", () => {
    inZone = false;
    inBar = false;
    pointerDown = false;
    clearHideTimer();
    el.classList.remove("compact-revealed");
  });
  document.documentElement.addEventListener("mouseleave", () => {
    inZone = false;
    inBar = false;
    scheduleHide(180);
  });

  const update = (s: AppState) => {
    const folder = s.rootPath ? fileNameOf(s.rootPath) : null;
    const active = s.tabs.find((t) => t.path === s.activePath);
    const parts: string[] = [];
    if (folder) parts.push(folder);
    if (active) parts.push(`${active.dirty ? "● " : ""}${active.name}`);
    titleEl.textContent = parts.length ? `— ${parts.join(" / ")}` : "";

    const compact = Boolean(s.settings.compactMode);
    hoverZone.hidden = !compact;
    if (!compact) {
      clearHideTimer();
      inZone = false;
      inBar = false;
      el.classList.remove("compact-revealed");
    }
  };

  update(store.getState());
  store.subscribe((s, p) => {
    if (
      s.rootPath !== p.rootPath ||
      s.activePath !== p.activePath ||
      s.tabs !== p.tabs ||
      s.settings.compactMode !== p.settings.compactMode
    ) {
      update(s);
    }
  });
}
