import type { DiffHunk, DiffHunkKind, DiffPayload, DiffRow } from "./git";

export interface InlineSegment {
  text: string;
  changed: boolean;
}

export interface InlineWordDiff {
  left: InlineSegment[];
  right: InlineSegment[];
}

export interface GapExpansion {
  all?: boolean;
  top: number;
  bottom: number;
}

export interface DiffHunkBarItem {
  kind: "hunk-bar";
  hunkIndex: number;
  hunk: DiffHunk;
  height: number;
}

export interface DiffRowItem {
  kind: "row";
  rowIndex: number;
  row: DiffRow;
  height: number;
}

export interface DiffGapItem {
  kind: "gap";
  gapId: string;
  /** Rango original del bloque colapsable [startRow, endRow) */
  startRow: number;
  endRow: number;
  /** Rango todavía oculto [hiddenStart, hiddenEnd) */
  hiddenStart: number;
  hiddenEnd: number;
  hiddenCount: number;
  /** true si el gap tiene filas arriba para expandir hacia arriba (debajo de un hunk) */
  canExpandDown: boolean;
  /** true si el gap tiene filas abajo para expandir hacia abajo (encima de un hunk) */
  canExpandUp: boolean;
  height: number;
}

export type DiffDisplayItem = DiffHunkBarItem | DiffRowItem | DiffGapItem;

export interface OverviewMarker {
  hunkIndex: number;
  kind: DiffHunkKind;
  /** Posición normalizada 0..1 */
  topRatio: number;
  /** Altura normalizada 0..1 */
  heightRatio: number;
  /** Offset Y exacto en px para hacer scroll al hacer clic */
  targetY: number;
}

export interface DiffDisplayModel {
  items: DiffDisplayItem[];
  /** Offsets acumulados: offsets[i] es la posición Y de items[i]; offsets[items.length] === totalHeight */
  offsets: Float64Array;
  totalHeight: number;
  /** Índice en `items` del inicio de cada hunk (hunk-bar o primera fila del hunk) */
  hunkItemIndices: number[];
  /** Marcadores para el Overview Ruler */
  overviewMarkers: OverviewMarker[];
  /** Número total de filas actualmente ocultas en gaps colapsados */
  hiddenRowCount: number;
}

export interface BuildDisplayModelOptions {
  mode: DiffPayload["mode"];
  hideUnchanged: boolean;
  contextLines?: number;
  rowHeight?: number;
  hunkBarHeight?: number;
  gapHeight?: number;
  expandedGaps?: ReadonlyMap<string, GapExpansion>;
}

const MAX_INLINE_DIFF_CHARS = 800;
const MAX_INLINE_DP_CELLS = 24_000;
const MIN_COLLAPSE_LINES = 4;
const TOKEN_RE = /[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu;

function mergeSegments(segs: InlineSegment[]): InlineSegment[] {
  const out: InlineSegment[] = [];
  for (const seg of segs) {
    if (!seg.text) continue;
    const last = out[out.length - 1];
    if (last && last.changed === seg.changed) {
      last.text += seg.text;
    } else {
      out.push({ text: seg.text, changed: seg.changed });
    }
  }
  return out;
}

/**
 * Calcula resaltado inline a nivel de palabra/token entre una línea eliminada y una agregada.
 * Protegido contra líneas minificadas muy largas y evita ruido cuando las líneas no se parecen.
 */
export function computeInlineWordDiff(oldText: string, newText: string): InlineWordDiff {
  if (oldText === newText) {
    return {
      left: oldText ? [{ text: oldText, changed: false }] : [],
      right: newText ? [{ text: newText, changed: false }] : [],
    };
  }
  if (!oldText || !newText || oldText.length + newText.length > MAX_INLINE_DIFF_CHARS) {
    return {
      left: oldText ? [{ text: oldText, changed: false }] : [],
      right: newText ? [{ text: newText, changed: false }] : [],
    };
  }

  const a = oldText.match(TOKEN_RE) ?? [];
  const b = newText.match(TOKEN_RE) ?? [];

  let p = 0;
  const minLen = Math.min(a.length, b.length);
  while (p < minLen && a[p] === b[p]) p++;

  let s = 0;
  const maxS = minLen - p;
  while (s < maxS && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;

  const midA = a.slice(p, a.length - s);
  const midB = b.slice(p, b.length - s);

  const leftSegs: InlineSegment[] = [];
  const rightSegs: InlineSegment[] = [];

  for (let k = 0; k < p; k++) {
    leftSegs.push({ text: a[k], changed: false });
    rightSegs.push({ text: b[k], changed: false });
  }

  let matchedNonWsChars = 0;
  for (let k = 0; k < p; k++) {
    if (a[k].trim()) matchedNonWsChars += a[k].length;
  }
  for (let k = 0; k < s; k++) {
    const tok = a[a.length - 1 - k];
    if (tok.trim()) matchedNonWsChars += tok.length;
  }

  if (midA.length === 0 || midB.length === 0 || midA.length * midB.length > MAX_INLINE_DP_CELLS) {
    for (const t of midA) leftSegs.push({ text: t, changed: true });
    for (const t of midB) rightSegs.push({ text: t, changed: true });
  } else {
    const n = midA.length;
    const m = midB.length;
    const w = m + 1;
    const dp = new Int32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      const row = i * w;
      const next = (i + 1) * w;
      for (let j = m - 1; j >= 0; j--) {
        dp[row + j] = midA[i] === midB[j]
          ? dp[next + j + 1] + 1
          : Math.max(dp[next + j], dp[row + j + 1]);
      }
    }

    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (midA[i] === midB[j]) {
        leftSegs.push({ text: midA[i], changed: false });
        rightSegs.push({ text: midB[j], changed: false });
        if (midA[i].trim()) matchedNonWsChars += midA[i].length;
        i++;
        j++;
      } else if (dp[(i + 1) * w + j] >= dp[i * w + (j + 1)]) {
        leftSegs.push({ text: midA[i], changed: true });
        i++;
      } else {
        rightSegs.push({ text: midB[j], changed: true });
        j++;
      }
    }
    while (i < n) {
      leftSegs.push({ text: midA[i], changed: true });
      i++;
    }
    while (j < m) {
      rightSegs.push({ text: midB[j], changed: true });
      j++;
    }
  }

  for (let k = s - 1; k >= 0; k--) {
    const tok = a[a.length - 1 - k];
    leftSegs.push({ text: tok, changed: false });
    rightSegs.push({ text: tok, changed: false });
  }

  // Si casi nada coincide entre ambas líneas, evitar micro-resaltados ruidosos de puntuación
  const totalNonWs = Math.max(1, oldText.replace(/\s+/g, "").length + newText.replace(/\s+/g, "").length);
  if ((matchedNonWsChars * 2) / totalNonWs < 0.2) {
    return {
      left: [{ text: oldText, changed: false }],
      right: [{ text: newText, changed: false }],
    };
  }

  return {
    left: mergeSegments(leftSegs),
    right: mergeSegments(rightSegs),
  };
}

