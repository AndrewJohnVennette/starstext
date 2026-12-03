const express  = require('express');
const { queries } = require('../db/database');

const router = express.Router();

// GET /api/items
// Returns every row in the `items` table.
router.get('/', async (req, res) => {
    try {
        const { rows } = await queries.getAllItems();
        return res.json(rows);
    } catch (err) {
        console.error('[DB] getAllItems failed:', err.message);
        return res.status(500).json({ error: 'Database error.' });
    }
});

module.exports = router;
