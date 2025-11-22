from sqlalchemy import create_engine, Column, Integer, String, Float, Boolean, DateTime, ForeignKey, Text, Enum
from sqlalchemy.ext.declarative import declarative_base
from sqlalchemy.orm import sessionmaker, relationship
from datetime import datetime
import enum

Base = declarative_base()

class OrderStatus(enum.Enum):
    PENDING = "pending"
    PREPARING = "preparing"
    READY = "ready"
    COMPLETED = "completed"
    CANCELLED = "cancelled"

class PaymentMethod(enum.Enum):
    CASH = "cash"
    CARD = "card"
    MOBILE = "mobile"
    SPLIT = "split"

class EmployeeRole(enum.Enum):
    ADMIN = "admin"
    MANAGER = "manager"
    CASHIER = "cashier"
    BARISTA = "barista"
    KITCHEN = "kitchen"

class Category(Base):
    __tablename__ = "categories"
    
    id = Column(Integer, primary_key=True)
    name = Column(String(100), nullable=False)
    description = Column(Text)
    icon = Column(String(50))
    display_order = Column(Integer, default=0)
    active = Column(Boolean, default=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    
    products = relationship("Product", back_populates="category")

class Product(Base):
    __tablename__ = "products"
    
    id = Column(Integer, primary_key=True)
    name = Column(String(200), nullable=False)
    description = Column(Text)
    price = Column(Float, nullable=False)
    cost = Column(Float, default=0.0)
    category_id = Column(Integer, ForeignKey("categories.id"))
    image_url = Column(String(500))
    barcode = Column(String(100), unique=True)
    sku = Column(String(100), unique=True)
    stock_quantity = Column(Integer, default=0)
    low_stock_threshold = Column(Integer, default=10)
    active = Column(Boolean, default=True)
    featured = Column(Boolean, default=False)
    preparation_time = Column(Integer, default=5)
    calories = Column(Integer)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)
    
    category = relationship("Category", back_populates="products")
    modifiers = relationship("ProductModifier", back_populates="product")
    order_items = relationship("OrderItem", back_populates="product")

class Modifier(Base):
    __tablename__ = "modifiers"
    
    id = Column(Integer, primary_key=True)
    name = Column(String(100), nullable=False)
    price_adjustment = Column(Float, default=0.0)
    active = Column(Boolean, default=True)
    
    products = relationship("ProductModifier", back_populates="modifier")

class ProductModifier(Base):
    __tablename__ = "product_modifiers"
    
    id = Column(Integer, primary_key=True)
    product_id = Column(Integer, ForeignKey("products.id"))
    modifier_id = Column(Integer, ForeignKey("modifiers.id"))
    
    product = relationship("Product", back_populates="modifiers")
    modifier = relationship("Modifier", back_populates="products")

class Customer(Base):
    __tablename__ = "customers"
    
    id = Column(Integer, primary_key=True)
    name = Column(String(200), nullable=False)
    email = Column(String(200), unique=True)
    phone = Column(String(20))
    loyalty_points = Column(Integer, default=0)
    total_spent = Column(Float, default=0.0)
    visit_count = Column(Integer, default=0)
    created_at = Column(DateTime, default=datetime.utcnow)
    last_visit = Column(DateTime)
    
    orders = relationship("Order", back_populates="customer")

