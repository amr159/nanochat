const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const { db } = require('../config/database');
const { auth, authorize } = require('../middleware/auth');
const { v4: uuidv4 } = require('uuid');

// Generate order number
const generateOrderNumber = () => {
  const date = new Date();
  const prefix = 'LL';
  const timestamp = date.getTime().toString().slice(-8);
  const random = Math.floor(Math.random() * 100).toString().padStart(2, '0');
  return `${prefix}${timestamp}${random}`;
};

// Get all orders with filters
router.get('/', auth, (req, res) => {
  try {
    const { status, payment_status, order_type, date_from, date_to, limit } = req.query;

    let query = `
      SELECT o.*, u.full_name as cashier_name, c.name as customer_name_data,
             t.table_number
      FROM orders o
      LEFT JOIN users u ON o.user_id = u.id
      LEFT JOIN customers c ON o.customer_id = c.id
      LEFT JOIN restaurant_tables t ON o.table_id = t.id
      WHERE 1=1
    `;
    const params = [];

    if (status) {
      query += ' AND o.status = ?';
      params.push(status);
    }

    if (payment_status) {
      query += ' AND o.payment_status = ?';
      params.push(payment_status);
    }

    if (order_type) {
      query += ' AND o.order_type = ?';
      params.push(order_type);
    }

    if (date_from) {
      query += ' AND DATE(o.created_at) >= DATE(?)';
      params.push(date_from);
    }

    if (date_to) {
      query += ' AND DATE(o.created_at) <= DATE(?)';
      params.push(date_to);
    }

    query += ' ORDER BY o.created_at DESC';

    if (limit) {
      query += ' LIMIT ?';
      params.push(parseInt(limit));
    }

    const orders = db.prepare(query).all(...params);

    // Get order items for each order
    orders.forEach(order => {
      order.items = db.prepare(`
        SELECT oi.*, p.name as product_name, p.image_url
        FROM order_items oi
        LEFT JOIN products p ON oi.product_id = p.id
        WHERE oi.order_id = ?
      `).all(order.id);

      // Get modifiers for each item
      order.items.forEach(item => {
        item.modifiers = db.prepare(`
          SELECT * FROM order_item_modifiers WHERE order_item_id = ?
        `).all(item.id);
      });
    });

    res.json(orders);
  } catch (error) {
    console.error('Get orders error:', error);
    res.status(500).json({ error: 'Failed to fetch orders' });
  }
});

// Get single order
router.get('/:id', auth, (req, res) => {
  try {
    const order = db.prepare(`
      SELECT o.*, u.full_name as cashier_name, c.name as customer_name_data,
             t.table_number
      FROM orders o
      LEFT JOIN users u ON o.user_id = u.id
      LEFT JOIN customers c ON o.customer_id = c.id
      LEFT JOIN restaurant_tables t ON o.table_id = t.id
      WHERE o.id = ?
    `).get(req.params.id);

    if (!order) {
      return res.status(404).json({ error: 'Order not found' });
    }

    // Get order items
    order.items = db.prepare(`
      SELECT oi.*, p.name as product_name, p.image_url
      FROM order_items oi
      LEFT JOIN products p ON oi.product_id = p.id
      WHERE oi.order_id = ?
    `).all(order.id);

    // Get modifiers for each item
    order.items.forEach(item => {
      item.modifiers = db.prepare(`
        SELECT * FROM order_item_modifiers WHERE order_item_id = ?
      `).all(item.id);
    });

    // Get payments
    order.payments = db.prepare(`
      SELECT p.*, u.full_name as processed_by_name
      FROM payments p
      LEFT JOIN users u ON p.processed_by = u.id
      WHERE p.order_id = ?
    `).all(order.id);

    res.json(order);
  } catch (error) {
    console.error('Get order error:', error);
    res.status(500).json({ error: 'Failed to fetch order' });
  }
});

