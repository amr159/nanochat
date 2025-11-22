from fastapi import FastAPI, Depends, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.staticfiles import StaticFiles
from fastapi.responses import HTMLResponse, FileResponse
from sqlalchemy.orm import Session
from sqlalchemy import func, and_, or_
from typing import List, Optional
from datetime import datetime, timedelta
from pydantic import BaseModel
import json
import os

from database import (
    init_db, get_db, Product, Category, Order, OrderItem, Payment, Customer,
    Employee, Table, Modifier, Discount, StockMovement, Shift,
    OrderStatus, PaymentMethod, EmployeeRole
)

app = FastAPI(title="Lava Lounge POS System")

# WebSocket connection manager
class ConnectionManager:
    def __init__(self):
        self.active_connections: List[WebSocket] = []

    async def connect(self, websocket: WebSocket):
        await websocket.accept()
        self.active_connections.append(websocket)

    def disconnect(self, websocket: WebSocket):
        self.active_connections.remove(websocket)

    async def broadcast(self, message: dict):
        for connection in self.active_connections:
            try:
                await connection.send_json(message)
            except:
                pass

manager = ConnectionManager()

# Pydantic models
class ProductCreate(BaseModel):
    name: str
    description: Optional[str] = None
    price: float
    cost: float = 0.0
    category_id: int
    image_url: Optional[str] = None
    barcode: Optional[str] = None
    sku: Optional[str] = None
    stock_quantity: int = 0
    low_stock_threshold: int = 10
    preparation_time: int = 5
    calories: Optional[int] = None

class OrderItemCreate(BaseModel):
    product_id: int
    quantity: int
    modifiers: Optional[str] = None
    special_instructions: Optional[str] = None

class OrderCreate(BaseModel):
    customer_id: Optional[int] = None
    employee_id: int
    table_id: Optional[int] = None
    order_type: str = "dine-in"
    items: List[OrderItemCreate]
    notes: Optional[str] = None
    discount_code: Optional[str] = None

class PaymentCreate(BaseModel):
    order_id: int
    method: str
    amount: float
    reference_number: Optional[str] = None

class CustomerCreate(BaseModel):
    name: str
    email: Optional[str] = None
    phone: Optional[str] = None

class EmployeeCreate(BaseModel):
    name: str
    email: str
    phone: Optional[str] = None
    role: str
    pin: str
    hourly_rate: float = 0.0

# Initialize database
@app.on_event("startup")
async def startup_event():
    init_db()

# WebSocket endpoint
@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    await manager.connect(websocket)
    try:
        while True:
            data = await websocket.receive_text()
            await manager.broadcast({"type": "ping", "data": data})
    except WebSocketDisconnect:
        manager.disconnect(websocket)

# Category endpoints
@app.get("/api/categories")
def get_categories(db: Session = Depends(get_db)):
    categories = db.query(Category).filter(Category.active == True).order_by(Category.display_order).all()
    return categories

@app.post("/api/categories")
def create_category(name: str, description: str = None, icon: str = None, db: Session = Depends(get_db)):
    category = Category(name=name, description=description, icon=icon)
    db.add(category)
    db.commit()
    db.refresh(category)
    return category

# Product endpoints
@app.get("/api/products")
def get_products(category_id: Optional[int] = None, active_only: bool = True, db: Session = Depends(get_db)):
    query = db.query(Product)
    if active_only:
        query = query.filter(Product.active == True)
    if category_id:
        query = query.filter(Product.category_id == category_id)
    products = query.all()
    return products

@app.get("/api/products/{product_id}")
def get_product(product_id: int, db: Session = Depends(get_db)):
    product = db.query(Product).filter(Product.id == product_id).first()
    if not product:
        raise HTTPException(status_code=404, detail="Product not found")
    return product

@app.post("/api/products")
def create_product(product: ProductCreate, db: Session = Depends(get_db)):
    db_product = Product(**product.dict())
    db.add(db_product)
    db.commit()
    db.refresh(db_product)
    return db_product

@app.put("/api/products/{product_id}")
def update_product(product_id: int, product: ProductCreate, db: Session = Depends(get_db)):
    db_product = db.query(Product).filter(Product.id == product_id).first()
    if not db_product:
        raise HTTPException(status_code=404, detail="Product not found")
    
    for key, value in product.dict().items():
        setattr(db_product, key, value)
    
    db_product.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(db_product)
    return db_product

