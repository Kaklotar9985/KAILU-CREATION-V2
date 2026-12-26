const STORE_EMAIL = "kaklotar.brothers@gmail.com"; 
const SHEET_ID = "1ioCvrQBjfpWHc_zG2kNSR70HT1UANF_b7tDtQLlh4P8";
// This is the TAB name at the bottom of the spreadsheet, not the spreadsheet file name.
const SHEET_NAME = "Kailu Creation Orders Management";
const ORDER_LEDGER_SHEET_NAME = "_KAILU_Order_Request_Log";
const TRACKING_EXTRA_HEADERS_ = ["AWB ID", "Cancellation Date", "Last Updated", "Cancel Reason", "Rating", "Feedback", "Feedback Date"];
const KAILU_DEFAULT_PRODUCTS_URL_ = "https://kaklotar9985.github.io/KAILU-CREATION-V2/products-data.js";
const KAILU_DEFAULT_PINCODE_URL_ = "https://kaklotar9985.github.io/KAILU-CREATION-V2/pincode-serviceability.js";
const KAILU_GENERIC_VERIFY_ERROR_ = "Your details do not match. Please check your name and mobile number and try again.";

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

  // Tracking POST results are fetched by an opaque, high-entropy request ID.
  // No customer name, phone number or order data is placed in the URL.
  if (action === "trackingResult") {
    const requestId = String(p.requestId || "").trim();
    const callback = String(p.callback || "");
    if (!/^[A-Za-z0-9_-]{20,100}$/.test(requestId) || !/^kailuTrackingResult_[A-Za-z0-9_]+$/.test(callback)) {
      return ContentService.createTextOutput("Invalid tracking result request.");
    }
    let payload = { ok: false, pending: true };
    try {
      const cached = CacheService.getScriptCache().get(trackingResultCacheKey_(requestId));
      if (cached) payload = JSON.parse(cached);
    } catch (trackingCacheError) {
      console.error("Tracking result lookup failed:", trackingCacheError);
    }
    return trackingJsonpResponse_(callback, payload);
  }

  // Existing order verification and verifyFrame behavior are preserved.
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

// Run once after deployment. It only appends missing tracking headers; it never rewrites order rows.
function setupOrdersSheet() {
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
  return "Orders tab is ready. Existing columns and records were preserved; tracking, cancellation reason, rating and feedback columns are checked by header.";
}

function doPost(e) {
  const incoming = (e && e.parameter) ? e.parameter : {};
  if (String(incoming.action || "").trim()) return doTrackingPost_(e);

  // Backward-compatible legacy order submission: action-less POSTs still use
  // the exact Order ID / idempotency / append flow that the storefront uses.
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

    appendOrderRowByHeaders_(sheet, {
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
      "Order Status": "New",
      "Last Updated": now
    });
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
  // Non-destructive schema preparation. Never clear, migrate, reorder or rewrite
  // existing order rows: unknown columns such as S=AWB ID must remain untouched.
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
  }

  const currentLastCol = Math.max(sheet.getLastColumn(), HEADERS.length);
  const currentHeaders = sheet.getRange(1, 1, 1, currentLastCol).getDisplayValues()[0];
  const present = {};
  currentHeaders.forEach((header, index) => {
    const key = normalizeHeader_(header);
    if (key && present[key] === undefined) present[key] = index + 1;
  });

  const requiredHeaders = HEADERS.concat(TRACKING_EXTRA_HEADERS_);
  const missing = requiredHeaders.filter(header => present[normalizeHeader_(header)] === undefined);
  if (missing.length) {
    const appendAt = Math.max(sheet.getLastColumn(), HEADERS.length) + 1;
    sheet.getRange(1, appendAt, 1, missing.length).setValues([missing]);
  }

  sheet.setFrozenRows(1);
  const finalLastCol = Math.max(sheet.getLastColumn(), HEADERS.length);
  sheet.getRange(1, 1, 1, finalLastCol).setFontWeight("bold");
}

function getHeaderMap_(sheet) {
  const lastCol = Math.max(sheet.getLastColumn(), HEADERS.length);
  const headers = sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0];
  const map = {};
  headers.forEach((header, index) => {
    const key = normalizeHeader_(header);
    if (key && map[key] === undefined) map[key] = index + 1;
  });
  return map;
}

