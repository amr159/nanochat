const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const { db } = require('../config/database');
const { auth, authorize } = require('../middleware/auth');

// Get all categories
router.get('/', auth, (req, res) => {
  try {
    const categories = db.prepare(`
      SELECT c.*, COUNT(p.id) as product_count
      FROM categories c
      LEFT JOIN products p ON c.id = p.category_id AND p.is_available = 1
      WHERE c.is_active = 1
      GROUP BY c.id
      ORDER BY c.sort_order ASC, c.name ASC
    `).all();

    res.json(categories);
  } catch (error) {
    console.error('Get categories error:', error);
    res.status(500).json({ error: 'Failed to fetch categories' });
  }
});

// Create category
router.post('/',
  auth,
  authorize('admin', 'manager'),
  body('name').notEmpty(),
  (req, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { name, description, color, icon, sort_order } = req.body;

      const result = db.prepare(`
        INSERT INTO categories (name, description, color, icon, sort_order)
        VALUES (?, ?, ?, ?, ?)
      `).run(name, description, color || '#3B82F6', icon, sort_order || 0);

      const category = db.prepare('SELECT * FROM categories WHERE id = ?').get(result.lastInsertRowid);

      res.status(201).json(category);
    } catch (error) {
      console.error('Create category error:', error);
      res.status(500).json({ error: 'Failed to create category' });
    }
  }
);

// Update category
router.put('/:id',
  auth,
  authorize('admin', 'manager'),
  (req, res) => {
    try {
      const { name, description, color, icon, sort_order, is_active } = req.body;

      const updates = [];
      const values = [];

      if (name !== undefined) { updates.push('name = ?'); values.push(name); }
      if (description !== undefined) { updates.push('description = ?'); values.push(description); }
      if (color !== undefined) { updates.push('color = ?'); values.push(color); }
      if (icon !== undefined) { updates.push('icon = ?'); values.push(icon); }
      if (sort_order !== undefined) { updates.push('sort_order = ?'); values.push(sort_order); }
      if (is_active !== undefined) { updates.push('is_active = ?'); values.push(is_active ? 1 : 0); }

      values.push(req.params.id);

      db.prepare(`UPDATE categories SET ${updates.join(', ')} WHERE id = ?`).run(...values);

      const category = db.prepare('SELECT * FROM categories WHERE id = ?').get(req.params.id);

      res.json(category);
    } catch (error) {
      console.error('Update category error:', error);
      res.status(500).json({ error: 'Failed to update category' });
    }
  }
);

// Delete category
router.delete('/:id',
  auth,
  authorize('admin', 'manager'),
  (req, res) => {
    try {
      // Check if category has products
      const productCount = db.prepare('SELECT COUNT(*) as count FROM products WHERE category_id = ?')
        .get(req.params.id);

      if (productCount.count > 0) {
        return res.status(400).json({
          error: 'Cannot delete category with products. Please reassign or delete products first.'
        });
      }

      db.prepare('DELETE FROM categories WHERE id = ?').run(req.params.id);
      res.json({ message: 'Category deleted successfully' });
    } catch (error) {
      console.error('Delete category error:', error);
      res.status(500).json({ error: 'Failed to delete category' });
    }
  }
);

module.exports = router;
