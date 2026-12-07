// KAILU CREATION — catalog products and WhatsApp order settings.
// IMPORTANT: Replace WHATSAPP_NUMBER with your number including country code, 
// digits only. Example India: "919876543210" (no +, spaces, or hyphens).

const WHATSAPP_NUMBER = "918160621151"; // Optional WhatsApp fallback
const GOOGLE_SCRIPT_URL = "https://script.google.com/macros/s/AKfycbyl59Am03u9_9TH9rbxi67_8jXgHd6HpR0O6Vp_NLEK2n7ur6IbhTeWshBBjyzjipS9/exec" 
//"https://script.google.com/macros/s/AKfycbyIyoGbUmWSd3I164G45QWCnyz4FQcQiYgH5LMTnVYMg5DoH9dMh-6EljOoo4WqLmXSPw/exec";
const CURRENCY = "INR";

// Branded, local fallback for missing product-photo URLs (no broken-image icon).
const PHOTO_FALLBACK = `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="900" viewBox="0 0 800 900"><rect width="800" height="900" fill="#f5f1e9"/><g fill="none" stroke="#b9c5bc" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"><rect x="285" y="320" width="230" height="185" rx="18"/><circle cx="355" cy="375" r="22"/><path d="M300 475l65-65 54 48 38-35 43 52"/></g><text x="400" y="570" text-anchor="middle" font-family="Arial,sans-serif" font-size="25" fill="#315448">KAILU CREATION</text><text x="400" y="610" text-anchor="middle" font-family="Arial,sans-serif" font-size="20" fill="#78877d">Photo unavailable</text></svg>'
)}`;
const imageAvailabilityCache = new Map();
let detailMediaLoadToken = 0;

// Cache both successful and failed image checks so invalid links are not retried repeatedly.
function isImageAvailable(src) {
  if (!src) return Promise.resolve(false);
  if (imageAvailabilityCache.has(src)) return imageAvailabilityCache.get(src);
  const result = new Promise(resolve => {
    const image = new Image();
    image.addEventListener("load", () => resolve(image.naturalWidth > 0 && image.naturalHeight > 0), { once: true });
    image.addEventListener("error", () => resolve(false), { once: true });
    image.src = src;
  });
  imageAvailabilityCache.set(src, result);
  return result;
}

const PINCODE_DATA = window.KAILU_PINCODE_DATA || Object.create(null);

function setPincodeFeedback(message, status = "info", target = null) {
  const feedback = target || $("#pincodeFeedback");
  if (!feedback) return;
  feedback.textContent = message;
  feedback.dataset.status = status;
}

function clearAutoLocationFields(city = $("#city"), state = $("#state")) {
  if (city) city.value = "";
  if (state) state.value = "";
  if (city) city.classList.remove("field-invalid");
  if (state) state.classList.remove("field-invalid");
}

// Uses the supplied courier serviceability list. District is shown in the City field.
function validatePincode(options = {}) {
  const pincodeField = options.pincodeField || $("#pincode");
  const cityField = options.cityField || $("#city");
  const stateField = options.stateField || $("#state");
  const feedbackElement = options.feedbackElement || null;
  if (!pincodeField || !cityField || !stateField) {
    return { valid: false, message: "Pincode validation is unavailable." };
  }

  const pin = pincodeField.value.trim();
  const showIncomplete = options.showIncomplete === true;
  pincodeField.setAttribute("aria-invalid", "false");

  if (!/^[0-9]{6}$/.test(pin)) {
    clearAutoLocationFields(cityField, stateField);
    if (showIncomplete) {
      const message = pin ? "Please enter a valid 6-digit PIN code." : "Please enter your 6-digit PIN code.";
      pincodeField.classList.add("field-invalid");
      pincodeField.setAttribute("aria-invalid", "true");
      setPincodeFeedback(message, "error", feedbackElement);
      return { valid: false, message };
    }
    pincodeField.classList.remove("field-invalid");
    if (pin.length > 0) {
      setPincodeFeedback(`Enter ${Math.max(0, 6 - pin.length)} more digit${6 - pin.length === 1 ? "" : "s"} to look up City and State.`, "info", feedbackElement);
    } else {
      setPincodeFeedback("Enter a 6-digit PIN code to fill City and State automatically.", "info", feedbackElement);
    }
    return { valid: false, message: "Enter a valid 6-digit PIN code." };
  }

  const match = PINCODE_DATA[pin];
  if (!match) {
    clearAutoLocationFields(cityField, stateField);
    const message = `PIN code ${pin} was not found in the courier serviceability list. Please check the PIN code.`;
    pincodeField.classList.add("field-invalid");
    pincodeField.setAttribute("aria-invalid", "true");
    setPincodeFeedback(`✕ ${message}`, "error", feedbackElement);
    return { valid: false, message };
  }

  cityField.value = match.district || "";
  stateField.value = match.state || "";
  cityField.classList.remove("field-invalid");
  stateField.classList.remove("field-invalid");

  if (!match.cod) {
    const message = `PIN code found (${match.district}, ${match.state}), but Cash on Delivery is not available for this PIN. Please use another PIN code.`;
    pincodeField.classList.add("field-invalid");
    pincodeField.setAttribute("aria-invalid", "true");
    setPincodeFeedback(`✕ ${message}`, "error", feedbackElement);
    return { valid: false, message, record: match };
  }

  pincodeField.classList.remove("field-invalid");
  pincodeField.setAttribute("aria-invalid", "false");
  setPincodeFeedback(`✓ Delivery available for ${match.district}, ${match.state} (Cash on Delivery).`, "success", feedbackElement);
  return { valid: true, message: "Pincode verified.", record: match };
}

// products-data.js is the single source of catalog truth. Both the current
// grouped format (products + size variants) and a row-per-size spreadsheet
// export are supported here, so catalog values are never duplicated below.
function readCatalogField(object, ...keys) {
  for (const key of keys) {
    if (object && Object.prototype.hasOwnProperty.call(object, key)) {
      const value = object[key];
      if (value !== undefined && value !== null && String(value).trim() !== "") return value;
    }
  }
  return undefined;
}

function toInventory(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
}

function normalizeCatalogRecords(records) {
  if (!Array.isArray(records)) return [];
  // A flattened data export can contain one record per SKU/size. Merge rows
  // with the same Catalog ID (or fallback identity) into one color variant.
  const hasNestedVariants = records.some(record => Array.isArray(record.variants));
  if (hasNestedVariants) return records;

  const merged = new Map();
  records.forEach((record, index) => {
    const catalogId = readCatalogField(record, "catalogId", "Catalog ID", "id", "ID");
    const groupCode = readCatalogField(record, "groupCode", "Group Code", "group_code");
    const color = readCatalogField(record, "color", "Color");
    const name = readCatalogField(record, "name", "Product Name", "productName");
    const baseSku = readCatalogField(record, "baseSku", "Base SKU", "Short Name", "shortName", "sku", "Sku", "SKU");
    const key = String(catalogId ?? `${groupCode ?? "group"}::${color ?? "color"}::${baseSku ?? name ?? index}`);
    if (!merged.has(key)) {
      const first = { ...record, variants: [] };
      merged.set(key, first);
    }
    const target = merged.get(key);
    target.variants.push({
      sku: readCatalogField(record, "sku", "Sku", "SKU", "variantSku"),
      size: readCatalogField(record, "size", "Size"),
      inventory: readCatalogField(record, "inventory", "Inventory", "stock", "Stock"),
      mrp: readCatalogField(record, "mrp", "MRP Price", "mrpPrice", "MRP"),
      price: readCatalogField(record, "price", "Sell Price", "sellPrice", "Selling Price"),
      rating: readCatalogField(record, "rating", "Rating"),
      reviews: readCatalogField(record, "reviews", "Reviews"),
      tag: readCatalogField(record, "tag", "Tag")
    });
  });
  return [...merged.values()];
}

const rawCatalogProducts = normalizeCatalogRecords(window.KAILU_PRODUCTS || window.products || []);
const SIZE_ORDER = ["XS", "S", "M", "L", "XL", "XXL", "2XL", "3XL", "4XL", "5XL"];
const COLOR_BACKGROUNDS = {
  blue: "#e9dfd0", navy: "#e9dfd0", mustard: "#f0e4c9", yellow: "#f0e4c9",
  cream: "#e4e5d8", black: "#e4e5d8", maroon: "#f0e0e4", red: "#f0e0e4",
  white: "#f5f3ee", green: "#e1eadf", pink: "#f4e1e8", purple: "#e9e1f2"
};

function normalizeProduct(record, index) {
  const rawImages = readCatalogField(record, "images", "Images");
  const images = Array.isArray(rawImages)
    ? rawImages.map(image => typeof image === "string" ? image : readCatalogField(image, "url", "link", "src")).filter(Boolean)
    : [
        readCatalogField(record, "image1Link", "Image-1(Front) Link", "Image-1 (Front) Link", "image", "Image"),
        readCatalogField(record, "image2Link", "Image-2 Link"),
        readCatalogField(record, "image3Link", "Image-3 Link"),
        readCatalogField(record, "image4Link", "Image-4 Link"),
        readCatalogField(record, "image5Link", "Image-5 Link")
      ].filter(Boolean);
  const rawVariants = Array.isArray(record.variants) && record.variants.length ? record.variants : [record];
  const variants = rawVariants.map(variant => {
    const ratingRaw = Number(readCatalogField(variant, "rating", "Rating") ?? readCatalogField(record, "rating", "Rating") ?? 0);
    // Tolerate spreadsheet exports where 4.8 is accidentally represented as 48.
    const rating = ratingRaw > 5 && ratingRaw <= 50 ? ratingRaw / 10 : ratingRaw;
    const size = String(readCatalogField(variant, "size", "Size") ?? "").trim();
    const inventory = toInventory(readCatalogField(variant, "inventory", "Inventory", "stock", "Stock"));
    const variantSku = String(readCatalogField(variant, "sku", "Sku", "SKU", "variantSku") ?? "").trim();
    const baseSkuRaw = String(readCatalogField(record, "baseSku", "Base SKU") ?? "").trim();
    const fallbackBaseSku = String(readCatalogField(record, "sku", "Sku", "SKU") ?? "").replace(/_(XS|S|M|L|XL|XXL|2XL|3XL|4XL|5XL)$/i, "");
    const baseSku = baseSkuRaw || fallbackBaseSku;
    return {
      sku: variantSku || (baseSku && size ? `${baseSku}_${size}` : baseSku),
      size,
      inventory,
      mrp: Number(readCatalogField(variant, "mrp", "MRP Price", "mrpPrice", "MRP") ?? readCatalogField(record, "mrp", "MRP Price", "mrpPrice", "MRP") ?? 0),
      price: Number(readCatalogField(variant, "price", "Sell Price", "sellPrice", "Selling Price") ?? readCatalogField(record, "price", "Sell Price", "sellPrice", "Selling Price") ?? 0),
      rating: Number.isFinite(rating) ? rating : 0,
      reviews: Number(readCatalogField(variant, "reviews", "Reviews") ?? readCatalogField(record, "reviews", "Reviews") ?? 0),
      tag: String(readCatalogField(variant, "tag", "Tag") ?? readCatalogField(record, "tag", "Tag") ?? "").trim()
    };
  }).filter(variant => variant.size || variant.sku);
  variants.sort((a, b) => {
    const ai = SIZE_ORDER.indexOf(a.size.toUpperCase());
    const bi = SIZE_ORDER.indexOf(b.size.toUpperCase());
    return (ai < 0 ? 999 : ai) - (bi < 0 ? 999 : bi) || a.size.localeCompare(b.size);
  });

  const idValue = readCatalogField(record, "id", "Catalog ID", "catalogId", "ID");
  const baseSku = String(readCatalogField(record, "baseSku", "Base SKU") ?? variants[0]?.sku?.replace(/_(XS|S|M|L|XL|XXL|2XL|3XL|4XL|5XL)$/i, "") ?? "");
  const name = String(readCatalogField(record, "name", "Product Name", "productName") ?? readCatalogField(record, "shortName", "Short Name") ?? `Product ${index + 1}`);
  const displayColor = String(readCatalogField(record, "color", "Color") ?? "As shown in photos");
  const rawTag = String(readCatalogField(record, "tag", "Tag") ?? variants[0]?.tag ?? "SALE");
  const tag = rawTag.toLowerCase() === "sell" ? "SALE" : rawTag.toUpperCase();
  const groupCode = String(readCatalogField(record, "groupCode", "Group Code", "group_code") ?? idValue ?? index + 1);
  const firstAvailable = variants.find(variant => variant.inventory > 0) || variants[0] || {};
  const rating = Number(firstAvailable.rating ?? 0);
  const background = COLOR_BACKGROUNDS[displayColor.toLowerCase()] || "#f2eee8";

  return {
    id: Number.isFinite(Number(idValue)) ? Number(idValue) : index + 1,
    catalogId: String(idValue ?? index + 1),
    groupCode,
    category: String(readCatalogField(record, "category", "Category") ?? "Collection"),
    name,
    shortName: String(readCatalogField(record, "shortName", "Short Name") ?? name),
    baseSku,
    sku: baseSku,
    displayColor,
    colorName: displayColor,
    fabric: String(readCatalogField(record, "fabric", "Fabric") ?? ""),
    description: String(readCatalogField(record, "description", "Description") ?? ""),
    image: images[0] || "",
    gallery: images.slice(1),
    // An explicitly present videoUrl is authoritative, including an empty value.
    // This prevents an old/alternate "Video Link" field from showing a VIDEO
    // button on catalogs where videoUrl is intentionally blank.
    video: String(
      Object.prototype.hasOwnProperty.call(record, "videoUrl")
        ? (record.videoUrl ?? "")
        : (readCatalogField(record, "Video Link", "videoLink", "video") ?? "")
    ).trim(),
    localVideo: String(readCatalogField(record, "localVideo") ?? ""),
    tag,
    color: background,
    price: Number(firstAvailable.price ?? 0),
    mrp: Number(firstAvailable.mrp ?? 0),
    rating,
    reviews: Number(firstAvailable.reviews ?? 0),
    variants,
    stock: variants.reduce((sum, variant) => sum + variant.inventory, 0)
  };
}

const products = rawCatalogProducts.map(normalizeProduct).filter(product => product.image || product.variants.length);

// Wishlisted catalog IDs are stored locally on this device/browser.
const WISHLIST_STORAGE_KEY = "kailuCreationWishlistV1";
let wishlistIds = new Set();
let wishlistMode = false;
try {
  const savedWishlist = JSON.parse(localStorage.getItem(WISHLIST_STORAGE_KEY) || "[]");
  if (Array.isArray(savedWishlist)) wishlistIds = new Set(savedWishlist.map(String));
} catch (error) {
  // Storage can be unavailable in private browsing; wishlist remains usable for this session.
}

function catalogWishlistKey(product) {
  return String(product?.catalogId || product?.id || "");
}

function isCatalogWishlisted(product) {
  return wishlistIds.has(catalogWishlistKey(product));
}

function persistWishlist() {
  try {
    localStorage.setItem(WISHLIST_STORAGE_KEY, JSON.stringify([...wishlistIds]));
  } catch (error) {
    // Keep the in-session selection even when persistent browser storage is blocked.
  }
}

function updateWishlistShortcut() {
  const shortcut = $("#wishlistShortcut");
  const count = $("#wishlistCount");
  if (count) count.textContent = String(wishlistIds.size);
  if (shortcut) {
    shortcut.classList.toggle("is-active", wishlistMode);
    shortcut.setAttribute("aria-pressed", String(wishlistMode));
    shortcut.title = wishlistMode ? "Show all catalogs" : "Show wishlist";
    shortcut.setAttribute("aria-label", wishlistMode ? "Show all catalogs" : `Show wishlist, ${wishlistIds.size} saved`);
  }
}

function buildCatalogShareUrl(product) {
  const url = new URL(window.location.href);
  url.searchParams.set("catalog", catalogWishlistKey(product));
  url.hash = "";
  return url.toString();
}

async function shareCatalog(productId) {
  const product = products.find(item => String(item.id) === String(productId) || String(item.catalogId) === String(productId));
  if (!product) {
    showToast("This catalog could not be found.");
    return;
  }
  const url = buildCatalogShareUrl(product);
  const shareData = {
    title: `${product.name} | KAILU CREATION™`,
    text: `View this ${product.displayColor || ""} catalog from KAILU CREATION™: ${product.name}`.trim(),
    url
  };
  if (navigator.share) {
    try {
      await navigator.share(shareData);
      return;
    } catch (error) {
      if (error && error.name === "AbortError") return;
      // Fall back to copying the link if native sharing is unavailable or fails.
    }
  }
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(url);
    } else {
      const field = document.createElement("textarea");
      field.value = url;
      field.setAttribute("readonly", "");
      field.style.position = "fixed";
      field.style.opacity = "0";
      document.body.appendChild(field);
      field.select();
      const copied = document.execCommand("copy");
      field.remove();
      if (!copied) throw new Error("Clipboard copy failed");
    }
    showToast("Catalog link copied. Now send it to anyone.");
  } catch (error) {
    window.prompt("Copy this catalog link and send it:", url);
  }
}

function toggleCatalogWishlist(productId) {
  const product = products.find(item => String(item.id) === String(productId) || String(item.catalogId) === String(productId));
  if (!product) return;
  const key = catalogWishlistKey(product);
  const wasSaved = wishlistIds.has(key);
  if (wasSaved) wishlistIds.delete(key);
  else wishlistIds.add(key);
  persistWishlist();
  updateWishlistShortcut();
  renderProducts();
  showToast(wasSaved ? "Removed from Wishlist." : "Added to Wishlist ♥");
}

function getVariantForSize(product, size) {
  if (!product) return null;
  return (product.variants || []).find(variant => variant.size === String(size || "")) || null;
}
function getVariantInventory(product, size) {
  const variant = getVariantForSize(product, size);
  return variant ? variant.inventory : 0;
}
function getProductInventory(product) {
  return (product?.variants || []).reduce((sum, variant) => sum + toInventory(variant.inventory), 0);
}
function getAvailableVariantCount(product) {
  return (product?.variants || []).filter(variant => variant.inventory > 0).length;
}
function getCartVariantCount(productId, size, excludeUnitIndex = null) {
  let count = 0;
  Object.entries(cart || {}).forEach(([id, quantity]) => {
    if (Number(id) !== Number(productId)) return;
    const sizes = Array.isArray(cartUnitSizes[id]) ? cartUnitSizes[id] : [];
    for (let i = 0; i < Number(quantity || 0); i += 1) {
      if (excludeUnitIndex !== null && i === excludeUnitIndex) continue;
      if (String(sizes[i] || "") === String(size || "")) count += 1;
    }
  });
  return count;
}
function getCartProductCount(productId) {
  return Number(cart[productId] || 0);
}
function getProductGroups() {
  const groups = new Map();
  products.forEach(product => {
    const key = String(product.groupCode || product.id);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(product);
  });
  return [...groups.entries()].map(([groupCode, groupVariants]) => ({ groupCode, groupVariants }));
}


const $ = (selector) => document.querySelector(selector);
const productGrid = $("#productGrid");
const searchInput = $("#searchInput");
const categoryFilter = $("#categoryFilter");
const sortSelect = $("#sortSelect");
const cartDrawer = $("#cartDrawer");
const cartContent = $("#cartContent");
const overlay = $("#overlay");
const cartItems = $("#cartItems");
const cartEmpty = $("#cartEmpty");
const cartBottom = $("#cartBottom");
const toast = $("#toast");
let cart = {};
const cartUnitSizes = {};
let toastTimer;

// Keep all cart content scrolling inside one dedicated viewport. The cart
// heading is deliberately outside this scroller so it can never be displaced
// or covered when checkout fields are brought into view.
function scrollCartContentTo(target, { behavior = "smooth", block = "nearest" } = {}) {
  if (!target || !cartContent || !cartContent.contains(target)) return;

  const containerRect = cartContent.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  const edgeGap = 12;
  let delta = 0;

  if (block === "start") {
    delta = targetRect.top - containerRect.top - edgeGap;
  } else if (block === "center") {
    delta = targetRect.top - containerRect.top - (cartContent.clientHeight - targetRect.height) / 2;
  } else if (block === "end") {
    delta = targetRect.bottom - containerRect.top - cartContent.clientHeight + edgeGap;
  } else if (targetRect.top < containerRect.top + edgeGap) {
    delta = targetRect.top - containerRect.top - edgeGap;
  } else if (targetRect.bottom > containerRect.bottom - edgeGap) {
    delta = targetRect.bottom - containerRect.bottom + edgeGap;
  }

  if (Math.abs(delta) < 1) return;
  const maxScrollTop = Math.max(0, cartContent.scrollHeight - cartContent.clientHeight);
  const nextScrollTop = Math.max(0, Math.min(maxScrollTop, cartContent.scrollTop + delta));
  cartContent.scrollTo({ top: nextScrollTop, behavior });
}

const money = (amount) => new Intl.NumberFormat("en-IN", {
  style: "currency", currency: CURRENCY, maximumFractionDigits: 2
}).format(amount);
const catalogMoney = (amount) => new Intl.NumberFormat("en-IN", {
  style: "currency", currency: CURRENCY, maximumFractionDigits: 0
}).format(amount);

function renderCategories() {
  [...new Set(products.map(p => p.category))].sort().forEach(category => {
    const option = document.createElement("option");
    option.value = category;
    option.textContent = category;
    categoryFilter.appendChild(option);
  });
}

function getVisibleProducts() {
  // Show every catalog/color record separately in Shop Catalogs.
  // Group Code is still used inside the detail popup for switching colors,
  // but it no longer hides sibling colors from the listing.
  const query = searchInput.value.trim().toLowerCase();
  const visible = products.filter(product => {
    const matchesQuery = `${product.name} ${product.shortName} ${product.category} ${product.description} ${product.displayColor} ${product.baseSku}`.toLowerCase().includes(query);
    const matchesCategory = categoryFilter.value === "all" || product.category === categoryFilter.value;
    const matchesWishlist = !wishlistMode || isCatalogWishlisted(product);
    return matchesQuery && matchesCategory && matchesWishlist;
  });
  if (sortSelect.value === "low") visible.sort((a,b) => a.price - b.price);
  if (sortSelect.value === "high") visible.sort((a,b) => b.price - a.price);
  if (sortSelect.value === "name") visible.sort((a,b) => a.name.localeCompare(b.name));
  return visible;
}

