const DM = "destined_meta";
const FM_RE = /^---[ \t]*$/;
const NUM_RE = /^[+-]?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i;
const BLOCK_RE = /^[|>][+-]?\d*$/;
const TOP_META_RE = /^(["']?)destined_meta\1\s*:(?:\s|$)/;
const FLOW_META_RE = /(?:^|[{,\s])(["']?)destined_meta\1\s*:/;
const FLOW_WS_RE = /(?:[ \t\r\n]+|#[^\r\n]*)*/y;
const Q_RE = /"(?:\\.|[^"\\])*"|'(?:''|[^'])*'/y;
const STRIP_RE = /^((?:"(?:\\.|[^"\\])*(?:"|$)|'(?:''|[^'])*(?:'|$)|[^"'#\s]+#*|[ \t]+(?![ \t]*#))*)/;
const KV_RE = /^(?:"(?:\\.|[^"\\])*"|'(?:''|[^'])*'|([^{}[\]"':](?:[^:]|:(?=\S))*?))[ \t]*:(?:([ \t].*)|$)/;
const SCALARS = { "": null, null: null, "~": null, true: true, false: false };
const ENUMS = [
  ["mode", "conflict|override"],
  ["kind", "worldbook|regex", 1],
  ["match", "exact|prefix|tag|id", 1],
];

const ownProp = Object.prototype.hasOwnProperty;
const hasOwn = (o, k) => o !== null && o !== undefined && ownProp.call(o, k);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && Boolean(v.trim());
const isSeq = (s) => s === "-" || s.startsWith("- ") || s.startsWith("-\t");
const stripComment = (s) => STRIP_RE.exec(s)[1];
const mark = (st, p, o) => !st.offsets.has(p) && st.offsets.set(p, o);
const fail = (msg, offset) => {
  throw Object.assign(new Error(msg), { yamlOffset: offset });
};
const indentOf = (s, off) => {
  const i = s.match(/^ */)[0].length;
  return s[i] === "\t" ? fail("缩进不能用 Tab", off + i) : i;
};
const parseScalar = (s) => {
  const t = s.trim();
  const l = t.toLowerCase();
  return hasOwn(SCALARS, l) ? SCALARS[l] : NUM_RE.test(t) ? Number(t) : t;
};
const recordKey = (st, obj, path, k, off) => {
  const cp = path ? `${path}.${k}` : k;
  if (!path && k === DM && hasOwn(obj, k)) st.dupRoot.push({ key: k, offset: off });
  mark(st, cp, off);
  return cp;
};

function readQuoted(src, start, base = 0) {
  Q_RE.lastIndex = start;
  const s = Q_RE.exec(src)?.[0];
  if (!s) fail("引号未闭合", base + start);
  try {
    return { value: s[0] === "'" ? s.slice(1, -1).replace(/''/g, "'") : JSON.parse(s), end: Q_RE.lastIndex };
  } catch {
    fail("转义无效", base + start);
  }
}

function splitKv(text, off) {
  const m = KV_RE.exec(text);
  const k = m && (m[1] ? m[1].trim() : readQuoted(text, 0, off).value);
  const r = m?.[2] ?? "";
  return k ? { k, r, ro: off + text.length - r.length } : null;
}

function looksLikeDestinedMetaBlock(raw) {
  let base = -1;
  let flow = "";
  for (const line of raw.split(/\r\n?|\n/)) {
    const clean = stripComment(line);
    const t = clean.trim();
    if (!t || t === "---") continue;
    if (t === "...") break;
    const ind = clean.length - clean.trimStart().length;
    if (base < 0) [base, flow] = [ind, t[0] === "{" ? t : ""];
    else if (flow) flow += ` ${t}`;
    if (ind === base && TOP_META_RE.test(t)) return true;
  }
  return Boolean(flow) && FLOW_META_RE.test(flow);
}

function flowAtom(fc, stop, scalar) {
  const { src } = fc;
  if (src[fc.p] === '"' || src[fc.p] === "'") {
    const q = readQuoted(src, fc.p);
    fc.p = q.end;
    return q.value;
  }
  const s = fc.p;
  while (fc.p < src.length && !stop.includes(src[fc.p])) {
    if (src[fc.p] === "#" && fc.p > s && (src[fc.p - 1] === " " || src[fc.p - 1] === "\t")) break;
    fc.p += 1;
  }
  const raw = src.slice(s, fc.p);
  return scalar ? parseScalar(raw) : raw.trim();
}

function flowSkip(fc) {
  FLOW_WS_RE.lastIndex = fc.p;
  fc.p += FLOW_WS_RE.exec(fc.src)[0].length;
}

function flowVal(fc, path) {
  flowSkip(fc);
  const { src } = fc;
  const ch = src[fc.p];
  if (!ch) fail("flow 语法错误", fc.p);
  if (ch !== "{" && ch !== "[") return flowAtom(fc, ",}]\r\n", true);
  const [isArr, close, out] = ch === "[" ? [true, "]", []] : [false, "}", {}];
  const open = fc.p;
  fc.p += 1;
  for (flowSkip(fc); fc.p < src.length && src[fc.p] !== close; flowSkip(fc)) {
    if (isArr) {
      const ip = `${path}[${out.length}]`;
      mark(fc.st, ip, fc.p);
      out.push(flowVal(fc, ip));
    } else {
      const ko = fc.p;
      const k = flowAtom(fc, ":,{}[]\r\n", false);
      flowSkip(fc);
      if (!k || src[fc.p] !== ":") fail("flow 语法错误", ko);
      fc.p += 1;
      flowSkip(fc);
      const cp = recordKey(fc.st, out, path, k, ko);
      out[k] = src[fc.p] === "," || src[fc.p] === "}" ? null : flowVal(fc, cp);
    }
    flowSkip(fc);
    if (src[fc.p] === ",") fc.p += 1;
    else if (src[fc.p] !== close) fail("flow 语法错误", fc.p);
  }
  if (src[fc.p] !== close) fail("flow 未闭合", open);
  fc.p += 1;
  return out;
}

function peekLine(st) {
  for (; st.idx < st.lines.length; st.idx += 1) {
    const { text, offset } = st.lines[st.idx];
    const clean = stripComment(text);
    const t = clean.trim();
    if (!t || (clean[0] === "-" && t === "---")) continue;
    const ind = indentOf(clean, offset);
    if (!ind && t === "...") {
      st.idx = st.lines.length;
      return null;
    }
    return { idx: st.idx, ind, s: clean.slice(ind).trimEnd(), off: offset };
  }
  return null;
}

function readVal(st, rest, restOff, parentInd, path, strict = false) {
  const t = rest.trim();
  if (!t) {
    const c = peekLine(st);
    const nested = c && (c.ind > parentInd || (!strict && c.ind === parentInd && isSeq(c.s)));
    return nested ? readBlock(st, c.ind, path) : null;
  }
  if (BLOCK_RE.test(t)) {
    const out = [];
    for (let base = -1; st.idx < st.lines.length; st.idx += 1) {
      const { text, offset } = st.lines[st.idx];
      const sp = text.trim() ? text.match(/^ */)[0].length : -1;
      if (sp >= 0 && sp <= parentInd) {
        if (text[sp] === "\t") fail("缩进不能用 Tab", offset + sp);
        break;
      }
      if (sp >= 0 && base < 0) base = sp;
      out.push(sp < 0 ? "" : text.slice(Math.min(base, sp)));
    }
    return out.join("\n").replace(/\n+$/, "");
  }
  const valOff = restOff + rest.length - t.length;
  if (t[0] === "{" || t[0] === "[") {
    const fc = { st, src: st.src, p: valOff };
    const value = flowVal(fc, path);
    const li = st.lines.findIndex((l) => fc.p <= l.end);
    const endIdx = li < 0 ? st.lines.length - 1 : li;
    if (stripComment(st.src.slice(fc.p, st.lines[endIdx].end)).trim()) fail("语法错误", fc.p);
    st.idx = endIdx + 1;
    return value;
  }
  if (t[0] === '"' || t[0] === "'") {
    const q = readQuoted(t, 0, valOff);
    return t.slice(q.end).trim() ? fail("语法错误", valOff + q.end) : q.value;
  }
  return parseScalar(t);
}

function readBlock(st, minInd, path) {
  const f = peekLine(st);
  if (!f || f.ind < minInd) return null;
  const off = f.off + f.ind;
  if (isSeq(f.s)) {
    const arr = [];
    for (let n = f; n && n.ind === f.ind && isSeq(n.s); n = peekLine(st)) {
      const ip = `${path}[${arr.length}]`;
      mark(st, ip, n.off + n.ind);
      const rest = n.s.slice(1).trim();
      if (!rest || BLOCK_RE.test(rest)) {
        st.idx = n.idx + 1;
        arr.push(readVal(st, rest, n.off + n.ind + 1, f.ind, ip, true));
      } else {
        const sub = n.ind + n.s.length - rest.length;
        st.lines[n.idx].text = " ".repeat(sub) + st.lines[n.idx].text.slice(sub);
        arr.push(readBlock(st, sub, ip));
      }
    }
    return arr;
  }
  const firstKv = splitKv(f.s, off);
  if (firstKv) {
    const obj = {};
    for (let n = f; n && n.ind === f.ind && !isSeq(n.s); n = peekLine(st)) {
      const ko = n.off + n.ind;
      const kv = n === f ? firstKv : splitKv(n.s, ko);
      if (!kv) fail("缺少 ':'", ko);
      st.idx = n.idx + 1;
      const cp = recordKey(st, obj, path, kv.k, ko);
      obj[kv.k] = readVal(st, kv.r, kv.ro, f.ind, cp);
    }
    return obj;
  }
  st.idx = f.idx + 1;
  return readVal(st, f.s, off, f.ind, path);
}

export function parseDestinedMetaYaml(raw) {
  const src = String(raw ?? "");
  let off = 0;
  const lines = src.split(/\r\n|\r|\n/).map((text) => {
    const end = off + text.length;
    off = end + (src[end] === "\r" && src[end + 1] === "\n" ? 2 : 1);
    return { text, offset: end - text.length, end };
  });
  const st = { src, lines, offsets: new Map(), dupRoot: [], idx: 0 };
  const f = peekLine(st);
  const value = f ? readBlock(st, f.ind, "") : null;
  const rem = peekLine(st);
  if (rem) fail("缩进异常", rem.off + rem.ind);
  return { value, offsets: st.offsets, duplicateRootKeys: st.dupRoot };
}

function splitFrontmatter(raw) {
  let pos = raw[0] === "\uFEFF" ? 1 : 0;
  const lines = raw
    .slice(pos)
    .split(/\r\n|\r|\n/)
    .map((text) => {
      const end = pos + text.length;
      pos = end + (raw[end] === "\r" && raw[end + 1] === "\n" ? 2 : 1);
      return { text, start: end - text.length, end };
    });
  const i = lines.findIndex((l) => l.text.trim());
  if (i < 0) return { yaml: "", off: 0, body: "", hasSep: false };
  const y0 = FM_RE.test(lines[i].text) ? i + 1 : 0;
  const sep = lines.findIndex((l, idx) => idx >= Math.max(i, y0) && FM_RE.test(l.text));
  const yStart = y0 < lines.length ? lines[y0].start : raw.length;
  const yEnd = sep >= 0 ? (sep > y0 ? lines[sep - 1].end : yStart) : raw.length;
  let b = sep + 1;
  let e = sep >= 0 ? lines.length : b;
  while (b < e && !lines[b].text.trim()) b += 1;
  while (e > b && !lines[e - 1].text.trim()) e -= 1;
  return {
    yaml: raw.slice(yStart, yEnd),
    off: yStart,
    hasSep: sep >= 0,
    body:
      sep >= 0
        ? lines
            .slice(b, e)
            .map((l) => l.text)
            .join("\n")
        : "",
  };
}

function validateItem(item, p, isC, add) {
  for (const [f, opts, opt] of ENUMS) {
    if (f === "mode" ? !isC : !hasOwn(item, f) || item[f] === undefined) continue;
    const v = item[f];
    if (typeof v === "string" && !v.includes("|") && `|${opts}|`.includes(`|${v}|`)) continue;
    const proj = f === "kind" && typeof v === "string" && v.trim().toLowerCase() === "project";
    const d = `${p}.${f} ${v === undefined ? "缺失" : `=${JSON.stringify(v)}`}，仅支持 ${opts}`;
    let s = `请改为 ${opts}${opt ? " 或省略" : ""}`;
    if (proj) s = "作品级请用「依赖与冲突（requirements）」；条目/正则用 worldbook|regex";
    add(`${p}.${f}`, p, proj ? `${DM} 不支持 project 级关系` : `${DM}.${f} 无效`, d, s);
  }
  if (!isStr(item.target)) {
    const d = `${p}.target 必须是非空字符串（当前：${JSON.stringify(item.target)}）`;
    let s = '请填写非空字符串，如 "[种族-东方龙裔]"';
    if (Array.isArray(item.target)) s = '含 "[" 目标名必须加引号，否则会解析为数组';
    add(`${p}.target`, p, `${DM}.target 无效`, d, s);
  }
  if (hasOwn(item, "reason") && item.reason !== undefined && typeof item.reason !== "string") {
    add(`${p}.reason`, p, `${p}.reason 必须是字符串`, "", "请改为字符串或省略");
  }
}

function validateMeta(meta, add, body) {
  if (!isObj(meta)) return add(DM, "", `${DM} 必须是对象`, "", "请用空格缩进写 version: 1 与 relations:");
  if (hasOwn(meta, "version") && meta.version !== undefined && meta.version !== 1) {
    const d = `version=${JSON.stringify(meta.version)}，仅支持数字 1`;
    return add(`${DM}.version`, "", `${DM}.version 仅支持 1`, d, "请改为数字 1 或省略");
  }
  if (hasOwn(meta, "author") && meta.author !== undefined) {
    const a = meta.author;
    if (!isStr(a) && !(Array.isArray(a) && a.length > 0 && a.every(isStr)))
      add(`${DM}.author`, "", `${DM}.author 无效`, "", "请填写非空字符串或非空字符串数组");
  }
  if (hasOwn(meta, "description") && meta.description !== undefined) {
    if (!isStr(meta.description)) add(`${DM}.description`, "", `${DM}.description 无效`, "", "请填写非空字符串或省略");
    else if (body)
      add(
        `${DM}.description`,
        "",
        `${DM} 不能同时在 description 字段与 --- 正文中填写介绍，请二选一`,
        "",
        "请删去其中一处介绍",
      );
  }
  if (!hasOwn(meta, "relations") || meta.relations === undefined) return;
  if (!isObj(meta.relations))
    return add(`${DM}.relations`, "", `${DM}.relations 必须是对象`, "", "请在其下写 dependencies 或 conflicts");
  for (const key of ["dependencies", "conflicts"]) {
    const list = meta.relations[key];
    if (!hasOwn(meta.relations, key) || list === null || list === undefined) continue;
    const lp = `${DM}.relations.${key}`;
    if (!Array.isArray(list)) {
      add(lp, `${DM}.relations`, `${lp} 必须是数组`, "", `请改为列表或省略 ${key}`);
      continue;
    }
    for (let i = 0; i < list.length; i += 1) {
      const p = `${lp}[${i}]`;
      if (!isObj(list[i])) add(p, lp, `${p} 必须是对象`, "", '请改用对象项（如 - target: "[目标]"）');
      else validateItem(list[i], p, key === "conflicts", add);
    }
  }
}

export function inspectDestinedMeta(entry) {
  if (!entry || entry.sourceType !== "worldbook") return [];
  const content = String(entry.rawContent ?? entry.content ?? "");
  if (!content.includes(DM)) return [];
  const findings = [];
  const push = (index, title, detail, suggestion) =>
    findings.push({ ruleId: "DESTINED-META", severity: "warn", index, title, detail: detail || title, suggestion });
  const dup = [`同一条目存在多个 ${DM} 块`, `重复声明了 ${DM}，仅首个生效`, `请合并为一个 ${DM} 块`];
  const yamlTip = '检查空格缩进、冒号空格、引号及 []/{} 配对；含 "[" 请加引号';
  const pattern = /<%#([\s\S]*?)%>/g;
  let found = false;
  for (let m = pattern.exec(content); m !== null; m = pattern.exec(content)) {
    const inner = m[1] ?? "";
    const raw = inner.endsWith("-") && !/(?:^|\r\n|\r|\n)---$/.test(inner) ? inner.slice(0, -1) : inner;
    const { yaml, off, body, hasSep } = splitFrontmatter(raw);
    const start = m.index + 3 + off;
    if (!yaml.includes(DM) || !looksLikeDestinedMetaBlock(yaml)) continue;
    let parsed;
    try {
      parsed = parseDestinedMetaYaml(yaml);
    } catch (err) {
      const eOff = start + (typeof err?.yamlOffset === "number" ? err.yamlOffset : 0);
      push(eOff, `${DM} YAML 语法有误`, `YAML 解析失败：${err instanceof Error ? err.message : String(err)}`, yamlTip);
      continue;
    }
    const { value, offsets, duplicateRootKeys } = parsed;
    if (!isObj(value) || !hasOwn(value, DM)) continue;
    for (const d of duplicateRootKeys) push(start + d.offset, ...dup);
    const metaOff = offsets.get(DM) ?? 0;
    if (found) {
      push(start + metaOff, ...dup);
      continue;
    }
    found = true;
    const at = (p, fb) => start + (offsets.get(p) ?? (fb ? offsets.get(fb) : undefined) ?? metaOff);
    if (hasSep) {
      for (const wk of ["workshop_entry", "workshop_index"]) {
        if (hasOwn(value, wk))
          push(
            at(wk),
            `${wk} 不能与 Frontmatter 分隔符混用`,
            `含 --- 分隔符的注释块不可包含 ${wk}`,
            "请拆分为独立的 <%# ... %> 块",
          );
      }
    }
    validateMeta(value[DM], (p, fb, t, d, s) => push(at(p, fb), t, d, s), body);
  }
  return findings;
}