@app.delete("/api/products/{product_id}")
def delete_product(product_id: int, db: Session = Depends(get_db)):
    product = db.query(Product).filter(Product.id == product_id).first()
    if not product:
        raise HTTPException(status_code=404, detail="Product not found")
    product.active = False
    db.commit()
    return {"message": "Product deactivated"}

# Order endpoints
@app.get("/api/orders")
def get_orders(
    status: Optional[str] = None,
    date: Optional[str] = None,
    limit: int = 50,
    db: Session = Depends(get_db)
):
    query = db.query(Order)
    
    if status:
        query = query.filter(Order.status == OrderStatus[status.upper()])
    
    if date:
        target_date = datetime.fromisoformat(date)
        query = query.filter(func.date(Order.created_at) == target_date.date())
    
    orders = query.order_by(Order.created_at.desc()).limit(limit).all()
    return orders

@app.get("/api/orders/{order_id}")
def get_order(order_id: int, db: Session = Depends(get_db)):
    order = db.query(Order).filter(Order.id == order_id).first()
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    return order

@app.post("/api/orders")
async def create_order(order_data: OrderCreate, db: Session = Depends(get_db)):
    # Generate order number
    order_count = db.query(Order).count()
    order_number = f"LV{datetime.now().strftime('%Y%m%d')}{order_count + 1:04d}"
    
    # Calculate totals
    subtotal = 0.0
    order_items = []
    
    for item_data in order_data.items:
        product = db.query(Product).filter(Product.id == item_data.product_id).first()
        if not product:
            raise HTTPException(status_code=404, detail=f"Product {item_data.product_id} not found")
        
        unit_price = product.price
        item_subtotal = unit_price * item_data.quantity
        subtotal += item_subtotal
        
        order_items.append({
            "product_id": item_data.product_id,
            "quantity": item_data.quantity,
            "unit_price": unit_price,
            "modifiers": item_data.modifiers,
            "special_instructions": item_data.special_instructions,
            "subtotal": item_subtotal
        })
    
    # Apply discount if provided
    discount = 0.0
    if order_data.discount_code:
        discount_obj = db.query(Discount).filter(
            Discount.code == order_data.discount_code,
            Discount.active == True
        ).first()
        if discount_obj:
            if discount_obj.discount_type == "percentage":
                discount = subtotal * (discount_obj.discount_value / 100)
            else:
                discount = discount_obj.discount_value
            discount_obj.current_uses += 1
    
    # Calculate tax (assuming 8% tax rate)
    tax = (subtotal - discount) * 0.08
    total = subtotal - discount + tax
    
    # Create order
    order = Order(
        order_number=order_number,
        customer_id=order_data.customer_id,
        employee_id=order_data.employee_id,
        table_id=order_data.table_id,
        order_type=order_data.order_type,
        subtotal=subtotal,
        tax=tax,
        discount=discount,
        total=total,
        notes=order_data.notes,
        status=OrderStatus.PENDING
    )
    
    db.add(order)
    db.flush()
    
    # Add order items
    for item_data in order_items:
        order_item = OrderItem(order_id=order.id, **item_data)
        db.add(order_item)
    
    # Update customer stats
    if order_data.customer_id:
        customer = db.query(Customer).filter(Customer.id == order_data.customer_id).first()
        if customer:
            customer.visit_count += 1
            customer.total_spent += total
            customer.loyalty_points += int(total)
            customer.last_visit = datetime.utcnow()
    
    db.commit()
    db.refresh(order)
    
    # Broadcast order update
    await manager.broadcast({
        "type": "new_order",
        "order_id": order.id,
        "order_number": order.order_number,
        "total": order.total
    })
    
    return order

@app.put("/api/orders/{order_id}/status")
async def update_order_status(order_id: int, status: str, db: Session = Depends(get_db)):
    order = db.query(Order).filter(Order.id == order_id).first()
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    
    order.status = OrderStatus[status.upper()]
    if status.upper() == "COMPLETED":
        order.completed_at = datetime.utcnow()
    
    db.commit()
    db.refresh(order)
    
    await manager.broadcast({
        "type": "order_status_update",
        "order_id": order.id,
        "status": status
    })
    
    return order

