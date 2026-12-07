const STORE_EMAIL = "kaklotar.brothers@gmail.com"; 
const SHEET_ID = "1ioCvrQBjfpWHc_zG2kNSR70HT1UANF_b7tDtQLlh4P8";
// This is the TAB name at the bottom of the spreadsheet, not the spreadsheet file name.
const SHEET_NAME = "Kailu Creation Orders Management";
const ORDER_LEDGER_SHEET_NAME = "_KAILU_Order_Request_Log";

// Required order layout: A:R (18 columns), in the exact order supplied.
const HEADERS = [
  "Timestamp", "Order ID", "Customer Name", "Email", "Mobile Number", "SKU", "Items", "Size", "Qty",
  "House No. / Building", "Landmark", "Road / Area / Colony", "Pincode", "City", "State",
  "Payment Method", "Total (INR)", "Order Status"
];

function doGet(e) {
  const p = (e && e.parameter) ? e.parameter : {};
  const action = String(p.action || "");
  const verificationId = String(p.orderId || "").trim();

  // Both transports are read-only. JSONP is the primary path; verifyFrame is a
  // compatibility path for older mobile browsers that report script.onerror on
  // the Apps Script redirect.
  if ((action === "verify" || action === "verifyFrame") && verificationId) {
    const response = getOrderVerificationResult_(verificationId);

    if (action === "verifyFrame") {
      const nonce = String(p.nonce || "");
      if (!/^[A-Za-z0-9_-]{1,100}$/.test(nonce)) {
        return HtmlService.createHtmlOutput("Invalid verification nonce.");
      }

      const message = {
        type: "KAILU_ORDER_VERIFY_RESULT",
        requestId: verificationId,
        orderId: verificationId,
        nonce: nonce,
        result: response
      };
      // Escape HTML-sensitive characters before embedding JSON into an inline
      // script; response strings must never be able to close this script element.
      const messageJson = JSON.stringify(message)
        .replace(/</g, "\\u003c")
        .replace(/>/g, "\\u003e")
        .replace(/&/g, "\\u0026")
        .replace(/\u2028/g, "\\u2028")
        .replace(/\u2029/g, "\\u2029");
      const html = '<!doctype html><html><head><meta charset="utf-8"></head><body>' +
        '<script>(function(){var m=' + messageJson +
        ';try{if(window.parent&&window.parent!==window){window.parent.postMessage(m,"*");}}catch(e){}})();<\/script>' +
        '</body></html>';
      return HtmlService.createHtmlOutput(html)
        .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
    }

    const callback = String(p.callback || "");
    if (!/^kailuOrderVerify_[A-Za-z0-9_]+$/.test(callback)) {
      return ContentService.createTextOutput("Invalid verification callback.");
    }
    return ContentService.createTextOutput(callback + "(" + JSON.stringify(response) + ");")
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }

  return ContentService.createTextOutput("KAILU CREATION order endpoint is running.");
}

function getOrderVerificationResult_(orderId) {
  let response = {
    ok: false,
    pending: true,
    code: "ORDER_PENDING",
    message: "Order save is not confirmed yet."
  };

  // Check each confirmation source independently. A CacheService error must
  // not prevent the persistent ledger or the actual Orders tab from verifying
  // a row that has already been appended successfully.
  try {
    const cachedResult = CacheService.getScriptCache().get(orderCacheKey_(orderId));
    if (cachedResult) {
      try { response = JSON.parse(cachedResult); }
      catch (_) { response = { ok: true, orderId: cachedResult }; }
      if (response && response.ok === true && response.orderId) return response;
    }
  } catch (cacheVerifyError) {
    console.error("Order verification cache lookup failed:", cacheVerifyError);
  }

  try {
    const ledgerResult = findOrderLedger_(orderId);
    if (ledgerResult && ledgerResult.ok === true && ledgerResult.orderId) return ledgerResult;
  } catch (ledgerVerifyError) {
    console.error("Order verification ledger lookup failed:", ledgerVerifyError);
  }

  // Last-resort, read-only confirmation from the primary Orders tab. This is
  // needed only when cache and ledger confirmation are unavailable; it does
  // not append, edit, or otherwise change any spreadsheet data.
  try {
    const sheetResult = findSavedOrderRow_(orderId);
    if (sheetResult && sheetResult.ok === true && sheetResult.orderId) return sheetResult;
  } catch (sheetVerifyError) {
    console.error("Order verification Orders-tab lookup failed:", sheetVerifyError);
  }

  return response;
}

// Run this once manually after updating the script to migrate/prepare the existing tab.
// Existing order rows are mapped by their header names and retained.
function setupOrdersSheet() {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const ss = SpreadsheetApp.openById(SHEET_ID);
    let sheet = ss.getSheetByName(SHEET_NAME);
    if (!sheet) {
      const oldNamedTab = ss.getSheetByName("Orders");
      if (oldNamedTab) {
        sheet = oldNamedTab;
        sheet.setName(SHEET_NAME);
      } else {
        sheet = ss.insertSheet(SHEET_NAME);
      }
    }
    ensureOrderSchema_(sheet);
    ensureOrderLedgerSheet_(ss);
    return "Orders tab is ready. Existing rows and extra columns were preserved; missing fields were appended by header name.";
  } finally {
    lock.releaseLock();
  }
}