function getHeaderColumn_(map, header) {
  const aliases = {
    "mobile number": ["mobile number", "customer mobile", "phone", "phone number"],
    "email": ["email", "email address", "customer email", "customer email address", "e mail"],
    "sku": ["sku", "product sku", "sku code", "item sku"],
    "items": ["items", "item", "product", "products", "order items"],
    "size": ["size", "sizes", "product size"],
    "qty": ["qty", "quantity", "total quantity", "order quantity"],
    "house no building": ["house no. / building", "house no. / building name", "house / building", "house building"],
    "road area colony": ["road / area / colony", "road name / area / colony", "road area", "address"],
    "pincode": ["pincode", "pin code", "postal code", "zip code"],
    "payment method": ["payment method", "payment", "mode of payment"],
    "total inr": ["total (inr)", "total", "total amount"],
    "order status": ["order status", "status"],
    "awb id": ["awb id", "awb", "tracking number", "courier tracking number"],
    "cancellation date": ["cancellation date", "cancelled at", "cancel date"],
    "last updated": ["last updated", "updated at", "last modified"]
  };
  const key = normalizeHeader_(header);
  if (map[key] !== undefined) return map[key];
  const choices = aliases[key] || [];
  for (const alias of choices) {
    const column = map[normalizeHeader_(alias)];
    if (column !== undefined) return column;
  }
  return 0;
}

function appendOrderRowByHeaders_(sheet, record) {
  ensureOrderSchema_(sheet);
  const map = getHeaderMap_(sheet);
  const lastCol = Math.max(sheet.getLastColumn(), HEADERS.length);
  const row = new Array(lastCol).fill("");
  Object.keys(record).forEach(header => {
    const column = getHeaderColumn_(map, header);
    if (column > 0) row[column - 1] = record[header];
  });
  sheet.appendRow(row);
  const savedRow = sheet.getLastRow();
  const timestampColumn = getHeaderColumn_(map, "Timestamp");
  const mobileColumn = getHeaderColumn_(map, "Mobile Number");
  const pincodeColumn = getHeaderColumn_(map, "Pincode");
  if (timestampColumn) sheet.getRange(savedRow, timestampColumn).setNumberFormat("dd/MM/yyyy HH:mm:ss");
  if (mobileColumn) sheet.getRange(savedRow, mobileColumn).setNumberFormat("@");
  if (pincodeColumn) sheet.getRange(savedRow, pincodeColumn).setNumberFormat("@");
  return savedRow;
}

function normalizeCustomerName_(value) {
  return String(value || "").trim().replace(/\s+/g, " ").toLowerCase();
}

function rowValueByHeader_(row, map, header) {
  const column = getHeaderColumn_(map, header);
  return column > 0 ? row[column - 1] : "";
}

function parseOrderItemsCell_(itemsText, skuText, sizeText, quantityText) {
  const lines = String(itemsText || "").split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const items = lines.map((line, index) => {
    const parts = line.split(" | ").map(part => part.trim());
    const valueAfter = prefix => {
      const part = parts.find(value => value.toLowerCase().startsWith(prefix.toLowerCase()));
      return part ? part.substring(prefix.length).trim() : "";
    };
    const item = {
      itemId: index + 1,
      productName: parts[0] || "Product",
      sku: valueAfter("SKU "),
      color: valueAfter("Color "),
      size: valueAfter("Size "),
      quantity: Number(valueAfter("Qty ")) || 1,
      unitPrice: 0,
      lineTotal: 0
    };
    const unitRaw = valueAfter("Unit ₹").replace(/,/g, "");
    const totalRaw = valueAfter("Line Total ₹").replace(/,/g, "");
    item.unitPrice = Number(unitRaw) || 0;
    item.lineTotal = Number(totalRaw) || item.unitPrice * item.quantity;
    return item;
  });

  if (items.length) return items;

  const skus = String(skuText || "").split(/[,;\n]+/).map(value => value.trim()).filter(Boolean);
  const sizes = String(sizeText || "").split(/[,;]+/).map(value => value.trim()).filter(Boolean);
  const totalQty = Math.max(1, Number(quantityText) || 1);
  return skus.map((sku, index) => ({
    itemId: index + 1,
    productName: sku.replace(/_[^_]+$/, "").replace(/_/g, " "),
    sku,
    color: "",
    size: sizes[index] || (sku.match(/_(XS|S|M|L|XL|XXL|2XL|3XL|4XL|5XL)$/i) || [""])[0].replace(/^_/, ""),
    quantity: skus.length === 1 ? totalQty : 1,
    unitPrice: 0,
    lineTotal: 0
  }));
}

