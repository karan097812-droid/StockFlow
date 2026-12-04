from __future__ import annotations

import csv
import io
import json
import re
import secrets
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from typing import Any, Iterable, NoReturn

from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, StreamingResponse
from sqlalchemy import func, or_, select, update
from sqlalchemy.orm import Session

from .database import Base, engine, get_db
from .models import (
    Category,
    Product,
    Purchase,
    PurchaseItem,
    Sale,
    SaleItem,
    Setting,
    StockMovement,
    Supplier,
)


app = FastAPI(title="StockFlow API", version="1.0.0")
MAX_BODY_BYTES = 1_000_000
MAX_TRANSACTION_LINES = 100
MAX_SQLITE_INTEGER = 9_223_372_036_854_775_807


class RequestBodyLimitMiddleware:
    def __init__(self, app, max_body_bytes: int):
        self.app = app
        self.max_body_bytes = max_body_bytes

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        body_buffer = bytearray()
        body_size = 0
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            if message["type"] != "http.request":
                continue
            chunk = message.get("body", b"")
            body_size += len(chunk)
            if body_size > self.max_body_bytes:
                response = JSONResponse(
                    status_code=413,
                    content={"ok": False, "error": "Request body is too large."},
                )
                await response(scope, receive, send)
                return
            body_buffer.extend(chunk)
            if not message.get("more_body", False):
                break

        body = bytes(body_buffer)
        body_sent = False

        async def replay_body():
            nonlocal body_sent
            if body_sent:
                return await receive()
            body_sent = True
            return {"type": "http.request", "body": body, "more_body": False}

        await self.app(scope, replay_body, send)


app.add_middleware(RequestBodyLimitMiddleware, max_body_bytes=MAX_BODY_BYTES)

MOVEMENT_TYPES = [
    "PURCHASE",
    "SALE",
    "DAMAGE",
    "LOSS",
    "INTERNAL_USE",
    "RETURN_TO_SUPPLIER",
    "STOCK_CORRECTION",
    "CUSTOMER_RETURN",
]


@app.exception_handler(HTTPException)
async def http_exception_handler(_request: Request, exc: HTTPException):
    data = exc.detail if isinstance(exc.detail, dict) else None
    body: dict[str, Any] = {"ok": False, "error": data.get("error") if data else exc.detail}
    if data and data.get("fields"):
        body["fields"] = data["fields"]
    return JSONResponse(status_code=exc.status_code, content=body)


@app.exception_handler(RequestValidationError)
async def request_validation_handler(_request: Request, exc: RequestValidationError):
    return JSONResponse(
        status_code=400,
        content={"ok": False, "error": "Malformed or invalid request.", "fields": {}},
    )


@app.middleware("http")
async def validate_request_size(request: Request, call_next):
    content_length = request.headers.get("content-length")
    if content_length:
        try:
            if int(content_length) > MAX_BODY_BYTES:
                return JSONResponse(
                    status_code=413,
                    content={"ok": False, "error": "Request body is too large."},
                )
        except ValueError:
            pass
    if request.method in ("POST", "PUT", "PATCH") and not request.headers.get("content-type", "").lower().startswith("application/json"):
        return JSONResponse(
            status_code=415,
            content={"ok": False, "error": "Content-Type must be application/json."},
        )
    return await call_next(request)


def ok(data: Any, status_code: int = 200):
    return JSONResponse(status_code=status_code, content={"ok": True, "data": data})


def bad(message: str, status_code: int = 400, fields: dict[str, str] | None = None) -> NoReturn:
    detail: dict[str, Any] = {"error": message}
    if fields:
        detail["fields"] = fields
    raise HTTPException(status_code=status_code, detail=detail)


def text(value: Any, field: str, required: bool = True, max_length: int = 160) -> str:
    result = str(value or "").strip()
    if required and not result:
        bad(f"{field} is required.", fields={field: f"{field} is required."})
    if len(result) > max_length:
        bad(f"{field} must be {max_length} characters or fewer.", fields={field: f"{field} must be {max_length} characters or fewer."})
    return result


def integer(value: Any, field: str, allow_zero: bool = True) -> int:
    try:
        if isinstance(value, bool):
            raise ValueError
        if isinstance(value, float):
            if not value.is_integer():
                raise ValueError
            result = int(value)
        else:
            result = int(value)
    except (TypeError, ValueError):
        bad(f"{field} must be a whole number.", fields={field: f"{field} must be a whole number."})
    if result < 0 or (not allow_zero and result == 0):
        bad(f"{field} must be {'positive' if not allow_zero else 'zero or greater'}.", fields={field: f"{field} must be valid."})
    if abs(result) > MAX_SQLITE_INTEGER:
        bad(f"{field} is too large.", fields={field: f"{field} is too large."})
    return result


def signed_integer(value: Any, field: str) -> int:
    try:
        if isinstance(value, bool):
            raise ValueError
        if isinstance(value, float):
            if not value.is_integer():
                raise ValueError
            result = int(value)
        else:
            result = int(value)
    except (TypeError, ValueError):
        bad(f"{field} must be a whole number.", fields={field: f"{field} must be a whole number."})
    if result == 0:
        bad(f"{field} cannot be zero.", fields={field: f"{field} cannot be zero."})
    if abs(result) > MAX_SQLITE_INTEGER:
        bad(f"{field} is too large.", fields={field: f"{field} is too large."})
    return result


def money_minor_units(value: Any, field: str) -> int:
    if isinstance(value, bool) or value is None or not isinstance(value, (str, int, float)):
        bad(f"{field} must be a valid amount.", fields={field: "Enter an amount with up to two decimal places."})
    raw = str(value).strip()
    if isinstance(value, str):
        raw = re.sub(r"^rs\.?\s*", "", raw, flags=re.IGNORECASE).replace(",", "")
    if not re.fullmatch(r"\d+(?:\.\d{0,2})?|\.\d{1,2}", raw):
        bad(f"{field} must be a valid amount with up to two decimal places.",
            fields={field: "Enter an amount with up to two decimal places."})
    try:
        amount = Decimal(raw)
    except InvalidOperation:
        bad(f"{field} must be a valid amount.", fields={field: "Enter a valid amount."})
    if not amount.is_finite() or amount < 0:
        bad(f"{field} must be zero or greater.", fields={field: "Amount cannot be negative."})
    if amount.as_tuple().exponent < -2:
        bad(f"{field} supports at most two decimal places.",
            fields={field: "Amount supports at most two decimal places."})
    digits = "".join(str(digit) for digit in amount.as_tuple().digits)
    exponent = amount.as_tuple().exponent
    scale = exponent + 2
    significant_digits = digits.lstrip("0") or "0"
    if scale < 0 or len(significant_digits) + scale > 19:
        bad(f"{field} is too large.", fields={field: f"{field} is too large."})
    minor_units = int(significant_digits) * (10 ** scale)
    if minor_units > MAX_SQLITE_INTEGER:
        bad(f"{field} is too large.", fields={field: f"{field} is too large."})
    return minor_units


def weighted_average_cost(before_quantity: int, before_cost: int, added_quantity: int, added_cost: int) -> int:
    denominator = before_quantity + added_quantity
    if denominator <= 0:
        return 0
    numerator = (before_quantity * before_cost) + (added_quantity * added_cost)
    return (numerator * 2 + denominator) // (denominator * 2)


def iso_date(value: Any, field: str = "Date") -> date:
    try:
        return date.fromisoformat(str(value))
    except (TypeError, ValueError):
        bad(f"{field} must be a valid YYYY-MM-DD date.", fields={field: "Invalid date."})


def validate_date_range(from_value: str | None, to_value: str | None):
    if from_value and to_value:
        range_from = iso_date(from_value, "Start date")
        range_to = iso_date(to_value, "End date")
        if range_from > range_to:
            bad("Start date cannot be after end date.", fields={"from": "Start date cannot be after end date."})


def safe_multiply(left: int, right: int, field: str) -> int:
    result = left * right
    if abs(result) > MAX_SQLITE_INTEGER:
        bad(f"{field} is too large.", fields={field: f"{field} is too large."})
    return result


def safe_add(left: int, right: int, field: str) -> int:
    result = left + right
    if abs(result) > MAX_SQLITE_INTEGER:
        bad(f"{field} is too large.", fields={field: f"{field} is too large."})
    return result


def dt(value: datetime | None) -> str | None:
    return value.isoformat() if value else None


def safe_csv_value(value: Any) -> Any:
    if isinstance(value, str):
        stripped = value.lstrip(" \t\r\n")
        if stripped.startswith(("=", "+", "-", "@", "\t")):
            return "'" + value
    return value


CSV_MONEY_FIELDS = {
    "averageCost", "sellingPrice", "inventoryValue", "unitCost", "unitCostAtSale",
    "totalCost", "cost", "value", "revenue", "profit", "purchaseCost",
    "lineTotal", "lineRevenue", "lineCost", "lineProfit", "totalRevenue", "grossProfit",
}

