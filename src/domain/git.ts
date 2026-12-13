export type GitStatusCode = "M" | "U" | "A" | "D" | "R" | "C";

export interface GitFileStatus {
  path: string;
  orig_path: string | null;
  index_status: string;
  worktree_status: string;
  status: GitStatusCode;
  staged: boolean;
  unstaged: boolean;
  conflicted: boolean;
}

export interface GitStatus {
  installed: boolean;
  is_repo: boolean;
  root: string;
  branch: string;
  upstream: string | null;
  ahead: number;
  behind: number;
  detached: boolean;
  op_state: string | null;
  entries: GitFileStatus[];
}

export interface GitBranches {
  current: string;
  local: string[];
  remote: string[];
}

export interface GitStashEntry {
  index: number;
  ref_name: string;
  message: string;
}

export interface GitCommitInfo {
  hash: string;
  short_hash: string;
  author: string;
  date: string;
  message: string;
}

export interface GitCommitFile {
  status: string;
  path: string;
  old_path: string | null;
}

export type DiffHunkKind = "add" | "modify" | "delete";

export interface DiffHunk {
  kind: DiffHunkKind;
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  oldLines: string[];
  newLines: string[];
}

export interface DiffSideLine {
  type: "context" | "add" | "del" | "empty";
  lineNumber: number | null;
  text: string;
}

export interface DiffRow {
  left: DiffSideLine;
  right: DiffSideLine;
  hunkIndex: number | null;
}

export interface DiffPayload {
  id: string;
  title: string;
  relPath: string;
  repoRoot: string;
  leftTitle: string;
  rightTitle: string;
  leftText: string;
  rightText: string;
  mode: "working" | "staged" | "commit";
}

function splitLines(text: string): string[] {
  if (!text) return [];
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

interface RawOp {
  type: "eq" | "del" | "add";
  oldIdx: number;
  newIdx: number;
  text: string;
}

function computeOpsRange(
  a: string[],
  aStart: number,
  aEnd: number,
  b: string[],
  bStart: number,
  bEnd: number,
  ops: RawOp[],
): void {
  // 1. Recorte rápido de prefijo y sufijo común
  let p = 0;
  const maxCommon = Math.min(aEnd - aStart, bEnd - bStart);
  while (p < maxCommon && a[aStart + p] === b[bStart + p]) {
    ops.push({ type: "eq", oldIdx: aStart + p, newIdx: bStart + p, text: a[aStart + p] });
    p++;
  }

  let s = 0;
  const remA = aEnd - aStart - p;
  const remB = bEnd - bStart - p;
  const maxSuffix = Math.min(remA, remB);
  while (s < maxSuffix && a[aEnd - 1 - s] === b[bEnd - 1 - s]) {
    s++;
  }

  const midAStart = aStart + p;
  const midAEnd = aEnd - s;
  const midBStart = bStart + p;
  const midBEnd = bEnd - s;
  const n = midAEnd - midAStart;
  const m = midBEnd - midBStart;

  if (n === 0) {
    for (let j = midBStart; j < midBEnd; j++) {
      ops.push({ type: "add", oldIdx: midAStart, newIdx: j, text: b[j] });
    }
  } else if (m === 0) {
    for (let i = midAStart; i < midAEnd; i++) {
      ops.push({ type: "del", oldIdx: i, newIdx: midBStart, text: a[i] });
    }
  } else if (n * m <= 1_200_000) {
    // DP LCS exacto sobre el rango medio
    const w = m + 1;
    const dp = new Int32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      const row = i * w;
      const nextRow = (i + 1) * w;
      const lineA = a[midAStart + i];
      for (let j = m - 1; j >= 0; j--) {
        dp[row + j] = lineA === b[midBStart + j]
          ? dp[nextRow + j + 1] + 1
          : Math.max(dp[nextRow + j], dp[row + j + 1]);
      }
    }

    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a[midAStart + i] === b[midBStart + j]) {
        ops.push({ type: "eq", oldIdx: midAStart + i, newIdx: midBStart + j, text: a[midAStart + i] });
        i++;
        j++;
      } else if (dp[(i + 1) * w + j] >= dp[i * w + (j + 1)]) {
        ops.push({ type: "del", oldIdx: midAStart + i, newIdx: midBStart + j, text: a[midAStart + i] });
        i++;
      } else {
        ops.push({ type: "add", oldIdx: midAStart + i, newIdx: midBStart + j, text: b[midBStart + j] });
        j++;
      }
    }
    while (i < n) {
      ops.push({ type: "del", oldIdx: midAStart + i, newIdx: midBStart + j, text: a[midAStart + i] });
      i++;
    }
    while (j < m) {
      ops.push({ type: "add", oldIdx: midAStart + i, newIdx: midBStart + j, text: b[midBStart + j] });
      j++;
    }
  } else {
    // Archivos muy grandes con múltiples cambios distantes: anclas únicas (Patience-style)
    const anchors = findUniqueAnchors(a, midAStart, midAEnd, b, midBStart, midBEnd);
    if (anchors.length > 0) {
      let curA = midAStart;
      let curB = midBStart;
      for (const [ai, bi] of anchors) {
        computeOpsRange(a, curA, ai, b, curB, bi, ops);
        ops.push({ type: "eq", oldIdx: ai, newIdx: bi, text: a[ai] });
        curA = ai + 1;
        curB = bi + 1;
      }
      computeOpsRange(a, curA, midAEnd, b, curB, midBEnd, ops);
    } else {
      for (let i = midAStart; i < midAEnd; i++) {
        ops.push({ type: "del", oldIdx: i, newIdx: midBStart, text: a[i] });
      }
      for (let j = midBStart; j < midBEnd; j++) {
        ops.push({ type: "add", oldIdx: midAEnd, newIdx: j, text: b[j] });
      }
    }
  }

  for (let k = 0; k < s; k++) {
    ops.push({ type: "eq", oldIdx: midAEnd + k, newIdx: midBEnd + k, text: a[midAEnd + k] });
  }
}

