import { Check, Copy } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { keyedItems } from "./keyedItems";
import { WorkshopLink } from "./WorkshopLink";
import "./markdown.css";

/**
 * Renders a safe Markdown subset using pure React elements (no HTML parsing):
 * paragraphs, line breaks, headings (#..######), horizontal rules, bold, italic,
 * strikethrough, inline code, fenced code blocks with language badge & copy,
 * bullet/numbered/task lists, block quotes, GFM tables, collapsible details
 * blocks (:::details 标题 ... :::), and http(s) links.
 */

type TableAlign = "left" | "center" | "right";
type ListItem = { text: string; checked?: boolean };

type Block =
  | { kind: "paragraph"; lines: string[] }
  | { kind: "heading"; level: number; text: string }
  | { kind: "hr" }
  | { kind: "quote"; lines: string[] }
  | { kind: "list"; ordered: boolean; items: ListItem[] }
  | { kind: "code"; language: string; text: string }
  | { kind: "table"; headers: string[]; alignments: TableAlign[]; rows: string[][] }
  | { kind: "details"; summary: string; blocks: Block[] };

const URL_TERMINATORS: Record<string, true> = {
  " ": true,
  "\t": true,
  "\n": true,
  "\r": true,
  "<": true,
  ">": true,
  '"': true,
  "'": true,
  "`": true,
};
const TRAILING_PUNCTUATION = ".,;:!?，。；：！？、";
const HR_RE = /^\s*(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/;
const DETAILS_OPEN_RE = /^\s*:::\s*details(?:\s+(.*))?$/iu;
const DETAILS_CLOSE_RE = /^\s*:::\s*$/;
const CODE_FENCE_RE = /^\s*```([^\s`]*).*$/;
const HEADING_RE = /^\s*(#{1,6})\s+(.+?)\s*#*\s*$/u;
const QUOTE_RE = /^\s*>\s?(.*)$/u;
const UNORDERED_RE = /^\s*[-*+]\s+(.+)$/u;
const TASK_ITEM_RE = /^\[([ xX])\]\s+(.*)$/u;
const ORDERED_RE = /^\s*\d{1,9}[.)]\s+(.+)$/u;
const TABLE_CELL_SEP_RE = /^:?-{1,}:?$/;