/**
 * Construye el modelo plano de visualización con:
 * - Plegado opcional de regiones sin cambios (estilo VS Code hideUnchangedRegions)
 * - Barras de acción de hunk
 * - Offsets acumulados para virtualización O(log N)
 * - Marcadores proporcionales para el Overview Ruler
 */
export function buildDiffDisplayModel(
  rows: DiffRow[],
  hunks: DiffHunk[],
  opts: BuildDisplayModelOptions,
): DiffDisplayModel {
  const contextLines = opts.contextLines ?? 4;
  const rowHeight = opts.rowHeight ?? 22;
  const hunkBarHeight = opts.hunkBarHeight ?? 30;
  const gapHeight = opts.gapHeight ?? 28;
  const expandedGaps = opts.expandedGaps;

  const items: DiffDisplayItem[] = [];
  const hunkItemIndices: number[] = new Array(hunks.length).fill(-1);
  const hunkRowRanges: { startItem: number; endItem: number; hunkIndex: number; kind: DiffHunkKind }[] = [];
  let hiddenRowCount = 0;

  const pushRow = (rowIndex: number) => {
    const row = rows[rowIndex];
    if (row.hunkIndex !== null) {
      const hi = row.hunkIndex;
      if (hunkItemIndices[hi] === -1) {
        if (opts.mode !== "commit") {
          hunkItemIndices[hi] = items.length;
          items.push({ kind: "hunk-bar", hunkIndex: hi, hunk: hunks[hi], height: hunkBarHeight });
        } else {
          hunkItemIndices[hi] = items.length;
        }
        hunkRowRanges.push({
          startItem: items.length,
          endItem: items.length + 1,
          hunkIndex: hi,
          kind: hunks[hi].kind,
        });
      } else {
        const lastRange = hunkRowRanges[hunkRowRanges.length - 1];
        if (lastRange && lastRange.hunkIndex === hi) {
          lastRange.endItem = items.length + 1;
        }
      }
    }
    items.push({ kind: "row", rowIndex, row, height: rowHeight });
  };

  if (!opts.hideUnchanged || hunks.length === 0) {
    for (let i = 0; i < rows.length; i++) {
      pushRow(i);
    }
  } else {
    let i = 0;
    while (i < rows.length) {
      if (rows[i].hunkIndex !== null) {
        pushRow(i);
        i++;
        continue;
      }

      // Inicio de una corrida de líneas sin cambios [runStart, runEnd)
      const runStart = i;
      while (i < rows.length && rows[i].hunkIndex === null) i++;
      const runEnd = i;

      const hasAboveHunk = runStart > 0;
      const hasBelowHunk = runEnd < rows.length;
      const keepTop = hasAboveHunk ? Math.min(contextLines, runEnd - runStart) : 0;
      const keepBottom = hasBelowHunk ? Math.min(contextLines, Math.max(0, runEnd - runStart - keepTop)) : 0;

      const gapStart = runStart + keepTop;
      const gapEnd = runEnd - keepBottom;
      const rawGapCount = gapEnd - gapStart;

      // Contexto superior visible
      for (let k = runStart; k < gapStart; k++) pushRow(k);

      if (rawGapCount < MIN_COLLAPSE_LINES) {
        for (let k = gapStart; k < gapEnd; k++) pushRow(k);
      } else {
        const gapId = `${gapStart}:${gapEnd}`;
        const exp = expandedGaps?.get(gapId);
        if (exp?.all) {
          for (let k = gapStart; k < gapEnd; k++) pushRow(k);
        } else {
          const revealTop = Math.min(rawGapCount, Math.max(0, exp?.top ?? 0));
          const revealBottom = Math.min(rawGapCount - revealTop, Math.max(0, exp?.bottom ?? 0));
          const hiddenStart = gapStart + revealTop;
          const hiddenEnd = gapEnd - revealBottom;
          const hiddenCount = hiddenEnd - hiddenStart;

          for (let k = gapStart; k < hiddenStart; k++) pushRow(k);

          if (hiddenCount <= 2) {
            for (let k = hiddenStart; k < hiddenEnd; k++) pushRow(k);
          } else {
            hiddenRowCount += hiddenCount;
            items.push({
              kind: "gap",
              gapId,
              startRow: gapStart,
              endRow: gapEnd,
              hiddenStart,
              hiddenEnd,
              hiddenCount,
              canExpandDown: hasAboveHunk,
              canExpandUp: hasBelowHunk,
              height: gapHeight,
            });
          }

          for (let k = hiddenEnd; k < gapEnd; k++) pushRow(k);
        }
      }

      // Contexto inferior visible
      for (let k = gapEnd; k < runEnd; k++) pushRow(k);
    }
  }

  const offsets = new Float64Array(items.length + 1);
  let y = 0;
  for (let idx = 0; idx < items.length; idx++) {
    offsets[idx] = y;
    y += items[idx].height;
  }
  offsets[items.length] = y;
  const totalHeight = y;

  const overviewMarkers: OverviewMarker[] = [];
  if (totalHeight > 0) {
    for (const r of hunkRowRanges) {
      const startY = offsets[r.startItem];
      const endY = offsets[r.endItem];
      const navItemIdx = hunkItemIndices[r.hunkIndex];
      overviewMarkers.push({
        hunkIndex: r.hunkIndex,
        kind: r.kind,
        topRatio: startY / totalHeight,
        heightRatio: Math.max(0, (endY - startY) / totalHeight),
        targetY: navItemIdx >= 0 ? offsets[navItemIdx] : startY,
      });
    }
  }

  return {
    items,
    offsets,
    totalHeight,
    hunkItemIndices,
    overviewMarkers,
    hiddenRowCount,
  };
}

