/**
 * Acceptance smoke test against a *running* StockFlow instance.
 *
 *   node scripts/smoke.mjs http://127.0.0.1:3000
 *
 * It walks the complete acceptance scenario from the brief over real HTTP:
 * category → supplier → product → purchase → weighted average → sale →
 * oversell rejection → adjustment → reports → CSV → dashboard → search,
 * then verifies that demo data cannot be inserted into a populated database.
 *
 * NOTE: this writes to whatever database the server is using. Run it against
 * a scratch database, then clean up (Settings → Reset demo data is not enough
 * after a manual workflow — truncate the tables you created).
 */
const BASE = process.argv[2] ?? "http://127.0.0.1:3000";
let failures = 0;

function check(name, cond, extra = "") {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : `  :: ${extra}`}`);
  if (!cond) failures += 1;
}

async function call(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { "content-type": "application/json", accept: "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not json */
  }
  return { status: res.status, json, text, headers: res.headers };
}

const get = (p) => call("GET", p);
const today = () => new Date().toISOString().slice(0, 10);

/* ------------------------------------------------------------------ shell */
{
  const health = await get("/api/health");
  check("health endpoint returns 200", health.status === 200, String(health.status));

  const home = await fetch(BASE + "/");
  const html = await home.text();
  check("home page renders the app shell", html.includes("StockFlow") && html.includes("Dashboard"));

  for (const page of ["/products", "/purchases", "/sales", "/movements", "/suppliers", "/reports", "/settings"]) {
    const r = await fetch(BASE + page);
    const t = await r.text();
    check(`page ${page} responds with markup`, r.status === 200 && t.includes("<html"), String(r.status));
  }

  const dash0 = await get("/api/dashboard");
  check("dashboard loads on an empty database", dash0.status === 200 && dash0.json.data.isEmpty === true);
  check("empty dashboard reports zero products", dash0.json.data.summary.activeProducts === 0);
}

/* ------------------------------------------------------ catalogue setup */
const cat = await call("POST", "/api/categories", { name: "Groceries", description: "Daily consumables" });
check("create category", cat.status === 201, JSON.stringify(cat.json));

const sup = await call("POST", "/api/suppliers", {
  name: "Himalaya Trading Co.",
  contactPerson: "Anita Gurung",
  phone: "+977-9841223344",
  email: "orders@himalayatrading.com",
  address: "New Road, Kathmandu",
});
check("create supplier", sup.status === 201, JSON.stringify(sup.json));

const prod = await call("POST", "/api/products", {
  name: "Basmati Rice 5 kg",
  sku: "RICE-5",
  unit: "boxes",
  categoryId: cat.json?.data?.id,
  supplierId: sup.json?.data?.id,
  purchaseCost: "100",
  sellingPrice: "200",
  minimumStock: "8",
  openingQuantity: "10",
  description: "Imported long grain rice",
});
check("create product with opening stock", prod.status === 201, JSON.stringify(prod.json));
const riceId = prod.json?.data?.id;

const dup = await call("POST", "/api/products", {
  name: "Duplicate",
  sku: "rice-5",
  unit: "boxes",
  purchaseCost: "10",
  sellingPrice: "20",
  minimumStock: "1",
});
check("duplicate SKU rejected with 409", dup.status === 409, String(dup.status));
check("duplicate SKU error is a field error", Boolean(dup.json?.fields?.sku));

const invalid = await call("POST", "/api/products", { name: "", sku: "", unit: "nope" });
check(
  "invalid product returns 400 with field errors",
  invalid.status === 400 && Boolean(invalid.json?.fields?.name) && Boolean(invalid.json?.fields?.sku),
  JSON.stringify(invalid.json),
);

const badJson = await fetch(BASE + "/api/products", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: "{ broken",
});
check("malformed JSON returns 400", badJson.status === 400, String(badJson.status));

// A deliberately low-stock product so the low-stock report has a real row.
const lowProd = await call("POST", "/api/products", {
  name: "AA Batteries 4 pack",
  sku: "BAT-4",
  unit: "packs",
  purchaseCost: "50",
  sellingPrice: "80",
  minimumStock: "12",
  openingQuantity: "3",
});
check("create a low-stock product", lowProd.status === 201, JSON.stringify(lowProd.json));

/* ----------------------------------------------------------- purchases */
const p1 = await call("POST", "/api/purchases", {
  supplierId: sup.json?.data?.id,
  purchaseDate: today(),
  paymentStatus: "paid",
  notes: "First delivery",
  items: [{ productId: riceId, quantity: "10", unitCost: "150" }],
});
check("receive stock (10 @ Rs.150)", p1.status === 201, JSON.stringify(p1.json));

async function productState() {
  const r = await get("/api/products?q=RICE-5&status=all");
  return r.json.data.items.find((p) => p.id === riceId);
}

let state = await productState();
check("stock increased to 20 units", state.currentQuantity === 20, String(state.currentQuantity));
check("weighted average cost = Rs.125.00", state.averageCost === 12500, String(state.averageCost));
check("inventory value = Rs.2500.00", state.inventoryValue === 250000, String(state.inventoryValue));

const pDup = await call("POST", "/api/purchases", {
  supplierId: sup.json?.data?.id,
  purchaseDate: today(),
  purchaseReference: p1.json?.data?.purchaseReference,
  items: [{ productId: riceId, quantity: "5", unitCost: "160" }],
});
check("duplicate purchase reference rejected", pDup.status === 409, String(pDup.status));
state = await productState();
check("stock unchanged after duplicate rejection", state.currentQuantity === 20);

const pBad = await call("POST", "/api/purchases", {
  purchaseDate: today(),
  items: [
    { productId: riceId, quantity: "4", unitCost: "140" },
    { productId: riceId, quantity: "0", unitCost: "140" },
  ],
});
check("invalid purchase line returns 400", pBad.status === 400, String(pBad.status));
state = await productState();
check("invalid purchase left stock untouched", state.currentQuantity === 20 && state.averageCost === 12500);

/* ---------------------------------------------------------------- sales */
const sale = await call("POST", "/api/sales", {
  saleDate: today(),
  customerName: "Kirana Store",
  items: [{ productId: riceId, quantity: "5" }],
});
check("record a sale of 5 units", sale.status === 201, JSON.stringify(sale.json));
check("sale revenue = Rs.1000.00", sale.json?.data?.totalRevenue === 100000, String(sale.json?.data?.totalRevenue));
check("sale COGS = Rs.625.00", sale.json?.data?.totalCost === 62500, String(sale.json?.data?.totalCost));
check("sale gross profit = Rs.375.00", sale.json?.data?.grossProfit === 37500, String(sale.json?.data?.grossProfit));

state = await productState();
check("stock decreased to 15 units", state.currentQuantity === 15, String(state.currentQuantity));
check("average cost unchanged by the sale", state.averageCost === 12500);

const over = await call("POST", "/api/sales", {
  saleDate: today(),
  items: [{ productId: riceId, quantity: "100" }],
});
check("overselling is rejected with 400", over.status === 400, String(over.status));
state = await productState();
check("stock unchanged after rejected sale", state.currentQuantity === 15);

/* --------------------------------------------------------- adjustments */
const adj = await call("POST", "/api/movements/adjust", {
  productId: riceId,
  quantity: "-3",
  reason: "Damaged",
  notes: "Torn packaging",
});
check("record a damaged adjustment", adj.status === 201, JSON.stringify(adj.json));
state = await productState();
check("stock is 12 after the adjustment", state.currentQuantity === 12, String(state.currentQuantity));

const adjNeg = await call("POST", "/api/movements/adjust", {
  productId: riceId,
  quantity: "-999",
  reason: "Lost",
});
check(
  "negative stock adjustment rejected",
  adjNeg.status === 400 && (adjNeg.json?.error ?? "").includes("Insufficient stock"),
  JSON.stringify(adjNeg.json),
);

const adjReason = await call("POST", "/api/movements/adjust", { productId: riceId, quantity: "-1" });
check(
  "adjustment without a reason rejected",
  adjReason.status === 400 && Boolean(adjReason.json?.fields?.reason),
  JSON.stringify(adjReason.json),
);

/* ------------------------------------------------------------- reports */
async function report(type, extra = "") {
  const r = await get(`/api/reports?type=${type}${extra}`);
  return r.json.data;
}

const inv = await report("inventory");
const riceRow = inv.rows.find((r) => r.sku === "RICE-5");
check(
  "inventory report value = quantity × average cost",
  Boolean(riceRow) && riceRow.inventoryValue === riceRow.currentQuantity * riceRow.averageCost,
);
check(
  "inventory report totals = sum of rows",
  inv.totals.value === inv.rows.reduce((a, r) => a + r.inventoryValue, 0),
);

const low = await report("low-stock");
const lowRow = low.rows.find((r) => r.sku === "BAT-4");
check("low-stock report contains the low product", Boolean(lowRow), JSON.stringify(low.rows));
check("low-stock suggestion = minimum − stock", lowRow && lowRow.suggested === 9, String(lowRow?.suggested));
check("low-stock status is reported as low", lowRow && lowRow.status === "low");

const salesRep = await report("sales");
check(
  "sales report totals match the recorded sale",
  salesRep.totals.revenue === 100000 && salesRep.totals.cost === 62500 && salesRep.totals.profit === 37500,
  JSON.stringify(salesRep.totals),
);

const profit = await report("profit", `&from=${today()}&to=${today()}`);
check(
  "profit report = revenue − COGS",
  profit.summary.grossProfit === profit.summary.revenue - profit.summary.cogs,
);

const stockIn = await report("stock-in");
check(
  "stock-in report lists the purchase",
  stockIn.rows.some((r) => r.quantity === 10 && r.unitCost === 15000),
);

const stockOut = await report("stock-out");
check(
  "stock-out report lists the sale and the damage",
  stockOut.rows.some((r) => r.movementType === "SALE") && stockOut.rows.some((r) => r.movementType === "DAMAGE"),
);

const moves = await report("product-movement", `&productId=${riceId}`);
check("product movement report shows every movement", moves.rows.length === 4, String(moves.rows.length));

const csvRes = await fetch(`${BASE}/api/reports?type=inventory&format=csv`);
const csvText = await csvRes.text();
check(
  "CSV export returns text/csv with headers",
  (csvRes.headers.get("content-type") || "").includes("text/csv") && csvText.includes("Product"),
);
check("CSV export contains the product", csvText.includes("RICE-5"));

/* ------------------------------------------------------------ dashboard */
const dash = await get("/api/dashboard");
check(
  "dashboard inventory value equals the inventory report",
  dash.json.data.summary.inventoryValue === inv.totals.value,
);
check("dashboard is no longer empty", dash.json.data.isEmpty === false);
check("dashboard shows recent activity", dash.json.data.recent.length > 0);
check("dashboard shows a 12 month series", dash.json.data.monthly.length === 12);

/* -------------------------------------------------- search and pagination */
const search = await get("/api/products?q=rice");
check("product search finds the product", search.json.data.meta.total === 1, JSON.stringify(search.json.data.meta));
const page2 = await get("/api/products?pageSize=1&page=2");
check("pagination reaches page 2", page2.status === 200 && page2.json.data.meta.page === 2);
const movList = await get("/api/movements?pageSize=2");
check("movement ledger paginates", movList.json.data.meta.total >= 4 && movList.json.data.items.length <= 2);

/* ------------------------------------------------- demo data safety net */
const demo = await call("POST", "/api/demo");
check("demo data refused on a populated database", demo.status === 409, String(demo.status));

console.log(failures === 0 ? "\nALL CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