function doPost(e) {
  const requestPayload = getRequestPayload_(e);
  const trackingAction = String(requestPayload.action || "").trim();
  if (trackingAction) return handleTrackingApi_(requestPayload, trackingAction);

  // Legacy order submission is intentionally kept as the default path.
  const lock = LockService.getScriptLock();
  let lockAcquired = false;
  let orderIdForVerification = "";
  try {
    lock.waitLock(15000);
    lockAcquired = true;
    const p = (e && e.parameter) ? e.parameter : {};
    // One official Order ID is created in script.js and used in all systems.
    const orderId = String(p.orderId || "").trim();
    orderIdForVerification = orderId;
    if (!/^KC-\d{8}-\d{6}-[A-F0-9]{6}$/.test(orderId)) {
      return rejectOrder_(orderId, "Invalid or missing Order ID. Please refresh the page and try again.");
    }
    const cache = CacheService.getScriptCache();
    const cacheKey = orderCacheKey_(orderId);
    const required = ["customerName", "mobileNumber", "size", "houseBuilding", "roadArea", "pincode", "city", "state", "total", "items"];
    const missing = required.filter(k => !String(p[k] || "").trim());
    if (missing.length) return rejectOrder_(orderId, "Missing fields: " + missing.join(", ") + ".");
    if (!/^\d{6}$/.test(String(p.pincode).trim())) return rejectOrder_(orderId, "Invalid pincode. Please enter a 6-digit PIN code.");
    if (!/^[6-9]\d{9}$/.test(String(p.mobileNumber).trim())) return rejectOrder_(orderId, "Invalid mobile number. Please enter a valid 10-digit Indian mobile number.");
    const total = Number(p.total);
    if (!Number.isFinite(total) || total < 0) return rejectOrder_(orderId, "Invalid order total.");

    let items;
    try { items = JSON.parse(p.items); }
    catch (_) { return rejectOrder_(orderId, "Order items could not be read. Please refresh and try again."); }
    if (!Array.isArray(items) || !items.length) return rejectOrder_(orderId, "No order items were provided.");

    // A retry with the same orderId returns the original confirmed order,
    // preventing duplicate rows when the browser loses a response after saving.
    if (cacheKey) {
      const priorResultText = cache.get(cacheKey);
      if (priorResultText) {
        let priorResult = null;
        try { priorResult = JSON.parse(priorResultText); } catch (_) { priorResult = { ok: true, orderId: priorResultText }; }
        if (priorResult && priorResult.ok === true && priorResult.orderId) {
          return output_({ ok: true, orderId: priorResult.orderId, duplicate: true });
        }
        // A cached failure is not a saved order; permit the customer to retry the same request ID.
        cache.remove(cacheKey);
      }
      const ledgerPrior = findOrderLedger_(orderId);
      if (ledgerPrior && ledgerPrior.ok === true && ledgerPrior.orderId) {
        try { cache.put(cacheKey, JSON.stringify(ledgerPrior), 21600); } catch (_) {}
        return output_({ ok: true, orderId: ledgerPrior.orderId, duplicate: true });
      }
    }

    const now = new Date();

    const itemSummary = items.map(item => {
      const name = item.productName || item.name || "Product";
      const sku = getItemSku_(item) || "SKU not provided";
      const size = item.size || "-";
      const color = String(item.color || "").trim();
      const quantity = getItemQty_(item);
      const unitPrice = Number(item.unitPrice);
      const lineTotal = (item.lineTotal !== undefined && item.lineTotal !== null)
        ? Number(item.lineTotal)
        : (Number.isFinite(unitPrice) ? unitPrice * quantity : "-");
      return `${name} | SKU ${sku} | Color ${color || "-"} | Size ${size} | Qty ${quantity || "-"} | Unit ₹${Number.isFinite(unitPrice) ? unitPrice : "-"} | Line Total ₹${Number.isFinite(lineTotal) ? lineTotal : "-"}`;
    }).join("\n");

    // Keep one row per order in the required 18-column layout. Multi-product SKU,
    // item, size and quantity details are retained as joined summaries in their columns.
    const skuSummary = Array.from(new Set(items.map(getItemSku_).filter(Boolean))).join(", ");
    const itemQtyTotal = items.reduce((sum, item) => sum + getItemQty_(item), 0);
    const qtyValue = itemQtyTotal || Number(p.qty || p.quantity || 0) || "";
    const sizeSummary = String(p.size || Array.from(new Set(items.map(item => String(item.size || "").trim()).filter(Boolean))).join(", "));
    const paymentMethod = String(p.paymentMethod || p.payment_method || "Cash on Delivery (COD)").trim() || "Cash on Delivery (COD)";

    const ss = SpreadsheetApp.openById(SHEET_ID);
    let sheet = ss.getSheetByName(SHEET_NAME);
    if (!sheet) {
      const allSheets = ss.getSheets();
      if (allSheets.length === 1 && allSheets[0].getLastRow() === 0) {
        sheet = allSheets[0];
        sheet.setName(SHEET_NAME);
      } else {
        sheet = ss.insertSheet(SHEET_NAME);
      }
    }
    ensureOrderSchema_(sheet);

    const rowFields = {
      "Timestamp": now,
      "Order ID": orderId,
      "Customer Name": safeCell_(p.customerName),
      "Email": safeCell_(String(p.email || p.customerEmail || p.emailAddress || "").trim()),
      "Mobile Number": String(p.mobileNumber).trim(),
      "SKU": safeCell_(skuSummary),
      "Items": safeCell_(itemSummary),
      "Size": safeCell_(sizeSummary),
      "Qty": qtyValue,
      "House No. / Building": safeCell_(p.houseBuilding),
      "Landmark": safeCell_(p.landmark || ""),
      "Road / Area / Colony": safeCell_(p.roadArea),
      "Pincode": String(p.pincode).trim(),
      "City": safeCell_(p.city),
      "State": safeCell_(p.state),
      "Payment Method": safeCell_(paymentMethod),
      "Total (INR)": total,
      "Order Status": "New"
    };

    const savedRow = appendOrderRowByHeader_(sheet, rowFields);
    // Formatting is helpful, but must not turn a successfully appended order into a false failure.
    try {
      const columns = getHeaderMap_(sheet);
      ["Timestamp", "Mobile Number", "Pincode"].forEach(name => {
        const col = headerColumn_(columns, name);
        if (col) sheet.getRange(savedRow, col).setNumberFormat(name === "Timestamp" ? "dd/MM/yyyy HH:mm:ss" : "@");
      });
    } catch (formatError) {
      console.error("Order row saved, but number formatting failed:", formatError);
    }

    // Cache idempotency only after appendRow completed, so verification means the row was saved.
    if (cacheKey) {
      const confirmed = { ok: true, orderId: orderId };
      try { cache.put(cacheKey, JSON.stringify(confirmed), 21600); }
      catch (cacheWriteError) { console.error("Order row saved, but its verification cache could not be written:", cacheWriteError); }
      try { recordOrderLedger_(ss, orderId, orderId, now); }
      catch (ledgerError) {
        // Cache confirmation is already written; report this degradation in logs.
        console.error("Order row saved, but the persistent request ledger could not be updated:", ledgerError);
      }
    }

    const body = [
      "New order received for KAILU CREATION", "",
      "Order ID: " + orderId,
      "Customer: " + p.customerName,
      "Email: " + (String(p.email || p.customerEmail || p.emailAddress || "").trim() || "Not provided"),
      "Mobile Number: " + p.mobileNumber,
      "SKU: " + (skuSummary || "Not provided by website"),
      "Items:", itemSummary, "",
      "Total Quantity: " + (qtyValue || "Not provided"),
      "Size: " + (sizeSummary || "Not provided"),
      "House No. / Building Name: " + p.houseBuilding,
      "Landmark: " + (String(p.landmark || "").trim() || "Not provided"),
      "Road Name / Area / Colony: " + p.roadArea,
      "Pincode: " + p.pincode,
      "City: " + p.city,
      "State: " + p.state,
      "Payment: " + paymentMethod,
      "Total: ₹" + total, "",
      "Please confirm stock, delivery and COD availability."
    ].join("\n");

    // Email is a notification only. A MailApp error must not make a saved order appear failed.
    if (STORE_EMAIL && STORE_EMAIL.indexOf("@") > 0 && STORE_EMAIL !== "YOUR_EMAIL@example.com") {
      try { MailApp.sendEmail(STORE_EMAIL, `New KAILU CREATION order ${orderId} — ₹${total}`, body); }
      catch (mailError) { console.error("Order row saved, but notification email failed:", mailError); }
    }
    return output_({ ok: true, orderId: orderId });
  } catch (err) {
    console.error(err);
    const errorMessage = String(err && err.message ? err.message : err);
    rememberOrderFailure_(orderIdForVerification, errorMessage);
    return output_({ ok: false, message: errorMessage });
  } finally {
    if (lockAcquired) {
      try { lock.releaseLock(); } catch (_) { /* lock is already released */ }
    }
  }
}