REPORT_COLUMNS = {
    "inventory": [
        {"key": "name", "label": "Product"},
        {"key": "sku", "label": "SKU"},
        {"key": "category", "label": "Category"},
        {"key": "currentQuantity", "label": "Quantity", "number": True},
        {"key": "unit", "label": "Unit"},
        {"key": "averageCost", "label": "Average cost", "money": True},
        {"key": "sellingPrice", "label": "Selling price", "money": True},
        {"key": "inventoryValue", "label": "Inventory value", "money": True},
        {"key": "supplierName", "label": "Supplier"},
        {"key": "status", "label": "Status"},
    ],
    "stock-in": [
        {"key": "date", "label": "Date"},
        {"key": "productName", "label": "Product"},
        {"key": "sku", "label": "SKU"},
        {"key": "supplierName", "label": "Supplier"},
        {"key": "quantity", "label": "Quantity", "number": True},
        {"key": "unitCost", "label": "Unit cost", "money": True},
        {"key": "totalCost", "label": "Total cost", "money": True},
        {"key": "movementType", "label": "Movement"},
        {"key": "reference", "label": "Reference"},
        {"key": "notes", "label": "Notes"},
    ],
    "stock-out": [
        {"key": "date", "label": "Date"},
        {"key": "productName", "label": "Product"},
        {"key": "sku", "label": "SKU"},
        {"key": "supplierName", "label": "Supplier"},
        {"key": "quantity", "label": "Quantity", "number": True},
        {"key": "unitCost", "label": "Unit cost", "money": True},
        {"key": "totalCost", "label": "Total cost", "money": True},
        {"key": "movementType", "label": "Movement"},
        {"key": "quantityChange", "label": "Signed change", "number": True},
        {"key": "reference", "label": "Reference"},
        {"key": "notes", "label": "Notes"},
    ],
    "product-movement": [
        {"key": "date", "label": "Date"},
        {"key": "productName", "label": "Product"},
        {"key": "sku", "label": "SKU"},
        {"key": "quantityChange", "label": "Change", "number": True},
        {"key": "quantityBefore", "label": "Before", "number": True},
        {"key": "quantityAfter", "label": "After", "number": True},
        {"key": "unitCost", "label": "Unit cost", "money": True},
        {"key": "totalCost", "label": "Total cost", "money": True},
        {"key": "movementType", "label": "Movement"},
        {"key": "reference", "label": "Reference"},
        {"key": "notes", "label": "Notes"},
    ],
    "movements": [
        {"key": "date", "label": "Date"},
        {"key": "productName", "label": "Product"},
        {"key": "sku", "label": "SKU"},
        {"key": "quantityChange", "label": "Change", "number": True},
        {"key": "quantityBefore", "label": "Before", "number": True},
        {"key": "quantityAfter", "label": "After", "number": True},
        {"key": "unitCost", "label": "Unit cost", "money": True},
        {"key": "totalCost", "label": "Total cost", "money": True},
        {"key": "movementType", "label": "Movement"},
        {"key": "reference", "label": "Reference"},
        {"key": "notes", "label": "Notes"},
    ],
    "sales": [
        {"key": "date", "label": "Date"},
        {"key": "reference", "label": "Reference"},
        {"key": "customerName", "label": "Customer"},
        {"key": "items", "label": "Lines", "number": True},
        {"key": "units", "label": "Units", "number": True},
        {"key": "revenue", "label": "Revenue", "money": True},
        {"key": "cost", "label": "Cost of goods", "money": True},
        {"key": "profit", "label": "Gross profit", "money": True},
    ],
    "purchases": [
        {"key": "date", "label": "Date"},
        {"key": "supplierName", "label": "Supplier"},
        {"key": "reference", "label": "Reference"},
        {"key": "items", "label": "Lines", "number": True},
        {"key": "units", "label": "Units", "number": True},
        {"key": "totalCost", "label": "Total cost", "money": True},
        {"key": "paymentStatus", "label": "Payment"},
    ],
    "low-stock": [
        {"key": "name", "label": "Product"},
        {"key": "sku", "label": "SKU"},
        {"key": "category", "label": "Category"},
        {"key": "currentQuantity", "label": "Current", "number": True},
        {"key": "minimumStock", "label": "Minimum", "number": True},
        {"key": "suggested", "label": "Suggested order", "number": True},
        {"key": "unit", "label": "Unit"},
        {"key": "supplierName", "label": "Supplier"},
        {"key": "supplierPhone", "label": "Phone"},
        {"key": "status", "label": "Status"},
    ],
    "profit": [
        {"key": "date", "label": "Date"},
        {"key": "reference", "label": "Reference"},
        {"key": "customerName", "label": "Customer"},
        {"key": "revenue", "label": "Revenue", "money": True},
        {"key": "cost", "label": "Cost of goods", "money": True},
        {"key": "profit", "label": "Gross profit", "money": True},
        {"key": "marginPercent", "label": "Margin", "number": True},
    ],
}

REPORT_TOTAL_LABELS = {
    "inventory": [
        {"key": "currentQuantity", "label": "Total quantity"},
        {"key": "inventoryValue", "label": "Total inventory value", "money": True},
    ],
    "stock-in": [
        {"key": "quantity", "label": "Total quantity"},
        {"key": "totalCost", "label": "Total cost", "money": True},
    ],
    "stock-out": [
        {"key": "quantity", "label": "Total quantity"},
        {"key": "totalCost", "label": "Total cost", "money": True},
    ],
    "product-movement": [
        {"key": "quantityChange", "label": "Net quantity change"},
        {"key": "totalCost", "label": "Total cost", "money": True},
    ],
    "movements": [
        {"key": "quantityChange", "label": "Net quantity change"},
        {"key": "totalCost", "label": "Total cost", "money": True},
    ],
    "sales": [
        {"key": "units", "label": "Total units"},
        {"key": "revenue", "label": "Total revenue", "money": True},
        {"key": "cost", "label": "Total cost", "money": True},
        {"key": "profit", "label": "Total profit", "money": True},
    ],
    "purchases": [
        {"key": "units", "label": "Total units"},
        {"key": "totalCost", "label": "Total cost", "money": True},
    ],
    "low-stock": [
        {"key": "currentQuantity", "label": "Current units"},
        {"key": "suggested", "label": "Suggested units"},
    ],
    "profit": [
        {"key": "revenue", "label": "Total revenue", "money": True},
        {"key": "cost", "label": "Total cost", "money": True},
        {"key": "profit", "label": "Total profit", "money": True},
    ],
}


@app.on_event("startup")
def initialize_database():
    Base.metadata.create_all(bind=engine)
    db = next(get_db())
    try:
        if db.query(Setting).filter_by(key="shop_name").first() is None:
            db.add(Setting(key="shop_name", value="StockFlow"))
            db.add(Setting(key="currency_symbol", value="Rs"))
            db.add(Setting(key="address", value=""))
            db.add(Setting(key="phone", value=""))
            db.add(Setting(key="demo_data", value="false"))
            db.commit()
    finally:
        db.close()


@app.get("/api/health")
def health(db: Session = Depends(get_db)):
    db.execute(func.count(Category.id))
    return ok({"status": "ok", "database": "sqlite"})


# Categories
@app.get("/api/categories")
def list_categories(db: Session = Depends(get_db)):
    items = []
    for category in db.query(Category).order_by(Category.name).all():
        active_products = [p for p in category.products if p.active]
        items.append({
            "id": category.id,
            "name": category.name,
            "description": category.description,
            "createdAt": dt(category.created_at),
            "productCount": len(active_products),
            "inventoryValue": sum(p.current_quantity * p.average_cost for p in active_products),
        })
    return ok({"items": items})


@app.post("/api/categories")
def create_category(payload: dict[str, Any], db: Session = Depends(get_db)):
    name = text(payload.get("name"), "Category name", max_length=60)
    description = text(payload.get("description"), "Description", required=False, max_length=300)
    if db.query(Category).filter(func.lower(Category.name) == name.lower()).first():
        bad("This category already exists.", 409, {"name": "This category already exists."})
    category = Category(name=name, description=description or None)
    db.add(category)
    db.commit()
    db.refresh(category)
    return ok({"id": category.id}, 201)


@app.put("/api/categories/{category_id}")
def update_category(category_id: int, payload: dict[str, Any], db: Session = Depends(get_db)):
    category = db.get(Category, category_id)
    if not category:
        bad("Category not found.", 404)
    name = text(payload.get("name"), "Category name", max_length=60)
    description = text(payload.get("description"), "Description", required=False, max_length=300)
    duplicate = db.query(Category).filter(func.lower(Category.name) == name.lower(), Category.id != category_id).first()
    if duplicate:
        bad("This category already exists.", 409, {"name": "This category already exists."})
    category.name = name
    category.description = description or None
    db.commit()
    return ok({"id": category_id})


