import type { CoverCrop } from "@workshop/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { type ImageCompressionInfo, prepareProjectImage } from "./imageCompression";

export type PendingImage = {
  file: File;
  url: string;
  width: number;
  height: number;
  compression: ImageCompressionInfo | null;
};

/** Validates and auto-compresses a locally picked image, keeping an object URL preview until uploaded or cleared. */
export function usePendingImage(): {
  pending: PendingImage | null;
  checking: boolean;
  checkingVersion: number | null;
  error: string | null;
  pick: (file: File | undefined) => Promise<void>;
  clear: () => void;
  isCurrent: () => boolean;
} {
  const [pending, setPending] = useState<PendingImage | null>(null);
  const [checkingVersion, setCheckingVersion] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const urlRef = useRef<string | null>(null);
  const pickVersion = useRef(0);

  const invalidate = useCallback((): void => {
    pickVersion.current += 1;
    if (urlRef.current) {
      URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
    }
  }, []);

  useEffect(() => invalidate, [invalidate]);

  const clear = useCallback((): void => {
    invalidate();
    setPending(null);
    setCheckingVersion(null);
    setError(null);
  }, [invalidate]);

  async function pick(file: File | undefined): Promise<void> {
    if (!file) return;
    // A real replacement supersedes the old upload immediately, even if decoding fails.
    invalidate();
    const version = pickVersion.current;
    setPending(null);
    setError(null);
    setCheckingVersion(version);
    const prepared = await prepareProjectImage(file);
    if (version !== pickVersion.current) return;
    setCheckingVersion(null);
    if (!prepared.ok) {
      setError(prepared.error);
      return;
    }
    const url = URL.createObjectURL(prepared.file);
    urlRef.current = url;
    setPending({
      file: prepared.file,
      url,
      width: prepared.width,
      height: prepared.height,
      compression: prepared.compression,
    });
  }

  return {
    pending,
    checking: checkingVersion !== null,
    checkingVersion,
    error,
    pick,
    clear,
    isCurrent: () => !!pending && urlRef.current === pending.url,
  };
}

const CENTER: CoverCrop = { coverPositionX: 50, coverPositionY: 50, coverZoom: 1 };

/** Each local selection owns its framing. Never stage its crop in the current image's metadata. */
export function usePendingCover() {
  const image = usePendingImage();
  const [edit, setEdit] = useState<{ url: string; crop: CoverCrop } | null>(null);
  const url = image.pending?.url;
  return {
    ...image,
    crop: edit && edit.url === url ? edit.crop : CENTER,
    setCrop(crop: CoverCrop) {
      if (url) setEdit({ url, crop });
    },
  };
}
