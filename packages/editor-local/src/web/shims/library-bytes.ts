/**
 * Bytes the web app keeps in the browser's storage. Here the project folder is a disk read away, so a dropped file is
 * held only until this page closes: its upload has landed by then.
 */
const files = new Map<string, File>();
const key = (clipId: string, source: string) => `${clipId}/${source}`;

export const canWriteOpfs = () => false;
export const idbKey = key;
export const readLocal = async (clipId: string, source: string) => files.get(key(clipId, source)) ?? null;
export const writeLocal = async (clipId: string, source: string, file: File) => void files.set(key(clipId, source), file);
export const removeLocal = async (clipId: string, source: string) => void files.delete(key(clipId, source));
