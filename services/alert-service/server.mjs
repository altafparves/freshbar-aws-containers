import http from "node:http";
import fs from "node:fs";

const PORT = Number(process.env.PORT || 3002);
const DATA_FILE = process.env.DATA_FILE || "/data/stock.json";

function sendJson(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  });
  res.end(JSON.stringify(payload));
}

function readStore(filePath = DATA_FILE) {
  try {
    if (!fs.existsSync(filePath)) return [];
    const raw = fs.readFileSync(filePath, "utf8").trim();
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

/** Classify StockBatch items into expired, FEFO use-first, and below-par alerts. */
export function evaluateAlerts(items, referenceDate = new Date()) {
  const todayStr = referenceDate.toISOString().slice(0, 10);
  const todayMs = Date.parse(`${todayStr}T00:00:00Z`);

  const expired = [];
  const fefoUseFirst = [];
  const belowPar = [];

  for (const item of items) {
    if (item.expiryDate) {
      const expMs = Date.parse(`${item.expiryDate}T00:00:00Z`);
      const daysLeft = Math.round((expMs - todayMs) / 86_400_000);
      const warnWindow = item.category === "BEANS" ? 5 : 3;

      if (daysLeft < 0) {
        expired.push({ ...item, daysLeft });
      } else if (daysLeft <= warnWindow) {
        fefoUseFirst.push({ ...item, daysLeft });
      }
    }

    if (typeof item.qty === "number" && typeof item.parLevel === "number" && item.qty < item.parLevel) {
      belowPar.push({ ...item, shortfall: item.parLevel - item.qty });
    }
  }

  fefoUseFirst.sort((a, b) => a.daysLeft - b.daysLeft);
  belowPar.sort((a, b) => b.shortfall - a.shortfall);

  return {
    checkedAt: referenceDate.toISOString(),
    summary: {
      totalBatches: items.length,
      expiredCount: expired.length,
      fefoCount: fefoUseFirst.length,
      belowParCount: belowPar.length,
    },
    expired,
    fefoUseFirst,
    belowPar,
  };
}

/** Handle HTTP GET /alerts and /health requests. */
export async function handleAlertRequest(req, res, filePath = DATA_FILE) {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);

  if (req.method === "OPTIONS") return sendJson(res, 200, { ok: true });
  if (req.method === "GET" && url.pathname === "/health") {
    return sendJson(res, 200, { service: "alert-service", status: "ok" });
  }
  if (req.method === "GET" && url.pathname === "/alerts") {
    const items = readStore(filePath);
    return sendJson(res, 200, evaluateAlerts(items));
  }

  return sendJson(res, 404, { error: "Route not found" });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const server = http.createServer((req, res) => {
    handleAlertRequest(req, res).catch((err) => {
      sendJson(res, 500, { error: err.message || "Internal server error" });
    });
  });
  server.listen(PORT, () => {
    console.log(`freshbar-alert-service listening on port ${PORT}`);
  });
}