/** Encuentra la subsecuencia creciente más larga de líneas que aparecen exactamente una vez en ambos rangos. */
function findUniqueAnchors(
  a: string[],
  aStart: number,
  aEnd: number,
  b: string[],
  bStart: number,
  bEnd: number,
): [number, number][] {
  const countA = new Map<string, number>();
  for (let i = aStart; i < aEnd; i++) {
    const line = a[i];
    countA.set(line, (countA.get(line) ?? 0) + 1);
  }
  const posB = new Map<string, number>();
  for (let j = bStart; j < bEnd; j++) {
    const line = b[j];
    if (countA.get(line) !== 1) continue;
    posB.set(line, posB.has(line) ? -1 : j);
  }

  const pairs: [number, number][] = [];
  for (let i = aStart; i < aEnd; i++) {
    const bi = posB.get(a[i]);
    if (bi !== undefined && bi >= 0) pairs.push([i, bi]);
  }
  if (pairs.length === 0) return [];

  // LIS sobre bi en O(k log k)
  const tails: number[] = [];
  const prev = new Int32Array(pairs.length).fill(-1);
  for (let k = 0; k < pairs.length; k++) {
    const bi = pairs[k][1];
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (pairs[tails[mid]][1] < bi) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[k] = tails[lo - 1];
    tails[lo] = k;
  }

  const res: [number, number][] = [];
  let idx = tails[tails.length - 1];
  while (idx !== -1) {
    res.push(pairs[idx]);
    idx = prev[idx];
  }
  res.reverse();
  return res;
}

function computeOps(a: string[], b: string[]): RawOp[] {
  const ops: RawOp[] = [];
  computeOpsRange(a, 0, a.length, b, 0, b.length, ops);
  return ops;
}

export function computeDiffHunks(originalText: string, modifiedText: string): DiffHunk[] {
  const a = splitLines(originalText);
  const b = splitLines(modifiedText);
  const ops = computeOps(a, b);
  const hunks: DiffHunk[] = [];

  let i = 0;
  while (i < ops.length) {
    if (ops[i].type === "eq") {
      i++;
      continue;
    }

    const oldLines: string[] = [];
    const newLines: string[] = [];
    const firstOld = ops[i].oldIdx;
    const firstNew = ops[i].newIdx;

    while (i < ops.length && ops[i].type !== "eq") {
      if (ops[i].type === "del") oldLines.push(ops[i].text);
      else newLines.push(ops[i].text);
      i++;
    }

    const kind: DiffHunkKind =
      oldLines.length > 0 && newLines.length > 0
        ? "modify"
        : newLines.length > 0
          ? "add"
          : "delete";

    hunks.push({
      kind,
      oldStart: oldLines.length > 0 ? firstOld + 1 : firstOld,
      oldCount: oldLines.length,
      newStart: newLines.length > 0 ? firstNew + 1 : firstNew,
      newCount: newLines.length,
      oldLines,
      newLines,
    });
  }

  return hunks;
}

