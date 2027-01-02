import { type Dispatch, type MutableRefObject, type SetStateAction, useCallback, useRef, useState } from "react";
import {
  loadRegexAsset,
  loadStartAsset,
  loadWorldbookAsset,
  type RegexAsset,
  type StartAsset,
  type WorldbookAsset,
} from "./preview";
import { formatRegexBatchPickError, mergeRegexSelection } from "./regexSelection";

function runSingleAssetPick<T>(options: {
  files: FileList;
  frozen: boolean;
  load: (file: File) => Promise<{ ok: true; value: T } | { ok: false; error: string }>;
  assetGeneration: MutableRefObject<number>;
  pickCounter: MutableRefObject<number>;
  selectionVersion: MutableRefObject<number>;
  setParsingAssets: Dispatch<SetStateAction<number>>;
  setError: Dispatch<SetStateAction<string | null>>;
  setSubmitNotice: Dispatch<SetStateAction<string | null>>;
  setAsset: Dispatch<SetStateAction<T | null>>;
  setUploaded: Dispatch<SetStateAction<boolean>>;
}): void {
  const file = options.files[0];
  if (!file || options.frozen) return;
  const generation = options.assetGeneration.current;
  const pick = options.pickCounter.current + 1;
  options.pickCounter.current = pick;
  options.setParsingAssets((value) => value + 1);
  options.setAsset(null);
  options.setUploaded(false);
  options.selectionVersion.current += 1;
  options.setError(null);
  options.setSubmitNotice(null);
  void options
    .load(file)
    .then((result) => {
      if (generation !== options.assetGeneration.current || pick !== options.pickCounter.current) return;
      if (!result.ok) {
        options.setError(result.error);
        return;
      }
      options.setAsset(result.value);
    })
    .finally(() => {
      if (generation === options.assetGeneration.current) options.setParsingAssets((value) => value - 1);
    });
}

function runRegexBatchPick(options: {
  files: FileList;
  frozen: boolean;
  assetGeneration: MutableRefObject<number>;
  regexClearCounter: MutableRefObject<number>;
  selectionVersion: MutableRefObject<number>;
  regexAssetsRef: MutableRefObject<RegexAsset[]>;
  regexParseChain: MutableRefObject<Promise<void>>;
  setParsingAssets: Dispatch<SetStateAction<number>>;
  setRegexError: Dispatch<SetStateAction<string | null>>;
  setSubmitNotice: Dispatch<SetStateAction<string | null>>;
  setRegexAssets: Dispatch<SetStateAction<RegexAsset[]>>;
  setRegexUploaded: Dispatch<SetStateAction<boolean>>;
  onNotice: (message: string) => void;
}): void {
  const incoming = Array.from(options.files);
  if (incoming.length === 0 || options.frozen) return;
  const generation = options.assetGeneration.current;
  const clearEpoch = options.regexClearCounter.current;
  options.setParsingAssets((value) => value + 1);
  options.setRegexError(null);
  options.setSubmitNotice(null);
  options.regexParseChain.current = options.regexParseChain.current
    .then(async () => {
      const results = await Promise.all(incoming.map((file) => loadRegexAsset(file)));
      if (generation !== options.assetGeneration.current || clearEpoch !== options.regexClearCounter.current) return;
      const errors = results.flatMap((result) => (result.ok ? [] : [result.error]));
      const loaded = results.flatMap((result) => (result.ok ? [result.value] : []));
      const batchError = formatRegexBatchPickError(incoming.length, loaded.length, errors);
      if (batchError) options.setRegexError(batchError);
      if (loaded.length === 0) return;
      const { additions, duplicates } = mergeRegexSelection(options.regexAssetsRef.current, loaded);
      if (duplicates > 0) options.onNotice(`${duplicates} 个文件与已选文件重复，已忽略。`);
      if (additions.length > 0) {
        const next = [...options.regexAssetsRef.current, ...additions];
        options.regexAssetsRef.current = next;
        options.setRegexAssets(next);
        options.setRegexUploaded(false);
        options.selectionVersion.current += 1;
      }
    })
    .catch(() => undefined)
    .finally(() => {
      if (generation === options.assetGeneration.current) options.setParsingAssets((value) => value - 1);
    });
}

function useSingleAssetField<T>() {
  const [asset, setAsset] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploaded, setUploaded] = useState(false);
  const pickCounter = useRef(0);
  const clear = useCallback(() => {
    setAsset(null);
    setError(null);
    setUploaded(false);
  }, []);
  return { asset, setAsset, error, setError, uploaded, setUploaded, pickCounter, clear };
}

