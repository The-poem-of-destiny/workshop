// Both hosts sanitize the full filename (sanitize-filename). Reject any name that would be
// modified before creation or migration instead of targeting an alias.
export function worldbookFilenameError(name: string): string | null {
  if (!name.trim()) return "请输入新建世界书名称";
  if (/[\\/?:<>*|"]/u.test(name)) return '新建世界书名称不能包含 / \\ ? : < > * | "，请修改后重试';
  for (const ch of name) {
    const code = ch.charCodeAt(0);
    if (code < 32 || (code >= 127 && code <= 159)) return "新建世界书名称不能包含控制字符，请重新输入";
  }
  if (/^\.+$/.test(name) || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(name))
    return "这是系统保留的文件名，请换一个世界书名称";
  if (/[. ]$/.test(name)) return "新建世界书名称不能以空格或点号结尾，请修改后重试";
  if (new TextEncoder().encode(name + ".json").length > 255)
    return "新建世界书名称过长，请缩短至 250 字节以内（含 .json 后缀最多 255 字节，按 UTF-8 计算）";
  return null;
}
