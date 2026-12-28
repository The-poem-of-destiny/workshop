import { useCallback, useLayoutEffect, useRef } from "react";

type DetailEditor = "rating" | "recommendation";
// A dirty editor reports an opaque revision, never its text.
export type DetailExitState = "clean" | "saving" | symbol;
type EditorState = "clean" | "saving" | "dirty";
export type ReportDetailExitState = (editor: DetailEditor, state: EditorState) => () => void;

// Only the active editors know which input is unsaved. The shell and the
// Tavern bridge consume their combined status, not a copy of the draft.
export function useDetailExitState() {
  const editors = useRef(new Map<DetailEditor, { state: EditorState }>());
  const revision = useRef(Symbol());
  const reportDetailExitState: ReportDetailExitState = useCallback((editor, state) => {
    const snapshot = { state };
    if (state !== "clean") revision.current = Symbol();
    editors.current.set(editor, snapshot);
    return () => {
      if (editors.current.get(editor) === snapshot) editors.current.delete(editor);
    };
  }, []);
  const readDetailExitState = useCallback((): DetailExitState => {
    let result: DetailExitState = "clean";
    for (const { state } of editors.current.values()) {
      if (state === "saving") return "saving";
      if (state !== "clean") result = revision.current;
    }
    return result;
  }, []);
  return { readDetailExitState, reportDetailExitState };
}

export function useReportDetailExitState(
  report: ReportDetailExitState,
  editor: DetailEditor,
  draft: object | string | null,
  saving: boolean,
) {
  useLayoutEffect(
    () => report(editor, saving ? "saving" : draft === null ? "clean" : "dirty"),
    [report, editor, draft, saving],
  );
}
