from __future__ import annotations

import csv
import io
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Any

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from sqlalchemy import or_
from sqlalchemy.orm import Session

from .api_helpers import bad, dt, iso_date, ok, validate_date_range
from .database import get_db
from .models import Category, Product, Purchase, Sale, StockMovement, Supplier


router = APIRouter()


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


@router.get("/api/dashboard")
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


# Reports
@router.get("/api/reports")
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
