import {
  buildDiffDisplayModel,
  computeInlineWordDiff,
  computeVisibleRange,
  findActiveHunkAtScroll,
  type DiffDisplayModel,
  type DiffGapItem,
  type GapExpansion,
  type InlineSegment,
  type InlineWordDiff,
} from "../../domain/diffViewModel";
import {
  buildHunkPatch,
  computeSideBySideRows,
  type DiffHunk,
  type DiffPayload,
  type DiffRow,
} from "../../domain/git";
import { gitClient } from "../../infraestructure/gitClient";
import { h } from "../dom";
import { attachSmoothScroll } from "../smoothScroll";

export interface DiffHostCallbacks {
  onMutated: (repoRoot: string, relPath: string, touchedDisk: boolean) => Promise<void>;
  confirmRevert: (message: string, okLabel?: string) => Promise<boolean>;
  onError: (message: string) => Promise<void>;
}

const EXPAND_STEP = 20;
const HUNK_BAR_HEIGHT = 30;
const GAP_BAR_HEIGHT = 28;
const MIN_SPLIT = 0.2;
const MAX_SPLIT = 0.8;

function readEditorFontSize(): number {
  const raw = getComputedStyle(document.documentElement).getPropertyValue("--editor-font-size").trim();
  const px = Number.parseFloat(raw);
  return Number.isFinite(px) && px > 0 ? px : 14;
}

function readEditorRowHeight(): number {
  return Math.max(20, Math.round(readEditorFontSize() * 1.6));
}

function renderInlineSegments(segments: InlineSegment[], kind: "del" | "add"): (string | HTMLElement)[] {
  const cls = kind === "del" ? "diff-word-del" : "diff-word-add";
  return segments.map((seg) => (seg.changed ? h("span", { class: cls }, seg.text) : seg.text));
}

function signForCell(type: DiffRow["left"]["type"]): string {
  if (type === "add") return "+";
  if (type === "del") return "−";
  return "";
}

