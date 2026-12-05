/* ==========================================================================
   FreshBar Frontend Application (Zero-Build, XSS-Safe DOM APIs)
   Light-Frame Dark Bento Edition
   ========================================================================== */

const PIN_STORAGE_KEY = "freshbar_shift_pin";
const HEALTH_POLL_MS = 15000;

const state = {
  activeCategory: "ALL",
  activeAlertFilter: "ALL",
  items: [],
  alerts: {
    checkedAt: null,
    summary: { totalBatches: 0, expiredCount: 0, fefoCount: 0, belowParCount: 0 },
    expired: [],
    fefoUseFirst: [],
    belowPar: [],
  },
  alertServiceOk: true,
};

/* ---------- DOM Helpers (XSS-Safe) ---------- */
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function createCategorySvg(category) {
  const svgNS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");

  const path = document.createElementNS(svgNS, "path");
  if (category === "DAIRY") {
    path.setAttribute("d", "M8 2h8l2 5v13a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V7l2-5z");
  } else if (category === "SYRUP") {
    path.setAttribute("d", "M10 2h4v4l3 3v11a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V9l3-3V2z");
  } else if (category === "BEANS") {
    path.setAttribute("d", "M12 3a7 9 0 1 0 0 18 7 9 0 0 0 0-18zm0 0c2 4-2 8 0 18");
  } else {
    path.setAttribute("d", "M6 8h12l-1 13H7L6 8zm3-4h6l1 4H8l1-4z");
  }
  svg.appendChild(path);
  return svg;
}

function setStatus(msg, isError = false) {
  const node = document.getElementById("statusMsg");
  node.textContent = msg;
  node.classList.toggle("status-feedback--error", isError);
}

/* ---------- Shift PIN (X-API-Key) ---------- */
function getShiftPin() {
  return sessionStorage.getItem(PIN_STORAGE_KEY) || "";
}

function updatePinUi() {
  const pin = getShiftPin();
  const btn = document.getElementById("pinToggleBtn");
  const label = document.getElementById("pinBtnLabel");
  if (pin) {
    btn.classList.add("btn-canvas--unlocked");
    label.textContent = "PIN Unlocked";
  } else {
    btn.classList.remove("btn-canvas--unlocked");
    label.textContent = "Shift PIN";
  }
}

function openPinPopover(message = "") {
  const popover = document.getElementById("pinPopover");
  const toggleBtn = document.getElementById("pinToggleBtn");
  const msgNode = document.getElementById("pinMsg");
  popover.hidden = false;
  toggleBtn.setAttribute("aria-expanded", "true");
  msgNode.textContent = message;
  document.getElementById("pinInput").focus();
}

function closePinPopover() {
  const popover = document.getElementById("pinPopover");
  const toggleBtn = document.getElementById("pinToggleBtn");
  popover.hidden = true;
  toggleBtn.setAttribute("aria-expanded", "false");
  document.getElementById("pinMsg").textContent = "";
}

