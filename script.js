// KAILU CREATION — catalog products and WhatsApp order settings.
// IMPORTANT: Replace WHATSAPP_NUMBER with your number including country code, 
// digits only. Example India: "919876543210" (no +, spaces, or hyphens).

const WHATSAPP_NUMBER = "918160621151"; // Optional WhatsApp fallback
const GOOGLE_SCRIPT_URL = "https://script.google.com/macros/s/AKfycbz9XI52jl-DiSuHTQyFvQyOwAoW6kyLcHMQPj8asC6A_ANyQEcHXh005ix6olDBKzIV/exec" 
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

// Customer autofill is intentionally browser-local. These delivery details are
// stored only in this browser's localStorage and are never fetched from an API.
const KAILU_CUSTOMER_DETAILS_STORAGE_KEY = "kailuCustomerDetailsLocalV1";
const KAILU_CUSTOMER_DETAIL_FIELD_IDS = [
  "customerName",
  "mobileNumber",
  "houseBuilding",
  "landmark",
  "roadArea",
  "pincode",
  "city",
  "state"
];

function saveKailuCustomerDetailsLocally() {
  try {
    const details = {};
    let hasAnyValue = false;
    KAILU_CUSTOMER_DETAIL_FIELD_IDS.forEach(id => {
      const field = document.getElementById(id);
      if (!field) return;
      const value = String(field.value ?? "");
      details[id] = value;
      if (value.trim()) hasAnyValue = true;
    });

    if (!hasAnyValue) {
      window.localStorage.removeItem(KAILU_CUSTOMER_DETAILS_STORAGE_KEY);
      return true;
    }

    window.localStorage.setItem(KAILU_CUSTOMER_DETAILS_STORAGE_KEY, JSON.stringify({
      version: 1,
      details
    }));
    return true;
  } catch (error) {
    // Storage may be disabled or full; checkout must continue to work normally.
    console.warn("KAILU: Could not save customer details in this browser.", error);
    return false;
  }
}

function restoreKailuCustomerDetailsLocally() {
  try {
    const raw = window.localStorage.getItem(KAILU_CUSTOMER_DETAILS_STORAGE_KEY);
    if (!raw) return false;

    const saved = JSON.parse(raw);
    if (!saved || saved.version !== 1 || !saved.details || typeof saved.details !== "object") {
      return false;
    }

    let restoredAnyValue = false;
    KAILU_CUSTOMER_DETAIL_FIELD_IDS.forEach(id => {
      const field = document.getElementById(id);
      const value = saved.details[id];
      if (!field || typeof value !== "string") return;
      field.value = value;
      if (value.trim()) restoredAnyValue = true;
      field.classList.remove("field-invalid");
    });

    // Recheck the saved PIN against the serviceability data bundled with this
    // website. This lookup is local and does not request customer information online.
    const savedPincode = document.getElementById("pincode");
    if (savedPincode && /^[0-9]{6}$/.test(savedPincode.value.trim())) {
      validatePincode();
      saveKailuCustomerDetailsLocally();
    }

    return restoredAnyValue;
  } catch (error) {
    // A blocked/corrupt local profile is ignored; no remote lookup is attempted.
    console.warn("KAILU: Could not restore customer details from this browser.", error);
    return false;
  }
}

function setPincodeFeedback(message, status = "info") {
  const feedback = $("#pincodeFeedback");
  if (!feedback) return;
  feedback.textContent = message;
  feedback.dataset.status = status;
}

function clearAutoLocationFields() {
  const city = $("#city");
  const state = $("#state");
  if (city) city.value = "";
  if (state) state.value = "";
  if (city) city.classList.remove("field-invalid");
  if (state) state.classList.remove("field-invalid");
}

// Uses the supplied courier serviceability list. District is shown in the City field.
function validatePincode(options = {}) {
  const pincodeField = $("#pincode");
  const cityField = $("#city");
  const stateField = $("#state");
  if (!pincodeField || !cityField || !stateField) {
    return { valid: false, message: "Pincode validation is unavailable." };
  }

  const pin = pincodeField.value.trim();
  const showIncomplete = options.showIncomplete === true;
  pincodeField.setAttribute("aria-invalid", "false");

  if (!/^[0-9]{6}$/.test(pin)) {
    clearAutoLocationFields();
    if (showIncomplete) {
      const message = pin ? "Please enter a valid 6-digit PIN code." : "Please enter your 6-digit PIN code.";
      pincodeField.classList.add("field-invalid");
      pincodeField.setAttribute("aria-invalid", "true");
      setPincodeFeedback(message, "error");
      return { valid: false, message };
    }
    pincodeField.classList.remove("field-invalid");
    if (pin.length > 0) {
      setPincodeFeedback(`Enter ${Math.max(0, 6 - pin.length)} more digit${6 - pin.length === 1 ? "" : "s"} to look up City and State.`, "info");
    } else {
      setPincodeFeedback("", "info");
    }
    return { valid: false, message: "Enter a valid 6-digit PIN code." };
  }

  const match = PINCODE_DATA[pin];
  if (!match) {
    clearAutoLocationFields();
    const message = `PIN code ${pin} was not found in the courier serviceability list. Please check the PIN code.`;
    pincodeField.classList.add("field-invalid");
    pincodeField.setAttribute("aria-invalid", "true");
    setPincodeFeedback(`✕ ${message}`, "error");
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
    setPincodeFeedback(`✕ ${message}`, "error");
    return { valid: false, message, record: match };
  }

  pincodeField.classList.remove("field-invalid");
  pincodeField.setAttribute("aria-invalid", "false");
  setPincodeFeedback(`✓ Delivery available for ${match.district}, ${match.state} (Cash on Delivery).`, "success");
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

// Homepage hero carousel: uses the same live catalog data as the Shop Catalogs
// section, so every catalog/color entry can be featured without duplicate data.
function initHeroCatalogSlider() {
  const slider = document.getElementById("heroCatalogSlider");
  const stage = document.getElementById("heroCarouselStage");
  const previousButton = document.getElementById("heroCarouselPrev");
  const nextButton = document.getElementById("heroCarouselNext");
  if (!slider || !stage || !previousButton || !nextButton || !products.length) return;

  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const animationDuration = 700;
  let activeIndex = 0;
  let autoTimer = null;
  let isPaused = false;
  let isAnimating = false;
  let touchStartX = null;

  const wrapIndex = index => (index + products.length) % products.length;
  const visibleOffsets = [-2, -1, 0, 1, 2];

  function updateStageLabel() {
    stage.setAttribute("aria-label", `Featured catalog: ${products[activeIndex].name}`);
  }

  function setCardPosition(card, offset) {
    const product = products[Number(card.dataset.productIndex)];
    card.dataset.position = String(offset);
    card.classList.toggle("is-active", offset === 0);
    card.setAttribute("aria-current", offset === 0 ? "true" : "false");
    card.setAttribute("aria-label", offset === 0
      ? `Open details for ${product.name}`
      : `Move ${product.name} to the center of the catalog slider`);
    card.tabIndex = Math.abs(offset) <= 2 ? 0 : -1;
  }

  function createCard(productIndex, offset) {
    const product = products[productIndex];
    const card = document.createElement("button");
    card.type = "button";
    card.className = "hero-carousel-card";
    card.dataset.productIndex = String(productIndex);
    card.dataset.position = String(offset);

    const photo = document.createElement("img");
    photo.src = product.image || PHOTO_FALLBACK;
    photo.alt = product.name;
    photo.loading = offset === 0 ? "eager" : "lazy";
    photo.decoding = "async";
    photo.draggable = false;
    photo.addEventListener("error", () => {
      if (photo.src !== PHOTO_FALLBACK) photo.src = PHOTO_FALLBACK;
    }, { once: true });

    const caption = document.createElement("span");
    caption.className = "hero-carousel-caption";
    const title = document.createElement("strong");
    title.textContent = product.shortName || product.name;
    const category = document.createElement("small");
    category.textContent = `${product.category || "ETHNIC WEAR"} · ${product.displayColor || "COLLECTION"}`;
    caption.append(category, title);
    card.append(photo, caption);
    setCardPosition(card, offset);
    return card;
  }

  function renderInitialSlides() {
    stage.replaceChildren(...visibleOffsets.map(offset =>
      createCard(wrapIndex(activeIndex + offset), offset)
    ));
    updateStageLabel();
  }

  function moveBy(step, fromUser = false) {
    if (products.length < 2 || isAnimating || !step) return;
    const direction = step < 0 ? -1 : 1;
    const cards = [...stage.querySelectorAll(".hero-carousel-card")];
    const cardAt = offset => cards.find(card => Number(card.dataset.position) === offset);
    const outgoing = cardAt(direction > 0 ? -2 : 2);
    if (!outgoing || !visibleOffsets.every(offset => cardAt(offset))) return;

    isAnimating = true;
    activeIndex = wrapIndex(activeIndex + direction);

    // Keep all five visible card elements in the DOM and animate them one slot.
    // The sixth card starts just outside the stage and slides into the far side.
    const incomingProductIndex = wrapIndex(activeIndex + direction * 2);
    const incoming = createCard(incomingProductIndex, direction * 3);
    stage.appendChild(incoming);
    stage.offsetWidth; // Commit the off-stage starting position before moving.

    window.requestAnimationFrame(() => {
      cards.forEach(card => {
        const oldOffset = Number(card.dataset.position);
        setCardPosition(card, oldOffset - direction);
      });
      setCardPosition(incoming, direction * 2);
      updateStageLabel();

      window.setTimeout(() => {
        outgoing.remove();
        isAnimating = false;
      }, animationDuration);
    });

    if (fromUser) startAutoPlay();
  }

  // A click on either outer preview advances twice so that the chosen photo
  // itself reaches the featured center position, just like the inner previews.
  function moveCardToCenter(offset) {
    if (!offset) return;
    const direction = offset < 0 ? -1 : 1;
    const steps = Math.min(Math.abs(offset), 2);
    let completed = 0;
    const advance = () => {
      if (completed >= steps) return;
      if (isAnimating) {
        window.setTimeout(advance, animationDuration + 40);
        return;
      }
      moveBy(direction, true);
      completed += 1;
      if (completed < steps) window.setTimeout(advance, animationDuration + 40);
    };
    advance();
  }

  function stopAutoPlay() {
    if (autoTimer !== null) {
      window.clearInterval(autoTimer);
      autoTimer = null;
    }
  }

  function startAutoPlay() {
    stopAutoPlay();
    if (reducedMotion || products.length < 2) return;
    autoTimer = window.setInterval(() => {
      if (!isPaused && !document.hidden) moveBy(1);
    }, 2600);
  }

  previousButton.addEventListener("click", () => moveBy(-1, true));
  nextButton.addEventListener("click", () => moveBy(1, true));

  stage.addEventListener("click", event => {
    const card = event.target.closest(".hero-carousel-card");
    if (!card) return;
    const offset = Number(card.dataset.position);
    if (offset === 0) {
      openCatalogDetails(products[activeIndex].id);
      return;
    }
    if (Math.abs(offset) <= 2) moveCardToCenter(offset);
  });

  slider.addEventListener("mouseenter", () => { isPaused = true; });
  slider.addEventListener("mouseleave", () => { isPaused = false; });
  slider.addEventListener("focusin", () => { isPaused = true; });
  slider.addEventListener("focusout", event => {
    if (!slider.contains(event.relatedTarget)) isPaused = false;
  });
  slider.addEventListener("touchstart", event => {
    touchStartX = event.changedTouches?.[0]?.clientX ?? null;
  }, { passive: true });
  slider.addEventListener("touchend", event => {
    if (touchStartX === null) return;
    const endX = event.changedTouches?.[0]?.clientX ?? touchStartX;
    const distance = endX - touchStartX;
    touchStartX = null;
    if (Math.abs(distance) > 45) moveBy(distance > 0 ? -1 : 1, true);
  }, { passive: true });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopAutoPlay();
    else startAutoPlay();
  });

  renderInitialSlides();
  startAutoPlay();
}
initHeroCatalogSlider();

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
        <img class="catalog-photo" src="${product.image}" alt="${escapeHtml(product.name)}" role="button" tabindex="0" aria-label="Open catalog details: ${escapeHtml(product.name)}" draggable="false">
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
  // Keep the latest valid checkout details on this device before order submission.
  // The existing order submission flow below remains unchanged.
  saveKailuCustomerDetailsLocally();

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
  // Preserve the customer's order submission time for the success summary.
  const orderPlacedAt = new Date();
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
    const successShown = showKailuOrderSuccess(savedOrderId, {
      orderTime: orderPlacedAt,
      customerName: name,
      mobileNumber
    });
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


