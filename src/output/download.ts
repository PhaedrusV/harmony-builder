/** Save a file through the browser's download mechanism. */
export function downloadBlob(data: Blob | Uint8Array | string, fileName: string, type = 'application/octet-stream'): void {
  const blob = data instanceof Blob ? data : new Blob([data as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.append(a);
  a.click();
  a.remove();
  // Safari needs the URL alive until the download has started
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