function buildTrackingOrder_(row, map, rowNumber) {
  const rawItems = rowValueByHeader_(row, map, "Items");
  const sku = rowValueByHeader_(row, map, "SKU");
  const size = rowValueByHeader_(row, map, "Size");
  const qty = rowValueByHeader_(row, map, "Qty");
  return {
    rowNumber: rowNumber,
    orderId: String(rowValueByHeader_(row, map, "Order ID") || "").trim(),
    orderDate: String(rowValueByHeader_(row, map, "Timestamp") || ""),
    customerName: String(rowValueByHeader_(row, map, "Customer Name") || ""),
    email: String(rowValueByHeader_(row, map, "Email") || ""),
    mobileNumber: String(rowValueByHeader_(row, map, "Mobile Number") || ""),
    sku: String(sku || ""),
    items: parseOrderItemsCell_(rawItems, sku, size, qty),
    size: String(size || ""),
    quantity: Number(qty) || 0,
    houseBuilding: String(rowValueByHeader_(row, map, "House No. / Building") || ""),
    landmark: String(rowValueByHeader_(row, map, "Landmark") || ""),
    roadArea: String(rowValueByHeader_(row, map, "Road / Area / Colony") || ""),
    pincode: String(rowValueByHeader_(row, map, "Pincode") || ""),
    city: String(rowValueByHeader_(row, map, "City") || ""),
    state: String(rowValueByHeader_(row, map, "State") || ""),
    paymentMethod: String(rowValueByHeader_(row, map, "Payment Method") || ""),
    total: Number(String(rowValueByHeader_(row, map, "Total (INR)") || "0").replace(/,/g, "")) || 0,
    status: String(rowValueByHeader_(row, map, "Order Status") || "").trim(),
    awbId: String(rowValueByHeader_(row, map, "AWB ID") || "").trim(),
    cancellationDate: String(rowValueByHeader_(row, map, "Cancellation Date") || ""),
    cancelReason: String(rowValueByHeader_(row, map, "Cancel Reason") || ""),
    rating: Number(rowValueByHeader_(row, map, "Rating")) || 0,
    feedback: String(rowValueByHeader_(row, map, "Feedback") || ""),
    feedbackDate: String(rowValueByHeader_(row, map, "Feedback Date") || ""),
    lastUpdated: String(rowValueByHeader_(row, map, "Last Updated") || "")
  };
}

function getVerifiedCustomerRows_(sheet, customerName, mobileNumber) {
  const normalizedName = normalizeCustomerName_(customerName);
  const mobile = String(mobileNumber || "").trim();
  if (!normalizedName || !/^[6-9]\d{9}$/.test(mobile)) throw new Error(KAILU_GENERIC_VERIFY_ERROR_);

  const cache = CacheService.getScriptCache();
  const digest = Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, mobile)).replace(/=+$/g, "").slice(0, 36);
  const rateKey = "KAILU_TRACK_RATE_" + digest;
  const failedCount = Number(cache.get(rateKey) || 0);
  if (failedCount >= 10) throw new Error("Too many attempts. Please try again later.");

  const values = sheet.getDataRange().getDisplayValues();
  const map = getHeaderMap_(sheet);
  const nameColumn = getHeaderColumn_(map, "Customer Name");
  const mobileColumn = getHeaderColumn_(map, "Mobile Number");
  if (!nameColumn || !mobileColumn) throw new Error("Order tracking is not configured for this Sheet.");

  const matches = [];
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    const rowName = normalizeCustomerName_(row[nameColumn - 1]);
    const rowMobile = String(row[mobileColumn - 1] || "").replace(/\s+/g, "");
    if (rowName === normalizedName && rowMobile === mobile) {
      const order = buildTrackingOrder_(row, map, i + 1);
      if (order.orderId) matches.push(order);
    }
  }

  if (!matches.length) {
    cache.put(rateKey, String(failedCount + 1), 900);
    throw new Error(KAILU_GENERIC_VERIFY_ERROR_);
  }
  cache.remove(rateKey);
  matches.sort((a, b) => b.rowNumber - a.rowNumber);
  return matches;
}

