import { useCallback, useLayoutEffect, useRef } from "react";

type DetailEditor = "rating" | "recommendation";
export type DetailExitState = "clean" | "dirty" | "saving";
export type ReportDetailExitState = (editor: DetailEditor, state: DetailExitState) => () => void;

// Only the active editors know which input is unsaved. The shell and the
// Tavern bridge consume their combined status, not a copy of the draft.
export function useDetailExitState() {
  const editors = useRef(new Map<DetailEditor, { state: DetailExitState }>());
  const reportDetailExitState: ReportDetailExitState = useCallback((editor, state) => {
    const snapshot = { state };
    editors.current.set(editor, snapshot);
    return () => {
      if (editors.current.get(editor) === snapshot) editors.current.delete(editor);
    };
  }, []);
  const readDetailExitState = useCallback((): DetailExitState => {
    let result: DetailExitState = "clean";
    for (const { state } of editors.current.values()) {
      if (state === "saving") return "saving";
      if (state === "dirty") result = "dirty";
    }
    return result;
  }, []);
  return { readDetailExitState, reportDetailExitState };
}

export function useReportDetailExitState(
  report: ReportDetailExitState,
  editor: DetailEditor,
  dirty: boolean,
  saving: boolean,
) {
  useLayoutEffect(() => report(editor, saving ? "saving" : dirty ? "dirty" : "clean"), [report, editor, dirty, saving]);
}
