// Browser-side translations.
//
// The persisted `language-set` value (localStorage, default 'en') decides the
// page language.
//
//   - The server also reads the `lang` cookie, so pages normally arrive
//     already rendered in that language.
//   - When the cookie is missing or blocked, this module reads the matching
//     table from IndexedDB and translates the page instantly on load — no
//     wave, no English flash.
//   - The wave runs only when the visitor actually changes `language-set`.
//
//   import { t, applyLanguage, onLanguageSet } from '../services/i18n.js';
//
//   el.textContent = t('payload.noOptions', 'No options available');
//   onLanguageSet(() => render());   // redraw script-generated text

import {
    readDictionary,
    writeDictionary,
    writeDictionaries,
    readMeta,
    writeMeta,
} from './i18nDb.js';

export const LANGUAGES = ['en', 'es', 'fr', 'pt-BR', 'it'];
export const DEFAULT_LANGUAGE = 'en';

// localStorage key. The stored value is also what the `language-set` event
// reports.
const STORAGE_KEY = 'language-set';
const LEGACY_STORAGE_KEY = 'starstextLang';
const COOKIE_NAME = 'lang';
const COOKIE_MAX_AGE = 60 * 60 * 24 * 365; // 1 year

const API_BASE = (import.meta.env.PUBLIC_API_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
const BASE_PATH = (import.meta.env.BASE_URL ?? '/').replace(/\/+$/, '');
const BUNDLE_URL = `${BASE_PATH}/i18n/translations.json`;
const BUNDLE_CHECK_MS = 60 * 60 * 1000; // revalidate the static bundle hourly

const dictionaries = new Map();

// ── Initial state ──────────────────────────────────────────────────────────

// The server inlines the dictionary it rendered with, so script text is right
// before any request when the stored language matches the server's.
function readInlineDictionary() {
    try {
        const el = document.getElementById('starstext-i18n');
        if (!el?.textContent) return null;

        const data = JSON.parse(el.textContent);
        if (!LANGUAGES.includes(data?.lang) || typeof data.strings !== 'object') return null;
        return { lang: data.lang, strings: data.strings };
    } catch (err) {
        console.warn('[i18n] could not read the inline dictionary:', err);
        return null;
    }
}

const inline = readInlineDictionary();

// The server-rendered language is stored in a data attribute because the head
// script may already have changed <html lang> to the persisted value.
const declaredLanguage = document.documentElement.getAttribute('data-server-lang');
const serverLanguage = LANGUAGES.includes(declaredLanguage)
    ? declaredLanguage
    : inline?.lang
        ?? (LANGUAGES.includes(document.documentElement.lang)
            ? document.documentElement.lang
            : DEFAULT_LANGUAGE);

// "pt-BR", "pt", "pt-PT" -> "pt-BR"; unknown languages are ignored. Mirrors
// the server-side rules in src/i18n/index.js.
function normalizeTag(tag) {
    if (typeof tag !== 'string') return null;
    const base = tag.toLowerCase().split('-')[0];
    if (base === 'pt') return 'pt-BR';
    return LANGUAGES.find((lang) => lang.toLowerCase().split('-')[0] === base) ?? null;
}

function detectBrowserLanguage() {
    const tags = [];
    try { tags.push(...(navigator.languages ?? [])); } catch { /* ignore */ }
    try { tags.push(navigator.language); } catch { /* ignore */ }

    for (const tag of tags) {
        const lang = normalizeTag(tag);
        if (lang) return lang;
    }
    return null;
}

function readStoredLanguage() {
    try {
        const value = localStorage.getItem(STORAGE_KEY);
        if (LANGUAGES.includes(value)) return value;

        // Carry a choice made before the key was renamed.
        const legacy = localStorage.getItem(LEGACY_STORAGE_KEY);
        if (LANGUAGES.includes(legacy)) {
            localStorage.setItem(STORAGE_KEY, legacy);
            localStorage.removeItem(LEGACY_STORAGE_KEY);
            return legacy;
        }
    } catch { /* storage blocked */ }
    return null;
}

function saveStoredLanguage(lang) {
    try {
        localStorage.setItem(STORAGE_KEY, lang);
        localStorage.removeItem(LEGACY_STORAGE_KEY);
    } catch { /* storage blocked */ }
}

function saveCookie(lang) {
    const secure = location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${COOKIE_NAME}=${encodeURIComponent(lang)}; Path=/; Max-Age=${COOKIE_MAX_AGE}; SameSite=Lax${secure}`;
}

const storedLanguage = readStoredLanguage();
const initialLanguage = storedLanguage
    ?? (serverLanguage !== DEFAULT_LANGUAGE ? serverLanguage : detectBrowserLanguage())
    ?? DEFAULT_LANGUAGE;

let current = {
    lang: initialLanguage,
    strings: inline?.lang === initialLanguage ? inline.strings : {},
};

document.documentElement.lang = initialLanguage;

export function getLanguage() {
    return current.lang;
}

// Alias that matches the `language-set` name.
export const getLanguageSet = getLanguage;

// For strings created in scripts. Always pass the English text as fallback so
// a failed download can never leak a raw key into the page.
export function t(key, fallback = '') {
    return current.strings[key] ?? fallback;
}

export function onLanguageSet(handler) {
    window.addEventListener('language-set', (event) => handler(event.detail.lang));
}

function dispatchLanguageSet(lang) {
    window.dispatchEvent(new CustomEvent('language-set', { detail: { lang } }));
}

// ── Dictionary loading: IndexedDB -> static bundle -> API ────────────────

function storeBundle(bundle) {
    const languages = bundle?.languages;
    if (!languages || typeof languages !== 'object') return;

    const now = Date.now();
    const entries = [];
    for (const lang of LANGUAGES) {
        const strings = languages[lang];
        if (!strings || typeof strings !== 'object') continue;

        entries.push({ lang, version: bundle.version ?? '', strings, savedAt: now });
        dictionaries.set(lang, strings);
    }

    writeDictionaries(entries);
    writeMeta({ key: 'bundle', value: { version: bundle.version ?? '', checkedAt: now } });
}

let bundleRequest = null;

// `no-cache` revalidates against the static file, so an unchanged bundle is a
// cheap 304 and a changed one lands in the cache.
function requestBundle() {
    if (bundleRequest) return bundleRequest;

    bundleRequest = (async () => {
        const res = await fetch(BUNDLE_URL, {
            headers: { accept: 'application/json' },
            cache: 'no-cache',
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);

        const data = await res.json();
        if (!data?.languages) throw new Error('malformed bundle');
        return data;
    })();

    return bundleRequest.finally(() => { bundleRequest = null; });
}

let seedPromise = null;

function seedFromBundle() {
    if (seedPromise) return seedPromise;

    seedPromise = (async () => {
        const bundle = await requestBundle();
        storeBundle(bundle);
        return bundle;
    })();

    return seedPromise.finally(() => { seedPromise = null; });
}

let refreshPromise = null;

// Called when a cached table is used: once an hour, revalidate the static
// bundle so rewordings reach visitors who never clear their storage.
function refreshBundleIfStale() {
    if (refreshPromise) return refreshPromise;

    refreshPromise = (async () => {
        const meta = await readMeta('bundle');
        const checkedAt = Number(meta?.value?.checkedAt) || 0;
        if (Date.now() - checkedAt < BUNDLE_CHECK_MS) return;

        try {
            const bundle = await requestBundle();
            const knownVersion = meta?.value?.version;
            if (knownVersion && bundle.version === knownVersion) {
                writeMeta({ key: 'bundle', value: { version: bundle.version, checkedAt: Date.now() } });
                return;
            }
            storeBundle(bundle);
        } catch {
            // Keep the IndexedDB copy; the next page load tries again.
        }
    })();

    return refreshPromise.finally(() => { refreshPromise = null; });
}

export async function getDictionary(lang) {
    if (!LANGUAGES.includes(lang)) return {};
    if (dictionaries.has(lang)) return dictionaries.get(lang);

    const stored = await readDictionary(lang);
    if (stored?.strings && Object.keys(stored.strings).length) {
        dictionaries.set(lang, stored.strings);
        refreshBundleIfStale();
        return stored.strings;
    }

    try {
        const bundle = await seedFromBundle();
        const strings = bundle.languages?.[lang];
        if (strings && Object.keys(strings).length) {
            dictionaries.set(lang, strings);
            return strings;
        }
    } catch (err) {
        console.warn('[i18n] static bundle unavailable:', err.message);
    }

    // Last resort: the API route (requires the Express server).
    try {
        const res = await fetch(`${API_BASE}/api/i18n/${encodeURIComponent(lang)}`, {
            headers: { accept: 'application/json' },
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);

        const data = await res.json();
        const strings = data?.strings ?? {};
        if (Object.keys(strings).length) {
            dictionaries.set(lang, strings);
            writeDictionary({ lang, version: data.version ?? '', strings, savedAt: Date.now() });
            return strings;
        }
    } catch (err) {
        console.warn(`[i18n] could not load "${lang}": ${err.message}`);
    }

    return {};
}

// ── Applying strings ───────────────────────────────────────────────────────

function collectTargets() {
    const targets = [];

    document.querySelectorAll('[data-i18n]').forEach((el) => {
        targets.push({ el, kind: 'text', key: el.dataset.i18n });
    });
    document.querySelectorAll('[data-i18n-html]').forEach((el) => {
        targets.push({ el, kind: 'html', key: el.dataset.i18nHtml });
    });
    document.querySelectorAll('[data-i18n-attr]').forEach((el) => {
        const pairs = el.dataset.i18nAttr
            .split(',')
            .map((pair) => pair.split(':').map((part) => part.trim()))
            .filter(([attr, key]) => attr && key);
        targets.push({ el, kind: 'attr', pairs });
    });

    return targets;
}

function writeTarget(target, strings) {
    if (target.kind === 'text') {
        const value = strings[target.key];
        if (value != null) target.el.textContent = value;
        return;
    }
    if (target.kind === 'html') {
        const value = strings[target.key];
        if (value != null) target.el.innerHTML = value;
        return;
    }
    for (const [attr, key] of target.pairs) {
        const value = strings[key];
        if (value != null) target.el.setAttribute(attr, value);
    }
}

// Page-load path: no animation, no wave.
function applyStrings(strings) {
    for (const target of collectTargets()) writeTarget(target, strings);
}

// ── Wave ────────────────────────────────────────────────────────────────────
// Style A: the text on screen falls away and comes back, one element after
// another from the top of the page down. Off-screen elements (including the
// contents of closed dialogs) change instantly. Reduced motion changes
// everything instantly.

const OUT_MS = 220;
const IN_MS = 360;

let runId = 0;

// Deferred module scripts all run before DOMContentLoaded, so waiting for it
// guarantees every onLanguageSet listener (components rendered later in the
// page) is registered before the page-load translation announces itself.
function whenScriptsReady() {
    if (document.readyState === 'complete') return Promise.resolve();

    return new Promise((resolve) => {
        let done = false;
        const finish = () => {
            if (done) return;
            done = true;
            resolve();
        };
        // DOMContentLoaded fires after every deferred module script (and so
        // after every listener) has run. The timer only guards the unusual
        // case where it already fired while this module was loading.
        document.addEventListener('DOMContentLoaded', finish, { once: true });
        setTimeout(finish, 100);
    });
}

// Page-load translation: make the page match the stored `language-set` value
// without the wave. The choice was already applied by the head script (which
// hides the page until this finishes when the server rendered a different
// language), so there is nothing to animate.
export async function bootstrapLanguage() {
    await whenScriptsReady();

    const target = current.lang;
    const root = document.documentElement;

    // The stored value is the source of truth; make the server agree next time.
    saveStoredLanguage(target);
    if (target !== serverLanguage) saveCookie(target);

    const ready = target === serverLanguage
        && (target === DEFAULT_LANGUAGE || Object.keys(current.strings).length > 0);

    try {
        if (ready) return false;

        const strings = await getDictionary(target);
        if (!strings || !Object.keys(strings).length) return false;

        applyStrings(strings);
        current = { lang: target, strings };
        dispatchLanguageSet(target);
        return true;
    } finally {
        root.removeAttribute('data-i18n-pending');
    }
}

export async function applyLanguage(lang) {
    if (!LANGUAGES.includes(lang)) return false;

    const changed = lang !== current.lang;

    // Persist first so the choice survives even if the dictionary fails; the
    // next page reads IndexedDB and renders it without the cookie.
    saveStoredLanguage(lang);

    if (!changed) return false;

    saveCookie(lang);
    document.documentElement.lang = lang;

    let strings;
    try {
        strings = await getDictionary(lang);
    } catch {
        strings = {};
    }

    if (!strings || !Object.keys(strings).length) {
        console.error(`[i18n] no dictionary for "${lang}"`);
        // Nothing to show yet: reload once so the server (which now has the
        // cookie) draws the page. The guard stops a reload loop if that fails.
        try {
            if (sessionStorage.getItem('i18nRetry') !== lang) {
                sessionStorage.setItem('i18nRetry', lang);
                window.location.reload();
            } else {
                sessionStorage.removeItem('i18nRetry');
            }
        } catch {
            window.location.reload();
        }
        return false;
    }

    try { sessionStorage.removeItem('i18nRetry'); } catch { /* ignore */ }

    const token = ++runId;
    const targets = collectTargets();
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let lastDelay = 0;

    for (const target of targets) {
        const { el } = target;
        el.classList.remove('i18n-out', 'i18n-in');

        if (reduceMotion) {
            writeTarget(target, strings);
            continue;
        }

        const rect = el.getBoundingClientRect();
        const onScreen = rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight;
        if (!onScreen) {
            writeTarget(target, strings);
            continue;
        }

        // 0.3 ms per pixel down the page, capped at 600 ms. The extra left
        // offset makes elements in the same row start at slightly different
        // times, so the wave reads as a diagonal sweep rather than a line.
        const delay = Math.min(600, Math.max(0, rect.top) * 0.3 + Math.max(0, rect.left) * 0.03);
        lastDelay = Math.max(lastDelay, delay);

        el.style.setProperty('--wave', `${delay}ms`);
        el.classList.add('i18n-out');

        window.setTimeout(() => {
            if (token !== runId) return;
            writeTarget(target, strings);
            el.classList.remove('i18n-out');
            el.classList.add('i18n-in');
            window.setTimeout(() => {
                if (token === runId) el.classList.remove('i18n-in');
            }, IN_MS + 40);
        }, delay + OUT_MS);
    }

    current = { lang, strings };

    window.setTimeout(() => {
        if (token !== runId) return;
        dispatchLanguageSet(lang);
    }, reduceMotion ? 0 : lastDelay + OUT_MS + IN_MS + 40);

    return true;
}