function findCustomerOrderById_(orders, orderId) {
  const id = String(orderId || "").trim();
  if (!/^KC-\d{8}-\d{6}-[A-F0-9]{6}$/.test(id)) return null;
  return orders.find(order => order.orderId === id) || null;
}

function orderCanBeChanged_(order) {
  const allowed = ["new", "order received", "order confirmed", "processing", "packed"];
  return allowed.indexOf(String(order.status || "").trim().toLowerCase()) !== -1 && !String(order.awbId || "").trim();
}

function doTrackingPost_(e) {
  const p = (e && e.parameter) ? e.parameter : {};
  const action = String(p.action || "").trim();
  const requestId = String(p.requestId || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 100);
  let result;
  let lock = null;
  let lockAcquired = false;
  try {
    if (!requestId) throw new Error("Invalid tracking request. Please reload the page.");

    if (action === "updateOrderStatus") {
      const expectedToken = PropertiesService.getScriptProperties().getProperty("KAILU_ADMIN_TOKEN") || "";
      if (!expectedToken || !p.adminToken || String(p.adminToken) !== expectedToken) throw new Error("Admin authorization failed.");
      lock = LockService.getScriptLock();
      lock.waitLock(15000);
      lockAcquired = true;
      result = adminUpdateOrderStatus_(p);
    } else {
      if (["trackVerify", "getOrders", "getOrderDetails", "editOrder", "cancelOrder", "checkUpdateSuccess", "submitFeedback"].indexOf(action) < 0) {
        throw new Error("Unknown tracking action.");
      }
      if (action === "editOrder" || action === "cancelOrder" || action === "submitFeedback") {
        lock = LockService.getScriptLock();
        lock.waitLock(15000);
        lockAcquired = true;
      }
      const ss = SpreadsheetApp.openById(SHEET_ID);
      const sheet = ss.getSheetByName(SHEET_NAME);
      if (!sheet || sheet.getLastRow() < 2) throw new Error(KAILU_GENERIC_VERIFY_ERROR_);
      ensureOrderSchema_(sheet);
      const orders = getVerifiedCustomerRows_(sheet, p.customerName, p.mobileNumber);

      if (action === "trackVerify" || action === "getOrders") {
        result = { ok: true, orders: orders.map(order => publicTrackingOrder_(order)) };
      } else {
        const order = findCustomerOrderById_(orders, p.orderId);
        if (!order) throw new Error(KAILU_GENERIC_VERIFY_ERROR_);
        if (action === "getOrderDetails" || action === "checkUpdateSuccess") {
          result = { ok: true, order: publicTrackingOrder_(order) };
        } else if (action === "editOrder") {
          result = editCustomerOrder_(ss, sheet, orders, order, p);
        } else if (action === "cancelOrder") {
          result = cancelCustomerOrder_(sheet, order, p);
        } else if (action === "submitFeedback") {
          result = saveCustomerFeedback_(sheet, order, p);
        }
      }
    }
  } catch (error) {
    console.error("KAILU tracking request failed:", error);
    result = { ok: false, message: String(error && error.message ? error.message : "Tracking service is temporarily unavailable.") };
  } finally {
    if (lockAcquired && lock) {
      try { lock.releaseLock(); } catch (_) {}
    }
  }
  const finalResult = result || { ok: false, message: "Tracking service is temporarily unavailable." };
  // Store the private POST result briefly. The browser reads it using JSONP
  // and an unpredictable request ID, avoiding iframe postMessage redirect issues.
  try {
    CacheService.getScriptCache().put(trackingResultCacheKey_(requestId), JSON.stringify(finalResult), 180);
  } catch (trackingCacheWriteError) {
    console.error("Tracking result cache write failed:", trackingCacheWriteError);
  }
  return trackingHtmlResponse_(finalResult, requestId);
}

