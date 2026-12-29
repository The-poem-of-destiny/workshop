// Player-facing diagnostics are fixed strings. Never include a host response,
// a JSON parser error, or the contents of a card in an installation receipt.
export class CharacterWriteConflict extends Error {}
// Only produced BEFORE a scoped regex mutation request is dispatched.
export class RegexWriteCancelled extends CharacterWriteConflict {}

// SillyTavern 1.19.1 strips ".png" and appends it again when saving. Reject empty
// stems, repeated or embedded ".png" segments, wrong suffixes, path separators, and NUL bytes.
export function checkCharacterFilename(avatar: string) {
  const stem = avatar.endsWith(".png") ? avatar.slice(0, -4) : "";
  if (!stem.trim() || stem.includes(".png") || /[/\\]/.test(avatar) || avatar.includes("\0"))
    throw new CharacterWriteConflict("酒馆无法按原文件名保存这张角色卡。请先备份，在酒馆重命名角色卡后重新扫描。");
}