// Create order
router.post('/',
  auth,
  body('order_type').isIn(['dine-in', 'takeout', 'delivery']),
  body('items').isArray({ min: 1 }),
  (req, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const {
        customer_id, table_id, order_type, items, discount,
        tip, notes, customer_name, customer_phone
      } = req.body;

      // Calculate order totals
      let subtotal = 0;
      let tax = 0;

      const orderNumber = generateOrderNumber();

      // Start transaction
      const insertOrder = db.transaction((orderData, orderItems) => {
        // Insert order
        const orderResult = db.prepare(`
          INSERT INTO orders (
            order_number, customer_id, table_id, user_id, order_type,
            subtotal, tax, discount, tip, total, customer_name, customer_phone, notes
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          orderData.order_number,
          orderData.customer_id,
          orderData.table_id,
          orderData.user_id,
          orderData.order_type,
          orderData.subtotal,
          orderData.tax,
          orderData.discount,
          orderData.tip,
          orderData.total,
          orderData.customer_name,
          orderData.customer_phone,
          orderData.notes
        );

        const orderId = orderResult.lastInsertRowid;

        // Insert order items
        orderItems.forEach(item => {
          const product = db.prepare('SELECT * FROM products WHERE id = ?').get(item.product_id);

          if (!product) {
            throw new Error(`Product ${item.product_id} not found`);
          }

          let itemPrice = product.price;
          let modifierTotal = 0;

          // Add modifier prices
          if (item.modifiers && item.modifiers.length > 0) {
            item.modifiers.forEach(mod => {
              modifierTotal += mod.price_adjustment || 0;
            });
          }

          itemPrice += modifierTotal;

          const itemSubtotal = itemPrice * item.quantity;
          const itemTax = itemSubtotal * (product.tax_rate || 0.08);
          const itemTotal = itemSubtotal + itemTax;

          const itemResult = db.prepare(`
            INSERT INTO order_items (
              order_id, product_id, quantity, unit_price, subtotal, tax, total, notes
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            orderId,
            item.product_id,
            item.quantity,
            itemPrice,
            itemSubtotal,
            itemTax,
            itemTotal,
            item.notes
          );

          // Insert modifiers
          if (item.modifiers && item.modifiers.length > 0) {
            item.modifiers.forEach(mod => {
              db.prepare(`
                INSERT INTO order_item_modifiers (
                  order_item_id, modifier_option_id, name, price_adjustment
                ) VALUES (?, ?, ?, ?)
              `).run(
                itemResult.lastInsertRowid,
                mod.modifier_option_id,
                mod.name,
                mod.price_adjustment || 0
              );
            });
          }

          // Update inventory if tracking
          if (product.track_inventory) {
            const newStock = product.current_stock - item.quantity;
            db.prepare('UPDATE products SET current_stock = ? WHERE id = ?')
              .run(newStock, product.id);

            // Record inventory transaction
            db.prepare(`
              INSERT INTO inventory_transactions (
                product_id, type, quantity, previous_stock, new_stock, user_id, notes
              ) VALUES (?, 'sale', ?, ?, ?, ?, ?)
            `).run(
              product.id,
              -item.quantity,
              product.current_stock,
              newStock,
              orderData.user_id,
              `Order ${orderData.order_number}`
            );
          }
        });

        // Update table status if dine-in
        if (orderData.table_id) {
          db.prepare('UPDATE restaurant_tables SET status = ? WHERE id = ?')
            .run('occupied', orderData.table_id);
        }

        return orderId;
      });

      // Calculate totals
      items.forEach(item => {
        const product = db.prepare('SELECT * FROM products WHERE id = ?').get(item.product_id);
        if (!product) {
          return res.status(400).json({ error: `Product ${item.product_id} not found` });
        }

        let itemPrice = product.price;
        if (item.modifiers) {
          item.modifiers.forEach(mod => {
            itemPrice += mod.price_adjustment || 0;
          });
        }

        const itemSubtotal = itemPrice * item.quantity;
        const itemTax = itemSubtotal * (product.tax_rate || 0.08);

        subtotal += itemSubtotal;
        tax += itemTax;
      });

      const total = subtotal + tax - (discount || 0) + (tip || 0);

      const orderData = {
        order_number: orderNumber,
        customer_id: customer_id || null,
        table_id: table_id || null,
        user_id: req.user.id,
        order_type,
        subtotal,
        tax,
        discount: discount || 0,
        tip: tip || 0,
        total,
        customer_name: customer_name || null,
        customer_phone: customer_phone || null,
        notes: notes || null
      };

      const orderId = insertOrder(orderData, items);

      // Fetch and return the created order
      const order = db.prepare(`
        SELECT o.*, u.full_name as cashier_name
        FROM orders o
        LEFT JOIN users u ON o.user_id = u.id
        WHERE o.id = ?
      `).get(orderId);

      order.items = db.prepare(`
        SELECT oi.*, p.name as product_name
        FROM order_items oi
        LEFT JOIN products p ON oi.product_id = p.id
        WHERE oi.order_id = ?
      `).all(orderId);

      order.items.forEach(item => {
        item.modifiers = db.prepare(`
          SELECT * FROM order_item_modifiers WHERE order_item_id = ?
        `).all(item.id);
      });

      res.status(201).json(order);
    } catch (error) {
      console.error('Create order error:', error);
      res.status(500).json({ error: error.message || 'Failed to create order' });
    }
  }
);

// Update order status
router.patch('/:id/status',
  auth,
  body('status').isIn(['pending', 'preparing', 'ready', 'completed', 'cancelled']),
  (req, res) => {
    try {
      const { status } = req.body;

      const updateData = { status };
      if (status === 'completed') {
        updateData.completed_at = new Date().toISOString();
      }

      const updates = Object.keys(updateData).map(key => `${key} = ?`).join(', ');
      const values = [...Object.values(updateData), req.params.id];

      db.prepare(`UPDATE orders SET ${updates} WHERE id = ?`).run(...values);

      // If completed and was dine-in, update table status
      if (status === 'completed') {
        const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
        if (order && order.table_id) {
          db.prepare('UPDATE restaurant_tables SET status = ? WHERE id = ?')
            .run('available', order.table_id);
        }
      }

      const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);

      res.json(order);
    } catch (error) {
      console.error('Update order status error:', error);
      res.status(500).json({ error: 'Failed to update order status' });
    }
  }
);