function trackingResultCacheKey_(requestId) {
  return "KAILU_TRACKING_RESULT_" + String(requestId || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 100);
}

function trackingJsonpResponse_(callback, payload) {
  const safeJson = JSON.stringify(payload || { ok: false, pending: true })
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
  return ContentService.createTextOutput(callback + "(" + safeJson + ");")
    .setMimeType(ContentService.MimeType.JAVASCRIPT);
}

function publicTrackingOrder_(order) {
  return {
    orderId: order.orderId,
    orderDate: order.orderDate,
    customerName: order.customerName,
    mobileNumber: order.mobileNumber,
    email: order.email,
    items: order.items,
    sku: order.sku,
    size: order.size,
    quantity: order.quantity,
    houseBuilding: order.houseBuilding,
    landmark: order.landmark,
    roadArea: order.roadArea,
    pincode: order.pincode,
    city: order.city,
    state: order.state,
    paymentMethod: order.paymentMethod,
    total: order.total,
    status: order.status,
    awbId: order.awbId,
    cancellationDate: order.cancellationDate,
    cancelReason: order.cancelReason,
    rating: order.rating,
    feedback: order.feedback,
    feedbackDate: order.feedbackDate,
    lastUpdated: order.lastUpdated
  };
}

function trackingHtmlResponse_(payload, requestId) {
  const message = { type: "KAILU_TRACKING_RESPONSE", requestId: requestId, payload: payload };
  const json = JSON.stringify(message)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
  const html = "<!doctype html><html><head><meta charset=\"utf-8\"></head><body><script>(function(){var m=" + json + ";try{if(window.parent&&window.parent!==window){window.parent.postMessage(m,\"*\");}}catch(e){}})();<\/script></body></html>";
  return HtmlService.createHtmlOutput(html).setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function editCustomerOrder_(ss, sheet, customerOrders, order, p) {
  if (!orderCanBeChanged_(order)) throw new Error("This order can no longer be edited because shipping has started or an AWB ID is assigned.");
  const customerName = String(p.newCustomerName || p.customerName || "").trim().replace(/\s+/g, " ");
  const mobileNumber = String(p.newMobileNumber || p.mobileNumber || "").trim();
  if (!customerName || customerName.length > 100 || !/^[6-9]\d{9}$/.test(mobileNumber)) throw new Error("Please enter a valid customer name and 10-digit mobile number.");

  const houseBuilding = String(p.houseBuilding || "").trim();
  const landmark = String(p.landmark || "").trim();
  const roadArea = String(p.roadArea || "").trim();
  const pincode = String(p.pincode || "").trim();
  if (!houseBuilding || !roadArea || !/^\d{6}$/.test(pincode)) throw new Error("Please complete the required delivery address fields.");
  const pin = getTrustedPincodeRecord_(pincode);
  if (!pin || pin.cod !== true) throw new Error("This PIN code is not available for Cash on Delivery service.");

  let requestedItems;
  try { requestedItems = JSON.parse(String(p.items || "[]")); }
  catch (_) { throw new Error("Order items could not be read. Please try again."); }
  if (!Array.isArray(requestedItems) || !requestedItems.length || requestedItems.length > 20) throw new Error("Invalid order items.");
  const catalog = getTrustedProducts_();
  const pricedItems = requestedItems.map(item => {
    const sku = String(item.sku || "").trim();
    const size = String(item.size || "").trim().toUpperCase();
    const quantity = Number(item.quantity);
    if (!sku || !size || !Number.isInteger(quantity) || quantity < 1 || quantity > 20) throw new Error("Invalid item size or quantity.");
    const baseSku = sku.replace(/_(XS|S|M|L|XL|XXL|2XL|3XL|4XL|5XL)$/i, "");
    const product = catalog.find(entry => String(entry.baseSku || "").trim() === baseSku || (Array.isArray(entry.variants) && entry.variants.some(variant => String(variant.sku || "").trim() === sku)));
    if (!product || !Array.isArray(product.variants)) throw new Error("A product in this order is no longer available for editing.");
    const variant = product.variants.find(entry => String(entry.size || "").trim().toUpperCase() === size);
    if (!variant) throw new Error("The selected size is not available for this product.");
    const unitPrice = Number(variant.price);
    if (!Number.isFinite(unitPrice) || unitPrice <= 0) throw new Error("The current product price could not be verified.");
    const itemSku = String(variant.sku || (baseSku + "_" + size)).trim();
    return {
      productName: String(product.name || product.shortName || "Product"),
      sku: itemSku,
      color: String(product.color || ""),
      size: size,
      quantity: quantity,
      unitPrice: unitPrice,
      lineTotal: unitPrice * quantity
    };
  });

  // Do not let a changed identity collide with another customer's existing pair.
  const verifiedRows = {};
  customerOrders.forEach(customerOrder => { verifiedRows[customerOrder.rowNumber] = true; });
  const sheetValues = sheet.getDataRange().getDisplayValues();
  const customerNameColumn = getHeaderColumn_(getHeaderMap_(sheet), "Customer Name");
  const mobileNumberColumn = getHeaderColumn_(getHeaderMap_(sheet), "Mobile Number");
  for (let rowIndex = 1; rowIndex < sheetValues.length; rowIndex++) {
    if (verifiedRows[rowIndex + 1]) continue;
    const existingName = normalizeCustomerName_(sheetValues[rowIndex][customerNameColumn - 1]);
    const existingMobile = String(sheetValues[rowIndex][mobileNumberColumn - 1] || "").replace(/\s+/g, "");
    if (existingName === normalizeCustomerName_(customerName) && existingMobile === mobileNumber) {
      throw new Error("These customer details are already linked to another order record. Please contact the store for help.");
    }
  }

  const total = pricedItems.reduce((sum, item) => sum + item.lineTotal, 0);
  const skuSummary = Array.from(new Set(pricedItems.map(item => item.sku))).join(", ");
  const itemSummary = pricedItems.map(item => `${item.productName} | SKU ${item.sku} | Color ${item.color || "-"} | Size ${item.size} | Qty ${item.quantity} | Unit ₹${item.unitPrice} | Line Total ₹${item.lineTotal}`).join("\n");
  const qty = pricedItems.reduce((sum, item) => sum + item.quantity, 0);
  const sizeSummary = Array.from(new Set(pricedItems.map(item => item.size))).join(", ");
  const map = getHeaderMap_(sheet);

  // Customer Name + Mobile Number identify the customer. When either changes,
  // update those identity columns on every row in the verified old identity group.
  customerOrders.forEach(customerOrder => {
    const nameColumn = getHeaderColumn_(map, "Customer Name");
    const mobileColumn = getHeaderColumn_(map, "Mobile Number");
    if (nameColumn) sheet.getRange(customerOrder.rowNumber, nameColumn).setValue(safeCell_(customerName));
    if (mobileColumn) sheet.getRange(customerOrder.rowNumber, mobileColumn).setNumberFormat("@").setValue(mobileNumber);
  });

  const updates = {
    "SKU": safeCell_(skuSummary),
    "Items": safeCell_(itemSummary),
    "Size": safeCell_(sizeSummary),
    "Qty": qty,
    "House No. / Building": safeCell_(houseBuilding),
    "Landmark": safeCell_(landmark),
    "Road / Area / Colony": safeCell_(roadArea),
    "Pincode": pincode,
    "City": safeCell_(pin.district),
    "State": safeCell_(pin.state),
    "Total (INR)": total,
    "Last Updated": new Date()
  };
  Object.keys(updates).forEach(header => {
    const column = getHeaderColumn_(map, header);
    if (column) sheet.getRange(order.rowNumber, column).setValue(updates[header]);
  });
  const pincodeColumn = getHeaderColumn_(map, "Pincode");
  if (pincodeColumn) sheet.getRange(order.rowNumber, pincodeColumn).setNumberFormat("@");
  return { ok: true, message: "Order updated successfully.", orderId: order.orderId };
}

function cancelCustomerOrder_(sheet, order, p) {
  if (!orderCanBeChanged_(order)) throw new Error("This order can no longer be cancelled because shipping has started or it is already closed.");

  // Accept a customer-written cancellation reason instead of fixed dropdown options.
  // The aliases support requests from pages still using older field names.
  const reason = String((p && (p.cancelReason || p.cancellationReason || p.reason || p.cancelReasonDetails)) || "").trim();
  if (!reason) throw new Error("Please enter a cancellation reason.");
  if (reason.length > 500) throw new Error("The cancellation reason must be 500 characters or fewer.");
  const storedReason = reason;

  const map = getHeaderMap_(sheet);
  const statusColumn = getHeaderColumn_(map, "Order Status");
  const cancelColumn = getHeaderColumn_(map, "Cancellation Date");
  const reasonColumn = getHeaderColumn_(map, "Cancel Reason");
  const updatedColumn = getHeaderColumn_(map, "Last Updated");
  const now = new Date();
  if (!statusColumn || !cancelColumn || !reasonColumn) throw new Error("Cancellation fields are not configured in the Sheet.");

  // The Cancel Reason column is intentionally free text. Older versions of
  // this Sheet used a dropdown validation list, which can reject customer-
  // written reasons. Remove only that column's validation rules, preserving
  // every existing cell value and all validations in other columns.
  const maxRows = Math.max(2, sheet.getMaxRows());
  sheet.getRange(2, reasonColumn, maxRows - 1, 1).clearDataValidations();

  const reasonCell = sheet.getRange(order.rowNumber, reasonColumn);
  reasonCell.setNumberFormat("@").setValue(safeCell_(storedReason));
  sheet.getRange(order.rowNumber, statusColumn).setValue("Cancelled");
  sheet.getRange(order.rowNumber, cancelColumn).setValue(now).setNumberFormat("dd/MM/yyyy HH:mm:ss");
  if (updatedColumn) sheet.getRange(order.rowNumber, updatedColumn).setValue(now).setNumberFormat("dd/MM/yyyy HH:mm:ss");
  return { ok: true, message: "Order cancelled successfully.", orderId: order.orderId, status: "Cancelled", cancelReason: storedReason };
}

function saveCustomerFeedback_(sheet, order, p) {
  if (String(order.status || "").trim().toLowerCase() !== "delivered") {
    throw new Error("You can submit a rating and feedback only after the order has been delivered.");
  }
  const rating = Number(p && p.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw new Error("Please select a rating from 1 to 5 stars.");
  }
  const feedback = String((p && p.feedback) || "").trim();
  if (feedback.length > 1000) throw new Error("Feedback must be 1,000 characters or fewer.");

  const map = getHeaderMap_(sheet);
  const ratingColumn = getHeaderColumn_(map, "Rating");
  const feedbackColumn = getHeaderColumn_(map, "Feedback");
  const feedbackDateColumn = getHeaderColumn_(map, "Feedback Date");
  const updatedColumn = getHeaderColumn_(map, "Last Updated");
  if (!ratingColumn || !feedbackColumn || !feedbackDateColumn) {
    throw new Error("The Rating and Feedback columns are not available in the Sheet.");
  }
  const existingRating = String(sheet.getRange(order.rowNumber, ratingColumn).getDisplayValue() || "").trim();
  if (existingRating) throw new Error("Rating and feedback have already been submitted for this order.");

  const now = new Date();
  sheet.getRange(order.rowNumber, ratingColumn).setValue(rating);
  sheet.getRange(order.rowNumber, feedbackColumn).setValue(safeCell_(feedback));
  sheet.getRange(order.rowNumber, feedbackDateColumn).setValue(now).setNumberFormat("dd/MM/yyyy HH:mm:ss");
  if (updatedColumn) sheet.getRange(order.rowNumber, updatedColumn).setValue(now).setNumberFormat("dd/MM/yyyy HH:mm:ss");
  return { ok: true, message: "Your rating and feedback were saved successfully.", orderId: order.orderId, rating: rating, feedback: feedback };
}

function adminUpdateOrderStatus_(p) {
  const orderId = String(p.orderId || "").trim();
  const status = String(p.status || "").trim();
  const allowed = ["New", "Order Received", "Order Confirmed", "Processing", "Packed", "Shipping", "Shipped", "Out for Delivery", "Delivered", "Cancelled"];
  if (!/^KC-\d{8}-\d{6}-[A-F0-9]{6}$/.test(orderId) || allowed.indexOf(status) < 0) throw new Error("Invalid order ID or status.");
  const ss = SpreadsheetApp.openById(SHEET_ID);
  const sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet || sheet.getLastRow() < 2) throw new Error("Order not found.");
  ensureOrderSchema_(sheet);
  const map = getHeaderMap_(sheet);
  const orderIdColumn = getHeaderColumn_(map, "Order ID");
  const match = sheet.getRange(2, orderIdColumn, sheet.getLastRow() - 1, 1).createTextFinder(orderId).matchEntireCell(true).findNext();
  if (!match) throw new Error("Order not found.");
  const row = match.getRow();
  const statusColumn = getHeaderColumn_(map, "Order Status");
  const awbColumn = getHeaderColumn_(map, "AWB ID");
  const updatedColumn = getHeaderColumn_(map, "Last Updated");
  const now = new Date();
  sheet.getRange(row, statusColumn).setValue(status);
  if (awbColumn && p.awbId !== undefined) sheet.getRange(row, awbColumn).setValue(safeCell_(p.awbId));
  if (status === "Cancelled") {
    const cancelledColumn = getHeaderColumn_(map, "Cancellation Date");
    if (cancelledColumn) sheet.getRange(row, cancelledColumn).setValue(now).setNumberFormat("dd/MM/yyyy HH:mm:ss");
  }
  if (updatedColumn) sheet.getRange(row, updatedColumn).setValue(now).setNumberFormat("dd/MM/yyyy HH:mm:ss");
  return { ok: true, orderId: orderId, status: status };
}