async function apiWrite(url, method, body) {
  const headers = {};
  const pin = getShiftPin();
  if (pin) headers["X-API-Key"] = pin;
  if (body !== undefined) headers["Content-Type"] = "application/json";

  const res = await fetch(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (res.status === 401) {
    openPinPopover("401 Unauthorized — enter valid Shift PIN.");
    setStatus("Write blocked (401): unlock Shift PIN in header.", true);
    throw new Error("Unauthorized (401)");
  }
  return res;
}

/* ---------- Microservice Health Polling ---------- */
async function checkHealth() {
  const stockDot = document.getElementById("stockHealthDot");
  const alertDot = document.getElementById("alertHealthDot");

  try {
    const res = await fetch("/health/stock", { cache: "no-store" });
    stockDot.className = res.ok ? "status-dot status-dot--ok" : "status-dot status-dot--down";
  } catch {
    stockDot.className = "status-dot status-dot--down";
  }

  try {
    const res = await fetch("/health/alerts", { cache: "no-store" });
    state.alertServiceOk = res.ok;
    alertDot.className = res.ok ? "status-dot status-dot--ok" : "status-dot status-dot--down";
  } catch {
    state.alertServiceOk = false;
    alertDot.className = "status-dot status-dot--down";
  }

  document.getElementById("degradedBanner").hidden = state.alertServiceOk;
}

/* ---------- Classification & Filtering ---------- */
function classifyItem(item) {
  const isExpired = state.alerts.expired.some((x) => x.batchId === item.batchId);
  const isFefo = !isExpired && state.alerts.fefoUseFirst.some((x) => x.batchId === item.batchId);
  const isBelowPar = state.alerts.belowPar.some((x) => x.batchId === item.batchId);
  const isSafe = !isExpired && !isFefo && !isBelowPar;
  return { isExpired, isFefo, isBelowPar, isSafe };
}

function matchesAlertFilter(item) {
  const f = state.activeAlertFilter;
  if (f === "ALL") return true;
  const cls = classifyItem(item);
  if (f === "EXPIRED") return cls.isExpired;
  if (f === "FEFO") return cls.isFefo;
  if (f === "BELOW_PAR") return cls.isBelowPar;
  if (f === "SAFE") return cls.isSafe;
  return true;
}

function setAlertFilter(filter) {
  state.activeAlertFilter = filter;
  document.querySelectorAll("[data-alert-filter]").forEach((node) => {
    const active = node.dataset.alertFilter === filter;
    if (node.classList.contains("bento-card")) {
      node.classList.toggle("bento-card--active", active);
    } else if (node.classList.contains("stage-tile")) {
      node.classList.toggle("stage-tile--active", active);
    }
  });

  const bar = document.getElementById("activeFilterBar");
  const text = document.getElementById("activeFilterText");
  if (filter === "ALL") {
    bar.hidden = true;
  } else {
    bar.hidden = false;
    text.textContent = `FILTER: ${filter.replace("_", " ")}`;
  }

  renderBatchList();
}

/* ---------- Render KPIs & Segmented Visibility Bar ---------- */
function renderAnalytics() {
  const total = state.alerts.summary?.totalBatches ?? state.items.length;
  const expired = state.alerts.summary?.expiredCount ?? 0;
  const fefo = state.alerts.summary?.fefoCount ?? 0;
  const belowPar = state.alerts.summary?.belowParCount ?? 0;
  const safe = Math.max(0, total - expired - fefo);

  document.getElementById("statTotal").textContent = String(total);
  document.getElementById("statExpired").textContent = String(expired);
  document.getElementById("statFefo").textContent = String(fefo);
  document.getElementById("statPar").textContent = String(belowPar);

  const pct = (n) => (total > 0 ? Math.round((n / total) * 100) : 0);
  const pExp = pct(expired);
  const pFefo = pct(fefo);
  const pSafe = total > 0 ? Math.max(0, 100 - pExp - pFefo) : 0;

  document.getElementById("flowExpired").textContent = String(expired);
  document.getElementById("flowFefo").textContent = String(fefo);
  document.getElementById("flowSafe").textContent = String(safe);
  document.getElementById("pctExpired").textContent = `${pExp}%`;
  document.getElementById("pctFefo").textContent = `${pFefo}%`;
  document.getElementById("pctSafe").textContent = `${pSafe}%`;

  const barExp = document.getElementById("barExpired");
  const barFefo = document.getElementById("barFefo");
  const barSafe = document.getElementById("barSafe");
  const barEmpty = document.getElementById("barEmpty");

  if (total === 0) {
    barExp.style.width = "0%";
    barFefo.style.width = "0%";
    barSafe.style.width = "0%";
    barEmpty.style.display = "block";
  } else {
    barEmpty.style.display = "none";
    barExp.style.width = `${pExp}%`;
    barFefo.style.width = `${pFefo}%`;
    barSafe.style.width = `${pSafe}%`;
  }

  const ts = state.alerts.checkedAt
    ? new Date(state.alerts.checkedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })
    : "OFFLINE";
  document.getElementById("lifecycleTimestamp").textContent = `SYNC: ${ts}`;

  renderZoneBreakdown();
}

