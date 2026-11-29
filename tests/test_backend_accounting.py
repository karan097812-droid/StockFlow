from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
from fastapi.testclient import TestClient

from backend.database import Base, get_db
from backend.main import app
from backend.models import (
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


def make_client():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    TestingSession = sessionmaker(bind=engine, expire_on_commit=False)

    def override_get_db():
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    return TestClient(app), engine


def test_purchase_sale_and_signed_adjustment():
    client, engine = make_client()
    try:
        created_product = client.post("/api/products", json={
            "sku": "T-1",
            "name": "Test product",
            "purchaseCost": 100,
            "sellingPrice": 150,
            "minimumStock": 2,
            "openingQuantity": 100,
            "categoryId": None,
            "supplierId": None,
        })
        assert created_product.status_code == 201
        product_id = created_product.json()["data"]["id"]

        purchase = client.post("/api/purchases", json={
            "purchaseDate": "2026-11-28",
            "paymentStatus": "paid",
            "items": [{"productId": product_id, "quantity": 100, "unitCost": 200}],
        })
        assert purchase.status_code == 201

        stock = client.get("/api/sales?view=stock").json()["data"]["items"][0]
        assert stock["currentQuantity"] == 200
        assert stock["averageCost"] == 150

        sale = client.post("/api/sales", json={
            "saleDate": "2026-11-28",
            "items": [{"productId": product_id, "quantity": 10, "sellingPrice": 225}],
        })
        assert sale.status_code == 201
        assert sale.json()["data"]["totalCost"] == 1500
        assert sale.json()["data"]["grossProfit"] == 750

        damaged = client.post("/api/movements/adjust", json={
            "productId": product_id,
            "quantity": "-3",
            "reason": "Damaged",
            "notes": "",
        })
        assert damaged.status_code == 201
        assert damaged.json()["data"]["quantityAfter"] == 187
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_duplicate_purchase_line_is_rejected():
    client, engine = make_client()
    try:
        product = client.post("/api/products", json={
            "sku": "T-2",
            "name": "Duplicate test",
            "purchaseCost": 100,
            "sellingPrice": 150,
            "minimumStock": 0,
            "openingQuantity": 0,
        })
        product_id = product.json()["data"]["id"]
        response = client.post("/api/purchases", json={
            "purchaseDate": "2026-11-28",
            "items": [
                {"productId": product_id, "quantity": 2, "unitCost": 100},
                {"productId": product_id, "quantity": 3, "unitCost": 100},
            ],
        })
        assert response.status_code == 409
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_fractional_and_malformed_inputs_are_rejected():
    client, engine = make_client()
    try:
        product = client.post("/api/products", json={
            "sku": "FRACTION",
            "name": "Fraction test",
            "purchaseCost": 100,
            "sellingPrice": 150,
            "openingQuantity": 5,
        })
        assert product.status_code == 201
        product_id = product.json()["data"]["id"]

        purchase = client.post("/api/purchases", json={
            "purchaseDate": "2026-11-28",
            "items": [{"productId": product_id, "quantity": 1.5, "unitCost": 100}],
        })
        assert purchase.status_code == 400

        sale = client.post("/api/sales", json={
            "saleDate": "2026-11-28",
            "items": [{"productId": product_id, "quantity": 1.5}],
        })
        assert sale.status_code == 400

        malformed = client.post("/api/purchases", json={
            "purchaseDate": "2026-11-28",
            "items": ["not-a-line"],
        })
        assert malformed.status_code == 400
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_archived_supplier_cannot_be_used_for_purchase():
    client, engine = make_client()
    try:
        supplier = client.post("/api/suppliers", json={"name": "Archived supplier"})
        assert supplier.status_code == 201
        supplier_id = supplier.json()["data"]["id"]
        assert client.patch(f"/api/suppliers/{supplier_id}", json={"active": False}).status_code == 200

        product = client.post("/api/products", json={
            "sku": "ARCHIVED-SUPPLIER",
            "name": "Archived supplier test",
        })
        assert product.status_code == 201
        product_id = product.json()["data"]["id"]

        purchase = client.post("/api/purchases", json={
            "supplierId": supplier_id,
            "purchaseDate": "2026-11-28",
            "items": [{"productId": product_id, "quantity": 1, "unitCost": 100}],
        })
        assert purchase.status_code == 409
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_failed_sale_and_adjustment_leave_stock_unchanged():
    client, engine = make_client()
    try:
        product = client.post("/api/products", json={
            "sku": "ROLLBACK",
            "name": "Rollback test",
            "openingQuantity": 3,
        })
        assert product.status_code == 201
        product_id = product.json()["data"]["id"]

        oversell = client.post("/api/sales", json={
            "saleDate": "2026-11-28",
            "items": [{"productId": product_id, "quantity": 4}],
        })
        assert oversell.status_code == 400

        missing_reason = client.post("/api/movements/adjust", json={
            "productId": product_id,
            "quantity": "-1",
            "notes": "No reason selected",
        })
        assert missing_reason.status_code == 400

        state = client.get("/api/products").json()["data"]["items"][0]
        assert state["currentQuantity"] == 3
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_reversed_date_range_is_rejected_and_csv_is_formula_safe():
    client, engine = make_client()
    try:
        for path in (
            "/api/purchases?from=2026-11-30&to=2026-11-01",
            "/api/sales?from=2026-11-30&to=2026-11-01",
            "/api/dashboard?from=2026-11-30&to=2026-11-01",
            "/api/reports?type=sales&from=2026-11-30&to=2026-11-01",
        ):
            assert client.get(path).status_code == 400

        product = client.post("/api/products", json={
            "sku": "=FORMULA",
            "name": "=1+1",
        })
        assert product.status_code == 201
        csv_response = client.get("/api/reports?type=inventory&format=csv")
        assert csv_response.status_code == 200
        assert "'=1+1" in csv_response.text
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_positive_stock_correction_is_additive():
    client, engine = make_client()
    try:
        product = client.post("/api/products", json={
            "sku": "POS-CORRECTION",
            "name": "Positive correction",
            "openingQuantity": 5,
        })
        assert product.status_code == 201
        product_id = product.json()["data"]["id"]

        adjustment = client.post("/api/movements/adjust", json={
            "productId": product_id,
            "quantity": "3",
            "reason": "Stock count correction",
            "notes": "Physical recount",
        })
        assert adjustment.status_code == 201
        assert adjustment.json()["data"]["quantityAfter"] == 8

        reduction = client.post("/api/movements/adjust", json={
            "productId": product_id,
            "quantity": "-2",
            "reason": "Stock count correction",
            "notes": "Physical recount",
        })
        assert reduction.status_code == 201
        assert reduction.json()["data"]["quantityAfter"] == 6

        numeric_addition = client.post("/api/movements/adjust", json={
            "productId": product_id,
            "quantity": 2,
            "reason": "Stock count correction",
            "notes": "Numeric recount",
        })
        assert numeric_addition.status_code == 201
        assert numeric_addition.json()["data"]["quantityAfter"] == 8

        damage = client.post("/api/movements/adjust", json={
            "productId": product_id,
            "quantity": "2",
            "reason": "Damaged",
            "notes": "Broken units",
        })
        assert damage.status_code == 201
        assert damage.json()["data"]["quantityAfter"] == 6
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_adjustment_direction_signed_and_return_handling():
    client, engine = make_client()
    try:
        product = client.post("/api/products", json={
            "sku": "ADJUST-DIRECTION",
            "name": "Adjustment direction",
            "openingQuantity": 10,
        })
        assert product.status_code == 201
        product_id = product.json()["data"]["id"]

        out_string = client.post("/api/movements/adjust", json={
            "productId": product_id,
            "quantity": "5",
            "direction": "out",
            "reason": "Stock count correction",
        })
        assert out_string.status_code == 201
        assert out_string.json()["data"]["quantityAfter"] == 5

        out_number = client.post("/api/movements/adjust", json={
            "productId": product_id,
            "quantity": 5,
            "direction": "out",
            "reason": "Stock count correction",
        })
        assert out_number.status_code == 201
        assert out_number.json()["data"]["quantityAfter"] == 0

        in_string = client.post("/api/movements/adjust", json={
            "productId": product_id,
            "quantity": "5",
            "direction": "in",
            "reason": "Stock count correction",
        })
        assert in_string.status_code == 201
        assert in_string.json()["data"]["quantityAfter"] == 5

        negative_signed = client.post("/api/movements/adjust", json={
            "productId": product_id,
            "quantity": "-2",
            "reason": "Stock count correction",
        })
        assert negative_signed.status_code == 201
        assert negative_signed.json()["data"]["quantityAfter"] == 3

        positive_signed = client.post("/api/movements/adjust", json={
            "productId": product_id,
            "quantity": "+2",
            "reason": "Stock count correction",
        })
        assert positive_signed.status_code == 201
        assert positive_signed.json()["data"]["quantityAfter"] == 5

        customer_return = client.post("/api/movements/adjust", json={
            "productId": product_id,
            "quantity": "3",
            "movementType": "CUSTOMER_RETURN",
            "reason": "Customer return",
        })
        assert customer_return.status_code == 201
        assert customer_return.json()["data"]["quantityAfter"] == 8

        supplier_return = client.post("/api/movements/adjust", json={
            "productId": product_id,
            "quantity": "2",
            "movementType": "RETURN_TO_SUPPLIER",
            "reason": "Return to supplier",
        })
        assert supplier_return.status_code == 201
        assert supplier_return.json()["data"]["quantityAfter"] == 6

        fractional = client.post("/api/movements/adjust", json={
            "productId": product_id,
            "quantity": 1.5,
            "direction": "out",
            "reason": "Stock count correction",
        })
        assert fractional.status_code == 400

        too_much = client.post("/api/movements/adjust", json={
            "productId": product_id,
            "quantity": "100",
            "direction": "out",
            "reason": "Stock count correction",
        })
        assert too_much.status_code == 400

        invalid_direction = client.post("/api/movements/adjust", json={
            "productId": product_id,
            "quantity": "1",
            "direction": "sideways",
            "reason": "Stock count correction",
        })
        assert invalid_direction.status_code == 400

        invalid_movement = client.post("/api/movements/adjust", json={
            "productId": product_id,
            "quantity": "1",
            "movementType": "PURCHASE",
            "reason": "Stock count correction",
        })
        assert invalid_movement.status_code == 400

        state = client.get(f"/api/products/{product_id}").json()["data"]["product"]
        assert state["currentQuantity"] == 6
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_explicit_signed_correction_takes_precedence_over_direction():
    client, engine = make_client()
    try:
        product = client.post("/api/products", json={
            "sku": "SIGNED-DIRECTION-PRECEDENCE",
            "name": "Signed direction precedence",
            "openingQuantity": 10,
        })
        assert product.status_code == 201
        product_id = product.json()["data"]["id"]

        signed_out = client.post("/api/movements/adjust", json={
            "productId": product_id,
            "quantity": "-5",
            "direction": "in",
            "reason": "Stock count correction",
        })
        assert signed_out.status_code == 201
        assert signed_out.json()["data"]["quantityAfter"] == 5

        signed_in = client.post("/api/movements/adjust", json={
            "productId": product_id,
            "quantity": "+5",
            "direction": "out",
            "reason": "Stock count correction",
        })
        assert signed_in.status_code == 201
        assert signed_in.json()["data"]["quantityAfter"] == 10

        movements = client.get(f"/api/movements?productId={product_id}").json()["data"]["items"]
        assert [movement["quantityChange"] for movement in movements] == [5, -5, 10]
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_inventory_report_excludes_archived_products():
    client, engine = make_client()
    try:
        active = client.post("/api/products", json={
            "sku": "ACTIVE-VALUE",
            "name": "Active value",
            "purchaseCost": 100,
            "openingQuantity": 10,
        })
        assert active.status_code == 201
        active_id = active.json()["data"]["id"]

        archived = client.post("/api/products", json={
            "sku": "ARCHIVED-VALUE",
            "name": "Archived value",
            "purchaseCost": 500,
            "openingQuantity": 4,
        })
        assert archived.status_code == 201
        archived_id = archived.json()["data"]["id"]
        assert client.patch(f"/api/products/{archived_id}", json={"active": False}).status_code == 200

        report = client.get("/api/reports?type=inventory").json()["data"]
        ids = {row["sku"] for row in report["rows"]}
        assert "ACTIVE-VALUE" in ids
        assert "ARCHIVED-VALUE" not in ids
        assert report["totals"]["units"] == 10
        assert report["totals"]["value"] == 1000
        assert active_id != archived_id
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_demo_reset_rejects_database_with_transactions():
    client, engine = make_client()
    try:
        load = client.post("/api/demo", json={})
        assert load.status_code == 201
        setting = client.get("/api/settings").json()["data"]
        assert setting["demo_data"] == "true"

        product = client.get("/api/products").json()["data"]["items"][0]
        purchase = client.post("/api/purchases", json={
            "purchaseDate": "2026-11-28",
            "items": [{"productId": product["id"], "quantity": 1, "unitCost": 100}],
        })
        assert purchase.status_code == 201

        reset = client.delete("/api/demo")
        assert reset.status_code == 409
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_demo_load_creates_missing_setting_and_does_not_duplicate_on_repeat():
    client, engine = make_client()
    try:
        session = sessionmaker(bind=engine, expire_on_commit=False)()
        try:
            assert session.query(Setting).filter_by(key="demo_data").count() == 0
        finally:
            session.close()

        first = client.post("/api/demo", json={})
        assert first.status_code == 201

        session = sessionmaker(bind=engine, expire_on_commit=False)()
        try:
            setting = session.query(Setting).filter_by(key="demo_data").one()
            assert setting.value == "true"
            assert session.query(Category).count() == 6
            assert session.query(Supplier).count() == 4
            assert session.query(Product).count() == 18
            assert session.query(StockMovement).count() == 18
        finally:
            session.close()

        second = client.post("/api/demo", json={})
        assert second.status_code == 409

        session = sessionmaker(bind=engine, expire_on_commit=False)()
        try:
            assert session.query(Setting).filter_by(key="demo_data").count() == 1
            assert session.query(Category).count() == 6
            assert session.query(Supplier).count() == 4
            assert session.query(Product).count() == 18
            assert session.query(StockMovement).count() == 18
        finally:
            session.close()
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_purchase_multiplication_overflow_rolls_back():
    client, engine = make_client()
    try:
        product = client.post("/api/products", json={
            "sku": "PURCHASE-MULT-OVERFLOW",
            "name": "Purchase multiplication overflow",
            "openingQuantity": 0,
        })
        assert product.status_code == 201
        product_id = product.json()["data"]["id"]
        high_cost = 5_000_000_000_000_000_000

        response = client.post("/api/purchases", json={
            "purchaseDate": "2026-11-28",
            "items": [{"productId": product_id, "quantity": 2, "unitCost": high_cost}],
        })
        assert response.status_code == 400

        session = sessionmaker(bind=engine, expire_on_commit=False)()
        try:
            stored = session.get(Product, product_id)
            assert stored.current_quantity == 0
            assert session.query(Purchase).count() == 0
            assert session.query(PurchaseItem).count() == 0
            assert session.query(StockMovement).count() == 0
        finally:
            session.close()
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_opening_stock_movement_overflow_rolls_back():
    client, engine = make_client()
    try:
        response = client.post("/api/products", json={
            "sku": "OPENING-MULT-OVERFLOW",
            "name": "Opening movement overflow",
            "purchaseCost": 2_000_000_000_000_000_000,
            "openingQuantity": 10,
        })
        assert response.status_code == 400

        session = sessionmaker(bind=engine, expire_on_commit=False)()
        try:
            assert session.query(Product).count() == 0
            assert session.query(StockMovement).count() == 0
        finally:
            session.close()
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_sale_multiplication_overflow_rolls_back():
    client, engine = make_client()
    try:
        product = client.post("/api/products", json={
            "sku": "SALE-MULT-OVERFLOW",
            "name": "Sale multiplication overflow",
            "openingQuantity": 10,
            "purchaseCost": 100,
        })
        assert product.status_code == 201
        product_id = product.json()["data"]["id"]
        high_price = 5_000_000_000_000_000_000

        response = client.post("/api/sales", json={
            "saleDate": "2026-11-28",
            "items": [{"productId": product_id, "quantity": 2, "sellingPrice": high_price}],
        })
        assert response.status_code == 400

        session = sessionmaker(bind=engine, expire_on_commit=False)()
        try:
            stored = session.get(Product, product_id)
            assert stored.current_quantity == 10
            assert session.query(Sale).count() == 0
            assert session.query(SaleItem).count() == 0
            assert session.query(StockMovement).count() == 1
        finally:
            session.close()
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_purchase_aggregation_overflow_rolls_back():
    client, engine = make_client()
    try:
        first = client.post("/api/products", json={"sku": "BUY-SUM-1", "name": "Buy sum 1"})
        second = client.post("/api/products", json={"sku": "BUY-SUM-2", "name": "Buy sum 2"})
        assert first.status_code == 201
        assert second.status_code == 201
        high_cost = 5_000_000_000_000_000_000

        response = client.post("/api/purchases", json={
            "purchaseDate": "2026-11-28",
            "items": [
                {"productId": first.json()["data"]["id"], "quantity": 1, "unitCost": high_cost},
                {"productId": second.json()["data"]["id"], "quantity": 1, "unitCost": high_cost},
            ],
        })
        assert response.status_code == 400

        session = sessionmaker(bind=engine, expire_on_commit=False)()
        try:
            assert session.query(Purchase).count() == 0
            assert session.query(PurchaseItem).count() == 0
            assert session.query(StockMovement).count() == 0
            assert all(p.current_quantity == 0 for p in session.query(Product).all())
        finally:
            session.close()
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_sale_aggregation_overflow_rolls_back():
    client, engine = make_client()
    try:
        first = client.post("/api/products", json={"sku": "SALE-SUM-1", "name": "Sale sum 1", "openingQuantity": 10})
        second = client.post("/api/products", json={"sku": "SALE-SUM-2", "name": "Sale sum 2", "openingQuantity": 10})
        assert first.status_code == 201
        assert second.status_code == 201
        high_price = 5_000_000_000_000_000_000

        response = client.post("/api/sales", json={
            "saleDate": "2026-11-28",
            "items": [
                {"productId": first.json()["data"]["id"], "quantity": 1, "sellingPrice": high_price},
                {"productId": second.json()["data"]["id"], "quantity": 1, "sellingPrice": high_price},
            ],
        })
        assert response.status_code == 400

        session = sessionmaker(bind=engine, expire_on_commit=False)()
        try:
            assert session.query(Sale).count() == 0
            assert session.query(SaleItem).count() == 0
            assert all(p.current_quantity == 10 for p in session.query(Product).all())
            assert session.query(StockMovement).count() == 2
        finally:
            session.close()
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_sale_profit_remains_exact_without_overflow():
    client, engine = make_client()
    try:
        product = client.post("/api/products", json={
            "sku": "PROFIT-BOUNDARY",
            "name": "Profit boundary",
            "purchaseCost": 2_000_000_000_000_000_000,
            "openingQuantity": 1,
        })
        assert product.status_code == 201
        product_id = product.json()["data"]["id"]
        selling_price = 5_000_000_000_000_000_000

        response = client.post("/api/sales", json={
            "saleDate": "2026-11-28",
            "items": [{"productId": product_id, "quantity": 1, "sellingPrice": selling_price}],
        })
        assert response.status_code == 201
        assert response.json()["data"]["totalRevenue"] == 5_000_000_000_000_000_000
        assert response.json()["data"]["totalCost"] == 2_000_000_000_000_000_000
        assert response.json()["data"]["grossProfit"] == 3_000_000_000_000_000_000

        session = sessionmaker(bind=engine, expire_on_commit=False)()
        try:
            stored = session.get(Product, product_id)
            assert stored.current_quantity == 0
            assert session.query(Sale).count() == 1
            assert session.query(SaleItem).count() == 1
        finally:
            session.close()
    finally:
        app.dependency_overrides.clear()
        engine.dispose()