// Migrates rows by matching header names, so adding/reordering columns does not
// shift old values into the wrong fields. Existing order history is retained.
function ensureOrderSchema_(sheet) {
  // Preserve every existing column and row. Never clear/rebuild a live Orders tab.
  // Canonical fields are matched by header name/known aliases, and missing fields
  // are appended to the right of all existing columns (including AWB/other data).
  let lastCol = Math.max(sheet.getLastColumn(), 1);
  let headers = sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0];
  const hasAnyHeader = headers.some(value => String(value || "").trim());

  if (!hasAnyHeader) {
    sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
    lastCol = HEADERS.length;
    headers = HEADERS.slice();
  } else {
    const missing = HEADERS.filter(name => !headerColumnFromRow_(headers, name));
    // AWB ID and cancellation time are optional additions, but when absent they
    // are safely placed after all existing columns rather than shifting anything.
    ["AWB ID", "Cancellation Date/Time"].forEach(name => {
      if (!headerColumnFromRow_(headers, name) && !missing.some(item => normalizeHeader_(item) === normalizeHeader_(name))) {
        missing.push(name);
      }
    });
    if (missing.length) {
      sheet.getRange(1, lastCol + 1, 1, missing.length).setValues([missing]);
      headers = headers.concat(missing);
    }
  }

  sheet.setFrozenRows(1);
  try { sheet.getRange(1, 1, 1, sheet.getLastColumn()).setFontWeight("bold"); } catch (_) {}
  return getHeaderMap_(sheet);
}

function headerAliases_() {
  return {
    "timestamp": ["timestamp", "order date", "date"],
    "order id": ["order id", "order number", "order no"],
    "customer name": ["customer name", "name", "full name"],
    "email": ["email", "email address", "customer email", "customer email address", "e mail"],
    "mobile number": ["mobile number", "customer mobile", "phone", "phone number", "mobile"],
    "sku": ["sku", "product sku", "sku code", "item sku", "sku new column", "sku new colun"],
    "items": ["items", "item", "product", "products", "order items"],
    "size": ["size", "sizes", "product size"],
    "qty": ["qty", "quantity", "total quantity", "order quantity", "qty new column", "qty new colun"],
    "house no building": ["house no. / building", "house no. / building name", "house / building", "house building"],
    "landmark": ["landmark", "nearby landmark"],
    "road area colony": ["road / area / colony", "road name / area / colony", "road area", "address"],
    "pincode": ["pincode", "pin code", "postal code", "zip code"],
    "city": ["city", "district"],
    "state": ["state", "state name"],
    "payment method": ["payment method", "payment", "mode of payment"],
    "total inr": ["total (inr)", "total", "total amount"],
    "order status": ["order status", "status"],
    "awb id": ["awb id", "awb", "tracking number", "waybill number"],
    "cancellation date time": ["cancellation date/time", "cancellation date", "cancelled at"]
  };
}

function headerColumnFromRow_(headers, name) {
  const wanted = normalizeHeader_(name);
  const aliases = headerAliases_()[wanted] || [name];
  const wantedKeys = aliases.map(normalizeHeader_);
  for (let i = 0; i < headers.length; i++) {
    if (wantedKeys.indexOf(normalizeHeader_(headers[i])) >= 0) return i + 1;
  }
  return 0;
}

function getHeaderMap_(sheet) {
  const lastCol = Math.max(sheet.getLastColumn(), 1);
  const headers = sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0];
  const map = {};
  headers.forEach((header, index) => {
    const key = normalizeHeader_(header);
    if (key && map[key] === undefined) map[key] = index + 1;
  });
  return map;
}

function headerColumn_(map, name) {
  const key = normalizeHeader_(name);
  if (map[key]) return map[key];
  const aliases = headerAliases_()[key] || [];
  for (const alias of aliases) {
    const aliasColumn = map[normalizeHeader_(alias)];
    if (aliasColumn) return aliasColumn;
  }
  return 0;
}

function appendOrderRowByHeader_(sheet, fields) {
  const headerMap = getHeaderMap_(sheet);
  const lastCol = sheet.getLastColumn();
  const row = Array(lastCol).fill("");
  Object.keys(fields).forEach(name => {
    const col = headerColumn_(headerMap, name);
    if (col) row[col - 1] = fields[name];
  });
  const targetRow = sheet.getLastRow() + 1;
  sheet.getRange(targetRow, 1, 1, lastCol).setValues([row]);
  return targetRow;
}

// A separate hidden sheet stores idempotency keys without changing the public
// 18-column Orders layout. This survives CacheService eviction and lost responses.
function ensureOrderLedgerSheet_(ss) {
  let ledger = ss.getSheetByName(ORDER_LEDGER_SHEET_NAME);
  if (!ledger) {
    ledger = ss.insertSheet(ORDER_LEDGER_SHEET_NAME);
    ledger.getRange(1, 1, 1, 3).setValues([["Order ID", "Original Order ID", "Saved At"]]);
    ledger.setFrozenRows(1);
    ledger.hideSheet();
  } else if (ledger.getLastRow() === 0) {
    ledger.getRange(1, 1, 1, 3).setValues([["Order ID", "Original Order ID", "Saved At"]]);
    ledger.setFrozenRows(1);
    try { ledger.hideSheet(); } catch (_) {}
  } else {
    const firstHeader = String(ledger.getRange(1, 1).getDisplayValue() || "");
    if (firstHeader === "Client Request ID" || firstHeader === "Order / Idempotency ID") {
      ledger.getRange(1, 1).setValue("Order ID");
    }
  }
  return ledger;
}

function findOrderLedger_(orderId) {
  const id = String(orderId || "").trim();
  if (!id) return null;
  const ss = SpreadsheetApp.openById(SHEET_ID);
  const ledger = ss.getSheetByName(ORDER_LEDGER_SHEET_NAME);
  if (!ledger || ledger.getLastRow() < 2) return null;
  const match = ledger.getRange(2, 1, ledger.getLastRow() - 1, 1)
    .createTextFinder(id).matchEntireCell(true).findNext();
  if (!match) return null;
  const savedOrderId = String(ledger.getRange(match.getRow(), 2).getDisplayValue() || "").trim();
  return savedOrderId ? { ok: true, orderId: savedOrderId, duplicate: true } : null;
}

function findSavedOrderRow_(orderId) {
  const id = String(orderId || "").trim();
  if (!id) return null;

  const ss = SpreadsheetApp.openById(SHEET_ID);
  const sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet || sheet.getLastRow() < 2) return null;
  const orderIdColumn = headerColumn_(getHeaderMap_(sheet), "Order ID");
  if (!orderIdColumn) return null;

  const match = sheet.getRange(2, orderIdColumn, sheet.getLastRow() - 1, 1)
    .createTextFinder(id).matchEntireCell(true).findNext();
  if (!match) return null;

  const savedOrderId = String(sheet.getRange(match.getRow(), orderIdColumn).getDisplayValue() || "").trim();
  return savedOrderId === id ? { ok: true, orderId: savedOrderId, duplicate: true } : null;
}

