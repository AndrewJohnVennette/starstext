// Writes frontend/public/i18n/translations.json from db/translations.js.
//
// The browser uses this file to fill its IndexedDB dictionary cache, so it
// works even when the API or the `lang` cookie is unavailable. It includes
// every language (English included) so the client can also switch back to the
// English text after a page has been translated.
//
//   npm run export:i18n        # from the repo root
//
// The frontend's dev/build scripts run this automatically, so the bundle
// cannot go stale.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { LANGUAGES, translations } = require('../db/translations');

const keys = Object.keys(translations).sort();

const languages = {};
for (const lang of LANGUAGES) {
    const strings = {};
    for (const key of keys) {
        const text = translations[key]?.[lang];
        if (typeof text !== 'string') {
            throw new Error(`[i18n] missing "${lang}" for key "${key}"`);
        }
        strings[key] = text;
    }
    languages[lang] = strings;
}

// Stable across runs unless the wording changes, so the browser can tell
// whether its IndexedDB copy is still current.
const version = crypto
    .createHash('sha1')
    .update(JSON.stringify(languages))
    .digest('hex')
    .slice(0, 16);

const payload = {
    version,
    generatedAt: new Date().toISOString(),
    languages,
};

const outFile = path.join(__dirname, '..', 'frontend', 'public', 'i18n', 'translations.json');

// Leave the file untouched when nothing changed, so dev starts and builds do
// not create diff noise.
try {
    const current = JSON.parse(fs.readFileSync(outFile, 'utf8'));
    if (current.version === version
        && JSON.stringify(current.languages) === JSON.stringify(languages)) {
        console.log(`[i18n] ${path.relative(process.cwd(), outFile)} is up to date (version ${version})`);
        process.exit(0);
    }
} catch { /* missing or unreadable: write a fresh copy */ }

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, `${JSON.stringify(payload, null, 2)}\n`);

console.log(
    `[i18n] wrote ${path.relative(process.cwd(), outFile)} ` +
    `(${keys.length} keys x ${LANGUAGES.length} languages, version ${version})`
);
