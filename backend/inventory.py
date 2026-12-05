from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import update
from sqlalchemy.orm import Session

from .api_helpers import bad
from .models import Product, StockMovement


MAX_SQLITE_INTEGER = 9_223_372_036_854_775_807


def weighted_average_cost(before_quantity: int, before_cost: int, added_quantity: int, added_cost: int) -> int:
    denominator = before_quantity + added_quantity
    if denominator <= 0:
        return 0
    numerator = (before_quantity * before_cost) + (added_quantity * added_cost)
    return (numerator * 2 + denominator) // (denominator * 2)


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