function recordOrderLedger_(ss, orderId, savedOrderId, savedAt) {
  const id = String(orderId || "").trim();
  if (!id || !savedOrderId) return;
  const ledger = ensureOrderLedgerSheet_(ss);
  const match = ledger.getLastRow() > 1
    ? ledger.getRange(2, 1, ledger.getLastRow() - 1, 1).createTextFinder(id).matchEntireCell(true).findNext()
    : null;
  if (match) return;
  ledger.appendRow([id, savedOrderId, savedAt || new Date()]);
}

function rejectOrder_(orderId, message) {
  rememberOrderFailure_(orderId, message);
  return output_({ ok: false, message: message });
}

function rememberOrderFailure_(orderId, message) {
  const id = String(orderId || "").trim();
  if (!id) return;
  try {
    CacheService.getScriptCache().put(orderCacheKey_(id), JSON.stringify({ ok: false, message: String(message || "Order could not be saved.") }), 600);
  } catch (cacheError) {
    console.error("Could not cache the order failure for verification:", cacheError);
  }
}

function orderCacheKey_(orderId) {
  const id = String(orderId || "").trim();
  return "KC_ORDER_" + Utilities.base64EncodeWebSafe(id).replace(/=+$/g, "").slice(0, 180);
}

function getItemSku_(item) {
  const candidates = [item.sku, item.SKU, item.productSKU, item.productSku, item.skuCode, item.productCode, item.itemSKU];
  for (const candidate of candidates) {
    const value = String(candidate === undefined || candidate === null ? "" : candidate).trim();
    if (value) return value;
  }
  return "";
}

function getItemQty_(item) {
  const value = Number(item.quantity !== undefined ? item.quantity : (item.qty !== undefined ? item.qty : item.Qty));
  return Number.isFinite(value) && value > 0 ? value : 0;
}


// -----------------------------------------------------------------------------
// CUSTOMER ORDER TRACKING API
// New actions are routed here only when a POST body contains `action`.
// Legacy order submissions without `action` continue through the original doPost.
// -----------------------------------------------------------------------------
const KAILU_TRACKING_GENERIC_ERROR_ = "તમારી વિગતો મેચ થતી નથી. કૃપા કરીને નામ અને મોબાઇલ નંબર ફરીથી તપાસો.";
const KAILU_EDITABLE_STATUSES_ = ["new", "order received", "order confirmed", "processing", "packed"];
const KAILU_ORDER_STATUSES_ = ["new", "order received", "order confirmed", "processing", "packed", "shipping", "shipped", "out for delivery", "delivered", "cancelled"];
const KAILU_DEFAULT_CATALOG_URL_ = "https://kailucreation.in/products-data.js";
const KAILU_DEFAULT_PINCODE_URL_ = "https://kailucreation.in/pincode-serviceability.js";

function getRequestPayload_(e) {
  const data = {};
  if (e && e.parameter) Object.keys(e.parameter).forEach(key => data[key] = e.parameter[key]);
  const postData = e && e.postData ? e.postData : null;
  const contentType = String(postData && postData.type || "").toLowerCase();
  const contents = String(postData && postData.contents || "");
  if (contents && contentType.indexOf("application/json") >= 0) {
    try {
      const parsed = JSON.parse(contents);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        Object.keys(parsed).forEach(key => data[key] = parsed[key]);
      }
    } catch (error) {
      data._invalidJson = true;
    }
  }
  return data;
}

function handleTrackingApi_(request, action) {
  try {
    if (request._invalidJson) return output_({ ok: false, code: "INVALID_REQUEST", message: "Invalid request." });
    switch (action) {
      case "verifyCustomer":
      case "getOrders":
        return output_({ ok: true, orders: verifyAndGetCustomerOrders_(request) });
      case "getOrderDetails":
        return output_({ ok: true, order: verifyAndGetOrderDetails_(request) });
      case "editOrder":
        return output_(editCustomerOrder_(request));
      case "cancelOrder":
        return output_(cancelCustomerOrder_(request));
      case "updateOrderStatus":
        return output_(adminUpdateOrderStatus_(request.orderId, request.status, request.awbId, request.adminToken));
      default:
        return output_({ ok: false, code: "UNKNOWN_ACTION", message: "Unsupported tracking request." });
    }
  } catch (error) {
    const code = String(error && error.trackingCode || "TRACKING_ERROR");
    const message = String(error && error.message || "The request could not be completed.");
    console.error("KAILU tracking API error:", code, message, error && error.stack);
    return output_({ ok: false, code: code, message: message });
  }
}

function normalizeCustomerName_(value) {
  return String(value === undefined || value === null ? "" : value)
    .normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

function normalizeMobile_(value) {
  return String(value === undefined || value === null ? "" : value).replace(/\D/g, "");
}

function validateTrackingIdentityInput_(request) {
  const customerName = String(request.customerName || request.name || "").normalize("NFKC").trim().replace(/\s+/g, " ");
  const mobileNumber = String(request.mobileNumber || request.mobile || "").trim();
  if (!customerName || !/^[6-9]\d{9}$/.test(mobileNumber)) {
    const error = new Error(KAILU_TRACKING_GENERIC_ERROR_);
    error.trackingCode = "IDENTITY_MISMATCH";
    throw error;
  }
  return { customerName: customerName, normalizedName: normalizeCustomerName_(customerName), mobileNumber: mobileNumber };
}

function getOrdersSheetForTracking_() {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  let sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    const error = new Error("Order records are temporarily unavailable.");
    error.trackingCode = "SHEET_UNAVAILABLE";
    throw error;
  }
  // This is deliberately read-only. Run setupOrdersSheet() once after deploying
  // to append any optional columns; view requests must not mutate the sheet or
  // race with the legacy order-submission writer.
  const headerMap = getHeaderMap_(sheet);
  if (!headerColumn_(headerMap, "Order ID") || !headerColumn_(headerMap, "Customer Name") || !headerColumn_(headerMap, "Mobile Number")) {
    const error = new Error("Order records are temporarily unavailable. Run setupOrdersSheet() once in Apps Script.");
    error.trackingCode = "SCHEMA_UNAVAILABLE";
    throw error;
  }
  return sheet;
}

function getVerifiedCustomerRows_(request) {
  const identity = validateTrackingIdentityInput_(request);
  const sheet = getOrdersSheetForTracking_();
  const headerMap = getHeaderMap_(sheet);
  const nameCol = headerColumn_(headerMap, "Customer Name");
  const mobileCol = headerColumn_(headerMap, "Mobile Number");
  const orderIdCol = headerColumn_(headerMap, "Order ID");
  if (!nameCol || !mobileCol || !orderIdCol) {
    const error = new Error("Order records are temporarily unavailable.");
    error.trackingCode = "SCHEMA_UNAVAILABLE";
    throw error;
  }

  const lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    recordTrackingVerificationFailure_(identity.mobileNumber);
    const error = new Error(KAILU_TRACKING_GENERIC_ERROR_);
    error.trackingCode = "IDENTITY_MISMATCH";
    throw error;
  }

  const rows = sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn()).getValues();
  const matchedRows = [];
  rows.forEach((row, index) => {
    const rowName = normalizeCustomerName_(row[nameCol - 1]);
    const rowMobile = normalizeMobile_(row[mobileCol - 1]);
    if (rowName === identity.normalizedName && rowMobile === identity.mobileNumber && String(row[orderIdCol - 1] || "").trim()) {
      matchedRows.push({ rowNumber: index + 2, values: row });
    }
  });

  if (!matchedRows.length) {
    recordTrackingVerificationFailure_(identity.mobileNumber);
    const error = new Error(KAILU_TRACKING_GENERIC_ERROR_);
    error.trackingCode = "IDENTITY_MISMATCH";
    throw error;
  }
  clearTrackingVerificationFailures_(identity.mobileNumber);
  return { identity: identity, sheet: sheet, headerMap: headerMap, rows: matchedRows };
}

