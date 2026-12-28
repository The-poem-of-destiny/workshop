import { useEffect, useState } from "react";

type ImageSource = string | null | { url: string | null; file?: File };

// A saved cover can already be available as a local file. Keep its source
// identity so re-reading the same URL after an upload still replaces the preview.
export function useSavedImage(source: ImageSource, read: (path: string) => Promise<Blob>) {
  const [preview, setPreview] = useState<{ source: ImageSource; url: string } | null>(null);
  useEffect(() => {
    let active = true;
    let url: string | undefined;
    const path = typeof source === "string" ? source : source?.url;
    const file = typeof source === "string" ? undefined : source?.file;

    function accept(blob: Blob) {
      if (!active) return;
      url = URL.createObjectURL(blob);
      setPreview({ source, url });
    }
    if (file) accept(file);
    else {
      setPreview(null);
      if (path)
        void read(path)
          .then(accept)
          .catch(() => {});
    }
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [source, read]);
  return preview?.source === source ? preview.url : null;
}
