import csv
import io
from datetime import date, datetime, time, timedelta, timezone

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine, select
from sqlalchemy.engine import URL
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
from fastapi.testclient import TestClient

from backend.database import Base, get_db
from backend.inventory import add_movement, weighted_average_cost
from backend.main import MAX_BODY_BYTES, app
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


def test_chunked_request_body_obeys_size_limit():
    client, engine = make_client()
    try:
        small_body = client.put(
            "/api/settings",
            content=iter([b'{"currency_symbol":', b'"USD"}']),
            headers={"content-type": "application/json"},
        )
        assert small_body.status_code == 200

        oversized_payload = b'{"address":"' + b"x" * MAX_BODY_BYTES + b'"}'
        oversized_body = client.put(
            "/api/settings",
            content=iter([oversized_payload[:MAX_BODY_BYTES], oversized_payload[MAX_BODY_BYTES:]]),
            headers={"content-type": "application/json"},
        )
        assert oversized_body.status_code == 413
        assert oversized_body.json()["error"] == "Request body is too large."
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_purchase_sale_and_signed_adjustment():
    client, engine = make_client()
    try:
        created_product = client.post("/api/products", json={
            "sku": "T-1",
            "name": "Test product",
            "purchaseCost": "1.00",
            "sellingPrice": "1.50",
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
            "items": [{"productId": product_id, "quantity": 100, "unitCost": "2.00"}],
        })
        assert purchase.status_code == 201

        stock = client.get("/api/sales?view=stock").json()["data"]["items"][0]
        assert stock["currentQuantity"] == 200
        assert stock["averageCost"] == 150

        sale = client.post("/api/sales", json={
            "saleDate": "2026-11-28",
            "items": [{"productId": product_id, "quantity": 10, "sellingPrice": "2.25"}],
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


def test_add_movement_rejects_stale_quantity_update(tmp_path):
    database_path = tmp_path / "movement-conflict.sqlite"
    engine = create_engine(URL.create("sqlite", database=str(database_path)))
    TestingSession = sessionmaker(bind=engine, expire_on_commit=False)
    try:
        Base.metadata.create_all(engine)
        with TestingSession.begin() as seed_session:
            product = Product(
                sku="STALE-MOVEMENT",
                name="Stale movement",
                current_quantity=10,
                average_cost=100,
            )
            seed_session.add(product)
        product_id = product.id

        stale_session = TestingSession()
        winning_session = TestingSession()
        try:
            stale_product = stale_session.get(Product, product_id)
            winning_product = winning_session.get(Product, product_id)
            assert stale_session is not winning_session
            assert not isinstance(engine.pool, StaticPool)
            stale_connection = stale_session.connection().connection.driver_connection
            winning_connection = winning_session.connection().connection.driver_connection
            assert stale_connection is not winning_connection
            assert stale_product.current_quantity == 10

            add_movement(winning_session, winning_product, "ADJUSTMENT", 5, 100)
            winning_session.commit()
            assert winning_session.get(Product, product_id).current_quantity == 15

            with pytest.raises(HTTPException) as error:
                add_movement(stale_session, stale_product, "ADJUSTMENT", 3, 100)
            assert error.value.status_code == 409

            with TestingSession() as verification_session:
                stored_product = verification_session.get(Product, product_id)
                movements = verification_session.scalars(select(StockMovement)).all()
                assert stored_product.current_quantity == 15
                assert len(movements) == 1
                assert movements[0].quantity_change == 5
                assert movements[0].quantity_before == 10
                assert movements[0].quantity_after == 15
        finally:
            stale_session.close()
            winning_session.close()
    finally:
        engine.dispose()


def test_weighted_average_cost_rounds_exact_half_paisa_up():
    numerator = (1 * 100) + (1 * 101)
    denominator = 1 + 1
    assert numerator % denominator == 1
    assert weighted_average_cost(1, 100, 1, 101) == 101


def test_sale_cost_of_goods_sold_stays_frozen_after_later_purchase():
    client, engine = make_client()
    try:
        created_product = client.post("/api/products", json={
            "sku": "FROZEN-COGS",
            "name": "Frozen COGS",
            "purchaseCost": "2.00",
            "sellingPrice": "5.00",
            "openingQuantity": 10,
        })
        assert created_product.status_code == 201
        product_id = created_product.json()["data"]["id"]
        initial_product = client.get(f"/api/products/{product_id}").json()["data"]["product"]
        assert initial_product["averageCost"] == 200

        sale = client.post("/api/sales", json={
            "saleDate": "2026-11-28",
            "items": [{"productId": product_id, "quantity": 2, "sellingPrice": "5.00"}],
        })
        assert sale.status_code == 201
        sale_id = sale.json()["data"]["id"]
        original_sale = client.get(f"/api/sales/{sale_id}")
        assert original_sale.status_code == 200
        original_data = original_sale.json()["data"]
        original_item = original_data["items"][0]
        original_values = {
            "unitCostAtSale": original_item["unitCostAtSale"],
            "lineCost": original_item["lineCost"],
            "lineProfit": original_item["lineProfit"],
            "totalCost": original_data["totalCost"],
            "grossProfit": original_data["grossProfit"],
        }
        assert original_values == {
            "unitCostAtSale": 200,
            "lineCost": 400,
            "lineProfit": 600,
            "totalCost": 400,
            "grossProfit": 600,
        }

        purchase = client.post("/api/purchases", json={
            "purchaseDate": "2026-11-29",
            "items": [{"productId": product_id, "quantity": 10, "unitCost": "8.00"}],
        })
        assert purchase.status_code == 201
        current_product = client.get(f"/api/products/{product_id}").json()["data"]["product"]
        assert current_product["averageCost"] == 533
        assert current_product["averageCost"] != original_values["unitCostAtSale"]

        retrieved_sale = client.get(f"/api/sales/{sale_id}")
        assert retrieved_sale.status_code == 200
        retrieved_data = retrieved_sale.json()["data"]
        retrieved_item = retrieved_data["items"][0]
        assert {
            "unitCostAtSale": retrieved_item["unitCostAtSale"],
            "lineCost": retrieved_item["lineCost"],
            "lineProfit": retrieved_item["lineProfit"],
            "totalCost": retrieved_data["totalCost"],
            "grossProfit": retrieved_data["grossProfit"],
        } == original_values
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_duplicate_purchase_line_is_rejected():
    client, engine = make_client()
    try:
        product = client.post("/api/products", json={
            "sku": "T-2",
            "name": "Duplicate test",
            "purchaseCost": "1.00",
            "sellingPrice": "1.50",
            "minimumStock": 0,
            "openingQuantity": 0,
        })
        product_id = product.json()["data"]["id"]
        response = client.post("/api/purchases", json={
            "purchaseDate": "2026-11-28",
            "items": [
                {"productId": product_id, "quantity": 2, "unitCost": "1.00"},
                {"productId": product_id, "quantity": 3, "unitCost": "1.00"},
            ],
        })
        assert response.status_code == 409
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_purchase_detail_returns_unique_persisted_item_ids():
    client, engine = make_client()
    try:
        products = []
        for index in range(2):
            product = client.post("/api/products", json={
                "sku": f"PURCHASE-ITEM-ID-{index}",
                "name": f"Purchase item ID {index}",
            })
            assert product.status_code == 201
            products.append(product.json()["data"]["id"])

        purchase = client.post("/api/purchases", json={
            "purchaseDate": "2026-11-28",
            "items": [
                {"productId": product_id, "quantity": 1, "unitCost": "1.00"}
                for product_id in products
            ],
        })
        assert purchase.status_code == 201

        detail = client.get(f"/api/purchases/{purchase.json()['data']['id']}")
        assert detail.status_code == 200
        item_ids = [item["id"] for item in detail.json()["data"]["items"]]
        assert len(item_ids) == 2
        assert all(isinstance(item_id, int) for item_id in item_ids)
        assert len(set(item_ids)) == len(item_ids)
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_fractional_and_malformed_inputs_are_rejected():
    client, engine = make_client()
    try:
        product = client.post("/api/products", json={
            "sku": "FRACTION",
            "name": "Fraction test",
            "purchaseCost": "1.00",
            "sellingPrice": "1.50",
            "openingQuantity": 5,
        })
        assert product.status_code == 201
        product_id = product.json()["data"]["id"]

        purchase = client.post("/api/purchases", json={
            "purchaseDate": "2026-11-28",
            "items": [{"productId": product_id, "quantity": 1.5, "unitCost": "1.00"}],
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
            "items": [{"productId": product_id, "quantity": 1, "unitCost": "1.00"}],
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
            "purchaseCost": "1.00",
            "openingQuantity": 10,
        })
        assert active.status_code == 201
        active_id = active.json()["data"]["id"]

        archived = client.post("/api/products", json={
            "sku": "ARCHIVED-VALUE",
            "name": "Archived value",
            "purchaseCost": "5.00",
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
            "items": [{"productId": product["id"], "quantity": 1, "unitCost": "1.00"}],
        })
        assert purchase.status_code == 201

        reset = client.delete("/api/demo")
        assert reset.status_code == 409
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_demo_reset_refuses_to_delete_user_added_product():
    client, engine = make_client()
    try:
        assert client.post("/api/demo", json={}).status_code == 201
        custom = client.post("/api/products", json={
            "sku": "USER-OWNED-PRODUCT",
            "name": "User-owned product",
        })
        assert custom.status_code == 201

        reset = client.delete("/api/demo")
        assert reset.status_code == 409

        session = sessionmaker(bind=engine, expire_on_commit=False)()
        try:
            assert session.query(Product).filter_by(sku="USER-OWNED-PRODUCT").count() == 1
            assert session.query(Product).count() == 19
            assert session.query(StockMovement).count() == 18
        finally:
            session.close()
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_demo_reset_refuses_to_delete_user_stock_adjustment():
    client, engine = make_client()
    try:
        assert client.post("/api/demo", json={}).status_code == 201
        product = client.get("/api/products?pageSize=1").json()["data"]["items"][0]
        adjustment = client.post("/api/movements/adjust", json={
            "productId": product["id"],
            "quantity": "1",
            "reason": "Stock count correction",
        })
        assert adjustment.status_code == 201

        reset = client.delete("/api/demo")
        assert reset.status_code == 409

        session = sessionmaker(bind=engine, expire_on_commit=False)()
        try:
            assert session.query(Product).count() == 18
            assert session.query(StockMovement).count() == 19
            adjusted_product = session.get(Product, product["id"])
            assert adjusted_product is not None
            assert adjusted_product.current_quantity == product["currentQuantity"] + 1
        finally:
            session.close()
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_demo_reset_refuses_unverifiable_demo_dataset():
    client, engine = make_client()
    try:
        assert client.post("/api/demo", json={}).status_code == 201
        session = sessionmaker(bind=engine, expire_on_commit=False)()
        try:
            session.query(Setting).filter_by(key="demo_manifest").delete()
            session.commit()
        finally:
            session.close()

        reset = client.delete("/api/demo")
        assert reset.status_code == 409
        assert "cannot be verified" in reset.json()["error"]

        session = sessionmaker(bind=engine, expire_on_commit=False)()
        try:
            assert session.query(Product).count() == 18
            assert session.query(StockMovement).count() == 18
        finally:
            session.close()
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_demo_reset_succeeds_when_seeded_data_is_unchanged():
    client, engine = make_client()
    try:
        assert client.post("/api/demo", json={}).status_code == 201

        reset = client.delete("/api/demo")
        assert reset.status_code == 200
        assert client.get("/api/settings").json()["data"]["demo_data"] == "false"

        session = sessionmaker(bind=engine, expire_on_commit=False)()
        try:
            assert session.query(Category).count() == 0
            assert session.query(Supplier).count() == 0
            assert session.query(Product).count() == 0
            assert session.query(StockMovement).count() == 0
            assert session.query(Setting).filter_by(key="demo_manifest").count() == 0
        finally:
            session.close()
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


@pytest.mark.parametrize("catalog_record", ["category", "supplier", "product"])
def test_demo_load_rejects_nonempty_catalog_without_changes(catalog_record):
    client, engine = make_client()
    models = (Category, Supplier, Product, Purchase, PurchaseItem, Sale, SaleItem, StockMovement, Setting)
    try:
        session = sessionmaker(bind=engine, expire_on_commit=False)()
        try:
            if catalog_record == "category":
                session.add(Category(name="Stationery", description="Existing category"))
            elif catalog_record == "supplier":
                session.add(Supplier(name="Existing supplier", notes="Keep this supplier"))
            else:
                session.add(Product(sku="EXISTING-PRODUCT", name="Existing product"))
            session.commit()
        finally:
            session.close()

        def database_snapshot():
            snapshot_session = sessionmaker(bind=engine, expire_on_commit=False)()
            try:
                return {
                    model.__tablename__: [
                        tuple(row)
                        for row in snapshot_session.execute(
                            select(*model.__table__.columns).order_by(*model.__table__.primary_key.columns)
                        )
                    ]
                    for model in models
                }
            finally:
                snapshot_session.close()

        before = database_snapshot()
        response = client.post("/api/demo", json={})

        assert response.status_code == 409
        assert response.json() == {
            "ok": False,
            "error": "Demo data can only be loaded into an empty database.",
        }
        assert database_snapshot() == before
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_demo_load_allows_existing_application_settings():
    client, engine = make_client()
    try:
        session = sessionmaker(bind=engine, expire_on_commit=False)()
        try:
            session.add_all([
                Setting(key="shop_name", value="Existing shop"),
                Setting(key="phone", value="555-0100"),
            ])
            session.commit()
        finally:
            session.close()

        response = client.post("/api/demo", json={})

        assert response.status_code == 201
        assert response.json() == {"ok": True, "data": {"created": True}}
        settings = client.get("/api/settings").json()["data"]
        assert settings["shop_name"] == "Existing shop"
        assert settings["phone"] == "555-0100"

        session = sessionmaker(bind=engine, expire_on_commit=False)()
        try:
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
        high_cost = "50000000000000000"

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
            "purchaseCost": "20000000000000000",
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
            "purchaseCost": "1.00",
        })
        assert product.status_code == 201
        product_id = product.json()["data"]["id"]
        high_price = "50000000000000000"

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
        high_cost = "50000000000000000"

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
        high_price = "50000000000000000"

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
            "purchaseCost": "20000000000000000",
            "openingQuantity": 1,
        })
        assert product.status_code == 201
        product_id = product.json()["data"]["id"]
        selling_price = "50000000000000000"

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


