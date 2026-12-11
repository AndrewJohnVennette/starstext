// GET /api/i18n/:lang
//
// Returns every string for one language as a flat { key: text } object. The
// language is matched against a fixed whitelist (never interpolated into the
// SQL), so the route cannot be used to read other tables.
//
// The response carries an ETag derived from the content, so the browser (and
// the Astro server) can revalidate cheaply and only download a new dictionary
// when the wording in db/translations.js actually changed.

const express = require('express');
const crypto = require('crypto');
const { pool } = require('../db/database');

const router = express.Router();

const SUPPORTED = ['en', 'es', 'fr', 'pt-BR', 'it'];

router.get('/:lang', async (req, res) => {
    const lang = req.params.lang;
    if (!SUPPORTED.includes(lang)) {
        return res.status(404).json({ error: `Unsupported language: ${lang}` });
    }

    try {
        const { rows } = await pool.query(
            'SELECT "key", "text" FROM translations WHERE "lang" = $1 ORDER BY "key"',
            [lang]
        );
        const strings = Object.fromEntries(rows.map((row) => [row.key, row.text]));
        const version = crypto
            .createHash('sha1')
            .update(JSON.stringify(strings))
            .digest('hex')
            .slice(0, 16);

        res.set('Cache-Control', 'public, max-age=300, stale-while-revalidate=86400');
        res.set('ETag', `"${lang}-${version}"`);

        if (req.headers['if-none-match'] === `"${lang}-${version}"`) {
            return res.status(304).end();
        }

        res.json({ lang, version, strings });
    } catch (err) {
        console.error('[i18n] could not load translations:', err.message);
        res.status(500).json({ error: 'Could not load translations' });
    }
});

module.exports = router;