function renderProducts() {
  const visible = getVisibleProducts();
  productGrid.replaceChildren();
  $("#emptyProducts").hidden = visible.length !== 0;
  const emptyHeading = $("#emptyProducts").querySelector("h3");
  const emptyText = $("#emptyProducts").querySelector("p");
  if (wishlistMode && wishlistIds.size === 0) {
    if (emptyHeading) emptyHeading.textContent = "Your wishlist is empty";
    if (emptyText) emptyText.textContent = "Tap the heart icon on a catalog to save it here.";
  } else {
    if (emptyHeading) emptyHeading.textContent = "No products found";
    if (emptyText) emptyText.textContent = wishlistMode ? "No saved catalogs match the current filters." : "Try another search or category.";
  }
  $("#productSummary").textContent = wishlistMode
    ? `${visible.length} saved catalog${visible.length === 1 ? "" : "s"}`
    : `${visible.length} catalog${visible.length === 1 ? "" : "s"} to explore`;
  updateWishlistShortcut();
  visible.forEach(product => {
    const card = document.createElement("article");
    card.className = "product-card compact-product-card";
    card.innerHTML = `
      <div class="product-image" style="background:${product.color}">
        ${product.tag ? `<span class="product-tag">${escapeHtml(product.tag)}</span>` : ""}
        <div class="catalog-card-actions" aria-label="Catalog actions">
          <button class="catalog-icon-button share-catalog-button" type="button" data-share-catalog="${product.id}" aria-label="Share ${escapeHtml(product.name)} catalog link" title="Share catalog link">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.7 10.7 6.6-4.1M8.7 13.3l6.6 4.1"/></svg>
          </button>
          <button class="catalog-icon-button wishlist-catalog-button${isCatalogWishlisted(product) ? " is-wishlisted" : ""}" type="button" data-wishlist-catalog="${product.id}" aria-label="${isCatalogWishlisted(product) ? "Remove from" : "Add to"} wishlist: ${escapeHtml(product.name)}" aria-pressed="${isCatalogWishlisted(product) ? "true" : "false"}" title="${isCatalogWishlisted(product) ? "Remove from wishlist" : "Add to wishlist"}">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8l1.1 1.1L12 21l7.8-7.5 1.1-1.1a5.5 5.5 0 0 0-.1-7.8Z"/></svg>
          </button>
        </div>
        <img class="catalog-photo" src="${product.image}" alt="${escapeHtml(product.name)}" role="button" tabindex="0" aria-label="Open full-size photo: ${escapeHtml(product.name)}" draggable="false">
        <video class="catalog-video" data-main-video="${product.id}" controls muted preload="metadata" playsinline aria-label="${escapeHtml(product.name)} product video" hidden></video>
        <button class="gallery-next" type="button" aria-label="Next photo or video" data-gallery-next="${product.id}" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 4 8 8-8 8"/></svg></button>
      </div>
      <div class="product-gallery" data-gallery="${product.id}">
        <div class="gallery-controls-row">
          <div class="gallery-dots" aria-label="Choose a product photo or video">
            <button type="button" class="gallery-dot active" data-gallery-photo="${product.id}" data-src="${product.image}" aria-label="Main photo" aria-current="true"></button>
            ${(product.gallery || []).map((src, index) => `
              <button type="button" class="gallery-dot" data-gallery-photo="${product.id}" data-src="${src}" aria-label="Product photo ${index + 2}"></button>`).join("")}
            <button type="button" class="gallery-dot gallery-video-dot" data-gallery-video="${product.id}" aria-label="Play ${escapeHtml(product.name)} video" hidden></button>
          </div>
        </div>
      </div>
      <div class="product-info compact-product-info">
        <span class="product-category">${escapeHtml(product.category)}</span>
        <h3>${escapeHtml(product.name)}</h3>
        <div class="product-pricing compact-product-pricing" aria-label="Price ${catalogMoney(product.price)}, MRP ${catalogMoney(product.mrp || product.price)}, ${product.mrp > product.price ? Math.round((1 - product.price / product.mrp) * 100) : 0} percent off">
          <strong class="price">${catalogMoney(product.price)}</strong>
          <span class="mrp-label">MRP <del>${catalogMoney(product.mrp || product.price)}</del></span>
          ${product.mrp > product.price ? `<span class="discount-badge">${Math.round((1 - product.price / product.mrp) * 100)}% OFF</span>` : ""}
        </div>
        <div class="compact-product-actions" aria-label="Purchase actions">
          <button class="card-add-to-cart" type="button" data-add="${product.id}" aria-label="Add to cart: ${escapeHtml(product.name)}">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3h2l2.1 11.2a2 2 0 0 0 2 1.6h8.8a2 2 0 0 0 1.9-1.4L22 8H6"/><circle cx="10" cy="20" r="1.4"/><circle cx="18" cy="20" r="1.4"/></svg>
            <span>+ Add to Cart</span>
          </button>
          <button class="card-buy-now" type="button" data-buy="${product.id}" aria-label="Buy now: ${escapeHtml(product.name)}">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13.2 2 5.8 13h5l-.8 9L18.2 10h-5z"/></svg>
            <span>Buy Now</span>
          </button>
        </div>
        <button class="more-details-button" type="button" data-view-catalog="${product.id}" aria-label="More details for ${escapeHtml(product.name)}">
          <span class="more-details-line" aria-hidden="true"></span>
          <svg class="more-details-file" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h8"/></svg>
          <span class="more-details-label">More Details</span>
          <svg class="more-details-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>
          <span class="more-details-line" aria-hidden="true"></span>
        </button>
      </div>`;
    productGrid.appendChild(card);

    // Remove failed optional gallery items without breaking the remaining photos.
    card.querySelectorAll("[data-gallery-photo]").forEach(dot => {
      const image = new Image();
      image.addEventListener("error", () => {
        if (dot.dataset.src !== product.image) dot.remove();
        updateGalleryControls(card, product);
      });
      image.addEventListener("load", () => updateGalleryControls(card, product));
      image.src = dot.dataset.src;
    });
    const mainPhoto = card.querySelector(".catalog-photo");
    const video = card.querySelector("[data-main-video]");
    const videoDot = card.querySelector("[data-gallery-video]");
    mainPhoto.dataset.currentSrc = product.image;
    mainPhoto.addEventListener("error", async () => {
      const failedSrc = mainPhoto.dataset.currentSrc || mainPhoto.getAttribute("src") || "";
      if (!failedSrc || failedSrc === PHOTO_FALLBACK || mainPhoto.dataset.usingFallback === "true") return;
      const candidates = [...card.querySelectorAll("[data-gallery-photo]")]
        .map(dot => dot.dataset.src)
        .filter(src => src && src !== failedSrc);
      for (const candidate of candidates) {
        if (await isImageAvailable(candidate)) {
          mainPhoto.dataset.currentSrc = candidate;
          mainPhoto.dataset.usingFallback = "false";
          mainPhoto.src = candidate;
          mainPhoto.alt = product.name;
          card.querySelectorAll("[data-gallery-photo]").forEach(dot => {
            const active = dot.dataset.src === candidate;
            dot.classList.toggle("active", active);
            if (active) dot.setAttribute("aria-current", "true");
            else dot.removeAttribute("aria-current");
          });
          return;
        }
      }
      mainPhoto.dataset.usingFallback = "true";
      mainPhoto.dataset.currentSrc = PHOTO_FALLBACK;
      mainPhoto.src = PHOTO_FALLBACK;
      mainPhoto.alt = `${product.name} photo unavailable`;
    });
    video.muted = true;
    video.defaultMuted = true;
    video.preload = "none";
    video.playsInline = true;
    if (product.video) {
      video.dataset.videoSrc = product.video;
      videoDot.hidden = false;
    } else {
      videoDot.hidden = true;
    }
    video.addEventListener("error", () => {
      video.pause();
      video.hidden = true;
      mainPhoto.hidden = false;
      videoDot.hidden = true;
      updateGalleryControls(card, product);
    });
    updateGalleryControls(card, product);
  });
}

function updateGalleryControls(card, product) {
  const photoThumbs = [...card.querySelectorAll("[data-gallery-photo]")];
  const extraPhotos = photoThumbs.filter(thumb => thumb.dataset.src !== product.image);
  const videoThumb = card.querySelector("[data-gallery-video]");
  const next = card.querySelector("[data-gallery-next]");
  const hasVideo = videoThumb && !videoThumb.hidden;
  next.hidden = extraPhotos.length === 0 && !hasVideo;
  const gallery = card.querySelector(".product-gallery");
  gallery.hidden = photoThumbs.length <= 1 && !hasVideo;
}

// Catch rare image failures in cart thumbnails/lightbox too. The catalog and detail
// images have dedicated handlers so they can try another valid product photo first.
document.addEventListener("error", event => {
  const image = event.target;
  if (!(image instanceof HTMLImageElement) || image.src === PHOTO_FALLBACK) return;
  if (image.classList.contains("catalog-photo") || image.id === "detailProductImage") return;
  image.src = PHOTO_FALLBACK;
  image.alt = image.alt || "Product photo unavailable";
}, true);

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({
    "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"
  }[char]));
}

function addToCart(id, selectedSize = "") {
  const product = products.find(item => item.id === Number(id));
  if (!product) {
    showToast("This catalog could not be added. Please refresh the page.");
    return;
  }
  if (selectedSize) {
    const available = getVariantInventory(product, selectedSize);
    const alreadyInCart = getCartVariantCount(id, selectedSize);
    if (available <= alreadyInCart) {
      showToast(available <= 0 ? `${product.displayColor} / ${selectedSize}: Out of Stock.` : `Only ${available} unit(s) available for size ${selectedSize}.`);
      return;
    }
  } else if (getCartProductCount(id) >= getProductInventory(product)) {
    showToast(`${product.name}: Out of Stock.`);
    return;
  }
  if (!Array.isArray(cartUnitSizes[id])) cartUnitSizes[id] = [];
  cart[id] = (cart[id] || 0) + 1;
  cartUnitSizes[id].push(selectedSize || "");
  renderCart();
  
  // Meta Pixel: send the exact Catalogue product ID for this item.
  if (typeof window.fbq === "function") {
    window.fbq("track", "AddToCart", buildMetaCatalogParams([
      { product, quantity: 1, size: selectedSize }
    ]));
  }
  
  // Add to Cart should only show a brief confirmation; keep the catalog visible.
  showToast(`${product.name} added to your cart.`);

}

function buyNow(id, selectedSize = "", quantity = 1) {
  // Buy Now starts checkout with the selected catalog only.
  const count = Math.max(1, Math.min(10, Number(quantity) || 1));
  const product = products.find(item => item.id === Number(id));
  if (!product || getProductInventory(product) <= 0) {
    showToast("This catalog is Out of Stock.");
    return;
  }
  if (selectedSize && count > getVariantInventory(product, selectedSize)) {
    showToast(`Only ${getVariantInventory(product, selectedSize)} unit(s) available for size ${selectedSize}.`);
    return;
  }
  cart = { [id]: count };
  Object.keys(cartUnitSizes).forEach(key => delete cartUnitSizes[key]);
  cartUnitSizes[id] = Array.from({ length: count }, () => selectedSize || "");
  renderCart();
 
  openCart();
  startSizeStep();
  showToast(selectedSize ? "Catalog added. Confirm size and delivery details." : "Select a clothing size first.");
}

function startSizeStep() {
  clearValidationHighlights();
  showKailuCheckoutStep({ pushHistory: true, trackMeta: true, scroll: false });
  const firstProductSize = cartItems.querySelector(".cart-size-picker");
  if (firstProductSize) scrollCartContentTo(firstProductSize, { behavior: "smooth", block: "center" });
}

function clearValidationHighlights() {
  document.querySelectorAll(".field-invalid, .size-invalid").forEach(el => el.classList.remove("field-invalid", "size-invalid"));
}

function highlightMissingFields() {
  clearValidationHighlights();
  const missing = [];
  ["customerName", "mobileNumber", "houseBuilding", "roadArea", "pincode", "city", "state"].forEach(id => {
    const field = $("#" + id);
    if (field && !field.value.trim()) {
      field.classList.add("field-invalid");
      missing.push(field);
    }
  });
  if ($("#pincode").value.trim() && !/^[0-9]{6}$/.test($("#pincode").value.trim())) {
    $("#pincode").classList.add("field-invalid");
    missing.push($("#pincode"));
  }
  const mobileField = $("#mobileNumber");
  if (mobileField && mobileField.value.trim() && !/^[6-9][0-9]{9}$/.test(mobileField.value.trim())) {
    mobileField.classList.add("field-invalid");
    missing.push(mobileField);
  }
  const first = missing.find(Boolean);
  if (first) scrollCartContentTo(first, { behavior:"smooth", block:"center" });
  return missing;
}

function addCartUnit(id) {
  const product = products.find(item => item.id === Number(id));
  if (!product) return;
  if (!Array.isArray(cartUnitSizes[id])) cartUnitSizes[id] = [];
  cart[id] = (cart[id] || 0) + 1;
  cartUnitSizes[id].push("");
  renderCart();
}

function removeCartUnit(id, unitIndex) {
  const key = String(id);
  if (!cart[key]) return;
  const sizes = Array.isArray(cartUnitSizes[key]) ? cartUnitSizes[key] : [];
  const index = Number(unitIndex);
  if (Number.isInteger(index) && index >= 0 && index < sizes.length) sizes.splice(index, 1);
  cart[key] -= 1;
  if (cart[key] <= 0) {
    delete cart[key];
    delete cartUnitSizes[key];
  } else {
    cartUnitSizes[key] = sizes.slice(0, cart[key]);
  }
  renderCart();
}

function getCartUnits() {
  const units = [];
  Object.entries(cart).forEach(([id, quantity]) => {
    const product = products.find(item => item.id === Number(id));
    if (!product || quantity <= 0) return;
    if (!Array.isArray(cartUnitSizes[id])) cartUnitSizes[id] = [];
    while (cartUnitSizes[id].length < quantity) cartUnitSizes[id].push("");
    if (cartUnitSizes[id].length > quantity) cartUnitSizes[id].length = quantity;
    for (let unitIndex = 0; unitIndex < quantity; unitIndex += 1) {
      units.push({ product, unitIndex, size: cartUnitSizes[id][unitIndex] || "" });
    }
  });
  return units;
}

// Aggregate individual pieces by product + size for the order backend.
function getCartEntries() {
  const grouped = new Map();
  getCartUnits().forEach(unit => {
    const key = `${unit.product.id}::${unit.size}`;
    if (!grouped.has(key)) grouped.set(key, { product: unit.product, quantity: 0, size: unit.size });
    grouped.get(key).quantity += 1;
  });
  return [...grouped.values()];
}

function renderCart() {
  const previousScrollTop = cartItems.scrollTop;
  const units = getCartUnits();
  const count = units.length;
  const total = units.reduce((sum, unit) => {
    const variant = getVariantForSize(unit.product, unit.size);
    return sum + Number(variant?.price ?? unit.product.price ?? 0);
  }, 0);

  $("#cartCount").textContent = count;
  $("#drawerCount").textContent = `(${count})`;
  $("#cartTotal").textContent = money(total);

  // Render one visible row for every physical piece, so Cart (8) shows 8 rows,
  // with a separate size selection and remove action for each piece.
  cartItems.replaceChildren();
  cartItems.hidden = count === 0;
  cartEmpty.hidden = count > 0;
  cartBottom.hidden = count === 0;
  cartItems.style.display = count > 0 ? "block" : "";
  const checkoutFields = $("#checkoutFields");
  const proceedButton = $("#proceedCheckout");
  if (count === 0) {
    if (checkoutFields) {
      checkoutFields.hidden = true;
      checkoutFields.dataset.opened = "false";
    }
    if (proceedButton) proceedButton.hidden = true;
  } else if (checkoutFields && checkoutFields.dataset.opened !== "true") {
    checkoutFields.hidden = true;
    if (proceedButton) proceedButton.hidden = false;
  }

  units.forEach(({product, unitIndex, size}) => {
    const row = document.createElement("div");
    row.className = "cart-line cart-unit-line";
    row.dataset.cartProductId = String(product.id);
    row.dataset.cartUnitIndex = String(unitIndex);
    row.innerHTML = `
      <div class="cart-thumb"><img src="${product.image}" alt="${escapeHtml(product.name)}"></div>
      <div class="cart-product-details">
        <h4>${escapeHtml(product.name)}</h4>
        <div class="unit-price">${money(Number(getVariantForSize(product, size)?.price ?? product.price))} / item</div>
        <div class="cart-size-picker" role="group" aria-label="Choose size for item ${unitIndex + 1}: ${escapeHtml(product.name)}">
          <span class="cart-size-label">Size:</span>
          ${(product.variants || []).map(variant => `<button type="button" class="size-button cart-size-button ${size === variant.size ? "selected" : ""}" data-unit-size="${escapeHtml(variant.size)}" data-product-id="${product.id}" data-unit-index="${unitIndex}" aria-pressed="${size === variant.size ? "true" : "false"}" ${variant.inventory <= 0 ? 'disabled title="Out of Stock"' : ""}>${escapeHtml(variant.size)}${variant.inventory <= 0 ? " · Out of Stock" : ""}</button>`).join("")}
        </div>
        <div class="quantity-controls cart-unit-controls">
          <button type="button" class="cart-add-one" data-add-unit="${product.id}" aria-label="Add one more ${escapeHtml(product.name)}">＋ Add one</button>
          <button type="button" class="remove-button" data-remove-unit="${product.id}" data-unit-index="${unitIndex}">Remove item</button>
        </div>
      </div>
      <div class="line-price">${money(Number(getVariantForSize(product, size)?.price ?? product.price))}</div>`;
    cartItems.appendChild(row);
  });
  cartItems.scrollTop = previousScrollTop;
}

// Centralized storefront navigation state. Every visible navigation layer gets
// one same-document History API entry, so system Back closes only the top layer.
let kailuUiHistorySequence = 0;
let kailuLastHistoryState = null;

function getKailuHistoryState() {
  return history.state && typeof history.state === "object" ? history.state : {};
}

function setKailuHistoryState(state, url = window.location.href) {
  try {
    history.replaceState(state, "", url);
    kailuLastHistoryState = history.state;
    return true;
  } catch (error) {
    console.warn("KAILU: Could not replace navigation history state.", error);
    return false;
  }
}

function pushKailuUiHistory(uiName, extraState = {}, url = window.location.href) {
  const currentState = getKailuHistoryState();
  const nextState = {
    ...currentState,
    kailuApp: true,
    kailuUI: uiName,
    kailuBase: false,
    kailuExitGuard: false,
    kailuUiToken: `kailu-${uiName}-${Date.now()}-${++kailuUiHistorySequence}`,
    ...extraState
  };

  // Re-opening the same UI must not create duplicate history entries.
  if (currentState.kailuApp === true && currentState.kailuUI === uiName) {
    return setKailuHistoryState({ ...currentState, ...extraState }, url) ? false : false;
  }

  try {
    history.pushState(nextState, "", url);
    kailuLastHistoryState = history.state;
    return true;
  } catch (error) {
    console.warn(`KAILU: Could not add ${uiName} history entry.`, error);
    return false;
  }
}

function replaceKailuUiHistory(uiName, extraState = {}, url = window.location.href) {
  const currentState = getKailuHistoryState();
  const nextState = { ...currentState, ...extraState, kailuApp: true };
  if (uiName) {
    nextState.kailuUI = uiName;
    nextState.kailuUiToken = `kailu-${uiName}-${Date.now()}-${++kailuUiHistorySequence}`;
  } else {
    delete nextState.kailuUI;
    delete nextState.kailuUiToken;
  }
  return setKailuHistoryState(nextState, url);
}

function initializeKailuHistory() {
  const currentState = getKailuHistoryState();
  if (currentState.kailuApp === true) {
    kailuLastHistoryState = currentState;
    // A page reload can restore the base Home entry without its guard.
    // Re-arm it so the first Android/browser Back still shows Exit confirmation.
    if (currentState.kailuUI === "home" && currentState.kailuExitGuard !== true) {
      const guardState = {
        ...currentState,
        kailuBase: false,
        kailuExitGuard: true,
        kailuExitBackDelta: 2,
        kailuUiToken: `kailu-home-guard-${Date.now()}-${++kailuUiHistorySequence}`
      };
      try {
        history.pushState(guardState, "", window.location.href);
        kailuLastHistoryState = history.state;
      } catch (error) {
        console.warn("KAILU: Could not restore the Home exit guard.", error);
      }
    }
    return;
  }

  const currentUrl = new URL(window.location.href);
  const startInShop = currentUrl.hash === "#products" || currentUrl.searchParams.has("catalog");
  const baseUrl = new URL(currentUrl.href);
  baseUrl.hash = "";
  const baseState = {
    ...currentState,
    kailuApp: true,
    kailuUI: "home",
    kailuBase: true,
    kailuExitGuard: false,
    kailuUiToken: `kailu-home-base-${Date.now()}`
  };

  try {
    history.replaceState(baseState, "", `${baseUrl.pathname}${baseUrl.search}`);
    if (startInShop) {
      const shopState = {
        ...baseState,
        kailuUI: "shop",
        kailuBase: false,
        kailuSection: "products",
        kailuUiToken: `kailu-shop-${Date.now()}`
      };
      history.pushState(shopState, "", `${baseUrl.pathname}${baseUrl.search}#products`);
    } else {
      const guardState = {
        ...baseState,
        kailuExitGuard: true,
        kailuExitBackDelta: 2,
        kailuUiToken: `kailu-home-guard-${Date.now()}`
      };
      history.pushState(guardState, "", `${baseUrl.pathname}${baseUrl.search}`);
    }
    kailuLastHistoryState = history.state;
  } catch (error) {
    console.warn("KAILU: Browser history initialization was limited.", error);
    kailuLastHistoryState = history.state || baseState;
  }
}

initializeKailuHistory();

function ensureKailuHomeExitGuard(backDelta = 2) {
  const currentState = getKailuHistoryState();
  if (currentState.kailuApp === true && currentState.kailuUI === "home" && currentState.kailuExitGuard === true) {
    return currentState;
  }
  const guardState = {
    ...currentState,
    kailuApp: true,
    kailuUI: "home",
    kailuBase: false,
    kailuExitGuard: true,
    kailuExitBackDelta: backDelta,
    kailuUiToken: `kailu-home-guard-${Date.now()}-${++kailuUiHistorySequence}`
  };
  try {
    history.pushState(guardState, "", window.location.href);
    kailuLastHistoryState = history.state;
    return history.state;
  } catch (error) {
    console.warn("KAILU: Could not add the Home exit guard.", error);
    return currentState;
  }
}

function navigateToKailuShop() {
  const currentState = getKailuHistoryState();
  const nextUrl = new URL(window.location.href);
  nextUrl.hash = "products";
  const url = `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`;

  // An Add-to-Cart action can visually close Details while deliberately
  // retaining its history entry, allowing Cart Back to restore that Details UI.
  // Starting a different navigation from that hidden state resets it to Shop.
  if (currentState.kailuUI === "catalog-details" && catalogDetailsModal?.hidden) {
    replaceKailuUiHistory("shop", { kailuSection: "products", catalogId: undefined, catalogScrollY: undefined }, url);
  } else if (currentState.kailuUI !== "shop") {
    pushKailuUiHistory("shop", { kailuSection: "products" }, url);
  } else {
    replaceKailuUiHistory("shop", { kailuSection: "products" }, url);
  }

  const section = $("#products");
  if (section) section.scrollIntoView({ behavior: "smooth", block: "start" });
}