function recordTrackingVerificationFailure_(mobileNumber) {
  const cache = CacheService.getScriptCache();
  const bucket = Math.floor(Date.now() / (10 * 60 * 1000));
  const key = "KC_TRACK_FAIL_" + digestKey_(String(mobileNumber) + "_" + bucket);
  // Cache-only counter avoids acquiring ScriptLock while an Edit/Cancel
  // transaction already holds it. A small concurrent over-count is acceptable
  // for this protective throttle; the sheet mutation itself remains locked.
  const count = Number(cache.get(key) || 0) + 1;
  cache.put(key, String(count), 600);
  if (count > 8) {
    const error = new Error("ઘણી વખત ખોટી વિગતો દાખલ થઈ છે. કૃપા કરીને 10 મિનિટ પછી ફરી પ્રયાસ કરો.");
    error.trackingCode = "RATE_LIMITED";
    throw error;
  }
}

function clearTrackingVerificationFailures_(mobileNumber) {
  try {
    const bucket = Math.floor(Date.now() / (10 * 60 * 1000));
    CacheService.getScriptCache().remove("KC_TRACK_FAIL_" + digestKey_(String(mobileNumber) + "_" + bucket));
  } catch (_) {}
}

function digestKey_(value) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(value));
  return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/g, "").slice(0, 38);
}

function getCellByHeader_(row, map, name) {
  const column = headerColumn_(map, name);
  return column ? row[column - 1] : "";
}

function dateForCustomer_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, "Asia/Kolkata", "dd MMM yyyy, hh:mm a");
  }
  return String(value === undefined || value === null ? "" : value).trim();
}

function parseMoneyFromText_(value) {
  const text = String(value === undefined || value === null ? "" : value).replace(/,/g, "");
  const match = text.match(/-?\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : 0;
}

function parseOrderItems_(itemsText, orderRow, headerMap) {
  const text = String(itemsText || "").trim();
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const items = [];
  lines.forEach(line => {
    const parts = line.split("|").map(part => part.trim());
    if (!parts.length) return;
    const skuPart = parts.find(part => /^SKU\s*[: ]/i.test(part));
    const sku = skuPart ? skuPart.replace(/^SKU\s*[: ]/i, "").trim() : "";
    if (!sku) return;
    const colorPart = parts.find(part => /^Color\s*[: ]/i.test(part));
    const sizePart = parts.find(part => /^Size\s*[: ]/i.test(part));
    const qtyPart = parts.find(part => /^Qty\s*[: ]/i.test(part));
    const unitPart = parts.find(part => /^Unit\s*[: ]/i.test(part));
    const linePart = parts.find(part => /^Line\s*Total\s*[: ]/i.test(part));
    const quantity = qtyPart ? Math.max(1, Math.floor(parseMoneyFromText_(qtyPart))) : 1;
    const unitPrice = unitPart ? parseMoneyFromText_(unitPart) : 0;
    const lineTotal = linePart ? parseMoneyFromText_(linePart) : unitPrice * quantity;
    items.push({
      productName: parts[0] || "Product",
      sku: sku,
      color: colorPart ? colorPart.replace(/^Color\s*[: ]/i, "").trim() : "",
      size: sizePart ? sizePart.replace(/^Size\s*[: ]/i, "").trim() : "",
      quantity: quantity,
      unitPrice: unitPrice,
      lineTotal: lineTotal
    });
  });

  if (!items.length) {
    const skuText = String(getCellByHeader_(orderRow, headerMap, "SKU") || "").trim();
    const skuList = skuText.split(/[,;\n]+/).map(value => value.trim()).filter(Boolean);
    const sizeList = String(getCellByHeader_(orderRow, headerMap, "Size") || "").split(/[;,]+/).map(value => value.trim()).filter(Boolean);
    const quantity = Math.max(1, Number(getCellByHeader_(orderRow, headerMap, "Qty")) || 1);
    if (skuList.length) {
      skuList.forEach((sku, index) => items.push({
        productName: "Product",
        sku: sku,
        color: "",
        size: sizeList[index] || sizeList[0] || "",
        quantity: skuList.length === 1 ? quantity : 1,
        unitPrice: 0,
        lineTotal: 0
      }));
    }
  }
  return items;
}

function toCustomerOrder_(rowInfo, headerMap) {
  const row = rowInfo.values;
  const items = parseOrderItems_(getCellByHeader_(row, headerMap, "Items"), row, headerMap);
  const total = Number(getCellByHeader_(row, headerMap, "Total (INR)")) || 0;
  return {
    orderId: String(getCellByHeader_(row, headerMap, "Order ID") || "").trim(),
    orderDate: dateForCustomer_(getCellByHeader_(row, headerMap, "Timestamp")),
    customerName: String(getCellByHeader_(row, headerMap, "Customer Name") || ""),
    email: String(getCellByHeader_(row, headerMap, "Email") || ""),
    mobileNumber: String(getCellByHeader_(row, headerMap, "Mobile Number") || ""),
    sku: String(getCellByHeader_(row, headerMap, "SKU") || ""),
    items: items,
    size: String(getCellByHeader_(row, headerMap, "Size") || ""),
    quantity: Number(getCellByHeader_(row, headerMap, "Qty")) || items.reduce((sum, item) => sum + item.quantity, 0),
    houseBuilding: String(getCellByHeader_(row, headerMap, "House No. / Building") || ""),
    landmark: String(getCellByHeader_(row, headerMap, "Landmark") || ""),
    roadArea: String(getCellByHeader_(row, headerMap, "Road / Area / Colony") || ""),
    pincode: String(getCellByHeader_(row, headerMap, "Pincode") || ""),
    city: String(getCellByHeader_(row, headerMap, "City") || ""),
    state: String(getCellByHeader_(row, headerMap, "State") || ""),
    paymentMethod: String(getCellByHeader_(row, headerMap, "Payment Method") || ""),
    total: total,
    orderStatus: String(getCellByHeader_(row, headerMap, "Order Status") || "").trim(),
    awbId: String(getCellByHeader_(row, headerMap, "AWB ID") || "").trim(),
    cancellationDateTime: dateForCustomer_(getCellByHeader_(row, headerMap, "Cancellation Date/Time"))
  };
}

function verifyAndGetCustomerOrders_(request) {
  const verified = getVerifiedCustomerRows_(request);
  const sortedRows = verified.rows.slice().sort((a, b) => {
    const aValue = getCellByHeader_(a.values, verified.headerMap, "Timestamp");
    const bValue = getCellByHeader_(b.values, verified.headerMap, "Timestamp");
    const aTime = aValue instanceof Date ? aValue.getTime() : Date.parse(String(aValue || ""));
    const bTime = bValue instanceof Date ? bValue.getTime() : Date.parse(String(bValue || ""));
    return (Number.isFinite(bTime) ? bTime : 0) - (Number.isFinite(aTime) ? aTime : 0);
  });
  return sortedRows.map(rowInfo => toCustomerOrder_(rowInfo, verified.headerMap));
}

function verifyAndGetOrderDetails_(request) {
  const verified = getVerifiedCustomerRows_(request);
  const id = String(request.orderId || "").trim();
  const rowInfo = verified.rows.find(info => String(getCellByHeader_(info.values, verified.headerMap, "Order ID") || "").trim() === id);
  if (!rowInfo) {
    const error = new Error(KAILU_TRACKING_GENERIC_ERROR_);
    error.trackingCode = "IDENTITY_MISMATCH";
    throw error;
  }
  return toCustomerOrder_(rowInfo, verified.headerMap);
}

function isCustomerEditableOrder_(row, map) {
  const status = String(getCellByHeader_(row, map, "Order Status") || "").trim().toLowerCase();
  const awb = String(getCellByHeader_(row, map, "AWB ID") || "").trim();
  return KAILU_EDITABLE_STATUSES_.indexOf(status) >= 0 && !awb;
}

function findVerifiedOrderForMutation_(request) {
  const verified = getVerifiedCustomerRows_(request);
  const id = String(request.orderId || "").trim();
  if (!id) {
    const error = new Error("Order ID is missing.");
    error.trackingCode = "INVALID_ORDER";
    throw error;
  }
  const found = verified.rows.find(info => String(getCellByHeader_(info.values, verified.headerMap, "Order ID") || "").trim() === id);
  if (!found) {
    const error = new Error(KAILU_TRACKING_GENERIC_ERROR_);
    error.trackingCode = "IDENTITY_MISMATCH";
    throw error;
  }
  if (!isCustomerEditableOrder_(found.values, verified.headerMap)) {
    const error = new Error("આ ઓર્ડર Shipping પ્રક્રિયા શરૂ થઈ ગઈ હોવાથી હવે Edit અથવા Cancel કરી શકાતો નથી.");
    error.trackingCode = "ORDER_LOCKED";
    throw error;
  }
  return { verified: verified, rowInfo: found };
}

function getCatalogLookup_() {
  const cache = CacheService.getScriptCache();
  const cached = cache.get("KC_TRACK_CATALOG_V1");
  if (cached) {
    try { return JSON.parse(cached); } catch (_) {}
  }
  const url = PropertiesService.getScriptProperties().getProperty("KAILU_CATALOG_DATA_URL") || KAILU_DEFAULT_CATALOG_URL_;
  const response = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true });
  if (response.getResponseCode() < 200 || response.getResponseCode() >= 300) {
    const error = new Error("Product catalogue could not be verified. Please try again later.");
    error.trackingCode = "CATALOG_UNAVAILABLE";
    throw error;
  }
  const source = response.getContentText();
  const match = source.match(/(?:window\.)?products\s*=\s*(\[[\s\S]*\])\s*;?/);
  if (!match) {
    const error = new Error("Product catalogue format could not be verified.");
    error.trackingCode = "CATALOG_UNAVAILABLE";
    throw error;
  }
  let records;
  try { records = JSON.parse(match[1]); }
  catch (_) {
    const error = new Error("Product catalogue data is invalid.");
    error.trackingCode = "CATALOG_UNAVAILABLE";
    throw error;
  }
  const lookup = {};
  records.forEach(record => {
    const baseSku = String(record.baseSku || "").trim();
    if (!baseSku || !Array.isArray(record.variants)) return;
    lookup[baseSku] = {
      baseSku: baseSku,
      name: String(record.name || baseSku),
      color: String(record.color || ""),
      variants: record.variants.reduce((map, variant) => {
        const size = String(variant.size || "").trim().toUpperCase();
        const sku = String(variant.sku || (baseSku + "_" + size)).trim();
        if (size && sku) map[size] = { sku: sku, size: size, price: Number(variant.price) || 0, inventory: Number(variant.inventory) || 0 };
        return map;
      }, {})
    };
  });
  const compact = JSON.stringify(lookup);
  try { cache.put("KC_TRACK_CATALOG_V1", compact, 3600); } catch (_) {}
  return lookup;
}

