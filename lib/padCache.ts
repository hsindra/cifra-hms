// Cópia dos áudios de pad no aparelho (IndexedDB): o Show toca daqui, sem
// depender da internet. Só no navegador.

const DB_NAME = 'cifrax-pads';
const STORE = 'files';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

function run<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const req = fn(tx.objectStore(STORE));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      })
  );
}

export function getPadBlob(fileId: string): Promise<Blob | undefined> {
  return run<Blob | undefined>('readonly', (s) => s.get(fileId) as IDBRequest<Blob | undefined>);
}

export async function putPadBlob(fileId: string, blob: Blob): Promise<void> {
  await run('readwrite', (s) => s.put(blob, fileId));
}

export async function deletePadBlob(fileId: string): Promise<void> {
  await run('readwrite', (s) => s.delete(fileId));
}

/** Ids dos arquivos que já estão no aparelho. */
export async function listLocalPadIds(): Promise<Set<string>> {
  try {
    const keys = await run<IDBValidKey[]>('readonly', (s) => s.getAllKeys());
    return new Set(keys.map(String));
  } catch {
    return new Set();
  }
}

/** Garante a cópia local: baixa do Blob se ainda não estiver no aparelho. */
export async function ensureLocalPad(file: { id: string; url: string | null }): Promise<Blob> {
  const cached = await getPadBlob(file.id).catch(() => undefined);
  if (cached) return cached;
  if (!file.url) {
    throw new Error('Esse arquivo só existe no aparelho em que foi carregado.');
  }
  // Store do Blob é privado: baixa pela rota do app (que exige login).
  const res = await fetch(`/api/pads/audio/${encodeURIComponent(file.id)}`);
  if (!res.ok) throw new Error(`Falha ao baixar o pad (${res.status}).`);
  const blob = await res.blob();
  await putPadBlob(file.id, blob).catch(() => null);
  return blob;
}