function externalUrl(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

function trimBareUrl(value: string): string {
  let candidate = value;
  while (candidate && TRAILING_PUNCTUATION.includes(candidate[candidate.length - 1] ?? "")) {
    candidate = candidate.slice(0, -1);
  }
  while (candidate.endsWith(")") && candidate.split(")").length > candidate.split("(").length) {
    candidate = candidate.slice(0, -1);
  }
  return candidate;
}

function ExternalAnchor({ href, children }: { href: string; children: ReactNode }): ReactNode {
  return (
    <WorkshopLink className="md-link" href={href}>
      {children}
      <span className="md-external-mark" aria-hidden="true">
        ↗
      </span>
      <span className="sr-only">（外部链接）</span>
    </WorkshopLink>
  );
}

type InlineToken = { node: ReactNode; end: number };

function inlineLink(text: string, index: number, keyBase: string, depth: number): InlineToken | null {
  if (text[index] === "[") {
    const labelEnd = text.indexOf("](", index + 1);
    const close = labelEnd >= 0 ? text.indexOf(")", labelEnd + 2) : -1;
    if (labelEnd > index + 1 && close > labelEnd + 2) {
      const href = externalUrl(text.slice(labelEnd + 2, close));
      if (href) {
        const key = `${keyBase}-link-${index}`;
        return {
          node: (
            <span key={key}>
              <ExternalAnchor href={href}>
                {renderInline(text.slice(index + 1, labelEnd), key, depth + 1, false)}
              </ExternalAnchor>
            </span>
          ),
          end: close + 1,
        };
      }
    }
  }
  if (text[index] !== "h" || (!text.startsWith("http://", index) && !text.startsWith("https://", index))) return null;
  let end = index;
  while (end < text.length && !URL_TERMINATORS[text[end] ?? ""]) end += 1;
  const candidate = trimBareUrl(text.slice(index, end));
  const href = externalUrl(candidate);
  if (!href) {
    const runEnd = Math.max(end, index + 1);
    return { node: text.slice(index, runEnd), end: runEnd };
  }
  return {
    node: (
      <span key={`${keyBase}-url-${index}`}>
        <ExternalAnchor href={href}>{candidate}</ExternalAnchor>
      </span>
    ),
    end: index + Math.max(candidate.length, 1),
  };
}

function inlineStrikethrough(
  text: string,
  index: number,
  keyBase: string,
  depth: number,
  allowLinks: boolean,
): InlineToken | null {
  if (!text.startsWith("~~", index)) return null;
  const close = text.indexOf("~~", index + 2);
  const inner = close >= 0 ? text.slice(index + 2, close) : "";
  if (close <= index + 2 || inner.trim() !== inner) return null;
  const key = `${keyBase}-del-${index}`;
  return {
    node: <del key={key}>{renderInline(inner, key, depth + 1, allowLinks)}</del>,
    end: close + 2,
  };
}

function inlineEmphasis(
  text: string,
  index: number,
  keyBase: string,
  depth: number,
  allowLinks: boolean,
): InlineToken | null {
  const character = text[index] ?? "";
  if (character !== "*" && character !== "_") return null;
  if (character === "_" && index > 0 && /[\p{L}\p{N}]/u.test(text[index - 1] ?? "")) return null;
  const pair = character + character;
  if (text.startsWith(pair, index)) {
    const strongEnd = text.indexOf(pair, index + 2);
    const strongInner = strongEnd >= 0 ? text.slice(index + 2, strongEnd) : "";
    if (strongEnd > index + 2 && strongInner.trim() === strongInner) {
      const key = `${keyBase}-strong-${index}`;
      return {
        node: <strong key={key}>{renderInline(strongInner, key, depth + 1, allowLinks)}</strong>,
        end: strongEnd + 2,
      };
    }
  }
  const emphasisEnd = text.indexOf(character, index + 1);
  const emphasisInner = emphasisEnd >= 0 ? text.slice(index + 1, emphasisEnd) : "";
  if (emphasisEnd > index + 1 && emphasisInner.trim() === emphasisInner) {
    const key = `${keyBase}-em-${index}`;
    return {
      node: <em key={key}>{renderInline(emphasisInner, key, depth + 1, allowLinks)}</em>,
      end: emphasisEnd + 1,
    };
  }
  return null;
}

function renderInline(text: string, keyBase: string, depth = 0, allowLinks = true): ReactNode[] {
  if (depth > 6) return [text];
  const nodes: ReactNode[] = [];
  let index = 0;
  let plain = "";

  const flush = (): void => {
    if (!plain) return;
    nodes.push(plain);
    plain = "";
  };

  while (index < text.length) {
    const character = text[index] ?? "";

    if (character === "`") {
      const close = text.indexOf("`", index + 1);
      if (close > index + 1) {
        flush();
        nodes.push(
          <code className="md-inline-code" key={`${keyBase}-code-${index}`}>
            {text.slice(index + 1, close)}
          </code>,
        );
        index = close + 1;
        continue;
      }
    }

    const token =
      (allowLinks ? inlineLink(text, index, keyBase, depth) : null) ??
      inlineStrikethrough(text, index, keyBase, depth, allowLinks) ??
      inlineEmphasis(text, index, keyBase, depth, allowLinks);
    if (token) {
      if (typeof token.node === "string") plain += token.node;
      else {
        flush();
        nodes.push(token.node);
      }
      index = token.end;
      continue;
    }

    plain += character;
    index += 1;
  }

  flush();
  return nodes;
}

function renderLines(lines: string[], keyBase: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  keyedItems(lines).forEach(({ item: line, key }, lineIndex) => {
    if (lineIndex > 0) nodes.push(<br key={`${keyBase}-br-${key}`} />);
    for (const node of renderInline(line, `${keyBase}-line-${key}`)) nodes.push(node);
  });
  return nodes;
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|") && !trimmed.endsWith("\\|")) trimmed = trimmed.slice(0, -1);
  const cells: string[] = [];
  let current = "";
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed[i] === "\\" && trimmed[i + 1] === "|") {
      current += "|";
      i += 1;
    } else if (trimmed[i] === "|") {
      cells.push(current.trim());
      current = "";
    } else {
      current += trimmed[i] ?? "";
    }
  }
  cells.push(current.trim());
  return cells;
}

