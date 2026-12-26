/** Files dropped into the browser go to the project's folder on this computer. */
export function uploadResumable({ bucket, objectName, file, onProgress }: { bucket: string; objectName: string; file: File; onProgress?: (fraction: number) => void }) {
  const request = new XMLHttpRequest();
  const promise = new Promise<void>((resolve, reject) => {
    request.upload.onprogress = (event) => event.lengthComputable && onProgress?.(event.loaded / event.total);
    request.onload = () => (request.status < 300 ? resolve() : reject(new Error("The file could not be saved on this computer.")));
    request.onerror = () => reject(new Error("The local editor stopped. Ask Claude to open it again."));
    request.onabort = () => reject(new Error("Upload cancelled."));
    request.open("PUT", `/api/v1/local/uploads/${bucket}/${objectName}`);
    request.send(file);
  });
  return { promise, abort: () => request.abort() };
}
