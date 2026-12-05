import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { handleStockRequest, writeStore } from "../services/stock-service/server.mjs";
import { handleAlertRequest, evaluateAlerts } from "../services/alert-service/server.mjs";

function makeTempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "freshbar-test-"));
  return path.join(dir, "stock.json");
}

async function invoke(handler, method, url, body, dataFile) {
  const payload = body ? JSON.stringify(body) : "";
  const req = Readable.from(payload ? [payload] : []);
  req.method = method;
  req.url = url;
  req.headers = { host: "localhost" };

  let statusCode = 200;
  let raw = "";
  const res = {
    writeHead(status) {
      statusCode = status;
    },
    end(chunk) {
      raw = chunk || "";
    },
  };

  await handler(req, res, dataFile);
  return { status: statusCode, data: raw ? JSON.parse(raw) : null };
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

