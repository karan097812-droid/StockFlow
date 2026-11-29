from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
from fastapi.testclient import TestClient

from backend.database import Base, get_db
from backend.main import app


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
