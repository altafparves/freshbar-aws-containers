import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { handleStockRequest, writeStore } from "../services/stock-service/server.mjs";
import { handleAlertRequest, evaluateAlerts } from "../services/alert-service/server.mjs";

function makeTempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "freshbar-test-"));
  return path.join(dir, "stock.json");
}

async function invoke(handler, method, url, body, dataFile, headers = {}, apiKey = undefined) {
  const payload = body ? JSON.stringify(body) : "";
  const req = Readable.from(payload ? [payload] : []);
  req.method = method;
  req.url = url;
  req.headers = { host: "localhost", ...headers };

  let statusCode = 200;
  let statusHeaders = {};
  let raw = "";
  const res = {
    writeHead(status, resHeaders = {}) {
      statusCode = status;
      statusHeaders = resHeaders;
    },
    end(chunk) {
      raw = chunk || "";
    },
  };

  await handler(req, res, dataFile, apiKey);
  return { status: statusCode, headers: statusHeaders, data: raw ? JSON.parse(raw) : null };
}

test("stock-service supports full CRUD lifecycle and FEFO sorting", async () => {
  const store = makeTempStore();

  // Create two batches out of expiry order
  const res1 = await invoke(
    handleStockRequest,
    "POST",
    "/stock",
    { itemName: "Fresh Milk", category: "DAIRY", qty: 5, parLevel: 6, unit: "carton", expiryDate: "2026-12-05" },
    store
  );
  assert.equal(res1.status, 201);
  const id1 = res1.data.item.batchId;

  const res2 = await invoke(
    handleStockRequest,
    "POST",
    "/stock",
    { itemName: "Oat Milk", category: "DAIRY", qty: 2, parLevel: 4, unit: "carton", expiryDate: "2026-11-28" },
    store
  );
  assert.equal(res2.status, 201);

  // Read & verify FEFO sorting (2026-11-28 before 2026-12-05)
  const listRes = await invoke(handleStockRequest, "GET", "/stock", null, store);
  assert.equal(listRes.status, 200);
  assert.equal(listRes.data.items[0].itemName, "Oat Milk");

  // Update qty
  const putRes = await invoke(handleStockRequest, "PUT", `/stock/${id1}`, { qty: 10 }, store);
  assert.equal(putRes.status, 200);
  assert.equal(putRes.data.item.qty, 10);

  // Delete batch
  const delRes = await invoke(handleStockRequest, "DELETE", `/stock/${id1}`, null, store);
  assert.equal(delRes.status, 200);
  assert.equal(delRes.data.deleted, id1);
});

test("stock-service returns 400 for invalid input and 404 for unknown batchId", async () => {
  const store = makeTempStore();

  const badRes = await invoke(handleStockRequest, "POST", "/stock", { qty: -1 }, store);
  assert.equal(badRes.status, 400);

  const missingRes = await invoke(handleStockRequest, "PUT", "/stock/BAT-NONE", { qty: 1 }, store);
  assert.equal(missingRes.status, 404);
});

test("alert-service classifies expired, FEFO use-first, and below-par batches", async () => {
  const refDate = new Date("2026-11-26T12:00:00Z");
  const sample = [
    { batchId: "BAT-1", itemName: "Old Milk", category: "DAIRY", qty: 3, parLevel: 5, expiryDate: "2026-11-25" },
    { batchId: "BAT-2", itemName: "Gula Aren", category: "SYRUP", qty: 4, parLevel: 2, expiryDate: "2026-11-28" },
    { batchId: "BAT-3", itemName: "Espresso Beans", category: "BEANS", qty: 3, parLevel: 2, expiryDate: "2026-12-01" },
    { batchId: "BAT-4", itemName: "16oz Cups", category: "PACKAGING", qty: 1, parLevel: 3, expiryDate: null },
  ];

  const alerts = evaluateAlerts(sample, refDate);
  assert.equal(alerts.summary.expiredCount, 1);
  assert.equal(alerts.summary.fefoCount, 2); // Gula Aren (2d <= 3d) + Beans (5d <= 5d)
  assert.equal(alerts.summary.belowParCount, 2); // Old Milk + 16oz Cups

  const store = makeTempStore();
  fs.writeFileSync(store, JSON.stringify(sample));
  const httpRes = await invoke(handleAlertRequest, "GET", "/alerts", null, store);
  assert.equal(httpRes.status, 200);
  assert.equal(httpRes.data.summary.totalBatches, 4);
});

test("writeStore writes atomically via .tmp file and renameSync with no leftover .tmp", (t) => {
  const store = makeTempStore();
  const renameSpy = t.mock.method(fs, "renameSync");
  writeStore([{ batchId: "BAT-1", itemName: "Milk" }], store);
  assert.equal(renameSpy.mock.callCount(), 1);
  assert.deepEqual(renameSpy.mock.calls[0].arguments, [`${store}.tmp`, store]);
  assert.equal(fs.existsSync(`${store}.tmp`), false);
  assert.deepEqual(JSON.parse(fs.readFileSync(store, "utf8")), [{ batchId: "BAT-1", itemName: "Milk" }]);
});