@app.delete("/api/orders/{order_id}")
async def cancel_order(order_id: int, db: Session = Depends(get_db)):
    order = db.query(Order).filter(Order.id == order_id).first()
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    
    order.status = OrderStatus.CANCELLED
    db.commit()
    
    await manager.broadcast({
        "type": "order_cancelled",
        "order_id": order.id
    })
    
    return {"message": "Order cancelled"}

# Payment endpoints
@app.post("/api/payments")
async def create_payment(payment: PaymentCreate, db: Session = Depends(get_db)):
    order = db.query(Order).filter(Order.id == payment.order_id).first()
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    
    db_payment = Payment(
        order_id=payment.order_id,
        method=PaymentMethod[payment.method.upper()],
        amount=payment.amount,
        reference_number=payment.reference_number
    )
    
    db.add(db_payment)
    
    # Check if order is fully paid
    total_paid = db.query(func.sum(Payment.amount)).filter(Payment.order_id == payment.order_id).scalar() or 0
    total_paid += payment.amount
    
    if total_paid >= order.total:
        order.status = OrderStatus.COMPLETED
        order.completed_at = datetime.utcnow()
    
    db.commit()
    db.refresh(db_payment)
    
    await manager.broadcast({
        "type": "payment_received",
        "order_id": payment.order_id,
        "amount": payment.amount
    })
    
    return db_payment

@app.get("/api/payments/order/{order_id}")
def get_order_payments(order_id: int, db: Session = Depends(get_db)):
    payments = db.query(Payment).filter(Payment.order_id == order_id).all()
    return payments

# Customer endpoints
@app.get("/api/customers")
def get_customers(search: Optional[str] = None, db: Session = Depends(get_db)):
    query = db.query(Customer)
    if search:
        query = query.filter(
            or_(
                Customer.name.ilike(f"%{search}%"),
                Customer.email.ilike(f"%{search}%"),
                Customer.phone.ilike(f"%{search}%")
            )
        )
    customers = query.order_by(Customer.total_spent.desc()).limit(100).all()
    return customers

@app.post("/api/customers")
def create_customer(customer: CustomerCreate, db: Session = Depends(get_db)):
    db_customer = Customer(**customer.dict())
    db.add(db_customer)
    db.commit()
    db.refresh(db_customer)
    return db_customer

@app.get("/api/customers/{customer_id}")
def get_customer(customer_id: int, db: Session = Depends(get_db)):
    customer = db.query(Customer).filter(Customer.id == customer_id).first()
    if not customer:
        raise HTTPException(status_code=404, detail="Customer not found")
    return customer

# Employee endpoints
@app.get("/api/employees")
def get_employees(active_only: bool = True, db: Session = Depends(get_db)):
    query = db.query(Employee)
    if active_only:
        query = query.filter(Employee.active == True)
    employees = query.all()
    return employees

@app.post("/api/employees")
def create_employee(employee: EmployeeCreate, db: Session = Depends(get_db)):
    db_employee = Employee(
        name=employee.name,
        email=employee.email,
        phone=employee.phone,
        role=EmployeeRole[employee.role.upper()],
        pin=employee.pin,
        hourly_rate=employee.hourly_rate
    )
    db.add(db_employee)
    db.commit()
    db.refresh(db_employee)
    return db_employee

@app.post("/api/employees/login")
def employee_login(pin: str, db: Session = Depends(get_db)):
    employee = db.query(Employee).filter(
        Employee.pin == pin,
        Employee.active == True
    ).first()
    if not employee:
        raise HTTPException(status_code=401, detail="Invalid PIN")
    return employee

# Table endpoints
@app.get("/api/tables")
def get_tables(db: Session = Depends(get_db)):
    tables = db.query(Table).all()
    return tables

@app.put("/api/tables/{table_id}/status")
def update_table_status(table_id: int, status: str, db: Session = Depends(get_db)):
    table = db.query(Table).filter(Table.id == table_id).first()
    if not table:
        raise HTTPException(status_code=404, detail="Table not found")
    table.status = status
    db.commit()
    return table