export function useDraftAssetSelection(
  workingVersionFrozen: boolean,
  onNotice: (message: string) => void,
  projectId: string,
  saved: { title: string; projectType: string },
) {
  const wb = useSingleAssetField<WorldbookAsset>();
  const start = useSingleAssetField<StartAsset>();
  const [regexAssets, setRegexAssets] = useState<RegexAsset[]>([]);
  const [regexError, setRegexError] = useState<string | null>(null);
  const [regexUploaded, setRegexUploaded] = useState(false);
  const [submitNotice, setSubmitNotice] = useState<string | null>(null);
  const [parsingAssets, setParsingAssets] = useState(0);
  const assetGeneration = useRef(0);
  const regexClearCounter = useRef(0);
  const selectionVersion = useRef(0);
  const regexAssetsRef = useRef<RegexAsset[]>([]);
  const regexParseChain = useRef<Promise<void>>(Promise.resolve());
  const clearWb = wb.clear;
  const clearStart = start.clear;

  const pickWorldbook = (files: FileList): void =>
    runSingleAssetPick({
      files,
      frozen: workingVersionFrozen,
      load: loadWorldbookAsset,
      assetGeneration,
      pickCounter: wb.pickCounter,
      selectionVersion,
      setParsingAssets,
      setError: wb.setError,
      setSubmitNotice,
      setAsset: wb.setAsset,
      setUploaded: wb.setUploaded,
    });

  const pickRegex = (files: FileList): void =>
    runRegexBatchPick({
      files,
      frozen: workingVersionFrozen,
      assetGeneration,
      regexClearCounter,
      selectionVersion,
      regexAssetsRef,
      regexParseChain,
      setParsingAssets,
      setRegexError,
      setSubmitNotice,
      setRegexAssets,
      setRegexUploaded,
      onNotice,
    });

  const pickStart = (files: FileList): void =>
    runSingleAssetPick({
      files,
      frozen: workingVersionFrozen,
      load: (file) => loadStartAsset(file, projectId),
      assetGeneration,
      pickCounter: start.pickCounter,
      selectionVersion,
      setParsingAssets,
      setError: start.setError,
      setSubmitNotice,
      setAsset: start.setAsset,
      setUploaded: start.setUploaded,
    });

  const removeWorldbook = (): void => {
    wb.pickCounter.current += 1;
    clearWb();
    setSubmitNotice(null);
    selectionVersion.current += 1;
  };
  const removeRegex = (index: number): void => {
    const next = regexAssetsRef.current.filter((_, position) => position !== index);
    regexAssetsRef.current = next;
    setRegexAssets(next);
    setRegexUploaded(false);
    setSubmitNotice(null);
    selectionVersion.current += 1;
  };
  const clearAllRegex = (): void => {
    regexClearCounter.current += 1;
    regexAssetsRef.current = [];
    setRegexAssets([]);
    setRegexError(null);
    setRegexUploaded(false);
    setSubmitNotice(null);
    selectionVersion.current += 1;
  };
  const dismissRegexError = (): void => {
    setRegexError(null);
  };
  const removeStart = (): void => {
    start.pickCounter.current += 1;
    clearStart();
    setSubmitNotice(null);
    selectionVersion.current += 1;
  };

  const reset = useCallback(() => {
    assetGeneration.current += 1;
    selectionVersion.current += 1;
    setParsingAssets(0);
    clearWb();
    clearStart();
    regexAssetsRef.current = [];
    setRegexAssets([]);
    setRegexError(null);
    setRegexUploaded(false);
    setSubmitNotice(null);
  }, [clearStart, clearWb]);

  return {
    reset,
    worldbook: wb.asset,
    savedWorldbookContext: { projectTitle: saved.title, projectType: saved.projectType },
    setWorldbook: wb.setAsset,
    regexAssets,
    setRegexAssets,
    startAsset: start.asset,
    setStartAsset: start.setAsset,
    worldbookError: wb.error,
    setWorldbookError: wb.setError,
    regexError,
    setRegexError,
    startError: start.error,
    setStartError: start.setError,
    worldbookUploaded: wb.uploaded,
    setWorldbookUploaded: wb.setUploaded,
    regexUploaded,
    setRegexUploaded,
    startUploaded: start.uploaded,
    setStartUploaded: start.setUploaded,
    submitNotice,
    setSubmitNotice,
    parsingAssets,
    setParsingAssets,
    assetGeneration,
    selectionVersion,
    regexAssetsRef,
    editWorldbook(asset: WorldbookAsset) {
      if (workingVersionFrozen) return;
      const savedContext =
        wb.asset && !wb.uploaded
          ? wb.asset.savedContext
          : { projectTitle: saved.title, projectType: saved.projectType };
      wb.setAsset({ ...asset, savedContext });
      wb.setUploaded(false);
      wb.setError(null);
      setSubmitNotice(null);
      selectionVersion.current += 1;
    },
    pickWorldbook,
    pickRegex,
    pickStart,
    removeWorldbook,
    removeRegex,
    clearAllRegex,
    dismissRegexError,
    removeStart,
  };
}
