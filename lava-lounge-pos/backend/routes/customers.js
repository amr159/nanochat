const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const { db } = require('../config/database');
const { auth, authorize } = require('../middleware/auth');

// Get all customers
router.get('/', auth, (req, res) => {
  try {
    const { search, limit } = req.query;

    let query = 'SELECT * FROM customers WHERE is_active = 1';
    const params = [];

    if (search) {
      query += ' AND (name LIKE ? OR email LIKE ? OR phone LIKE ?)';
      params.push(`%${search}%`, `%${search}%`, `%${search}%`);
    }

    query += ' ORDER BY total_spent DESC';

    if (limit) {
      query += ' LIMIT ?';
      params.push(parseInt(limit));
    }

    const customers = db.prepare(query).all(...params);

    res.json(customers);
  } catch (error) {
    console.error('Get customers error:', error);
    res.status(500).json({ error: 'Failed to fetch customers' });
  }
});

// Get single customer
router.get('/:id', auth, (req, res) => {
  try {
    const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(req.params.id);

    if (!customer) {
      return res.status(404).json({ error: 'Customer not found' });
    }

    // Get recent orders
    customer.recent_orders = db.prepare(`
      SELECT * FROM orders
      WHERE customer_id = ?
      ORDER BY created_at DESC
      LIMIT 10
    `).all(req.params.id);

    // Get loyalty transactions
    customer.loyalty_history = db.prepare(`
      SELECT * FROM loyalty_transactions
      WHERE customer_id = ?
      ORDER BY created_at DESC
      LIMIT 20
    `).all(req.params.id);

    res.json(customer);
  } catch (error) {
    console.error('Get customer error:', error);
    res.status(500).json({ error: 'Failed to fetch customer' });
  }
});

// Create customer
router.post('/',
  auth,
  body('name').notEmpty(),
  (req, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { name, email, phone, birthday, notes } = req.body;

      const result = db.prepare(`
        INSERT INTO customers (name, email, phone, birthday, notes)
        VALUES (?, ?, ?, ?, ?)
      `).run(name, email, phone, birthday, notes);

      const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(result.lastInsertRowid);

      res.status(201).json(customer);
    } catch (error) {
      console.error('Create customer error:', error);
      res.status(500).json({ error: 'Failed to create customer' });
    }
  }
);

// Update customer
router.put('/:id', auth, (req, res) => {
  try {
    const { name, email, phone, birthday, notes } = req.body;

    const updates = [];
    const values = [];

    if (name !== undefined) { updates.push('name = ?'); values.push(name); }
    if (email !== undefined) { updates.push('email = ?'); values.push(email); }
    if (phone !== undefined) { updates.push('phone = ?'); values.push(phone); }
    if (birthday !== undefined) { updates.push('birthday = ?'); values.push(birthday); }
    if (notes !== undefined) { updates.push('notes = ?'); values.push(notes); }

    updates.push('updated_at = CURRENT_TIMESTAMP');
    values.push(req.params.id);

    db.prepare(`UPDATE customers SET ${updates.join(', ')} WHERE id = ?`).run(...values);

    const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(req.params.id);

    res.json(customer);
  } catch (error) {
    console.error('Update customer error:', error);
    res.status(500).json({ error: 'Failed to update customer' });
  }
});

// Redeem loyalty points
router.post('/:id/redeem-points',
  auth,
  body('points').isInt({ min: 1 }),
  (req, res) => {
    try {
      const { points } = req.body;

      const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(req.params.id);

      if (!customer) {
        return res.status(404).json({ error: 'Customer not found' });
      }

      if (customer.loyalty_points < points) {
        return res.status(400).json({ error: 'Insufficient loyalty points' });
      }

      db.prepare('UPDATE customers SET loyalty_points = loyalty_points - ? WHERE id = ?')
        .run(points, req.params.id);

      // Record transaction
      db.prepare(`
        INSERT INTO loyalty_transactions (customer_id, points, type, description)
        VALUES (?, ?, 'redeemed', 'Points redeemed')
      `).run(req.params.id, -points);

      const updatedCustomer = db.prepare('SELECT * FROM customers WHERE id = ?').get(req.params.id);

      res.json(updatedCustomer);
    } catch (error) {
      console.error('Redeem points error:', error);
      res.status(500).json({ error: 'Failed to redeem points' });
    }
  }
);

// Adjust loyalty points (admin only)
router.post('/:id/adjust-points',
  auth,
  authorize('admin', 'manager'),
  body('points').isInt(),
  body('description').notEmpty(),
  (req, res) => {
    try {
      const { points, description } = req.body;

      db.prepare('UPDATE customers SET loyalty_points = loyalty_points + ? WHERE id = ?')
        .run(points, req.params.id);

      // Record transaction
      db.prepare(`
        INSERT INTO loyalty_transactions (customer_id, points, type, description)
        VALUES (?, ?, 'adjusted', ?)
      `).run(req.params.id, points, description);

      const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(req.params.id);

      res.json(customer);
    } catch (error) {
      console.error('Adjust points error:', error);
      res.status(500).json({ error: 'Failed to adjust points' });
    }
  }
);

// Get top customers
router.get('/reports/top-customers', auth, authorize('admin', 'manager'), (req, res) => {
  try {
    const { limit = 10 } = req.query;

    const customers = db.prepare(`
      SELECT * FROM customers
      WHERE is_active = 1
      ORDER BY total_spent DESC
      LIMIT ?
    `).all(parseInt(limit));

    res.json(customers);
  } catch (error) {
    console.error('Get top customers error:', error);
    res.status(500).json({ error: 'Failed to fetch top customers' });
  }
});

module.exports = router;
