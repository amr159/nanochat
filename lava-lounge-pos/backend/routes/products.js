const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const { db } = require('../config/database');
const { auth, authorize } = require('../middleware/auth');

// Get all products with optional filters
router.get('/', auth, (req, res) => {
  try {
    const { category_id, available, search } = req.query;

    let query = `
      SELECT p.*, c.name as category_name, c.color as category_color
      FROM products p
      LEFT JOIN categories c ON p.category_id = c.id
      WHERE 1=1
    `;
    const params = [];

    if (category_id) {
      query += ' AND p.category_id = ?';
      params.push(category_id);
    }

    if (available === 'true') {
      query += ' AND p.is_available = 1';
    }

    if (search) {
      query += ' AND (p.name LIKE ? OR p.description LIKE ? OR p.sku LIKE ?)';
      params.push(`%${search}%`, `%${search}%`, `%${search}%`);
    }

    query += ' ORDER BY p.sort_order ASC, p.name ASC';

    const products = db.prepare(query).all(...params);

    // Get modifiers for each product
    products.forEach(product => {
      product.modifiers = db.prepare(`
        SELECT pm.*, pmo.id as option_id, pmo.name as option_name, pmo.price_adjustment
        FROM product_modifier_links pml
        JOIN product_modifiers pm ON pml.modifier_id = pm.id
        LEFT JOIN product_modifier_options pmo ON pm.id = pmo.modifier_id
        WHERE pml.product_id = ?
        ORDER BY pm.id, pmo.id
      `).all(product.id);
    });

    res.json(products);
  } catch (error) {
    console.error('Get products error:', error);
    res.status(500).json({ error: 'Failed to fetch products' });
  }
});

// Get single product
router.get('/:id', auth, (req, res) => {
  try {
    const product = db.prepare(`
      SELECT p.*, c.name as category_name
      FROM products p
      LEFT JOIN categories c ON p.category_id = c.id
      WHERE p.id = ?
    `).get(req.params.id);

    if (!product) {
      return res.status(404).json({ error: 'Product not found' });
    }

    // Get modifiers
    product.modifiers = db.prepare(`
      SELECT pm.*, pmo.id as option_id, pmo.name as option_name, pmo.price_adjustment
      FROM product_modifier_links pml
      JOIN product_modifiers pm ON pml.modifier_id = pm.id
      LEFT JOIN product_modifier_options pmo ON pm.id = pmo.modifier_id
      WHERE pml.product_id = ?
      ORDER BY pm.id, pmo.id
    `).all(product.id);

    res.json(product);
  } catch (error) {
    console.error('Get product error:', error);
    res.status(500).json({ error: 'Failed to fetch product' });
  }
});

// Create product
router.post('/',
  auth,
  authorize('admin', 'manager'),
  body('name').notEmpty(),
  body('category_id').isInt(),
  body('price').isFloat({ min: 0 }),
  (req, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const {
        name, description, category_id, price, cost, sku, barcode,
        image_url, track_inventory, current_stock, min_stock_level,
        max_stock_level, tax_rate, prep_time, calories
      } = req.body;

      const result = db.prepare(`
        INSERT INTO products (
          name, description, category_id, price, cost, sku, barcode,
          image_url, track_inventory, current_stock, min_stock_level,
          max_stock_level, tax_rate, prep_time, calories
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        name, description, category_id, price, cost || 0, sku, barcode,
        image_url, track_inventory !== false ? 1 : 0, current_stock || 0,
        min_stock_level || 10, max_stock_level || 100, tax_rate || 0.08,
        prep_time || 5, calories
      );

      const product = db.prepare('SELECT * FROM products WHERE id = ?').get(result.lastInsertRowid);

      res.status(201).json(product);
    } catch (error) {
      console.error('Create product error:', error);
      res.status(500).json({ error: 'Failed to create product' });
    }
  }
);

// Update product
router.put('/:id',
  auth,
  authorize('admin', 'manager'),
  (req, res) => {
    try {
      const {
        name, description, category_id, price, cost, sku, barcode,
        image_url, is_available, track_inventory, current_stock,
        min_stock_level, max_stock_level, tax_rate, prep_time, calories
      } = req.body;

      const updates = [];
      const values = [];

      if (name !== undefined) { updates.push('name = ?'); values.push(name); }
      if (description !== undefined) { updates.push('description = ?'); values.push(description); }
      if (category_id !== undefined) { updates.push('category_id = ?'); values.push(category_id); }
      if (price !== undefined) { updates.push('price = ?'); values.push(price); }
      if (cost !== undefined) { updates.push('cost = ?'); values.push(cost); }
      if (sku !== undefined) { updates.push('sku = ?'); values.push(sku); }
      if (barcode !== undefined) { updates.push('barcode = ?'); values.push(barcode); }
      if (image_url !== undefined) { updates.push('image_url = ?'); values.push(image_url); }
      if (is_available !== undefined) { updates.push('is_available = ?'); values.push(is_available ? 1 : 0); }
      if (track_inventory !== undefined) { updates.push('track_inventory = ?'); values.push(track_inventory ? 1 : 0); }
      if (current_stock !== undefined) { updates.push('current_stock = ?'); values.push(current_stock); }
      if (min_stock_level !== undefined) { updates.push('min_stock_level = ?'); values.push(min_stock_level); }
      if (max_stock_level !== undefined) { updates.push('max_stock_level = ?'); values.push(max_stock_level); }
      if (tax_rate !== undefined) { updates.push('tax_rate = ?'); values.push(tax_rate); }
      if (prep_time !== undefined) { updates.push('prep_time = ?'); values.push(prep_time); }
      if (calories !== undefined) { updates.push('calories = ?'); values.push(calories); }

      updates.push('updated_at = CURRENT_TIMESTAMP');
      values.push(req.params.id);

      db.prepare(`UPDATE products SET ${updates.join(', ')} WHERE id = ?`).run(...values);

      const product = db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id);

      res.json(product);
    } catch (error) {
      console.error('Update product error:', error);
      res.status(500).json({ error: 'Failed to update product' });
    }
  }
);

// Delete product
router.delete('/:id',
  auth,
  authorize('admin', 'manager'),
  (req, res) => {
    try {
      db.prepare('DELETE FROM products WHERE id = ?').run(req.params.id);
      res.json({ message: 'Product deleted successfully' });
    } catch (error) {
      console.error('Delete product error:', error);
      res.status(500).json({ error: 'Failed to delete product' });
    }
  }
);

// Get low stock products
router.get('/alerts/low-stock', auth, authorize('admin', 'manager'), (req, res) => {
  try {
    const products = db.prepare(`
      SELECT p.*, c.name as category_name
      FROM products p
      LEFT JOIN categories c ON p.category_id = c.id
      WHERE p.track_inventory = 1 AND p.current_stock <= p.min_stock_level
      ORDER BY p.current_stock ASC
    `).all();

    res.json(products);
  } catch (error) {
    console.error('Get low stock error:', error);
    res.status(500).json({ error: 'Failed to fetch low stock products' });
  }
});

module.exports = router;
