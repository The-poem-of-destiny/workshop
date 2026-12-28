// WebViews and cross-origin frames can deny the asynchronous clipboard API.
export async function copyToClipboard(text: string, canFallback?: () => boolean): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Try a user-initiated selection inside the current focus trap.
  }
  if (canFallback && !canFallback()) return false;
  const previous = document.activeElement;
  const input = document.createElement("textarea");
  try {
    input.value = text;
    input.readOnly = true;
    input.style.cssText = "position:fixed;opacity:0;pointer-events:none";
    (previous?.closest('[role="dialog"]') ?? document.body).append(input);
    input.focus({ preventScroll: true });
    input.select();
    return document.activeElement === input && document.execCommand("copy");
  } catch {
    return false;
  } finally {
    input.remove();
    if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
  }
}