test("stock-service enforces X-API-Key on write routes while keeping GET/health/OPTIONS open", async () => {
  const store = makeTempStore();
  const pin = "1234";

  // POST without key -> 401
  const noKeyPost = await invoke(
    handleStockRequest,
    "POST",
    "/stock",
    { itemName: "Fresh Milk", category: "DAIRY", qty: 5, parLevel: 6, unit: "carton" },
    store,
    {},
    pin
  );
  assert.equal(noKeyPost.status, 401);

  // POST with wrong key -> 401
  const badKeyPost = await invoke(
    handleStockRequest,
    "POST",
    "/stock",
    { itemName: "Fresh Milk", category: "DAIRY", qty: 5, parLevel: 6, unit: "carton" },
    store,
    { "x-api-key": "9999" },
    pin
  );
  assert.equal(badKeyPost.status, 401);

  // POST with valid key -> 201
  const okPost = await invoke(
    handleStockRequest,
    "POST",
    "/stock",
    { itemName: "Fresh Milk", category: "DAIRY", qty: 5, parLevel: 6, unit: "carton" },
    store,
    { "x-api-key": pin },
    pin
  );
  assert.equal(okPost.status, 201);
  const batchId = okPost.data.item.batchId;

  // PUT without key -> 401, with key -> 200
  const noKeyPut = await invoke(handleStockRequest, "PUT", `/stock/${batchId}`, { qty: 8 }, store, {}, pin);
  assert.equal(noKeyPut.status, 401);
  const okPut = await invoke(handleStockRequest, "PUT", `/stock/${batchId}`, { qty: 8 }, store, { "x-api-key": pin }, pin);
  assert.equal(okPut.status, 200);

  // DELETE without key -> 401, with key -> 200
  const noKeyDel = await invoke(handleStockRequest, "DELETE", `/stock/${batchId}`, null, store, {}, pin);
  assert.equal(noKeyDel.status, 401);
  const okDel = await invoke(handleStockRequest, "DELETE", `/stock/${batchId}`, null, store, { "x-api-key": pin }, pin);
  assert.equal(okDel.status, 200);

  // GET /stock, GET /health, OPTIONS remain open without key
  const getStock = await invoke(handleStockRequest, "GET", "/stock", null, store, {}, pin);
  assert.equal(getStock.status, 200);
  const getHealth = await invoke(handleStockRequest, "GET", "/health", null, store, {}, pin);
  assert.equal(getHealth.status, 200);
  const optRes = await invoke(handleStockRequest, "OPTIONS", "/stock", null, store, {}, pin);
  assert.equal(optRes.status, 200);
});

test("stock-service allows X-API-Key in CORS headers and enforces 16KB body cap and strict validation", async () => {
  const store = makeTempStore();

  // CORS preflight includes X-API-Key
  const optRes = await invoke(handleStockRequest, "OPTIONS", "/stock", null, store);
  assert.equal(optRes.status, 200);
  assert.equal(optRes.headers["Access-Control-Allow-Headers"], "Content-Type, X-API-Key");

  // >16KB body returns 413
  const bigRes = await invoke(
    handleStockRequest,
    "POST",
    "/stock",
    { itemName: "Milk", notes: "x".repeat(17 * 1024) },
    store
  );
  assert.equal(bigRes.status, 413);

  // itemName > 80 chars returns 400
  const longNameRes = await invoke(
    handleStockRequest,
    "POST",
    "/stock",
    { itemName: "A".repeat(81), category: "DAIRY" },
    store
  );
  assert.equal(longNameRes.status, 400);

  // unit > 24 chars or empty returns 400
  const longUnitRes = await invoke(
    handleStockRequest,
    "POST",
    "/stock",
    { itemName: "Fresh Milk", unit: "u".repeat(25) },
    store
  );
  assert.equal(longUnitRes.status, 400);
  const emptyUnitRes = await invoke(
    handleStockRequest,
    "POST",
    "/stock",
    { itemName: "Fresh Milk", unit: "   " },
    store
  );
  assert.equal(emptyUnitRes.status, 400);

  // Invalid calendar expiryDate (e.g. 2026-02-30) returns 400
  const badDateRes = await invoke(
    handleStockRequest,
    "POST",
    "/stock",
    { itemName: "Fresh Milk", expiryDate: "2026-02-30" },
    store
  );
  assert.equal(badDateRes.status, 400);
});