function renderZoneBreakdown() {
  const container = document.getElementById("zoneBars");
  container.replaceChildren();

  const zones = ["CHILLER", "BAR", "DRY_STORE"];
  for (const zone of zones) {
    const zoneItems = state.items.filter((i) => i.storageZone === zone);
    const totalQty = zoneItems.reduce((sum, i) => sum + Number(i.qty || 0), 0);
    const totalPar = zoneItems.reduce((sum, i) => sum + Number(i.parLevel || 0), 0);
    const ratio = totalPar > 0 ? Math.min(100, Math.round((totalQty / totalPar) * 100)) : (zoneItems.length ? 100 : 0);

    const tile = el("div", "zone-tile");

    const top = el("div", "micro-header", zone);
    const num = el("div", "zone-tile__pct tabular-num", `${ratio}%`);
    const meta = el("div", "mono-tag", `${zoneItems.length} batches`);

    const bar = el("div", "zone-tile__bar");
    const fill = el("div", ratio >= 80 ? "zone-tile__fill" : "zone-tile__fill zone-tile__fill--low");
    fill.style.width = `${ratio}%`;
    bar.appendChild(fill);

    tile.appendChild(top);
    tile.appendChild(num);
    tile.appendChild(meta);
    tile.appendChild(bar);
    container.appendChild(tile);
  }
}

/* ---------- Render Batch List (XSS-Safe) ---------- */
function renderBatchList() {
  const container = document.getElementById("batchList");
  container.replaceChildren();

  const filtered = state.items.filter(matchesAlertFilter);
  document.getElementById("queueCountTag").textContent = `${filtered.length} ITEMS`;

  if (!filtered.length) {
    const empty = el(
      "div",
      "empty-state",
      state.items.length
        ? "No batches match the active filter. Click Clear to view all."
        : 'No batches yet. Add one on the left or click "Seed Demo".'
    );
    container.appendChild(empty);
    return;
  }

  for (const item of filtered) {
    const row = el("div", "batch-row");
    const cls = classifyItem(item);

    // 6px neon status dot in top-right corner
    const dot = el("span", "batch-row__dot");
    dot.setAttribute("aria-hidden", "true");
    if (cls.isExpired) {
      dot.style.background = "var(--neon-expired)";
    } else if (cls.isFefo) {
      dot.style.background = "var(--neon-fefo)";
    } else {
      dot.style.background = "var(--neon-healthy)";
    }
    row.appendChild(dot);

    const info = el("div", "batch-row__info");
    const titleLine = el("div", "batch-row__title-line");
    titleLine.appendChild(createCategorySvg(item.category));
    titleLine.appendChild(el("span", "batch-row__name", item.itemName));

    // Minimalist monochrome status label + optional restock indicator
    const statusLabel = cls.isExpired
      ? "EXPIRED"
      : cls.isFefo
      ? "USE FIRST"
      : "HEALTHY";
    titleLine.appendChild(el("span", "batch-row__flag", `· ${statusLabel}`));

    if (cls.isBelowPar) {
      const parFlag = el("span", "batch-row__flag");
      const parDot = el("span", "status-dot");
      parDot.style.background = "var(--neon-restock)";
      parFlag.appendChild(parDot);
      parFlag.appendChild(document.createTextNode("< PAR"));
      titleLine.appendChild(parFlag);
    }

    const meta = el("div", "batch-row__meta");
    meta.appendChild(el("span", null, item.batchId));
    meta.appendChild(el("span", null, `· ${item.category}`));
    meta.appendChild(el("span", null, `· ${item.storageZone}`));
    meta.appendChild(el("span", null, `· Par ${item.parLevel} ${item.unit}`));
    meta.appendChild(el("span", null, `· Exp ${item.expiryDate || "N/A"}`));

    info.appendChild(titleLine);
    info.appendChild(meta);

    const controls = el("div", "batch-row__controls");
    const stepper = el("div", "qty-stepper");

    const decBtn = el("button", "qty-btn", "-");
    decBtn.type = "button";
    decBtn.setAttribute("aria-label", `Decrease quantity for ${item.itemName}`);
    decBtn.addEventListener("click", () => adjustQty(item.batchId, Math.max(0, Number(item.qty) - 1)));

    const readout = el("span", "qty-readout", `${item.qty} ${item.unit}`);

    const incBtn = el("button", "qty-btn", "+");
    incBtn.type = "button";
    incBtn.setAttribute("aria-label", `Increase quantity for ${item.itemName}`);
    incBtn.addEventListener("click", () => adjustQty(item.batchId, Number(item.qty) + 1));

    stepper.appendChild(decBtn);
    stepper.appendChild(readout);
    stepper.appendChild(incBtn);

    const editBtn = el("button", "btn-dark-sm", "Edit");
    editBtn.type = "button";
    editBtn.addEventListener("click", () => openEditModal(item));

    const disposeBtn = el("button", "btn-dark-sm btn-dark-sm--danger", "Dispose");
    disposeBtn.type = "button";
    disposeBtn.addEventListener("click", () => deleteBatch(item.batchId));

    controls.appendChild(stepper);
    controls.appendChild(editBtn);
    controls.appendChild(disposeBtn);

    row.appendChild(info);
    row.appendChild(controls);
    container.appendChild(row);
  }
}

