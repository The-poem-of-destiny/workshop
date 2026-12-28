type DiffLine = { kind: "added" | "removed" | "context"; text: string; position: number };
type DiffHunk = { omittedBefore: number; lines: DiffLine[] };

const MAX_DP_CELLS = 120_000;
const MAX_RENDERED_DIFF_LINES = 400;

export function computeLineDiff(beforeText: string, afterText: string, context = 3) {
  const before = beforeText ? beforeText.split(/\r?\n/) : [];
  const after = afterText ? afterText.split(/\r?\n/) : [];
  const hunks: DiffHunk[] = [];
  let position = 0;
  let lastEnd = 0;
  let rendered = 0;
  let addedCount = 0;
  let removedCount = 0;
  let trailing = 0;
  const pending: DiffLine[] = [];

  function display(line: DiffLine) {
    if (rendered === MAX_RENDERED_DIFF_LINES) return;
    const omittedBefore = line.position - lastEnd;
    if (!hunks.length || omittedBefore > 0) hunks.push({ omittedBefore, lines: [] });
    hunks[hunks.length - 1]!.lines.push(line);
    rendered++;
    lastEnd = line.position + 1;
  }

  // Only the last k unmatched context lines can still fall into a future hunk.
  function emit(kind: DiffLine["kind"], text: string) {
    const line = { kind, text, position: position++ };
    if (kind === "added") addedCount++;
    if (kind === "removed") removedCount++;
    if (rendered === MAX_RENDERED_DIFF_LINES) return;
    if (kind !== "context") {
      for (const row of pending) display(row);
      pending.length = 0;
      display(line);
      trailing = context;
    } else if (trailing > 0) {
      display(line);
      trailing--;
    } else if (context > 0) {
      pending.push(line);
      if (pending.length > context) pending.shift();
    }
  }

  let prefix = 0;
  while (prefix < before.length && before[prefix] === after[prefix]) emit("context", before[prefix++]!);
  let m = before.length - prefix;
  let n = after.length - prefix;
  while (m > 0 && n > 0 && before[prefix + m - 1] === after[prefix + n - 1]) {
    m--;
    n--;
  }

  let i = 0;
  let j = 0;
  if (m && n && m * n <= MAX_DP_CELLS) {
    const width = n + 1;
    const dp = new Uint32Array((m + 1) * width);
    for (let row = m - 1; row >= 0; row--) {
      for (let col = n - 1; col >= 0; col--) {
        const pos = row * width + col;
        dp[pos] =
          before[prefix + row] === after[prefix + col]
            ? dp[pos + width + 1]! + 1
            : Math.max(dp[pos + width]!, dp[pos + 1]!);
      }
    }
    while (i < m && j < n) {
      const pos = i * width + j;
      if (before[prefix + i] === after[prefix + j]) {
        emit("context", before[prefix + i++]!);
        j++;
      } else if (dp[pos + width]! >= dp[pos + 1]!) emit("removed", before[prefix + i++]!);
      else emit("added", after[prefix + j++]!);
    }
  }
  while (i < m) emit("removed", before[prefix + i++]!);
  while (j < n) emit("added", after[prefix + j++]!);
  while (prefix + i < before.length) emit("context", before[prefix + i++]!);
  return { hunks, omittedAfter: position - lastEnd, addedCount, removedCount };
}
