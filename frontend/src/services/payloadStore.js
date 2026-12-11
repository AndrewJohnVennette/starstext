// Stores the user's payload choices (item IDs, text and files) in the
// IndexedDB database "payload" until they are uploaded to the server.
// Limits come from each item's "itemWeight" in the database:
// characters for Text items, megabytes (MB) for Photo / Audio / Video.
import { t } from './i18n.js';

const DB_NAME = 'payload';
const DB_VERSION = 1;
const STORE = 'selected';

const MB = 1024 * 1024;

export const FILE_TYPES = {
    Photo: { kind: 'image', types: ['image/jpeg', 'image/png', 'image/webp'], accept: 'image/jpeg,image/png,image/webp', label: 'JPEG, PNG or WebP' },
    Audio: { kind: 'audio', types: ['audio/mpeg', 'audio/mp3'], accept: 'audio/mpeg,.mp3', label: 'MP3' },
    Video: { kind: 'video', types: ['video/mp4'], accept: 'video/mp4', label: 'MP4' },
};

export function ruleFor(item) {
    if (!item) return null;
    if (/^text\b/i.test(item.itemName)) return { kind: 'text', maxChars: item.itemWeight };
    const type = FILE_TYPES[item.itemName];
    return type ? { ...type, maxMB: item.itemWeight, maxBytes: item.itemWeight * MB } : null;
}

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

function run(mode, fn) {
    return openDb().then((db) => new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const req = fn(tx.objectStore(STORE));
        let result;
        if (req) req.onsuccess = () => { result = req.result; };
        tx.oncomplete = () => {
            db.close();
            if (mode === 'readwrite') window.dispatchEvent(new Event('payload-change'));
            resolve(result);
        };
        tx.onerror = () => { db.close(); reject(tx.error); };
        tx.onabort = () => { db.close(); reject(tx.error); };
    }));
}

export async function initPayload() {
    if (!('indexedDB' in window)) return;
    try {
        const db = await openDb();
        db.close();
        await requestPersistence();
    } catch (err) {
        console.error('[payload]', err);
    }
}

export async function requestPersistence() {
    try {
        if (navigator.storage?.persist && !(await navigator.storage.persisted())) {
            await navigator.storage.persist();
        }
    } catch { /* not supported */ }
}

export const getSelected = () => run('readonly', (s) => s.getAll());
export const getEntry = (itemID) => run('readonly', (s) => s.get(itemID));
export const removeItem = (itemID) => run('readwrite', (s) => s.delete(itemID));
export const clearPayload = () => run('readwrite', (s) => s.clear());

export async function addItem({ itemID, itemName, itemWeight }, extra = {}) {
    const existing = await getEntry(itemID);
    const entry = existing ?? {
        itemID, itemName, itemWeight, addedAt: Date.now(),
        text: null, file: null, fileName: null, mimeType: null, size: null,
    };
    return run('readwrite', (s) => s.put({ ...entry, itemName, itemWeight, ...extra }));
}

export function countChars(text) {
    return [...new Intl.Segmenter().segment(text ?? '')].length;
}

export function truncateChars(text, max) {
    return [...new Intl.Segmenter().segment(text ?? '')].slice(0, max).map((s) => s.segment).join('');
}

export async function setText(itemID, text) {
    const entry = await getEntry(itemID);
    if (!entry) throw new Error(t('payload.errNotSelected', 'Item is not selected.'));
    const rule = ruleFor(entry);
    if (rule?.kind !== 'text') throw new Error(t('payload.errNotText', 'Not a text item.'));
    if (countChars(text) > rule.maxChars) throw new Error(t('payload.errTextMax', 'Text must be {n} characters or less.').replace('{n}', rule.maxChars));
    return run('readwrite', (s) => s.put({ ...entry, text }));
}

export function validateFile(item, file) {
    const rule = ruleFor(item);
    if (!rule || rule.kind === 'text') throw new Error(t('payload.errNoFiles', 'This item does not accept files.'));
    if (!rule.types.includes(file.type)) throw new Error(t('payload.errFileType', 'Only {types} files are allowed.').replace('{types}', rule.label));
    if (file.size > rule.maxBytes) throw new Error(t('payload.errFileSize', 'File too large (max {n} MB).').replace('{n}', rule.maxMB));
}

export async function setFile(itemID, file) {
    const entry = await getEntry(itemID);
    if (!entry) throw new Error(t('payload.errNotSelected', 'Item is not selected.'));
    validateFile(entry, file);
    return run('readwrite', (s) => s.put({
        ...entry, file, fileName: file.name, mimeType: file.type, size: file.size,
    }));
}

export async function clearFile(itemID) {
    const entry = await getEntry(itemID);
    if (!entry) return;
    return run('readwrite', (s) => s.put({ ...entry, file: null, fileName: null, mimeType: null, size: null }));
}