function navigateToKailuHome() {
  const nextUrl = new URL(window.location.href);
  nextUrl.hash = "";
  const currentState = getKailuHistoryState();
  const homeState = {
    ...currentState,
    kailuApp: true,
    kailuUI: "home",
    kailuBase: false,
    kailuExitGuard: true,
    kailuExitBackDelta: 2,
    kailuUiToken: `kailu-home-guard-${Date.now()}-${++kailuUiHistorySequence}`
  };
  try {
    history.replaceState(homeState, "", `${nextUrl.pathname}${nextUrl.search}`);
    kailuLastHistoryState = history.state;
  } catch (error) {
    console.warn("KAILU: Could not update the Home URL.", error);
  }
  const section = $("#home");
  if (section) window.scrollTo({ top: 0, behavior: "smooth" });
}

function scrollToCatalogList() {
  const catalogSection = $("#products");
  const nextUrl = new URL(window.location.href);
  nextUrl.hash = "products";
  replaceKailuUiHistory("shop", { kailuSection: "products" }, `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`);
  if (catalogSection) catalogSection.scrollIntoView({ behavior: "smooth", block: "start" });
}

function resetKailuCheckoutStep() {
  const checkoutFields = $("#checkoutFields");
  const deliveryFields = $("#deliveryFields");
  const proceedButton = $("#proceedCheckout");
  if (checkoutFields) {
    checkoutFields.hidden = true;
    checkoutFields.dataset.opened = "false";
  }
  if (deliveryFields) deliveryFields.hidden = true;
  if (proceedButton) proceedButton.hidden = getCartUnits().length === 0;
}

function showKailuCheckoutStep(options = {}) {
  const checkoutFields = $("#checkoutFields");
  const deliveryFields = $("#deliveryFields");
  const proceedButton = $("#proceedCheckout");
  if (!checkoutFields) return;
  if (options.pushHistory !== false) pushKailuUiHistory("checkout", { kailuCheckoutStep: "buy-now" });
  checkoutFields.hidden = false;
  checkoutFields.dataset.opened = "true";
  if (deliveryFields) deliveryFields.hidden = true;
  if (proceedButton) proceedButton.hidden = true;
  if (options.trackMeta === true) trackMetaInitiateCheckout();
  if (options.scroll !== false) scrollCartContentTo(checkoutFields, { behavior: "smooth", block: "start" });
}

function openCart(options = {}) {
  const wasHidden = cartDrawer.hidden;
  cartDrawer.hidden = false;
  overlay.hidden = false;
  document.body.classList.add("cart-open");
  document.body.style.overflow = "hidden";
  if (wasHidden) {
    if (cartContent) cartContent.scrollTop = 0;
    if (options.fromHistory !== true) pushKailuUiHistory("cart");
  }
  if (!options.fromHistory) $("#closeCart").focus();
}

function closeCart(options = {}) {
  const wasOpen = !cartDrawer.hidden;
  cartDrawer.hidden = true;
  overlay.hidden = true;
  document.body.classList.remove("cart-open");
  document.body.style.overflow = "";
  if (!options.skipHistory && !options.fromPopstate && wasOpen) {
    const currentState = getKailuHistoryState();
    if (currentState.kailuUI === "checkout") {
      // Checkout and Cart are two nested UI states. Closing the drawer removes
      // both so the previous Details/Shop screen becomes active again.
      history.go(-2);
    } else if (currentState.kailuUI === "cart") {
      history.back();
    }
  }
  if (!options.fromPopstate) $("#cartShortcut").focus();
}
function showToast(message) {
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2100);
}

// One official Order ID is created in the browser and reused for the Sheet,
// verification and Meta Pixel Purchase event. Keep it until save is confirmed
// so a retry of the same submission cannot create a second order.
const PENDING_ORDER_ID_STORAGE_KEY = "kailuPendingOrderIdV1";
const KAILU_ORDER_ID_PATTERN = /^KC-\d{8}-\d{6}-[A-F0-9]{6}$/;

function createKailuOrderId() {
  const now = new Date();
  const datePart = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
  const timePart = `${String(now.getHours()).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}${String(now.getSeconds()).padStart(2, "0")}`;
  let randomPart;

  if (window.crypto && typeof window.crypto.getRandomValues === "function") {
    const bytes = new Uint8Array(3);
    window.crypto.getRandomValues(bytes);
    randomPart = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("").toUpperCase();
  } else {
    randomPart = Math.floor(Math.random() * 0x1000000).toString(16).padStart(6, "0").toUpperCase();
  }

  return `KC-${datePart}-${timePart}-${randomPart}`;
}

function getOrCreatePendingOrderId() {
  try {
    const saved = sessionStorage.getItem(PENDING_ORDER_ID_STORAGE_KEY);
    if (saved && KAILU_ORDER_ID_PATTERN.test(saved)) return saved;
  } catch (error) {
    // Continue with an in-memory Order ID when session storage is unavailable.
  }

  const orderId = createKailuOrderId();
  try {
    sessionStorage.setItem(PENDING_ORDER_ID_STORAGE_KEY, orderId);
  } catch (error) {
    // The request can still be submitted; persistence is best-effort.
  }
  return orderId;
}

function clearPendingOrderId(orderId) {
  try {
    if (sessionStorage.getItem(PENDING_ORDER_ID_STORAGE_KEY) === orderId) {
      sessionStorage.removeItem(PENDING_ORDER_ID_STORAGE_KEY);
    }
  } catch (error) {
    // Ignore storage failures; this key is only a retry safeguard.
  }
}