/* ---------- Data Loading ---------- */
async function loadData() {
  try {
    const [stockRes, alertRes] = await Promise.all([
      fetch(`/stock?category=${encodeURIComponent(state.activeCategory)}`),
      fetch("/alerts").catch(() => null),
    ]);

    if (!stockRes.ok) {
      throw new Error(`stock-service returned ${stockRes.status}`);
    }
    const stockData = await stockRes.json();
    state.items = stockData.items || [];

    if (alertRes && alertRes.ok) {
      state.alerts = await alertRes.json();
      state.alertServiceOk = true;
    } else {
      state.alertServiceOk = false;
      state.alerts = {
        checkedAt: null,
        summary: { totalBatches: state.items.length, expiredCount: 0, fefoCount: 0, belowParCount: 0 },
        expired: [],
        fefoUseFirst: [],
        belowPar: [],
      };
    }

    document.getElementById("degradedBanner").hidden = state.alertServiceOk;
    renderAnalytics();
    renderBatchList();
  } catch (err) {
    setStatus(`Error loading data: ${err.message}`, true);
  }
}

/* ---------- CRUD Actions ---------- */
async function adjustQty(batchId, qty) {
  try {
    const res = await apiWrite(`/stock/${encodeURIComponent(batchId)}`, "PUT", { qty });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      setStatus(err.error || "Failed to update quantity.", true);
      return;
    }
    setStatus(`Updated ${batchId} qty to ${qty}.`);
    await loadData();
  } catch {
    // 401 handled in apiWrite
  }
}

async function deleteBatch(batchId) {
  try {
    const res = await apiWrite(`/stock/${encodeURIComponent(batchId)}`, "DELETE");
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      setStatus(err.error || "Failed to dispose batch.", true);
      return;
    }
    setStatus(`Disposed ${batchId}.`);
    await loadData();
  } catch {
    // 401 handled in apiWrite
  }
}

function openEditModal(item) {
  document.getElementById("editBatchId").value = item.batchId;
  document.getElementById("editItemName").value = item.itemName;
  document.getElementById("editCategory").value = item.category;
  document.getElementById("editStorageZone").value = item.storageZone;
  document.getElementById("editQty").value = item.qty;
  document.getElementById("editParLevel").value = item.parLevel;
  document.getElementById("editUnit").value = item.unit;
  document.getElementById("editExpiryDate").value = item.expiryDate || "";
  document.getElementById("editModal").hidden = false;
  document.getElementById("editItemName").focus();
}

function closeEditModal() {
  document.getElementById("editModal").hidden = true;
}

