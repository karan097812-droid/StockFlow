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
