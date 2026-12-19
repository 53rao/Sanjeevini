export type ReportStatus =
  | "queued_offline"
  | "uploading"
  | "processing"
  | "auto"
  | "pending"
  | "retake"
  | "upload_failed"
  | "waiting_config";

export type QueuedReport = {
  id: string;
  species: string;
  note: string;
  latitude?: number;
  longitude?: number;
  createdAt: string;
  status: ReportStatus;
  uploadStage: "queued" | "closeup_uploaded" | "main_uploaded";
  main: Blob;
  closeup?: Blob;
  error?: string;
};

const DB_NAME = "sanjeevini-reports";
const STORE_NAME = "outbox";
const DB_VERSION = 1;

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open the report queue"));
  });
}

async function withStore<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, mode);
    const request = operation(transaction.objectStore(STORE_NAME));
    let result: T;
    request.onsuccess = () => { result = request.result; };
    request.onerror = () => reject(request.error ?? new Error("Report queue request failed"));
    transaction.oncomplete = () => { db.close(); resolve(result); };
    transaction.onerror = () => reject(transaction.error ?? new Error("Report queue transaction failed"));
  });
}

export function listQueuedReports(): Promise<QueuedReport[]> {
  return withStore("readonly", (store) => store.getAll());
}

export function saveQueuedReport(report: QueuedReport): Promise<IDBValidKey> {
  return withStore("readwrite", (store) => store.put(report));
}

export async function updateQueuedReport(id: string, update: Partial<QueuedReport>): Promise<void> {
  const existing = await withStore("readonly", (store) => store.get(id));
  if (!existing) return;
  await withStore("readwrite", (store) => store.put({ ...existing, ...update }));
}