def test_decimal_prices_preserve_exact_minor_units_through_purchase_sale_and_exports():
    client, engine = make_client()
    try:
        created = client.post("/api/products", json={
            "sku": "DECIMAL-MONEY",
            "name": "Decimal money",
            "purchaseCost": "12.34",
            "sellingPrice": 62.22,
            "openingQuantity": 3,
        })
        assert created.status_code == 201
        product_id = created.json()["data"]["id"]
        details = client.get(f"/api/products/{product_id}").json()["data"]["product"]
        assert details["purchaseCost"] == 1234
        assert details["sellingPrice"] == 6222
        assert details["averageCost"] == 1234

        purchase = client.post("/api/purchases", json={
            "purchaseDate": "2026-11-28",
            "items": [{"productId": product_id, "quantity": 2, "unitCost": "10.10"}],
        })
        assert purchase.status_code == 201
        assert purchase.json()["data"]["totalCost"] == 2020

        stock = client.get("/api/sales?view=stock").json()["data"]["items"][0]
        assert stock["averageCost"] == 1144

        sale = client.post("/api/sales", json={
            "saleDate": "2026-11-28",
            "items": [{"productId": product_id, "quantity": 2, "sellingPrice": "62.22"}],
        })
        assert sale.status_code == 201
        sale_data = sale.json()["data"]
        assert sale_data["totalRevenue"] == 12444
        assert sale_data["totalCost"] == 2288
        assert sale_data["grossProfit"] == 10156
        sale_detail = client.get(f"/api/sales/{sale_data['id']}").json()["data"]
        assert sale_detail["items"][0]["sellingPrice"] == 6222
        assert sale_detail["items"][0]["lineProfit"] == 10156

        purchase_csv = client.get("/api/reports?type=purchases&format=csv")
        purchase_rows = list(csv.DictReader(io.StringIO(purchase_csv.content.decode("utf-8-sig"))))
        assert purchase_rows[0]["totalCost"] == "20.20"

        sales_csv = client.get("/api/reports?type=sales&format=csv")
        sales_rows = list(csv.DictReader(io.StringIO(sales_csv.content.decode("utf-8-sig"))))
        assert sales_rows[0]["revenue"] == "124.44"
        assert sales_rows[0]["cost"] == "22.88"
        assert sales_rows[0]["profit"] == "101.56"

        report_csv = client.get("/api/reports?type=inventory&format=csv")
        inventory_rows = list(csv.DictReader(io.StringIO(report_csv.content.decode("utf-8-sig"))))
        assert inventory_rows[0]["inventoryValue"] == "34.32"
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_amounts_over_two_decimal_places_are_rejected_without_partial_transactions():
    client, engine = make_client()
    try:
        invalid_product = client.post("/api/products", json={
            "sku": "INVALID-PRECISION",
            "name": "Invalid precision",
            "purchaseCost": "1.001",
            "sellingPrice": "62.221",
        })
        assert invalid_product.status_code == 400

        created = client.post("/api/products", json={
            "sku": "PRECISION-ROLLBACK",
            "name": "Precision rollback",
            "purchaseCost": "1.00",
            "sellingPrice": "2.00",
            "openingQuantity": 4,
        })
        assert created.status_code == 201
        product_id = created.json()["data"]["id"]

        purchase = client.post("/api/purchases", json={
            "purchaseDate": "2026-11-28",
            "items": [{"productId": product_id, "quantity": 2, "unitCost": "1.001"}],
        })
        assert purchase.status_code == 400

        sale = client.post("/api/sales", json={
            "saleDate": "2026-11-28",
            "items": [{"productId": product_id, "quantity": 2, "sellingPrice": "2.001"}],
        })
        assert sale.status_code == 400

        session = sessionmaker(bind=engine, expire_on_commit=False)()
        try:
            stored = session.get(Product, product_id)
            assert stored.current_quantity == 4
            assert stored.average_cost == 100
            assert session.query(Purchase).count() == 0
            assert session.query(PurchaseItem).count() == 0
            assert session.query(Sale).count() == 0
            assert session.query(SaleItem).count() == 0
            assert session.query(StockMovement).count() == 1
        finally:
            session.close()
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_reports_return_renderable_data_with_filters_totals_and_matching_csv():
    client, engine = make_client()
    try:
        category = client.post("/api/categories", json={"name": "Report category"})
        supplier = client.post("/api/suppliers", json={"name": "Report supplier", "phone": "123456789"})
        assert category.status_code == 201
        assert supplier.status_code == 201
        category_id = category.json()["data"]["id"]
        supplier_id = supplier.json()["data"]["id"]

        product = client.post("/api/products", json={
            "sku": "REPORT-ITEM",
            "name": "Report item",
            "categoryId": category_id,
            "supplierId": supplier_id,
            "purchaseCost": "1.25",
            "sellingPrice": "3.25",
            "minimumStock": 10,
            "openingQuantity": 4,
        })
        assert product.status_code == 201
        product_id = product.json()["data"]["id"]

        old_purchase = client.post("/api/purchases", json={
            "purchaseDate": "2026-11-27",
            "reference": "PO-REPORT-OLD",
            "supplierId": supplier_id,
            "items": [{"productId": product_id, "quantity": 1, "unitCost": "2.00"}],
        })
        current_purchase = client.post("/api/purchases", json={
            "purchaseDate": "2026-11-28",
            "reference": "PO-REPORT-CURRENT",
            "supplierId": supplier_id,
            "items": [{"productId": product_id, "quantity": 2, "unitCost": "1.50"}],
        })
        assert old_purchase.status_code == current_purchase.status_code == 201

        old_sale = client.post("/api/sales", json={
            "saleDate": "2026-11-27",
            "reference": "SALE-REPORT-OLD",
            "customerName": "Report customer",
            "items": [{"productId": product_id, "quantity": 1, "sellingPrice": "3.25"}],
        })
        current_sale = client.post("/api/sales", json={
            "saleDate": "2026-11-28",
            "reference": "SALE-REPORT-CURRENT",
            "customerName": "Report customer",
            "items": [{"productId": product_id, "quantity": 1, "sellingPrice": "3.25"}],
        })
        assert old_sale.status_code == current_sale.status_code == 201

        session = sessionmaker(bind=engine, expire_on_commit=False)()
        try:
            session.query(StockMovement).update({
                StockMovement.created_at: datetime(2026, 11, 28, 12, 0, 0),
            })
            for purchase_response in (old_purchase,):
                session.query(StockMovement).filter_by(
                    reference_type="purchase", reference_id=purchase_response.json()["data"]["id"],
                ).update({StockMovement.created_at: datetime(2026, 11, 27, 12, 0, 0)})
            session.query(StockMovement).filter_by(
                reference_type="sale", reference_id=old_sale.json()["data"]["id"],
            ).update({StockMovement.created_at: datetime(2026, 11, 27, 12, 0, 0)})
            session.commit()
        finally:
            session.close()

        report_types = (
            "inventory", "stock-in", "stock-out", "sales", "purchases",
            "low-stock", "product-movement", "profit", "movements",
        )
        reports = {}
        for report_type in report_types:
            params = {"type": report_type}
            if report_type == "product-movement":
                params["productId"] = str(product_id)
            response = client.get("/api/reports", params=params)
            assert response.status_code == 200
            report = response.json()["data"]
            reports[report_type] = report
            assert report["type"] == report_type
            assert report["columns"]
            assert report["generatedAt"]
            assert set(report["range"]) == {"from", "to"}
            assert all(column["key"] in report["rows"][0] for column in report["columns"])
            assert all(label["key"] in report["totals"] for label in report["totalLabels"])

            csv_response = client.get("/api/reports", params={**params, "format": "csv"})
            assert csv_response.status_code == 200
            csv_rows = list(csv.DictReader(io.StringIO(csv_response.content.decode("utf-8-sig"))))
            assert csv_response.headers["content-type"].startswith("text/csv")
            assert list(csv_rows[0].keys()) == [column["key"] for column in report["columns"]]
            assert len(csv_rows) == len(report["rows"]) + 1

        assert reports["inventory"]["totals"]["inventoryValue"] == 715
        assert reports["sales"]["totals"] == {
            "units": 2, "revenue": 650, "cost": 286, "profit": 364,
        }
        assert reports["purchases"]["totals"] == {"units": 3, "totalCost": 500}
        assert reports["profit"]["summary"] == {
            "revenue": 650, "cogs": 286, "profit": 364,
            "salesCount": 2, "units": 2, "purchaseCost": 500, "purchaseCount": 2,
        }
        assert reports["product-movement"]["product"]["inventoryValue"] == 715

        date_filters = {
            "from": "2026-11-28",
            "to": "2026-11-28",
        }
        filtered_sales = client.get("/api/reports", params={"type": "sales", **date_filters}).json()["data"]
        filtered_purchases = client.get("/api/reports", params={"type": "purchases", **date_filters}).json()["data"]
        filtered_stock_out = client.get("/api/reports", params={"type": "stock-out", **date_filters}).json()["data"]
        filtered_stock_in = client.get("/api/reports", params={"type": "stock-in", **date_filters}).json()["data"]
        filtered_profit = client.get("/api/reports", params={"type": "profit", **date_filters}).json()["data"]
        assert [row["reference"] for row in filtered_sales["rows"]] == ["SALE-REPORT-CURRENT"]
        assert filtered_sales["totals"]["revenue"] == 325
        assert [row["reference"] for row in filtered_purchases["rows"]] == ["PO-REPORT-CURRENT"]
        assert filtered_purchases["totals"]["totalCost"] == 300
        assert len(filtered_stock_out["rows"]) == 1
        assert len(filtered_stock_in["rows"]) == 2
        assert filtered_profit["summary"]["purchaseCost"] == 300

        assert len(client.get("/api/reports", params={
            "type": "inventory", "categoryId": category_id, "q": "REPORT-ITEM",
        }).json()["data"]["rows"]) == 1
        assert len(client.get("/api/reports", params={
            "type": "stock-in", "categoryId": category_id, "supplierId": supplier_id,
        }).json()["data"]["rows"]) == 3
        assert len(client.get("/api/reports", params={
            "type": "low-stock", "categoryId": category_id, "supplierId": supplier_id, "q": "Report item",
        }).json()["data"]["rows"]) == 1
        assert len(client.get("/api/reports", params={
            "type": "purchases", "supplierId": supplier_id, "q": "REPORT-CURRENT",
        }).json()["data"]["rows"]) == 1
        assert len(client.get("/api/reports", params={
            "type": "sales", "q": "SALE-REPORT-CURRENT",
        }).json()["data"]["rows"]) == 1
        assert len(client.get("/api/reports", params={
            "type": "stock-out", "movementType": "SALE",
        }).json()["data"]["rows"]) == 2

        invalid_report = client.get("/api/reports", params={"type": "not-a-report"})
        assert invalid_report.status_code == 400
        assert invalid_report.json()["error"] == "Unknown report type."

        sales_csv = client.get("/api/reports", params={
            "type": "sales", "format": "csv", **date_filters,
        })
        sales_csv_rows = list(csv.DictReader(io.StringIO(sales_csv.content.decode("utf-8-sig"))))
        assert sales_csv_rows[0]["revenue"] == "3.25"
        assert sales_csv_rows[-1]["profit"] == "1.82"
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_empty_reports_keep_columns_and_export_headers():
    client, engine = make_client()
    try:
        for report_type in (
            "inventory", "stock-in", "stock-out", "sales", "purchases",
            "low-stock", "product-movement", "profit", "movements",
        ):
            params = {"type": report_type}
            response = client.get("/api/reports", params=params)
            assert response.status_code == 200
            report = response.json()["data"]
            assert report["rows"] == []
            assert report["columns"]
            assert report["totals"]

            csv_response = client.get("/api/reports", params={**params, "format": "csv"})
            csv_reader = csv.reader(io.StringIO(csv_response.content.decode("utf-8-sig")))
            assert next(csv_reader) == [column["key"] for column in report["columns"]]
            assert list(csv_reader) == []
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_dashboard_chart_series_uses_movements_and_sale_revenue_for_last_12_months():
    client, engine = make_client()
    try:
        utc_today = datetime.now(timezone.utc).date()
        current_month_index = utc_today.year * 12 + utc_today.month - 1
        first_month_index = current_month_index - 11
        chart_start = date(first_month_index // 12, first_month_index % 12 + 1, 1)
        next_month_index = first_month_index + 1
        next_month = date(next_month_index // 12, next_month_index % 12 + 1, 1)
        chart_end_index = current_month_index + 1
        chart_end = date(chart_end_index // 12, chart_end_index % 12 + 1, 1)

        session = sessionmaker(bind=engine, expire_on_commit=False)()
        try:
            product = Product(
                sku="DASHBOARD-CHARTS",
                name="Dashboard charts",
                purchase_cost=100,
                selling_price=100,
                average_cost=100,
                current_quantity=1000,
                active=True,
            )
            session.add(product)
            session.flush()

            first_month_end = datetime.combine(next_month, time.min) - timedelta(microseconds=1)
            first_month_mid = datetime.combine(chart_start, time.min) + timedelta(days=10, hours=12)
            movements = [
                ("PURCHASE", 10, datetime.combine(chart_start, time.min)),
                ("STOCK_CORRECTION", 5, first_month_mid),
                ("CUSTOMER_RETURN", 2, first_month_end),
                ("SALE", -4, first_month_mid),
                ("LOSS", -6, first_month_mid),
                ("DAMAGE", -2, first_month_mid),
                ("INTERNAL_USE", -1, first_month_mid),
                ("RETURN_TO_SUPPLIER", -3, first_month_mid),
                ("STOCK_CORRECTION", -7, first_month_mid),
                ("LOSS", -4, datetime.combine(next_month, time.min)),
                ("PURCHASE", 99, datetime.combine(chart_start, time.min) - timedelta(microseconds=1)),
                ("PURCHASE", 77, datetime.combine(chart_end, time.min)),
            ]
            for movement_type, quantity_change, created_at in movements:
                session.add(StockMovement(
                    product_id=product.id,
                    movement_type=movement_type,
                    quantity_change=quantity_change,
                    quantity_before=1000,
                    quantity_after=1000 + quantity_change,
                    unit_cost=100,
                    total_cost=abs(quantity_change) * 100,
                    created_at=created_at,
                ))

            def add_sale(sale_date, reference, revenue):
                sale = Sale(
                    sale_reference=reference,
                    sale_date=sale_date,
                    total_revenue=revenue,
                    total_cost=100,
                    gross_profit=revenue - 100,
                )
                session.add(sale)
                session.flush()
                session.add(SaleItem(
                    sale_id=sale.id,
                    product_id=product.id,
                    quantity=1,
                    selling_price=revenue,
                    unit_cost_at_sale=100,
                    line_revenue=revenue,
                    line_cost=100,
                    line_profit=revenue - 100,
                ))

            add_sale(chart_start, "DASHBOARD-CHART-START", 1234)
            add_sale(first_month_end.date(), "DASHBOARD-CHART-MONTH-END", 2345)
            add_sale(utc_today, "DASHBOARD-CHART-CURRENT", 4321)
            add_sale(chart_start - timedelta(days=1), "DASHBOARD-CHART-PRIOR", 9999)
            add_sale(chart_end, "DASHBOARD-CHART-END", 8888)
            session.commit()
        finally:
            session.close()

        response = client.get("/api/dashboard", params={
            "from": utc_today.isoformat(),
            "to": utc_today.isoformat(),
        })
        assert response.status_code == 200
        data = response.json()["data"]
        monthly = data["monthly"]

        assert data["range"] == {"from": utc_today.isoformat(), "to": utc_today.isoformat()}
        assert data["summary"]["salesCount"] == 1
        assert data["summary"]["salesRevenue"] == 4321
        assert len(monthly) == 12
        assert monthly[0]["month"] == chart_start.strftime("%Y-%m")
        assert monthly[0]["stockIn"] == 17
        assert monthly[0]["stockOut"] == 23
        assert monthly[0]["revenue"] == 3579
        assert monthly[0]["profit"] == 3379
        assert monthly[1]["month"] == next_month.strftime("%Y-%m")
        assert monthly[1]["stockIn"] == 0
        assert monthly[1]["stockOut"] == 4
        assert monthly[1]["revenue"] == 0
        assert monthly[-1]["revenue"] == 4321

        empty_month = monthly[2]
        assert empty_month["stockIn"] == 0
        assert empty_month["stockOut"] == 0
        assert empty_month["revenue"] == 0
        assert all(
            isinstance(month[field], int)
            for month in monthly
            for field in ("stockIn", "stockOut", "revenue")
        )
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_movement_date_filters_include_final_microsecond_of_end_date():
    client, engine = make_client()
    try:
        day = date(2026, 11, 30)
        product = client.post("/api/products", json={
            "sku": "MOVEMENT-DATE-BOUNDARY",
            "name": "Movement date boundary",
        })
        assert product.status_code == 201
        product_id = product.json()["data"]["id"]

        session = sessionmaker(bind=engine, expire_on_commit=False)()
        try:
            session.add(StockMovement(
                product_id=product_id,
                movement_type="PURCHASE",
                quantity_change=1,
                quantity_before=0,
                quantity_after=1,
                unit_cost=100,
                total_cost=100,
                created_at=datetime.combine(day, time.max),
            ))
            session.commit()
        finally:
            session.close()

        movement_response = client.get("/api/movements", params={
            "from": day.isoformat(),
            "to": day.isoformat(),
            "type": "PURCHASE",
        })
        assert movement_response.status_code == 200
        assert len(movement_response.json()["data"]["items"]) == 1

        report_response = client.get("/api/reports", params={
            "type": "stock-in",
            "from": day.isoformat(),
            "to": day.isoformat(),
        })
        assert report_response.status_code == 200
        assert len(report_response.json()["data"]["rows"]) == 1
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_movement_list_rejects_unknown_movement_type_instead_of_ignoring_filter():
    client, engine = make_client()
    try:
        response = client.get("/api/movements", params={"type": "NOT-A-MOVEMENT"})
        assert response.status_code == 400
        assert response.json()["ok"] is False
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_movement_list_product_sort_with_search_and_without_matches():
    client, engine = make_client()
    try:
        for sku, name in (
            ("MOVE-ZULU", "Match Zulu"),
            ("MOVE-ALPHA", "Match Alpha"),
        ):
            product = client.post("/api/products", json={
                "sku": sku,
                "name": name,
                "openingQuantity": 1,
            })
            assert product.status_code == 201

        searched = client.get("/api/movements", params={
            "q": "Match",
            "sort": "product",
            "dir": "asc",
        })
        assert searched.status_code == 200
        searched_data = searched.json()["data"]
        assert [row["productName"] for row in searched_data["items"]] == ["Match Alpha", "Match Zulu"]
        assert searched_data["meta"]["total"] == 2

        unsearched = client.get("/api/movements", params={
            "sort": "product",
            "dir": "asc",
        })
        assert unsearched.status_code == 200
        assert [row["productName"] for row in unsearched.json()["data"]["items"]] == [
            "Match Alpha",
            "Match Zulu",
        ]

        no_matches = client.get("/api/movements", params={
            "q": "no-such-product",
            "sort": "product",
        })
        assert no_matches.status_code == 200
        no_match_data = no_matches.json()["data"]
        assert no_match_data["items"] == []
        assert no_match_data["meta"]["total"] == 0
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_movement_list_filters_and_paginates_product_sorted_rows():
    client, engine = make_client()
    try:
        product = client.post("/api/products", json={
            "sku": "MOVE-FILTER-PAGE",
            "name": "Movement filter pagination",
        })
        assert product.status_code == 201
        product_id = product.json()["data"]["id"]

        session = sessionmaker(bind=engine, expire_on_commit=False)()
        try:
            session.add_all([
                StockMovement(
                    product_id=product_id,
                    movement_type="PURCHASE",
                    quantity_change=1,
                    quantity_before=0,
                    quantity_after=1,
                    unit_cost=100,
                    total_cost=100,
                    reference="PURCHASE-ONE",
                    created_at=datetime(2026, 11, 28, 12),
                ),
                StockMovement(
                    product_id=product_id,
                    movement_type="PURCHASE",
                    quantity_change=2,
                    quantity_before=1,
                    quantity_after=3,
                    unit_cost=100,
                    total_cost=200,
                    reference="PURCHASE-TWO",
                    created_at=datetime(2026, 11, 29, 12),
                ),
                StockMovement(
                    product_id=product_id,
                    movement_type="SALE",
                    quantity_change=-1,
                    quantity_before=3,
                    quantity_after=2,
                    unit_cost=100,
                    total_cost=100,
                    reference="SALE-ONE",
                    created_at=datetime(2026, 11, 30, 12),
                ),
            ])
            session.commit()
        finally:
            session.close()

        response = client.get("/api/movements", params={
            "productId": product_id,
            "type": "PURCHASE",
            "from": "2026-11-28",
            "to": "2026-11-30",
            "sort": "product",
            "dir": "asc",
            "page": 2,
            "pageSize": 1,
        })
        assert response.status_code == 200
        data = response.json()["data"]
        assert data["meta"] == {"page": 2, "pageSize": 1, "total": 2, "totalPages": 2}
        assert len(data["items"]) == 1
        assert data["items"][0]["reference"] == "PURCHASE-ONE"
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_purchase_and_sale_api_enforce_frontend_transaction_line_limit():
    client, engine = make_client()
    try:
        product = client.post("/api/products", json={
            "sku": "TRANSACTION-LINE-LIMIT",
            "name": "Transaction line limit",
            "openingQuantity": 200,
        })
        assert product.status_code == 201
        product_id = product.json()["data"]["id"]

        purchase = client.post("/api/purchases", json={
            "purchaseDate": "2026-11-30",
            "items": [
                {"productId": product_id, "quantity": 1, "unitCost": "1.00"}
                for _ in range(101)
            ],
        })
        assert purchase.status_code == 400
        assert purchase.json()["fields"]["items"] == "A purchase can contain at most 100 lines."

        sale = client.post("/api/sales", json={
            "saleDate": "2026-11-30",
            "items": [
                {"productId": product_id, "quantity": 1}
                for _ in range(101)
            ],
        })
        assert sale.status_code == 400
        assert sale.json()["fields"]["items"] == "A sale can contain at most 100 lines."

        session = sessionmaker(bind=engine, expire_on_commit=False)()
        try:
            assert session.query(Purchase).count() == 0
            assert session.query(Sale).count() == 0
            assert session.query(StockMovement).count() == 1
            assert session.get(Product, product_id).current_quantity == 200
        finally:
            session.close()
    finally:
        app.dependency_overrides.clear()
        engine.dispose()
