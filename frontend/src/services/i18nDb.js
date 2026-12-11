// IndexedDB cache for the translation tables.
//
// One record per language in the "dictionaries" store:
//
//   { lang: 'es', version: '…', strings: { 'nav.home': 'Inicio', … }, savedAt }
//
// and one record in "meta" describing the last static bundle we saw. The
// browser reads this store on every page load, so a lost cookie cannot drop
// the visitor back to English.
//
// Every function fails soft (returns null / does nothing) when IndexedDB is
// unavailable, e.g. private windows with storage disabled.

const DB_NAME = 'starstext-i18n';
const DB_VERSION = 1;
const DICTIONARIES = 'dictionaries';
const META = 'meta';

let dbPromise = null;

function openDb() {
    if (!('indexedDB' in window)) return Promise.resolve(null);
    if (dbPromise) return dbPromise;

    dbPromise = new Promise((resolve) => {
        let request;
        try {
            request = indexedDB.open(DB_NAME, DB_VERSION);
        } catch (err) {
            console.warn('[i18n] IndexedDB unavailable:', err);
            resolve(null);
            return;
        }

        request.onupgradeneeded = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains(DICTIONARIES)) {
                db.createObjectStore(DICTIONARIES, { keyPath: 'lang' });
            }
            if (!db.objectStoreNames.contains(META)) {
                db.createObjectStore(META, { keyPath: 'key' });
            }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => {
            console.warn('[i18n] could not open IndexedDB:', request.error);
            resolve(null);
        };
        request.onblocked = () => {
            console.warn('[i18n] IndexedDB open is blocked by another tab');
            resolve(null);
        };
    });

    return dbPromise;
}

function requestToPromise(request) {
    return new Promise((resolve) => {
        request.onsuccess = () => resolve(request.result ?? null);
        request.onerror = () => resolve(null);
    });
}

export async function readDictionary(lang) {
    const db = await openDb();
    if (!db) return null;

    try {
        const tx = db.transaction(DICTIONARIES, 'readonly');
        return await requestToPromise(tx.objectStore(DICTIONARIES).get(lang));
    } catch (err) {
        console.warn(`[i18n] could not read "${lang}" from IndexedDB:`, err);
        return null;
    }
}

export async function writeDictionary(entry) {
    const db = await openDb();
    if (!db) return false;

    try {
        const tx = db.transaction(DICTIONARIES, 'readwrite');
        tx.objectStore(DICTIONARIES).put(entry);
        return true;
    } catch (err) {
        console.warn(`[i18n] could not save "${entry?.lang}" to IndexedDB:`, err);
        return false;
    }
}

export async function writeDictionaries(entries) {
    if (!entries?.length) return false;
    const db = await openDb();
    if (!db) return false;

    try {
        const tx = db.transaction(DICTIONARIES, 'readwrite');
        const store = tx.objectStore(DICTIONARIES);
        for (const entry of entries) store.put(entry);
        return true;
    } catch (err) {
        console.warn('[i18n] could not save dictionaries to IndexedDB:', err);
        return false;
    }
}

export async function readMeta(key) {
    const db = await openDb();
    if (!db) return null;

    try {
        const tx = db.transaction(META, 'readonly');
        return await requestToPromise(tx.objectStore(META).get(key));
    } catch (err) {
        console.warn(`[i18n] could not read "${key}" meta from IndexedDB:`, err);
        return null;
    }
}

export async function writeMeta(entry) {
    const db = await openDb();
    if (!db) return false;

    try {
        const tx = db.transaction(META, 'readwrite');
        tx.objectStore(META).put(entry);
        return true;
    } catch (err) {
        console.warn('[i18n] could not save meta to IndexedDB:', err);
        return false;
    }
}
