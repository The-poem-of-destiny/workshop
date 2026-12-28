import { useEffect, useEffectEvent, useState } from "react";
import { formatUserError } from "../api";
import { useSessionRequestGuard } from "./useSessionRequestGuard";

type Read<A> =
  | { stage: "idle" }
  | { stage: "busy"; input: A; initial: boolean }
  | { stage: "failed"; input: A; initial: boolean; cause: unknown };

// A new filter may supersede any earlier read. Only a failed first load hides the form.
export function useLatestRead<A, T>(
  first: { input: NoInfer<A> } | null,
  read: (input: A) => Promise<T>,
  accept: (result: T, input: A) => void,
  failed?: (cause: unknown, input: A) => void,
) {
  const guard = useSessionRequestGuard();
  const [state, setState] = useState<Read<A>>(
    first ? { stage: "busy", input: first.input, initial: true } : { stage: "idle" },
  );

  async function run(input: A, initial = false) {
    const token = guard.begin();
    setState({ stage: "busy", input, initial });
    try {
      const value = await read(input);
      if (!token.isCurrent()) return;
      accept(value, input);
      if (token.isCurrent()) setState({ stage: "idle" });
    } catch (cause) {
      if (!token.isCurrent()) return;
      setState({ stage: "failed", input, initial, cause });
      failed?.(cause, input);
    } finally {
      if (token.isCurrent()) guard.invalidate();
    }
  }
  function cancel(clearError = false) {
    guard.invalidate();
    setState((current) => (clearError || current.stage === "busy" ? { stage: "idle" } : current));
  }
  const reload = () => first && run(first.input, true);
  const start = useEffectEvent(reload);
  useEffect(() => {
    void start();
  }, []);
  return {
    state,
    run,
    cancel,
    active: guard.active,
    load: {
      busy: state.stage === "busy" && state.initial,
      error: state.stage === "failed" && state.initial ? formatUserError(state.cause) : null,
      reload,
    },
  };
}