// Build a clean PNG version of the confirmed success popup. This uses Canvas
// instead of an external screenshot library, so it also works when the site
// is offline and does not capture the dimmed page or any browser annotations.
let lastKailuReceiptImage = null;
const kailuReceiptAutoDownloadAttempts = new Set();

function createKailuReceiptImageDataUrl(details) {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is not available.");

  const W = 960;
  const cardX = 48;
  const cardW = 864;
  const centerX = W / 2;

  const roundRect = (x, y, w, h, r, fill, stroke) => {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  };

  const wrapText = (text, maxWidth, font) => {
    ctx.font = font;
    const words = String(text || "—").split(/\s+/);
    const lines = [];
    let line = "";
    words.forEach(word => {
      const candidate = line ? `${line} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth || !line) {
        line = candidate;
      } else {
        lines.push(line);
        line = word;
      }
    });
    if (line) lines.push(line);
    return lines.length ? lines : ["—"];
  };

  const titleFont = "bold 50px Georgia, 'Times New Roman', serif";
  const introFont = "24px Arial, sans-serif";
  const subtitleFont = "22px Arial, sans-serif";
  const valueFont = "bold 22px Arial, sans-serif";
  const labelFont = "600 20px Arial, sans-serif";

  const rows = [
    ["Order Time", details.orderTime],
    ["Order ID", details.orderId],
    ["Full Name", details.customerName],
    ["Mobile Number", details.mobileNumber]
  ].map(([label, value]) => ({
    label,
    value: String(value || "—"),
    lines: wrapText(value || "—", 470, valueFont)
  }));

  const subtitleLines = wrapText(
    "Your order request has been submitted successfully. Our team will contact you soon.",
    740,
    subtitleFont
  );

  const summaryY = 500 + Math.max(0, subtitleLines.length - 1) * 30;
  const summaryX = 98;
  const summaryW = 764;
  const summaryPadX = 28;
  let rowY = summaryY + 72;
  rows.forEach(row => {
    row.height = Math.max(60, row.lines.length * 29 + 24);
    row.top = rowY;
    rowY += row.height;
  });
  const summaryH = rowY - summaryY + 8;
  const buttonY = summaryY + summaryH + 34;
  const cardBottom = buttonY + 66 + 42;
  const H = cardBottom + 42;
  canvas.width = W;
  canvas.height = H;

  // Soft green page background and white receipt card.
  ctx.fillStyle = "#edf4ef";
  ctx.fillRect(0, 0, W, H);
  ctx.save();
  ctx.shadowColor = "rgba(18, 48, 36, 0.16)";
  ctx.shadowBlur = 34;
  ctx.shadowOffsetY = 12;
  roundRect(cardX, 34, cardW, H - 68, 28, "#ffffff");
  ctx.restore();

  // Brand wordmark at the top.
  ctx.textAlign = "center";
  ctx.fillStyle = "#9a875d";
  ctx.font = "bold 16px Arial, sans-serif";
  ctx.fillText("K A I L U   C R E A T I O N", centerX, 104);

  // Green success icon.
  const iconY = 198;
  const gradient = ctx.createLinearGradient(centerX - 54, iconY - 54, centerX + 54, iconY + 54);
  gradient.addColorStop(0, "#a6df20");
  gradient.addColorStop(1, "#16a34a");
  ctx.beginPath();
  ctx.arc(centerX, iconY, 52, 0, Math.PI * 2);
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 10;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(centerX - 23, iconY + 1);
  ctx.lineTo(centerX - 7, iconY + 18);
  ctx.lineTo(centerX + 27, iconY - 23);
  ctx.stroke();

  // Popup heading and confirmation message.
  ctx.fillStyle = "#162f26";
  ctx.font = titleFont;
  ctx.textAlign = "center";
  ctx.fillText("Order Request", centerX, 314);
  ctx.fillText("Submitted!", centerX, 371);

  ctx.fillStyle = "#5d6a63";
  ctx.font = introFont;
  ctx.fillText("Thank you for shopping with KAILU CREATION™.", centerX, 427);

  ctx.font = subtitleFont;
  subtitleLines.forEach((line, index) => {
    ctx.fillText(line, centerX, 468 + index * 30);
  });

  // Order summary panel and its four dynamic rows.
  roundRect(summaryX, summaryY, summaryW, summaryH, 18, "#f4f9f5", "#e1ece4");
  ctx.textAlign = "left";
  ctx.fillStyle = "#718078";
  ctx.font = "bold 15px Arial, sans-serif";
  ctx.fillText("O R D E R   S U M M A R Y", summaryX + summaryPadX, summaryY + 42);

  rows.forEach((row, index) => {
    if (index > 0) {
      ctx.strokeStyle = "#e1ebe4";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(summaryX + 22, row.top);
      ctx.lineTo(summaryX + summaryW - 22, row.top);
      ctx.stroke();
    }
    ctx.textAlign = "left";
    ctx.fillStyle = "#6b7971";
    ctx.font = labelFont;
    ctx.fillText(row.label, summaryX + summaryPadX, row.top + 37);

    ctx.textAlign = "right";
    ctx.fillStyle = "#173e30";
    ctx.font = valueFont;
    row.lines.forEach((line, lineIndex) => {
      ctx.fillText(line, summaryX + summaryW - summaryPadX, row.top + 34 + lineIndex * 29);
    });
  });

  // Include the same call-to-action visible in the live popup.
  const buttonGradient = ctx.createLinearGradient(summaryX, buttonY, summaryX + summaryW, buttonY + 60);
  buttonGradient.addColorStop(0, "#a6df20");
  buttonGradient.addColorStop(1, "#16a34a");
  roundRect(summaryX, buttonY, summaryW, 62, 12, buttonGradient);
  ctx.textAlign = "center";
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 23px Arial, sans-serif";
  ctx.fillText("Continue Shopping", centerX, buttonY + 40);

  return canvas.toDataURL("image/png");
}

function saveKailuReceiptImage() {
  if (!lastKailuReceiptImage || !lastKailuReceiptImage.dataUrl) return false;

  const receipt = lastKailuReceiptImage;
  const dataUrlParts = receipt.dataUrl.split(",");
  const mimeMatch = dataUrlParts[0].match(/:(.*?);/);
  const mime = mimeMatch ? mimeMatch[1] : "image/png";
  const binary = atob(dataUrlParts[1]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  const blob = new Blob([bytes], { type: mime });

  // Always download the PNG directly. Do not call navigator.share() here:
  // that opens the operating-system Share sheet instead of saving the receipt.
  // This function is also called by the visible button, preserving the user's
  // tap gesture required by browsers that restrict programmatic downloads.
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = receipt.fileName;
  link.rel = "noopener";
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
  return true;
}

function autoDownloadKailuReceipt(orderId) {
  const key = String(orderId || "").trim();
  if (!key || kailuReceiptAutoDownloadAttempts.has(key)) return;
  kailuReceiptAutoDownloadAttempts.add(key);

  // A short delay lets the success dialog paint before the browser starts the
  // PNG download. The visible Download Receipt Image button remains as fallback
  // for browsers that block downloads not initiated by a direct tap.
  window.setTimeout(() => {
    try {
      if (lastKailuReceiptImage && lastKailuReceiptImage.orderId === key) {
        saveKailuReceiptImage();
      }
    } catch (downloadError) {
      console.warn("KAILU: Automatic receipt image download could not be started.", downloadError);
    }
  }, 450);
}

function showKailuOrderSuccess(orderId, orderDetails = {}) {
  const confirmedOrderId = String(orderId || "").trim();
  const successModal = $("#orderSuccessModal");
  if (!confirmedOrderId || !successModal || !successModal.hidden || hasShownKailuOrderSuccess(confirmedOrderId)) {
    return false;
  }

  // Fill the receipt details only after the server has verified this Order ID.
  const orderTime = orderDetails.orderTime instanceof Date
    ? orderDetails.orderTime
    : new Date(orderDetails.orderTime || Date.now());
  let formattedOrderTime = "—";
  if (!Number.isNaN(orderTime.getTime())) {
    try {
      formattedOrderTime = `${new Intl.DateTimeFormat("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
        timeZone: "Asia/Kolkata"
      }).format(orderTime)} IST`;
    } catch (formatError) {
      formattedOrderTime = orderTime.toLocaleString("en-IN");
    }
  }
  const setSuccessDetail = (id, value) => {
    const element = $("#" + id);
    if (element) element.textContent = String(value || "—");
  };
  const cleanMobile = String(orderDetails.mobileNumber || "").replace(/\D/g, "");
  const formattedMobile = cleanMobile.length === 10
    ? `+91 ${cleanMobile.slice(0, 5)} ${cleanMobile.slice(5)}`
    : cleanMobile;
  const cleanCustomerName = String(orderDetails.customerName || "").trim();
  setSuccessDetail("successOrderTime", formattedOrderTime);
  setSuccessDetail("successOrderId", confirmedOrderId);
  setSuccessDetail("successCustomerName", cleanCustomerName);
  setSuccessDetail("successMobileNumber", formattedMobile);

  // Prepare a downloadable PNG from the same server-confirmed order details.
  // Failure to build or download the image must never affect order success.
  try {
    const safeOrderId = confirmedOrderId.replace(/[^a-z0-9_-]+/gi, "-").slice(0, 60) || "order";
    lastKailuReceiptImage = {
      orderId: confirmedOrderId,
      fileName: `KAILU-CREATION-Receipt-${safeOrderId}.png`,
      dataUrl: createKailuReceiptImageDataUrl({
        orderTime: formattedOrderTime,
        orderId: confirmedOrderId,
        customerName: cleanCustomerName,
        mobileNumber: formattedMobile
      })
    };
  } catch (receiptError) {
    lastKailuReceiptImage = null;
    console.warn("KAILU: Order was saved, but the receipt image could not be prepared.", receiptError);
  }

  // Make the success state visible only after the verified details are ready.
  // Navigation history and focus are enhancements only and must not prevent it.
  successModal.dataset.orderId = confirmedOrderId;
  successModal.hidden = false;
  document.body.classList.add("success-modal-open");
  markKailuOrderSuccessShown(confirmedOrderId);

  if (lastKailuReceiptImage && lastKailuReceiptImage.orderId === confirmedOrderId) {
    autoDownloadKailuReceipt(confirmedOrderId);
  }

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
const downloadSuccessReceipt = $("#downloadSuccessReceipt");
if (downloadSuccessReceipt) {
  downloadSuccessReceipt.addEventListener("click", () => {
    try {
      saveKailuReceiptImage();
    } catch (receiptDownloadError) {
      console.warn("KAILU: Receipt download could not be started.", receiptDownloadError);
      showToast("Receipt image could not be downloaded. Please try again.");
    }
  });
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

// A catalog-card photo opens the product details popup. The full-screen
// photo viewer remains available only after clicking the large image inside
// that details popup (see openDetailPhotoLightbox above).
function openCatalogDetailsFromPhoto(photo) {
  const card = photo && photo.closest(".product-card");
  const viewButton = card && card.querySelector("[data-view-catalog]");
  if (!viewButton) return;
  openCatalogDetails(Number(viewButton.dataset.viewCatalog));
}

// Mobile tap fallback: open details on a deliberate touch without mistaking
// a swipe/scroll gesture for a photo tap. Ignore the synthetic click that
// mobile browsers dispatch immediately after pointerup.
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
  openCatalogDetailsFromPhoto(photo);
}, { passive: true });

productGrid.addEventListener("click", event => {
  const target = event.target instanceof Element ? event.target : event.target?.parentElement;
  const clickedPhoto = target && target.closest(".catalog-photo");
  if (clickedPhoto && !clickedPhoto.hidden) {
    // Touch browsers dispatch a synthetic click after pointerup; avoid opening
    // a second history entry for the same deliberate tap.
    if (Date.now() - lastTouchPhotoOpenedAt < 900) return;
    openCatalogDetailsFromPhoto(clickedPhoto);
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
  openCatalogDetailsFromPhoto(photo);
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

// Save after the PIN-code field's own input handler has finished its local
// validation and City/State autofill. No network request is used for this profile.
document.addEventListener("input", event => {
  if (event.target && event.target.matches && event.target.matches(".customer-input")) {
    saveKailuCustomerDetailsLocally();
  }
});
document.addEventListener("change", event => {
  if (event.target && event.target.matches && event.target.matches(".customer-input")) {
    saveKailuCustomerDetailsLocally();
  }
});

// Some browsers apply a saved profile when a field is blurred. Save again at
// focus-out so native browser Autofill is copied into KAILU's local profile too.
document.addEventListener("focusout", event => {
  if (event.target && event.target.matches && event.target.matches(".customer-input")) {
    saveKailuCustomerDetailsLocally();
  }
});

// Keep this form client-side only. It is used for browser-native Autofill and
// never posts the profile to a server when the Enter key is pressed.
const customerDetailsForm = $("#customerDetailsForm");
if (customerDetailsForm) {
  customerDetailsForm.addEventListener("submit", event => {
    event.preventDefault();
    saveKailuCustomerDetailsLocally();
  });
}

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
      setPincodeFeedback("", "info");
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
    // Restore only from this browser's localStorage. If no local profile exists,
    // the fields remain empty and the customer can enter their details normally.
    restoreKailuCustomerDetailsLocally();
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

function handleKailuPopstate() {
  const previousState = kailuLastHistoryState || {};
  const nextState = getKailuHistoryState();
  kailuLastHistoryState = nextState;

  hideKailuExitConfirmation();

  if (previousState.kailuUI === "order-edit") {
    hideOrderEditModal({ fromPopstate: true });
  }
  if (previousState.kailuUI === "my-orders" && nextState.kailuUI !== "order-edit") {
    hideMyOrdersModal({ fromPopstate: true });
  }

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

  if (nextUi === "my-orders") {
    showMyOrdersModal({ fromHistory: true });
    hideOrderEditModal({ fromPopstate: true });
    return;
  }
  if (nextUi === "order-edit") {
    showMyOrdersModal({ fromHistory: true });
    showOrderEditModal({ fromHistory: true, orderId: nextState.kailuOrderId });
    return;
  }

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


/* ============================================================================
   KAILU CREATION — My Orders / Customer Tracking
   Cross-origin-safe transport: an ordinary POST form targets a hidden iframe.
   PII is sent in the POST body, never in URL query parameters. Google Apps
   Script returns a small HtmlService page that posts only this request's
   verified response back to the same parent window.
   ============================================================================ */
const myOrdersShortcut = $("#myOrdersShortcut");
const myOrdersModal = $("#myOrdersModal");
const closeMyOrdersButton = $("#closeMyOrders");
const trackingVerifyForm = $("#trackingVerifyForm");
const trackingVerifySection = $("#trackingVerifySection");
const trackingOrdersSection = $("#trackingOrdersSection");
const trackingVerifyMessage = $("#trackingVerifyMessage");
const trackingOrdersMessage = $("#trackingOrdersMessage");
const trackingOrdersList = $("#trackingOrdersList");
const trackingVerifyButton = $("#trackingVerifyButton");
const trackingChangeCustomer = $("#trackingChangeCustomer");
const orderEditModal = $("#orderEditModal");
const orderEditContent = $("#orderEditContent");
const closeOrderEditButton = $("#closeOrderEdit");
const orderCancelConfirm = $("#orderCancelConfirm");
const confirmCancelOrderButton = $("#confirmCancelOrder");
const keepOrderButton = $("#keepOrderButton");
const cancelOrderReason = $("#cancelOrderReason");
const cancelOrderMessage = $("#cancelOrderMessage");
let trackingIdentity = null;
let trackingOrders = [];
let trackingCancelOrderId = "";
let trackingActiveEditOrderId = "";
let trackingRequestSequence = 0;

function trackingRequestId() {
  // Use a high-entropy opaque ID. Customer name/mobile never appear in the URL.
  const bytes = new Uint8Array(16);
  if (window.crypto && typeof window.crypto.getRandomValues === "function") {
    window.crypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.floor(Math.random() * 256);
  }
  const token = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  return `kc-track-${token}`;
}

function trackingApiRequest(action, values = {}) {
  return new Promise(resolve => {
    const requestId = trackingRequestId();
    const frame = document.createElement("iframe");
    frame.name = `kailu-tracking-${requestId}`;
    frame.title = "Secure order tracking request";
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    frame.style.cssText = "position:absolute;width:1px;height:1px;left:-10000px;top:-10000px;border:0;opacity:0;pointer-events:none";

    let finished = false;
    let pollTimer = 0;
    let timeoutId = 0;
    const activeScripts = new Set();
    const cleanupScript = (script, callbackName, callbackTimeout) => {
      window.clearTimeout(callbackTimeout);
      activeScripts.delete(script);
      try { script.remove(); } catch (_) {}
      try { delete window[callbackName]; } catch (_) { window[callbackName] = undefined; }
    };
    const finish = payload => {
      if (finished) return;
      finished = true;
      window.clearTimeout(timeoutId);
      window.clearTimeout(pollTimer);
      activeScripts.forEach(script => { try { script.remove(); } catch (_) {} });
      activeScripts.clear();
      try { frame.remove(); } catch (_) {}
      try { form.remove(); } catch (_) {}
      resolve(payload || { ok: false, message: "Order tracking is temporarily unavailable. Please try again." });
    };

    // Read the POST result through JSONP polling. Apps Script redirects POST
    // responses to googleusercontent.com; polling avoids relying on iframe
    // postMessage behavior across that redirect on mobile/in-app browsers.
    let attempts = 0;
    const pollTrackingResult = () => {
      if (finished) return;
      attempts += 1;
      const callbackName = `kailuTrackingResult_${Date.now()}_${attempts}_${Math.random().toString(36).slice(2, 8)}`;
      const resultScript = document.createElement("script");
      let callbackHandled = false;
      let callbackTimeout = 0;
      const retry = () => {
        if (callbackHandled || finished) return;
        callbackHandled = true;
        cleanupScript(resultScript, callbackName, callbackTimeout);
        pollTimer = window.setTimeout(pollTrackingResult, 900);
      };
      window[callbackName] = payload => {
        if (callbackHandled || finished) return;
        callbackHandled = true;
        cleanupScript(resultScript, callbackName, callbackTimeout);
        if (payload && payload.pending === true) {
          pollTimer = window.setTimeout(pollTrackingResult, 850);
        } else {
          finish(payload);
        }
      };
      resultScript.onerror = retry;
      resultScript.onload = () => {
        // If an older deployment returns the generic endpoint text instead of
        // the JSONP callback, retry and eventually show a deployment-specific error.
        window.setTimeout(() => {
          if (!callbackHandled && !finished) retry();
        }, 250);
      };
      callbackTimeout = window.setTimeout(retry, 5500);
      activeScripts.add(resultScript);
      const query = new URLSearchParams({
        action: "trackingResult",
        requestId,
        callback: callbackName,
        _: String(Date.now())
      });
      resultScript.src = `${GOOGLE_SCRIPT_URL}?${query.toString()}`;
      document.head.appendChild(resultScript);
    };

    timeoutId = window.setTimeout(() => finish({
      ok: false,
      message: "No tracking response was received from Google Apps Script. Save Code.gs, deploy a new Web App version, and make sure GOOGLE_SCRIPT_URL matches the deployed Web App URL."
    }), 30000);

    const form = document.createElement("form");
    form.method = "POST";
    form.action = GOOGLE_SCRIPT_URL;
    form.target = frame.name;
    form.acceptCharset = "UTF-8";
    form.style.display = "none";
    const fields = { ...values, action, requestId };
    Object.entries(fields).forEach(([name, value]) => {
      if (value === undefined || value === null) return;
      const input = document.createElement("input");
      input.type = "hidden";
      input.name = name;
      input.value = typeof value === "string" ? value : String(value);
      form.appendChild(input);
    });
    document.body.appendChild(frame);
    document.body.appendChild(form);
    try {
      form.submit();
      pollTimer = window.setTimeout(pollTrackingResult, 900);
    } catch (error) {
      finish({ ok: false, message: "The tracking request could not be sent. Please check your internet connection." });
    }
    window.setTimeout(() => { try { form.remove(); } catch (_) {} }, 1000);
  });
}

function showMyOrdersModal(options = {}) {
  if (!myOrdersModal) return;
  myOrdersModal.hidden = false;
  document.body.classList.add("tracking-modal-open");
  if (options.fromHistory !== true && trackingVerifySection && !trackingVerifySection.hidden) {
    window.setTimeout(() => $("#trackingCustomerName")?.focus({ preventScroll: true }), 30);
  }
}

function hideMyOrdersModal(options = {}) {
  if (!myOrdersModal || myOrdersModal.hidden) return;
  myOrdersModal.hidden = true;
  document.body.classList.remove("tracking-modal-open");
  if (options.fromPopstate !== true && orderEditModal && !orderEditModal.hidden) {
    hideOrderEditModal({ skipHistory: true });
  }
}

function openMyOrders() {
  if (!myOrdersModal) return;
  if (myOrdersModal.hidden) {
    pushKailuUiHistory("my-orders");
    showMyOrdersModal();
  }
}

function closeMyOrders() {
  if (!myOrdersModal || myOrdersModal.hidden) return;
  const state = getKailuHistoryState();
  if (state.kailuUI === "order-edit") {
    history.go(-2);
  } else if (state.kailuUI === "my-orders") {
    history.back();
  } else {
    hideMyOrdersModal();
  }
}

function showTrackingMessage(target, message, isError = true) {
  if (!target) return;
  target.textContent = message || "";
  target.dataset.status = isError ? "error" : "success";
  target.style.color = isError ? "#a33c36" : "#246344";
}

function normalizeTrackingName(value) {
  return String(value || "").trim().replace(/\s+/g, " ");
}

function submitTrackingVerification(event) {
  event.preventDefault();
  const nameField = $("#trackingCustomerName");
  const mobileField = $("#trackingMobileNumber");
  const customerName = normalizeTrackingName(nameField?.value);
  const mobileNumber = String(mobileField?.value || "").trim();
  if (!customerName) {
    showTrackingMessage(trackingVerifyMessage, "Please enter your full name.");
    nameField?.focus();
    return;
  }
  if (!/^[6-9]\d{9}$/.test(mobileNumber)) {
    showTrackingMessage(trackingVerifyMessage, "Please enter a valid 10-digit mobile number starting with 6, 7, 8, or 9.");
    mobileField?.focus();
    return;
  }

  trackingVerifyButton.disabled = true;
  trackingVerifyButton.textContent = "Searching for orders...";
  showTrackingMessage(trackingVerifyMessage, "Verifying your details...", false);
  trackingApiRequest("trackVerify", { customerName, mobileNumber }).then(result => {
    if (!result || result.ok !== true || !Array.isArray(result.orders)) {
      const message = result?.message || "Your details do not match. Please check your name and mobile number and try again.";
      const displayMessage = /details do not match|match/i.test(message)
        ? "Your details do not match. Please check your name and mobile number and try again."
        : message;
      showTrackingMessage(trackingVerifyMessage, displayMessage);
      return;
    }
    trackingIdentity = { customerName, mobileNumber };
    trackingOrders = result.orders;
    showTrackingOrders();
  }).finally(() => {
    trackingVerifyButton.disabled = false;
    trackingVerifyButton.innerHTML = 'View My Orders <span>→</span>';
  });
}

function showTrackingOrders() {
  if (trackingVerifySection) trackingVerifySection.hidden = true;
  if (trackingOrdersSection) trackingOrdersSection.hidden = false;
  showTrackingMessage(trackingOrdersMessage, `${trackingOrders.length} orders found.`, false);
  renderTrackingOrders();
}

function trackingProductForSku(sku) {
  const value = String(sku || "").trim();
  const base = value.replace(/_(XS|S|M|L|XL|XXL|2XL|3XL|4XL|5XL)$/i, "");
  return products.find(product => String(product.baseSku || "").toLowerCase() === base.toLowerCase())
    || products.find(product => (product.variants || []).some(variant => String(variant.sku || "").toLowerCase() === value.toLowerCase()))
    || null;
}

function trackingItemImages(sku) {
  const product = trackingProductForSku(sku);
  if (!product) return [PHOTO_FALLBACK];
  const images = [product.image, ...(Array.isArray(product.gallery) ? product.gallery : [])]
    .filter(value => typeof value === "string" && value.trim());
  return images.length ? [...new Set(images)] : [PHOTO_FALLBACK];
}

// Customer-facing order tracking uses four simple milestone stages. Older
// internal statuses are grouped into the closest customer-visible milestone.
const trackingProgressStages = ["New", "Order Confirmed", "Shipped", "Delivered"];

function trackingCustomerStatus(status) {
  const normalized = String(status || "").trim().toLowerCase();
  if (normalized === "cancelled") return "Cancelled";
  if (normalized === "new") return "New";
  if (["order received", "order confirmed", "processing", "packed", "shipping"].includes(normalized)) return "Order Confirmed";
  if (["shipped", "out for delivery"].includes(normalized)) return "Shipped";
  if (normalized === "delivered") return "Delivered";
  return "";
}

function trackingDisplayCancelReason(reason) {
  const raw = String(reason || "").trim();
  if (!raw) return "";
  const translations = {
    "\u0a9c\u0ab0\u0ac2\u0ab0 \u0aa8\u0aa5\u0ac0 / \u0ab5\u0abf\u0a9a\u0abe\u0ab0 \u0aac\u0aa6\u0ab2\u0abe\u0aaf\u0acb": "No longer needed / Changed my mind",
    "\u0a96\u0acb\u0a9f\u0ac0 \u0ab8\u0abe\u0a87\u0a9d \u0aaa\u0ab8\u0a82\u0aa6 \u0aa5\u0a88": "Incorrect size selected",
    "\u0a96\u0acb\u0a9f\u0acb \u0aaa\u0acd\u0ab0\u0acb\u0aa1\u0a95\u0acd\u0a9f \u0aaa\u0ab8\u0a82\u0aa6 \u0aa5\u0aaf\u0acb": "Incorrect product selected",
    "\u0ab8\u0ab0\u0aa8\u0abe\u0aae\u0ac1\u0a82 \u0a85\u0aa5\u0ab5\u0abe \u0aae\u0acb\u0aac\u0abe\u0a87\u0ab2 \u0aa8\u0a82\u0aac\u0ab0 \u0a96\u0acb\u0a9f\u0acb \u0a9b\u0ac7": "Incorrect address or mobile number",
    "\u0aa1\u0abf\u0ab2\u0abf\u0ab5\u0ab0\u0ac0\u0aae\u0abe\u0a82 \u0ab5\u0aa7\u0ac1 \u0ab8\u0aae\u0aaf \u0ab2\u0abe\u0a97\u0ac7 \u0a9b\u0ac7": "Delivery is taking too long",
    "\u0aac\u0ac0\u0a9c\u0abe \u0ab8\u0acd\u0a9f\u0acb\u0ab0 \u0aaa\u0ab0\u0aa5\u0ac0 \u0a96\u0ab0\u0ac0\u0aa6\u0ac0 \u0a95\u0ab0\u0ac0": "Purchased from another store",
    "\u0aac\u0ac0\u0a9c\u0ac1\u0a82 \u0a95\u0abe\u0ab0\u0aa3": "Other"
  };
  const separator = " — ";
  const splitAt = raw.indexOf(separator);
  const base = splitAt >= 0 ? raw.slice(0, splitAt) : raw;
  const details = splitAt >= 0 ? raw.slice(splitAt + separator.length) : "";
  return (translations[base] || base) + (details ? separator + details : "");
}

function trackingStatusClass(status) {
  const normalized = String(status || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-");
  if (!normalized) return "status-unavailable";
  return `status-${normalized}`;
}

function renderTrackingProgress(status) {
  const customerStatus = trackingCustomerStatus(status);
  if (customerStatus === "Cancelled") {
    return '<div class="tracking-no-status">This order has been cancelled.</div>';
  }
  if (!customerStatus) {
    return '<div class="tracking-no-status">No status update is available.</div>';
  }
  const currentIndex = trackingProgressStages.indexOf(customerStatus);
  return `<div class="tracking-progress-wrap"><div class="tracking-progress" aria-label="Order progress">${trackingProgressStages.map((stage, index) => {
    const className = index < currentIndex ? "is-complete" : index === currentIndex ? "is-current" : "";
    return `<div class="tracking-progress-step ${className}"><span class="tracking-progress-dot" aria-hidden="true"></span><span>${escapeHtml(stage)}</span></div>`;
  }).join("")}</div></div>`;
}

function trackingOrderAddress(order) {
  return [order.houseBuilding, order.landmark, order.roadArea, order.pincode, order.city, order.state]
    .map(value => String(value || "").trim()).filter(Boolean).join(", ") || "Address not available";
}

function trackingMoney(value) {
  const number = Number(value);
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(Number.isFinite(number) ? number : 0);
}

function renderTrackingOrders() {
  if (!trackingOrdersList) return;
  trackingOrdersList.innerHTML = trackingOrders.map(order => {
    const status = String(order.status || "").trim();
    const statusLower = status.toLowerCase();
    const isDelivered = statusLower === "delivered";
    const customerStatus = trackingCustomerStatus(status);
    const statusText = customerStatus || status || "Status update not available";
    const statusClass = statusText === "Status update not available" ? "status-unavailable" : trackingStatusClass(statusText);
    const awbId = String(order.awbId || "").trim();
    const editable = ["new", "order received", "order confirmed", "processing", "packed"].includes(statusLower) && !awbId;
    const items = Array.isArray(order.items) ? order.items : [];
    const itemMarkup = items.map(item => {
      const images = trackingItemImages(item.sku);
      const priceText = Number(item.unitPrice) > 0 ? `${trackingMoney(item.unitPrice)} × ${Number(item.quantity) || 1} = ${trackingMoney(item.lineTotal || (item.unitPrice * item.quantity))}` : `${Number(item.quantity) || 1} items`;
      return `<article class="tracking-item">
        <img class="tracking-item-photo" src="${escapeHtml(images[0])}" data-images="${escapeHtml(JSON.stringify(images))}" data-image-index="0" alt="${escapeHtml(item.productName || "KAILU CREATION product")}" loading="lazy">
        <div class="tracking-item-details"><h4 class="tracking-item-name">${escapeHtml(item.productName || "Product")}</h4>
          <div class="tracking-item-meta"><span>SKU: ${escapeHtml(item.sku || "—")}</span><span>Color: ${escapeHtml(item.color || "—")}</span><span>Size: ${escapeHtml(item.size || "—")}</span><span>Qty: ${Number(item.quantity) || 1}</span></div>
          <div class="tracking-item-price">${escapeHtml(priceText)}</div></div>
      </article>`;
    }).join("") || '<p class="tracking-no-status">No item details are available for this order.</p>';

    const reviewMarkup = isDelivered
      ? (Number(order.rating) >= 1 && Number(order.rating) <= 5
        ? `<section class="tracking-review-saved"><div class="tracking-review-saved-head"><strong>Your Rating</strong><span class="tracking-review-stars" aria-label="${Number(order.rating)} out of 5 stars">${"★".repeat(Number(order.rating))}${"☆".repeat(5 - Number(order.rating))}</span></div><p>${order.feedback ? escapeHtml(order.feedback) : "No feedback provided."}</p><small>${escapeHtml(order.feedbackDate || "")}</small></section>`
        : `<section class="tracking-review-panel"><h4>Share Your Experience</h4><p>Have you received your order? Rate your experience from 1 to 5 stars.</p><form class="tracking-review-form" data-review-order="${escapeHtml(order.orderId)}">
          <fieldset class="tracking-rating-field"><legend>Select a Rating</legend><div class="tracking-rating-options">
            ${[1,2,3,4,5].map(value => `<label><input type="radio" name="rating" value="${value}" required><span aria-hidden="true">★</span><em>${value}</em></label>`).join("")}
          </div></fieldset>
          <label class="tracking-review-label">Feedback (Optional)<textarea name="feedback" rows="3" maxlength="1000" placeholder="Write your feedback here..."></textarea></label>
          <button class="tracking-primary-button tracking-review-submit" type="submit">Submit Rating & Feedback</button>
          <p class="tracking-review-message" role="status" aria-live="polite"></p>
        </form></section>`)
      : "";

    // Keep customer actions beside the payment information, aligned to the right.
    const orderActionsMarkup = statusLower === "cancelled"
      ? `<div class="tracking-order-actions tracking-order-actions-side tracking-cancelled-actions"><button class="tracking-reorder-button" type="button" data-reorder-order="${escapeHtml(order.orderId)}">↻ Re Order</button></div>`
      : editable
        ? `<div class="tracking-order-actions tracking-order-actions-side"><button class="tracking-edit-button" type="button" data-edit-order="${escapeHtml(order.orderId)}">Edit Order</button><button class="tracking-cancel-button" type="button" data-cancel-order="${escapeHtml(order.orderId)}">Cancel Order</button></div>`
        : "";
    const orderDisabledMarkup = statusLower !== "cancelled" && !editable
      ? `<div class="tracking-disabled-note">${isDelivered ? "This order has been delivered. Edit and Cancel are unavailable." : (awbId || ["shipping", "shipped", "out for delivery"].includes(statusLower)) ? "Shipping has started. Edit and Cancel are unavailable." : "Order changes are unavailable."}</div>`
      : "";
    const cancellationReasonMarkup = statusLower === "cancelled" && order.cancelReason
      ? `<div class="tracking-cancel-reason"><strong>Cancellation Reason:</strong><span>${escapeHtml(trackingDisplayCancelReason(order.cancelReason))}</span></div>`
      : "";

    return `<article class="tracking-order-card" data-order-id="${escapeHtml(order.orderId)}">
      <div class="tracking-order-top"><div><div class="tracking-order-id">${escapeHtml(order.orderId)}</div><div class="tracking-order-date">${escapeHtml(order.orderDate || "Date not available")}</div></div><span class="tracking-status-badge ${statusClass}">${escapeHtml(statusText)}</span></div>
      ${renderTrackingProgress(status)}
      <div class="tracking-order-content">
        <div class="tracking-order-items">${itemMarkup}</div>
        <aside class="tracking-order-side-panel" aria-label="Order details">
          <div class="tracking-order-info">
            <div class="tracking-info-block"><strong>Payment Method</strong><span>${escapeHtml(order.paymentMethod || "—")}</span></div>
            ${awbId ? `<div class="tracking-info-block tracking-awb-block"><strong>AWB ID</strong><div class="tracking-awb-row"><span class="tracking-awb-value">${escapeHtml(awbId)}</span><button class="tracking-awb-copy" type="button" data-copy-awb="${escapeHtml(awbId)}" aria-label="Copy AWB ID" title="Copy AWB ID"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="8" y="8" width="11" height="13" rx="2"></rect><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h3"></path></svg></button></div><a class="tracking-shadowfax-link" href="https://www.shadowfax.in/track" target="_blank" rel="noopener noreferrer">Track on Shadowfax ↗</a></div>` : ""}
          </div>
          ${cancellationReasonMarkup}
          ${reviewMarkup}
          ${orderActionsMarkup}
        </aside>
      </div>
      <div class="tracking-order-total"><span>Order Total</span><strong>${trackingMoney(order.total)}</strong></div>
      ${orderDisabledMarkup}
    </article>`;
  }).join("");
}

function reorderCancelledOrder(orderId) {
  const order = trackingOrders.find(item => String(item.orderId) === String(orderId));
  if (!order || String(order.status || "").trim().toLowerCase() !== "cancelled") {
    showToast("This order is not available for re-order.");
    return;
  }

  const items = Array.isArray(order.items) ? order.items : [];
  if (!items.length) {
    showToast("This order does not contain product details to re-order.");
    return;
  }

  // Resolve and validate every item before changing the cart. A re-order must
  // never partially add products when one of the original variants is missing.
  const requestedItems = [];
  const requestedByVariant = new Map();
  for (const item of items) {
    const product = trackingProductForSku(item.sku);
    if (!product) {
      showToast(`${item.productName || item.sku || "A product"} is no longer available in the catalog.`);
      return;
    }

    const requestedSize = String(item.size || "").trim();
    let variant = (product.variants || []).find(candidate =>
      String(candidate.size || "").trim().toLowerCase() === requestedSize.toLowerCase()
    );
    if (!variant && item.sku) {
      variant = (product.variants || []).find(candidate =>
        String(candidate.sku || "").trim().toLowerCase() === String(item.sku).trim().toLowerCase()
      );
    }
    if (!variant || !String(variant.size || "").trim()) {
      showToast(`${product.name}: the original size is no longer available. Please select a size from the catalog.`);
      return;
    }

    const size = String(variant.size).trim();
    const quantity = Math.max(1, Math.floor(Number(item.quantity) || 1));
    const key = `${product.id}::${size.toLowerCase()}`;
    const previous = requestedByVariant.get(key);
    if (previous) previous.quantity += quantity;
    else requestedByVariant.set(key, { product, size, quantity });
    requestedItems.push({ product, size, quantity });
  }

  // Include units already in the customer's cart when checking live stock.
  for (const entry of requestedByVariant.values()) {
    const available = getVariantInventory(entry.product, entry.size);
    const alreadyInCart = getCartVariantCount(entry.product.id, entry.size);
    if (available <= 0 || alreadyInCart + entry.quantity > available) {
      const remaining = Math.max(0, available - alreadyInCart);
      showToast(available <= 0
        ? `${entry.product.name} / ${entry.size}: Out of Stock.`
        : `Only ${remaining} more unit(s) of ${entry.product.name} in size ${entry.size} are available.`);
      return;
    }
  }

  const nextCart = { ...cart };
  const nextSizes = {};
  Object.entries(cartUnitSizes).forEach(([id, sizes]) => {
    nextSizes[id] = Array.isArray(sizes) ? sizes.slice() : [];
  });
  requestedItems.forEach(({ product, size, quantity }) => {
    const id = String(product.id);
    nextCart[id] = Number(nextCart[id] || 0) + quantity;
    if (!Array.isArray(nextSizes[id])) nextSizes[id] = [];
    for (let unit = 0; unit < quantity; unit += 1) nextSizes[id].push(size);
  });

  cart = nextCart;
  Object.keys(cartUnitSizes).forEach(id => delete cartUnitSizes[id]);
  Object.entries(nextSizes).forEach(([id, sizes]) => { cartUnitSizes[id] = sizes; });
  renderCart();

  // Replace My Orders with Cart in the UI history so browser Back returns to
  // the storefront rather than reopening the cancelled order list.
  const nextHistoryState = {
    ...getKailuHistoryState(),
    kailuApp: true,
    kailuUI: "cart",
    kailuBase: false,
    kailuExitGuard: false
  };
  delete nextHistoryState.kailuOrderId;
  setKailuHistoryState(nextHistoryState);
  hideMyOrdersModal({ fromPopstate: true });
  openCart({ fromHistory: true });
  showToast("Cancelled order items added to your cart. Please review your order and delivery details.");
}

function showOrderEditModal(options = {}) {
  if (!orderEditModal) return;
  if (options.orderId) trackingActiveEditOrderId = String(options.orderId);
  orderEditModal.hidden = false;
  document.body.classList.add("tracking-edit-open");
  if (options.fromHistory !== true) window.setTimeout(() => $("#editCustomerName")?.focus({ preventScroll: true }), 30);
}

function hideOrderEditModal(options = {}) {
  if (!orderEditModal || orderEditModal.hidden) return;
  orderEditModal.hidden = true;
  document.body.classList.remove("tracking-edit-open");
  if (options.fromPopstate !== true && options.skipHistory !== true && getKailuHistoryState().kailuUI === "order-edit") history.back();
}

function openOrderEdit(orderId) {
  const order = trackingOrders.find(item => item.orderId === orderId);
  if (!order) return;
  trackingActiveEditOrderId = orderId;
  const isEditable = ["new", "order received", "order confirmed", "processing", "packed"].includes(String(order.status || "").toLowerCase()) && !String(order.awbId || "").trim();
  if (!isEditable) {
    showToast("This order can no longer be edited.");
    return;
  }
  const itemRows = (order.items || []).map((item, index) => {
    const product = trackingProductForSku(item.sku);
    const variants = Array.isArray(product?.variants) ? product.variants : [];
    const sizes = variants.map(variant => String(variant.size || "").trim()).filter(Boolean);
    if (item.size && !sizes.some(size => size.toUpperCase() === String(item.size).toUpperCase())) sizes.unshift(item.size);
    const options = [...new Set(sizes)].map(size => `<option value="${escapeHtml(size)}" ${String(size).toUpperCase() === String(item.size).toUpperCase() ? "selected" : ""}>${escapeHtml(size)}</option>`).join("");
    return `<div class="tracking-edit-item" data-edit-item="${index}" data-sku="${escapeHtml(item.sku || "")}">
      <div class="tracking-edit-product-name">${escapeHtml(item.productName || item.sku || "Product")}</div>
      <div class="edit-field edit-size-field"><label for="editSize${index}">Size</label><select id="editSize${index}" name="size">${options || `<option value="${escapeHtml(item.size || "")}" selected>${escapeHtml(item.size || "—")}</option>`}</select></div>
      <div class="edit-field edit-qty-field"><label for="editQty${index}">Qty</label><input id="editQty${index}" name="quantity" type="number" min="1" max="20" step="1" value="${Number(item.quantity) || 1}" required></div>
    </div>`;
  }).join("");

  orderEditContent.innerHTML = `<p class="tracking-edit-help">Changing the name or mobile number will update the customer details across all their orders. Prices and pincode will be revalidated on the server.</p>
    <form id="trackingOrderEditForm" class="tracking-edit-form" novalidate>
      <div class="edit-field"><label for="editCustomerName">Customer Name</label><input id="editCustomerName" name="customerName" type="text" maxlength="100" value="${escapeHtml(order.customerName || "")}" required></div>
      <div class="edit-field"><label for="editMobileNumber">Mobile Number</label><input id="editMobileNumber" name="mobileNumber" type="tel" inputmode="numeric" maxlength="10" pattern="[6-9][0-9]{9}" value="${escapeHtml(order.mobileNumber || "")}" required></div>
      <div class="edit-field full"><label for="editHouseBuilding">House No. / Building</label><input id="editHouseBuilding" name="houseBuilding" type="text" value="${escapeHtml(order.houseBuilding || "")}" required></div>
      <div class="edit-field full"><label for="editLandmark">Landmark</label><input id="editLandmark" name="landmark" type="text" value="${escapeHtml(order.landmark || "")}"></div>
      <div class="edit-field full"><label for="editRoadArea">Road / Area / Colony</label><input id="editRoadArea" name="roadArea" type="text" value="${escapeHtml(order.roadArea || "")}" required></div>
      <div class="edit-field"><label for="editPincode">Pincode</label><input id="editPincode" name="pincode" type="text" inputmode="numeric" maxlength="6" pattern="[0-9]{6}" value="${escapeHtml(order.pincode || "")}" required></div>
      <div class="edit-field"><label for="editCity">City</label><input id="editCity" name="city" type="text" value="${escapeHtml(order.city || "")}" readonly></div>
      <div class="edit-field"><label for="editState">State</label><input id="editState" name="state" type="text" value="${escapeHtml(order.state || "")}" readonly></div>
      <h3 class="tracking-edit-items-heading">Products and Sizes</h3>${itemRows}
      <button id="saveOrderEdit" class="tracking-primary-button tracking-edit-submit" type="submit">Save Changes</button>
      <p id="orderEditMessage" class="tracking-feedback" role="status" aria-live="polite"></p>
    </form>`;
  // Bind directly to the newly-created form. This avoids relying only on a
  // delegated submit listener for dynamically inserted modal content.
  const editForm = $("#trackingOrderEditForm");
  const editSaveButton = $("#saveOrderEdit");
  if (editForm) editForm.addEventListener("submit", saveOrderEdit);
  if (editSaveButton && editForm) {
    editSaveButton.addEventListener("click", () => {
      window.setTimeout(() => {
        if (editForm.dataset.kcSubmitting !== "1") {
          showTrackingMessage($("#orderEditMessage"), "The Save button was clicked, but form submission did not start. Refresh the page and try again.");
        }
      }, 0);
    });
  }
  pushKailuUiHistory("order-edit", { kailuOrderId: orderId });
  showOrderEditModal({ orderId });
}

async function saveOrderEdit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  if (!form || form.dataset.kcSubmitting === "1") return;
  form.dataset.kcSubmitting = "1";

  const messageElement = $("#orderEditMessage");
  const saveButton = $("#saveOrderEdit");
  const originalButtonText = "Save Changes";
  const resetButton = () => {
    if (saveButton && saveButton.isConnected) {
      saveButton.disabled = false;
      saveButton.textContent = originalButtonText;
    }
    if (form && form.isConnected) delete form.dataset.kcSubmitting;
  };

  try {
    showTrackingMessage(messageElement, "Checking your details...", false);
    const formValue = name => form.elements[name]?.value ?? "";
    const customerName = normalizeTrackingName(formValue("customerName"));
    const mobileNumber = String(formValue("mobileNumber")).trim();
    const pincode = String(formValue("pincode")).trim();
    const pin = PINCODE_DATA[pincode];

    if (!customerName || !/^[6-9]\d{9}$/.test(mobileNumber)) {
      showTrackingMessage(messageElement, "Please enter a valid name and 10-digit mobile number.");
      return;
    }
    if (!pin || pin.cod !== true) {
      showTrackingMessage(messageElement, "This pincode is invalid or Cash on Delivery is unavailable.");
      $("#editPincode")?.focus();
      return;
    }

    const items = [...form.querySelectorAll(".tracking-edit-item")].map(row => ({
      sku: row.dataset.sku || "",
      size: row.querySelector('[name="size"]')?.value || "",
      quantity: Number(row.querySelector('[name="quantity"]')?.value)
    }));
    if (!items.length || items.some(item => !item.sku || !item.size || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 20)) {
      showTrackingMessage(messageElement, "Please select a valid size and quantity for each item.");
      return;
    }

    if (saveButton) {
      saveButton.disabled = true;
      saveButton.textContent = "Saving...";
    }
    showTrackingMessage(messageElement, "Your edit request is being sent to Google Sheets. Please wait...", false);

    const result = await trackingApiRequest("editOrder", {
      ...trackingIdentity,
      orderId: trackingActiveEditOrderId,
      newCustomerName: customerName,
      newMobileNumber: mobileNumber,
      houseBuilding: String(formValue("houseBuilding")).trim(),
      landmark: String(formValue("landmark")).trim(),
      roadArea: String(formValue("roadArea")).trim(),
      pincode,
      items: JSON.stringify(items)
    });

    if (!result?.ok) {
      throw new Error(result?.message || "The order could not be updated. Please try again.");
    }

    // The backend has confirmed the write. Refresh the verified customer's
    // order list; a refresh failure must not misreport the saved edit as failed.
    trackingIdentity = { customerName, mobileNumber };
    showTrackingMessage(messageElement, "The order was saved to Google Sheets. Refreshing your order list...", false);
    const refreshed = await trackingApiRequest("getOrders", trackingIdentity);
    if (refreshed?.ok && Array.isArray(refreshed.orders)) {
      trackingOrders = refreshed.orders;
      renderTrackingOrders();
    }
    hideOrderEditModal();
    showToast(refreshed?.ok
      ? "Order details updated successfully."
      : "The order was saved. Reopen My Orders to view the updated details.");
  } catch (error) {
    console.error("KAILU edit order failed:", error);
    const message = error && error.message ? String(error.message) : "An unexpected error occurred.";
    showTrackingMessage(messageElement, `The order could not be saved: ${message}`);
  } finally {
    resetButton();
  }
}

function openCancelConfirmation(orderId) {
  const order = trackingOrders.find(item => item.orderId === orderId);
  const allowed = order && ["new", "order received", "order confirmed", "processing", "packed"].includes(String(order.status || "").toLowerCase()) && !String(order.awbId || "").trim();
  if (!allowed) {
    showToast("Orders cannot be cancelled after shipping has started.");
    return;
  }
  trackingCancelOrderId = orderId;
  if (cancelOrderReason) cancelOrderReason.value = "";
  showTrackingMessage(cancelOrderMessage, "", false);
  orderCancelConfirm.hidden = false;
  document.body.classList.add("tracking-confirm-open");
  cancelOrderReason?.focus({ preventScroll: true });
}

function closeCancelConfirmation() {
  if (!orderCancelConfirm) return;
  orderCancelConfirm.hidden = true;
  document.body.classList.remove("tracking-confirm-open");
  trackingCancelOrderId = "";
  if (cancelOrderReason) cancelOrderReason.value = "";
  showTrackingMessage(cancelOrderMessage, "", false);
}

async function confirmOrderCancellation() {
  if (!trackingIdentity || !trackingCancelOrderId) return;
  const reason = String(cancelOrderReason?.value || "").trim();
  if (!reason) {
    showTrackingMessage(cancelOrderMessage, "Please enter a cancellation reason.");
    cancelOrderReason?.focus();
    return;
  }
  if (reason.length > 500) {
    showTrackingMessage(cancelOrderMessage, "The cancellation reason must be 500 characters or fewer.");
    cancelOrderReason?.focus();
    return;
  }

  confirmCancelOrderButton.disabled = true;
  confirmCancelOrderButton.textContent = "Cancelling...";
  showTrackingMessage(cancelOrderMessage, "Your request is being saved...", false);
  try {
    const result = await trackingApiRequest("cancelOrder", {
      ...trackingIdentity,
      orderId: trackingCancelOrderId,
      // Send the free-text reason under the current and compatibility field
      // names. The current Apps Script reads cancelReason; the aliases make
      // mixed/older integrations easier to diagnose during deployment.
      cancelReason: reason,
      cancellationReason: reason,
      reason: reason,
      cancelReasonDetails: reason
    });
    if (!result?.ok) {
      const serverMessage = String(result?.message || "");
      // This Gujarati message comes from the old deployed Apps Script, which
      // still expects a dropdown option. A local website ZIP cannot update the
      // deployed Web App, so give a precise deployment instruction instead.
      const oldDropdownValidation = /કૃપા કરીને.*(?:ઓર્ડર|રદ|કારણ).*પસંદ|please select.*(?:cancellation|reason)/i.test(serverMessage);
      const displayMessage = oldDropdownValidation
        ? "Google Apps Script is still using the old dropdown validation. Update Code.gs with this ZIP and deploy a NEW Web App version (Manage deployments → Edit → New version). Then reload My Orders and try again."
        : (serverMessage || "The order could not be cancelled.");
      showTrackingMessage(cancelOrderMessage, displayMessage);
      return;
    }
    const refreshed = await trackingApiRequest("getOrders", trackingIdentity);
    if (refreshed?.ok && Array.isArray(refreshed.orders)) trackingOrders = refreshed.orders;
    renderTrackingOrders();
    closeCancelConfirmation();
    showToast("Your order has been cancelled successfully.");
  } catch (error) {
    console.error("KAILU cancel order failed:", error);
    showTrackingMessage(cancelOrderMessage, error?.message || "The order could not be cancelled. Please try again.");
  } finally {
    confirmCancelOrderButton.disabled = false;
    confirmCancelOrderButton.textContent = "Yes, Cancel Order";
  }
}

async function submitOrderFeedback(event) {
  const form = event.target;
  if (!(form instanceof HTMLFormElement) || !form.matches(".tracking-review-form")) return;
  event.preventDefault();
  if (!trackingIdentity) return;

  const orderId = String(form.dataset.reviewOrder || "");
  const rating = Number(form.querySelector('input[name="rating"]:checked')?.value || 0);
  const feedback = String(form.querySelector('textarea[name="feedback"]')?.value || "").trim();
  const message = form.querySelector(".tracking-review-message");
  const button = form.querySelector('button[type="submit"]');
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    showTrackingMessage(message, "Please select a rating from 1 to 5 stars.");
    return;
  }
  if (feedback.length > 1000) {
    showTrackingMessage(message, "Feedback must be 1,000 characters or fewer.");
    return;
  }

  if (button) {
    button.disabled = true;
    button.textContent = "Submitting...";
  }
  showTrackingMessage(message, "Your rating is being saved...", false);
  try {
    const result = await trackingApiRequest("submitFeedback", {
      ...trackingIdentity,
      orderId,
      rating: String(rating),
      feedback
    });
    if (!result?.ok) throw new Error(result?.message || "The rating could not be saved.");
    const refreshed = await trackingApiRequest("getOrders", trackingIdentity);
    if (refreshed?.ok && Array.isArray(refreshed.orders)) {
      trackingOrders = refreshed.orders;
      renderTrackingOrders();
    } else {
      showTrackingMessage(message, "Your rating was saved. Reopen the order list to view the update.", false);
    }
    showToast("Thank you for your rating and feedback!");
  } catch (error) {
    console.error("KAILU order feedback failed:", error);
    showTrackingMessage(message, error?.message || "The rating could not be saved. Please try again.");
    if (button) {
      button.disabled = false;
      button.textContent = "Submit Rating & Feedback";
    }
  }
}

if (myOrdersShortcut) {
  // Mark the primary handler so the post-script compatibility bridge in
  // index.html can avoid attaching a duplicate listener.
  myOrdersShortcut.dataset.kailuTrackingBound = "true";
  myOrdersShortcut.addEventListener("click", openMyOrders);
}
if (closeMyOrdersButton) closeMyOrdersButton.addEventListener("click", closeMyOrders);
if (myOrdersModal) myOrdersModal.addEventListener("click", event => {
  const target = event.target instanceof Element ? event.target : event.target?.parentElement;
  if (target?.closest("[data-close-my-orders]")) closeMyOrders();
});
if (trackingVerifyForm) trackingVerifyForm.addEventListener("submit", submitTrackingVerification);
if (trackingChangeCustomer) trackingChangeCustomer.addEventListener("click", () => {
  trackingOrdersSection.hidden = true;
  trackingVerifySection.hidden = false;
  trackingIdentity = null;
  trackingOrders = [];
  trackingOrdersList.innerHTML = "";
  showTrackingMessage(trackingVerifyMessage, "");
  $("#trackingCustomerName")?.focus({ preventScroll: true });
});
async function copyTrackingAwb(button) {
  const awbId = String(button?.dataset.copyAwb || "").trim();
  if (!awbId) return;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(awbId);
    } else {
      const field = document.createElement("textarea");
      field.value = awbId;
      field.setAttribute("readonly", "");
      field.style.position = "fixed";
      field.style.opacity = "0";
      document.body.appendChild(field);
      field.select();
      const copied = document.execCommand("copy");
      field.remove();
      if (!copied) throw new Error("Clipboard copy failed");
    }
    showToast("AWB ID copied successfully.");
  } catch (error) {
    window.prompt("Copy this AWB ID:", awbId);
  }
}

if (trackingOrdersList) {
  trackingOrdersList.addEventListener("submit", submitOrderFeedback);
  trackingOrdersList.addEventListener("click", event => {
    const target = event.target instanceof Element ? event.target : event.target?.parentElement;
    const editButton = target?.closest("[data-edit-order]");
    const cancelButton = target?.closest("[data-cancel-order]");
    const reorderButton = target?.closest("[data-reorder-order]");
    const copyAwbButton = target?.closest("[data-copy-awb]");
    if (editButton) openOrderEdit(editButton.dataset.editOrder);
    if (cancelButton) openCancelConfirmation(cancelButton.dataset.cancelOrder);
    if (reorderButton) reorderCancelledOrder(reorderButton.dataset.reorderOrder);
    if (copyAwbButton) copyTrackingAwb(copyAwbButton);
  });
  trackingOrdersList.addEventListener("error", event => {
    const image = event.target;
    if (!(image instanceof HTMLImageElement) || !image.classList.contains("tracking-item-photo")) return;
    let images = [];
    try { images = JSON.parse(image.dataset.images || "[]"); } catch (_) {}
    const nextIndex = Number(image.dataset.imageIndex || 0) + 1;
    if (nextIndex < images.length) {
      image.dataset.imageIndex = String(nextIndex);
      image.src = images[nextIndex];
    } else if (image.src !== PHOTO_FALLBACK) {
      image.dataset.imageIndex = String(images.length);
      image.src = PHOTO_FALLBACK;
    }
  }, true);
}
if (closeOrderEditButton) closeOrderEditButton.addEventListener("click", () => hideOrderEditModal());
if (orderEditModal) orderEditModal.addEventListener("click", event => {
  const target = event.target instanceof Element ? event.target : event.target?.parentElement;
  if (target?.closest("[data-close-order-edit]")) hideOrderEditModal();
});
if (orderEditContent) {
  orderEditContent.addEventListener("input", event => {
    if (event.target?.id === "editPincode") {
      event.target.value = event.target.value.replace(/\D/g, "").slice(0, 6);
      const pin = PINCODE_DATA[event.target.value];
      $("#editCity").value = pin?.district || "";
      $("#editState").value = pin?.state || "";
    }
  });
}
if (cancelOrderReason) cancelOrderReason.addEventListener("input", () => {
  showTrackingMessage(cancelOrderMessage, "", false);
});
if (confirmCancelOrderButton) confirmCancelOrderButton.addEventListener("click", confirmOrderCancellation);
if (keepOrderButton) keepOrderButton.addEventListener("click", closeCancelConfirmation);
if (orderCancelConfirm) orderCancelConfirm.addEventListener("click", event => {
  if (event.target === orderCancelConfirm) closeCancelConfirmation();
});
if (closeMyOrdersButton && trackingVerifyMessage) {
  document.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      if (orderCancelConfirm && !orderCancelConfirm.hidden) closeCancelConfirmation();
      else if (orderEditModal && !orderEditModal.hidden) hideOrderEditModal();
      else if (myOrdersModal && !myOrdersModal.hidden) closeMyOrders();
    }
  });
}
