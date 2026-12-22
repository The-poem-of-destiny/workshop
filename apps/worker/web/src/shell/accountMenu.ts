type AccountMenuDocument = Pick<Document, "addEventListener" | "removeEventListener">;

export function bindAccountMenuDismiss({
  doc,
  containsTarget,
  onClose,
  onRestoreFocus,
}: {
  doc: AccountMenuDocument;
  containsTarget: (target: EventTarget | null) => boolean;
  onClose: () => void;
  onRestoreFocus: () => void;
}): () => void {
  const onPointerDown = (event: Event) => {
    if (containsTarget(event.target)) return;
    onClose();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    onClose();
    onRestoreFocus();
  };
  doc.addEventListener("pointerdown", onPointerDown);
  doc.addEventListener("keydown", onKeyDown);
  return () => {
    doc.removeEventListener("pointerdown", onPointerDown);
    doc.removeEventListener("keydown", onKeyDown);
  };
}