class Employee(Base):
    __tablename__ = "employees"
    
    id = Column(Integer, primary_key=True)
    name = Column(String(200), nullable=False)
    email = Column(String(200), unique=True)
    phone = Column(String(20))
    role = Column(Enum(EmployeeRole), default=EmployeeRole.CASHIER)
    pin = Column(String(10), nullable=False)
    hourly_rate = Column(Float, default=0.0)
    active = Column(Boolean, default=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    
    orders = relationship("Order", back_populates="employee")
    shifts = relationship("Shift", back_populates="employee")

class Shift(Base):
    __tablename__ = "shifts"
    
    id = Column(Integer, primary_key=True)
    employee_id = Column(Integer, ForeignKey("employees.id"))
    clock_in = Column(DateTime, nullable=False)
    clock_out = Column(DateTime)
    break_duration = Column(Integer, default=0)
    notes = Column(Text)
    
    employee = relationship("Employee", back_populates="shifts")

class Table(Base):
    __tablename__ = "tables"
    
    id = Column(Integer, primary_key=True)
    table_number = Column(String(20), unique=True, nullable=False)
    capacity = Column(Integer, default=4)
    status = Column(String(20), default="available")
    
    orders = relationship("Order", back_populates="table")

class Order(Base):
    __tablename__ = "orders"
    
    id = Column(Integer, primary_key=True)
    order_number = Column(String(50), unique=True, nullable=False)
    customer_id = Column(Integer, ForeignKey("customers.id"), nullable=True)
    employee_id = Column(Integer, ForeignKey("employees.id"))
    table_id = Column(Integer, ForeignKey("tables.id"), nullable=True)
    status = Column(Enum(OrderStatus), default=OrderStatus.PENDING)
    order_type = Column(String(20), default="dine-in")
    subtotal = Column(Float, default=0.0)
    tax = Column(Float, default=0.0)
    discount = Column(Float, default=0.0)
    tip = Column(Float, default=0.0)
    total = Column(Float, default=0.0)
    notes = Column(Text)
    created_at = Column(DateTime, default=datetime.utcnow)
    completed_at = Column(DateTime)
    
    customer = relationship("Customer", back_populates="orders")
    employee = relationship("Employee", back_populates="orders")
    table = relationship("Table", back_populates="orders")
    items = relationship("OrderItem", back_populates="order", cascade="all, delete-orphan")
    payments = relationship("Payment", back_populates="order")

class OrderItem(Base):
    __tablename__ = "order_items"
    
    id = Column(Integer, primary_key=True)
    order_id = Column(Integer, ForeignKey("orders.id"))
    product_id = Column(Integer, ForeignKey("products.id"))
    quantity = Column(Integer, default=1)
    unit_price = Column(Float, nullable=False)
    modifiers = Column(Text)
    special_instructions = Column(Text)
    subtotal = Column(Float, nullable=False)
    
    order = relationship("Order", back_populates="items")
    product = relationship("Product", back_populates="order_items")

class Payment(Base):
    __tablename__ = "payments"
    
    id = Column(Integer, primary_key=True)
    order_id = Column(Integer, ForeignKey("orders.id"))
    method = Column(Enum(PaymentMethod), nullable=False)
    amount = Column(Float, nullable=False)
    reference_number = Column(String(100))
    status = Column(String(20), default="completed")
    created_at = Column(DateTime, default=datetime.utcnow)
    
    order = relationship("Order", back_populates="payments")

class Discount(Base):
    __tablename__ = "discounts"
    
    id = Column(Integer, primary_key=True)
    code = Column(String(50), unique=True, nullable=False)
    description = Column(Text)
    discount_type = Column(String(20))
    discount_value = Column(Float, nullable=False)
    min_purchase = Column(Float, default=0.0)
    max_uses = Column(Integer)
    current_uses = Column(Integer, default=0)
    start_date = Column(DateTime)
    end_date = Column(DateTime)
    active = Column(Boolean, default=True)

class StockMovement(Base):
    __tablename__ = "stock_movements"
    
    id = Column(Integer, primary_key=True)
    product_id = Column(Integer, ForeignKey("products.id"))
    quantity = Column(Integer, nullable=False)
    movement_type = Column(String(20))
    reference = Column(String(100))
    notes = Column(Text)
    created_at = Column(DateTime, default=datetime.utcnow)
    created_by = Column(Integer, ForeignKey("employees.id"))

DATABASE_URL = "sqlite:///./lava_lounge.db"
engine = create_engine(DATABASE_URL, connect_args={"check_same_thread": False})
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

def init_db():
    Base.metadata.create_all(bind=engine)

def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
