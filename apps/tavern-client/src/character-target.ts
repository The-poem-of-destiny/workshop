// Player-facing diagnostics are fixed strings. Never include a host response,
// a JSON parser error, or the contents of a card in an installation receipt.
export class CharacterWriteConflict extends Error {}

// SillyTavern 1.19.1 removes the first ".png" and appends it again when
// saving. A filename that changes during this round trip can target a different card.
export function checkCharacterFilename(avatar: string) {
  if (!avatar.trim() || avatar.replace(".png", "") + ".png" !== avatar || /[/\\]/.test(avatar) || avatar.includes("\0"))
    throw new CharacterWriteConflict("酒馆无法按原文件名保存这张角色卡。请先备份，在酒馆重命名角色卡后重新扫描。");
}