function getTrustedProducts_() {
  const props = PropertiesService.getScriptProperties();
  const url = props.getProperty("KAILU_PRODUCTS_DATA_URL") || KAILU_DEFAULT_PRODUCTS_URL_;
  const response = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true });
  if (response.getResponseCode() < 200 || response.getResponseCode() >= 300) throw new Error("Trusted product catalogue could not be loaded. Please contact the store.");
  const source = response.getContentText();
  const start = source.indexOf("[", source.indexOf("products"));
  const end = source.lastIndexOf("]");
  if (start < 0 || end <= start) throw new Error("Trusted product catalogue has an invalid format.");
  const products = JSON.parse(source.substring(start, end + 1));
  if (!Array.isArray(products) || !products.length) throw new Error("Trusted product catalogue is empty.");
  return products;
}

function getTrustedPincodeRecord_(pincode) {
  const cache = CacheService.getScriptCache();
  const cacheKey = "KAILU_PIN_" + String(pincode);
  const cached = cache.get(cacheKey);
  if (cached) {
    try { return JSON.parse(cached); } catch (_) {}
  }
  const props = PropertiesService.getScriptProperties();
  const url = props.getProperty("KAILU_PINCODE_DATA_URL") || KAILU_DEFAULT_PINCODE_URL_;
  const response = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true });
  if (response.getResponseCode() < 200 || response.getResponseCode() >= 300) throw new Error("PIN-code serviceability could not be verified. Please try again later.");
  const source = response.getContentText();
  const assignment = source.indexOf("window.KAILU_PINCODE_DATA");
  const start = source.indexOf("{", assignment);
  const end = source.lastIndexOf("}");
  if (assignment < 0 || start < 0 || end <= start) throw new Error("PIN-code serviceability data has an invalid format.");
  const data = JSON.parse(source.substring(start, end + 1));
  const record = data[String(pincode)] || null;
  if (record) {
    try { cache.put(cacheKey, JSON.stringify(record), 21600); } catch (_) {}
  }
  return record;
}

// Run this once from the Apps Script editor to approve outbound fetch scopes
// and verify that the public GitHub Pages catalogue + pincode files are reachable.
function authorizeTrackingServices() {
  const products = getTrustedProducts_();
  const samplePincode = getTrustedPincodeRecord_("394130");
  if (!samplePincode) throw new Error("Pincode source was reached, but sample PIN 394130 was not found. Check KAILU_PINCODE_DATA_URL.");
  return "Tracking services authorized. Product records: " + products.length + "; sample PIN: " + samplePincode.district + ", " + samplePincode.state + ".";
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
  const orderIdColumn = getHeaderColumn_(getHeaderMap_(sheet), "Order ID");
  if (orderIdColumn < 1) return null;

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