function parseTableSeparator(line: string, expectedCols: number): TableAlign[] | null {
  if (!line.includes("|")) return null;
  const cells = splitTableRow(line);
  if (cells.length !== expectedCols || cells.length === 0) return null;
  const alignments: TableAlign[] = [];
  for (const cell of cells) {
    if (!TABLE_CELL_SEP_RE.test(cell)) return null;
    const left = cell.startsWith(":");
    const right = cell.endsWith(":");
    if (left && right) alignments.push("center");
    else if (right) alignments.push("right");
    else alignments.push("left");
  }
  return alignments;
}

function isTableBodyLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed || !trimmed.includes("|")) return false;
  if (CODE_FENCE_RE.test(line) || HEADING_RE.test(line) || HR_RE.test(line) || QUOTE_RE.test(line)) return false;
  if (DETAILS_OPEN_RE.test(line) || DETAILS_CLOSE_RE.test(line)) return false;
  return true;
}

function normalizeRowCells(cells: string[], colCount: number): string[] {
  if (cells.length === colCount) return cells;
  if (cells.length > colCount) return cells.slice(0, colCount);
  return [...cells, ...Array.from({ length: colCount - cells.length }, () => "")];
}

function parseTableAt(lines: string[], startIndex: number): { block: Block; nextIndex: number } | null {
  const headerLine = lines[startIndex] ?? "";
  const separatorLine = lines[startIndex + 1];
  if (!separatorLine || !headerLine.includes("|")) return null;
  const headers = splitTableRow(headerLine);
  const alignments = parseTableSeparator(separatorLine, headers.length);
  if (!alignments) return null;

  const rows: string[][] = [];
  let cursor = startIndex + 2;
  while (cursor < lines.length && isTableBodyLine(lines[cursor] ?? "")) {
    rows.push(normalizeRowCells(splitTableRow(lines[cursor] ?? ""), headers.length));
    cursor += 1;
  }
  return {
    block: { kind: "table", headers, alignments, rows },
    nextIndex: cursor,
  };
}

function parseDetailsAt(lines: string[], startIndex: number, depth: number): { block: Block; nextIndex: number } {
  const openMatch = DETAILS_OPEN_RE.exec(lines[startIndex] ?? "");
  const summary = openMatch?.[1]?.trim() || "展开详情";
  const inner: string[] = [];
  let cursor = startIndex + 1;
  let nested = 0;
  let inCode = false;

  while (cursor < lines.length) {
    const current = lines[cursor] ?? "";
    if (CODE_FENCE_RE.test(current)) {
      inCode = !inCode;
      inner.push(current);
      cursor += 1;
      continue;
    }
    if (!inCode && DETAILS_OPEN_RE.test(current)) {
      nested += 1;
      inner.push(current);
      cursor += 1;
      continue;
    }
    if (!inCode && DETAILS_CLOSE_RE.test(current)) {
      if (nested === 0) {
        cursor += 1;
        break;
      }
      nested -= 1;
    }
    inner.push(current);
    cursor += 1;
  }

  return {
    block: {
      kind: "details",
      summary,
      blocks: depth < 4 ? parseBlocks(inner.join("\n"), depth + 1) : [{ kind: "paragraph", lines: inner }],
    },
    nextIndex: cursor,
  };
}

function parseListItem(raw: string, ordered: boolean): ListItem {
  if (!ordered) {
    const task = TASK_ITEM_RE.exec(raw);
    if (task) {
      return { text: task[2] ?? "", checked: (task[1] ?? "").toLowerCase() === "x" };
    }
  }
  return { text: raw };
}