function findCatalogProductForSku_(catalog, sku) {
  const value = String(sku || "").trim();
  const base = Object.keys(catalog).sort((a, b) => b.length - a.length).find(key => value === key || value.indexOf(key + "_") === 0);
  return base ? catalog[base] : null;
}

function loadPincodeRecord_(pincode) {
  const pin = String(pincode || "").trim();
  if (!/^\d{6}$/.test(pin)) return null;
  const cache = CacheService.getScriptCache();
  const cacheKey = "KC_TRACK_PIN_" + pin;
  const cached = cache.get(cacheKey);
  if (cached) {
    try { return JSON.parse(cached); } catch (_) {}
  }
  const url = PropertiesService.getScriptProperties().getProperty("KAILU_PINCODE_DATA_URL") || KAILU_DEFAULT_PINCODE_URL_;
  const response = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true });
  if (response.getResponseCode() < 200 || response.getResponseCode() >= 300) {
    const error = new Error("PIN code serviceability could not be checked. Please try again later.");
    error.trackingCode = "PINCODE_DATA_UNAVAILABLE";
    throw error;
  }
  const source = response.getContentText();
  const escapedPin = pin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = source.match(new RegExp("[\\\"']" + escapedPin + "[\\\"']\\s*:\\s*(\\{[^}]*\\})"));
  if (!match) return null;
  let record;
  try { record = JSON.parse(match[1]); } catch (_) { return null; }
  try { cache.put(cacheKey, JSON.stringify(record), 21600); } catch (_) {}
  return record;
}

