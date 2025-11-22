const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const { db } = require('../config/database');
const { auth, authorize } = require('../middleware/auth');
const QRCode = require('qrcode');

// Get all tables
router.get('/', auth, (req, res) => {
  try {
    const { status, section } = req.query;

    let query = 'SELECT * FROM restaurant_tables WHERE 1=1';
    const params = [];

    if (status) {
      query += ' AND status = ?';
      params.push(status);
    }

    if (section) {
      query += ' AND section = ?';
      params.push(section);
    }

    query += ' ORDER BY table_number ASC';

    const tables = db.prepare(query).all(...params);

    // Get current order for occupied tables
    tables.forEach(table => {
      if (table.status === 'occupied') {
        table.current_order = db.prepare(`
          SELECT * FROM orders
          WHERE table_id = ? AND status != 'completed' AND status != 'cancelled'
          ORDER BY created_at DESC
          LIMIT 1
        `).get(table.id);
      }
    });

    res.json(tables);
  } catch (error) {
    console.error('Get tables error:', error);
    res.status(500).json({ error: 'Failed to fetch tables' });
  }
});

// Create table
router.post('/',
  auth,
  authorize('admin', 'manager'),
  body('table_number').notEmpty(),
  (req, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { table_number, seats, section } = req.body;

      // Generate QR code for table
      const qrData = JSON.stringify({
        type: 'table',
        table_number,
        business: process.env.BUSINESS_NAME
      });

      QRCode.toDataURL(qrData, (err, qrCode) => {
        if (err) {
          console.error('QR code generation error:', err);
        }

        const result = db.prepare(`
          INSERT INTO restaurant_tables (table_number, seats, section, qr_code)
          VALUES (?, ?, ?, ?)
        `).run(table_number, seats || 4, section, qrCode);

        const table = db.prepare('SELECT * FROM restaurant_tables WHERE id = ?').get(result.lastInsertRowid);

        res.status(201).json(table);
      });
    } catch (error) {
      console.error('Create table error:', error);
      res.status(500).json({ error: 'Failed to create table' });
    }
  }
);

// Update table
router.put('/:id',
  auth,
  authorize('admin', 'manager'),
  (req, res) => {
    try {
      const { table_number, seats, section, status } = req.body;

      const updates = [];
      const values = [];

      if (table_number !== undefined) { updates.push('table_number = ?'); values.push(table_number); }
      if (seats !== undefined) { updates.push('seats = ?'); values.push(seats); }
      if (section !== undefined) { updates.push('section = ?'); values.push(section); }
      if (status !== undefined) { updates.push('status = ?'); values.push(status); }

      values.push(req.params.id);

      db.prepare(`UPDATE restaurant_tables SET ${updates.join(', ')} WHERE id = ?`).run(...values);

      const table = db.prepare('SELECT * FROM restaurant_tables WHERE id = ?').get(req.params.id);

      res.json(table);
    } catch (error) {
      console.error('Update table error:', error);
      res.status(500).json({ error: 'Failed to update table' });
    }
  }
);

// Delete table
router.delete('/:id',
  auth,
  authorize('admin', 'manager'),
  (req, res) => {
    try {
      db.prepare('DELETE FROM restaurant_tables WHERE id = ?').run(req.params.id);
      res.json({ message: 'Table deleted successfully' });
    } catch (error) {
      console.error('Delete table error:', error);
      res.status(500).json({ error: 'Failed to delete table' });
    }
  }
);

// Get table availability
router.get('/availability', auth, (req, res) => {
  try {
    const availability = db.prepare(`
      SELECT
        status,
        COUNT(*) as count
      FROM restaurant_tables
      GROUP BY status
    `).all();

    const total = db.prepare('SELECT COUNT(*) as count FROM restaurant_tables').get();

    res.json({
      total: total.count,
      breakdown: availability
    });
  } catch (error) {
    console.error('Get table availability error:', error);
    res.status(500).json({ error: 'Failed to fetch table availability' });
  }
});

module.exports = router;
