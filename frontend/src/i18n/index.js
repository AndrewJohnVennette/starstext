// Server-side i18n helpers.
//
// The Astro server is a separate process from the Express API, so it does not
// query Postgres directly. It asks /api/i18n/:lang once per language and keeps
// the result in memory; the Express route's ETag makes refreshes cheap.
//
// English is the source language written in the markup, so the English
// dictionary is never downloaded: t(key, 'Home') simply returns 'Home'.

export const LANGUAGES = ['en', 'es', 'fr', 'pt-BR', 'it'];
export const DEFAULT_LANGUAGE = 'en';

export const API_BASE = (import.meta.env.PUBLIC_API_URL ?? 'http://localhost:3000').replace(/\/+$/, '');

const CACHE_TTL = 5 * 60 * 1000;
const cache = new Map();      // lang -> { strings, version, fetchedAt }
const inflight = new Map();   // lang -> Promise<strings>

function normalizeTag(tag) {
    const base = tag.toLowerCase().split('-')[0];
    if (base === 'pt') return 'pt-BR';
    return LANGUAGES.find((lang) => lang.toLowerCase().split('-')[0] === base) ?? null;
}

// "es-AR,es;q=0.9,en;q=0.8" -> "es". Mirrors the client-side detection rules:
// any Portuguese maps to pt-BR, unknown languages are ignored.
export function languageFromHeader(header) {
    if (!header) return null;

    const entries = header
        .split(',')
        .map((part) => {
            const [tag, ...params] = part.trim().split(';');
            const q = params
                .map((p) => p.trim())
                .find((p) => p.startsWith('q='));
            const quality = q ? Number.parseFloat(q.slice(2)) : 1;
            return { tag: tag.trim(), q: Number.isFinite(quality) ? quality : 1 };
        })
        .filter(({ tag }) => tag && tag !== '*')
        .sort((a, b) => b.q - a.q);

    for (const { tag } of entries) {
        const lang = normalizeTag(tag);
        if (lang) return lang;
    }
    return null;
}

export async function getDictionary(lang) {
    if (lang === DEFAULT_LANGUAGE) return {};

    const now = Date.now();
    const hit = cache.get(lang);
    if (hit && now - hit.fetchedAt < CACHE_TTL) return hit.strings;
    if (inflight.has(lang)) return inflight.get(lang);

    const request = (async () => {
        try {
            const res = await fetch(`${API_BASE}/api/i18n/${encodeURIComponent(lang)}`, {
                headers: { accept: 'application/json' },
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const data = await res.json();
            if (!data?.strings) throw new Error('malformed dictionary');
            cache.set(lang, {
                strings: data.strings,
                version: data.version,
                fetchedAt: Date.now(),
            });
            return data.strings;
        } catch (err) {
            console.warn(`[i18n] could not load "${lang}": ${err.message}`);
            // Serve the previous copy if we have one; otherwise fall back to
            // the English text written in the markup.
            return hit?.strings ?? {};
        } finally {
            inflight.delete(lang);
        }
    })();

    inflight.set(lang, request);
    return request;
}

// Usage in a page/component:
//   const { t, lang } = useI18n(Astro);
//   <span data-i18n="nav.home">{t('nav.home', 'Home')}</span>
export function useI18n(Astro) {
    const i18n = Astro.locals?.i18n ?? { lang: DEFAULT_LANGUAGE, strings: {} };
    return {
        lang: i18n.lang,
        strings: i18n.strings,
        t: (key, fallback = '') => i18n.strings[key] ?? fallback,
    };
}