function editCustomerOrder_(request) {
  const changes = request.changes && typeof request.changes === "object" ? request.changes : {};
  // Authenticate before performing external fetches, then verify again under
  // the write lock immediately before mutating the saved order row.
  getVerifiedCustomerRows_(request);
  const requestedPin = String(changes.pincode || "").trim();
  // Fetch/cache remote catalogue and serviceability data before locking the
  // shared order sheet, so a slow static-file request cannot block new checkout orders.
  const pinRecordForEdit = loadPincodeRecord_(requestedPin);
  const catalogForEdit = getCatalogLookup_();
  const lock = LockService.getScriptLock();
  let acquired = false;
  try {
    lock.waitLock(15000);
    acquired = true;
    const found = findVerifiedOrderForMutation_(request);
    const sheet = found.verified.sheet;
    const map = found.verified.headerMap;
    const rowNumber = found.rowInfo.rowNumber;
    const oldRow = found.rowInfo.values;

    const customerName = String(changes.customerName || "").normalize("NFKC").trim().replace(/\s+/g, " ");
    const mobileNumber = String(changes.mobileNumber || "").trim();
    if (!customerName || !/^[6-9]\d{9}$/.test(mobileNumber)) {
      const error = new Error("કૃપા કરીને માન્ય પૂરું નામ અને 10 અંકનો ભારતીય મોબાઇલ નંબર દાખલ કરો.");
      error.trackingCode = "INVALID_CUSTOMER_DETAILS";
      throw error;
    }

    const houseBuilding = String(changes.houseBuilding || "").trim();
    const landmark = String(changes.landmark || "").trim();
    const roadArea = String(changes.roadArea || "").trim();
    const pincode = String(changes.pincode || "").trim();
    if (!houseBuilding || !roadArea || !/^\d{6}$/.test(pincode)) {
      const error = new Error("સરનામાની જરૂરી વિગતો અને 6 અંકનો PIN code ભરો.");
      error.trackingCode = "INVALID_ADDRESS";
      throw error;
    }
    const pinRecord = pinRecordForEdit;
    if (!pinRecord || pinRecord.cod !== true || pincode !== requestedPin) {
      const error = new Error("આ PIN code ઉપલબ્ધ Serviceability/COD યાદીમાં નથી. કૃપા કરીને બીજો PIN code તપાસો.");
      error.trackingCode = "PINCODE_NOT_SERVICEABLE";
      throw error;
    }

    const submittedItems = Array.isArray(changes.items) ? changes.items : [];
    const oldItems = parseOrderItems_(getCellByHeader_(oldRow, map, "Items"), oldRow, map);
    if (!submittedItems.length || submittedItems.length !== oldItems.length || submittedItems.length > 30) {
      const error = new Error("ઓર્ડરની વસ્તુઓની યાદી માન્ય નથી.");
      error.trackingCode = "INVALID_ITEMS";
      throw error;
    }

    const catalog = catalogForEdit;
    const newItems = [];
    let preserveStoredTotal = false;
    submittedItems.forEach((submitted, index) => {
      const oldItem = oldItems[index];
      const oldQuantity = Math.max(1, Number(oldItem.quantity) || 1);
      const oldSize = String(oldItem.size || "").trim().toUpperCase();
      const oldProduct = findCatalogProductForSku_(catalog, oldItem.sku);
      const requestedSku = String(submitted.sku || oldItem.sku || "").trim();
      const size = String(submitted.size || "").trim().toUpperCase();
      const quantity = Number(submitted.quantity);
      if (!Number.isInteger(quantity) || quantity < 1 || !Number.isSafeInteger(quantity)) {
        const error = new Error("પ્રોડક્ટની Quantity માન્ય નથી.");
        error.trackingCode = "INVALID_VARIANT";
        throw error;
      }

      const requestedProduct = findCatalogProductForSku_(catalog, requestedSku);
      if (oldProduct && (!requestedProduct || requestedProduct.baseSku !== oldProduct.baseSku)) {
        const error = new Error("ઓર્ડરની પ્રોડક્ટ બદલી શકાતી નથી; માત્ર Size અને Quantity બદલી શકાય છે.");
        error.trackingCode = "INVALID_PRODUCT";
        throw error;
      }

      const variant = oldProduct ? oldProduct.variants[size] : null;
      if (!oldProduct || !variant) {
        // Historical SKUs can disappear from the current catalogue. In that
        // case keep their original SKU/size, allow address/name edits and a
        // quantity decrease, but never guess a new size, stock or price.
        if (requestedSku !== oldItem.sku || size !== oldSize || quantity > oldQuantity) {
          const error = new Error("આ જૂની પ્રોડક્ટ હાલમાં catalogue માં ઉપલબ્ધ નથી; તેની Size અથવા Quantity વધારી શકાતી નથી.");
          error.trackingCode = "PRODUCT_UNAVAILABLE";
          throw error;
        }
        const savedUnitPrice = Number(oldItem.unitPrice) || 0;
        if (savedUnitPrice > 0) {
          newItems.push({
            productName: oldProduct ? (oldProduct.name || oldItem.productName) : oldItem.productName,
            sku: oldItem.sku,
            color: oldProduct ? (oldProduct.color || oldItem.color || "") : (oldItem.color || ""),
            size: oldSize,
            quantity: quantity,
            unitPrice: savedUnitPrice,
            lineTotal: savedUnitPrice * quantity
          });
        } else {
          if (quantity !== oldQuantity) {
            const error = new Error("આ જૂની પ્રોડક્ટની સાચી Unit Price ઉપલબ્ધ નથી; Quantity બદલી શકાતી નથી.");
            error.trackingCode = "PRICE_UNAVAILABLE";
            throw error;
          }
          preserveStoredTotal = true;
          newItems.push({
            productName: oldItem.productName,
            sku: oldItem.sku,
            color: oldItem.color,
            size: oldSize,
            quantity: oldQuantity,
            unitPrice: 0,
            lineTotal: Number(oldItem.lineTotal) || 0
          });
        }
        return;
      }

      const inventory = Number(variant.inventory) || 0;
      const sameSize = size === oldSize;
      // An existing reserved size may now show zero stock; it may remain as-is
      // or be reduced. A newly selected size / increased quantity must be in stock.
      if ((inventory <= 0 && !sameSize) ||
          (quantity > oldQuantity && quantity > inventory) ||
          (!sameSize && quantity > inventory)) {
        const error = new Error("પસંદ કરેલી Size માટે પૂરતો Stock ઉપલબ્ધ નથી.");
        error.trackingCode = "INVALID_VARIANT";
        throw error;
      }

      // Preserve the historical order price when the size is unchanged. If the
      // customer selects another size, take that variant's price from the
      // server-fetched catalogue; a price submitted by the browser is ignored.
      const savedUnitPrice = Number(oldItem.unitPrice);
      const unitPrice = sameSize && Number.isFinite(savedUnitPrice) && savedUnitPrice > 0
        ? savedUnitPrice
        : Number(variant.price);
      if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
        const error = new Error("ઓર્ડરની સાચી કિંમત verify થઈ શકતી નથી.");
        error.trackingCode = "PRICE_UNAVAILABLE";
        throw error;
      }
      newItems.push({
        productName: oldProduct.name || oldItem.productName,
        sku: variant.sku,
        color: oldProduct.color || oldItem.color || "",
        size: size,
        quantity: quantity,
        unitPrice: unitPrice,
        lineTotal: unitPrice * quantity
      });
    });

    if (preserveStoredTotal && newItems.some((item, index) =>
      item.sku !== oldItems[index].sku || item.size !== String(oldItems[index].size || "").trim().toUpperCase() ||
      item.quantity !== Math.max(1, Number(oldItems[index].quantity) || 1))) {
      const error = new Error("આ જૂના ઓર્ડરની એક વસ્તુની Unit Price ઉપલબ્ધ નથી; માત્ર Customer અથવા Address વિગતો બદલી શકાય છે.");
      error.trackingCode = "PRICE_UNAVAILABLE";
      throw error;
    }
    const skuSummary = Array.from(new Set(newItems.map(item => item.sku))).join(", ");
    const sizeSummary = newItems.map(item => item.size).join(", ");
    const quantityTotal = newItems.reduce((sum, item) => sum + item.quantity, 0);
    const total = preserveStoredTotal
      ? (Number(getCellByHeader_(oldRow, map, "Total (INR)")) || newItems.reduce((sum, item) => sum + item.lineTotal, 0))
      : newItems.reduce((sum, item) => sum + item.lineTotal, 0);
    const itemSummary = newItems.map(item => `${item.productName} | SKU ${item.sku} | Color ${item.color || "-"} | Size ${item.size} | Qty ${item.quantity} | Unit ₹${item.unitPrice} | Line Total ₹${item.lineTotal}`).join("\n");

    // Do not silently merge this customer's history into another customer's
    // existing identity when the new name+mobile pair is already in use.
    const newNormalizedName = normalizeCustomerName_(customerName);
    const currentRowNumbers = new Set(found.verified.rows.map(info => info.rowNumber));
    const lastRowForIdentityCheck = sheet.getLastRow();
    if (lastRowForIdentityCheck >= 2) {
      const allRowsForIdentityCheck = sheet.getRange(2, 1, lastRowForIdentityCheck - 1, sheet.getLastColumn()).getValues();
      const hasIdentityConflict = allRowsForIdentityCheck.some((row, index) => {
        const rowNumber = index + 2;
        if (currentRowNumbers.has(rowNumber)) return false;
        return normalizeCustomerName_(getCellByHeader_(row, map, "Customer Name")) === newNormalizedName &&
          normalizeMobile_(getCellByHeader_(row, map, "Mobile Number")) === mobileNumber &&
          String(getCellByHeader_(row, map, "Order ID") || "").trim();
      });
      if (hasIdentityConflict) {
        const error = new Error("આ નામ અને મોબાઇલ નંબર બીજા Customer Record સાથે જોડાયેલા છે. કૃપા કરીને અલગ માન્ય વિગતો દાખલ કરો.");
        error.trackingCode = "IDENTITY_CONFLICT";
        throw error;
      }
    }

    // Keep a customer's searchable identity consistent across every row that
    // matched the old name+mobile pair, including their other orders.
    const nameCol = headerColumn_(map, "Customer Name");
    const mobileCol = headerColumn_(map, "Mobile Number");
    found.verified.rows.forEach(info => {
      sheet.getRange(info.rowNumber, nameCol).setValue(safeCell_(customerName));
      sheet.getRange(info.rowNumber, mobileCol).setNumberFormat("@");
      sheet.getRange(info.rowNumber, mobileCol).setValue(mobileNumber);
    });

    const fields = {
      "SKU": safeCell_(skuSummary),
      "Items": safeCell_(itemSummary),
      "Size": safeCell_(sizeSummary),
      "Qty": quantityTotal,
      "House No. / Building": safeCell_(houseBuilding),
      "Landmark": safeCell_(landmark),
      "Road / Area / Colony": safeCell_(roadArea),
      "Pincode": pincode,
      "City": safeCell_(String(pinRecord.district || "")),
      "State": safeCell_(String(pinRecord.state || "")),
      "Total (INR)": total
    };
    Object.keys(fields).forEach(name => {
      const col = headerColumn_(map, name);
      if (!col) throw new Error("Missing order column: " + name);
      if (name === "Pincode") sheet.getRange(rowNumber, col).setNumberFormat("@");
      sheet.getRange(rowNumber, col).setValue(fields[name]);
    });

    const refreshed = sheet.getRange(rowNumber, 1, 1, sheet.getLastColumn()).getValues()[0];
    return {
      ok: true,
      message: "તમારા ઓર્ડરની વિગતો સફળતાપૂર્વક અપડેટ થઈ ગઈ છે.",
      customerName: customerName,
      mobileNumber: mobileNumber,
      order: toCustomerOrder_({ rowNumber: rowNumber, values: refreshed }, map)
    };
  } finally {
    if (acquired) lock.releaseLock();
  }
}