/**
 * Encuentra el rango [startIndex, endIndex) de elementos visibles en un viewport virtualizado.
 */
export function computeVisibleRange(
  offsets: Float64Array,
  scrollTop: number,
  viewportHeight: number,
  overscanPx = 360,
): { startIndex: number; endIndex: number } {
  const count = offsets.length - 1;
  if (count <= 0) return { startIndex: 0, endIndex: 0 };

  const minY = Math.max(0, scrollTop - overscanPx);
  const maxY = scrollTop + Math.max(viewportHeight, 1) + overscanPx;

  // Primer índice i tal que offsets[i + 1] > minY
  let lo = 0;
  let hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (offsets[mid + 1] <= minY) lo = mid + 1;
    else hi = mid;
  }
  const startIndex = lo;

  // Primer índice j tal que offsets[j] >= maxY
  lo = startIndex;
  hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (offsets[mid] < maxY) lo = mid + 1;
    else hi = mid;
  }
  const endIndex = Math.min(count, Math.max(startIndex, lo));

  return { startIndex, endIndex };
}

/**
 * Devuelve el índice de hunk activo más cercano a la posición actual de scroll.
 */
export function findActiveHunkAtScroll(
  hunkItemIndices: number[],
  offsets: Float64Array,
  scrollTop: number,
  thresholdPx = 40,
): number {
  if (hunkItemIndices.length === 0) return -1;
  const target = scrollTop + thresholdPx;
  let active = 0;
  for (let i = 0; i < hunkItemIndices.length; i++) {
    const itemIdx = hunkItemIndices[i];
    if (itemIdx >= 0 && offsets[itemIdx] <= target) {
      active = i;
    } else if (itemIdx >= 0 && offsets[itemIdx] > target) {
      break;
    }
  }
  return active;
}
