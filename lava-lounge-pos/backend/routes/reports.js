const express = require('express');
const router = express.Router();
const { db } = require('../config/database');
const { auth, authorize } = require('../middleware/auth');

// Sales report
router.get('/sales', auth, authorize('admin', 'manager'), (req, res) => {
  try {
    const { date_from, date_to, group_by } = req.query;

    let query = `
      SELECT
        DATE(created_at) as date,
        COUNT(*) as total_orders,
        SUM(CASE WHEN payment_status = 'paid' THEN total ELSE 0 END) as total_sales,
        SUM(CASE WHEN payment_status = 'paid' THEN subtotal ELSE 0 END) as subtotal,
        SUM(CASE WHEN payment_status = 'paid' THEN tax ELSE 0 END) as total_tax,
        SUM(CASE WHEN payment_status = 'paid' THEN discount ELSE 0 END) as total_discount,
        SUM(CASE WHEN payment_status = 'paid' THEN tip ELSE 0 END) as total_tips,
        AVG(CASE WHEN payment_status = 'paid' THEN total ELSE NULL END) as average_order
      FROM orders
      WHERE payment_status = 'paid'
    `;
    const params = [];

    if (date_from) {
      query += ' AND DATE(created_at) >= DATE(?)';
      params.push(date_from);
    }

    if (date_to) {
      query += ' AND DATE(created_at) <= DATE(?)';
      params.push(date_to);
    }

    if (group_by === 'month') {
      query = query.replace('DATE(created_at) as date', 'strftime("%Y-%m", created_at) as date');
    }

    query += ' GROUP BY date ORDER BY date DESC';

    const sales = db.prepare(query).all(...params);

    res.json(sales);
  } catch (error) {
    console.error('Get sales report error:', error);
    res.status(500).json({ error: 'Failed to fetch sales report' });
  }
});

// Product performance report
router.get('/products', auth, authorize('admin', 'manager'), (req, res) => {
  try {
    const { date_from, date_to, limit } = req.query;

    let query = `
      SELECT
        p.id,
        p.name,
        p.category_id,
        c.name as category_name,
        COUNT(oi.id) as times_sold,
        SUM(oi.quantity) as total_quantity,
        SUM(oi.total) as total_revenue,
        AVG(oi.unit_price) as average_price
      FROM order_items oi
      JOIN products p ON oi.product_id = p.id
      LEFT JOIN categories c ON p.category_id = c.id
      JOIN orders o ON oi.order_id = o.id
      WHERE o.payment_status = 'paid'
    `;
    const params = [];

    if (date_from) {
      query += ' AND DATE(o.created_at) >= DATE(?)';
      params.push(date_from);
    }

    if (date_to) {
      query += ' AND DATE(o.created_at) <= DATE(?)';
      params.push(date_to);
    }

    query += ' GROUP BY p.id ORDER BY total_revenue DESC';

    if (limit) {
      query += ' LIMIT ?';
      params.push(parseInt(limit));
    }

    const products = db.prepare(query).all(...params);

    res.json(products);
  } catch (error) {
    console.error('Get product report error:', error);
    res.status(500).json({ error: 'Failed to fetch product report' });
  }
});

// Category performance report
router.get('/categories', auth, authorize('admin', 'manager'), (req, res) => {
  try {
    const { date_from, date_to } = req.query;

    let query = `
      SELECT
        c.id,
        c.name,
        c.color,
        COUNT(DISTINCT oi.id) as items_sold,
        SUM(oi.quantity) as total_quantity,
        SUM(oi.total) as total_revenue
      FROM categories c
      LEFT JOIN products p ON c.id = p.category_id
      LEFT JOIN order_items oi ON p.id = oi.product_id
      LEFT JOIN orders o ON oi.order_id = o.id AND o.payment_status = 'paid'
      WHERE 1=1
    `;
    const params = [];

    if (date_from) {
      query += ' AND DATE(o.created_at) >= DATE(?)';
      params.push(date_from);
    }

    if (date_to) {
      query += ' AND DATE(o.created_at) <= DATE(?)';
      params.push(date_to);
    }

    query += ' GROUP BY c.id ORDER BY total_revenue DESC';

    const categories = db.prepare(query).all(...params);

    res.json(categories);
  } catch (error) {
    console.error('Get category report error:', error);
    res.status(500).json({ error: 'Failed to fetch category report' });
  }
});

// Employee performance report
router.get('/employees', auth, authorize('admin', 'manager'), (req, res) => {
  try {
    const { date_from, date_to } = req.query;

    let query = `
      SELECT
        u.id,
        u.full_name,
        u.role,
        COUNT(o.id) as total_orders,
        SUM(CASE WHEN o.payment_status = 'paid' THEN o.total ELSE 0 END) as total_sales,
        AVG(CASE WHEN o.payment_status = 'paid' THEN o.total ELSE NULL END) as average_order
      FROM users u
      LEFT JOIN orders o ON u.id = o.user_id
      WHERE u.is_active = 1
    `;
    const params = [];

    if (date_from) {
      query += ' AND DATE(o.created_at) >= DATE(?)';
      params.push(date_from);
    }

    if (date_to) {
      query += ' AND DATE(o.created_at) <= DATE(?)';
      params.push(date_to);
    }

    query += ' GROUP BY u.id ORDER BY total_sales DESC';

    const employees = db.prepare(query).all(...params);

    res.json(employees);
  } catch (error) {
    console.error('Get employee report error:', error);
    res.status(500).json({ error: 'Failed to fetch employee report' });
  }
});

