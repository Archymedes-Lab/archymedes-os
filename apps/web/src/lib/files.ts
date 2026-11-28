import type { DocumentRecord } from "@archymedes/engine/api-types";

/**
 * Document bytes. In the browser edition they stay on this device (IndexedDB);
 * in the cloud they go to the workspace's private storage.
 */
const DB = "archymedes-os-files";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore("files");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function putLocalFile(id: string, blob: Blob): Promise<void> {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("files", "readwrite");
    tx.objectStore("files").put(blob, id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getLocalFile(id: string): Promise<Blob | null> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const req = db.transaction("files").objectStore("files").get(id);
    req.onsuccess = () => resolve((req.result as Blob | undefined) ?? null);
    req.onerror = () => reject(req.error);
  });
}

export async function clearLocalFiles(): Promise<void> {
  const db = await open();
  await new Promise<void>((resolve) => {
    const tx = db.transaction("files", "readwrite");
    tx.objectStore("files").clear();
    tx.oncomplete = () => resolve();
  });
}

export interface BackupFile {
  id: string;
  base64: string;
}

/** Include the actual attachments, not just their metadata, in a portable backup. */
export async function backupLocalFiles(documents: DocumentRecord[]): Promise<BackupFile[]> {
  return Promise.all(documents.filter((d) => d.storage === "browser").map(async (doc) => {
    const blob = await getLocalFile(doc.id);
    if (!blob) throw new Error(`Cannot back up ${doc.name}: the attached file is missing from this browser.`);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return { id: doc.id, base64: btoa(binary) };
  }));
}

/** Validate every file before changing storage; reject incomplete or tampered backups. */
export async function restoreLocalFiles(documents: DocumentRecord[], files: unknown): Promise<void> {
  if (files === undefined) return; // Earlier backups explicitly excluded file bytes.
  if (!Array.isArray(files)) throw new Error("The backup's attached files are damaged.");
  const docs = documents.filter((d) => d.storage === "browser");
  if (files.length !== docs.length) throw new Error("The backup's attached files are incomplete.");
  const seen = new Set<string>();
  const blobs = await Promise.all(files.map(async (file: unknown) => {
    const f = file as Partial<BackupFile> | null;
    const doc = docs.find((d) => d.id === f?.id);
    if (!doc || typeof f?.base64 !== "string" || seen.has(doc.id)) throw new Error("The backup's attached files are damaged.");
    seen.add(doc.id);
    let bytes: Uint8Array;
    try {
      bytes = Uint8Array.from(atob(f.base64), (c) => c.charCodeAt(0));
    } catch {
      throw new Error(`The backup file ${doc.name} is damaged.`);
    }
    if (bytes.length !== doc.size || await sha256Hex(bytes.buffer as ArrayBuffer) !== doc.sha256) throw new Error(`The backup file ${doc.name} does not match its recorded digest.`);
    return { id: doc.id, blob: new Blob([new Uint8Array(bytes)], { type: doc.mime }) };
  }));
  if (!blobs.length) return;
  const db = await open();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("files", "readwrite");
      for (const f of blobs) tx.objectStore("files").put(f.blob, f.id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error("Restoring attached files was interrupted."));
    });
  } finally {
    db.close();
  }
}

export async function sha256Hex(data: ArrayBuffer | string): Promise<string> {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const TEXT = /^(text\/|application\/(json|csv|xml|x-markdown))/;

/** First few thousand characters of a text document, kept for context and search. */
export async function textPreview(file: File): Promise<string> {
  if (!TEXT.test(file.type) && !/\.(md|txt|csv|json)$/i.test(file.name)) return "";
  return (await file.slice(0, 16_000).text()).replace(/\s+/g, " ").trim().slice(0, 4000);
}