// Update order item status (for kitchen display)
router.patch('/:orderId/items/:itemId/status',
  auth,
  body('status').isIn(['pending', 'preparing', 'ready', 'served']),
  (req, res) => {
    try {
      const { status } = req.body;

      db.prepare('UPDATE order_items SET status = ? WHERE id = ? AND order_id = ?')
        .run(status, req.params.itemId, req.params.orderId);

      const item = db.prepare('SELECT * FROM order_items WHERE id = ?').get(req.params.itemId);

      res.json(item);
    } catch (error) {
      console.error('Update order item status error:', error);
      res.status(500).json({ error: 'Failed to update order item status' });
    }
  }
);

// Process payment
router.post('/:id/payment',
  auth,
  body('amount').isFloat({ min: 0 }),
  body('payment_method').isIn(['cash', 'card', 'digital_wallet', 'loyalty_points']),
  (req, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { amount, payment_method, transaction_id, card_last_four } = req.body;

      const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);

      if (!order) {
        return res.status(404).json({ error: 'Order not found' });
      }

      // Insert payment
      const paymentResult = db.prepare(`
        INSERT INTO payments (
          order_id, amount, payment_method, transaction_id, card_last_four, processed_by
        ) VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        req.params.id,
        amount,
        payment_method,
        transaction_id,
        card_last_four,
        req.user.id
      );

      // Calculate total paid
      const totalPaid = db.prepare(`
        SELECT SUM(amount) as total FROM payments WHERE order_id = ? AND status = 'completed'
      `).get(req.params.id).total || 0;

      // Update order payment status
      let paymentStatus = 'unpaid';
      if (totalPaid >= order.total) {
        paymentStatus = 'paid';
      } else if (totalPaid > 0) {
        paymentStatus = 'partial';
      }

      db.prepare('UPDATE orders SET payment_status = ? WHERE id = ?')
        .run(paymentStatus, req.params.id);

      // Update customer loyalty points if applicable
      if (order.customer_id && paymentStatus === 'paid') {
        const pointsEarned = Math.floor(order.total * (process.env.LOYALTY_POINTS_PER_DOLLAR || 10));

        db.prepare(`
          UPDATE customers
          SET loyalty_points = loyalty_points + ?,
              total_visits = total_visits + 1,
              total_spent = total_spent + ?
          WHERE id = ?
        `).run(pointsEarned, order.total, order.customer_id);

        // Record loyalty transaction
        db.prepare(`
          INSERT INTO loyalty_transactions (customer_id, order_id, points, type, description)
          VALUES (?, ?, ?, 'earned', ?)
        `).run(order.customer_id, order.id, pointsEarned, `Order ${order.order_number}`);
      }

      const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentResult.lastInsertRowid);

      res.status(201).json(payment);
    } catch (error) {
      console.error('Process payment error:', error);
      res.status(500).json({ error: 'Failed to process payment' });
    }
  }
);

// Get today's orders summary
router.get('/reports/today', auth, (req, res) => {
  try {
    const today = new Date().toISOString().split('T')[0];

    const summary = db.prepare(`
      SELECT
        COUNT(*) as total_orders,
        SUM(CASE WHEN payment_status = 'paid' THEN total ELSE 0 END) as total_sales,
        SUM(CASE WHEN payment_status = 'paid' THEN tax ELSE 0 END) as total_tax,
        AVG(CASE WHEN payment_status = 'paid' THEN total ELSE NULL END) as average_order,
        SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) as cancelled_orders
      FROM orders
      WHERE DATE(created_at) = DATE(?)
    `).get(today);

    const ordersByType = db.prepare(`
      SELECT order_type, COUNT(*) as count, SUM(total) as total
      FROM orders
      WHERE DATE(created_at) = DATE(?) AND payment_status = 'paid'
      GROUP BY order_type
    `).all(today);

    const hourlyOrders = db.prepare(`
      SELECT
        strftime('%H', created_at) as hour,
        COUNT(*) as count,
        SUM(total) as total
      FROM orders
      WHERE DATE(created_at) = DATE(?) AND payment_status = 'paid'
      GROUP BY hour
      ORDER BY hour
    `).all(today);

    res.json({
      summary,
      ordersByType,
      hourlyOrders
    });
  } catch (error) {
    console.error('Get today orders error:', error);
    res.status(500).json({ error: 'Failed to fetch today\'s orders' });
  }
});

module.exports = router;
