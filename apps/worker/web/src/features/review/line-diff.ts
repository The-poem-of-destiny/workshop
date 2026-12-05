export type DiffLine =
  | { kind: "context"; text: string; oldLine: number; newLine: number }
  | { kind: "removed"; text: string; oldLine: number }
  | { kind: "added"; text: string; newLine: number };

export type DiffHunk = {
  omittedBefore: number;
  lines: DiffLine[];
};

const MAX_DP_CELLS = 120_000;
const DEFAULT_CONTEXT = 3;

function splitLines(text: string): string[] {
  if (text.length === 0) return [];
  return text.split(/\r?\n/);
}

function lcsDiffMiddle(before: string[], after: string[], oldOffset: number, newOffset: number): DiffLine[] {
  const m = before.length;
  const n = after.length;
  if (m === 0 && n === 0) return [];
  if (m * n > MAX_DP_CELLS) {
    return [
      ...before.map((text, index) => ({ kind: "removed" as const, text, oldLine: oldOffset + index + 1 })),
      ...after.map((text, index) => ({ kind: "added" as const, text, newLine: newOffset + index + 1 })),
    ];
  }

  const width = n + 1;
  const dp = new Uint32Array((m + 1) * width);
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      if (before[i] === after[j]) {
        dp[i * width + j] = (dp[(i + 1) * width + (j + 1)] ?? 0) + 1;
      } else {
        const down = dp[(i + 1) * width + j] ?? 0;
        const right = dp[i * width + (j + 1)] ?? 0;
        dp[i * width + j] = Math.max(down, right);
      }
    }
  }

  const result: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    const oldText = before[i] ?? "";
    const newText = after[j] ?? "";
    if (oldText === newText) {
      result.push({ kind: "context", text: oldText, oldLine: oldOffset + i + 1, newLine: newOffset + j + 1 });
      i += 1;
      j += 1;
    } else if ((dp[(i + 1) * width + j] ?? 0) >= (dp[i * width + (j + 1)] ?? 0)) {
      result.push({ kind: "removed", text: oldText, oldLine: oldOffset + i + 1 });
      i += 1;
    } else {
      result.push({ kind: "added", text: newText, newLine: newOffset + j + 1 });
      j += 1;
    }
  }
  while (i < m) {
    result.push({ kind: "removed", text: before[i] ?? "", oldLine: oldOffset + i + 1 });
    i += 1;
  }
  while (j < n) {
    result.push({ kind: "added", text: after[j] ?? "", newLine: newOffset + j + 1 });
    j += 1;
  }
  return result;
}

function buildHunks(lines: DiffLine[], context: number): { hunks: DiffHunk[]; omittedAfter: number } {
  const changeIndices: number[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index]?.kind !== "context") changeIndices.push(index);
  }
  if (changeIndices.length === 0) {
    return { hunks: [], omittedAfter: lines.length };
  }

  const ranges: Array<{ start: number; end: number }> = [];
  for (const idx of changeIndices) {
    const start = Math.max(0, idx - context);
    const end = Math.min(lines.length - 1, idx + context);
    const previous = ranges[ranges.length - 1];
    if (previous && start <= previous.end + 1) {
      previous.end = Math.max(previous.end, end);
    } else {
      ranges.push({ start, end });
    }
  }

  const hunks: DiffHunk[] = [];
  let cursor = 0;
  for (const range of ranges) {
    hunks.push({
      omittedBefore: range.start - cursor,
      lines: lines.slice(range.start, range.end + 1),
    });
    cursor = range.end + 1;
  }
  return { hunks, omittedAfter: lines.length - cursor };
}

const MAX_RENDERED_DIFF_LINES = 400;

function boundHunks(
  hunks: DiffHunk[],
  omittedAfter: number,
  maxLines = MAX_RENDERED_DIFF_LINES,
): { hunks: DiffHunk[]; omittedAfter: number } {
  const bounded: DiffHunk[] = [];
  let remaining = maxLines;
  let extraOmitted = 0;

  for (const hunk of hunks) {
    if (remaining <= 0) {
      extraOmitted += hunk.omittedBefore + hunk.lines.length;
      continue;
    }
    if (hunk.lines.length <= remaining) {
      bounded.push(hunk);
      remaining -= hunk.lines.length;
    } else {
      bounded.push({
        omittedBefore: hunk.omittedBefore,
        lines: hunk.lines.slice(0, remaining),
      });
      extraOmitted += hunk.lines.length - remaining;
      remaining = 0;
    }
  }

  return { hunks: bounded, omittedAfter: omittedAfter + extraOmitted };
}

export function computeLineDiff(
  beforeText: string,
  afterText: string,
  context = DEFAULT_CONTEXT,
): { hunks: DiffHunk[]; omittedAfter: number; addedCount: number; removedCount: number } {
  const beforeLines = splitLines(beforeText);
  const afterLines = splitLines(afterText);

  let prefix = 0;
  while (prefix < beforeLines.length && prefix < afterLines.length && beforeLines[prefix] === afterLines[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < beforeLines.length - prefix &&
    suffix < afterLines.length - prefix &&
    beforeLines[beforeLines.length - 1 - suffix] === afterLines[afterLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const middle = lcsDiffMiddle(
    beforeLines.slice(prefix, beforeLines.length - suffix),
    afterLines.slice(prefix, afterLines.length - suffix),
    prefix,
    prefix,
  );

  const allLines: DiffLine[] = [
    ...beforeLines.slice(0, prefix).map((text, index) => ({
      kind: "context" as const,
      text,
      oldLine: index + 1,
      newLine: index + 1,
    })),
    ...middle,
    ...beforeLines.slice(beforeLines.length - suffix).map((text, index) => ({
      kind: "context" as const,
      text,
      oldLine: beforeLines.length - suffix + index + 1,
      newLine: afterLines.length - suffix + index + 1,
    })),
  ];

  let addedCount = 0;
  let removedCount = 0;
  for (const line of middle) {
    if (line.kind === "added") addedCount += 1;
    else if (line.kind === "removed") removedCount += 1;
  }

  const raw = buildHunks(allLines, context);
  const { hunks, omittedAfter } = boundHunks(raw.hunks, raw.omittedAfter);
  return { hunks, omittedAfter, addedCount, removedCount };
}
