// Resets the IndexedDB databases "localPriceTable" and "payload" when a new
// tab session starts (new tab / tab reopened after closing) or the page is
// refreshed. sessionStorage survives refreshes and page-to-page navigation in
// the same tab, but is cleared when the tab closes — so a missing marker means
// a new session. Normal navigation between pages keeps both databases.

import { initLocalPriceTable } from './localPriceTable.js';
import { initPayload, getSelected } from './payloadStore.js';

const SESSION_KEY = 'starstextSession';
const DATABASES = ['localPriceTable', 'payload'];

let ready = null;

function deleteDb(name) {
    return new Promise((resolve) => {
        const req = indexedDB.deleteDatabase(name);
        req.onsuccess = () => resolve();
        req.onerror = () => { console.error(`[session] could not delete ${name}`, req.error); resolve(); };
        req.onblocked = () => console.warn(`[session] deleting ${name} is waiting for other tabs to close it`);
    });
}

function isReload() {
    const nav = performance.getEntriesByType('navigation')[0];
    return nav?.type === 'reload';
}

export function afterLoad(fn) {
    if (document.readyState === 'complete') fn();
    else window.addEventListener('load', fn, { once: true });
}

// Resolves to true if the databases were reset (and reloaded), false otherwise.
// Shared by every script on the page, so the reset only runs once.
export function ensureSession() {
    if (ready) return ready;
    ready = (async () => {
        if (!('indexedDB' in window)) return false;
        let isNew = true;
        try { isNew = !sessionStorage.getItem(SESSION_KEY); } catch { /* storage blocked */ }
        if (!isNew && !isReload()) return false;

        await Promise.all(DATABASES.map(deleteDb));
        try { sessionStorage.setItem(SESSION_KEY, '1'); } catch { /* storage blocked */ }
        await Promise.all([initLocalPriceTable(), initPayload()]);
        return true;
    })();
    return ready;
}

// Shows the browser's "Changes you made may not be saved" prompt on refresh or
// tab close while the payload holds the user's choices. Links to other pages
// of this site don't trigger it, so choices can be carried to the payment page.
export function enableUnloadWarning() {
    let hasPayload = false;
    let internalNav = false;

    const refresh = () => getSelected()
        .then((entries) => { hasPayload = entries.length > 0; })
        .catch(() => { hasPayload = false; });

    window.addEventListener('payload-change', refresh);
    afterLoad(() => ensureSession().then(refresh));

    document.addEventListener('click', (e) => {
        const link = e.target.closest?.('a[href]');
        if (!link || e.defaultPrevented || link.target === '_blank' || link.hasAttribute('download')) return;
        if (new URL(link.href, location.href).origin !== location.origin) return;
        internalNav = true;
        setTimeout(() => { internalNav = false; }, 1000);
    });
    document.addEventListener('submit', (e) => {
        if (!e.defaultPrevented) internalNav = true;
    });

    window.addEventListener('beforeunload', (e) => {
        if (!hasPayload || internalNav) return;
        e.preventDefault();
        e.returnValue = '';
    });
}