export function createDiffPreviewHost(parent: HTMLElement, cb: DiffHostCallbacks) {
  const root = h("div", { class: "diff-viewer", hidden: true });
  const titleEl = h("div", { class: "diff-title" });
  const navPrevBtn = h("button", { class: "btn ghost diff-nav-btn", title: "Cambio anterior (Shift+F7)" }, "↑");
  const navCountEl = h("span", { class: "diff-nav-count" }, "0 / 0");
  const navNextBtn = h("button", { class: "btn ghost diff-nav-btn", title: "Siguiente cambio (F7)" }, "↓");
  const navEl = h("div", { class: "diff-nav" }, navPrevBtn, navCountEl, navNextBtn);
  const toggleUnchangedBtn = h("button", { class: "btn ghost diff-toggle-btn", title: "Alternar regiones sin cambios" });
  const statsEl = h("div", { class: "diff-stats" });
  const toolbarRight = h("div", { class: "diff-toolbar-right" }, navEl, toggleUnchangedBtn, statsEl);

  const leftColHead = h("div", { class: "diff-col-head diff-col-head-left" });
  const rightColHead = h("div", { class: "diff-col-head diff-col-head-right" });
  const colHeadersEl = h("div", { class: "diff-col-headers" }, leftColHead, rightColHead);

  const sliceEl = h("div", { class: "diff-slice" });
  const spacerEl = h("div", { class: "diff-spacer" }, sliceEl);
  const bodyEl = h("div", { class: "diff-body", tabindex: "-1" }, spacerEl);
  const dividerEl = h("div", {
    class: "diff-split-divider",
    role: "separator",
    "aria-orientation": "vertical",
    title: "Arrastra para redimensionar · Doble clic para restablecer 50/50",
  });
  const scrollWrapEl = h("div", { class: "diff-scroll-wrap" }, bodyEl, dividerEl);

  const overviewViewportEl = h("div", { class: "diff-overview-viewport" });
  const overviewMarkersEl = h("div", { class: "diff-overview-markers" });
  const overviewEl = h(
    "div",
    { class: "diff-overview-ruler", title: "Mapa de cambios (clic para saltar)" },
    overviewMarkersEl,
    overviewViewportEl,
  );
  const stageEl = h("div", { class: "diff-stage" }, scrollWrapEl, overviewEl);

  root.append(
    h("div", { class: "diff-toolbar" }, titleEl, toolbarRight),
    colHeadersEl,
    stageEl,
  );
  parent.append(root);

  // Estado interno
  let activeDiff: DiffPayload | null = null;
  let lastDiffId: string | null = null;
  let currentRows: DiffRow[] = [];
  let currentHunks: DiffHunk[] = [];
  let model: DiffDisplayModel | null = null;
  let hideUnchanged = true;
  let splitRatio = 0.5;
  let rowHeight = 22;
  let activeHunkIdx = -1;
  let renderedStart = -1;
  let renderedEnd = -1;
  let codeOffsetX = 0;
  let maxLineChars = 0;
  let scrollRaf = 0;
  let savedScrollTop = 0;
  let mutating = false;
  let destroyed = false;
  let activeDragCleanup: (() => void) | null = null;

  const expandedGaps = new Map<string, GapExpansion>();
  const inlineCache = new Map<number, InlineWordDiff>();

  function getMaxCodeOffsetX(): number {
    const approxCharPx = readEditorFontSize() * 0.64;
    const bodyW = bodyEl.clientWidth;
    if (bodyW <= 0) return 0;
    const minColW = Math.max(100, Math.min(bodyW * splitRatio, bodyW * (1 - splitRatio)) - 72);
    return Math.max(0, Math.ceil(maxLineChars * approxCharPx - minColW + 40));
  }

  // Pan horizontal suave con Shift+Rueda o gesto horizontal de touchpad
  // Registrado ANTES de attachSmoothScroll para que e.preventDefault() evite conflictos.
  bodyEl.addEventListener(
    "wheel",
    (e) => {
      const isHoriz = e.shiftKey || (Math.abs(e.deltaX) > Math.abs(e.deltaY) && Math.abs(e.deltaX) > 0);
      if (!isHoriz) return;
      const scale = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? Math.max(120, bodyEl.clientWidth * 0.5) : 1;
      const rawDelta = e.shiftKey && Math.abs(e.deltaX) < 1 ? e.deltaY : e.deltaX;
      const delta = rawDelta * scale;
      if (delta === 0) return;

      const maxOffset = getMaxCodeOffsetX();
      if (maxOffset <= 0) return;

      const next = Math.max(0, Math.min(maxOffset, Math.round(codeOffsetX + delta)));
      if (next !== codeOffsetX) {
        e.preventDefault();
        codeOffsetX = next;
        root.style.setProperty("--diff-code-x", `${codeOffsetX}px`);
        root.classList.toggle("is-scrolled-x", codeOffsetX > 0);
      }
    },
    { passive: false },
  );

  // Smooth scrolling vertical (respeta shouldAnimate y distingue mouse vs touchpad)
  const disposeSmoothScroll = attachSmoothScroll(bodyEl);

  function syncLayoutVars() {
    const bodyW = bodyEl.clientWidth;
    if (bodyW > 0) {
      const leftPx = Math.round(bodyW * splitRatio);
      root.style.setProperty("--diff-left-px", `${leftPx}px`);
      const maxX = getMaxCodeOffsetX();
      if (codeOffsetX > maxX) codeOffsetX = maxX;
    }
    const scrollbarW = Math.max(0, scrollWrapEl.clientWidth - bodyEl.clientWidth);
    root.style.setProperty("--diff-scrollbar-w", `${scrollbarW}px`);
    root.style.setProperty("--diff-row-h", `${rowHeight}px`);
    root.style.setProperty("--diff-code-x", `${codeOffsetX}px`);
    root.classList.toggle("is-scrolled-x", codeOffsetX > 0);
  }

  function updateNavUi() {
    const total = currentHunks.length;
    navEl.hidden = total === 0;
    if (total === 0) return;
    const displayIdx = activeHunkIdx >= 0 ? activeHunkIdx + 1 : 1;
    navCountEl.textContent = `${displayIdx} / ${total}`;
  }

  function updateToggleUi() {
    const hasHunks = currentHunks.length > 0;
    const hiddenCount = model?.hiddenRowCount ?? 0;
    toggleUnchangedBtn.hidden = !hasHunks || currentRows.length < 16;
    if (toggleUnchangedBtn.hidden) return;
    if (hideUnchanged) {
      toggleUnchangedBtn.textContent = hiddenCount > 0 ? `Mostrar todo (+${hiddenCount})` : "Mostrar todo";
      toggleUnchangedBtn.classList.add("is-active");
    } else {
      toggleUnchangedBtn.textContent = "Ocultar sin cambios";
      toggleUnchangedBtn.classList.remove("is-active");
    }
  }

  function updateOverviewViewport() {
    if (!model || model.totalHeight <= 0) {
      overviewViewportEl.style.display = "none";
      return;
    }
    const vh = bodyEl.clientHeight;
    if (vh <= 0) return;
    const total = model.totalHeight;
    const topPct = Math.min(100, Math.max(0, (bodyEl.scrollTop / total) * 100));
    const heightPct = Math.min(100 - topPct, Math.max(2, (vh / total) * 100));
    overviewViewportEl.style.display = "";
    overviewViewportEl.style.top = `${topPct.toFixed(3)}%`;
    overviewViewportEl.style.height = `${heightPct.toFixed(3)}%`;
  }

  function renderOverviewMarkers() {
    if (!model || model.overviewMarkers.length === 0) {
      overviewMarkersEl.replaceChildren();
      return;
    }
    const frag = document.createDocumentFragment();
    for (const marker of model.overviewMarkers) {
      const el = h("div", {
        class: `diff-overview-marker diff-overview-${marker.kind}`,
        title: `Bloque #${marker.hunkIndex + 1}`,
      });
      el.style.top = `${(marker.topRatio * 100).toFixed(3)}%`;
      el.style.height = `max(3px, ${(marker.heightRatio * 100).toFixed(3)}%)`;
      el.onclick = (e) => {
        e.stopPropagation();
        jumpToHunk(marker.hunkIndex);
      };
      frag.append(el);
    }
    overviewMarkersEl.replaceChildren(frag);
  }

  async function runHunkPatch(hunk: DiffHunk, cached: boolean, reverse: boolean) {
    const target = activeDiff;
    if (!target || mutating) return;
    mutating = true;
    try {
      if (reverse && !cached) {
        const ok = await cb.confirmRevert(
          `¿Revertir este bloque en "${target.relPath}"?`,
          "Revertir",
        );
        if (!ok) return;
      }
      const patch = buildHunkPatch(target.relPath, hunk, {
        isNewFile: target.leftText.length === 0,
        isDeletedFile: target.rightText.length === 0,
        leftText: target.leftText,
        rightText: target.rightText,
      });
      await gitClient.applyPatch(target.repoRoot, patch, cached, reverse);
      await cb.onMutated(target.repoRoot, target.relPath, !cached);
    } catch (e) {
      await cb.onError(`No se pudo aplicar el cambio del bloque.\n\n${String(e)}`);
    } finally {
      mutating = false;
    }
  }

  function expandGap(gap: DiffGapItem, mode: "all" | "down" | "up") {
    const prev = expandedGaps.get(gap.gapId) ?? { top: 0, bottom: 0 };
    if (mode === "all") {
      expandedGaps.set(gap.gapId, { all: true, top: prev.top, bottom: prev.bottom });
    } else if (mode === "down") {
      expandedGaps.set(gap.gapId, { top: prev.top + EXPAND_STEP, bottom: prev.bottom });
    } else {
      expandedGaps.set(gap.gapId, { top: prev.top, bottom: prev.bottom + EXPAND_STEP });
    }
    const prevScrollTop = bodyEl.scrollTop;
    rebuildModel();
    bodyEl.scrollTop = prevScrollTop;
    renderVisibleSlice(true);
  }

  function buildGapNode(gap: DiffGapItem): HTMLElement {
    const controls: HTMLElement[] = [];
    if (gap.canExpandDown && gap.hiddenCount > EXPAND_STEP) {
      controls.push(
        h(
          "button",
          {
            class: "btn ghost diff-gap-btn",
            title: `Mostrar ${EXPAND_STEP} líneas hacia abajo`,
            onclick: () => expandGap(gap, "down"),
          },
          `↓ +${EXPAND_STEP}`,
        ),
      );
    }
    controls.push(
      h(
        "button",
        {
          class: "btn ghost diff-gap-btn diff-gap-btn-main",
          title: "Expandir todas las líneas ocultas de este bloque",
          onclick: () => expandGap(gap, "all"),
        },
        `↕ Mostrar ${gap.hiddenCount} líneas sin cambios`,
      ),
    );
    if (gap.canExpandUp && gap.hiddenCount > EXPAND_STEP) {
      controls.push(
        h(
          "button",
          {
            class: "btn ghost diff-gap-btn",
            title: `Mostrar ${EXPAND_STEP} líneas hacia arriba`,
            onclick: () => expandGap(gap, "up"),
          },
          `↑ +${EXPAND_STEP}`,
        ),
      );
    }
    return h("div", { class: "diff-gap-bar" }, ...controls);
  }

  function getInlineDiff(rowIndex: number, row: DiffRow): InlineWordDiff | null {
    if (row.left.type !== "del" || row.right.type !== "add") return null;
    let cached = inlineCache.get(rowIndex);
    if (!cached) {
      cached = computeInlineWordDiff(row.left.text, row.right.text);
      inlineCache.set(rowIndex, cached);
    }
    return cached;
  }

  function buildRowNode(rowIndex: number, row: DiffRow): HTMLElement {
    const inline = getInlineDiff(rowIndex, row);
    const leftContent = inline
      ? renderInlineSegments(inline.left, "del")
      : [row.left.text];
    const rightContent = inline
      ? renderInlineSegments(inline.right, "add")
      : [row.right.text];

    const leftCell = h(
      "div",
      { class: `diff-cell diff-cell-left diff-${row.left.type}` },
      h("span", { class: "diff-ln" }, row.left.lineNumber !== null ? String(row.left.lineNumber) : ""),
      h("span", { class: `diff-sign diff-sign-${row.left.type}` }, signForCell(row.left.type)),
      h(
        "span",
        { class: "diff-code-viewport" },
        h("span", { class: "diff-code" }, ...leftContent),
      ),
    );

    const rightCell = h(
      "div",
      { class: `diff-cell diff-cell-right diff-${row.right.type}` },
      h("span", { class: "diff-ln" }, row.right.lineNumber !== null ? String(row.right.lineNumber) : ""),
      h("span", { class: `diff-sign diff-sign-${row.right.type}` }, signForCell(row.right.type)),
      h(
        "span",
        { class: "diff-code-viewport" },
        h("span", { class: "diff-code" }, ...rightContent),
      ),
    );

    return h("div", { class: "diff-row" }, leftCell, rightCell);
  }

  function buildHunkBarNode(hunkIndex: number, hunk: DiffHunk): HTMLElement {
    const mode = activeDiff?.mode ?? "working";
    const isActive = hunkIndex === activeHunkIdx;
    return h(
      "div",
      { class: `diff-hunk-bar${isActive ? " is-active" : ""}`, "data-hunk": String(hunkIndex) },
      h(
        "span",
        { class: "diff-hunk-label" },
        `Bloque #${hunkIndex + 1}  @@ -${hunk.oldStart},${hunk.oldCount} +${hunk.newStart},${hunk.newCount} @@`,
      ),
      h(
        "div",
        { class: "diff-hunk-actions" },
        ...(mode === "working"
          ? [
              h("button", { class: "btn ghost diff-btn", onclick: () => void runHunkPatch(hunk, true, false) }, "Stage (+)"),
              h("button", { class: "btn ghost diff-btn", onclick: () => void runHunkPatch(hunk, false, true) }, "Revert (↺)"),
            ]
          : [
              h("button", { class: "btn ghost diff-btn", onclick: () => void runHunkPatch(hunk, true, true) }, "Unstage (-)"),
            ]),
      ),
    );
  }

  function renderVisibleSlice(force = false, syncActiveFromScroll = true) {
    if (!model || destroyed) return;
    if (model.items.length === 0) {
      renderedStart = 0;
      renderedEnd = 0;
      sliceEl.style.transform = "translate3d(0, 0, 0)";
      sliceEl.replaceChildren();
      updateOverviewViewport();
      return;
    }

    const vh = bodyEl.clientHeight || 600;
    const { startIndex, endIndex } = computeVisibleRange(model.offsets, bodyEl.scrollTop, vh, 360);

    // Actualizar hunk activo según scroll del usuario (no sobrescribir saltos programáticos de jumpToHunk)
    if (syncActiveFromScroll) {
      const nextActive = findActiveHunkAtScroll(model.hunkItemIndices, model.offsets, bodyEl.scrollTop, 48);
      if (nextActive !== activeHunkIdx) {
        activeHunkIdx = nextActive;
        updateNavUi();
        for (const bar of sliceEl.querySelectorAll<HTMLElement>(".diff-hunk-bar")) {
          bar.classList.toggle("is-active", Number(bar.dataset.hunk) === activeHunkIdx);
        }
      }
    }

    updateOverviewViewport();

    if (!force && startIndex === renderedStart && endIndex === renderedEnd) return;
    renderedStart = startIndex;
    renderedEnd = endIndex;

    const topY = model.offsets[startIndex];
    sliceEl.style.transform = `translate3d(0, ${topY}px, 0)`;

    const frag = document.createDocumentFragment();
    for (let i = startIndex; i < endIndex; i++) {
      const item = model.items[i];
      if (item.kind === "row") {
        frag.append(buildRowNode(item.rowIndex, item.row));
      } else if (item.kind === "hunk-bar") {
        frag.append(buildHunkBarNode(item.hunkIndex, item.hunk));
      } else {
        frag.append(buildGapNode(item));
      }
    }
    sliceEl.replaceChildren(frag);
  }

  function scheduleScrollUpdate() {
    if (scrollRaf || destroyed) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = 0;
      renderVisibleSlice(false);
    });
  }

  function jumpToHunk(index: number) {
    if (!model || currentHunks.length === 0) return;
    const clamped = ((index % currentHunks.length) + currentHunks.length) % currentHunks.length;
    const itemIdx = model.hunkItemIndices[clamped];
    if (itemIdx < 0) return;
    activeHunkIdx = clamped;
    updateNavUi();
    const targetY = Math.max(0, model.offsets[itemIdx] - 28);
    bodyEl.scrollTop = targetY;
    renderVisibleSlice(true, false);
  }

  function rebuildModel() {
    if (!activeDiff) return;
    rowHeight = readEditorRowHeight();
    model = buildDiffDisplayModel(currentRows, currentHunks, {
      mode: activeDiff.mode,
      hideUnchanged,
      contextLines: 4,
      rowHeight,
      hunkBarHeight: HUNK_BAR_HEIGHT,
      gapHeight: GAP_BAR_HEIGHT,
      expandedGaps,
    });
    spacerEl.style.height = `${model.totalHeight}px`;
    renderedStart = -1;
    renderedEnd = -1;
    syncLayoutVars();
    renderOverviewMarkers();
    updateToggleUi();
    updateNavUi();
  }

  function render(diff: DiffPayload) {
    const isNewDiff = diff.id !== lastDiffId;
    const prevScrollTop = bodyEl.scrollTop > 0 ? bodyEl.scrollTop : savedScrollTop;
    activeDiff = diff;
    lastDiffId = diff.id;

    if (isNewDiff) {
      expandedGaps.clear();
      hideUnchanged = true;
      codeOffsetX = 0;
      savedScrollTop = 0;
    }
    inlineCache.clear();

    const computed = computeSideBySideRows(diff.leftText, diff.rightText);
    currentRows = computed.rows;
    currentHunks = computed.hunks;

    // Estimación rápida del ancho máximo de línea para scroll horizontal
    maxLineChars = 0;
    for (let i = 0; i < currentRows.length; i++) {
      const r = currentRows[i];
      if (r.left.text.length > maxLineChars) maxLineChars = r.left.text.length;
      if (r.right.text.length > maxLineChars) maxLineChars = r.right.text.length;
    }

    titleEl.replaceChildren(
      h("span", { class: "diff-path" }, diff.relPath),
      h("span", { class: "diff-labels" }, `${diff.leftTitle} ↔ ${diff.rightTitle}`),
    );
    leftColHead.textContent = diff.leftTitle;
    rightColHead.textContent = diff.rightTitle;

    const added = currentHunks.reduce((acc, hk) => acc + hk.newCount, 0);
    const removed = currentHunks.reduce((acc, hk) => acc + hk.oldCount, 0);
    statsEl.replaceChildren(
      h("span", { class: "diff-stat-add" }, `+${added}`),
      h("span", { class: "diff-stat-del" }, `-${removed}`),
    );

    if (currentRows.length === 0) {
      model = null;
      colHeadersEl.hidden = true;
      dividerEl.hidden = true;
      overviewEl.hidden = true;
      spacerEl.style.height = "0px";
      sliceEl.style.transform = "translate3d(0, 0, 0)";
      sliceEl.replaceChildren(h("div", { class: "diff-empty-msg" }, "Sin diferencias de contenido"));
      overviewMarkersEl.replaceChildren();
      overviewViewportEl.style.display = "none";
      navEl.hidden = true;
      toggleUnchangedBtn.hidden = true;
      return;
    }

    colHeadersEl.hidden = false;
    dividerEl.hidden = false;
    overviewEl.hidden = false;
    activeHunkIdx = currentHunks.length > 0 ? 0 : -1;
    rebuildModel();

    if (isNewDiff && currentHunks.length > 0 && model) {
      // Auto-salto al primer cambio al abrir un diff nuevo
      const firstItem = model.hunkItemIndices[0];
      bodyEl.scrollTop = firstItem >= 0 ? Math.max(0, model.offsets[firstItem] - 28) : 0;
    } else if (!isNewDiff && model) {
      const maxTop = Math.max(0, model.totalHeight - bodyEl.clientHeight);
      bodyEl.scrollTop = Math.min(prevScrollTop, maxTop);
    } else {
      bodyEl.scrollTop = 0;
    }

    renderVisibleSlice(true);
    // Re-sincronizar layout en el siguiente frame tras quitar hidden=true
    requestAnimationFrame(() => {
      if (destroyed || root.hidden) return;
      syncLayoutVars();
      renderVisibleSlice(true);
    });
  }

  // Navegación de bloques
  navPrevBtn.onclick = () => jumpToHunk(activeHunkIdx <= 0 ? currentHunks.length - 1 : activeHunkIdx - 1);
  navNextBtn.onclick = () => jumpToHunk(activeHunkIdx + 1);

  toggleUnchangedBtn.onclick = () => {
    hideUnchanged = !hideUnchanged;
    const targetHunk = activeHunkIdx >= 0 ? activeHunkIdx : 0;
    rebuildModel();
    if (currentHunks.length > 0 && model) {
      const itemIdx = model.hunkItemIndices[Math.min(targetHunk, currentHunks.length - 1)];
      if (itemIdx >= 0) {
        bodyEl.scrollTop = Math.max(0, model.offsets[itemIdx] - 28);
      }
    }
    renderVisibleSlice(true);
  };

  // Scroll vertical virtualizado
  bodyEl.addEventListener("scroll", scheduleScrollUpdate, { passive: true });

  // Atajos de teclado F7 / Shift+F7 para saltar entre cambios
  root.addEventListener("keydown", (e) => {
    if (e.key === "F7" && currentHunks.length > 0) {
      e.preventDefault();
      if (e.shiftKey) navPrevBtn.click();
      else navNextBtn.click();
    }
  });

  // Divisor central redimensionable (igual que Split Editor)
  dividerEl.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    dividerEl.setPointerCapture(e.pointerId);
    dividerEl.classList.add("dragging");
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const rect = bodyEl.getBoundingClientRect();
    const width = Math.max(1, bodyEl.clientWidth);

    const onMove = (ev: PointerEvent) => {
      const raw = (ev.clientX - rect.left) / width;
      splitRatio = Math.max(MIN_SPLIT, Math.min(MAX_SPLIT, raw));
      syncLayoutVars();
    };
    const onUp = () => {
      activeDragCleanup = null;
      dividerEl.classList.remove("dragging");
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      dividerEl.removeEventListener("pointermove", onMove);
      dividerEl.removeEventListener("pointerup", onUp);
      dividerEl.removeEventListener("pointercancel", onUp);
      dividerEl.removeEventListener("lostpointercapture", onUp);
    };
    activeDragCleanup = onUp;
    dividerEl.addEventListener("pointermove", onMove);
    dividerEl.addEventListener("pointerup", onUp);
    dividerEl.addEventListener("pointercancel", onUp);
    dividerEl.addEventListener("lostpointercapture", onUp);
  });

  dividerEl.addEventListener("dblclick", () => {
    splitRatio = 0.5;
    syncLayoutVars();
  });

  // Overview ruler click & drag para saltar rápidamente
  const scrollFromOverview = (clientY: number) => {
    if (!model || model.totalHeight <= 0) return;
    const rect = overviewEl.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
    const targetTop = ratio * model.totalHeight - bodyEl.clientHeight * 0.35;
    bodyEl.scrollTop = Math.max(0, Math.min(Math.max(0, model.totalHeight - bodyEl.clientHeight), targetTop));
    renderVisibleSlice(false);
  };

  overviewEl.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).classList.contains("diff-overview-marker")) return;
    e.preventDefault();
    overviewEl.setPointerCapture(e.pointerId);
    scrollFromOverview(e.clientY);

    const onMove = (ev: PointerEvent) => scrollFromOverview(ev.clientY);
    const onUp = () => {
      overviewEl.removeEventListener("pointermove", onMove);
      overviewEl.removeEventListener("pointerup", onUp);
      overviewEl.removeEventListener("pointercancel", onUp);
    };
    overviewEl.addEventListener("pointermove", onMove);
    overviewEl.addEventListener("pointerup", onUp);
    overviewEl.addEventListener("pointercancel", onUp);
  });

  // ResizeObserver para mantener alineados divisor, cabeceras y viewport virtualizado
  const resizeObserver = new ResizeObserver(() => {
    if (destroyed || root.hidden) return;
    syncLayoutVars();
    scheduleScrollUpdate();
  });
  resizeObserver.observe(scrollWrapEl);

  // Sincronizar altura de fila si el usuario cambia el tamaño de fuente en Ajustes
  const styleObserver = new MutationObserver(() => {
    if (destroyed || root.hidden || !activeDiff || !model) return;
    const nextH = readEditorRowHeight();
    if (nextH !== rowHeight) {
      const prevTop = bodyEl.scrollTop;
      rebuildModel();
      bodyEl.scrollTop = Math.min(prevTop, Math.max(0, model.totalHeight - bodyEl.clientHeight));
      renderVisibleSlice(true);
    }
  });
  styleObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });

  return {
    show(diff: DiffPayload) {
      root.hidden = false;
      render(diff);
    },
    hide() {
      if (!root.hidden) {
        savedScrollTop = bodyEl.scrollTop;
      }
      activeDiff = null;
      root.hidden = true;
    },
    focus() {
      if (!root.hidden) {
        bodyEl.focus({ preventScroll: true });
      }
    },
    getActive: () => activeDiff,
    destroy() {
      destroyed = true;
      activeDragCleanup?.();
      if (scrollRaf) {
        cancelAnimationFrame(scrollRaf);
        scrollRaf = 0;
      }
      resizeObserver.disconnect();
      styleObserver.disconnect();
      disposeSmoothScroll();
      inlineCache.clear();
      expandedGaps.clear();
      root.remove();
    },
  };
}