@app.delete("/api/categories/{category_id}")
def delete_category(category_id: int, db: Session = Depends(get_db)):
    category = db.get(Category, category_id)
    if not category:
        bad("Category not found.", 404)
    db.query(Product).filter(Product.category_id == category_id).update({Product.category_id: None})
    db.delete(category)
    db.commit()
    return ok({"id": category_id})


# Suppliers
@app.get("/api/suppliers")
def list_suppliers(request: Request, status: str = "active", q: str = "", page: int = 1, pageSize: int = 25, db: Session = Depends(get_db)):
    query = db.query(Supplier)
    if status == "active":
        query = query.filter(Supplier.active.is_(True))
    elif status == "archived":
        query = query.filter(Supplier.active.is_(False))
    if q:
        like = f"%{q}%"
        query = query.filter(or_(Supplier.name.ilike(like), Supplier.contact_person.ilike(like), Supplier.phone.ilike(like), Supplier.email.ilike(like)))
    total = query.count()
    page = max(1, page)
    pageSize = min(100, max(1, pageSize))
    rows = query.order_by(Supplier.name).offset((page - 1) * pageSize).limit(pageSize).all()
    items = []
    for s in rows:
        items.append({
            "id": s.id, "name": s.name, "contactPerson": s.contact_person, "phone": s.phone,
            "email": s.email, "address": s.address, "notes": s.notes, "active": s.active,
            "purchaseCount": len(s.purchases),
            "purchaseTotal": sum(p.total_cost for p in s.purchases),
            "productCount": sum(1 for p in s.products if p.active),
            "createdAt": dt(s.created_at), "updatedAt": dt(s.updated_at),
        })
    return ok({"items": items, "meta": {"page": page, "pageSize": pageSize, "total": total, "totalPages": max(1, (total + pageSize - 1) // pageSize)}})


@app.post("/api/suppliers")
def create_supplier(payload: dict[str, Any], db: Session = Depends(get_db)):
    name = text(payload.get("name"), "Supplier name", max_length=120)
    if db.query(Supplier).filter(func.lower(Supplier.name) == name.lower()).first():
        bad("A supplier with this name already exists.", 409, {"name": "A supplier with this name already exists."})
    supplier = Supplier(
        name=name, contact_person=text(payload.get("contactPerson"), "Contact person", required=False),
        phone=text(payload.get("phone"), "Phone", required=False, max_length=50),
        email=text(payload.get("email"), "Email", required=False, max_length=120),
        address=text(payload.get("address"), "Address", required=False),
        notes=text(payload.get("notes"), "Notes", required=False),
        active=True,
    )
    db.add(supplier)
    db.commit()
    db.refresh(supplier)
    return ok({"id": supplier.id}, 201)


@app.get("/api/suppliers/{supplier_id}")
def get_supplier(supplier_id: int, db: Session = Depends(get_db)):
    supplier = db.get(Supplier, supplier_id)
    if not supplier:
        bad("Supplier not found.", 404)
    purchases = [{
        "id": p.id, "purchase_reference": p.purchase_reference, "purchase_date": p.purchase_date.isoformat(),
        "total_cost": p.total_cost, "payment_status": p.payment_status, "items": len(p.items),
    } for p in sorted(supplier.purchases, key=lambda x: (x.purchase_date, x.id), reverse=True)[:50]]
    products = [{"id": p.id, "name": p.name, "sku": p.sku, "currentQuantity": p.current_quantity}
                for p in sorted(supplier.products, key=lambda x: x.name)[:50]]
    return ok({"supplier": {
        "id": supplier.id, "name": supplier.name, "contactPerson": supplier.contact_person,
        "phone": supplier.phone, "email": supplier.email, "address": supplier.address,
        "notes": supplier.notes, "active": supplier.active,
        "createdAt": dt(supplier.created_at), "updatedAt": dt(supplier.updated_at),
    }, "purchases": purchases, "products": products})


@app.put("/api/suppliers/{supplier_id}")
def update_supplier(supplier_id: int, payload: dict[str, Any], db: Session = Depends(get_db)):
    supplier = db.get(Supplier, supplier_id)
    if not supplier:
        bad("Supplier not found.", 404)
    name = text(payload.get("name"), "Supplier name", max_length=120)
    duplicate = db.query(Supplier).filter(func.lower(Supplier.name) == name.lower(), Supplier.id != supplier_id).first()
    if duplicate:
        bad("A supplier with this name already exists.", 409, {"name": "A supplier with this name already exists."})
    supplier.name = name
    supplier.contact_person = text(payload.get("contactPerson"), "Contact person", required=False)
    supplier.phone = text(payload.get("phone"), "Phone", required=False, max_length=50)
    supplier.email = text(payload.get("email"), "Email", required=False, max_length=120)
    supplier.address = text(payload.get("address"), "Address", required=False)
    supplier.notes = text(payload.get("notes"), "Notes", required=False)
    supplier.updated_at = datetime.utcnow()
    db.commit()
    return ok({"id": supplier_id})


@app.patch("/api/suppliers/{supplier_id}")
def patch_supplier(supplier_id: int, payload: dict[str, Any], db: Session = Depends(get_db)):
    supplier = db.get(Supplier, supplier_id)
    if not supplier:
        bad("Supplier not found.", 404)
    if not isinstance(payload.get("active"), bool):
        bad("Provide active: true or active: false.")
    supplier.active = payload["active"]
    supplier.updated_at = datetime.utcnow()
    db.commit()
    return ok({"id": supplier_id, "active": supplier.active})


# Products
def product_item(p: Product):
    status = "out" if p.current_quantity <= 0 else ("low" if p.current_quantity <= p.minimum_stock else "in")
    return {
        "id": p.id, "sku": p.sku, "name": p.name, "barcode": p.barcode, "unit": p.unit,
        "description": p.description, "purchaseCost": p.purchase_cost, "sellingPrice": p.selling_price,
        "currentQuantity": p.current_quantity, "averageCost": p.average_cost, "minimumStock": p.minimum_stock,
        "active": p.active, "categoryId": p.category_id, "supplierId": p.supplier_id,
        "categoryName": p.category.name if p.category else "Uncategorised",
        "supplierName": p.supplier.name if p.supplier else None,
        "inventoryValue": p.current_quantity * p.average_cost, "status": status,
        "createdAt": dt(p.created_at), "updatedAt": dt(p.updated_at),
    }


@app.get("/api/products")
def list_products(status: str = "active", stock: str = "", q: str = "", categoryId: int | None = None,
                  supplierId: int | None = None, sort: str = "name", dir: str = "asc",
                  page: int = 1, pageSize: int = 25, db: Session = Depends(get_db)):
    query = db.query(Product)
    if status == "active":
        query = query.filter(Product.active.is_(True))
    elif status == "archived":
        query = query.filter(Product.active.is_(False))
    if categoryId:
        query = query.filter(Product.category_id == categoryId)
    if supplierId:
        query = query.filter(Product.supplier_id == supplierId)
    if q:
        like = f"%{q}%"
        query = query.filter(or_(Product.name.ilike(like), Product.sku.ilike(like), Product.barcode.ilike(like)))
    if stock == "out":
        query = query.filter(Product.current_quantity <= 0)
    elif stock == "low":
        query = query.filter(Product.current_quantity > 0, Product.current_quantity <= Product.minimum_stock)
    elif stock == "in":
        query = query.filter(Product.current_quantity > Product.minimum_stock)
    total = query.count()
    sort_map = {
        "name": Product.name, "sku": Product.sku, "stock": Product.current_quantity,
        "cost": Product.purchase_cost, "price": Product.selling_price, "updated": Product.updated_at,
    }
    column = sort_map.get(sort, Product.name)
    column = column.desc() if dir == "desc" else column.asc()
    page = max(1, page)
    pageSize = min(100, max(1, pageSize))
    rows = query.order_by(column, Product.id.desc()).offset((page - 1) * pageSize).limit(pageSize).all()
    return ok({"items": [product_item(p) for p in rows], "meta": {
        "page": page, "pageSize": pageSize, "total": total,
        "totalPages": max(1, (total + pageSize - 1) // pageSize),
    }})


@app.post("/api/products")
def create_product(payload: dict[str, Any], db: Session = Depends(get_db)):
    sku = text(payload.get("sku"), "SKU", max_length=80)
    name = text(payload.get("name"), "Product name", max_length=160)
    if db.query(Product).filter(func.lower(Product.sku) == sku.lower()).first():
        bad("This SKU is already used by another product.", 409, {"sku": "This SKU is already used by another product."})
    purchase_cost = money_minor_units(payload.get("purchaseCost", 0), "Purchase cost")
    selling_price = money_minor_units(payload.get("sellingPrice", 0), "Selling price")
    minimum_stock = integer(payload.get("minimumStock", 0), "Minimum stock")
    opening = integer(payload.get("openingQuantity", 0), "Opening quantity")
    category_id = payload.get("categoryId") or None
    supplier_id = payload.get("supplierId") or None
    category_id = integer(category_id, "Category", allow_zero=False) if category_id is not None else None
    supplier_id = integer(supplier_id, "Supplier", allow_zero=False) if supplier_id is not None else None
    if category_id is not None and not db.get(Category, category_id):
        bad("Category not found.", 404)
    if supplier_id is not None and not db.get(Supplier, supplier_id):
        bad("Supplier not found.", 404)
    if supplier_id is not None and not db.get(Supplier, supplier_id).active:
        bad("Supplier is archived.", 409)
    product = Product(
        sku=sku, name=name, barcode=text(payload.get("barcode"), "Barcode", required=False, max_length=80) or None,
        unit=text(payload.get("unit"), "Unit", required=False, max_length=40) or "pieces",
        description=text(payload.get("description"), "Description", required=False),
        purchase_cost=purchase_cost, selling_price=selling_price, minimum_stock=minimum_stock,
        category_id=category_id, supplier_id=supplier_id,
        current_quantity=0, average_cost=0, active=True,
    )
    db.add(product)
    db.flush()
    if opening > 0:
        add_movement(db, product, "STOCK_CORRECTION", opening, purchase_cost,
                     "opening", "Opening stock", "Opening stock recorded when the product was created.")
        product.purchase_cost = purchase_cost
        product.average_cost = purchase_cost
    db.commit()
    db.refresh(product)
    return ok({"id": product.id}, 201)


@app.get("/api/products/{product_id}")
def get_product(product_id: int, db: Session = Depends(get_db)):
    product = db.get(Product, product_id)
    if not product:
        bad("Product not found.", 404)
    movements = db.query(StockMovement).filter(StockMovement.product_id == product_id).order_by(StockMovement.created_at.desc()).limit(20).all()
    return ok({"product": product_item(product), "movements": [{
        "id": m.id, "movementType": m.movement_type, "quantityChange": m.quantity_change,
        "quantityBefore": m.quantity_before, "quantityAfter": m.quantity_after,
        "unitCost": m.unit_cost, "totalCost": m.total_cost, "reference": m.reference,
        "notes": m.notes, "createdAt": dt(m.created_at),
    } for m in movements]})


@app.put("/api/products/{product_id}")
def update_product(product_id: int, payload: dict[str, Any], db: Session = Depends(get_db)):
    product = db.get(Product, product_id)
    if not product:
        bad("Product not found.", 404)
    sku = text(payload.get("sku"), "SKU", max_length=80)
    name = text(payload.get("name"), "Product name", max_length=160)
    if db.query(Product).filter(func.lower(Product.sku) == sku.lower(), Product.id != product_id).first():
        bad("This SKU is already used by another product.", 409, {"sku": "This SKU is already used by another product."})
    product.sku, product.name = sku, name
    product.barcode = text(payload.get("barcode"), "Barcode", required=False, max_length=80) or None
    product.unit = text(payload.get("unit"), "Unit", required=False, max_length=40) or "pieces"
    product.description = text(payload.get("description"), "Description", required=False) or None
    product.purchase_cost = money_minor_units(payload.get("purchaseCost", 0), "Purchase cost")
    product.selling_price = money_minor_units(payload.get("sellingPrice", 0), "Selling price")
    product.minimum_stock = integer(payload.get("minimumStock", 0), "Minimum stock")
    category_id = payload.get("categoryId") or None
    supplier_id = payload.get("supplierId") or None
    category_id = integer(category_id, "Category", allow_zero=False) if category_id is not None else None
    supplier_id = integer(supplier_id, "Supplier", allow_zero=False) if supplier_id is not None else None
    if category_id is not None and not db.get(Category, category_id):
        bad("Category not found.", 404)
    if supplier_id is not None and not db.get(Supplier, supplier_id):
        bad("Supplier not found.", 404)
    if supplier_id is not None and not db.get(Supplier, supplier_id).active:
        bad("Supplier is archived.", 409)
    product.category_id = category_id
    product.supplier_id = supplier_id
    product.updated_at = datetime.utcnow()
    db.commit()
    return ok({"id": product_id})


@app.patch("/api/products/{product_id}")
def patch_product(product_id: int, payload: dict[str, Any], db: Session = Depends(get_db)):
    product = db.get(Product, product_id)
    if not product:
        bad("Product not found.", 404)
    if not isinstance(payload.get("active"), bool):
        bad("Provide active: true or active: false.")
    product.active = payload["active"]
    product.updated_at = datetime.utcnow()
    db.commit()
    return ok({"id": product_id, "active": product.active})


def add_movement(db: Session, product: Product, movement_type: str, quantity_change: int,
                 unit_cost: int = 0, reference_type: str | None = None,
                 reference: str | None = None, notes: str | None = None,
                 reference_id: int | None = None, average_cost: int | None = None,
                 purchase_cost: int | None = None):
    before = product.current_quantity
    after = before + quantity_change
    if after < 0:
        bad("This operation would make stock negative.")
    if after > MAX_SQLITE_INTEGER:
        bad("The resulting stock quantity is too large.")
    movement_total = safe_multiply(abs(quantity_change), unit_cost, "Movement total")
    values: dict[str, Any] = {"current_quantity": after, "updated_at": datetime.utcnow()}
    if average_cost is not None:
        values["average_cost"] = average_cost
    if purchase_cost is not None:
        values["purchase_cost"] = purchase_cost
    result = db.execute(
        update(Product)
        .where(Product.id == product.id, Product.current_quantity == before)
        .values(**values)
    )
    if result.rowcount != 1:
        db.rollback()
        bad("The stock changed concurrently. Please review it and try again.", 409)
    movement = StockMovement(
        product_id=product.id, movement_type=movement_type, quantity_change=quantity_change,
        quantity_before=before, quantity_after=after, unit_cost=unit_cost,
        total_cost=movement_total, reference_type=reference_type,
        reference_id=reference_id, reference=reference, notes=notes,
    )
    product.current_quantity = after
    if average_cost is not None:
        product.average_cost = average_cost
    if purchase_cost is not None:
        product.purchase_cost = purchase_cost
    db.add(movement)
    return movement


# Purchases
@app.get("/api/purchases")
def list_purchases(q: str = "", supplierId: int | None = None, from_: str | None = Query(None, alias="from"),
                  to: str | None = None, page: int = 1, pageSize: int = 20, db: Session = Depends(get_db)):
    validate_date_range(from_, to)
    query = db.query(Purchase)
    if supplierId:
        query = query.filter(Purchase.supplier_id == supplierId)
    if q:
        like = f"%{q}%"
        query = query.filter(or_(Purchase.purchase_reference.ilike(like), Purchase.notes.ilike(like)))
    if from_:
        query = query.filter(Purchase.purchase_date >= iso_date(from_))
    if to:
        query = query.filter(Purchase.purchase_date <= iso_date(to))
    total = query.count()
    page = max(1, page)
    pageSize = min(100, max(1, pageSize))
    rows = query.order_by(Purchase.purchase_date.desc(), Purchase.id.desc()).offset((page - 1) * pageSize).limit(pageSize).all()
    items = [{
        "id": p.id, "purchaseReference": p.purchase_reference, "purchaseDate": p.purchase_date.isoformat(),
        "totalCost": p.total_cost, "paymentStatus": p.payment_status, "notes": p.notes,
        "supplierName": p.supplier.name if p.supplier else "No supplier",
        "itemCount": len(p.items), "createdAt": dt(p.created_at),
    } for p in rows]
    return ok({"items": items, "meta": {"page": page, "pageSize": pageSize, "total": total, "totalPages": max(1, (total + pageSize - 1) // pageSize)}})


@app.post("/api/purchases")
def create_purchase(payload: dict[str, Any], db: Session = Depends(get_db)):
    lines = payload.get("items") or payload.get("lines")
    if not isinstance(lines, list) or not lines:
        bad("At least one purchase line is required.", fields={"items": "At least one purchase line is required."})
    if len(lines) > MAX_TRANSACTION_LINES:
        bad("A purchase can contain at most 100 lines.", fields={"items": "A purchase can contain at most 100 lines."})
    supplier_id = payload.get("supplierId") or None
    supplier_id = integer(supplier_id, "Supplier", allow_zero=False) if supplier_id is not None else None
    if supplier_id is not None and not db.get(Supplier, supplier_id):
        bad("Supplier not found.", 404)
    if supplier_id is not None:
        supplier = db.get(Supplier, supplier_id)
        if not supplier.active:
            bad("Supplier is archived.", 409)
    reference = text(payload.get("purchaseReference") or payload.get("reference"), "Purchase reference", required=False, max_length=100)
    if not reference:
        reference = f"PO-{datetime.utcnow().strftime('%Y%m%d')}-{secrets.token_hex(3).upper()}"
    if db.query(Purchase).filter(Purchase.purchase_reference == reference).first():
        bad("Purchase reference already exists.", 409, {"purchaseReference": "Purchase reference already exists."})
    payment_status = text(payload.get("paymentStatus"), "Payment status", required=False, max_length=20) or "unpaid"
    if payment_status not in ("unpaid", "partial", "paid"):
        bad("Invalid payment status.", fields={"paymentStatus": "Invalid payment status."})
    purchase = Purchase(
        purchase_reference=reference, supplier_id=supplier_id,
        purchase_date=iso_date(payload.get("purchaseDate"), "Purchase date"),
        payment_status=payment_status,
        notes=text(payload.get("notes"), "Notes", required=False),
    )
    db.add(purchase)
    db.flush()
    total = 0
    try:
        seen_product_ids: set[int] = set()
        for line in lines:
            if not isinstance(line, dict):
                bad("Choose a valid product.", fields={"items": "Choose a valid product."})
            product_id = integer(line.get("productId"), "Product", allow_zero=False)
            if product_id in seen_product_ids:
                bad("Duplicate product in purchase.", 409, fields={"items": "Duplicate product in purchase."})
            seen_product_ids.add(product_id)
            product = db.get(Product, product_id)
            if not product or not product.active:
                bad("Product not found or is archived.", 404)
            quantity = integer(line.get("quantity"), "Quantity", allow_zero=False)
            unit_cost = money_minor_units(line.get("unitCost"), "Unit cost")
            line_total = safe_multiply(quantity, unit_cost, "Purchase line total")
            db.add(PurchaseItem(purchase_id=purchase.id, product_id=product.id, quantity=quantity,
                                unit_cost=unit_cost, line_total=line_total))
            old_quantity = product.current_quantity
            old_cost = product.average_cost
            new_average_cost = weighted_average_cost(old_quantity, old_cost, quantity, unit_cost)
            add_movement(db, product, "PURCHASE", quantity, unit_cost, "purchase",
                         purchase.purchase_reference, purchase.notes, purchase.id,
                         average_cost=new_average_cost, purchase_cost=unit_cost)
            total = safe_add(total, line_total, "Purchase total")
        purchase.total_cost = total
        db.commit()
    except Exception:
        db.rollback()
        raise
    db.refresh(purchase)
    return ok({"id": purchase.id, "purchaseReference": purchase.purchase_reference, "totalCost": purchase.total_cost}, 201)


@app.get("/api/purchases/{purchase_id}")
def get_purchase(purchase_id: int, db: Session = Depends(get_db)):
    purchase = db.get(Purchase, purchase_id)
    if not purchase:
        bad("Purchase not found.", 404)
    return ok({
        "id": purchase.id, "purchaseReference": purchase.purchase_reference,
        "supplierId": purchase.supplier_id, "supplierName": purchase.supplier.name if purchase.supplier else "No supplier",
        "purchaseDate": purchase.purchase_date.isoformat(), "totalCost": purchase.total_cost,
        "paymentStatus": purchase.payment_status, "notes": purchase.notes, "createdAt": dt(purchase.created_at),
        "items": [{
            "id": i.id, "productId": i.product_id, "productName": i.product.name, "sku": i.product.sku,
            "unit": i.product.unit, "quantity": i.quantity, "unitCost": i.unit_cost, "lineTotal": i.line_total,
        } for i in purchase.items],
    })


# Sales
@app.get("/api/sales")
def sales_endpoint(view: str | None = None, q: str = "", from_: str | None = Query(None, alias="from"),
                   to: str | None = None, page: int = 1, pageSize: int = 20, db: Session = Depends(get_db)):
    validate_date_range(from_, to)
    if view == "stock":
        rows = db.query(Product).filter(Product.active.is_(True), Product.current_quantity >= 0).order_by(Product.name).all()
        return ok({"items": [{
            "id": p.id, "name": p.name, "sku": p.sku, "unit": p.unit,
            "sellingPrice": p.selling_price, "averageCost": p.average_cost,
            "currentQuantity": p.current_quantity,
            "supplierName": p.supplier.name if p.supplier else None,
        } for p in rows]})
    query = db.query(Sale)
    if q:
        like = f"%{q}%"
        query = query.filter(or_(Sale.sale_reference.ilike(like), Sale.customer_name.ilike(like), Sale.notes.ilike(like)))
    if from_:
        query = query.filter(Sale.sale_date >= iso_date(from_))
    if to:
        query = query.filter(Sale.sale_date <= iso_date(to))
    total = query.count()
    page = max(1, page)
    pageSize = min(100, max(1, pageSize))
    rows = query.order_by(Sale.sale_date.desc(), Sale.id.desc()).offset((page - 1) * pageSize).limit(pageSize).all()
    items = [{
        "id": s.id, "saleReference": s.sale_reference, "saleDate": s.sale_date.isoformat(),
        "customerName": s.customer_name, "totalRevenue": s.total_revenue, "totalCost": s.total_cost,
        "grossProfit": s.gross_profit, "notes": s.notes, "itemCount": len(s.items), "createdAt": dt(s.created_at),
    } for s in rows]
    return ok({"items": items, "meta": {"page": page, "pageSize": pageSize, "total": total, "totalPages": max(1, (total + pageSize - 1) // pageSize)}})


@app.post("/api/sales")
def create_sale(payload: dict[str, Any], db: Session = Depends(get_db)):
    lines = payload.get("items") or payload.get("lines")
    if not isinstance(lines, list) or not lines:
        bad("At least one sale line is required.", fields={"items": "At least one sale line is required."})
    if len(lines) > MAX_TRANSACTION_LINES:
        bad("A sale can contain at most 100 lines.", fields={"items": "A sale can contain at most 100 lines."})
    reference = text(payload.get("saleReference") or payload.get("reference"), "Sale reference", required=False, max_length=100)
    if not reference:
        reference = f"INV-{datetime.utcnow().strftime('%Y%m%d')}-{secrets.token_hex(3).upper()}"
    if db.query(Sale).filter(Sale.sale_reference == reference).first():
        bad("Sale reference already exists.", 409, {"saleReference": "Sale reference already exists."})
    sale = Sale(
        sale_reference=reference, sale_date=iso_date(payload.get("saleDate"), "Sale date"),
        customer_name=text(payload.get("customerName"), "Customer name", required=False, max_length=160) or None,
        notes=text(payload.get("notes"), "Notes", required=False),
    )
    db.add(sale)
    db.flush()
    revenue = cost = 0
    try:
        seen_product_ids: set[int] = set()
        for line in lines:
            if not isinstance(line, dict):
                bad("Choose a valid product.", fields={"items": "Choose a valid product."})
            product_id = integer(line.get("productId"), "Product", allow_zero=False)
            if product_id in seen_product_ids:
                bad("Duplicate product in sale.", 409, fields={"items": "Duplicate product in sale."})
            seen_product_ids.add(product_id)
            product = db.get(Product, product_id)
            if not product or not product.active:
                bad("Product not found or is archived.", 404)
            quantity = integer(line.get("quantity"), "Quantity", allow_zero=False)
            if quantity > product.current_quantity:
                bad(f"Only {product.current_quantity} units of {product.name} are available.", 400,
                    {"quantity": f"Only {product.current_quantity} units are available."})
            selling_price = (
                money_minor_units(line["sellingPrice"], "Selling price")
                if "sellingPrice" in line
                else product.selling_price
            )
            unit_cost = product.average_cost
            line_revenue = safe_multiply(quantity, selling_price, "Sale line revenue")
            line_cost = safe_multiply(quantity, unit_cost, "Sale line cost")
            line_profit = safe_add(line_revenue, -line_cost, "Sale line profit")
            db.add(SaleItem(sale_id=sale.id, product_id=product.id, quantity=quantity,
                            selling_price=selling_price, unit_cost_at_sale=unit_cost,
                            line_revenue=line_revenue, line_cost=line_cost, line_profit=line_profit))
            add_movement(db, product, "SALE", -quantity, unit_cost, "sale",
                         sale.sale_reference, sale.notes, sale.id)
            revenue = safe_add(revenue, line_revenue, "Sale revenue")
            cost = safe_add(cost, line_cost, "Sale cost")
        sale.total_revenue = revenue
        sale.total_cost = cost
        sale.gross_profit = revenue - cost
        db.commit()
    except Exception:
        db.rollback()
        raise
    db.refresh(sale)
    return ok({
        "id": sale.id, "saleReference": sale.sale_reference, "totalRevenue": sale.total_revenue,
        "totalCost": sale.total_cost, "grossProfit": sale.gross_profit,
    }, 201)


@app.get("/api/sales/{sale_id}")
def get_sale(sale_id: int, db: Session = Depends(get_db)):
    sale = db.get(Sale, sale_id)
    if not sale:
        bad("Sale not found.", 404)
    return ok({
        "id": sale.id, "saleReference": sale.sale_reference, "saleDate": sale.sale_date.isoformat(),
        "customerName": sale.customer_name, "totalRevenue": sale.total_revenue,
        "totalCost": sale.total_cost, "grossProfit": sale.gross_profit, "notes": sale.notes,
        "createdAt": dt(sale.created_at),
        "items": [{
            "productId": i.product_id, "productName": i.product.name, "sku": i.product.sku,
            "unit": i.product.unit, "quantity": i.quantity, "sellingPrice": i.selling_price,
            "unitCostAtSale": i.unit_cost_at_sale, "lineRevenue": i.line_revenue,
            "lineCost": i.line_cost, "lineProfit": i.line_profit,
        } for i in sale.items],
    })


# Movements
@app.get("/api/movements")
def list_movements(productId: int | None = None, type: str | None = None, q: str = "",
                   from_: str | None = Query(None, alias="from"), to: str | None = None,
                   sort: str = "date", dir: str = "desc", page: int = 1, pageSize: int = 25,
                   db: Session = Depends(get_db)):
    validate_date_range(from_, to)
    query = db.query(StockMovement)
    if type and type not in MOVEMENT_TYPES:
        bad("Invalid movement type.", fields={"type": "Choose a valid movement type."})
    if productId:
        query = query.filter(StockMovement.product_id == productId)
    if type:
        query = query.filter(StockMovement.movement_type == type)
    if from_:
        query = query.filter(StockMovement.created_at >= datetime.combine(iso_date(from_), datetime.min.time()))
    if to:
        query = query.filter(StockMovement.created_at <= datetime.combine(iso_date(to), datetime.max.time()))
    if q:
        like = f"%{q}%"
        query = query.join(Product).filter(or_(Product.name.ilike(like), Product.sku.ilike(like),
                                                StockMovement.reference.ilike(like), StockMovement.notes.ilike(like)))
    total = query.count()
    page = max(1, page)
    pageSize = min(100, max(1, pageSize))
    sort_map = {"date": StockMovement.created_at, "product": Product.name, "type": StockMovement.movement_type,
                "quantity": StockMovement.quantity_change, "reference": StockMovement.reference}
    column = sort_map.get(sort, StockMovement.created_at)
    column = column.desc() if dir == "desc" else column.asc()
    if sort == "product":
        query = query.join(Product)
    rows = query.order_by(column, StockMovement.id.desc()).offset((page - 1) * pageSize).limit(pageSize).all()
    items = [{
        "id": m.id, "productId": m.product_id, "productName": m.product.name, "sku": m.product.sku,
        "unit": m.product.unit, "movementType": m.movement_type, "quantityChange": m.quantity_change,
        "quantityBefore": m.quantity_before, "quantityAfter": m.quantity_after,
        "unitCost": m.unit_cost, "totalCost": m.total_cost, "referenceType": m.reference_type,
        "reference": m.reference, "notes": m.notes, "createdAt": dt(m.created_at),
    } for m in rows]
    return ok({"items": items, "types": MOVEMENT_TYPES, "meta": {
        "page": page, "pageSize": pageSize, "total": total,
        "totalPages": max(1, (total + pageSize - 1) // pageSize),
    }})


@app.post("/api/movements/adjust")
def adjust_movement(payload: dict[str, Any], db: Session = Depends(get_db)):
    """Explicitly signed stock corrections override direction; unsigned values use it."""
    product_id = integer(payload.get("productId"), "Product", allow_zero=False)
    product = db.get(Product, product_id)
    if not product or not product.active:
        bad("Product not found or is archived.", 404)
    reason = str(payload.get("reason") or "").strip()
    reason_types = {
        "Damaged": "DAMAGE",
        "Lost": "LOSS",
        "Expired": "LOSS",
        "Internal use": "INTERNAL_USE",
        "Stock count correction": "STOCK_CORRECTION",
        "Return to supplier": "RETURN_TO_SUPPLIER",
        "Other": "STOCK_CORRECTION",
    }
    movement_type = str(payload.get("movementType") or reason_types.get(reason, "")).upper()
    if movement_type not in MOVEMENT_TYPES or movement_type in ("PURCHASE", "SALE"):
        bad("Invalid movement type.")
    if "quantity" not in payload:
        bad("Quantity is required.")
    if "direction" in payload and payload.get("direction") is not None:
        direction = str(payload.get("direction")).strip().lower()
        if direction not in ("in", "out"):
            bad("Invalid direction.", fields={"direction": "Direction must be 'in' or 'out'."})
    else:
        direction = None
    raw_quantity = payload.get("quantity")
    if isinstance(raw_quantity, str):
        raw_text = raw_quantity.strip()
        if raw_text.startswith("-") or raw_text.startswith("+"):
            change = signed_integer(raw_text, "Quantity")
            explicit_signed = True
        else:
            quantity = integer(raw_quantity, "Quantity", allow_zero=False)
            change = quantity
            explicit_signed = False
    elif isinstance(raw_quantity, (int, float)) and not isinstance(raw_quantity, bool):
        if isinstance(raw_quantity, float) and not raw_quantity.is_integer():
            bad("Quantity must be a whole number.", fields={"quantity": "Quantity must be a whole number."})
        if raw_quantity < 0:
            change = signed_integer(raw_quantity, "Quantity")
            explicit_signed = True
        else:
            quantity = integer(raw_quantity, "Quantity", allow_zero=False)
            change = quantity
            explicit_signed = False
    else:
        quantity = integer(raw_quantity, "Quantity", allow_zero=False)
        explicit_signed = False
    if movement_type == "STOCK_CORRECTION":
        if explicit_signed:
            change = -abs(change)
            if isinstance(raw_quantity, str) and raw_quantity.strip().startswith("+"):
                change = abs(change)
        elif direction == "out":
            change = -quantity
        elif direction == "in":
            change = quantity
        else:
            change = quantity
    elif movement_type == "CUSTOMER_RETURN":
        change = abs(change)
    else:
        change = -abs(change)
    reason_text = text(reason, "Reason", required=False, max_length=300)
    notes = text(payload.get("notes"), "Notes", required=False, max_length=300)
    combined_notes = reason_text or notes or None
    if not reason_text:
        bad("Reason is required.", fields={"reason": "Choose a reason for the adjustment."})
    try:
        add_movement(db, product, movement_type, change, product.average_cost,
                     "adjustment", payload.get("reference"), combined_notes)
        db.commit()
    except Exception:
        db.rollback()
        raise
    db.refresh(product)
    return ok({"product": {"name": product.name}, "quantityAfter": product.current_quantity}, 201)


# Dashboard and settings
@app.get("/api/dashboard")
def dashboard(from_: str | None = Query(None, alias="from"), to: str | None = None, db: Session = Depends(get_db)):
    validate_date_range(from_, to)
    today = date.today()
    range_from = iso_date(from_) if from_ else today.replace(day=1)
    range_to = iso_date(to) if to else today
    active = db.query(Product).filter(Product.active.is_(True)).all()
    inventory_value = sum(p.current_quantity * p.average_cost for p in active)
    purchases = db.query(Purchase).filter(Purchase.purchase_date >= range_from, Purchase.purchase_date <= range_to).all()
    sales = db.query(Sale).filter(Sale.sale_date >= range_from, Sale.sale_date <= range_to).all()
    purchase_cost = sum(p.total_cost for p in purchases)
    sales_revenue = sum(s.total_revenue for s in sales)
    cogs = sum(s.total_cost for s in sales)
    gross_profit = sum(s.gross_profit for s in sales)
    movements = db.query(StockMovement).order_by(StockMovement.created_at.desc()).limit(8).all()
    top = {}
    for sale in sales:
        for item in sale.items:
            row = top.setdefault(item.product_id, {"id": item.product_id, "name": item.product.name,
                                                   "sku": item.product.sku, "unit": item.product.unit,
                                                   "quantity": 0, "revenue": 0, "profit": 0})
            row["quantity"] += item.quantity
            row["revenue"] += item.line_revenue
            row["profit"] += item.line_profit
    top_sellers = sorted(top.values(), key=lambda x: x["quantity"], reverse=True)[:5]
    category_rows = []
    for category in db.query(Category).order_by(Category.name).all():
        products = [p for p in category.products if p.active]
        category_rows.append({
            "category": category.name,
            "value": sum(p.current_quantity * p.average_cost for p in products),
            "units": sum(p.current_quantity for p in products),
            "products": len(products),
        })
    replenishment = [{
        "id": p.id, "name": p.name, "sku": p.sku, "unit": p.unit,
        "currentQuantity": p.current_quantity, "minimumStock": p.minimum_stock,
        "suggested": max(p.minimum_stock * 2 - p.current_quantity, 0),
        "supplierName": p.supplier.name if p.supplier else None,
    } for p in active if p.current_quantity <= p.minimum_stock]
    chart_today = datetime.now(timezone.utc).date()
    month_cursor = chart_today.replace(day=1)
    for _ in range(11):
        month_cursor = (month_cursor - timedelta(days=1)).replace(day=1)
    chart_start = month_cursor
    monthly_by_key = {}
    while month_cursor <= chart_today.replace(day=1):
        if month_cursor.month == 12:
            next_month = month_cursor.replace(year=month_cursor.year + 1, month=1)
        else:
            next_month = month_cursor.replace(month=month_cursor.month + 1)
        key = month_cursor.strftime("%Y-%m")
        monthly_by_key[key] = {
            "month": key, "stockIn": 0, "stockOut": 0, "revenue": 0,
            "purchases": 0, "sales": 0, "profit": 0,
        }
        month_cursor = next_month
    chart_end = month_cursor
    monthly = list(monthly_by_key.values())

    movement_start = datetime.combine(chart_start, datetime.min.time())
    movement_end = datetime.combine(chart_end, datetime.min.time())
    chart_movements = db.query(StockMovement).filter(
        StockMovement.created_at >= movement_start,
        StockMovement.created_at < movement_end,
    ).all()
    for movement in chart_movements:
        month = monthly_by_key[movement.created_at.strftime("%Y-%m")]
        month["stockIn"] += max(movement.quantity_change, 0)
        month["stockOut"] += max(-movement.quantity_change, 0)

    chart_purchases = db.query(Purchase).filter(
        Purchase.purchase_date >= chart_start,
        Purchase.purchase_date < chart_end,
    ).all()
    for purchase in chart_purchases:
        month = monthly_by_key[purchase.purchase_date.strftime("%Y-%m")]
        month["purchases"] += purchase.total_cost

    chart_sales = db.query(Sale).filter(
        Sale.sale_date >= chart_start,
        Sale.sale_date < chart_end,
    ).all()
    for sale in chart_sales:
        month = monthly_by_key[sale.sale_date.strftime("%Y-%m")]
        month["revenue"] += sale.total_revenue
        month["sales"] += sale.total_revenue
        month["profit"] += sale.gross_profit
    recent = [{
        "id": m.id, "movementType": m.movement_type, "quantityChange": m.quantity_change,
        "quantityBefore": m.quantity_before, "quantityAfter": m.quantity_after,
        "reference": m.reference, "notes": m.notes, "createdAt": dt(m.created_at),
        "productName": m.product.name, "sku": m.product.sku, "unit": m.product.unit,
    } for m in movements]
    return ok({
        "range": {"from": range_from.isoformat(), "to": range_to.isoformat()},
        "summary": {
            "activeProducts": len(active), "productCount": db.query(Product).count(),
            "totalUnits": sum(p.current_quantity for p in active),
            "inventoryValue": inventory_value,
            "outOfStock": sum(p.current_quantity <= 0 for p in active),
            "lowStock": sum(0 < p.current_quantity <= p.minimum_stock for p in active),
            "purchaseCost": purchase_cost, "purchaseCount": len(purchases),
            "salesRevenue": sales_revenue, "salesCount": len(sales),
            "cogs": cogs, "grossProfit": gross_profit,
        },
        "monthly": monthly,
        "categories": category_rows,
        "topSellers": top_sellers,
        "replenishment": replenishment,
        "recent": recent,
        "isEmpty": db.query(Product).count() == 0,
    })


@app.get("/api/settings")
def get_settings(db: Session = Depends(get_db)):
    return ok({setting.key: setting.value for setting in db.query(Setting).all()})


@app.put("/api/settings")
def update_settings(payload: dict[str, Any], db: Session = Depends(get_db)):
    fields = ("shop_name", "currency_symbol", "address", "phone")
    for key in fields:
        payload_key = "currency" if key == "currency_symbol" else key
        if key in payload or payload_key in payload:
            value = str(payload[key] if key in payload else payload[payload_key]).strip()
            limits = {"shop_name": 120, "currency_symbol": 10, "address": 300, "phone": 50}
            if len(value) > limits[key]:
                bad(f"{key.replace('_', ' ').title()} is too long.", fields={payload_key: "Value is too long."})
            setting = db.query(Setting).filter_by(key=key).first()
            if setting:
                setting.value = value
            else:
                db.add(Setting(key=key, value=value))
    db.commit()
    return ok({setting.key: setting.value for setting in db.query(Setting).all()})


@app.post("/api/demo")
def load_demo(db: Session = Depends(get_db)):
    if db.query(Product).count():
        bad("Demo data can only be loaded into an empty database.", 409)
    categories = [Category(name=name) for name in ("Stationery", "Electronics", "Clothing", "Groceries", "Office", "Hardware")]
    db.add_all(categories)
    db.flush()
    suppliers = [
        Supplier(name="Metro Supplies"), Supplier(name="National Traders"),
        Supplier(name="Prime Wholesale"), Supplier(name="City Distributors"),
    ]
    db.add_all(suppliers)
    db.flush()
    products = []
    for i in range(18):
        products.append(Product(
            sku=f"SF-{i + 1:03}", name=f"Demo Product {i + 1}",
            category_id=categories[i % len(categories)].id,
            supplier_id=suppliers[i % len(suppliers)].id,
            unit="pieces", purchase_cost=1000 * (i + 1), selling_price=1500 * (i + 1),
            current_quantity=0, average_cost=0, minimum_stock=5,
        ))
    db.add_all(products)
    db.flush()
    demo_setting = db.query(Setting).filter_by(key="demo_data").first()
    if demo_setting:
        demo_setting.value = "true"
    else:
        db.add(Setting(key="demo_data", value="true"))
    for i, product in enumerate(products):
        opening = 20 + i
        add_movement(db, product, "STOCK_CORRECTION", opening, product.purchase_cost,
                     "opening", "Opening stock", "DEMO DATA")
        product.average_cost = product.purchase_cost
    db.flush()
    db.add(Setting(key="demo_manifest", value=demo_data_manifest(db)))
    db.commit()
    return ok({"created": True}, 201)


def demo_data_manifest(db: Session) -> str:
    models = {
        "categories": Category,
        "suppliers": Supplier,
        "products": Product,
        "stock_movements": StockMovement,
    }
    snapshot = {}
    for name, model in models.items():
        rows = db.execute(
            select(*model.__table__.columns).order_by(model.id)
        ).mappings()
        snapshot[name] = [dict(row) for row in rows]
    return json.dumps(snapshot, sort_keys=True, default=str)


@app.delete("/api/demo")
def reset_demo(db: Session = Depends(get_db)):
    demo_setting = db.query(Setting).filter_by(key="demo_data").first()
    if not demo_setting or demo_setting.value != "true":
        bad("Reset is only available for a demo database.", 409)
    if db.query(Purchase).count() or db.query(Sale).count():
        bad("Demo reset is not available after purchase or sale transactions are recorded.", 409)
    manifest = db.query(Setting).filter_by(key="demo_manifest").first()
    if not manifest:
        bad("Demo reset is unavailable because this demo dataset cannot be verified.", 409)
    if manifest.value != demo_data_manifest(db):
        bad("Demo reset is unavailable because records changed after demo data was loaded.", 409)
    for model in (SaleItem, Sale, PurchaseItem, Purchase, StockMovement, Product, Supplier, Category):
        db.query(model).delete(synchronize_session=False)
    demo_setting.value = "false"
    db.delete(manifest)
    db.commit()
    return ok({"deleted": True})


# Reports
@app.get("/api/reports")
def reports(type: str = "inventory", format: str | None = None,
            from_: str | None = Query(None, alias="from"), to: str | None = None,
            q: str = "", categoryId: int | None = None, supplierId: int | None = None,
            productId: int | None = None, movementType: str | None = None,
            db: Session = Depends(get_db)):
    validate_date_range(from_, to)
    report_types = ("inventory", "stock-in", "stock-out", "sales", "purchases", "low-stock", "product-movement", "movements", "profit")
    if type not in report_types:
        bad("Unknown report type.")
    if type == "inventory":
        query = db.query(Product)
        query = query.filter(Product.active.is_(True))
        if categoryId:
            query = query.filter(Product.category_id == categoryId)
        if supplierId:
            query = query.filter(Product.supplier_id == supplierId)
        if q:
            like = f"%{q}%"
            query = query.filter(or_(Product.name.ilike(like), Product.sku.ilike(like)))
        rows = [{
            "name": p.name, "sku": p.sku, "category": p.category.name if p.category else "Uncategorised",
            "currentQuantity": p.current_quantity, "unit": p.unit, "averageCost": p.average_cost,
            "sellingPrice": p.selling_price, "inventoryValue": p.current_quantity * p.average_cost,
            "supplierName": p.supplier.name if p.supplier else "", "status": "out" if p.current_quantity <= 0 else ("low" if p.current_quantity <= p.minimum_stock else "in"),
        } for p in query.order_by(Product.name).all()]
        total_units = sum(r["currentQuantity"] for r in rows)
        total_value = sum(r["inventoryValue"] for r in rows)
        totals = {
            "units": total_units,
            "value": total_value,
            "currentQuantity": total_units,
            "inventoryValue": total_value,
        }
        title = "Inventory report"
    elif type in ("stock-in", "stock-out", "product-movement", "movements"):
        query = db.query(StockMovement).join(Product).outerjoin(Supplier, Product.supplier_id == Supplier.id)
        if productId:
            query = query.filter(StockMovement.product_id == productId)
        if type == "stock-in":
            query = query.filter(StockMovement.quantity_change > 0)
        elif type == "stock-out":
            query = query.filter(StockMovement.quantity_change < 0)
        if movementType:
            query = query.filter(StockMovement.movement_type == movementType)
        if categoryId:
            query = query.filter(Product.category_id == categoryId)
        if supplierId:
            query = query.filter(Product.supplier_id == supplierId)
        if q:
            like = f"%{q}%"
            query = query.filter(or_(
                Product.name.ilike(like), Product.sku.ilike(like), Supplier.name.ilike(like),
                StockMovement.reference.ilike(like), StockMovement.notes.ilike(like),
            ))
        if from_:
            query = query.filter(StockMovement.created_at >= datetime.combine(iso_date(from_), datetime.min.time()))
        if to:
            query = query.filter(StockMovement.created_at <= datetime.combine(iso_date(to), datetime.max.time()))
        rows = [{
            "date": dt(m.created_at), "productName": m.product.name, "sku": m.product.sku,
            "supplierName": m.product.supplier.name if m.product.supplier else "",
            "quantity": abs(m.quantity_change), "unitCost": m.unit_cost, "totalCost": m.total_cost,
            "movementType": m.movement_type, "quantityChange": m.quantity_change,
            "quantityBefore": m.quantity_before, "quantityAfter": m.quantity_after,
            "reference": m.reference or "", "notes": m.notes or "",
        } for m in query.order_by(StockMovement.created_at.desc()).all()]
        total_cost = sum(r["totalCost"] for r in rows)
        totals = {
            "quantity": sum(r["quantity"] for r in rows),
            "cost": total_cost,
            "value": total_cost,
            "in": sum(r["quantityChange"] for r in rows if r["quantityChange"] > 0),
            "out": sum(-r["quantityChange"] for r in rows if r["quantityChange"] < 0),
            "totalCost": total_cost,
        }
        if type in ("stock-in", "stock-out"):
            totals["quantity"] = sum(r["quantity"] for r in rows)
        else:
            totals["quantityChange"] = sum(r["quantityChange"] for r in rows)
        title = "Stock movement ledger" if type in ("product-movement", "movements") else ("Stock-in report" if type == "stock-in" else "Stock-out report")
    elif type == "sales":
        query = db.query(Sale)
        if from_:
            query = query.filter(Sale.sale_date >= iso_date(from_))
        if to:
            query = query.filter(Sale.sale_date <= iso_date(to))
        if q:
            like = f"%{q}%"
            query = query.filter(or_(Sale.sale_reference.ilike(like), Sale.customer_name.ilike(like)))
        rows = [{
            "date": s.sale_date.isoformat(), "reference": s.sale_reference,
            "customerName": s.customer_name or "", "items": len(s.items),
            "units": sum(i.quantity for i in s.items), "revenue": s.total_revenue,
            "cost": s.total_cost, "profit": s.gross_profit,
        } for s in query.order_by(Sale.sale_date.desc()).all()]
        totals = {
            "units": sum(r["units"] for r in rows),
            "revenue": sum(r["revenue"] for r in rows),
            "cost": sum(r["cost"] for r in rows),
            "profit": sum(r["profit"] for r in rows),
        }
        title = "Sales report"
    elif type == "purchases":
        query = db.query(Purchase).outerjoin(Supplier, Purchase.supplier_id == Supplier.id)
        if supplierId:
            query = query.filter(Purchase.supplier_id == supplierId)
        if from_:
            query = query.filter(Purchase.purchase_date >= iso_date(from_))
        if to:
            query = query.filter(Purchase.purchase_date <= iso_date(to))
        if q:
            like = f"%{q}%"
            query = query.filter(or_(Purchase.purchase_reference.ilike(like), Supplier.name.ilike(like)))
        rows = [{
            "date": p.purchase_date.isoformat(), "supplierName": p.supplier.name if p.supplier else "",
            "reference": p.purchase_reference, "items": len(p.items),
            "units": sum(i.quantity for i in p.items), "totalCost": p.total_cost,
            "paymentStatus": p.payment_status,
        } for p in query.order_by(Purchase.purchase_date.desc()).all()]
        totals = {
            "units": sum(r["units"] for r in rows),
            "totalCost": sum(r["totalCost"] for r in rows),
        }
        title = "Purchase report"
    elif type == "low-stock":
        query = db.query(Product).outerjoin(Category, Product.category_id == Category.id).outerjoin(
            Supplier, Product.supplier_id == Supplier.id
        ).filter(Product.active.is_(True), Product.current_quantity <= Product.minimum_stock)
        if categoryId:
            query = query.filter(Product.category_id == categoryId)
        if supplierId:
            query = query.filter(Product.supplier_id == supplierId)
        if q:
            like = f"%{q}%"
            query = query.filter(or_(
                Product.name.ilike(like), Product.sku.ilike(like), Category.name.ilike(like),
                Supplier.name.ilike(like), Supplier.phone.ilike(like),
            ))
        rows = [{
            "name": p.name, "sku": p.sku, "category": p.category.name if p.category else "Uncategorised",
            "currentQuantity": p.current_quantity, "minimumStock": p.minimum_stock,
            "suggested": max(p.minimum_stock * 2 - p.current_quantity, 0), "unit": p.unit,
            "supplierName": p.supplier.name if p.supplier else "", "supplierPhone": p.supplier.phone if p.supplier else "",
            "status": "out" if p.current_quantity <= 0 else "low",
        } for p in query.order_by(Product.name).all()]
        totals = {
            "currentQuantity": sum(r["currentQuantity"] for r in rows),
            "suggested": sum(r["suggested"] for r in rows),
        }
        title = "Low-stock report"
    else:
        query = db.query(Sale)
        if from_:
            query = query.filter(Sale.sale_date >= iso_date(from_))
        if to:
            query = query.filter(Sale.sale_date <= iso_date(to))
        rows = [{
            "date": s.sale_date.isoformat(),
            "reference": s.sale_reference,
            "customerName": s.customer_name or "",
            "revenue": s.total_revenue,
            "cost": s.total_cost,
            "profit": s.gross_profit,
            "marginPercent": round((s.gross_profit * 100 / s.total_revenue) if s.total_revenue else 0, 2),
        } for s in query.order_by(Sale.sale_date.desc()).all()]
        totals = {
            "revenue": sum(r["revenue"] for r in rows),
            "cost": sum(r["cost"] for r in rows),
            "profit": sum(r["profit"] for r in rows),
        }
        purchase_query = db.query(Purchase)
        if from_:
            purchase_query = purchase_query.filter(Purchase.purchase_date >= iso_date(from_))
        if to:
            purchase_query = purchase_query.filter(Purchase.purchase_date <= iso_date(to))
        purchases = purchase_query.all()
        summary = {
            "revenue": totals["revenue"],
            "cogs": totals["cost"],
            "profit": totals["profit"],
            "salesCount": len(rows),
            "units": sum(sum(i.quantity for i in sale.items) for sale in query.all()),
            "purchaseCost": sum(p.total_cost for p in purchases),
            "purchaseCount": len(purchases),
        }
        title = "Profit analysis"

    if format == "csv":
        columns = REPORT_COLUMNS[type]
        total_labels = REPORT_TOTAL_LABELS[type]
        headers = [column["key"] for column in columns]
        output = io.StringIO()
        writer = csv.DictWriter(output, fieldnames=headers)
        writer.writeheader()
        for row in rows:
            csv_row = {}
            for key in headers:
                value = row.get(key)
                if key in CSV_MONEY_FIELDS and isinstance(value, int):
                    csv_row[key] = Decimal(value).scaleb(-2)
                else:
                    csv_row[key] = safe_csv_value(value)
            writer.writerow(csv_row)
        if rows and total_labels:
            total_row: dict[str, Any] = {key: "" for key in headers}
            total_row[headers[0]] = f"Total ({len(rows)} rows)"
            for total_label in total_labels:
                key = total_label["key"]
                value = totals.get(key)
                total_row[key] = Decimal(value).scaleb(-2) if total_label.get("money") else value
            writer.writerow(total_row)
        return StreamingResponse(iter([output.getvalue().encode("utf-8-sig")]),
                                 media_type="text/csv",
                                 headers={"Content-Disposition": f"attachment; filename=stockflow-{type}.csv"})
    product_data = None
    if type == "product-movement" and productId:
        product = db.get(Product, productId)
        if product:
            product_data = {
                "name": product.name, "sku": product.sku, "currentQuantity": product.current_quantity,
                "averageCost": product.average_cost, "inventoryValue": product.current_quantity * product.average_cost,
                "unit": product.unit,
            }
    return ok({
        "type": type,
        "title": title,
        "columns": REPORT_COLUMNS[type],
        "totalLabels": REPORT_TOTAL_LABELS[type],
        "rows": rows,
        "totals": totals,
        "summary": summary if type == "profit" else None,
        "product": product_data,
        "range": {"from": from_, "to": to},
        "generatedAt": datetime.now().astimezone().isoformat(),
    })
