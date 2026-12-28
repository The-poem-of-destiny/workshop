import { CONTENT_CARRIER_KINDS, type ProjectEntryKind } from "@workshop/domain";
import { useCallback, useRef, useState } from "react";
import {
  loadRegexAsset,
  loadStartAsset,
  loadWorldbookAsset,
  type RegexAsset,
  type StartAsset,
  type WorldbookAsset,
} from "./preview";
import { formatRegexBatchPickError, mergeRegexSelection } from "./regexSelection";

type Values = { worldbook: WorldbookAsset | null; regex: RegexAsset[]; start: StartAsset | null };
type Slots = { [K in keyof Values]: { value: Values[K]; uploaded: boolean; error: string | null } };
const empty: Slots = {
  worldbook: { value: null, uploaded: false, error: null },
  regex: { value: [], uploaded: false, error: null },
  start: { value: null, uploaded: false, error: null },
};

export function useDraftAssetSelection(frozen: boolean, onNotice: (message: string) => void, projectId: string) {
  const [slots, setSlots] = useState(empty);
  // Queued reads and removals can finish between renders. Always publish the same immutable snapshot.
  const live = useRef(slots);
  const [submitNotice, setSubmitNotice] = useState<string | null>(null);
  const [parsingAssets, setParsingAssets] = useState(0);
  const assetGeneration = useRef(0);
  const ticket = useRef({ worldbook: 0, start: 0, regex: 0 });
  const selectionVersion = useRef(0);
  const regexParseChain = useRef<Promise<void>>(Promise.resolve());

  function update<K extends keyof Slots>(
    kind: K,
    patch: { value?: Values[K]; error?: string | null; uploaded?: boolean },
  ) {
    const current = live.current;
    live.current = { ...current, [kind]: { ...current[kind], ...patch } };
    setSlots(live.current);
  }

  function clear(kind: ProjectEntryKind) {
    ticket.current[kind]++;
    update(kind, empty[kind]);
    setSubmitNotice(null);
    selectionVersion.current++;
  }

  function removeRegex(index: number) {
    update("regex", { value: live.current.regex.value.filter((_, i) => i !== index), uploaded: false });
    setSubmitNotice(null);
    selectionVersion.current++;
  }

  function pick(kind: ProjectEntryKind, files: FileList) {
    const first = files[0];
    if (!first || frozen) return;
    const generation = assetGeneration.current;
    setParsingAssets((n) => n + 1);
    if (kind === "regex") {
      update(kind, { error: null });
      setSubmitNotice(null);
    } else clear(kind);
    const issued = ticket.current[kind];
    const current = () => generation === assetGeneration.current && issued === ticket.current[kind];
    function finish() {
      if (generation === assetGeneration.current) setParsingAssets((n) => n - 1);
    }
    if (kind !== "regex") {
      const read = kind === "worldbook" ? loadWorldbookAsset(first) : loadStartAsset(first, projectId);
      void read
        .then((result) => {
          if (!current()) return;
          if (result.ok) update(result.value.kind, { value: result.value });
          else update(kind, { error: result.error });
        })
        .finally(finish);
      return;
    }

    const incoming = Array.from(files);
    regexParseChain.current = regexParseChain.current
      .then(async () => {
        const results = await Promise.all(incoming.map(loadRegexAsset));
        if (!current()) return;
        const errors = results.flatMap((result) => (result.ok ? [] : [result.error]));
        const loaded = results.flatMap((result) => (result.ok ? [result.value] : []));
        const error = formatRegexBatchPickError(incoming.length, loaded.length, errors);
        if (error) update("regex", { error });
        const previous = live.current.regex.value;
        const { additions, duplicates } = mergeRegexSelection(previous, loaded);
        if (duplicates) onNotice(`${duplicates} 个文件与已选文件重复，已忽略。`);
        if (additions.length) {
          update("regex", { value: [...previous, ...additions], uploaded: false });
          selectionVersion.current++;
        }
      })
      .catch(() => undefined)
      .finally(finish);
  }

  const reset = useCallback(() => {
    assetGeneration.current++;
    selectionVersion.current++;
    setParsingAssets(0);
    live.current = empty;
    setSlots(empty);
    setSubmitNotice(null);
  }, []);

  const { worldbook, regex, start } = slots;
  const pending = {
    worldbook: worldbook.uploaded ? null : worldbook.value,
    regex: regex.uploaded || !regex.value.length ? null : regex.value,
    start: start.uploaded ? null : start.value,
  };
  return {
    reset,
    discardSavedPreviews() {
      for (const kind of CONTENT_CARRIER_KINDS) if (live.current[kind].uploaded) clear(kind);
    },
    acknowledge(kind: ProjectEntryKind, revision: number) {
      if (revision !== selectionVersion.current) return false;
      update(kind, { uploaded: true });
      return true;
    },
    pending,
    pendingKinds: CONTENT_CARRIER_KINDS.filter((kind) => pending[kind] !== null),
    slots,
    pick,
    clear,
    removeRegex,
    dismissRegexError: () => update("regex", { error: null }),
    fileError: Boolean(worldbook.error || regex.error || start.error),
    submitNotice,
    setSubmitNotice,
    parsingAssets,
    assetGeneration,
    selectionVersion,
  };
}
