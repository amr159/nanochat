const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const { body, validationResult } = require('express-validator');
const { db } = require('../config/database');
const { auth, authorize } = require('../middleware/auth');

// Get all users
router.get('/', auth, authorize('admin', 'manager'), (req, res) => {
  try {
    const users = db.prepare(`
      SELECT id, username, email, full_name, role, pin, is_active, created_at
      FROM users
      ORDER BY created_at DESC
    `).all();

    res.json(users);
  } catch (error) {
    console.error('Get users error:', error);
    res.status(500).json({ error: 'Failed to fetch users' });
  }
});

// Get single user
router.get('/:id', auth, (req, res) => {
  try {
    // Users can view their own profile, admin/manager can view all
    if (req.user.id !== parseInt(req.params.id) && !['admin', 'manager'].includes(req.user.role)) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }

    const user = db.prepare(`
      SELECT id, username, email, full_name, role, pin, is_active, created_at
      FROM users
      WHERE id = ?
    `).get(req.params.id);

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    res.json(user);
  } catch (error) {
    console.error('Get user error:', error);
    res.status(500).json({ error: 'Failed to fetch user' });
  }
});

// Create user
router.post('/',
  auth,
  authorize('admin', 'manager'),
  body('username').notEmpty(),
  body('email').isEmail(),
  body('password').isLength({ min: 6 }),
  body('full_name').notEmpty(),
  body('role').isIn(['admin', 'manager', 'cashier', 'kitchen', 'waiter']),
  async (req, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { username, email, password, full_name, role, pin } = req.body;

      // Only admin can create admin users
      if (role === 'admin' && req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Only admins can create admin users' });
      }

      const hashedPassword = await bcrypt.hash(password, 10);

      const result = db.prepare(`
        INSERT INTO users (username, email, password, full_name, role, pin)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(username, email, hashedPassword, full_name, role, pin);

      const user = db.prepare(`
        SELECT id, username, email, full_name, role, pin, is_active, created_at
        FROM users WHERE id = ?
      `).get(result.lastInsertRowid);

      res.status(201).json(user);
    } catch (error) {
      console.error('Create user error:', error);
      if (error.message.includes('UNIQUE constraint failed')) {
        res.status(400).json({ error: 'Username or email already exists' });
      } else {
        res.status(500).json({ error: 'Failed to create user' });
      }
    }
  }
);

// Update user
router.put('/:id',
  auth,
  authorize('admin', 'manager'),
  async (req, res) => {
    try {
      const { username, email, full_name, role, pin, is_active, password } = req.body;

      // Only admin can update admin users
      const targetUser = db.prepare('SELECT role FROM users WHERE id = ?').get(req.params.id);
      if (targetUser?.role === 'admin' && req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Only admins can update admin users' });
      }

      const updates = [];
      const values = [];

      if (username !== undefined) { updates.push('username = ?'); values.push(username); }
      if (email !== undefined) { updates.push('email = ?'); values.push(email); }
      if (full_name !== undefined) { updates.push('full_name = ?'); values.push(full_name); }
      if (role !== undefined) { updates.push('role = ?'); values.push(role); }
      if (pin !== undefined) { updates.push('pin = ?'); values.push(pin); }
      if (is_active !== undefined) { updates.push('is_active = ?'); values.push(is_active ? 1 : 0); }

      if (password) {
        const hashedPassword = await bcrypt.hash(password, 10);
        updates.push('password = ?');
        values.push(hashedPassword);
      }

      updates.push('updated_at = CURRENT_TIMESTAMP');
      values.push(req.params.id);

      db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).run(...values);

      const user = db.prepare(`
        SELECT id, username, email, full_name, role, pin, is_active, created_at
        FROM users WHERE id = ?
      `).get(req.params.id);

      res.json(user);
    } catch (error) {
      console.error('Update user error:', error);
      res.status(500).json({ error: 'Failed to update user' });
    }
  }
);

// Delete user
router.delete('/:id',
  auth,
  authorize('admin'),
  (req, res) => {
    try {
      // Prevent deleting yourself
      if (req.user.id === parseInt(req.params.id)) {
        return res.status(400).json({ error: 'Cannot delete your own account' });
      }

      db.prepare('DELETE FROM users WHERE id = ?').run(req.params.id);
      res.json({ message: 'User deleted successfully' });
    } catch (error) {
      console.error('Delete user error:', error);
      res.status(500).json({ error: 'Failed to delete user' });
    }
  }
);

module.exports = router;