# Inventory endpoints
@app.get("/api/inventory/low-stock")
def get_low_stock_products(db: Session = Depends(get_db)):
    products = db.query(Product).filter(
        Product.stock_quantity <= Product.low_stock_threshold,
        Product.active == True
    ).all()
    return products

@app.post("/api/inventory/adjust")
def adjust_inventory(
    product_id: int,
    quantity: int,
    movement_type: str,
    employee_id: int,
    notes: Optional[str] = None,
    db: Session = Depends(get_db)
):
    product = db.query(Product).filter(Product.id == product_id).first()
    if not product:
        raise HTTPException(status_code=404, detail="Product not found")
    
    product.stock_quantity += quantity
    
    movement = StockMovement(
        product_id=product_id,
        quantity=quantity,
        movement_type=movement_type,
        notes=notes,
        created_by=employee_id
    )
    
    db.add(movement)
    db.commit()
    
    return {"message": "Inventory adjusted", "new_quantity": product.stock_quantity}

# Reports endpoints
@app.get("/api/reports/sales")
def get_sales_report(
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    db: Session = Depends(get_db)
):
    query = db.query(Order).filter(Order.status == OrderStatus.COMPLETED)
    
    if start_date:
        query = query.filter(Order.created_at >= datetime.fromisoformat(start_date))
    if end_date:
        query = query.filter(Order.created_at <= datetime.fromisoformat(end_date))
    
    orders = query.all()
    
    total_sales = sum(order.total for order in orders)
    total_orders = len(orders)
    avg_order_value = total_sales / total_orders if total_orders > 0 else 0
    
    return {
        "total_sales": total_sales,
        "total_orders": total_orders,
        "average_order_value": avg_order_value,
        "orders": orders
    }

@app.get("/api/reports/dashboard")
def get_dashboard_stats(db: Session = Depends(get_db)):
    today = datetime.now().date()
    
    # Today's sales
    today_orders = db.query(Order).filter(
        func.date(Order.created_at) == today,
        Order.status == OrderStatus.COMPLETED
    ).all()
    
    today_sales = sum(order.total for order in today_orders)
    today_order_count = len(today_orders)
    
    # Pending orders
    pending_orders = db.query(Order).filter(
        Order.status.in_([OrderStatus.PENDING, OrderStatus.PREPARING])
    ).count()
    
    # Low stock items
    low_stock_count = db.query(Product).filter(
        Product.stock_quantity <= Product.low_stock_threshold,
        Product.active == True
    ).count()
    
    # Top products today
    top_products = db.query(
        Product.name,
        func.sum(OrderItem.quantity).label('total_quantity'),
        func.sum(OrderItem.subtotal).label('total_revenue')
    ).join(OrderItem).join(Order).filter(
        func.date(Order.created_at) == today,
        Order.status == OrderStatus.COMPLETED
    ).group_by(Product.id).order_by(func.sum(OrderItem.subtotal).desc()).limit(5).all()
    
    return {
        "today_sales": today_sales,
        "today_orders": today_order_count,
        "pending_orders": pending_orders,
        "low_stock_items": low_stock_count,
        "top_products": [
            {"name": p[0], "quantity": p[1], "revenue": p[2]}
            for p in top_products
        ]
    }

# Discount endpoints
@app.get("/api/discounts")
def get_discounts(active_only: bool = True, db: Session = Depends(get_db)):
    query = db.query(Discount)
    if active_only:
        query = query.filter(Discount.active == True)
    return query.all()

@app.get("/api/discounts/validate/{code}")
def validate_discount(code: str, db: Session = Depends(get_db)):
    discount = db.query(Discount).filter(
        Discount.code == code,
        Discount.active == True
    ).first()
    
    if not discount:
        raise HTTPException(status_code=404, detail="Discount code not found")
    
    if discount.max_uses and discount.current_uses >= discount.max_uses:
        raise HTTPException(status_code=400, detail="Discount code has reached maximum uses")
    
    return discount

# Serve static files and frontend
@app.get("/")
def read_root():
    return FileResponse("/vercel/sandbox/lava_lounge_pos/static/index.html")

@app.get("/admin")
def read_admin():
    return FileResponse("/vercel/sandbox/lava_lounge_pos/static/admin.html")

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