/* ---------- Event Wiring ---------- */
function wireEvents() {
  document.getElementById("addForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const category = document.getElementById("category").value;
    const payload = {
      itemName: document.getElementById("itemName").value,
      category,
      storageZone: document.getElementById("storageZone").value,
      qty: Number(document.getElementById("qty").value),
      parLevel: Number(document.getElementById("parLevel").value),
      unit: document.getElementById("unit").value,
      expiryDate: category === "PACKAGING" ? null : document.getElementById("expiryDate").value || null,
    };

    try {
      const res = await apiWrite("/stock", "POST", payload);
      if (res.ok) {
        e.target.reset();
        setStatus("Batch added to FEFO queue.");
        await loadData();
      } else {
        const err = await res.json().catch(() => ({}));
        setStatus(`Error: ${err.error || res.status}`, true);
      }
    } catch {
      // 401 handled in apiWrite
    }
  });

  document.getElementById("editForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const batchId = document.getElementById("editBatchId").value;
    const category = document.getElementById("editCategory").value;
    const payload = {
      itemName: document.getElementById("editItemName").value,
      category,
      storageZone: document.getElementById("editStorageZone").value,
      qty: Number(document.getElementById("editQty").value),
      parLevel: Number(document.getElementById("editParLevel").value),
      unit: document.getElementById("editUnit").value,
      expiryDate: category === "PACKAGING" ? null : document.getElementById("editExpiryDate").value || null,
    };

    try {
      const res = await apiWrite(`/stock/${encodeURIComponent(batchId)}`, "PUT", payload);
      if (res.ok) {
        closeEditModal();
        setStatus(`Saved changes for ${batchId}.`);
        await loadData();
      } else {
        const err = await res.json().catch(() => ({}));
        setStatus(`Edit error: ${err.error || res.status}`, true);
      }
    } catch {
      // 401 handled in apiWrite
    }
  });

  document.getElementById("editCloseBtn").addEventListener("click", closeEditModal);
  document.getElementById("editCancelBtn").addEventListener("click", closeEditModal);
  document.getElementById("editModal").addEventListener("click", (e) => {
    if (e.target.id === "editModal") closeEditModal();
  });

  document.getElementById("seedBtn").addEventListener("click", async () => {
    const addDays = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
    const demo = [
      { itemName: "Oatside Oat Milk 1L", category: "DAIRY", storageZone: "CHILLER", qty: 4, parLevel: 6, unit: "carton", expiryDate: addDays(2) },
      { itemName: "Gula Aren House Mix", category: "SYRUP", storageZone: "BAR", qty: 2, parLevel: 2, unit: "bottle", expiryDate: addDays(1) },
      { itemName: "Arabica House Blend", category: "BEANS", storageZone: "DRY_STORE", qty: 3, parLevel: 2, unit: "kg", expiryDate: addDays(14) },
      { itemName: "16oz Iced Cups", category: "PACKAGING", storageZone: "DRY_STORE", qty: 2, parLevel: 4, unit: "sleeve", expiryDate: null },
    ];
    try {
      for (const item of demo) {
        await apiWrite("/stock", "POST", item);
      }
      setStatus("Seeded 4 realistic cafe batches.");
      await loadData();
    } catch {
      // 401 handled in apiWrite
    }
  });

  document.getElementById("refreshBtn").addEventListener("click", async () => {
    await Promise.all([checkHealth(), loadData()]);
    setStatus("Synced with stock-service & alert-service.");
  });

  document.querySelectorAll(".filter-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.activeCategory = btn.dataset.cat;
      document.querySelectorAll(".filter-tab").forEach((b) => {
        b.classList.toggle("filter-tab--active", b === btn);
      });
      loadData();
    });
  });

  document.querySelectorAll("[data-alert-filter]").forEach((node) => {
    node.addEventListener("click", () => {
      const target = node.dataset.alertFilter;
      const next = state.activeAlertFilter === target && target !== "ALL" ? "ALL" : target;
      setAlertFilter(next);
    });
  });

  document.getElementById("clearAlertFilterBtn").addEventListener("click", () => setAlertFilter("ALL"));

  document.getElementById("pinToggleBtn").addEventListener("click", () => {
    const popover = document.getElementById("pinPopover");
    if (popover.hidden) openPinPopover();
    else closePinPopover();
  });

  document.getElementById("pinForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const val = document.getElementById("pinInput").value.trim();
    if (!val) return;
    sessionStorage.setItem(PIN_STORAGE_KEY, val);
    document.getElementById("pinInput").value = "";
    updatePinUi();
    closePinPopover();
    setStatus("Shift PIN saved for this session.");
  });

  document.getElementById("pinClearBtn").addEventListener("click", () => {
    sessionStorage.removeItem(PIN_STORAGE_KEY);
    updatePinUi();
    closePinPopover();
    setStatus("Shift PIN cleared (locked).");
  });

  document.getElementById("pinCloseBtn").addEventListener("click", closePinPopover);
}

/* ---------- Init ---------- */
updatePinUi();
wireEvents();
checkHealth();
loadData();
setInterval(checkHealth, HEALTH_POLL_MS);