function verifyOrderSaved(orderId) {
  return new Promise((resolve, reject) => {
    const callbackName = `kailuOrderVerify_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    const script = document.createElement("script");
    let finished = false;
    const cleanup = () => {
      if (script.parentNode) script.parentNode.removeChild(script);
      try { delete window[callbackName]; } catch (_) { window[callbackName] = undefined; }
    };
    const finish = (handler, value) => {
      if (finished) return;
      finished = true;
      clearTimeout(timeoutId);
      cleanup();
      handler(value);
    };
    const timeoutId = setTimeout(() => {
      finish(reject, new Error("Order verification timed out."));
    }, 10000);

    window[callbackName] = result => finish(resolve, result);
    script.onerror = () => finish(reject, new Error("Could not contact the order verification service."));
    const query = new URLSearchParams({
      action: "verify",
      orderId,
      callback: callbackName,
      _: String(Date.now())
    });
    script.src = `${GOOGLE_SCRIPT_URL}?${query.toString()}`;
    document.head.appendChild(script);
  });
}

function waitForSavedOrder(orderId, maxAttempts = 6) {
  return (async () => {
    let lastError = null;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const result = await verifyOrderSaved(orderId);
        if (result && result.ok === true && result.orderId) return result;
        if (result && result.pending !== true) return result;
      } catch (error) {
        lastError = error;
      }
      if (attempt < maxAttempts - 1) {
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
    }
    return {
      ok: false,
      pending: true,
      message: lastError
        ? "Order save could not be verified yet. Please do not submit a new order; retry this same order shortly."
        : "Order save is still being confirmed. Please try again shortly."
    };
  })();
}

// Build Meta commerce parameters from the same Catalogue ID used in the feed.
// Prefer catalogId; productId/id are fallbacks for existing product records.
function buildMetaCatalogParams(items, eventValue) {
  const contents = (Array.isArray(items) ? items : []).map(item => {
    const product = item && item.product ? item.product : item;
    const rawId = item?.catalogId ?? product?.catalogId ?? item?.productId ?? product?.id;
    const id = String(rawId ?? "").trim();
    const quantity = Math.max(0, Number(item?.quantity ?? 1) || 0);
    const variant = product && item?.size ? getVariantForSize(product, item.size) : null;
    const rawPrice = item?.unitPrice ?? item?.item_price ?? variant?.price ?? product?.price;
    const itemPrice = Number(rawPrice ?? 0);
    if (!id || quantity <= 0) return null;
    return {
      id,
      quantity,
      ...(Number.isFinite(itemPrice) ? { item_price: itemPrice } : {})
    };
  }).filter(Boolean);

  const contentIds = [...new Set(contents.map(item => item.id))];
  const itemCount = contents.reduce((sum, item) => sum + item.quantity, 0);
  const calculatedValue = contents.reduce(
    (sum, item) => sum + (Number(item.item_price) || 0) * item.quantity,
    0
  );

  return {
    content_ids: contentIds,
    content_type: "product",
    contents,
    value: Number(Number(eventValue ?? calculatedValue).toFixed(2)),
    currency: CURRENCY,
    num_items: itemCount
  };
}

function trackMetaInitiateCheckout() {
  if (typeof window.fbq !== "function") return false;
  const entries = getCartEntries();
  if (!entries.length) return false;
  window.fbq("track", "InitiateCheckout", buildMetaCatalogParams(entries));
  return true;
}

// Browser Pixel Purchase is sent ONLY after Apps Script confirms the saved row.
// The Meta eventID is the one official Order ID created for this order.
function trackMetaPurchase(orderId, total, orderItems) {
  const confirmedOrderId = String(orderId || "").trim();
  if (!confirmedOrderId || typeof window.fbq !== "function") return false;

  const storageKey = `kailuMetaPurchaseSent_${confirmedOrderId}`;
  try {
    if (localStorage.getItem(storageKey) === "1") return false;
  } catch (error) {
    // Tracking can proceed if local storage is unavailable.
  }

  const purchaseParams = buildMetaCatalogParams(orderItems, total);
  window.fbq("track", "Purchase", purchaseParams, { eventID: confirmedOrderId });

  try {
    localStorage.setItem(storageKey, "1");
  } catch (error) {
    // The Meta Pixel call has already been queued; ignore storage restrictions.
  }
  return true;
}

async function sendWhatsAppOrder() {
  const deliveryFields = $("#deliveryFields");
  if (deliveryFields) deliveryFields.hidden = false;
  const missingUnitSize = getCartUnits().find(unit => !unit.size);
  if (missingUnitSize) {
    const row = cartItems.querySelector(`[data-cart-product-id="${missingUnitSize.product.id}"][data-cart-unit-index="${missingUnitSize.unitIndex}"]`);
    if (row) scrollCartContentTo(row, { behavior: "smooth", block: "center" });
    showToast(`Please select a size for every item. Missing size: ${missingUnitSize.product.name}.`);
    return;
  }
  const pincodeValidation = validatePincode({ showIncomplete: true });
  if (!pincodeValidation.valid) {
    const pincodeField = $("#pincode");
    if (pincodeField) {
      scrollCartContentTo(pincodeField, { behavior: "smooth", block: "center" });
      pincodeField.focus({ preventScroll: true });
    }
    showToast(pincodeValidation.message);
    return;
  }
  const missingFields = highlightMissingFields();
  if (missingFields.length) {
    showToast("Please complete the highlighted fields.");
    return;
  }
  const entries = getCartEntries();
  if (!entries.length) {
    showToast("Please add a product first");
    return;
  }
  const name = $("#customerName").value.trim();
  const mobileNumber = $("#mobileNumber").value.trim();
  const houseBuilding = $("#houseBuilding").value.trim();
  const landmark = $("#landmark").value.trim();
  const roadArea = $("#roadArea").value.trim();
  const pincode = $("#pincode").value.trim();
  const city = $("#city").value.trim();
  const state = $("#state").value.trim();
  const fields = [
    ["customerName", name], ["mobileNumber", mobileNumber], ["houseBuilding", houseBuilding],
    ["roadArea", roadArea], ["pincode", pincode], ["city", city], ["state", state]
  ];
  const missing = fields.find(([, value]) => !value);
  if (missing) {
    $("#" + missing[0]).focus();
    showToast("Please complete all required fields");
    return;
  }
  if (!/^[0-9]{6}$/.test(pincode)) {
    $("#pincode").focus();
    showToast("Please enter a valid 6-digit PIN code");
    return;
  }
  if (!/^[6-9][0-9]{9}$/.test(mobileNumber)) {
    $("#mobileNumber").focus();
    showToast("Please enter a valid 10-digit mobile number");
    return;
  }
  const customerEmail = $("#customerEmail") ? $("#customerEmail").value.trim() : "";
  if (customerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) {
    $("#customerEmail").focus();
    showToast("Please enter a valid email address or leave it blank.");
    return;
  }
  if (!GOOGLE_SCRIPT_URL.startsWith("https://script.google.com/macros/s/") ||
      GOOGLE_SCRIPT_URL.includes("PASTE_YOUR_GOOGLE_APPS_SCRIPT_WEB_APP_URL_HERE")) {
    showToast("Order system not connected. Add your Apps Script Web App URL in script.js.");
    return;
  }

  const orderItems = entries.map(({product, quantity, size}) => {
    const variant = getVariantForSize(product, size);
    const unitPrice = Number(variant?.price ?? product.price ?? 0);
    return {
      productName: product.name,
      productId: product.id, // Preserve the existing Apps Script / Sheet field.
      catalogId: String(product.catalogId || product.id), // Exact Meta Catalogue item ID.
      groupCode: product.groupCode,
      sku: variant?.sku || (product.baseSku && size ? `${product.baseSku}_${size}` : product.baseSku),
      color: product.displayColor,
      size: size || "",
      quantity,
      unitPrice,
      lineTotal: unitPrice * quantity
    };
  });
  const total = orderItems.reduce((sum, item) => sum + item.lineTotal, 0);
  const orderId = getOrCreatePendingOrderId();
  const payload = new URLSearchParams({
    store: "KAILU CREATION™",
    customerName: name,
    email: customerEmail,
    mobileNumber,
    size: orderItems.map(item => `${item.size}`).join(";"),
    // size: orderItems.map(item => `${item.productName}: ${item.size}`).join("; "),
    houseBuilding,
    landmark,
    roadArea,
    pincode,
    city,
    state,
    paymentMethod: "Cash on Delivery (COD)",
    currency: "INR",
    total: String(total),
    orderId,
    items: JSON.stringify(orderItems)
  });

  const submitButton = $("#whatsappOrder");
  const originalText = submitButton.innerHTML;
  submitButton.disabled = true;
  submitButton.textContent = "Submitting order…";
  try {
    // Apps Script accepts the cross-origin form POST. Its response is opaque,
    // so use the existing JSONP verification endpoint to obtain the real Order ID.
    await fetch(GOOGLE_SCRIPT_URL, {
      method: "POST",
      mode: "no-cors",
      body: payload
    });

    const verification = await waitForSavedOrder(orderId);
    if (!verification || verification.ok !== true || !verification.orderId) {
      if (verification && verification.pending !== true) {
        clearPendingOrderId(orderId);
      }
      showToast(verification && verification.message
        ? verification.message
        : "Order save is not confirmed yet. Please try again shortly.");
      submitButton.innerHTML = originalText;
      submitButton.disabled = false;
      return;
    }

    const savedOrderId = String(verification.orderId).trim();
    if (savedOrderId !== orderId) {
      showToast("Order ID verification mismatch. Please contact the store before retrying.");
      submitButton.innerHTML = originalText;
      submitButton.disabled = false;
      return;
    }
    // The Apps Script has confirmed this exact Order ID. Show the success dialog
    // immediately, before analytics or optional cart/navigation work can fail.
    const successShown = showKailuOrderSuccess(savedOrderId);
    if (!successShown) {
      const successModal = $("#orderSuccessModal");
      if (!successModal) {
        showToast("Your order request has been submitted successfully. Our team will contact you soon.");
      } else if (hasShownKailuOrderSuccess(savedOrderId)) {
        // A previously confirmed Order ID must never display the same dialog twice.
        showToast("This order has already been submitted successfully.");
      }
    }

    // Analytics is best-effort only: a Meta Pixel exception must never hide
    // the already-earned order confirmation or make a saved order look failed.
    try {
      trackMetaPurchase(savedOrderId, total, orderItems);
    } catch (trackingError) {
      console.warn("KAILU: Order was saved, but Meta Purchase tracking failed.", trackingError);
    }

    clearPendingOrderId(orderId);
    submitButton.textContent = "Order Request Sent";

    // The following are post-confirmation UI cleanups. Keep each independent
    // so a cart or scrolling issue cannot interrupt the success dialog.
    try {
      cart = {};
      Object.keys(cartUnitSizes).forEach(id => delete cartUnitSizes[id]);
      renderCart();
    } catch (cartRenderError) {
      console.warn("KAILU: Order was saved, but the cart could not be refreshed.", cartRenderError);
    }

    try {
      closeCart({ skipHistory: true });
    } catch (cartCloseError) {
      console.warn("KAILU: Order was saved, but the cart could not be closed automatically.", cartCloseError);
    }

    try {
      ["customerName", "customerEmail", "mobileNumber", "houseBuilding", "landmark", "roadArea", "pincode", "city", "state"].forEach(id => {
        const field = $("#" + id);
        if (field) field.value = "";
      });
    } catch (fieldResetError) {
      console.warn("KAILU: Order was saved, but checkout fields could not be reset.", fieldResetError);
    }

    try {
      const productsSection = $("#products");
      if (productsSection) productsSection.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (scrollError) {
      console.warn("KAILU: Order was saved, but catalog scrolling failed.", scrollError);
    }
  } catch (error) {
    showToast("Could not send order. Check internet and try again.");
    submitButton.innerHTML = originalText;
    submitButton.disabled = false;
    return;
  }
  setTimeout(() => {
    submitButton.innerHTML = originalText;
    submitButton.disabled = false;
  }, 3500);
}

// Keep one confirmed success dialog per Order ID in the current tab. The
// server-side Order ID verification above is the only path that calls this.
const KAILU_SUCCESS_SHOWN_PREFIX = "kailuOrderSuccessShownV1:";
const kailuSuccessShownOrderIds = new Set();

function hasShownKailuOrderSuccess(orderId) {
  const key = String(orderId || "").trim();
  if (!key) return true;
  if (kailuSuccessShownOrderIds.has(key)) return true;
  try {
    return sessionStorage.getItem(`${KAILU_SUCCESS_SHOWN_PREFIX}${key}`) === "1";
  } catch (error) {
    return false;
  }
}

function markKailuOrderSuccessShown(orderId) {
  const key = String(orderId || "").trim();
  if (!key) return;
  kailuSuccessShownOrderIds.add(key);
  try {
    sessionStorage.setItem(`${KAILU_SUCCESS_SHOWN_PREFIX}${key}`, "1");
  } catch (error) {
    // The in-memory Set still prevents duplicate dialogs if storage is blocked.
  }
}

function hideKailuOrderSuccess() {
  const successModal = $("#orderSuccessModal");
  if (successModal) successModal.hidden = true;
  document.body.classList.remove("success-modal-open");
}

function showKailuOrderSuccess(orderId) {
  const confirmedOrderId = String(orderId || "").trim();
  const successModal = $("#orderSuccessModal");
  if (!confirmedOrderId || !successModal || !successModal.hidden || hasShownKailuOrderSuccess(confirmedOrderId)) {
    return false;
  }

  // Make the success state visible first. Navigation history and focus are
  // enhancements only and must not be able to prevent the confirmation.
  successModal.dataset.orderId = confirmedOrderId;
  successModal.hidden = false;
  document.body.classList.add("success-modal-open");
  markKailuOrderSuccessShown(confirmedOrderId);

  try {
    const successBackDelta = getKailuHistoryState().catalogId !== undefined ? 3 : 2;
    replaceKailuUiHistory("success", {
      kailuSuccessBackDelta: successBackDelta,
      kailuSuccessOrderId: confirmedOrderId
    });
  } catch (historyError) {
    console.warn("KAILU: Success dialog is visible, but its navigation history could not be updated.", historyError);
  }

  try {
    const continueButton = $("#continueShoppingSuccess");
    if (continueButton) continueButton.focus({ preventScroll: true });
  } catch (focusError) {
    console.warn("KAILU: Success dialog is visible, but focus could not be moved to its button.", focusError);
  }
  return true;
}

const continueShoppingSuccess = $("#continueShoppingSuccess");
function returnToCatalogList() {
  const successModal = $("#orderSuccessModal");
  if (!successModal || successModal.hidden || kailuSuccessReturnInProgress) return;

  hideKailuOrderSuccess();
  closeCart({ skipHistory: true });

  const catalogSection = $("#products");
  const successBackDelta = Math.max(2, Number(getKailuHistoryState().kailuSuccessBackDelta) || 2);
  kailuSuccessReturnInProgress = true;
  if (catalogSection) {
    window.scrollTo({ top: Math.max(0, catalogSection.getBoundingClientRect().top + window.scrollY - 12), behavior: "smooth" });
  }
  history.go(-successBackDelta);
}
if (continueShoppingSuccess) {
  continueShoppingSuccess.addEventListener("click", returnToCatalogList);
}
document.addEventListener("keydown", event => {
  const successModal = $("#orderSuccessModal");
  if (event.key === "Escape" && successModal && !successModal.hidden) {
    returnToCatalogList();
  }
});

// Product details popup: keep listing cards compact and show full details on request.
let activeCatalogProduct = null;
let activeCatalogMedia = [];
let activeCatalogMediaIndex = 0;
let selectedCatalogSize = "";
let catalogQuantity = 1;

const catalogDetailsModal = $("#catalogDetailsModal");
const detailGalleryDots = $("#detailGalleryDots");
const detailProductImage = $("#detailProductImage");
const detailProductVideo = $("#detailProductVideo");

// Keep the product-details popup in the browser history so mobile/Android Back
// closes the popup first instead of navigating away from the storefront.
let catalogDetailsHistoryToken = null;
let catalogDetailsHistoryEntryActive = false;
let catalogDetailsSavedScrollY = 0;
let catalogDetailsShouldRestoreScroll = true;

function restoreCatalogDetailsScrollPosition() {
  const savedY = Math.max(0, Number(catalogDetailsSavedScrollY) || 0);
  // Run after the browser's own history scroll restoration to preserve the exact
  // catalog-list position across both Android Back and the popup close controls.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    window.scrollTo({ left: 0, top: savedY, behavior: "instant" });
  }));
}

function clearCatalogDetailsHistoryState(state) {
  const nextState = state && typeof state === "object" ? { ...state } : {};
  if (nextState.kailuUI === "catalog-details" || nextState.kailuUI === "shared-catalog") {
    delete nextState.kailuUI;
    delete nextState.kailuUiToken;
    delete nextState.catalogDetailsToken;
    delete nextState.catalogScrollY;
    delete nextState.catalogId;
  }
  return nextState;
}

detailProductImage.addEventListener("error", () => {
  const failedSrc = detailProductImage.dataset.currentImageSrc || detailProductImage.getAttribute("src") || "";
  if (!failedSrc || failedSrc === PHOTO_FALLBACK) return;

  // Mark the URL invalid, and remove it from the carousel if it is still present.
  imageAvailabilityCache.set(failedSrc, Promise.resolve(false));
  const failedIndex = activeCatalogMedia.findIndex(item => item.type === "photo" && item.src === failedSrc);
  if (failedIndex >= 0) {
    activeCatalogMedia.splice(failedIndex, 1);
    if (failedIndex <= activeCatalogMediaIndex) {
      activeCatalogMediaIndex = Math.min(failedIndex, Math.max(0, activeCatalogMedia.length - 1));
    }
  }

  // Even if the failed URL no longer matches the active gallery (for example,
  // a slow request finishing after a product switch), never leave a broken <img>.
  if (activeCatalogMedia.length) {
    activeCatalogMediaIndex = Math.max(0, Math.min(activeCatalogMediaIndex, activeCatalogMedia.length - 1));
    renderDetailGalleryDots();
    updateDetailGallery(activeCatalogMediaIndex);
    return;
  }

  detailProductVideo.pause();
  detailProductVideo.hidden = true;
  detailProductVideo.removeAttribute("src");
  detailProductVideo.load();
  detailProductImage.dataset.currentImageSrc = PHOTO_FALLBACK;
  detailProductImage.src = PHOTO_FALLBACK;
  detailProductImage.alt = `${activeCatalogProduct?.name || "Product"} photo unavailable`;
  detailProductImage.hidden = false;
  $("#detailGalleryPrev").hidden = true;
  $("#detailGalleryNext").hidden = true;
  renderDetailGalleryDots();
});

detailProductVideo.addEventListener("error", () => {
  const failedSrc = detailProductVideo.getAttribute("src") || "";
  if (!failedSrc || !activeCatalogProduct) return;
  const failedIndex = activeCatalogMedia.findIndex(item => item.type === "video" && item.src === failedSrc);
  if (failedIndex < 0) return;

  detailProductVideo.pause();
  detailProductVideo.hidden = true;
  detailProductVideo.removeAttribute("src");
  detailProductVideo.load();
  activeCatalogMedia.splice(failedIndex, 1);
  activeCatalogMediaIndex = Math.max(0, Math.min(activeCatalogMediaIndex, activeCatalogMedia.length - 1));
  renderDetailGalleryDots();
  if (activeCatalogMedia.length) {
    updateDetailGallery(activeCatalogMediaIndex);
  } else {
    detailProductImage.dataset.currentImageSrc = PHOTO_FALLBACK;
    detailProductImage.src = PHOTO_FALLBACK;
    detailProductImage.alt = `${activeCatalogProduct.name} photo unavailable`;
    detailProductImage.hidden = false;
    $("#detailGalleryPrev").hidden = true;
    $("#detailGalleryNext").hidden = true;
  }
  showToast("This product video could not be loaded. Please try another catalog photo.");
});

function updateDetailSku() {
  if (!activeCatalogProduct) return;
  const selectedVariant = getVariantForSize(activeCatalogProduct, selectedCatalogSize);
  const sku = selectedVariant?.sku || (activeCatalogProduct.baseSku && selectedCatalogSize
    ? `${activeCatalogProduct.baseSku}_${selectedCatalogSize}`
    : activeCatalogProduct.baseSku || `KC-${String(activeCatalogProduct.id).padStart(3, "0")}`);
  $("#detailProductSku").textContent = `SKU: ${sku}`;
}

function updateDetailPricing() {
  if (!activeCatalogProduct) return;
  const variant = getVariantForSize(activeCatalogProduct, selectedCatalogSize) ||
    (activeCatalogProduct.variants || []).find(item => item.inventory > 0) ||
    (activeCatalogProduct.variants || [])[0] || {};
  const price = Number(variant.price ?? activeCatalogProduct.price ?? 0);
  const mrp = Number(variant.mrp ?? activeCatalogProduct.mrp ?? price);
  const discount = mrp > price ? Math.round((1 - price / mrp) * 100) : 0;
  $("#detailProductPricing").innerHTML = `<strong>${catalogMoney(price)}</strong><span class="detail-mrp">MRP <del>${catalogMoney(mrp)}</del></span>${discount ? `<span class="detail-discount">${discount}% OFF</span>` : ""}`;
}

function updateCatalogSizeOptions() {
  const options = $("#detailSizeOptions");
  if (!options || !activeCatalogProduct) return;
  options.replaceChildren();
  (activeCatalogProduct.variants || []).forEach(variant => {
    const button = document.createElement("button");
    const active = variant.size === selectedCatalogSize;
    button.type = "button";
    button.className = `size-button ${active ? "selected" : ""} ${variant.inventory <= 0 ? "size-out-of-stock" : ""}`;
    button.dataset.detailSize = variant.size;
    button.setAttribute("aria-pressed", active ? "true" : "false");
    button.disabled = variant.inventory <= 0;
    button.title = variant.inventory <= 0 ? "Out of Stock" : `${variant.inventory} available`;
    button.textContent = variant.inventory <= 0 ? `${variant.size} · Out of Stock` : variant.size;
    options.appendChild(button);
  });
  updateDetailStock();
  updateDetailSku();
  updateDetailPricing();
}

function updateDetailStock() {
  if (!activeCatalogProduct) return;
  const stockLine = $("#detailProductStock");
  const totalStock = getProductInventory(activeCatalogProduct);
  if (totalStock <= 0) {
    stockLine.textContent = "Out of Stock";
    stockLine.classList.add("stock-out");
    return;
  }
  if (selectedCatalogSize) {
    const stock = getVariantInventory(activeCatalogProduct, selectedCatalogSize);
    stockLine.textContent = stock > 0 ? `In Stock · ${stock.toLocaleString("en-IN")} available for size ${selectedCatalogSize}` : `Out of Stock · Size ${selectedCatalogSize}`;
    stockLine.classList.toggle("stock-out", stock <= 0);
    return;
  }
  stockLine.textContent = `In Stock · ${getAvailableVariantCount(activeCatalogProduct)} size(s) available`;
  stockLine.classList.remove("stock-out");
}

function renderColorOptions() {
  const options = $("#detailColorOptions");
  if (!options || !activeCatalogProduct) return;
  const groupVariants = products.filter(product => String(product.groupCode) === String(activeCatalogProduct.groupCode));
  options.replaceChildren();
  groupVariants.forEach(variant => {
    const available = getProductInventory(variant) > 0;
    const button = document.createElement("button");
    button.type = "button";
    button.className = `detail-color-button ${variant.id === activeCatalogProduct.id ? "selected" : ""} ${available ? "" : "out-of-stock"}`;
    button.dataset.detailColorId = String(variant.id);
    button.textContent = available ? variant.displayColor : `${variant.displayColor} · Out of Stock`;
    button.disabled = !available;
    button.setAttribute("aria-pressed", variant.id === activeCatalogProduct.id ? "true" : "false");
    options.appendChild(button);
  });
  const selectedColor = $("#detailProductColor");
  if (selectedColor) selectedColor.textContent = activeCatalogProduct.displayColor || "As shown in photos";
}

function setActiveCatalogProduct(product) {
  if (!product) return;
  activeCatalogProduct = product;
  const mediaLoadToken = ++detailMediaLoadToken;
  selectedCatalogSize = "";
  clearCatalogSizeWarning();
  $("#detailProductCategory").textContent = product.category;
  $("#detailProductName").textContent = product.name;
  $("#detailProductRating").innerHTML = `<span aria-hidden="true">★</span> <strong>${Number(product.rating).toFixed(1)}</strong> <span>(${Number(product.reviews).toLocaleString("en-IN")} reviews)</span>`;
  const price = Number(product.price || 0);
  const mrp = Number(product.mrp || price);
  const discount = mrp > price ? Math.round((1 - price / mrp) * 100) : 0;
  $("#detailProductPricing").innerHTML = `<strong>${catalogMoney(price)}</strong><span class="detail-mrp">MRP <del>${catalogMoney(mrp)}</del></span>${discount ? `<span class="detail-discount">${discount}% OFF</span>` : ""}`;
  $("#detailProductFabric").textContent = product.fabric || "As shown in product details";
  $("#detailProductDescription").textContent = product.description || "Please view the product photos for design details.";
  $("#detailQuantity").textContent = "1";
  catalogQuantity = 1;
  renderColorOptions();
  updateCatalogSizeOptions();

  const candidatePhotos = [...new Set([product.image, ...(product.gallery || [])].filter(Boolean))];
  const candidateVideo = product.video ? { type: "video", src: product.video, alt: `${product.name} video` } : null;

  // Do not expose missing photo links in the detail carousel. Keep a clean placeholder
  // visible while checking, then render only the photos that actually load.
  activeCatalogMedia = [];
  activeCatalogMediaIndex = 0;
  detailGalleryDots.replaceChildren();
  detailProductVideo.pause();
  detailProductVideo.hidden = true;
  detailProductVideo.removeAttribute("src");
  detailProductVideo.load();
  detailProductImage.dataset.currentImageSrc = PHOTO_FALLBACK;
  detailProductImage.src = PHOTO_FALLBACK;
  detailProductImage.alt = `${product.name} photos loading`;
  detailProductImage.hidden = false;
  $("#detailGalleryPrev").hidden = true;
  $("#detailGalleryNext").hidden = true;

  Promise.all(candidatePhotos.map(async (src, i) => ({
    type: "photo", src, alt: `${product.name} photo ${i + 1}`, available: await isImageAvailable(src)
  }))).then(photoResults => {
    if (mediaLoadToken !== detailMediaLoadToken || activeCatalogProduct !== product) return;
    activeCatalogMedia = photoResults.filter(item => item.available).map(({ type, src, alt }) => ({ type, src, alt }));
    if (candidateVideo) activeCatalogMedia.push(candidateVideo);
    activeCatalogMediaIndex = 0;
    renderDetailGalleryDots();
    if (activeCatalogMedia.length) {
      updateDetailGallery(0);
    } else {
      detailProductVideo.pause();
      detailProductVideo.hidden = true;
      detailProductVideo.removeAttribute("src");
      detailProductVideo.load();
      detailProductImage.dataset.currentImageSrc = PHOTO_FALLBACK;
      detailProductImage.src = PHOTO_FALLBACK;
      detailProductImage.alt = `${product.name} photo unavailable`;
      detailProductImage.hidden = false;
      $("#detailGalleryPrev").hidden = true;
      $("#detailGalleryNext").hidden = true;
    }
  });
}

function renderDetailGalleryDots() {
  if (!detailGalleryDots) return;
  detailGalleryDots.innerHTML = activeCatalogMedia.map((item, i) => {
    const isVideo = item.type === "video";
    const active = i === activeCatalogMediaIndex;
    return `<button type="button" class="detail-gallery-dot${isVideo ? " detail-gallery-video-dot" : ""}${active ? " active" : ""}" data-detail-gallery-index="${i}" aria-label="${isVideo ? "Play product video" : `Show photo ${i + 1}`}" ${active ? 'aria-current="true"' : ""}>${isVideo ? "▶ VIDEO" : ""}</button>`;
  }).join("");
}

function clearCatalogSizeWarning() {
  const section = document.querySelector(".detail-size-section");
  const error = $("#detailSizeError");
  if (section) section.classList.remove("size-selection-required");
  if (error) error.hidden = true;
}

function requireCatalogSize() {
  if (activeCatalogProduct && getProductInventory(activeCatalogProduct) <= 0) {
    showToast("This color is Out of Stock.");
    updateDetailStock();
    return false;
  }
  if (selectedCatalogSize && getVariantInventory(activeCatalogProduct, selectedCatalogSize) > 0) return true;
  const section = document.querySelector(".detail-size-section");
  const error = $("#detailSizeError");
  if (section) section.classList.add("size-selection-required");
  if (error) error.hidden = false;
  showToast("Please select a size first.");
  const options = $("#detailSizeOptions");
  if (options) options.scrollIntoView({ behavior: "smooth", block: "center" });
  const firstSize = options && options.querySelector("[data-detail-size]");
  if (firstSize) firstSize.focus({ preventScroll: true });
  return false;
}

// A dedicated listener ensures size clicks are always handled by the size control itself.
const detailSizeOptions = $("#detailSizeOptions");
if (detailSizeOptions) {
  detailSizeOptions.addEventListener("click", event => {
    const sizeButton = event.target instanceof Element ? event.target.closest("[data-detail-size]") : null;
    if (!sizeButton || !detailSizeOptions.contains(sizeButton)) return;
    const nextSize = sizeButton.dataset.detailSize || "";
    if (getVariantInventory(activeCatalogProduct, nextSize) <= 0) {
      showToast(`Size ${nextSize}: Out of Stock.`);
      return;
    }
    selectedCatalogSize = nextSize;
    clearCatalogSizeWarning();
    updateCatalogSizeOptions();
  });
}

function updateDetailGallery(index = activeCatalogMediaIndex) {
  if (!activeCatalogMedia.length) return;
  activeCatalogMediaIndex = (index + activeCatalogMedia.length) % activeCatalogMedia.length;
  const item = activeCatalogMedia[activeCatalogMediaIndex];
  if (item.type === "video") {
    detailProductImage.hidden = true;
    detailProductVideo.hidden = false;
    detailProductVideo.controls = true;
    detailProductVideo.muted = true;
    detailProductVideo.defaultMuted = true;
    detailProductVideo.playsInline = true;
    detailProductVideo.preload = "auto";
    if (detailProductVideo.getAttribute("src") !== item.src) {
      detailProductVideo.pause();
      detailProductVideo.src = item.src;
      detailProductVideo.load();
    }
    // When the shopper deliberately selects VIDEO, start playback silently.
    // Native controls stay visible so sound can be enabled by the shopper.
    const playAttempt = detailProductVideo.play();
    if (playAttempt && typeof playAttempt.catch === "function") {
      playAttempt.catch(() => {
        // Autoplay can be blocked on some browsers; the native Play control remains available.
      });
    }
  } else {
    detailProductVideo.pause();
    detailProductVideo.hidden = true;
    detailProductVideo.removeAttribute("src");
    detailProductVideo.load();
    detailProductImage.dataset.currentImageSrc = item.src;
    detailProductImage.src = item.src;
    detailProductImage.alt = item.alt;
    detailProductImage.hidden = false;
  }
  detailGalleryDots.querySelectorAll("[data-detail-gallery-index]").forEach((button, i) => {
    const active = i === activeCatalogMediaIndex;
    button.classList.toggle("active", active);
    if (active) button.setAttribute("aria-current", "true");
    else button.removeAttribute("aria-current");
  });
  $("#detailGalleryPrev").hidden = activeCatalogMedia.length < 2;
  $("#detailGalleryNext").hidden = activeCatalogMedia.length < 2;
}

function openCatalogDetails(id, options = {}) {
  const product = products.find(item => item.id === Number(id) || String(item.catalogId) === String(id));
  if (!product || !catalogDetailsModal) return;

  const popupWasClosed = catalogDetailsModal.hidden;
  if (popupWasClosed) {
    const currentState = getKailuHistoryState();
    if (options.fromHistory === true) {
      catalogDetailsSavedScrollY = Math.max(0, Number(currentState.catalogScrollY) || window.scrollY || 0);
      catalogDetailsHistoryToken = currentState.kailuUiToken || null;
      catalogDetailsHistoryEntryActive = currentState.kailuUI === "catalog-details";
      catalogDetailsShouldRestoreScroll = true;
    } else {
      // Replace a visually closed Details entry left by Add-to-Cart before
      // opening a different product; it must not become a stale intermediate UI.
      if (currentState.kailuUI === "catalog-details") {
        const shopUrl = new URL(window.location.href);
        shopUrl.hash = "products";
        replaceKailuUiHistory("shop", { catalogId: undefined, catalogScrollY: undefined }, `${shopUrl.pathname}${shopUrl.search}${shopUrl.hash}`);
      }

      catalogDetailsSavedScrollY = window.scrollY || window.pageYOffset || 0;
      catalogDetailsShouldRestoreScroll = true;
      catalogDetailsHistoryToken = `catalog-details-${Date.now()}-${++kailuUiHistorySequence}`;
      catalogDetailsHistoryEntryActive = pushKailuUiHistory("catalog-details", {
        catalogId: catalogWishlistKey(product),
        catalogScrollY: catalogDetailsSavedScrollY
      });
      catalogDetailsHistoryToken = getKailuHistoryState().kailuUiToken || catalogDetailsHistoryToken;
    }
  }

  setActiveCatalogProduct(product);
  // Meta Pixel: send the exact Catalogue product ID used by the product feed.
  if (typeof window.fbq === "function") {
    window.fbq("track", "ViewContent", buildMetaCatalogParams([
      { product, quantity: 1 }
    ]));
  }

  catalogDetailsModal.hidden = false;
  document.body.classList.add("catalog-details-open");
  $("#closeCatalogDetails").focus();
}

function closeCatalogDetails(options = {}) {
  if (!catalogDetailsModal || catalogDetailsModal.hidden) return;

  const currentState = getKailuHistoryState();
  const isOwnModalHistoryEntry = catalogDetailsHistoryEntryActive &&
    currentState.kailuUI === "catalog-details" &&
    (!catalogDetailsHistoryToken || !currentState.kailuUiToken || currentState.kailuUiToken === catalogDetailsHistoryToken);

  catalogDetailsModal.hidden = true;
  document.body.classList.remove("catalog-details-open");
  detailProductVideo.pause();
  detailProductVideo.removeAttribute("src");
  detailProductVideo.load();
  activeCatalogProduct = null;
  activeCatalogMedia = [];
  catalogDetailsHistoryEntryActive = false;
  catalogDetailsHistoryToken = null;
  const shouldRestoreScroll = catalogDetailsShouldRestoreScroll || options.fromPopstate === true;
  catalogDetailsShouldRestoreScroll = false;

  if (!options.skipHistory && !options.fromPopstate && isOwnModalHistoryEntry) {
    history.back();
  } else if (shouldRestoreScroll && options.restoreScroll !== false) {
    restoreCatalogDetailsScrollPosition();
  }
}

catalogDetailsModal.addEventListener("click", event => {
  const target = event.target instanceof Element ? event.target : event.target?.parentElement;
  if (target && target.closest("[data-close-catalog-details]")) {
    closeCatalogDetails();
    return;
  }
  const colorButton = target && target.closest("[data-detail-color-id]");
  if (colorButton) {
    const nextProduct = products.find(product => product.id === Number(colorButton.dataset.detailColorId));
    if (nextProduct && getProductInventory(nextProduct) > 0) setActiveCatalogProduct(nextProduct);
    return;
  }
  const galleryDot = target && target.closest("[data-detail-gallery-index]");
  if (galleryDot) {
    updateDetailGallery(Number(galleryDot.dataset.detailGalleryIndex));
    return;
  }
  const galleryNav = target && target.closest("[data-detail-gallery-nav]");
  if (galleryNav) {
    updateDetailGallery(activeCatalogMediaIndex + Number(galleryNav.dataset.detailGalleryNav));
    return;
  }
  const quantityButton = target && target.closest("[data-detail-quantity]");
  if (quantityButton) {
    catalogQuantity = Math.max(1, Math.min(10, catalogQuantity + Number(quantityButton.dataset.detailQuantity)));
    $("#detailQuantity").textContent = String(catalogQuantity);
    return;
  }
  const addButton = target && target.closest("[data-detail-add]");
  if (addButton) {
    if (!activeCatalogProduct || !requireCatalogSize()) return;
    const alreadyInCart = getCartVariantCount(activeCatalogProduct.id, selectedCatalogSize);
    const available = getVariantInventory(activeCatalogProduct, selectedCatalogSize);
    if (alreadyInCart + catalogQuantity > available) {
      showToast(`Only ${Math.max(0, available - alreadyInCart)} more unit(s) available for size ${selectedCatalogSize}.`);
      return;
    }
    for (let i = 0; i < catalogQuantity; i += 1) addToCart(activeCatalogProduct.id, selectedCatalogSize);
    closeCatalogDetails({ skipHistory: true });
    return;
  }
  const buyButton = target && target.closest("[data-detail-buy]");
  if (buyButton && activeCatalogProduct) {
    if (!requireCatalogSize()) return;
    const productId = activeCatalogProduct.id;
    const size = selectedCatalogSize;
    const qty = catalogQuantity;
    closeCatalogDetails({ skipHistory: true });
    buyNow(productId, size, qty);
  }
});

$("#closeCatalogDetails").addEventListener("click", closeCatalogDetails);
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && catalogDetailsModal && !catalogDetailsModal.hidden) closeCatalogDetails();
  if (!catalogDetailsModal || catalogDetailsModal.hidden) return;
  if (event.key === "ArrowRight") updateDetailGallery(activeCatalogMediaIndex + 1);
  if (event.key === "ArrowLeft") updateDetailGallery(activeCatalogMediaIndex - 1);
});

// Full-screen viewer sequence contains all valid product photos and, when
// available, the product video as the final gallery item.
let lightboxItems = [];
let lightboxIndex = 0;
let lightboxCard = null;
let lightboxZoom = 1;
let lightboxPanX = 0;
let lightboxPanY = 0;
const LIGHTBOX_MIN_ZOOM = 1;
const LIGHTBOX_MAX_ZOOM = 4;
const LIGHTBOX_ZOOM_STEP = 0.5;
const lightboxPointers = new Map();
const lightboxPointerCaptureTargets = new Map();
let lightboxPanGesture = null;
let lightboxPinchGesture = null;
let lightboxSuppressClickUntil = 0;

function getLightboxBounds() {
  const viewer = $("#photoLightbox");
  const img = $("#photoLightboxImage");
  if (!viewer || !img) return { maxX: 0, maxY: 0 };

  // offsetWidth/offsetHeight are not affected by CSS transforms, so they
  // provide the image's original contain-fit dimensions at every zoom level.
  const imageWidth = img.offsetWidth || 0;
  const imageHeight = img.offsetHeight || 0;
  const style = window.getComputedStyle(viewer);
  const innerWidth = Math.max(0, viewer.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0));
  const innerHeight = Math.max(0, viewer.clientHeight - (parseFloat(style.paddingTop) || 0) - (parseFloat(style.paddingBottom) || 0));

  return {
    maxX: Math.max(0, (imageWidth * lightboxZoom - innerWidth) / 2),
    maxY: Math.max(0, (imageHeight * lightboxZoom - innerHeight) / 2)
  };
}

function clampLightboxPan() {
  const bounds = getLightboxBounds();
  lightboxPanX = Math.max(-bounds.maxX, Math.min(bounds.maxX, lightboxPanX));
  lightboxPanY = Math.max(-bounds.maxY, Math.min(bounds.maxY, lightboxPanY));
  if (lightboxZoom <= LIGHTBOX_MIN_ZOOM) {
    lightboxPanX = 0;
    lightboxPanY = 0;
  }
}

function applyLightboxZoom() {
  const img = $("#photoLightboxImage");
  if (!img) return;
  clampLightboxPan();
  img.style.transform = `translate3d(${lightboxPanX}px, ${lightboxPanY}px, 0) scale(${lightboxZoom})`;
  img.style.cursor = lightboxZoom > 1 ? (lightboxPanGesture ? "grabbing" : "grab") : "zoom-in";
  const zoomOut = $("#photoLightboxZoomOut");
  const zoomIn = $("#photoLightboxZoomIn");
  if (zoomOut) zoomOut.disabled = lightboxZoom <= LIGHTBOX_MIN_ZOOM;
  if (zoomIn) zoomIn.disabled = lightboxZoom >= LIGHTBOX_MAX_ZOOM;
  img.setAttribute("aria-label", lightboxZoom > 1 ? "Product photo zoomed in; drag to move, tap to reset zoom" : "Product photo full screen; tap to zoom in");
}

function setLightboxZoom(value, anchor = { x: 0, y: 0 }) {
  const nextZoom = Math.max(LIGHTBOX_MIN_ZOOM, Math.min(LIGHTBOX_MAX_ZOOM, Number(value) || 1));
  const previousZoom = lightboxZoom;
  if (nextZoom === previousZoom) return;

  // Keep the image point beneath the chosen anchor stationary while zooming.
  const ratio = nextZoom / previousZoom;
  lightboxPanX = anchor.x - (anchor.x - lightboxPanX) * ratio;
  lightboxPanY = anchor.y - (anchor.y - lightboxPanY) * ratio;
  lightboxZoom = nextZoom;
  applyLightboxZoom();
}

function resetLightboxZoom() {
  lightboxZoom = 1;
  lightboxPanX = 0;
  lightboxPanY = 0;
  lightboxPanGesture = null;
  lightboxPinchGesture = null;
  lightboxPointers.clear();
  lightboxPointerCaptureTargets.clear();
  const img = $("#photoLightboxImage");
  if (img) img.classList.remove("is-dragging");
  applyLightboxZoom();
}

function lightboxPointFromEvent(event) {
  const viewer = $("#photoLightbox");
  const rect = viewer.getBoundingClientRect();
  return {
    x: event.clientX - (rect.left + rect.width / 2),
    y: event.clientY - (rect.top + rect.height / 2)
  };
}

function lightboxPointerDistance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function beginLightboxPan(pointer) {
  lightboxPanGesture = {
    pointerId: pointer.id,
    startClientX: pointer.x,
    startClientY: pointer.y,
    startPanX: lightboxPanX,
    startPanY: lightboxPanY,
    moved: false
  };
}

function handleLightboxPointerDown(event) {
  const img = $("#photoLightboxImage");
  if (!img || img.hidden || $("#photoLightbox").hidden) return;
  if (event.pointerType === "mouse" && event.button !== 0) return;
  const target = event.target instanceof Element ? event.target : event.target?.parentElement;
  const isPhotoPointer = target === img || Boolean(target && target.closest("#photoLightboxImage"));
  const isSecondTouch = event.pointerType === "touch" && lightboxPointers.size > 0 && !(target && target.closest("button"));
  if (!isPhotoPointer && !isSecondTouch) return;

  lightboxPointers.set(event.pointerId, { id: event.pointerId, x: event.clientX, y: event.clientY });
  const captureTarget = isPhotoPointer ? img : event.currentTarget;
  lightboxPointerCaptureTargets.set(event.pointerId, captureTarget);
  try { captureTarget.setPointerCapture(event.pointerId); } catch (_) { /* Pointer capture can be unavailable in older browsers. */ }

  if (lightboxPointers.size >= 2) {
    const points = [...lightboxPointers.values()].slice(0, 2);
    const midpoint = { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 };
    lightboxPinchGesture = {
      startDistance: Math.max(1, lightboxPointerDistance(points[0], points[1])),
      startZoom: lightboxZoom,
      startPanX: lightboxPanX,
      startPanY: lightboxPanY,
      startMidpoint: lightboxPointFromEvent({ clientX: midpoint.x, clientY: midpoint.y })
    };
    lightboxPanGesture = null;
    img.classList.add("is-dragging");
    event.preventDefault();
    return;
  }

  if (lightboxZoom > 1) {
    beginLightboxPan({ id: event.pointerId, x: event.clientX, y: event.clientY });
    img.classList.add("is-dragging");
  }
  event.preventDefault();
}

function handleLightboxPointerMove(event) {
  if (!lightboxPointers.has(event.pointerId)) return;
  lightboxPointers.set(event.pointerId, { id: event.pointerId, x: event.clientX, y: event.clientY });
  const img = $("#photoLightboxImage");

  if (lightboxPointers.size >= 2 && lightboxPinchGesture) {
    const points = [...lightboxPointers.values()].slice(0, 2);
    const distance = Math.max(1, lightboxPointerDistance(points[0], points[1]));
    const midpoint = { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 };
    const currentMidpoint = lightboxPointFromEvent({ clientX: midpoint.x, clientY: midpoint.y });
    const nextZoom = Math.max(LIGHTBOX_MIN_ZOOM, Math.min(LIGHTBOX_MAX_ZOOM, lightboxPinchGesture.startZoom * distance / lightboxPinchGesture.startDistance));
    const ratio = nextZoom / lightboxPinchGesture.startZoom;
    lightboxZoom = nextZoom;
    lightboxPanX = currentMidpoint.x - (lightboxPinchGesture.startMidpoint.x - lightboxPinchGesture.startPanX) * ratio;
    lightboxPanY = currentMidpoint.y - (lightboxPinchGesture.startMidpoint.y - lightboxPinchGesture.startPanY) * ratio;
    applyLightboxZoom();
    event.preventDefault();
    return;
  }

  if (lightboxPanGesture && lightboxPanGesture.pointerId === event.pointerId) {
    const deltaX = event.clientX - lightboxPanGesture.startClientX;
    const deltaY = event.clientY - lightboxPanGesture.startClientY;
    if (Math.hypot(deltaX, deltaY) > 5) {
      lightboxPanGesture.moved = true;
      lightboxSuppressClickUntil = Date.now() + 450;
    }
    if (lightboxZoom > 1) {
      lightboxPanX = lightboxPanGesture.startPanX + deltaX;
      lightboxPanY = lightboxPanGesture.startPanY + deltaY;
      applyLightboxZoom();
    }
    event.preventDefault();
  }
}

function handleLightboxPointerEnd(event) {
  const img = $("#photoLightboxImage");
  const wasTracked = lightboxPointers.has(event.pointerId);
  const captureTarget = lightboxPointerCaptureTargets.get(event.pointerId);
  if (!wasTracked && !captureTarget) return;
  const wasPinching = Boolean(lightboxPinchGesture);
  if (lightboxPanGesture && lightboxPanGesture.pointerId === event.pointerId && lightboxPanGesture.moved) {
    lightboxSuppressClickUntil = Date.now() + 450;
  }
  lightboxPointers.delete(event.pointerId);
  lightboxPointerCaptureTargets.delete(event.pointerId);

  if (lightboxPointers.size >= 2) {
    const points = [...lightboxPointers.values()].slice(0, 2);
    const midpoint = { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 };
    lightboxPinchGesture = {
      startDistance: Math.max(1, lightboxPointerDistance(points[0], points[1])),
      startZoom: lightboxZoom,
      startPanX: lightboxPanX,
      startPanY: lightboxPanY,
      startMidpoint: lightboxPointFromEvent({ clientX: midpoint.x, clientY: midpoint.y })
    };
    lightboxPanGesture = null;
  } else {
    lightboxPinchGesture = null;
    lightboxPanGesture = null;
    if (lightboxPointers.size === 1) {
      const remaining = [...lightboxPointers.values()][0];
      if (lightboxZoom > 1) beginLightboxPan(remaining);
    }
  }

  if (img && lightboxPointers.size === 0) {
    img.classList.remove("is-dragging");
    applyLightboxZoom();
  }
  if (wasPinching) lightboxSuppressClickUntil = Date.now() + 450;
  if (captureTarget && captureTarget.hasPointerCapture && captureTarget.hasPointerCapture(event.pointerId)) {
    try { captureTarget.releasePointerCapture(event.pointerId); } catch (_) { /* Already released by the browser. */ }
  }
}

function stopLightboxVideo() {
  const video = $("#photoLightboxVideo");
  if (!video) return;
  video.pause();
  video.hidden = true;
  video.removeAttribute("src");
  video.load();
}

function showLightboxItem(index) {
  if (!lightboxItems.length) return;
  lightboxIndex = (index + lightboxItems.length) % lightboxItems.length;
  resetLightboxZoom();
  const item = lightboxItems[lightboxIndex];
  const img = $("#photoLightboxImage");
  const video = $("#photoLightboxVideo");

  const zoomControls = document.querySelector(".photo-lightbox-zoom-controls");
  if (zoomControls) zoomControls.hidden = item.type === "video";
  if (item.type === "video") {
    img.hidden = true;
    video.hidden = false;
    video.pause();
    video.src = item.src;
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    // load() resets playback to the beginning when switching between gallery items.
    video.load();
    // Video automatically starts silently when reached with Next/Previous.
    const playAttempt = video.play();
    if (playAttempt && typeof playAttempt.catch === "function") {
      playAttempt.catch(() => {
        // Native controls remain available if autoplay is blocked by the browser.
      });
    }
  } else {
    stopLightboxVideo();
    video.muted = true;
    video.defaultMuted = true;
    img.hidden = false;
    img.src = item.src;
    img.alt = item.alt || "Catalog full screen photo";
  }
}

function openPhotoLightbox(card, clickedSrc) {
  lightboxCard = card;
  lightboxItems = [...card.querySelectorAll("[data-gallery-photo][data-src]")]
    .map(button => ({ type: "photo", src: button.dataset.src, alt: button.getAttribute("aria-label") || "Catalog photo" }))
    .filter(item => Boolean(item.src));

  const videoThumb = card.querySelector("[data-gallery-video]");
  const cardVideo = card.querySelector("[data-main-video]");
  // A video is added to the full-screen sequence only after it is confirmed available.
  if (videoThumb && !videoThumb.hidden && cardVideo && cardVideo.dataset.videoSrc) {
    // Include the known local video even when it has not yet been fetched; load it only if reached.
    lightboxItems.push({ type: "video", src: cardVideo.dataset.videoSrc, alt: "Product video" });
  }
  if (!lightboxItems.length) lightboxItems = [{ type: "photo", src: clickedSrc, alt: "Catalog photo" }];

  const clickedUrl = new URL(clickedSrc, document.baseURI).href;
  const matchedIndex = lightboxItems.findIndex(item => item.type === "photo" && new URL(item.src, document.baseURI).href === clickedUrl);
  showLightboxItem(matchedIndex >= 0 ? matchedIndex : 0);
  $("#photoLightbox").hidden = false;
  document.body.classList.add("photo-viewer-open");
  pushKailuUiHistory("photo");
}

// Open the same full-screen viewer directly from the product-details popup.
function openDetailPhotoLightbox() {
  if (!activeCatalogProduct || !activeCatalogMedia.length || detailProductImage.hidden) return;
  lightboxCard = null;
  lightboxItems = activeCatalogMedia.map(item => ({ ...item }));
  showLightboxItem(activeCatalogMediaIndex);
  $("#photoLightbox").hidden = false;
  document.body.classList.add("photo-viewer-open");
  pushKailuUiHistory("photo");
}

detailProductImage.addEventListener("click", openDetailPhotoLightbox);
detailProductImage.addEventListener("keydown", event => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    openDetailPhotoLightbox();
  }
});

function moveLightboxPhoto(delta) {
  if (!lightboxItems.length) return;
  showLightboxItem(lightboxIndex + delta);
}

// Mobile tap fallback: open the full-screen viewer from a deliberate touch
// without mistaking a swipe/scroll gesture for a photo tap. The following
// synthetic click is ignored so one tap cannot open the viewer twice.
let photoTouchStart = null;
let lastTouchPhotoOpenedAt = 0;
productGrid.addEventListener("pointerdown", event => {
  const target = event.target instanceof Element ? event.target : event.target?.parentElement;
  const photo = target && target.closest(".catalog-photo");
  if (event.pointerType === "touch" && photo && !photo.hidden) {
    photoTouchStart = { photo, x: event.clientX, y: event.clientY };
  } else if (event.pointerType === "touch") {
    photoTouchStart = null;
  }
}, { passive: true });

productGrid.addEventListener("pointerup", event => {
  if (event.pointerType !== "touch" || !photoTouchStart) return;
  const start = photoTouchStart;
  photoTouchStart = null;
  const target = event.target instanceof Element ? event.target : event.target?.parentElement;
  const photo = target && target.closest(".catalog-photo");
  const moved = Math.hypot(event.clientX - start.x, event.clientY - start.y);
  if (!photo || photo !== start.photo || photo.hidden || moved > 12) return;
  lastTouchPhotoOpenedAt = Date.now();
  openPhotoLightbox(photo.closest(".product-card"), photo.currentSrc || photo.src);
}, { passive: true });

productGrid.addEventListener("click", event => {
  const target = event.target instanceof Element ? event.target : event.target?.parentElement;
  const clickedPhoto = target && target.closest(".catalog-photo");
  if (clickedPhoto && !clickedPhoto.hidden) {
    // Touch browsers often dispatch click just after pointerup; avoid duplicate
    // history entries/reopening after the pointer handler already opened it.
    if (Date.now() - lastTouchPhotoOpenedAt < 900) return;
    openPhotoLightbox(clickedPhoto.closest(".product-card"), clickedPhoto.currentSrc || clickedPhoto.src);
    return;
  }
  const photoButton = event.target.closest("[data-gallery-photo]");
  const videoButton = event.target.closest("[data-gallery-video]");
  const nextButton = event.target.closest("[data-gallery-next]");

  if (photoButton) {
    const card = photoButton.closest(".product-card");
    const main = card.querySelector(".catalog-photo");
    const video = card.querySelector("[data-main-video]");
    video.pause();
    video.currentTime = 0;
    video.muted = true;
    video.defaultMuted = true;
    video.hidden = true;
    main.hidden = false;
    main.dataset.currentSrc = photoButton.dataset.src;
    main.dataset.usingFallback = "false";
    main.src = photoButton.dataset.src;
    card.querySelectorAll(".gallery-dot").forEach(dot => {
      const active = dot === photoButton;
      dot.classList.toggle("active", active);
      if (active) dot.setAttribute("aria-current", "true"); else dot.removeAttribute("aria-current");
    });
    return;
  }
  if (videoButton && !videoButton.hidden) {
    const card = videoButton.closest(".product-card");
    const main = card.querySelector(".catalog-photo");
    const video = card.querySelector("[data-main-video]");
    const videoSrc = video.dataset.videoSrc;
    if (!videoSrc) return;
    main.hidden = true;
    video.hidden = false;
    // Load only on an intentional tap, to avoid downloading several large videos on mobile.
    if (!video.getAttribute("src")) {
      video.setAttribute("src", videoSrc);
      video.preload = "auto";
      video.load();
    }
    // Always start the product video muted; the visible speaker control can enable sound.
    video.muted = true;
    video.defaultMuted = true;
    card.querySelectorAll(".gallery-dot").forEach(dot => {
      const active = dot === videoButton;
      dot.classList.toggle("active", active);
      if (active) dot.setAttribute("aria-current", "true"); else dot.removeAttribute("aria-current");
    });
    video.play().catch(() => {
      showToast("Video is loading. Tap Play when it appears.");
    });
    return;
  }
  if (nextButton) {
    const card = nextButton.closest(".product-card");
    const thumbs = [...card.querySelectorAll('[data-gallery-photo], [data-gallery-video]:not([hidden])')];
    const current = Math.max(0, thumbs.findIndex(thumb => thumb.classList.contains("active")));
    const next = thumbs[(current + 1) % thumbs.length];
    if (next) next.click();
  }
});

productGrid.addEventListener("keydown", event => {
  if (event.key !== "Enter" && event.key !== " ") return;
  const target = event.target instanceof Element ? event.target : event.target?.parentElement;
  const photo = target && target.closest(".catalog-photo");
  if (!photo || photo.hidden) return;
  event.preventDefault();
  openPhotoLightbox(photo.closest(".product-card"), photo.currentSrc || photo.src);
});

productGrid.addEventListener("click", event => {
  const target = event.target instanceof Element ? event.target : event.target.parentElement;
  const shareButton = target && target.closest("[data-share-catalog]");
  if (shareButton) {
    event.preventDefault();
    event.stopPropagation();
    shareCatalog(shareButton.dataset.shareCatalog);
    return;
  }
  const wishlistButton = target && target.closest("[data-wishlist-catalog]");
  if (wishlistButton) {
    event.preventDefault();
    event.stopPropagation();
    toggleCatalogWishlist(wishlistButton.dataset.wishlistCatalog);
    return;
  }
  const colorChoice = target && target.closest("[data-view-color-id]");
  const viewButton = target && target.closest("[data-view-catalog]");
  const addButton = target && target.closest("[data-add]");
  if (colorChoice) {
    event.preventDefault();
    openCatalogDetails(Number(colorChoice.dataset.viewColorId));
    return;
  }
  const buyButton = target && target.closest("[data-buy]");
  if (viewButton) {
    event.preventDefault();
    openCatalogDetails(Number(viewButton.dataset.viewCatalog));
    return;
  }
  if (addButton) {
    event.preventDefault();
    addToCart(Number(addButton.dataset.add));
    return;
  }
  if (buyButton) {
    event.preventDefault();
    buyNow(Number(buyButton.dataset.buy));
  }
});
function closePhotoLightbox(options = {}) {
  const photoLightbox = $("#photoLightbox");
  const wasOpen = photoLightbox && !photoLightbox.hidden;
  if (photoLightbox) photoLightbox.hidden = true;
  stopLightboxVideo();
  const lightboxImage = $("#photoLightboxImage");
  if (lightboxImage) lightboxImage.hidden = false;
  lightboxItems = [];
  lightboxIndex = 0;
  lightboxCard = null;
  lightboxPointers.clear();
  lightboxPointerCaptureTargets.clear();
  lightboxPanGesture = null;
  lightboxPinchGesture = null;
  lightboxPanX = 0;
  lightboxPanY = 0;
  lightboxZoom = 1;
  document.body.classList.remove("photo-viewer-open");
  if (wasOpen && !options.fromPopstate && getKailuHistoryState().kailuUI === "photo") {
    history.back();
  }
}
$("#closePhotoLightbox").addEventListener("click", () => closePhotoLightbox());
$("#photoLightbox").addEventListener("click", event => {
  if (event.target.id === "photoLightbox") closePhotoLightbox();
});
$("#photoLightboxPrev").addEventListener("click", () => moveLightboxPhoto(-1));
$("#photoLightboxNext").addEventListener("click", () => moveLightboxPhoto(1));
$("#photoLightboxZoomOut").addEventListener("click", event => {
  event.stopPropagation();
  setLightboxZoom(lightboxZoom - LIGHTBOX_ZOOM_STEP);
});
$("#photoLightboxZoomIn").addEventListener("click", event => {
  event.stopPropagation();
  setLightboxZoom(lightboxZoom + LIGHTBOX_ZOOM_STEP);
});
$("#photoLightboxZoomReset").addEventListener("click", event => {
  event.stopPropagation();
  resetLightboxZoom();
});
const lightboxImage = $("#photoLightboxImage");
lightboxImage.addEventListener("load", () => {
  if (!$("#photoLightbox").hidden) applyLightboxZoom();
});
const lightboxViewer = $("#photoLightbox");
lightboxViewer.addEventListener("pointerdown", handleLightboxPointerDown, { passive: false });
lightboxViewer.addEventListener("pointermove", handleLightboxPointerMove, { passive: false });
lightboxViewer.addEventListener("pointerup", handleLightboxPointerEnd);
lightboxViewer.addEventListener("pointercancel", handleLightboxPointerEnd);
lightboxViewer.addEventListener("lostpointercapture", handleLightboxPointerEnd);
lightboxImage.addEventListener("click", event => {
  // A drag or pinch must never be interpreted as a click-to-zoom action.
  if (Date.now() < lightboxSuppressClickUntil) {
    event.preventDefault();
    event.stopPropagation();
    return;
  }
  // A deliberate tap/click toggles between fit-to-screen and 2x zoom.
  setLightboxZoom(lightboxZoom > 1 ? 1 : 2);
});
lightboxImage.addEventListener("wheel", event => {
  event.preventDefault();
  setLightboxZoom(lightboxZoom + (event.deltaY < 0 ? LIGHTBOX_ZOOM_STEP : -LIGHTBOX_ZOOM_STEP), lightboxPointFromEvent(event));
}, { passive: false });
window.addEventListener("resize", () => {
  if (!$("#photoLightbox").hidden) applyLightboxZoom();
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && !$("#photoLightbox").hidden) closePhotoLightbox();
  if (!$("#photoLightbox").hidden && event.key === "ArrowRight") moveLightboxPhoto(1);
  if (!$("#photoLightbox").hidden && event.key === "ArrowLeft") moveLightboxPhoto(-1);
});

document.querySelectorAll(".customer-input").forEach(field => {
  field.addEventListener("input", () => field.classList.remove("field-invalid"));
});

const pincodeInput = $("#pincode");
if (pincodeInput) {
  pincodeInput.addEventListener("input", () => {
    // Accept digits only and stop at six characters, including paste/autofill.
    pincodeInput.value = pincodeInput.value.replace(/\D/g, "").slice(0, 6);
    if (pincodeInput.value.length === 6) {
      validatePincode();
      return;
    }
    pincodeInput.classList.remove("field-invalid");
    pincodeInput.setAttribute("aria-invalid", "false");
    clearAutoLocationFields();
    if (pincodeInput.value.length > 0) {
      const remaining = 6 - pincodeInput.value.length;
      setPincodeFeedback(`Enter ${remaining} more digit${remaining === 1 ? "" : "s"} to look up City and State.`, "info");
    } else {
      setPincodeFeedback("Enter a 6-digit PIN code to fill City and State automatically.", "info");
    }
  });
  pincodeInput.addEventListener("blur", () => {
    if (pincodeInput.value.trim() && pincodeInput.value.length !== 6) {
      validatePincode({ showIncomplete: true });
    } else if (pincodeInput.value.length === 6) {
      validatePincode();
    }
  });
}

const continueToDetails = $("#continueToDetails");
if (continueToDetails) {
  continueToDetails.addEventListener("click", () => {
    clearValidationHighlights();
    const missingSize = getCartUnits().find(unit => !unit.size);
    if (missingSize) {
      showToast(`Please select a size for every item. Missing size: ${missingSize.product.name}.`);
      const row = cartItems.querySelector(`[data-cart-product-id="${missingSize.product.id}"][data-cart-unit-index="${missingSize.unitIndex}"]`);
      const sizePicker = row && row.querySelector(".cart-size-picker");
      if (sizePicker) {
        sizePicker.classList.add("size-invalid");
        scrollCartContentTo(sizePicker, { behavior:"smooth", block:"center" });
      } else if (row) {
        scrollCartContentTo(row, { behavior:"smooth", block:"center" });
      }
      return;
    }
    $("#deliveryFields").hidden = false;
    scrollCartContentTo($("#deliveryFields"), { behavior:"smooth", block:"start" });
    const firstField = $("#customerName");
    if (firstField) firstField.focus({preventScroll:true});
  });
}

cartItems.addEventListener("click", event => {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.dataset.unitSize && button.dataset.productId !== undefined && button.dataset.unitIndex !== undefined) {
    const productId = Number(button.dataset.productId);
    const unitIndex = Number(button.dataset.unitIndex);
    if (!Array.isArray(cartUnitSizes[productId])) cartUnitSizes[productId] = [];
    const selectedSize = button.dataset.unitSize;
    const product = products.find(item => item.id === productId);
    const available = getVariantInventory(product, selectedSize);
    const alreadySelected = getCartVariantCount(productId, selectedSize, unitIndex);
    if (available <= alreadySelected) {
      showToast(available <= 0 ? `Size ${selectedSize}: Out of Stock.` : `Only ${available} unit(s) available for size ${selectedSize}.`);
      return;
    }
    cartUnitSizes[productId][unitIndex] = selectedSize;
    const keepScroll = cartItems.scrollTop;
    renderCart();
    cartItems.scrollTop = keepScroll;
    const selectedRow = cartItems.querySelector(`[data-cart-product-id="${productId}"][data-cart-unit-index="${unitIndex}"]`);
    if (selectedRow) selectedRow.querySelector(".cart-size-picker")?.classList.remove("size-invalid");
    return;
  }
  if (button.dataset.addUnit) addCartUnit(Number(button.dataset.addUnit));
  if (button.dataset.removeUnit !== undefined) removeCartUnit(Number(button.dataset.removeUnit), Number(button.dataset.unitIndex));
});
searchInput.addEventListener("input", renderProducts);
categoryFilter.addEventListener("change", renderProducts);
sortSelect.addEventListener("change", renderProducts);
$("#cartShortcut").addEventListener("click", () => {
  renderCart();
  openCart();
});
const wishlistShortcut = $("#wishlistShortcut");
if (wishlistShortcut) {
  wishlistShortcut.addEventListener("click", () => {
    if (wishlistMode) {
      wishlistMode = false;
      updateWishlistShortcut();
      renderProducts();
      showToast("Showing all catalogs.");
      return;
    }
    if (wishlistIds.size === 0) {
      showToast("Your wishlist is empty. Tap a catalog heart to save it.");
      return;
    }
    wishlistMode = true;
    searchInput.value = "";
    categoryFilter.value = "all";
    updateWishlistShortcut();
    renderProducts();
    $("#products").scrollIntoView({ behavior: "smooth", block: "start" });
  });
}
const proceedCheckout = $("#proceedCheckout");
if (proceedCheckout) {
  proceedCheckout.addEventListener("click", () => {
    // Meta Pixel: include all products currently in the cart.
    showKailuCheckoutStep({ pushHistory: true, trackMeta: true, scroll: true });
  });
}
$("#closeCart").addEventListener("click", closeCart);
const continueShoppingEmpty = $("#continueShoppingEmpty");
if (continueShoppingEmpty) continueShoppingEmpty.addEventListener("click", closeCart);
overlay.addEventListener("click", closeCart);
$("#whatsappOrder").addEventListener("click", sendWhatsAppOrder);
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && !cartDrawer.hidden) closeCart();
});

// Exit confirmation is shown only when the user has already returned to Home.
const exitConfirmationModal = $("#exitConfirmationModal");
const stayOnWebsiteButton = $("#stayOnWebsite");
const exitWebsiteButton = $("#exitWebsite");
let kailuSuccessReturnInProgress = false;

function hideKailuExitConfirmation() {
  if (exitConfirmationModal) exitConfirmationModal.hidden = true;
  document.body.classList.remove("exit-confirm-open");
}

function showKailuExitConfirmation(backDelta = 2) {
  ensureKailuHomeExitGuard(backDelta);
  if (!exitConfirmationModal) return;
  exitConfirmationModal.hidden = false;
  document.body.classList.add("exit-confirm-open");
  if (stayOnWebsiteButton) stayOnWebsiteButton.focus({ preventScroll: true });
}

// ============================================================================
// KAILU CREATION — Customer Order Tracking (independent of checkout flow)
// The same-origin Cloudflare Pages Function proxies verified actions to Apps Script.
// ============================================================================
const KAILU_TRACKING_API_URL = "/api/order-tracking";
const KAILU_TRACKING_STATUS_STEPS = [
  "New", "Order Received", "Order Confirmed", "Processing", "Packed",
  "Shipping", "Shipped", "Out for Delivery", "Delivered"
];
const KAILU_TRACKING_EDITABLE_STATUSES = new Set(["new", "order received", "order confirmed", "processing", "packed"]);
let kailuTrackingIdentity = null;
let kailuTrackingOrders = [];
let kailuTrackingEditingOrderId = "";
let kailuTrackingCancelOrderId = "";
let kailuTrackingSuccessTitle = "";
let kailuTrackingSuccessMessage = "";

const kailuTrackingModal = $("#orderTrackingModal");
const kailuTrackingEditModal = $("#trackingEditModal");
const kailuTrackingCancelModal = $("#trackingCancelModal");
const kailuTrackingSuccessModal = $("#trackingSuccessModal");
const kailuTrackingVerifyForm = $("#trackingVerifyForm");
const kailuTrackingEditForm = $("#trackingEditForm");
const kailuTrackingOrdersList = $("#trackingOrdersList");

async function callKailuTrackingApi(action, payload = {}) {
  const response = await fetch(KAILU_TRACKING_API_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Accept": "application/json" },
    body: JSON.stringify({ action, ...payload }),
    cache: "no-store",
    credentials: "same-origin"
  });
  const bodyText = await response.text();
  let data;
  try { data = JSON.parse(bodyText); }
  catch (_) { throw new Error("ઓર્ડર Tracking સેવા હાલમાં ઉપલબ્ધ નથી. Cloudflare Backend Deployment તપાસો."); }
  if (!response.ok || !data || typeof data !== "object") {
    throw new Error((data && data.message) || "Request પૂર્ણ થઈ શકી નથી.");
  }
  return data;
}

function openKailuOrderTracking(options = {}) {
  if (!kailuTrackingModal) return;
  if (kailuTrackingModal.hidden) {
    kailuTrackingModal.hidden = false;
    document.body.classList.add("tracking-modal-open");
    if (options.fromHistory !== true) pushKailuUiHistory("tracking");
  }
  if (!kailuTrackingIdentity) {
    const name = $("#trackingCustomerName");
    if (name) window.setTimeout(() => name.focus({ preventScroll: true }), 50);
  }
}

function closeKailuOrderTracking(options = {}) {
  if (!kailuTrackingModal || kailuTrackingModal.hidden) return;
  if (!options.fromPopstate && !options.skipHistory) {
    const state = getKailuHistoryState();
    if (state.kailuApp === true && ["tracking", "tracking-edit", "tracking-cancel", "tracking-success"].includes(state.kailuUI)) {
      if (state.kailuUI !== "tracking") {
        history.go(-1);
        return;
      }
      history.back();
    }
  }
  kailuTrackingModal.hidden = true;
  document.body.classList.remove("tracking-modal-open");
  closeKailuTrackingEdit({ fromPopstate: true, skipHistory: true });
  closeKailuTrackingCancel({ fromPopstate: true, skipHistory: true });
  closeKailuTrackingSuccess({ fromPopstate: true, skipHistory: true });
  kailuTrackingIdentity = null;
  kailuTrackingOrders = [];
  kailuTrackingEditingOrderId = "";
  kailuTrackingCancelOrderId = "";
  if (kailuTrackingOrdersList) kailuTrackingOrdersList.replaceChildren();
  if (kailuTrackingVerifyForm) kailuTrackingVerifyForm.reset();
  const verificationPanel = $("#trackingVerificationPanel");
  const ordersPanel = $("#trackingOrdersPanel");
  if (verificationPanel) verificationPanel.hidden = false;
  if (ordersPanel) ordersPanel.hidden = true;
  const verifyMessage = $("#trackingVerifyMessage");
  if (verifyMessage) { verifyMessage.textContent = ""; verifyMessage.classList.remove("is-success"); }
}

function normalizeTrackingStatus(status) {
  return String(status || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function trackingStatusClass(status) {
  return normalizeTrackingStatus(status).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "unknown";
}

function canCustomerEditTrackingOrder(order) {
  return KAILU_TRACKING_EDITABLE_STATUSES.has(normalizeTrackingStatus(order.orderStatus)) && !String(order.awbId || "").trim();
}

function resolveTrackingProduct(sku) {
  const value = String(sku || "").trim();
  if (!value || !Array.isArray(products)) return null;
  return products
    .filter(product => String(product.baseSku || "") === value ||
      (String(product.baseSku || "") && value.startsWith(String(product.baseSku) + "_")) ||
      (product.variants || []).some(variant => String(variant.sku || "") === value))
    .sort((a, b) => String(b.baseSku || "").length - String(a.baseSku || "").length)[0] || null;
}

const KAILU_TRACKING_LOCAL_IMAGE_INDEX = {"Batak_black":["images/Product_Photos/Batak_black-01.webp","images/Product_Photos/Batak_black-02.webp","images/Product_Photos/Batak_black-03.webp","images/Product_Photos/Batak_black-04.webp","images/Meta_Catalog_Images/Batak_black-01.jpg"],"Batak_blu":["images/Product_Photos/Batak_blu-01.webp","images/Product_Photos/Batak_blu-02.webp","images/Product_Photos/Batak_blu-03.webp","images/Product_Photos/Batak_blu-04.webp","images/Meta_Catalog_Images/Batak_blu-01.jpg"],"Batak_green":["images/Product_Photos/Batak_green-01.webp","images/Product_Photos/Batak_green-02.webp","images/Product_Photos/Batak_green-03.webp","images/Product_Photos/Batak_green-04.webp","images/Meta_Catalog_Images/Batak_green-01.jpg"],"Batak_maroon":["images/Product_Photos/Batak_maroon-01.webp","images/Product_Photos/Batak_maroon-02.webp","images/Product_Photos/Batak_maroon-03.webp","images/Product_Photos/Batak_maroon-04.webp","images/Meta_Catalog_Images/Batak_maroon-01.jpg"],"Black_Kurti_Paint":["images/Product_Photos/Black_Kurti_Paint-01.webp","images/Product_Photos/Black_Kurti_Paint-02.webp","images/Product_Photos/Black_Kurti_Paint-03.webp","images/Product_Photos/Black_Kurti_Paint-04.webp","images/Meta_Catalog_Images/Black_Kurti_Paint-01.jpg"],"Black_Kurti_With_Sharara":["images/Product_Photos/Black_Kurti_With_Sharara-01.webp","images/Product_Photos/Black_Kurti_With_Sharara-02.webp","images/Product_Photos/Black_Kurti_With_Sharara-03.webp","images/Product_Photos/Black_Kurti_With_Sharara-04.webp","images/Product_Photos/Black_Kurti_With_Sharara-05.webp","images/Meta_Catalog_Images/Black_Kurti_With_Sharara-01.jpg"],"Blue_Kurti_With_Sharara":["images/Product_Photos/Blue_Kurti_With_Sharara-01.webp","images/Product_Photos/Blue_Kurti_With_Sharara-02.webp","images/Product_Photos/Blue_Kurti_With_Sharara-03.webp","images/Product_Photos/Blue_Kurti_With_Sharara-04.webp","images/Product_Photos/Blue_Kurti_With_Sharara-05.webp","images/Meta_Catalog_Images/Blue_Kurti_With_Sharara-01.jpg","images/Meta_Catalog_Images/Blue_Kurti_With_Sharara-02.jpg","images/Meta_Catalog_Images/Blue_Kurti_With_Sharara-03.jpg","images/Meta_Catalog_Images/Blue_Kurti_With_Sharara-04.jpg","images/Meta_Catalog_Images/Blue_Kurti_With_Sharara-05.jpg"],"Cream_Ethnic":["images/Product_Photos/Cream_Ethnic-01.webp","images/Product_Photos/Cream_Ethnic-02.webp","images/Product_Photos/Cream_Ethnic-03.webp","images/Product_Photos/Cream_Ethnic-04.webp","images/Meta_Catalog_Images/Cream_Ethnic-01.jpg"],"DHOLKI_Bule":["images/Product_Photos/DHOLKI_Bule-01.webp","images/Product_Photos/DHOLKI_Bule-02.webp","images/Product_Photos/DHOLKI_Bule-03.webp","images/Product_Photos/DHOLKI_Bule-04.webp","images/Product_Photos/DHOLKI_Bule-05.webp","images/Meta_Catalog_Images/DHOLKI_Bule-01.jpg"],"DHOLKI_Green":["images/Product_Photos/DHOLKI_Green-01.webp","images/Product_Photos/DHOLKI_Green-02.webp","images/Product_Photos/DHOLKI_Green-03.webp","images/Product_Photos/DHOLKI_Green-04.webp","images/Product_Photos/DHOLKI_Green-05.webp","images/Product_Photos/DHOLKI_Green-06.webp","images/Meta_Catalog_Images/DHOLKI_Green-01.jpg"],"DHOLKI_Maroon":["images/Product_Photos/DHOLKI_Maroon-01.webp","images/Product_Photos/DHOLKI_Maroon-02.webp","images/Product_Photos/DHOLKI_Maroon-03.webp","images/Product_Photos/DHOLKI_Maroon-04.webp","images/Product_Photos/DHOLKI_Maroon-05.webp","images/Meta_Catalog_Images/DHOLKI_Maroon-01.jpg"],"DHOLKI_Pink":["images/Product_Photos/DHOLKI_Pink-01.webp","images/Product_Photos/DHOLKI_Pink-02.webp","images/Product_Photos/DHOLKI_Pink-03.webp","images/Product_Photos/DHOLKI_Pink-04.webp","images/Product_Photos/DHOLKI_Pink-05.webp","images/Meta_Catalog_Images/DHOLKI_Pink-01.jpg"],"Lavendar_Co_ord_Sets":["images/Product_Photos/Lavendar_Co_ord_Sets-01.webp","images/Product_Photos/Lavendar_Co_ord_Sets-02.webp","images/Product_Photos/Lavendar_Co_ord_Sets-03.webp","images/Product_Photos/Lavendar_Co_ord_Sets-04.webp","images/Product_Photos/Lavendar_Co_ord_Sets-05.webp","images/Meta_Catalog_Images/Lavendar_Co_ord_Sets-01.jpg","images/Meta_Catalog_Images/Lavendar_Co_ord_Sets-02.jpg","images/Meta_Catalog_Images/Lavendar_Co_ord_Sets-03.jpg","images/Meta_Catalog_Images/Lavendar_Co_ord_Sets-04.jpg","images/Meta_Catalog_Images/Lavendar_Co_ord_Sets-05.jpg"],"Maroon_Kurti_With_Sharara":["images/Product_Photos/Maroon_Kurti_With_Sharara-01.webp","images/Product_Photos/Maroon_Kurti_With_Sharara-02.webp","images/Product_Photos/Maroon_Kurti_With_Sharara-03.webp","images/Product_Photos/Maroon_Kurti_With_Sharara-04.webp","images/Product_Photos/Maroon_Kurti_With_Sharara-05.webp","images/Meta_Catalog_Images/Maroon_Kurti_With_Sharara-01.jpg"],"Mustard_Yellow":["images/Product_Photos/Mustard_Yellow-01.webp","images/Product_Photos/Mustard_Yellow-02.webp","images/Product_Photos/Mustard_Yellow-03.webp","images/Product_Photos/Mustard_Yellow-04.webp","images/Meta_Catalog_Images/Mustard_Yellow-01.jpg"],"NavyBlue_Gown":["images/Product_Photos/NavyBlue_Gown-01.webp","images/Product_Photos/NavyBlue_Gown-02.webp","images/Product_Photos/NavyBlue_Gown-03.webp","images/Product_Photos/NavyBlue_Gown-04.webp","images/Meta_Catalog_Images/NavyBlue_Gown-01.jpg"],"TOXIC_Bule":["images/Product_Photos/TOXIC_Bule-01.webp","images/Product_Photos/TOXIC_Bule-02.webp","images/Product_Photos/TOXIC_Bule-03.webp","images/Product_Photos/TOXIC_Bule-04.webp","images/Product_Photos/TOXIC_Bule-05.webp","images/Meta_Catalog_Images/TOXIC_Bule-01.jpg"],"TOXIC_Grey":["images/Product_Photos/TOXIC_Grey-01.webp","images/Product_Photos/TOXIC_Grey-02.webp","images/Product_Photos/TOXIC_Grey-03.webp","images/Product_Photos/TOXIC_Grey-04.webp","images/Meta_Catalog_Images/TOXIC_Grey-01.jpg"],"TOXIC_Mroon":["images/Product_Photos/TOXIC_Mroon-01.webp","images/Product_Photos/TOXIC_Mroon-02.webp","images/Product_Photos/TOXIC_Mroon-03.webp","images/Product_Photos/TOXIC_Mroon-04.webp","images/Meta_Catalog_Images/TOXIC_Mroon-01.jpg"],"Wine_Kurti_With_Sharara":["images/Product_Photos/Wine_Kurti_With_Sharara-01.webp","images/Product_Photos/Wine_Kurti_With_Sharara-02.webp","images/Product_Photos/Wine_Kurti_With_Sharara-03.webp","images/Product_Photos/Wine_Kurti_With_Sharara-04.webp","images/Product_Photos/Wine_Kurti_With_Sharara-05.webp","images/Meta_Catalog_Images/Wine_Kurti_With_Sharara-01.jpg","images/Meta_Catalog_Images/Wine_Kurti_With_Sharara-02.jpg","images/Meta_Catalog_Images/Wine_Kurti_With_Sharara-03.jpg","images/Meta_Catalog_Images/Wine_Kurti_With_Sharara-04.jpg","images/Meta_Catalog_Images/Wine_Kurti_With_Sharara-05.jpg"],"bansari_Green":["images/Product_Photos/bansari_Green-01.webp","images/Product_Photos/bansari_Green-02.webp","images/Product_Photos/bansari_Green-03.webp","images/Product_Photos/bansari_Green-04.webp","images/Meta_Catalog_Images/bansari_Green-01.jpg"],"bansari_White":["images/Product_Photos/bansari_White-01.webp","images/Product_Photos/bansari_White-02.webp","images/Product_Photos/bansari_White-03.webp","images/Product_Photos/bansari_White-04.webp","images/Meta_Catalog_Images/bansari_White-01.jpg"],"bansari_blue":["images/Product_Photos/bansari_blue-01.webp","images/Product_Photos/bansari_blue-02.webp","images/Product_Photos/bansari_blue-03.webp","images/Product_Photos/bansari_blue-04.webp","images/Product_Photos/bansari_blue-05.webp","images/Meta_Catalog_Images/bansari_blue-01.jpg"],"bansari_maroon":["images/Product_Photos/bansari_maroon-01.webp","images/Product_Photos/bansari_maroon-02.webp","images/Product_Photos/bansari_maroon-03.webp","images/Product_Photos/bansari_maroon-04.webp","images/Meta_Catalog_Images/bansari_maroon-01.jpg"],"bansari_pink":["images/Product_Photos/bansari_pink-01.webp","images/Product_Photos/bansari_pink-02.webp","images/Product_Photos/bansari_pink-03.webp","images/Product_Photos/bansari_pink-04.webp","images/Meta_Catalog_Images/bansari_pink-01.jpg"],"dhingli_black":["images/Product_Photos/dhingli_black-01.webp","images/Product_Photos/dhingli_black-02.webp","images/Product_Photos/dhingli_black-03.webp","images/Product_Photos/dhingli_black-04.webp","images/Product_Photos/dhingli_black-05.webp","images/Meta_Catalog_Images/dhingli_black-01.jpg"],"dhingli_green":["images/Product_Photos/dhingli_green-01.webp","images/Product_Photos/dhingli_green-02.webp","images/Product_Photos/dhingli_green-03.webp","images/Product_Photos/dhingli_green-04.webp","images/Product_Photos/dhingli_green-05.webp","images/Meta_Catalog_Images/dhingli_green-01.jpg"],"dhingli_maroon":["images/Product_Photos/dhingli_maroon-01.webp","images/Product_Photos/dhingli_maroon-02.webp","images/Product_Photos/dhingli_maroon-03.webp","images/Product_Photos/dhingli_maroon-04.webp","images/Product_Photos/dhingli_maroon-05.webp","images/Meta_Catalog_Images/dhingli_maroon-01.jpg"],"dhingli_orange":["images/Product_Photos/dhingli_orange-01.webp","images/Product_Photos/dhingli_orange-02.webp","images/Product_Photos/dhingli_orange-03.webp","images/Product_Photos/dhingli_orange-04.webp","images/Product_Photos/dhingli_orange-05.webp","images/Meta_Catalog_Images/dhingli_orange-01.jpg"],"farsi_grey":["images/Product_Photos/farsi_grey-01.webp","images/Product_Photos/farsi_grey-02.webp","images/Product_Photos/farsi_grey-03.webp","images/Product_Photos/farsi_grey-04.webp","images/Product_Photos/farsi_grey-05.webp","images/Product_Photos/farsi_grey-06.webp","images/Meta_Catalog_Images/farsi_grey-01.jpg"],"farsi_pink":["images/Product_Photos/farsi_pink-01.webp","images/Product_Photos/farsi_pink-02.webp","images/Product_Photos/farsi_pink-03.webp","images/Product_Photos/farsi_pink-04.webp","images/Product_Photos/farsi_pink-05.webp","images/Meta_Catalog_Images/farsi_pink-01.jpg"],"farsi_sky":["images/Product_Photos/farsi_sky-01.webp","images/Product_Photos/farsi_sky-02.webp","images/Product_Photos/farsi_sky-03.webp","images/Product_Photos/farsi_sky-04.webp","images/Product_Photos/farsi_sky-05.webp","images/Product_Photos/farsi_sky-06.webp","images/Product_Photos/farsi_sky-07.webp","images/Meta_Catalog_Images/farsi_sky-01.jpg"],"govardhan_Bule":["images/Product_Photos/govardhan_Bule-01.webp","images/Product_Photos/govardhan_Bule-02.webp","images/Product_Photos/govardhan_Bule-03.webp","images/Product_Photos/govardhan_Bule-04.webp","images/Product_Photos/govardhan_Bule-05.webp","images/Meta_Catalog_Images/govardhan_Bule-01.jpg"],"govardhan_Green":["images/Product_Photos/govardhan_Green-01.webp","images/Product_Photos/govardhan_Green-02.webp","images/Product_Photos/govardhan_Green-03.webp","images/Product_Photos/govardhan_Green-04.webp","images/Meta_Catalog_Images/govardhan_Green-01.jpg"],"govardhan_Maroon":["images/Product_Photos/govardhan_Maroon-01.webp","images/Product_Photos/govardhan_Maroon-02.webp","images/Product_Photos/govardhan_Maroon-03.webp","images/Product_Photos/govardhan_Maroon-04.webp","images/Meta_Catalog_Images/govardhan_Maroon-01.jpg"],"govardhan_Pink":["images/Product_Photos/govardhan_Pink-01.webp","images/Product_Photos/govardhan_Pink-02.webp","images/Product_Photos/govardhan_Pink-03.webp","images/Meta_Catalog_Images/govardhan_Pink-01.jpg"],"govardhan_white":["images/Product_Photos/govardhan_white-01.webp","images/Product_Photos/govardhan_white-02.webp","images/Product_Photos/govardhan_white-03.webp","images/Product_Photos/govardhan_white-04.webp","images/Product_Photos/govardhan_white-05.webp","images/Meta_Catalog_Images/govardhan_white-01.jpg"],"hathi":["images/Product_Photos/hathi-01.webp","images/Product_Photos/hathi-02.webp","images/Product_Photos/hathi-03.webp","images/Product_Photos/hathi-04.webp","images/Product_Photos/hathi-05.webp","images/Meta_Catalog_Images/hathi-01.jpg"],"khiskoli_Bule":["images/Product_Photos/khiskoli_Bule-01.webp","images/Product_Photos/khiskoli_Bule-02.webp","images/Product_Photos/khiskoli_Bule-03.webp","images/Product_Photos/khiskoli_Bule-04.webp","images/Meta_Catalog_Images/khiskoli_Bule-01.jpg"],"khiskoli_Maroon":["images/Product_Photos/khiskoli_Maroon-01.webp","images/Product_Photos/khiskoli_Maroon-02.webp","images/Product_Photos/khiskoli_Maroon-03.webp","images/Meta_Catalog_Images/khiskoli_Maroon-01.jpg"],"khiskoli_Pink":["images/Product_Photos/khiskoli_Pink-01.webp","images/Product_Photos/khiskoli_Pink-02.webp","images/Product_Photos/khiskoli_Pink-03.webp","images/Product_Photos/khiskoli_Pink-04.webp","images/Meta_Catalog_Images/khiskoli_Pink-01.jpg"],"khiskoli_Yellow":["images/Product_Photos/khiskoli_Yellow-01.webp","images/Product_Photos/khiskoli_Yellow-02.webp","images/Product_Photos/khiskoli_Yellow-03.webp","images/Product_Photos/khiskoli_Yellow-04.webp","images/Meta_Catalog_Images/khiskoli_Yellow-01.jpg"],"khiskoli_white":["images/Product_Photos/khiskoli_white-01.webp","images/Product_Photos/khiskoli_white-02.webp","images/Product_Photos/khiskoli_white-03.webp","images/Product_Photos/khiskoli_white-04.webp","images/Meta_Catalog_Images/khiskoli_white-01.jpg"],"matuki_Bule":["images/Product_Photos/matuki_Bule-01.webp","images/Product_Photos/matuki_Bule-02.webp","images/Product_Photos/matuki_Bule-03.webp","images/Product_Photos/matuki_Bule-04.webp","images/Meta_Catalog_Images/matuki_Bule-01.jpg"],"matuki_Green":["images/Product_Photos/matuki_Green-01.webp","images/Product_Photos/matuki_Green-02.webp","images/Product_Photos/matuki_Green-03.webp","images/Product_Photos/matuki_Green-04.webp","images/Meta_Catalog_Images/matuki_Green-01.jpg"],"matuki_Mroon":["images/Product_Photos/matuki_Mroon-01.webp","images/Product_Photos/matuki_Mroon-02.webp","images/Product_Photos/matuki_Mroon-03.webp","images/Product_Photos/matuki_Mroon-04.webp","images/Product_Photos/matuki_Mroon-05.webp","images/Meta_Catalog_Images/matuki_Mroon-01.jpg"],"matuki_Pink":["images/Product_Photos/matuki_Pink-01.webp","images/Product_Photos/matuki_Pink-02.webp","images/Product_Photos/matuki_Pink-03.webp","images/Product_Photos/matuki_Pink-04.webp","images/Meta_Catalog_Images/matuki_Pink-01.jpg"],"mausam_bul":["images/Product_Photos/mausam_bul-01.webp","images/Product_Photos/mausam_bul-02.webp","images/Product_Photos/mausam_bul-03.webp","images/Product_Photos/mausam_bul-04.webp","images/Product_Photos/mausam_bul-05.webp","images/Product_Photos/mausam_bul-06.webp","images/Meta_Catalog_Images/mausam_bul-01.jpg"],"mausam_maroon":["images/Product_Photos/mausam_maroon-01.webp","images/Product_Photos/mausam_maroon-02.webp","images/Product_Photos/mausam_maroon-03.webp","images/Product_Photos/mausam_maroon-04.webp","images/Product_Photos/mausam_maroon-05.webp","images/Product_Photos/mausam_maroon-06.webp","images/Meta_Catalog_Images/mausam_maroon-01.jpg"],"mausam_white":["images/Product_Photos/mausam_white-01.webp","images/Product_Photos/mausam_white-02.webp","images/Product_Photos/mausam_white-03.webp","images/Product_Photos/mausam_white-04.webp","images/Product_Photos/mausam_white-05.webp","images/Product_Photos/mausam_white-06.webp","images/Meta_Catalog_Images/mausam_white-01.jpg"],"moon work_Black":["images/Product_Photos/moon work_Black-01.webp","images/Product_Photos/moon work_Black-02.webp","images/Product_Photos/moon work_Black-03.webp","images/Product_Photos/moon work_Black-04.webp","images/Meta_Catalog_Images/moon work_Black-01.jpg"],"moon work_Bule":["images/Product_Photos/moon work_Bule-01.webp","images/Product_Photos/moon work_Bule-02.webp","images/Product_Photos/moon work_Bule-03.webp","images/Product_Photos/moon work_Bule-04.webp","images/Product_Photos/moon work_Bule-05.webp","images/Meta_Catalog_Images/moon work_Bule-01.jpg"],"moon work_Green":["images/Product_Photos/moon work_Green-01.webp","images/Product_Photos/moon work_Green-02.webp","images/Product_Photos/moon work_Green-03.webp","images/Product_Photos/moon work_Green-04.webp","images/Product_Photos/moon work_Green-05.webp","images/Meta_Catalog_Images/moon work_Green-01.jpg"],"moon work_Mroon":["images/Product_Photos/moon work_Mroon-01.webp","images/Product_Photos/moon work_Mroon-02.webp","images/Product_Photos/moon work_Mroon-03.webp","images/Product_Photos/moon work_Mroon-04.webp","images/Product_Photos/moon work_Mroon-05.webp","images/Meta_Catalog_Images/moon work_Mroon-01.jpg"],"rangila_Yellow":["images/Product_Photos/rangila_Yellow-01.webp","images/Product_Photos/rangila_Yellow-02.webp","images/Product_Photos/rangila_Yellow-03.webp","images/Product_Photos/rangila_Yellow-04.webp","images/Product_Photos/rangila_Yellow-05.webp","images/Meta_Catalog_Images/rangila_Yellow-01.jpg"],"rangila_brown":["images/Product_Photos/rangila_brown-01.webp","images/Product_Photos/rangila_brown-02.webp","images/Product_Photos/rangila_brown-03.webp","images/Product_Photos/rangila_brown-04.webp","images/Meta_Catalog_Images/rangila_brown-01.jpg"],"rangila_bul":["images/Product_Photos/rangila_bul-01.webp","images/Product_Photos/rangila_bul-02.webp","images/Product_Photos/rangila_bul-03.webp","images/Product_Photos/rangila_bul-04.webp","images/Meta_Catalog_Images/rangila_bul-01.jpg"],"rangila_pink":["images/Product_Photos/rangila_pink-01.webp","images/Product_Photos/rangila_pink-02.webp","images/Product_Photos/rangila_pink-03.webp","images/Product_Photos/rangila_pink-04.webp","images/Meta_Catalog_Images/rangila_pink-01.jpg"],"rangila_red":["images/Product_Photos/rangila_red-01.webp","images/Product_Photos/rangila_red-02.webp","images/Product_Photos/rangila_red-03.webp","images/Product_Photos/rangila_red-04.webp","images/Meta_Catalog_Images/rangila_red-01.jpg"],"short khadi_black":["images/Product_Photos/short khadi_black-01.webp","images/Product_Photos/short khadi_black-02.webp","images/Product_Photos/short khadi_black-03.webp","images/Product_Photos/short khadi_black-04.webp","images/Meta_Catalog_Images/short khadi_black-01.jpg"],"short khadi_green":["images/Product_Photos/short khadi_green-01.webp","images/Product_Photos/short khadi_green-02.webp","images/Product_Photos/short khadi_green-03.webp","images/Product_Photos/short khadi_green-04.webp","images/Meta_Catalog_Images/short khadi_green-01.jpg"],"short khadi_maroon":["images/Product_Photos/short khadi_maroon-01.webp","images/Product_Photos/short khadi_maroon-02.webp","images/Product_Photos/short khadi_maroon-03.webp","images/Product_Photos/short khadi_maroon-04.webp","images/Product_Photos/short khadi_maroon-05.webp","images/Meta_Catalog_Images/short khadi_maroon-01.jpg"],"short khadi_orange":["images/Product_Photos/short khadi_orange-01.webp","images/Product_Photos/short khadi_orange-02.webp","images/Product_Photos/short khadi_orange-03.webp","images/Product_Photos/short khadi_orange-04.webp","images/Meta_Catalog_Images/short khadi_orange-01.jpg"],"sunflower_cordset_Lavendar":["images/Product_Photos/sunflower_cordset_Lavendar-01.webp","images/Product_Photos/sunflower_cordset_Lavendar-02.webp","images/Product_Photos/sunflower_cordset_Lavendar-03.webp","images/Product_Photos/sunflower_cordset_Lavendar-04.webp","images/Meta_Catalog_Images/sunflower_cordset_Lavendar-01.jpg"],"sunflower_cordset_black":["images/Product_Photos/sunflower_cordset_black-01.webp","images/Product_Photos/sunflower_cordset_black-02.webp","images/Product_Photos/sunflower_cordset_black-03.webp","images/Product_Photos/sunflower_cordset_black-04.webp","images/Meta_Catalog_Images/sunflower_cordset_black-01.jpg"],"sunflower_cordset_bul":["images/Product_Photos/sunflower_cordset_bul-01.webp","images/Product_Photos/sunflower_cordset_bul-02.webp","images/Product_Photos/sunflower_cordset_bul-03.webp","images/Product_Photos/sunflower_cordset_bul-04.webp","images/Meta_Catalog_Images/sunflower_cordset_bul-01.jpg"],"sunflower_cordset_white":["images/Product_Photos/sunflower_cordset_white-01.webp","images/Product_Photos/sunflower_cordset_white-02.webp","images/Product_Photos/sunflower_cordset_white-03.webp","images/Product_Photos/sunflower_cordset_white-04.webp","images/Meta_Catalog_Images/sunflower_cordset_white-01.jpg"],"sunflower_cordset_yellow":["images/Product_Photos/sunflower_cordset_yellow-01.webp","images/Product_Photos/sunflower_cordset_yellow-02.webp","images/Product_Photos/sunflower_cordset_yellow-03.webp","images/Product_Photos/sunflower_cordset_yellow-04.webp","images/Meta_Catalog_Images/sunflower_cordset_yellow-01.jpg"]};

function trackingImageCandidates(item) {
  const sku = String(item && item.sku || "").trim();
  const product = resolveTrackingProduct(sku);
  // products-data.js stores gallery entries in `images: [{url, fallback}]`.
  const catalogueImages = product && Array.isArray(product.images)
    ? product.images.flatMap(image => [image && image.url, image && image.fallback]).filter(Boolean)
    : [];
  const baseSku = String(product && product.baseSku || sku.replace(/_(?:XS|S|M|L|XL|XXL|2XL|3XL|4XL|5XL)$/i, "")).trim();
  const archiveImages = KAILU_TRACKING_LOCAL_IMAGE_INDEX[baseSku] || [];
  return Array.from(new Set([...catalogueImages, ...archiveImages]));
}

function trackingProgressHtml(status) {
  const key = normalizeTrackingStatus(status);
  if (!key) return '<div class="tracking-no-status">સ્ટેટસ અપડેટ ઉપલબ્ધ નથી</div>';
  if (key === "cancelled") return '<div class="tracking-cancelled-note">આ ઓર્ડર રદ કરવામાં આવ્યો છે.</div>';
  const currentIndex = KAILU_TRACKING_STATUS_STEPS.findIndex(step => normalizeTrackingStatus(step) === key);
  if (currentIndex < 0) {
    return `<div class="tracking-no-status">હાલનું સ્ટેટસ: ${escapeHtml(status)}</div>`;
  }
  return `<div class="tracking-progress" aria-label="Order progress">${KAILU_TRACKING_STATUS_STEPS.map((step, index) => {
    const stateClass = index < currentIndex ? "is-done" : index === currentIndex ? "is-current" : "";
    return `<div class="tracking-progress-step ${stateClass}" aria-current="${index === currentIndex ? "step" : "false"}"><span class="tracking-progress-dot"></span><span>${escapeHtml(step)}</span></div>`;
  }).join("")}</div>`;
}

function renderKailuTrackingOrder(order) {
  const status = String(order.orderStatus || "").trim();
  const statusClass = trackingStatusClass(status);
  const items = Array.isArray(order.items) ? order.items : [];
  const editable = canCustomerEditTrackingOrder(order);
  const address = [order.houseBuilding, order.landmark, order.roadArea, order.pincode, order.city, order.state]
    .map(value => String(value || "").trim()).filter(Boolean);
  const itemHtml = items.map((item, index) => {
    const product = resolveTrackingProduct(item.sku);
    const displayName = item.productName && item.productName !== "Product" && item.productName !== item.sku ? item.productName : (product?.name || item.productName || "Product");
    const displayColor = item.color || product?.color || "-";
    const candidates = trackingImageCandidates(item);
    const firstImage = candidates[0] || PHOTO_FALLBACK;
    const photoSources = escapeHtml(JSON.stringify(candidates));
    const unitPrice = Number(item.unitPrice) || 0;
    const lineTotal = Number(item.lineTotal) || (unitPrice * (Number(item.quantity) || 0));
    return `<div class="tracking-item-row">
      <img class="tracking-item-photo" src="${escapeHtml(firstImage)}" data-image-candidates="${photoSources}" data-image-index="0" alt="${escapeHtml(displayName + " photo")}" loading="lazy">
      <div class="tracking-item-info"><h4>${escapeHtml(displayName)}</h4>
        <div class="tracking-item-meta"><span>SKU: <strong>${escapeHtml(item.sku || "-")}</strong></span><span>Color: <strong>${escapeHtml(displayColor)}</strong></span><span>Size: <strong>${escapeHtml(item.size || "-")}</strong></span><span>Qty: <strong>${Number(item.quantity) || 0}</strong></span></div>
      </div>
      <div class="tracking-item-price">${lineTotal > 0 ? money(lineTotal) : "—"}<small>${unitPrice > 0 ? `${money(unitPrice)} / pc` : "Unit price unavailable"}</small></div>
    </div>`;
  }).join("") || '<div class="tracking-no-status">Product details ઉપલબ્ધ નથી.</div>';
  const amount = money(Number(order.total) || 0);
  const awb = String(order.awbId || "").trim();
  const isCancelled = normalizeTrackingStatus(status) === "cancelled";
  const controlsReason = awb ? "AWB ID ઉપલબ્ધ છે; હવે ફેરફાર શક્ય નથી." : "આ સ્ટેટસમાં Edit/Cancel ઉપલબ્ધ નથી.";
  return `<article class="tracking-order-card" data-order-id="${escapeHtml(order.orderId)}">
    <div class="tracking-order-head"><div><p class="tracking-order-id">ORDER ID</p><strong>${escapeHtml(order.orderId)}</strong><span class="tracking-order-date">${escapeHtml(order.orderDate || "Date unavailable")}</span></div>
      <span class="tracking-status-badge status-${statusClass}">${escapeHtml(status || "સ્ટેટસ અપડેટ ઉપલબ્ધ નથી")}</span>
    </div>
    ${trackingProgressHtml(status)}
    <div class="tracking-item-list">${itemHtml}</div>
    <div class="tracking-order-details">
      <div class="tracking-detail-block"><span class="tracking-detail-label">DELIVERY ADDRESS</span><div class="tracking-address">${address.map(escapeHtml).join("<br>") || "સરનામું ઉપલબ્ધ નથી"}</div>${awb ? `<div class="tracking-awb"><strong>AWB ID:</strong> ${escapeHtml(awb)}</div>` : ""}</div>
      <div class="tracking-detail-block"><span class="tracking-detail-label">PAYMENT & TOTAL</span><div class="tracking-payment">${escapeHtml(order.paymentMethod || "Payment method unavailable")}<strong>${amount}</strong></div></div>
    </div>
    ${isCancelled && order.cancellationDateTime ? `<div class="tracking-cancelled-note">Cancellation Date: ${escapeHtml(order.cancellationDateTime)}</div>` : ""}
    <div class="tracking-order-actions"><button type="button" class="tracking-order-action" data-tracking-edit="${escapeHtml(order.orderId)}" ${editable ? "" : `disabled title="${escapeHtml(controlsReason)}"`}>Edit Order</button><button type="button" class="tracking-order-action cancel" data-tracking-cancel="${escapeHtml(order.orderId)}" ${editable ? "" : `disabled title="${escapeHtml(controlsReason)}"`}>Cancel Order</button></div>
  </article>`;
}

function setTrackingImageFallbacks(container = kailuTrackingOrdersList) {
  if (!container) return;
  container.querySelectorAll(".tracking-item-photo").forEach(image => {
    image.onerror = () => {
      let candidates = [];
      try { candidates = JSON.parse(image.dataset.imageCandidates || "[]"); } catch (_) {}
      const next = Number(image.dataset.imageIndex || 0) + 1;
      if (next < candidates.length) {
        image.dataset.imageIndex = String(next);
        image.src = candidates[next];
      } else {
        image.onerror = null;
        image.src = PHOTO_FALLBACK;
      }
    };
  });
}

function renderKailuTrackingOrders() {
  if (!kailuTrackingOrdersList) return;
  kailuTrackingOrdersList.innerHTML = kailuTrackingOrders.length
    ? kailuTrackingOrders.map(renderKailuTrackingOrder).join("")
    : '<div class="tracking-empty-state">તમારા નામ અને મોબાઇલ નંબર સાથે કોઈ ઓર્ડર મળ્યો નથી.</div>';
  setTrackingImageFallbacks();
  const summary = $("#trackingCustomerSummary");
  if (summary && kailuTrackingIdentity) summary.textContent = `${kailuTrackingIdentity.customerName} · ${kailuTrackingOrders.length} Order${kailuTrackingOrders.length === 1 ? "" : "s"}`;
}

async function loadKailuCustomerOrders() {
  if (!kailuTrackingIdentity) return;
  const response = await callKailuTrackingApi("getOrders", kailuTrackingIdentity);
  if (!response.ok || !Array.isArray(response.orders)) throw new Error(response.message || "ઓર્ડર મેળવી શકાયા નથી.");
  kailuTrackingOrders = response.orders;
  const verificationPanel = $("#trackingVerificationPanel");
  const ordersPanel = $("#trackingOrdersPanel");
  if (verificationPanel) verificationPanel.hidden = true;
  if (ordersPanel) ordersPanel.hidden = false;
  renderKailuTrackingOrders();
}

if (kailuTrackingVerifyForm) {
  kailuTrackingVerifyForm.addEventListener("submit", async event => {
    event.preventDefault();
    const nameField = $("#trackingCustomerName");
    const mobileField = $("#trackingMobileNumber");
    const message = $("#trackingVerifyMessage");
    const button = $("#trackingVerifyButton");
    const customerName = String(nameField?.value || "").normalize("NFKC").trim().replace(/\s+/g, " ");
    const mobileNumber = String(mobileField?.value || "").trim();
    if (!customerName || !/^[6-9]\d{9}$/.test(mobileNumber)) {
      if (message) message.textContent = "કૃપા કરીને પૂરું નામ અને 6, 7, 8 અથવા 9 થી શરૂ થતો માન્ય 10 અંકનો મોબાઇલ નંબર દાખલ કરો.";
      return;
    }
    if (message) { message.textContent = "ઓર્ડર ચકાસી રહ્યા છીએ…"; message.classList.remove("is-success"); }
    if (button) { button.disabled = true; button.textContent = "Checking…"; }
    try {
      kailuTrackingIdentity = { customerName, mobileNumber };
      await loadKailuCustomerOrders();
      if (message) { message.textContent = ""; message.classList.add("is-success"); }
    } catch (error) {
      kailuTrackingIdentity = null;
      if (message) message.textContent = error.message || "તમારી વિગતો મેચ થતી નથી. કૃપા કરીને નામ અને મોબાઇલ નંબર ફરીથી તપાસો.";
    } finally {
      if (button) { button.disabled = false; button.innerHTML = 'મારા ઓર્ડર જુઓ <span>→</span>'; }
    }
  });
}

const trackingMobileInput = $("#trackingMobileNumber");
if (trackingMobileInput) trackingMobileInput.addEventListener("input", () => {
  trackingMobileInput.value = trackingMobileInput.value.replace(/\D/g, "").slice(0, 10);
});

function openKailuTrackingEdit(orderId, options = {}) {
  const order = kailuTrackingOrders.find(item => String(item.orderId) === String(orderId));
  if (!order || !canCustomerEditTrackingOrder(order) || !kailuTrackingEditModal) return;
  kailuTrackingEditingOrderId = String(orderId);
  $("#trackingEditName").value = order.customerName || kailuTrackingIdentity?.customerName || "";
  $("#trackingEditMobile").value = order.mobileNumber || kailuTrackingIdentity?.mobileNumber || "";
  $("#trackingEditHouse").value = order.houseBuilding || "";
  $("#trackingEditLandmark").value = order.landmark || "";
  $("#trackingEditRoad").value = order.roadArea || "";
  $("#trackingEditPincode").value = order.pincode || "";
  const existingPinRecord = PINCODE_DATA[String(order.pincode || "")];
  $("#trackingEditCity").value = existingPinRecord?.district || order.city || "";
  $("#trackingEditState").value = existingPinRecord?.state || order.state || "";
  const itemsContainer = $("#trackingEditItems");
  const items = Array.isArray(order.items) ? order.items : [];
  itemsContainer.innerHTML = items.map((item, index) => {
    const product = resolveTrackingProduct(item.sku);
    const variants = product?.variants || [];
    const currentSize = String(item.size || "").toUpperCase();
    const hasCurrentSize = variants.some(variant => String(variant.size).toUpperCase() === currentSize);
    const optionsHtml = variants.map(variant => {
      const isCurrent = String(variant.size).toUpperCase() === currentSize;
      const isUnavailable = Number(variant.inventory) <= 0 && !isCurrent;
      return `<option value="${escapeHtml(variant.size)}" ${isCurrent ? "selected" : ""} ${isUnavailable ? "disabled" : ""}>${escapeHtml(variant.size)}${isUnavailable ? " · Out of Stock" : ""}</option>`;
    }).join("") + (!hasCurrentSize && currentSize ? `<option value="${escapeHtml(currentSize)}" selected>Current ${escapeHtml(currentSize)} (legacy)</option>` : "");
    const displayProductName = item.productName && item.productName !== "Product" && item.productName !== item.sku ? item.productName : (product?.name || item.productName || "Product");
    return `<div class="tracking-edit-item" data-edit-item-index="${index}"><div><strong>${escapeHtml(displayProductName)}</strong><small>${escapeHtml(item.sku || "")} · ${Number(item.unitPrice) > 0 ? `${money(Number(item.unitPrice))} each` : "price on saved order"}</small></div><label>Size<select data-edit-size="${index}" ${variants.length ? "" : "disabled"}>${optionsHtml || '<option value="">Unavailable</option>'}</select></label><label>Qty<input data-edit-quantity="${index}" type="number" inputmode="numeric" min="1" step="1" value="${Math.max(1, Number(item.quantity) || 1)}" required></label><input type="hidden" data-edit-sku="${index}" value="${escapeHtml(item.sku || "")}"></div>`;
  }).join("");
  const message = $("#trackingEditMessage");
  if (message) message.textContent = "";
  const pinHelp = $("#trackingEditPinHelp");
  const pinRecord = PINCODE_DATA[String(order.pincode || "")];
  if (pinHelp) pinHelp.textContent = pinRecord ? `${pinRecord.district}, ${pinRecord.state} · COD ${pinRecord.cod ? "Available" : "Unavailable"}` : "PIN code બદલાય તો તેની serviceability ફરી તપાસવામાં આવશે.";
  kailuTrackingEditModal.hidden = false;
  if (options.fromHistory !== true) pushKailuUiHistory("tracking-edit", { kailuTrackingOrderId: String(orderId) });
  window.setTimeout(() => $("#trackingEditName")?.focus({ preventScroll: true }), 40);
}

function closeKailuTrackingEdit(options = {}) {
  if (!kailuTrackingEditModal || kailuTrackingEditModal.hidden) return;
  if (!options.fromPopstate && !options.skipHistory) {
    const state = getKailuHistoryState();
    if (state.kailuApp === true && state.kailuUI === "tracking-edit") { history.back(); return; }
  }
  kailuTrackingEditModal.hidden = true;
  kailuTrackingEditingOrderId = "";
}

function openKailuTrackingCancel(orderId, options = {}) {
  const order = kailuTrackingOrders.find(item => String(item.orderId) === String(orderId));
  if (!order || !canCustomerEditTrackingOrder(order) || !kailuTrackingCancelModal) return;
  kailuTrackingCancelOrderId = String(orderId);
  const message = $("#trackingCancelMessage");
  if (message) message.textContent = "";
  kailuTrackingCancelModal.hidden = false;
  if (options.fromHistory !== true) pushKailuUiHistory("tracking-cancel", { kailuTrackingOrderId: String(orderId) });
}

function closeKailuTrackingCancel(options = {}) {
  if (!kailuTrackingCancelModal || kailuTrackingCancelModal.hidden) return;
  if (!options.fromPopstate && !options.skipHistory) {
    const state = getKailuHistoryState();
    if (state.kailuApp === true && state.kailuUI === "tracking-cancel") { history.back(); return; }
  }
  kailuTrackingCancelModal.hidden = true;
  kailuTrackingCancelOrderId = "";
}

function openKailuTrackingSuccessModal(title, message, options = {}) {
  if (!kailuTrackingSuccessModal) return;
  kailuTrackingSuccessTitle = String(title || "Successfully Updated");
  kailuTrackingSuccessMessage = String(message || "તમારી વિગતો સફળતાપૂર્વક અપડેટ થઈ ગઈ છે.");
  $("#trackingSuccessTitle").textContent = kailuTrackingSuccessTitle;
  $("#trackingSuccessMessage").textContent = kailuTrackingSuccessMessage;
  kailuTrackingSuccessModal.hidden = false;
  if (options.fromHistory !== true) pushKailuUiHistory("tracking-success");
  window.setTimeout(() => $("#closeTrackingSuccess")?.focus({ preventScroll: true }), 30);
}

function closeKailuTrackingSuccess(options = {}) {
  if (!kailuTrackingSuccessModal || kailuTrackingSuccessModal.hidden) return;
  if (!options.fromPopstate && !options.skipHistory) {
    const state = getKailuHistoryState();
    if (state.kailuApp === true && state.kailuUI === "tracking-success") { history.back(); return; }
  }
  kailuTrackingSuccessModal.hidden = true;
}

if (kailuTrackingOrdersList) {
  kailuTrackingOrdersList.addEventListener("click", event => {
    const target = event.target instanceof Element ? event.target : event.target?.parentElement;
    const editButton = target?.closest("[data-tracking-edit]");
    const cancelButton = target?.closest("[data-tracking-cancel]");
    if (editButton && !editButton.disabled) openKailuTrackingEdit(editButton.dataset.trackingEdit);
    if (cancelButton && !cancelButton.disabled) openKailuTrackingCancel(cancelButton.dataset.trackingCancel);
  });
}

if (kailuTrackingEditForm) {
  kailuTrackingEditForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (!kailuTrackingIdentity || !kailuTrackingEditingOrderId) return;
    const button = $("#trackingEditSave");
    const message = $("#trackingEditMessage");
    const customerName = String($("#trackingEditName").value || "").normalize("NFKC").trim().replace(/\s+/g, " ");
    const mobileNumber = String($("#trackingEditMobile").value || "").trim();
    const houseBuilding = String($("#trackingEditHouse").value || "").trim();
    const landmark = String($("#trackingEditLandmark").value || "").trim();
    const roadArea = String($("#trackingEditRoad").value || "").trim();
    const pincode = String($("#trackingEditPincode").value || "").trim();
    if (!customerName || !/^[6-9]\d{9}$/.test(mobileNumber)) {
      if (message) message.textContent = "કૃપા કરીને માન્ય નામ અને 10 અંકનો મોબાઇલ નંબર દાખલ કરો.";
      return;
    }
    if (!houseBuilding || !roadArea || !/^\d{6}$/.test(pincode)) {
      if (message) message.textContent = "કૃપા કરીને House/Building, Road/Area અને 6 અંકનો Pincode ભરો.";
      return;
    }
    const pinValidation = validatePincode({
      pincodeField: $("#trackingEditPincode"),
      cityField: $("#trackingEditCity"),
      stateField: $("#trackingEditState"),
      feedbackElement: $("#trackingEditPinHelp"),
      showIncomplete: true
    });
    if (!pinValidation.valid) {
      if (message) message.textContent = pinValidation.message || "આ Pincode હાલની COD Serviceability યાદીમાં ઉપલબ્ધ નથી.";
      return;
    }
    const items = [...$("#trackingEditItems").querySelectorAll(".tracking-edit-item")].map(row => ({
      sku: row.querySelector("[data-edit-sku]")?.value || "",
      size: row.querySelector("[data-edit-size]")?.value || "",
      quantity: Number(row.querySelector("[data-edit-quantity]")?.value || 0)
    }));
    if (!items.length || items.some(item => !item.size || !Number.isSafeInteger(item.quantity) || item.quantity < 1)) {
      if (message) message.textContent = "દરેક પ્રોડક્ટ માટે માન્ય Size અને ઓછામાં ઓછી 1 Quantity પસંદ કરો.";
      return;
    }
    if (button) { button.disabled = true; button.textContent = "Saving…"; }
    if (message) message.textContent = "તમારી વિગતો અપડેટ થઈ રહી છે…";
    try {
      const response = await callKailuTrackingApi("editOrder", {
        ...kailuTrackingIdentity,
        orderId: kailuTrackingEditingOrderId,
        changes: { customerName, mobileNumber, houseBuilding, landmark, roadArea, pincode, items }
      });
      if (!response.ok) throw new Error(response.message || "Order update failed.");
      kailuTrackingIdentity = { customerName: response.customerName || customerName, mobileNumber: response.mobileNumber || mobileNumber };
      closeKailuTrackingEdit({ skipHistory: true });
      const state = getKailuHistoryState();
      if (state.kailuApp === true && state.kailuUI === "tracking-edit") replaceKailuUiHistory("tracking", { kailuTrackingOrderId: "" });
      let refreshMessage = "";
      try { await loadKailuCustomerOrders(); }
      catch (_) { refreshMessage = " Tracking ફરીથી ખોલીને નવી વિગતો જુઓ."; }
      openKailuTrackingSuccessModal("ઓર્ડર સફળતાપૂર્વક અપડેટ થયો", (response.message || "તમારા ઓર્ડરની વિગતો સફળતાપૂર્વક અપડેટ થઈ ગઈ છે.") + refreshMessage);
    } catch (error) {
      if (message) message.textContent = error.message || "ઓર્ડર અપડેટ થઈ શક્યો નથી.";
    } finally {
      if (button) { button.disabled = false; button.textContent = "Save Changes"; }
    }
  });
}

const trackingEditPincode = $("#trackingEditPincode");
if (trackingEditPincode) {
  trackingEditPincode.addEventListener("input", () => {
    trackingEditPincode.value = trackingEditPincode.value.replace(/\D/g, "").slice(0, 6);
    validatePincode({
      pincodeField: trackingEditPincode,
      cityField: $("#trackingEditCity"),
      stateField: $("#trackingEditState"),
      feedbackElement: $("#trackingEditPinHelp")
    });
  });
}

const trackingEditMobile = $("#trackingEditMobile");
if (trackingEditMobile) trackingEditMobile.addEventListener("input", () => {
  trackingEditMobile.value = trackingEditMobile.value.replace(/\D/g, "").slice(0, 10);
});

const trackingConfirmCancelButton = $("#confirmTrackingCancel");
if (trackingConfirmCancelButton) {
  trackingConfirmCancelButton.addEventListener("click", async () => {
    if (!kailuTrackingIdentity || !kailuTrackingCancelOrderId) return;
    const message = $("#trackingCancelMessage");
    trackingConfirmCancelButton.disabled = true;
    trackingConfirmCancelButton.textContent = "Cancelling…";
    if (message) message.textContent = "તમારો ઓર્ડર રદ થઈ રહ્યો છે…";
    try {
      const response = await callKailuTrackingApi("cancelOrder", { ...kailuTrackingIdentity, orderId: kailuTrackingCancelOrderId });
      if (!response.ok) throw new Error(response.message || "Order cancellation failed.");
      closeKailuTrackingCancel({ skipHistory: true });
      const state = getKailuHistoryState();
      if (state.kailuApp === true && state.kailuUI === "tracking-cancel") replaceKailuUiHistory("tracking", { kailuTrackingOrderId: "" });
      let refreshMessage = "";
      try { await loadKailuCustomerOrders(); }
      catch (_) { refreshMessage = " Tracking ફરીથી ખોલીને નવું Status જુઓ."; }
      openKailuTrackingSuccessModal("ઓર્ડર રદ કરવામાં આવ્યો", (response.message || "તમારો ઓર્ડર સફળતાપૂર્વક Cancel થયો છે.") + refreshMessage);
    } catch (error) {
      if (message) message.textContent = error.message || "ઓર્ડર Cancel થઈ શક્યો નથી.";
    } finally {
      trackingConfirmCancelButton.disabled = false;
      trackingConfirmCancelButton.textContent = "હા, ઓર્ડર રદ કરો";
    }
  });
}

$("#myOrdersShortcut")?.addEventListener("click", () => openKailuOrderTracking());
$("#closeOrderTracking")?.addEventListener("click", () => closeKailuOrderTracking());
document.querySelectorAll("[data-close-order-tracking]").forEach(button => button.addEventListener("click", () => closeKailuOrderTracking()));
$("#trackingChangeCustomer")?.addEventListener("click", () => {
  kailuTrackingIdentity = null;
  kailuTrackingOrders = [];
  if (kailuTrackingOrdersList) kailuTrackingOrdersList.replaceChildren();
  $("#trackingOrdersPanel").hidden = true;
  $("#trackingVerificationPanel").hidden = false;
  if (kailuTrackingVerifyForm) kailuTrackingVerifyForm.reset();
  $("#trackingVerifyMessage").textContent = "";
  $("#trackingCustomerName")?.focus({ preventScroll: true });
});
document.querySelectorAll("[data-close-tracking-edit]").forEach(button => button.addEventListener("click", () => closeKailuTrackingEdit()));
document.querySelectorAll("[data-close-tracking-cancel]").forEach(button => button.addEventListener("click", () => closeKailuTrackingCancel()));
document.querySelectorAll("[data-close-tracking-success]").forEach(button => button.addEventListener("click", () => closeKailuTrackingSuccess()));
$("#closeTrackingSuccess")?.addEventListener("click", () => closeKailuTrackingSuccess());

document.addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  if (kailuTrackingSuccessModal && !kailuTrackingSuccessModal.hidden) closeKailuTrackingSuccess();
  else if (kailuTrackingCancelModal && !kailuTrackingCancelModal.hidden) closeKailuTrackingCancel();
  else if (kailuTrackingEditModal && !kailuTrackingEditModal.hidden) closeKailuTrackingEdit();
  else if (kailuTrackingModal && !kailuTrackingModal.hidden) closeKailuOrderTracking();
});

function handleKailuPopstate() {
  const previousState = kailuLastHistoryState || {};
  const nextState = getKailuHistoryState();
  kailuLastHistoryState = nextState;

  hideKailuExitConfirmation();

  // My Orders and its nested Edit/Cancel dialogs participate in the same
  // same-document history stack as catalog/cart/checkout dialogs.
  const previousUi = previousState.kailuUI;
  const nextUiForTracking = nextState.kailuUI;
  if (previousUi === "tracking-edit" && nextUiForTracking !== "tracking-edit") closeKailuTrackingEdit({ fromPopstate: true, skipHistory: true });
  if (previousUi === "tracking-cancel" && nextUiForTracking !== "tracking-cancel") closeKailuTrackingCancel({ fromPopstate: true, skipHistory: true });
  if (previousUi === "tracking-success" && nextUiForTracking !== "tracking-success") closeKailuTrackingSuccess({ fromPopstate: true, skipHistory: true });
  const trackingStateIsOpen = ["tracking", "tracking-edit", "tracking-cancel", "tracking-success"].includes(nextUiForTracking);
  if (trackingStateIsOpen && kailuTrackingModal && kailuTrackingModal.hidden) openKailuOrderTracking({ fromHistory: true });
  else if (!trackingStateIsOpen && kailuTrackingModal && !kailuTrackingModal.hidden) closeKailuOrderTracking({ fromPopstate: true, skipHistory: true });
  if (nextUiForTracking === "tracking-edit" && kailuTrackingEditingOrderId && kailuTrackingEditModal?.hidden) openKailuTrackingEdit(kailuTrackingEditingOrderId, { fromHistory: true });
  if (nextUiForTracking === "tracking-cancel" && kailuTrackingCancelOrderId && kailuTrackingCancelModal?.hidden) openKailuTrackingCancel(kailuTrackingCancelOrderId, { fromHistory: true });
  if (nextUiForTracking === "tracking-success" && kailuTrackingSuccessModal?.hidden) openKailuTrackingSuccessModal(kailuTrackingSuccessTitle, kailuTrackingSuccessMessage, { fromHistory: true });

  if (previousState.kailuUI === "success") {
    // Close the dialog immediately on the first system/browser Back press.
    // The completed Cart/Checkout states are then skipped to the catalog.
    hideKailuOrderSuccess();
    if (kailuSuccessReturnInProgress) {
      kailuSuccessReturnInProgress = false;
    } else {
      const successBackDelta = Math.max(2, Number(previousState.kailuSuccessBackDelta) || 2);
      history.go(-(successBackDelta - 1));
      return;
    }
  }

  // A Back traversal from the Home guard reaches the document's base entry.
  // Re-arm the guard before showing the confirmation, so Stay keeps the page
  // alive and Exit can continue to the entry before this document.
  if (nextState.kailuApp === true && nextState.kailuUI === "home") {
    if (previousState.kailuUI === "home" && previousState.kailuExitGuard === true) {
      showKailuExitConfirmation(Number(previousState.kailuExitBackDelta) || 2);
    } else {
      // This is the normal Shop -> Home transition (including a direct #products
      // link). Arm the exit guard, but do not show the dialog yet.
      ensureKailuHomeExitGuard(2);
    }
    if (!cartDrawer.hidden) closeCart({ skipHistory: true, fromPopstate: true });
    if (catalogDetailsModal && !catalogDetailsModal.hidden) closeCatalogDetails({ skipHistory: true, fromPopstate: true });
    const photoLightbox = $("#photoLightbox");
    if (photoLightbox && !photoLightbox.hidden) closePhotoLightbox({ fromPopstate: true });
    hideKailuOrderSuccess();
    resetKailuCheckoutStep();
    window.scrollTo({ top: 0, behavior: "smooth" });
    return;
  }

  // A same-document state not owned by KAILU can occur in constrained WebViews.
  // If it was reached directly from Home, retain the page and ask before exit.
  if (nextState.kailuApp !== true) {
    if (previousState.kailuApp === true && previousState.kailuUI === "home") {
      showKailuExitConfirmation(1);
    }
    return;
  }

  const nextUi = nextState.kailuUI;
  const successModal = $("#orderSuccessModal");
  const photoLightbox = $("#photoLightbox");

  if (nextUi !== "photo" && photoLightbox && !photoLightbox.hidden) {
    closePhotoLightbox({ fromPopstate: true });
  }
  if (nextUi !== "cart" && nextUi !== "checkout" && !cartDrawer.hidden) {
    closeCart({ skipHistory: true, fromPopstate: true });
  }
  if (nextUi !== "catalog-details" && catalogDetailsModal && !catalogDetailsModal.hidden) {
    closeCatalogDetails({ skipHistory: true, fromPopstate: true });
  }
  if (nextUi !== "success" && successModal && !successModal.hidden) {
    hideKailuOrderSuccess();
  }

  if (nextUi === "shop") {
    resetKailuCheckoutStep();
    const section = $("#products");
    if (section) section.scrollIntoView({ behavior: "smooth", block: "start" });
    return;
  }

  if (nextUi === "catalog-details") {
    resetKailuCheckoutStep();
    const productId = nextState.catalogId;
    if (productId !== undefined && (catalogDetailsModal?.hidden || !activeCatalogProduct)) {
      openCatalogDetails(productId, { fromHistory: true });
    }
    if (Number.isFinite(Number(nextState.catalogScrollY))) {
      catalogDetailsSavedScrollY = Math.max(0, Number(nextState.catalogScrollY));
    }
    return;
  }

  if (nextUi === "cart") {
    resetKailuCheckoutStep();
    openCart({ fromHistory: true });
    return;
  }

  if (nextUi === "checkout") {
    openCart({ fromHistory: true });
    showKailuCheckoutStep({ pushHistory: false, trackMeta: false, scroll: false });
    return;
  }

  if (nextUi === "photo") {
    // The normal Back path leaves Photo and returns to its parent. This branch
    // mainly supports browser Forward when the viewer's source is still loaded.
    return;
  }

  if (nextUi === "success") {
    if (successModal) successModal.hidden = false;
    document.body.classList.add("success-modal-open");
  }
}

window.addEventListener("popstate", handleKailuPopstate);

// Internal section links are converted into explicit storefront history states.
document.addEventListener("click", event => {
  const target = event.target instanceof Element ? event.target : event.target?.parentElement;
  const shopLink = target && target.closest('a[href="#products"]');
  if (shopLink && !event.defaultPrevented && !event.metaKey && !event.ctrlKey && !event.shiftKey && event.button === 0) {
    event.preventDefault();
    navigateToKailuShop();
    return;
  }
  const homeLink = target && target.closest('a[href="#home"]');
  if (homeLink && !event.defaultPrevented && !event.metaKey && !event.ctrlKey && !event.shiftKey && event.button === 0) {
    event.preventDefault();
    navigateToKailuHome();
  }
});

if (stayOnWebsiteButton) {
  stayOnWebsiteButton.addEventListener("click", hideKailuExitConfirmation);
}
if (exitWebsiteButton) {
  exitWebsiteButton.addEventListener("click", () => {
    const state = getKailuHistoryState();
    const backDelta = Math.max(1, Number(state.kailuExitBackDelta) || 1);
    hideKailuExitConfirmation();
    history.go(-backDelta);
  });
}
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && exitConfirmationModal && !exitConfirmationModal.hidden) {
    hideKailuExitConfirmation();
  }
});

renderCategories();
renderProducts();
renderCart();

// A shared catalog URL opens that exact catalog detail popup automatically.
const requestedCatalogId = new URLSearchParams(window.location.search).get("catalog");
if (requestedCatalogId) {
  const linkedProduct = products.find(product => String(product.catalogId) === requestedCatalogId || String(product.id) === requestedCatalogId);
  if (linkedProduct) {
    const sharedBaseUrl = new URL(window.location.href);
    sharedBaseUrl.searchParams.delete("catalog");
    sharedBaseUrl.hash = "products";
    const sharedBaseState = {
      ...clearCatalogDetailsHistoryState(history.state),
      kailuApp: true,
      kailuUI: "shop",
      kailuBase: false,
      kailuExitGuard: false,
      kailuSection: "products"
    };
    history.replaceState(sharedBaseState, "", `${sharedBaseUrl.pathname}${sharedBaseUrl.search}${sharedBaseUrl.hash}`);
    kailuLastHistoryState = history.state;

    window.setTimeout(() => {
      $("#products").scrollIntoView({ behavior: "auto", block: "start" });
      openCatalogDetails(linkedProduct.id);
    }, 0);
  } else {
    showToast("This catalog link is no longer available.");
  }
}
