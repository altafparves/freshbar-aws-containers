import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const PORT = Number(process.env.PORT || 3001);
const DATA_FILE = process.env.DATA_FILE || "/data/stock.json";
const MAX_BODY_BYTES = 16 * 1024;
const VALID_CATEGORIES = new Set(["DAIRY", "SYRUP", "BEANS", "PACKAGING"]);
const VALID_ZONES = new Set(["CHILLER", "BAR", "DRY_STORE"]);

/** Read all StockBatch items from the JSON store. */
export function readStore(filePath = DATA_FILE) {
  try {
    if (!fs.existsSync(filePath)) return [];
    const raw = fs.readFileSync(filePath, "utf8").trim();
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

/** Persist all StockBatch items atomically to disk. */
export function writeStore(items, filePath = DATA_FILE) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(items, null, 2), "utf8");
  fs.renameSync(tmpPath, filePath);
}

function sendJson(res, status, payload) {
  const headers = {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-API-Key",
  };
  if (status === 413) {
    headers.Connection = "close";
  }
  res.writeHead(status, headers);
  res.end(JSON.stringify(payload));
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let bytes = 0;
    let settled = false;

    req.on("data", (chunk) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      bytes += buf.length;
      if (bytes > MAX_BODY_BYTES) {
        settled = true;
        const err = new Error("Request body exceeds 16KB limit");
        err.status = 413;
        req.pause?.();
        return reject(err);
      }
      chunks.push(buf);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      const data = Buffer.concat(chunks).toString("utf8");
      if (!data) return resolve({});
      try {
        resolve(JSON.parse(data));
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function isValidCalendarDate(dateStr) {
  if (typeof dateStr !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return false;
  }
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    !Number.isNaN(dt.getTime()) &&
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

function validateBatchInput(body, isUpdate = false) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return "request body must be a JSON object";
  }
  if (!isUpdate && body.itemName === undefined) {
    return "itemName is required";
  }
  if (body.itemName !== undefined) {
    if (typeof body.itemName !== "string" || !body.itemName.trim() || body.itemName.trim().length > 80) {
      return "itemName must be 1-80 characters";
    }
  }
  if (body.unit !== undefined) {
    if (typeof body.unit !== "string" || !body.unit.trim() || body.unit.trim().length > 24) {
      return "unit must be 1-24 characters";
    }
  }
  if (body.category !== undefined && !VALID_CATEGORIES.has(body.category)) {
    return "category must be DAIRY, SYRUP, BEANS, or PACKAGING";
  }
  if (body.storageZone !== undefined && !VALID_ZONES.has(body.storageZone)) {
    return "storageZone must be CHILLER, BAR, or DRY_STORE";
  }
  if (body.qty !== undefined && (typeof body.qty !== "number" || Number.isNaN(body.qty) || body.qty < 0)) {
    return "qty must be a non-negative number";
  }
  if (
    body.parLevel !== undefined &&
    (typeof body.parLevel !== "number" || Number.isNaN(body.parLevel) || body.parLevel < 0)
  ) {
    return "parLevel must be a non-negative number";
  }
  if (body.expiryDate !== undefined && body.expiryDate !== null) {
    if (!isValidCalendarDate(body.expiryDate)) {
      return "expiryDate must be a valid YYYY-MM-DD calendar date or null";
    }
  }
  return null;
}

/** Sort batches in FEFO order (earliest expiryDate first, null dates last). */
function sortFefo(items) {
  return [...items].sort((a, b) => {
    if (!a.expiryDate && !b.expiryDate) return a.itemName.localeCompare(b.itemName);
    if (!a.expiryDate) return 1;
    if (!b.expiryDate) return -1;
    return a.expiryDate.localeCompare(b.expiryDate);
  });
}

function isAuthorized(req, expectedKey) {
  if (!expectedKey) return true;
  const provided = req.headers?.["x-api-key"];
  if (typeof provided !== "string") return false;
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expectedKey, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/** Handle HTTP CRUD requests for /stock and /health. */
export async function handleStockRequest(req, res, filePath = DATA_FILE, apiKey = process.env.SHIFT_API_KEY || "") {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const parts = url.pathname.split("/").filter(Boolean);

  if (req.method === "OPTIONS") return sendJson(res, 200, { ok: true });
  if (req.method === "GET" && url.pathname === "/health") {
    return sendJson(res, 200, { service: "stock-service", status: "ok" });
  }

  if (parts[0] !== "stock") {
    return sendJson(res, 404, { error: "Route not found" });
  }

  if (["POST", "PUT", "DELETE"].includes(req.method) && !isAuthorized(req, apiKey)) {
    return sendJson(res, 401, { error: "Unauthorized: invalid or missing X-API-Key" });
  }

  const batchId = parts[1];

  if (req.method === "GET" && !batchId) {
    const category = url.searchParams.get("category");
    let items = readStore(filePath);
    if (category && category !== "ALL") {
      items = items.filter((item) => item.category === category);
    }
    return sendJson(res, 200, { items: sortFefo(items), count: items.length });
  }

  if (req.method === "POST" && !batchId) {
    let body;
    try {
      body = await parseBody(req);
    } catch (err) {
      return sendJson(res, err.status || 400, { error: err.message });
    }
    const validationError = validateBatchInput(body, false);
    if (validationError) return sendJson(res, 400, { error: validationError });

    const newItem = {
      batchId: `BAT-${crypto.randomBytes(3).toString("hex").toUpperCase()}`,
      itemName: body.itemName.trim(),
      category: body.category || "DAIRY",
      storageZone: body.storageZone || "CHILLER",
      qty: body.qty ?? 0,
      parLevel: body.parLevel ?? 2,
      unit: (body.unit || "unit").trim(),
      expiryDate: body.category === "PACKAGING" ? null : (body.expiryDate ?? null),
      updatedAt: new Date().toISOString(),
    };

    const items = readStore(filePath);
    items.push(newItem);
    writeStore(items, filePath);
    return sendJson(res, 201, { item: newItem });
  }

  if (req.method === "PUT" && batchId) {
    let body;
    try {
      body = await parseBody(req);
    } catch (err) {
      return sendJson(res, err.status || 400, { error: err.message });
    }
    const validationError = validateBatchInput(body, true);
    if (validationError) return sendJson(res, 400, { error: validationError });

    const items = readStore(filePath);
    const idx = items.findIndex((item) => item.batchId === batchId);
    if (idx === -1) return sendJson(res, 404, { error: `Batch ${batchId} not found` });

    const current = items[idx];
    const updated = {
      ...current,
      itemName: body.itemName !== undefined ? body.itemName.trim() : current.itemName,
      category: body.category ?? current.category,
      storageZone: body.storageZone ?? current.storageZone,
      qty: body.qty ?? current.qty,
      parLevel: body.parLevel ?? current.parLevel,
      unit: body.unit !== undefined ? body.unit.trim() : current.unit,
      expiryDate: body.expiryDate !== undefined ? body.expiryDate : current.expiryDate,
      updatedAt: new Date().toISOString(),
    };

    items[idx] = updated;
    writeStore(items, filePath);
    return sendJson(res, 200, { item: updated });
  }

  if (req.method === "DELETE" && batchId) {
    const items = readStore(filePath);
    const next = items.filter((item) => item.batchId !== batchId);
    if (next.length === items.length) {
      return sendJson(res, 404, { error: `Batch ${batchId} not found` });
    }
    writeStore(next, filePath);
    return sendJson(res, 200, { deleted: batchId });
  }

  return sendJson(res, 404, { error: "Route not found" });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const server = http.createServer((req, res) => {
    handleStockRequest(req, res).catch((err) => {
      sendJson(res, 500, { error: err.message || "Internal server error" });
    });
  });
  server.listen(PORT, () => {
    if (!process.env.SHIFT_API_KEY) {
      console.warn("WARNING: SHIFT_API_KEY is not set; write endpoints are unauthenticated");
    }
    console.log(`freshbar-stock-service listening on port ${PORT}`);
  });
}

