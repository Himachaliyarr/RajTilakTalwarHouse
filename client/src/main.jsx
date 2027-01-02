import { createRoot } from "react-dom/client";
import { useState } from "react";
import { api, el, set, click, open, close, money, toast } from "./ui";
import { image } from "./product-image";
import { checkout, resumeCheckout } from "./checkout";

const catalog = createRoot(el("catalog")),
  bag = createRoot(el("cart-items-list"));
const search = el("store-search-input"),
  panel = el("search-bar-panel"),
  searchToggle = el("search-toggle-btn"),
  menu = el("mobile-menu-panel");
const all = (s) => [...document.querySelectorAll(s)];
function read(key) {
  try {
    const list = JSON.parse(localStorage.getItem(key));
    if (Array.isArray(list)) return list;
  } catch {}
  return [];
}
function save(key, list) {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {
    toast("Browser storage unavailable");
  }
}
let products = [],
  cart = [],
  saved = new Set(read("rtth-wishlist")),
  filter = "",
  preview;
function change(p, qty) {
  cart = cart.filter((i) => i.id !== p.id);
  if (qty > 0) cart.push({ ...p, qty: Math.min(qty, 9999) });
  cart.sort((a, b) => a.title.localeCompare(b.title));
  save(
    "rtth-cart",
    cart.map(({ id, qty }) => ({ id, qty })),
  );
  renderBag();
}
function add(p) {
  if (!p || p.available === false) return toast("This product is unavailable.");
  change(p, (cart.find((i) => i.id === p.id)?.qty || 0) + 1);
  set("added-title", p.title);
  open("cart-choice");
}
function renderBag() {
  const count = cart.reduce((s, i) => s + i.qty, 0);
  set("cart-count-badge", count);
  set("cart-total-qty", count);
  set(
    "cart-drawer-subtitle",
    count + " item" + (count === 1 ? "" : "s") + " selected",
  );
  set("cart-subtotal", money(cart.reduce((s, i) => s + i.price * i.qty, 0)));
  el("cart-empty-state").hidden = !!count;
  el("cart-drawer-footer").hidden = el("cart-items-list").hidden = !count;
  bag.render(
    cart.map((p) => (
      <li
        key={p.id}
        className="flex gap-3 p-3 border border-elegant-gold/50 bg-light-surface rounded-md"
      >
        <img
          className="w-20 h-20 object-cover rounded-sm"
          src={image(p)}
          alt={p.alt}
        />
        <div className="flex-1">
          <strong>{p.title}</strong>
          <p>{money(p.price * p.qty)}</p>
          <div className="flex items-center gap-3 mt-2">
            <button
              className="border w-8 h-8"
              aria-label="Decrease quantity"
              onClick={() => change(p, p.qty - 1)}
            >
              −
            </button>
            {p.qty}
            <button
              className="border w-8 h-8"
              aria-label="Increase quantity"
              onClick={() => change(p, p.qty + 1)}
            >
              +
            </button>
            <button
              aria-label="Remove item"
              className="text-error ml-auto"
              onClick={() => change(p, 0)}
            >
              <svg className="icon text-xl" aria-hidden="true">
                <use href="#icon-delete" />
              </svg>
            </button>
          </div>
        </div>
      </li>
    )),
  );
}
function dimensions(p) {
  return [
    p.lengthInches && "Length " + p.lengthInches + " inch",
    p.bladeThicknessMm && "Blade thickness " + p.bladeThicknessMm + " mm",
  ]
    .filter(Boolean)
    .join(" · ");
}
function view(p) {
  preview = p;
  el("qv-img").src = image(p, true);
  el("qv-img").alt = p.alt;
  set("qv-title", p.title);
  set("qv-price", money(p.price));
  set("qv-dimensions", dimensions(p));
  set("qv-desc", p.description);
  el("qv-add-cart").disabled = p.available === false;
  set("qv-add-cart", p.available === false ? "Unavailable" : "Add to Cart");
  open("quick-view-modal");
}
function like(p) {
  if (saved.has(p.id)) saved.delete(p.id);
  else saved.add(p.id);
  save("rtth-wishlist", [...saved]);
  toast(saved.has(p.id) ? "Saved to wishlist" : "Removed from wishlist");
  renderProducts();
}
function Product({ p, liked }) {
  return (
    <article className="group bg-light-surface border border-elegant-gold/50 border-t-2 border-t-elegant-gold rounded-md overflow-hidden flex flex-col justify-between h-full hover:shadow-md transition-shadow duration-surface-enter">
      <div className="relative aspect-[16/10] bg-light-surface-container overflow-hidden">
        <button
          className="absolute inset-0 w-full h-full"
          onClick={() => view(p)}
        >
          <img
            src={image(p)}
            loading="lazy"
            decoding="async"
            alt={p.alt}
            className="w-full h-full object-cover transition-transform duration-image-zoom ease-image-zoom group-hover:scale-105"
          />
        </button>
        <button
          aria-label={liked ? "Remove from wishlist" : "Save to wishlist"}
          aria-pressed={liked}
          onClick={() => like(p)}
          className="wishlist-toggle absolute top-3 right-3 w-8 h-8 rounded-full bg-light-surface-container-low/95 border border-light-outline-variant flex items-center justify-center text-light-primary hover:text-light-secondary transition-colors"
        >
          <svg className="icon text-title-md" aria-hidden="true">
            <use href="#icon-favorite" />
          </svg>
        </button>
      </div>
      <div className="p-gutter-md flex flex-col justify-between gap-gutter-md flex-1">
        <div className="flex flex-col gap-1">
          <span className="font-label text-label-sm text-light-secondary uppercase">
            {p.category}
          </span>
          <h3 className="font-title text-title-md text-light-primary text-balance">
            {p.title}
          </h3>
          <p className="font-title text-title-md text-light-primary tabular-nums">
            {money(p.price)}
          </p>
          {dimensions(p) && (
            <p className="font-label text-label-md text-light-primary tabular-nums">
              {dimensions(p)}
            </p>
          )}
          <p className="font-body text-body-sm text-light-on-surface-variant text-pretty">
            {p.summary}
          </p>
        </div>
        <div className="flex items-center gap-gutter-sm pt-gutter-sm border-t border-light-outline-variant">
          <button
            onClick={() => view(p)}
            className="quick-view-btn flex-1 py-2 rounded-sm border border-light-outline-variant text-light-primary font-label text-label-md hover:bg-light-surface-container transition-colors"
          >
            Quick View
          </button>
          <button
            disabled={p.available === false}
            onClick={() => add(p)}
            className="add-to-cart-btn flex-1 py-2 rounded-sm bg-light-primary text-light-on-primary font-label text-label-md hover:bg-light-primary-container transition-colors"
          >
            {p.available === false ? "Unavailable" : "Add to Cart"}
          </button>
        </div>
      </div>
    </article>
  );
}
const collections = all("#collections article");
function renderProducts() {
  const terms = search.value
    .trim()
    .toLowerCase()
    .replace(/swords?/g, "talwar")
    .split(/\s+/);
  const visible = products.filter((p) => {
    const index = [
      p.title,
      p.category,
      p.summary,
      dimensions(p),
      p.description,
      p.alt,
      p.id === "DSC08624" ? "Japanese Katana" : "",
    ]
      .join(" ")
      .toLowerCase();
    return (
      terms.every((t) => index.includes(t)) &&
      (!filter ||
        (filter === "Wishlist"
          ? saved.has(p.id)
          : filter === "Japanese Katana"
            ? p.id === "DSC08624" || p.category === filter
            : filter.startsWith(p.category) || p.title.includes(filter)))
    );
  });
  catalog.render(
    <>
      {(filter || search.value) && (
        <div className="mb-5 flex justify-between gap-3">
          <strong className="min-w-0 truncate">
            {filter || `Search “${search.value.trim()}”`} ({visible.length})
          </strong>
          <button className="shrink-0 underline" onClick={() => browse("")}>
            View all products
          </button>
        </div>
      )}
      {!visible.length && (
        <p>
          {filter === "Wishlist"
            ? "Use the heart on a product to save it here."
            : "No matching products found."}
        </p>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-gutter-lg items-stretch">
        {visible.map((p) => (
          <Product key={p.id} p={p} liked={saved.has(p.id)} />
        ))}
      </div>
    </>,
  );
}
function browse(name) {
  close();
  menu.hidden = true;
  collapseSearch();
  search.value = "";
  filter = name;
  renderProducts();
  el("products").scrollIntoView();
}
collections.forEach((card) => {
  const name = card.querySelector("h3").textContent.trim();
  card.tabIndex = 0;
  card.setAttribute("role", "button");
  card.onclick = () => browse(name);
  card.onkeydown = (e) => {
    if (["Enter", " "].includes(e.key)) {
      e.preventDefault();
      card.click();
    }
  };
  const link = all("footer a").find((a) => a.textContent.trim() === name);
  if (link)
    link.onclick = (e) => {
      e.preventDefault();
      browse(name);
    };
});
all('a[href="#products"]').forEach((a) => (a.onclick = () => browse("")));
click("mobile-menu-btn", () => {
  collapseSearch();
  menu.hidden = !menu.hidden;
});
menu.onclick = () => (menu.hidden = true);
function collapseSearch() {
  searchToggle.setAttribute("aria-expanded", "false");
}
searchToggle.onclick = () => {
  menu.hidden = true;
  searchToggle.setAttribute("aria-expanded", "true");
  search.focus({ preventScroll: true });
};
// Keep the results in place when a shopper moves from the field to a product.
panel.addEventListener("focusout", (event) => {
  if (!panel.contains(event.relatedTarget)) collapseSearch();
});
panel.addEventListener("pointerdown", (event) => {
  if (event.target.closest("button")) event.preventDefault();
});
document.addEventListener("pointerdown", (event) => {
  if (
    !panel.contains(event.target) &&
    searchToggle.getAttribute("aria-expanded") === "true"
  )
    collapseSearch();
});
search.onkeydown = (event) => {
  if (event.key === "Enter" && !event.isComposing) search.blur();
};
search.oninput = () => {
  filter = "";
  renderProducts();
  el("products").scrollIntoView({ behavior: "instant" });
};
click("search-close-btn", () => {
  searchToggle.focus({ preventScroll: true });
  collapseSearch();
  search.value = "";
  renderProducts();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    menu.hidden = true;
    if (searchToggle.getAttribute("aria-expanded") === "true") {
      e.preventDefault();
      el("search-close-btn").click();
    }
  }
});
for (const id of [
  "qv-close",
  "cart-choice-close",
  "cart-close-btn",
  "success-done-btn",
  "checkout-close-btn",
  "orders-close",
])
  click(id, close);
for (const id of ["header-cart-btn"]) click(id, () => open("cart-drawer"));
click("view-bag", () => {
  close();
  checkout(cart, () => el("cart-clear-btn").click());
});
click("qv-add-cart", () => add(preview));
click("cart-clear-btn", () => {
  cart = [];
  save("rtth-cart", []);
  renderBag();
});
click("cart-checkout-btn", () =>
  checkout(cart, () => el("cart-clear-btn").click()),
);
click("show-wishlist", () => browse("Wishlist"));
all('a[href="#orders"]').forEach(
  (a) =>
    (a.onclick = (e) => {
      e.preventDefault();
      open("orders");
    }),
);
function Lookup() {
  const [result, update] = useState(null);
  async function submit(e) {
    e.preventDefault();
    update("Checking your order…");
    try {
      const o = await api(
        "orders/lookup",
        Object.fromEntries(new FormData(e.target)),
      );
      update(
        <div
          id="orders-lookup-result"
          className="bg-light-surface-container p-4 rounded-md"
        >
          <strong>
            {o.id} · {o.status}
          </strong>
          {o.items.map((i) => (
            <p key={i.title}>
              {i.qty} × {i.title}
            </p>
          ))}
          <p>
            Total {money(o.total)} · Paid {money(o.paidNow)}
          </p>
          <strong>Due on delivery {money(o.codDue)}</strong>
        </div>,
      );
    } catch (e) {
      update(e.message);
    }
  }
  return (
    <form id="orders-lookup-form" onSubmit={submit} className="grid gap-3">
      <input
        required
        aria-label="Order ID"
        placeholder="Order ID"
        id="orders-lookup-id"
        name="id"
      />
      <input
        required
        aria-label="Checkout mobile number"
        type="tel"
        pattern="[0-9]{10}"
        placeholder="Checkout mobile number"
        id="orders-lookup-phone"
        name="phone"
      />
      <button className="primary">Check order status</button>
      <div role="status">{result}</div>
    </form>
  );
}
createRoot(el("lookup")).render(<Lookup />);
async function load(background = false) {
  el("catalog").setAttribute("aria-busy", "true");
  try {
    const latest = await api("products");
    if (background && JSON.stringify(latest) === JSON.stringify(products))
      return;
    products = latest;
    const stored = read("rtth-cart");
    cart = stored.flatMap((i) => {
      const p = products.find((p) => p.id === i?.id && p.available !== false);
      return p && Number.isInteger(i.qty) && i.qty > 0
        ? [{ ...p, qty: i.qty }]
        : [];
    });
    if (cart.length !== stored.length) {
      save(
        "rtth-cart",
        cart.map(({ id, qty }) => ({ id, qty })),
      );
      toast("Unavailable products removed from your bag.");
    }
    if (preview && !el("quick-view-modal").hidden) {
      const updated = products.find((p) => p.id === preview.id);
      if (updated) view(updated);
      else close();
    }
    renderBag();
    renderProducts();
  } catch {
    if (background) return;
    catalog.render(
      <button className="primary" onClick={() => load()}>
        Couldn’t load products. Retry
      </button>,
    );
  } finally {
    el("catalog").setAttribute("aria-busy", "false");
  }
}
void load().then(() =>
  resumeCheckout(cart, () => el("cart-clear-btn").click()),
);
if ("BroadcastChannel" in window) {
  const channel = new BroadcastChannel("rtth-catalog");
  channel.onmessage = () => {
    if (el("checkout-modal").hidden) load(true);
  };
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && el("checkout-modal").hidden) load(true);
});
import store from "./store.json";
for (const [i, key] of ["phone", "email", "address"].entries()) {
  const value = store[key];
  if (!value) continue;
  const contact = document.querySelector(`[data-contact="${key}"]`);
  const node = document.createElement(i === 2 ? "span" : "a");
  node.textContent = value;
  if (i < 2)
    node.href = i === 0 ? "tel:" + value.replace(/\s/g, "") : "mailto:" + value;
  if (i < 2) node.className = "hover:text-royal-saffron transition-colors";
  contact.replaceChildren(key[0].toUpperCase() + key.slice(1) + ": ", node);
  contact.hidden = false;
}
for (const item of all("footer span[aria-disabled]")) {
  const social = item.dataset.social;
  const href = store.links[social || item.textContent.trim()];
  if (!href || !/^(https:\/\/|\/[^/])/.test(href)) continue;
  const link = document.createElement("a");
  link.href = href;
  if (social) {
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.setAttribute("aria-label", social);
  }
  link.className = item.className;
  link.append(...item.childNodes);
  item.replaceWith(link);
}