// Payment methods report
router.get('/payment-methods', auth, authorize('admin', 'manager'), (req, res) => {
  try {
    const { date_from, date_to } = req.query;

    let query = `
      SELECT
        payment_method,
        COUNT(*) as transaction_count,
        SUM(amount) as total_amount
      FROM payments
      WHERE status = 'completed'
    `;
    const params = [];

    if (date_from) {
      query += ' AND DATE(created_at) >= DATE(?)';
      params.push(date_from);
    }

    if (date_to) {
      query += ' AND DATE(created_at) <= DATE(?)';
      params.push(date_to);
    }

    query += ' GROUP BY payment_method ORDER BY total_amount DESC';

    const paymentMethods = db.prepare(query).all(...params);

    res.json(paymentMethods);
  } catch (error) {
    console.error('Get payment methods report error:', error);
    res.status(500).json({ error: 'Failed to fetch payment methods report' });
  }
});

// Inventory report
router.get('/inventory', auth, authorize('admin', 'manager'), (req, res) => {
  try {
    const inventory = db.prepare(`
      SELECT
        p.id,
        p.name,
        p.sku,
        p.current_stock,
        p.min_stock_level,
        p.max_stock_level,
        p.cost,
        p.price,
        c.name as category_name,
        (p.current_stock * p.cost) as inventory_value,
        CASE
          WHEN p.current_stock <= p.min_stock_level THEN 'low'
          WHEN p.current_stock >= p.max_stock_level THEN 'overstock'
          ELSE 'normal'
        END as stock_status
      FROM products p
      LEFT JOIN categories c ON p.category_id = c.id
      WHERE p.track_inventory = 1
      ORDER BY stock_status DESC, p.name ASC
    `).all();

    const summary = db.prepare(`
      SELECT
        COUNT(*) as total_products,
        SUM(current_stock * cost) as total_inventory_value,
        SUM(CASE WHEN current_stock <= min_stock_level THEN 1 ELSE 0 END) as low_stock_count,
        SUM(CASE WHEN current_stock >= max_stock_level THEN 1 ELSE 0 END) as overstock_count
      FROM products
      WHERE track_inventory = 1
    `).get();

    res.json({
      inventory,
      summary
    });
  } catch (error) {
    console.error('Get inventory report error:', error);
    res.status(500).json({ error: 'Failed to fetch inventory report' });
  }
});

// Dashboard summary
router.get('/dashboard', auth, (req, res) => {
  try {
    const today = new Date().toISOString().split('T')[0];

    // Today's sales
    const todaySales = db.prepare(`
      SELECT
        COUNT(*) as total_orders,
        SUM(CASE WHEN payment_status = 'paid' THEN total ELSE 0 END) as total_sales,
        AVG(CASE WHEN payment_status = 'paid' THEN total ELSE NULL END) as average_order
      FROM orders
      WHERE DATE(created_at) = DATE(?)
    `).get(today);

    // Pending orders
    const pendingOrders = db.prepare(`
      SELECT COUNT(*) as count
      FROM orders
      WHERE status IN ('pending', 'preparing') AND DATE(created_at) = DATE(?)
    `).get(today);

    // Low stock products
    const lowStock = db.prepare(`
      SELECT COUNT(*) as count
      FROM products
      WHERE track_inventory = 1 AND current_stock <= min_stock_level
    `).get();

    // Active tables
    const activeTables = db.prepare(`
      SELECT COUNT(*) as count
      FROM restaurant_tables
      WHERE status = 'occupied'
    `).get();

    // Recent orders
    const recentOrders = db.prepare(`
      SELECT o.*, u.full_name as cashier_name
      FROM orders o
      LEFT JOIN users u ON o.user_id = u.id
      ORDER BY o.created_at DESC
      LIMIT 10
    `).all();

    // Top products today
    const topProducts = db.prepare(`
      SELECT
        p.name,
        SUM(oi.quantity) as quantity_sold,
        SUM(oi.total) as revenue
      FROM order_items oi
      JOIN products p ON oi.product_id = p.id
      JOIN orders o ON oi.order_id = o.id
      WHERE DATE(o.created_at) = DATE(?) AND o.payment_status = 'paid'
      GROUP BY p.id
      ORDER BY quantity_sold DESC
      LIMIT 5
    `).all(today);

    res.json({
      todaySales,
      pendingOrders: pendingOrders.count,
      lowStockCount: lowStock.count,
      activeTables: activeTables.count,
      recentOrders,
      topProducts
    });
  } catch (error) {
    console.error('Get dashboard error:', error);
    res.status(500).json({ error: 'Failed to fetch dashboard data' });
  }
});

module.exports = router;