function cancelCustomerOrder_(request) {
  const lock = LockService.getScriptLock();
  let acquired = false;
  try {
    lock.waitLock(15000);
    acquired = true;
    const found = findVerifiedOrderForMutation_(request);
    const map = found.verified.headerMap;
    const rowNumber = found.rowInfo.rowNumber;
    const statusCol = headerColumn_(map, "Order Status");
    const cancelledCol = headerColumn_(map, "Cancellation Date/Time");
    if (!statusCol || !cancelledCol) throw new Error("Cancellation fields are unavailable.");
    // Re-read the row under lock so stale client data cannot cancel a shipped order.
    const current = found.verified.sheet.getRange(rowNumber, 1, 1, found.verified.sheet.getLastColumn()).getValues()[0];
    if (!isCustomerEditableOrder_(current, map)) {
      const error = new Error("આ ઓર્ડર હવે Cancel કરી શકાતો નથી.");
      error.trackingCode = "ORDER_LOCKED";
      throw error;
    }
    const cancelledAt = new Date();
    found.verified.sheet.getRange(rowNumber, statusCol).setValue("Cancelled");
    found.verified.sheet.getRange(rowNumber, cancelledCol).setValue(cancelledAt);
    try { found.verified.sheet.getRange(rowNumber, cancelledCol).setNumberFormat("dd/MM/yyyy HH:mm:ss"); } catch (_) {}
    return {
      ok: true,
      message: "તમારો ઓર્ડર સફળતાપૂર્વક રદ કરવામાં આવ્યો છે.",
      orderId: String(request.orderId || ""),
      orderStatus: "Cancelled",
      cancellationDateTime: dateForCustomer_(cancelledAt)
    };
  } finally {
    if (acquired) lock.releaseLock();
  }
}

function adminUpdateOrderStatus_(orderId, status, awbId, suppliedToken) {
  const expectedToken = PropertiesService.getScriptProperties().getProperty("KAILU_ADMIN_API_TOKEN") || "";
  if (!expectedToken || !suppliedToken || String(suppliedToken) !== expectedToken) {
    return { ok: false, code: "ADMIN_UNAUTHORIZED", message: "Admin authorization is required." };
  }
  const normalizedStatus = String(status || "").trim().toLowerCase();
  const canonical = KAILU_ORDER_STATUSES_.find(value => value === normalizedStatus);
  if (!canonical || !String(orderId || "").trim()) return { ok: false, code: "INVALID_STATUS", message: "Invalid order status." };
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const sheet = getOrdersSheetForTracking_();
    const map = getHeaderMap_(sheet);
    const idCol = headerColumn_(map, "Order ID");
    const statusCol = headerColumn_(map, "Order Status");
    const awbCol = headerColumn_(map, "AWB ID");
    const id = String(orderId).trim();
    if (sheet.getLastRow() < 2) return { ok: false, code: "ORDER_NOT_FOUND", message: "Order not found." };
    const ids = sheet.getRange(2, idCol, sheet.getLastRow() - 1, 1).getDisplayValues();
    const index = ids.findIndex(row => String(row[0]).trim() === id);
    if (index < 0) return { ok: false, code: "ORDER_NOT_FOUND", message: "Order not found." };
    const row = index + 2;
    const title = canonical.split(" ").map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
    sheet.getRange(row, statusCol).setValue(title);
    if (awbCol && awbId !== undefined) sheet.getRange(row, awbCol).setValue(safeCell_(String(awbId || "").trim()));
    return { ok: true, orderId: id, orderStatus: title, awbId: String(awbId || "").trim() };
  } finally {
    lock.releaseLock();
  }
}

function normalizeHeader_(value) {
  return String(value || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function safeCell_(value) {
  const s = String(value || "");
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function output_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
