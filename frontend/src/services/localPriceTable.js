// Caches the backend `items` table in the IndexedDB database "localPriceTable".
// Display use only — the server must always compute real prices.

const DB_NAME = 'localPriceTable';
const DB_VERSION = 1;
const STORE = 'items';
const API_BASE = import.meta.env.PUBLIC_API_URL ?? 'http://localhost:3000';

function openDb() {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(STORE)) {
                db.createObjectStore(STORE, { keyPath: 'itemID' });
            }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

async function fetchItems() {
    const res = await fetch(`${API_BASE}/api/items`);
    if (!res.ok) throw new Error(`GET /api/items failed: ${res.status}`);
    return res.json();
}

function populate(db, items) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite');
        const store = tx.objectStore(STORE);
        store.clear();
        for (const item of items) store.put(item);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
    });
}

function readRequest(mode, fn) {
    return openDb().then((db) => new Promise((resolve, reject) => {
        const req = fn(db.transaction(STORE, mode).objectStore(STORE));
        req.onsuccess = () => { resolve(req.result); db.close(); };
        req.onerror = () => { reject(req.error); db.close(); };
    }));
}

export async function initLocalPriceTable() {
    if (!('indexedDB' in window)) return;
    try {
        const items = await fetchItems();
        const db = await openDb();
        await populate(db, items);
        db.close();
    } catch (err) {
        console.error('[localPriceTable]', err);
    }
}

export const getAllLocalItems = () => readRequest('readonly', (s) => s.getAll());
export const getLocalItem = (itemID) => readRequest('readonly', (s) => s.get(itemID));