export function computeSideBySideRows(originalText: string, modifiedText: string): {
  rows: DiffRow[];
  hunks: DiffHunk[];
} {
  const a = splitLines(originalText);
  const b = splitLines(modifiedText);
  const ops = computeOps(a, b);
  const rows: DiffRow[] = [];
  const hunks: DiffHunk[] = [];

  let i = 0;
  while (i < ops.length) {
    if (ops[i].type === "eq") {
      rows.push({
        left: { type: "context", lineNumber: ops[i].oldIdx + 1, text: ops[i].text },
        right: { type: "context", lineNumber: ops[i].newIdx + 1, text: ops[i].text },
        hunkIndex: null,
      });
      i++;
      continue;
    }

    const hunkIndex = hunks.length;
    const firstOld = ops[i].oldIdx;
    const firstNew = ops[i].newIdx;
    const dels: { line: number; text: string }[] = [];
    const adds: { line: number; text: string }[] = [];

    while (i < ops.length && ops[i].type !== "eq") {
      if (ops[i].type === "del") dels.push({ line: ops[i].oldIdx + 1, text: ops[i].text });
      else adds.push({ line: ops[i].newIdx + 1, text: ops[i].text });
      i++;
    }

    hunks.push({
      kind: dels.length > 0 && adds.length > 0 ? "modify" : adds.length > 0 ? "add" : "delete",
      oldStart: dels.length > 0 ? firstOld + 1 : firstOld,
      oldCount: dels.length,
      newStart: adds.length > 0 ? firstNew + 1 : firstNew,
      newCount: adds.length,
      oldLines: dels.map((d) => d.text),
      newLines: adds.map((ad) => ad.text),
    });

    const maxLen = Math.max(dels.length, adds.length);
    for (let k = 0; k < maxLen; k++) {
      const d = dels[k];
      const ad = adds[k];
      rows.push({
        left: d ? { type: "del", lineNumber: d.line, text: d.text } : { type: "empty", lineNumber: null, text: "" },
        right: ad ? { type: "add", lineNumber: ad.line, text: ad.text } : { type: "empty", lineNumber: null, text: "" },
        hunkIndex,
      });
    }
  }

  return { rows, hunks };
}

export function buildHunkPatch(
  relPath: string,
  hunk: DiffHunk,
  opts?: {
    isNewFile?: boolean;
    isDeletedFile?: boolean;
    leftText?: string;
    rightText?: string;
  },
): string {
  const cleanPath = relPath.replace(/\\/g, "/");
  const isNewFile = Boolean(opts?.isNewFile && hunk.oldStart === 0 && hunk.oldCount === 0);
  const isDeletedFile = Boolean(opts?.isDeletedFile && hunk.newStart === 0 && hunk.newCount === 0);
  const useCrlf = Boolean(
    opts?.leftText?.includes("\r\n") || (!opts?.leftText && opts?.rightText?.includes("\r\n")),
  );

  const oldTotal = opts?.leftText ? splitLines(opts.leftText).length : -1;
  const newTotal = opts?.rightText ? splitLines(opts.rightText).length : -1;
  const oldMissingEol =
    Boolean(opts?.leftText && !opts.leftText.endsWith("\n")) &&
    hunk.oldCount > 0 &&
    oldTotal > 0 &&
    hunk.oldStart + hunk.oldCount - 1 === oldTotal;
  const newMissingEol =
    Boolean(opts?.rightText && !opts.rightText.endsWith("\n")) &&
    hunk.newCount > 0 &&
    newTotal > 0 &&
    hunk.newStart + hunk.newCount - 1 === newTotal;

  const lines: string[] = [
    isNewFile ? "--- /dev/null" : `--- a/${cleanPath}`,
    isDeletedFile ? "+++ /dev/null" : `+++ b/${cleanPath}`,
    `@@ -${hunk.oldStart},${hunk.oldCount} +${hunk.newStart},${hunk.newCount} @@`,
  ];
  for (let i = 0; i < hunk.oldLines.length; i++) {
    const isLastWithoutEol = oldMissingEol && i === hunk.oldLines.length - 1;
    lines.push(`-${hunk.oldLines[i]}${useCrlf && !isLastWithoutEol ? "\r" : ""}`);
  }
  if (oldMissingEol) lines.push("\\ No newline at end of file");
  for (let i = 0; i < hunk.newLines.length; i++) {
    const isLastWithoutEol = newMissingEol && i === hunk.newLines.length - 1;
    lines.push(`+${hunk.newLines[i]}${useCrlf && !isLastWithoutEol ? "\r" : ""}`);
  }
  if (newMissingEol) lines.push("\\ No newline at end of file");

  return lines.join("\n") + "\n";
}