test("alert-service handles /health and missing or empty stock.json gracefully", async () => {
  const missingStore = makeTempStore();

  const healthRes = await invoke(handleAlertRequest, "GET", "/health", null, missingStore);
  assert.equal(healthRes.status, 200);
  assert.deepEqual(healthRes.data, { service: "alert-service", status: "ok" });

  const missingRes = await invoke(handleAlertRequest, "GET", "/alerts", null, missingStore);
  assert.equal(missingRes.status, 200);
  assert.equal(missingRes.data.summary.totalBatches, 0);
  assert.deepEqual(missingRes.data.expired, []);
  assert.deepEqual(missingRes.data.fefoUseFirst, []);
  assert.deepEqual(missingRes.data.belowPar, []);

  // Empty file
  fs.writeFileSync(missingStore, "   ", "utf8");
  const emptyRes = await invoke(handleAlertRequest, "GET", "/alerts", null, missingStore);
  assert.equal(emptyRes.status, 200);
  assert.equal(emptyRes.data.summary.totalBatches, 0);
});

test("stock-service reads SHIFT_API_KEY from env, validates PUT payloads, and leaves no .tmp files", async () => {
  const store = makeTempStore();
  const prevKey = process.env.SHIFT_API_KEY;
  process.env.SHIFT_API_KEY = "env-pin-42";
  try {
    // Missing key uses process.env.SHIFT_API_KEY -> 401
    const unauth = await invoke(
      handleStockRequest,
      "POST",
      "/stock",
      { itemName: "Matcha", category: "BEANS", qty: 3, parLevel: 2, unit: "tin", expiryDate: "2024-02-29" },
      store
    );
    assert.equal(unauth.status, 401);

    // Valid env key -> 201 and no leftover .tmp
    const created = await invoke(
      handleStockRequest,
      "POST",
      "/stock",
      { itemName: "Matcha", category: "BEANS", qty: 3, parLevel: 2, unit: "tin", expiryDate: "2024-02-29" },
      store,
      { "x-api-key": "env-pin-42" }
    );
    assert.equal(created.status, 201);
    assert.equal(fs.existsSync(`${store}.tmp`), false);

    const id = created.data.item.batchId;

    // PUT validation: >80 char itemName -> 400, >16KB -> 413
    const badPutName = await invoke(
      handleStockRequest,
      "PUT",
      `/stock/${id}`,
      { itemName: "X".repeat(81) },
      store,
      { "x-api-key": "env-pin-42" }
    );
    assert.equal(badPutName.status, 400);

    const bigPut = await invoke(
      handleStockRequest,
      "PUT",
      `/stock/${id}`,
      { notes: "y".repeat(17 * 1024) },
      store,
      { "x-api-key": "env-pin-42" }
    );
    assert.equal(bigPut.status, 413);
    assert.equal(fs.existsSync(`${store}.tmp`), false);
  } finally {
    if (prevKey === undefined) delete process.env.SHIFT_API_KEY;
    else process.env.SHIFT_API_KEY = prevKey;
  }
});

test("stock-service returns 413 JSON over real HTTP socket for >16KB payload", async () => {
  const store = makeTempStore();
  const server = http.createServer((req, res) => {
    handleStockRequest(req, res, store, "").catch((err) => {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: err.message }));
    });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = server.address();
    const res = await fetch(`http://127.0.0.1:${port}/stock`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ itemName: "Milk", notes: "z".repeat(17 * 1024) }),
    });
    assert.equal(res.status, 413);
    const data = await res.json();
    assert.match(data.error, /16KB/i);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("stock-service returns 400 for null or array JSON bodies on POST and PUT", async () => {
  const store = makeTempStore();

  const nullPost = await invoke(handleStockRequest, "POST", "/stock", null, store);
  // Note: invoke(null) sends empty body {}, so test raw JSON null and [] via Readable
  const sendRaw = async (method, url, rawJson) => {
    const req = Readable.from([rawJson]);
    req.method = method;
    req.url = url;
    req.headers = { host: "localhost" };
    let statusCode = 200;
    let out = "";
    const res = {
      writeHead(s) { statusCode = s; },
      end(c) { out = c || ""; },
    };
    await handleStockRequest(req, res, store, "");
    return { status: statusCode, data: JSON.parse(out) };
  };

  assert.equal(nullPost.status, 400);
  const rawNullPost = await sendRaw("POST", "/stock", "null");
  assert.equal(rawNullPost.status, 400);

  const created = await invoke(handleStockRequest, "POST", "/stock", { itemName: "Oat Milk" }, store, {}, "");
  assert.equal(created.status, 201);
  const id = created.data.item.batchId;

  const rawNullPut = await sendRaw("PUT", `/stock/${id}`, "null");
  assert.equal(rawNullPut.status, 400);
  const rawArrPut = await sendRaw("PUT", `/stock/${id}`, "[]");
  assert.equal(rawArrPut.status, 400);
});