function parseBlocks(source: string, depth = 0): Block[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let quote: string[] = [];
  let list: { ordered: boolean; items: ListItem[] } | null = null;
  let code: { language: string; lines: string[] } | null = null;

  const flushParagraph = (): void => {
    if (!paragraph.length) return;
    blocks.push({ kind: "paragraph", lines: paragraph });
    paragraph = [];
  };
  const flushQuote = (): void => {
    if (!quote.length) return;
    blocks.push({ kind: "quote", lines: quote });
    quote = [];
  };
  const flushList = (): void => {
    if (!list) return;
    blocks.push({ kind: "list", ordered: list.ordered, items: list.items });
    list = null;
  };
  const flushText = (): void => {
    flushParagraph();
    flushQuote();
    flushList();
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";

    if (code) {
      if (/^\s*```\s*$/.test(line)) {
        blocks.push({ kind: "code", language: code.language, text: code.lines.join("\n") });
        code = null;
      } else {
        code.lines.push(line);
      }
      continue;
    }

    const fence = CODE_FENCE_RE.exec(line);
    if (fence) {
      flushText();
      code = { language: (fence[1] ?? "").trim(), lines: [] };
      continue;
    }

    if (!line.trim()) {
      flushText();
      continue;
    }

    if (DETAILS_OPEN_RE.test(line)) {
      flushText();
      const parsed = parseDetailsAt(lines, i, depth);
      blocks.push(parsed.block);
      i = parsed.nextIndex - 1;
      continue;
    }

    if (HR_RE.test(line)) {
      flushText();
      blocks.push({ kind: "hr" });
      continue;
    }

    const heading = HEADING_RE.exec(line);
    if (heading) {
      flushText();
      blocks.push({ kind: "heading", level: heading[1]?.length ?? 1, text: heading[2] ?? "" });
      continue;
    }

    const table = parseTableAt(lines, i);
    if (table) {
      flushText();
      blocks.push(table.block);
      i = table.nextIndex - 1;
      continue;
    }

    const quoteMatch = QUOTE_RE.exec(line);
    if (quoteMatch) {
      flushParagraph();
      flushList();
      quote.push(quoteMatch[1] ?? "");
      continue;
    }
    flushQuote();

    const unordered = UNORDERED_RE.exec(line);
    if (unordered) {
      flushParagraph();
      if (list?.ordered) flushList();
      list = list ?? { ordered: false, items: [] };
      list.items.push(parseListItem(unordered[1] ?? "", false));
      continue;
    }

    const ordered = ORDERED_RE.exec(line);
    if (ordered) {
      flushParagraph();
      if (list && !list.ordered) flushList();
      list = list ?? { ordered: true, items: [] };
      list.items.push(parseListItem(ordered[1] ?? "", true));
      continue;
    }

    flushList();
    paragraph.push(line);
  }

  if (code) blocks.push({ kind: "code", language: code.language, text: code.lines.join("\n") });
  flushText();
  return blocks;
}

function CodeBlock({ language, text }: { language: string; text: string }) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = () => {
    const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
    if (!clipboard?.writeText) return;
    void clipboard
      .writeText(text)
      .then(() => {
        setCopied(true);
        if (timerRef.current !== null) window.clearTimeout(timerRef.current);
        timerRef.current = window.setTimeout(() => setCopied(false), 1800);
      })
      .catch(() => undefined);
  };

  return (
    <div className="md-code-wrap">
      <div className="md-code-header">
        <span className="md-code-lang">{language || "代码"}</span>
        <button type="button" className={`md-code-copy${copied ? " is-copied" : ""}`} onClick={handleCopy}>
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          <span>{copied ? "已复制" : "复制"}</span>
        </button>
      </div>
      <pre className="md-code-block">
        <code>{text}</code>
      </pre>
    </div>
  );
}

function renderTableBlock(block: Extract<Block, { kind: "table" }>, key: string): ReactNode {
  return (
    <div key={key} className="md-table-wrap">
      <table className="md-table">
        <thead>
          <tr>
            {keyedItems(block.headers).map(({ item: cell, key: cellKey }, colIdx) => {
              const align = block.alignments[colIdx] ?? "left";
              return (
                <th key={`${key}-th-${cellKey}`} className={align !== "left" ? `md-align-${align}` : undefined}>
                  {renderInline(cell, `${key}-th-${cellKey}`)}
                </th>
              );
            })}
          </tr>
        </thead>
        {block.rows.length > 0 ? (
          <tbody>
            {keyedItems(block.rows).map(({ item: row, key: rowKey }) => (
              <tr key={`${key}-tr-${rowKey}`}>
                {keyedItems(row).map(({ item: cell, key: cellKey }, colIdx) => {
                  const align = block.alignments[colIdx] ?? "left";
                  return (
                    <td
                      key={`${key}-td-${rowKey}-${cellKey}`}
                      className={align !== "left" ? `md-align-${align}` : undefined}
                    >
                      {renderInline(cell, `${key}-td-${rowKey}-${cellKey}`)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        ) : null}
      </table>
    </div>
  );
}

function renderBlock(block: Block, key: string): ReactNode {
  switch (block.kind) {
    case "paragraph":
      return <p key={key}>{renderLines(block.lines, key)}</p>;
    case "heading": {
      const Heading = block.level === 1 ? "h4" : block.level === 2 ? "h5" : "h6";
      return (
        <Heading key={key} className={`md-heading md-heading-${block.level}`}>
          {renderInline(block.text, key)}
        </Heading>
      );
    }
    case "hr":
      return <hr key={key} className="md-hr" />;
    case "quote":
      return (
        <blockquote key={key} className="md-quote">
          <p>{renderLines(block.lines, key)}</p>
        </blockquote>
      );
    case "list": {
      const List = block.ordered ? "ol" : "ul";
      const hasTask = block.items.some((item) => item.checked !== undefined);
      return (
        <List key={key} className={hasTask ? "md-list md-task-list" : "md-list"}>
          {keyedItems(block.items).map(({ item, key: itemKey }) => {
            const fullKey = `${key}-item-${itemKey}`;
            if (item.checked !== undefined) {
              return (
                <li key={fullKey} className="md-task-item">
                  <span className={item.checked ? "md-task-box is-checked" : "md-task-box"} aria-hidden="true">
                    {item.checked ? <Check /> : null}
                  </span>
                  <span className="sr-only">{item.checked ? "已完成：" : "未完成："}</span>
                  <span className={item.checked ? "md-task-text is-checked" : "md-task-text"}>
                    {renderInline(item.text, fullKey)}
                  </span>
                </li>
              );
            }
            return <li key={fullKey}>{renderInline(item.text, fullKey)}</li>;
          })}
        </List>
      );
    }
    case "code":
      return <CodeBlock key={key} language={block.language} text={block.text} />;
    case "table":
      return renderTableBlock(block, key);
    case "details":
      return (
        <details key={key} className="md-details">
          <summary>{renderInline(block.summary, `${key}-summary`)}</summary>
          <div className="md-details-body">
            {keyedItems(block.blocks).map(({ item: child, key: childKey }) =>
              renderBlock(child, `${key}-child-${childKey}`),
            )}
          </div>
        </details>
      );
  }
}

export function plainMarkdownExcerpt(
  text: string | null | undefined,
  fallback: string,
  limit?: number,
  options?: { preserveLines?: boolean },
): string {
  const preserveLines = Boolean(options?.preserveLines);
  const cleaned = text
    ?.replace(/\r\n?/g, "\n")
    .replace(/```[\s\S]*?```/g, preserveLines ? "\n" : " ")
    .replace(/^\s*:::\s*details\s*/gim, "")
    .replace(/^\s*:::\s*$/gm, preserveLines ? "\n" : " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/gm, (_, heading: string) =>
      preserveLines || /[：:。！？!?]$/.test(heading) ? heading : `${heading}：`,
    )
    .replace(/^\s{0,3}>\s*/gm, "")
    .replace(/^\s{0,3}[-*+]\s+(?:\[[ xX]\]\s+)?/gm, preserveLines ? "• " : "")
    .replace(/^\s*\|?(?:\s*:?-{1,}:?\s*\|)+\s*$/gm, preserveLines ? "\n" : " ")
    .replace(/\|/g, " ")
    .replace(/[*_`~]/g, "");
  const plain = preserveLines
    ? cleaned
        ?.split("\n")
        .map((line) => line.replace(/[ \t]+/g, " ").trim())
        .join("\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim()
    : cleaned?.replace(/\s+/g, " ").trim();
  if (!plain) return fallback;
  return limit !== undefined && plain.length > limit ? `${plain.slice(0, limit).trimEnd()}…` : plain;
}

export function Markdown({ text, className }: { text: string; className?: string }) {
  const blocks = useMemo(() => parseBlocks(text), [text]);
  return (
    <div className={className ? `markdown ${className}` : "markdown"}>
      {keyedItems(blocks).map(({ item: block, key }) => renderBlock(block, key))}
    </div>
  );
}
