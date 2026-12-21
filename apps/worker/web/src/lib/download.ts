export function downloadFile(fileName: string, blob: Blob): void {
  const link = document.createElement("a");
  const url = URL.createObjectURL(blob);
  try {
    link.href = url;
    link.download = fileName;
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    // Keep the URL alive while the browser starts the download.
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export function downloadMarkdown(fileName: string, markdown: string): void {
  downloadFile(fileName, new Blob([markdown], { type: "text/markdown;charset=utf-8" }));
}
