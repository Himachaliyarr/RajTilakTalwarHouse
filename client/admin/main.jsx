import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Package,
  ClipboardList,
  LogOut,
  ArrowUpRight,
  Search,
  Plus,
  X,
  Trash2,
  Pencil,
  Eye,
  EyeOff,
  ArrowRight,
  RefreshCw,
  Camera,
  Check,
  ChevronRight,
  ChevronLeft,
  LockKeyhole,
  ShoppingBag,
} from "lucide-react";
import { image } from "../src/product-image";

const money = (value) => "₹" + value.toLocaleString("en-IN");
const date = (d) =>
  new Date(d).toLocaleString("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  });
async function request(path, method = "GET", body, revision) {
  const response = await fetch("/api/" + path, {
    method,
    headers: {
      "X-Admin-Request": "1",
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(revision ? { "If-Match": revision } : {}),
    },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  if (response.status === 204) return;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && path !== "admin/login")
      window.dispatchEvent(new Event("expired"));
    throw Error(data.error || "Could not complete the request. Try again.");
  }
  return data;
}
function Brand() {
  return (
    <div className="brand">
      <img src="/crest.svg" alt="" width="44" height="44" />
      <div>
        Raj Tilak<small>Talwar House</small>
      </div>
    </div>
  );
}
function Login({ onLogin, notice }) {
  const [visible, show] = useState(false),
    [error, setError] = useState(notice),
    [waiting, wait] = useState(false);
  async function submit(e) {
    e.preventDefault();
    wait(true);
    setError("");
    try {
      await request("admin/login", "POST", {
        password: e.target.password.value,
      });
      onLogin();
    } catch (e) {
      setError(e.message);
    } finally {
      wait(false);
    }
  }
  return (
    <main className="signin">
      <div className="loginPanel">
        <div className="portrait">
          <Brand />
          <div className="ornament" aria-hidden="true">
            ◆
          </div>
        </div>
        <form onSubmit={submit}>
          <div className="eyebrow">
            <LockKeyhole /> Store admin
          </div>
          <h1>Sign in</h1>
          <p className="muted">Manage products and view customer orders.</p>
          <label htmlFor="password">Admin password</label>
          <div className="inputIcon">
            <input
              id="password"
              name="password"
              autoComplete="current-password"
              required
              type={visible ? "text" : "password"}
            />
            <button
              type="button"
              className="icon"
              aria-label={visible ? "Hide password" : "Show password"}
              onClick={() => show(!visible)}
            >
              {visible ? <EyeOff /> : <Eye />}
            </button>
          </div>
          {error && <p role="alert">{error}</p>}
          <button className="primary" disabled={waiting}>
            {waiting ? "Signing in…" : "Sign in"}
            <ArrowRight />
          </button>
          <a href="/">
            Back to store <ArrowUpRight />
          </a>
        </form>
      </div>
    </main>
  );
}
function Dialog({ title, children, close, busy, compact = false }) {
  const ref = useRef();
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      className={compact ? "confirm" : ""}
      ref={ref}
      aria-labelledby="dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <div className="dialogTitle">
        <h2 id="dialog-title">{title}</h2>
        <button
          className="icon"
          aria-label="Close"
          disabled={busy}
          onClick={close}
        >
          <X />
        </button>
      </div>
      {children}
    </dialog>
  );
}
function Switch({ active, onChange, label, busy }) {
  return (
    <button
      type="button"
      className="stock"
      role="switch"
      aria-checked={active}
      aria-label={label}
      disabled={busy}
      onClick={onChange}
    >
      <span />
      {active ? "Available" : "Unavailable"}
    </button>
  );
}
function Editor({ product, categories, save, close, busy, error }) {
  const [photo, setPhoto] = useState(),
    [photoError, setPhotoError] = useState(""),
    [reading, setReading] = useState(false);
  const [available, setAvailable] = useState(product.available !== false);
  const editing = !!product.id;
  const src = photo || (editing ? image(product, true) : null);
  function upload(e) {
    const file = e.target.files[0];
    if (!file) return;
    e.target.value = "";
    setPhotoError("");
    setPhoto();
    if (
      !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
      file.size > 8388608
    )
      return setPhotoError("Choose a JPG, PNG or WebP image up to 8 MB.");
    const reader = new FileReader();
    reader.onload = () => setPhoto(reader.result);
    reader.onerror = () => setPhotoError("Unable to read this file.");
    reader.onloadend = () => setReading(false);
    setReading(true);
    reader.readAsDataURL(file);
  }
  function submit(e) {
    e.preventDefault();
    if (!src) return setPhotoError("Choose a product photo.");
    const fields = Object.fromEntries(new FormData(e.currentTarget));
    save({
      ...fields,
      alt: fields.alt.trim() || fields.title,
      available,
      photo,
      price: Number(fields.price),
    });
  }
  return (
    <Dialog
      title={editing ? "Edit product" : "Add product"}
      close={close}
      busy={busy}
    >
      <form onSubmit={submit}>
        <div className="fields">
          <div className="uploader">
            {src ? (
              <img src={src} alt="Product preview" />
            ) : (
              <div className="placeholder">
                <Camera />
              </div>
            )}
            <div>
              <label className="uploadButton">
                <Camera />
                {reading ? "Reading…" : src ? "Change photo" : "Choose photo"}
                <input
                  type="file"
                  aria-label="Product photo"
                  accept="image/jpeg,image/png,image/webp"
                  disabled={busy || reading}
                  onChange={upload}
                />
              </label>
              <small>JPG, PNG or WebP up to 8 MB</small>
            </div>
          </div>
          {photoError && <p role="alert">{photoError}</p>}
          <label>
            Product name
            <input
              required
              name="title"
              maxLength="140"
              defaultValue={product.title}
            />
          </label>
          <div className="pair">
            <label>
              Category
              <input
                required
                name="category"
                maxLength="80"
                list="categories"
                defaultValue={product.category}
                placeholder="Select or type"
              />
            </label>
            <datalist id="categories">
              {categories.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
            <label>
              Price (₹)
              <input
                required
                type="number"
                name="price"
                min="1"
                step="1"
                max="10000000"
                defaultValue={product.price}
              />
            </label>
          </div>
          <label>
            Short summary
            <textarea
              name="summary"
              rows="2"
              required
              maxLength="320"
              defaultValue={product.summary}
            />
          </label>
          <label>
            Full description
            <textarea
              name="description"
              rows="4"
              required
              maxLength="3000"
              defaultValue={product.description}
            />
          </label>
          <label>
            Image description <span className="muted">(optional)</span>
            <input
              name="alt"
              defaultValue={product.alt}
              maxLength="240"
              placeholder="Defaults to product name"
            />
          </label>
          <div className="spread">
            <strong>Store availability</strong>
            <Switch
              label="Store availability"
              active={available}
              onChange={() => setAvailable(!available)}
            />
          </div>
        </div>
        <div className="dialogActions">
          {error && <p role="alert">{error}</p>}
          <button type="button" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={busy || reading}>
            <Check />
            {busy ? "Saving…" : editing ? "Save changes" : "Add product"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
function SearchBox({ value, set, placeholder }) {
  return (
    <div className="search">
      <Search />
      <input
        type="search"
        value={value}
        onChange={(e) => set(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
      />
    </div>
  );
}
function Heading({ title, children }) {
  return (
    <div className="heading spread">
      <div>
        <div className="eyebrow">Store admin</div>
        <h1>{title}</h1>
      </div>
      {children}
    </div>
  );
}
function Reload({ onClick, busy }) {
  return (
    <button
      className="icon"
      title="Refresh"
      aria-label="Refresh"
      disabled={busy}
      onClick={onClick}
    >
      <RefreshCw />
    </button>
  );
}
function Products({ notify }) {
  const [products, setProducts] = useState([]),
    [filter, setFilter] = useState("All"),
    [search, setSearch] = useState(""),
    [panel, setPanel] = useState(),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [error, setError] = useState("");
  async function load() {
    setLoading(true);
    setError("");
    try {
      setProducts(await request("products"));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    load();
  }, []);
  const display = (action, product = {}) => {
    setError("");
    setPanel({ action, product });
  };
  const close = () => {
    setPanel(null);
    setError("");
  };
  async function change(product, method, body) {
    setBusy(true);
    setError("");
    try {
      await request(
        "admin/products" +
          (product.id ? "/" + encodeURIComponent(product.id) : ""),
        method,
        body,
        product.revision,
      );
      close();
      if (method === "POST") {
        setSearch("");
        setFilter("All");
      }
      notify(
        {
          POST: "Product added",
          PUT: "Changes saved",
          PATCH: "Availability updated",
          DELETE: "Product deleted",
        }[method],
      );
      if ("BroadcastChannel" in window) {
        const channel = new BroadcastChannel("rtth-catalog");
        channel.postMessage("refresh");
        channel.close();
      }
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const available = products.filter((p) => p.available !== false).length;
  const counts = {
    All: products.length,
    Available: available,
    Unavailable: products.length - available,
  };
  const rows = products.filter(
    (p) =>
      (filter === "All" ||
        (p.available === false ? "Unavailable" : "Available") === filter) &&
      [p.title, p.category, p.id]
        .join(" ")
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );
  const selected = panel?.product;
  return (
    <>
      <Heading title="Products">
        <button
          className="primary"
          disabled={busy || loading}
          onClick={() => display("edit")}
        >
          <Plus />
          Add product
        </button>
      </Heading>
      <section className="panel">
        <div className="toolbar">
          <div className="filters">
            {Object.entries(counts).map(([name, n]) => (
              <button
                key={name}
                aria-pressed={name === filter}
                onClick={() => setFilter(name)}
              >
                {name} <span>{n}</span>
              </button>
            ))}
          </div>
          <SearchBox
            value={search}
            set={setSearch}
            placeholder="Search products or categories"
          />
          <Reload busy={loading || busy} onClick={load} />
        </div>
        {!panel && error && <p role="alert">{error}</p>}
        {loading && !products.length ? (
          <div className="empty">Loading products…</div>
        ) : !rows.length ? (
          <div className="empty">
            <Package />
            No products found
          </div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Product</th>
                <th>Category</th>
                <th>Price</th>
                <th>Availability</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id}>
                  <td className="identity">
                    <div>
                      <img loading="lazy" src={image(p)} alt={p.alt} />
                      <div>
                        <strong>{p.title}</strong>
                        <small>{p.id.slice(0, 8).toUpperCase()}</small>
                      </div>
                    </div>
                  </td>
                  <td className="category">{p.category}</td>
                  <td className="price">{money(p.price)}</td>
                  <td className="availability">
                    <Switch
                      label={"Availability for " + p.title}
                      active={p.available !== false}
                      busy={busy || loading}
                      onChange={() =>
                        change(p, "PATCH", { available: p.available === false })
                      }
                    />
                  </td>
                  <td className="actions">
                    <div>
                      <button
                        aria-label={"Edit " + p.title}
                        title="Edit"
                        disabled={busy || loading}
                        className="icon"
                        onClick={() => display("edit", p)}
                      >
                        <Pencil />
                      </button>
                      <button
                        className="icon danger"
                        aria-label={"Delete " + p.title}
                        title="Delete"
                        disabled={busy || loading}
                        onClick={() => display("delete", p)}
                      >
                        <Trash2 />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      {panel?.action === "edit" && (
        <Editor
          product={selected}
          categories={[
            ...new Set([
              ...products.map((p) => p.category),
              "Maratha Talwar",
              "Japanese Katana",
              "Khanda Talwar",
              "Chhatrapati Shivaji Maharaj",
            ]),
          ]}
          close={close}
          save={(body) => change(selected, selected.id ? "PUT" : "POST", body)}
          busy={busy}
          error={error}
        />
      )}
      {panel?.action === "delete" && (
        <Dialog compact title="Delete product?" busy={busy} close={close}>
          <p className="warning">
            <strong>{selected.title}</strong> will be permanently removed from
            the catalog. Previous orders will keep their details.
          </p>
          <div className="dialogActions">
            {error && <p role="alert">{error}</p>}
            <button disabled={busy} onClick={close}>
              Cancel
            </button>
            <button
              className="remove"
              disabled={busy}
              onClick={() => change(selected, "DELETE")}
            >
              {busy ? "Deleting…" : "Delete product"}
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}
function OrderDetails({ o, close }) {
  return (
    <Dialog title="Order details" close={close}>
      <div className="fields details">
        <div>
          <div className="eyebrow">{o.demo ? "Demo order" : "Live order"}</div>
          <h3>{o.id}</h3>
          <p className="muted">
            {date(o.date)} IST · {o.status}
          </p>
        </div>
        <section>
          <h3>Delivery</h3>
          <strong>{o.name}</strong>
          <p>
            <a href={"tel:" + o.phone}>{o.phone}</a>
          </p>
          <p>
            {o.address}, {o.pincode}
          </p>
        </section>
        <section>
          <h3>Items</h3>
          {o.items.map((item, i) => (
            <div className="spread" key={i}>
              <span>
                {item.qty} × {item.title}
              </span>
              <strong>{money(item.price * item.qty)}</strong>
            </div>
          ))}
        </section>
        <section>
          <div className="spread">
            <strong>Total</strong>
            <strong>{money(o.total)}</strong>
          </div>
          <div className="spread">
            <span>Paid online</span>
            {money(o.paidNow)}
          </div>
          <div className="spread">
            <span>Due on delivery</span>
            {money(o.codDue)}
          </div>
        </section>
        <section>
          <h3>Payment</h3>
          {o.method} · {o.paymentMode === "full" ? "Full payment" : "Advance"}
          <small>{o.paymentId}</small>
        </section>
      </div>
    </Dialog>
  );
}
function Orders() {
  const [mode, setMode] = useState("all"),
    [search, setSearch] = useState(""),
    [page, setPage] = useState(1),
    [result, setResult] = useState(),
    [error, setError] = useState(""),
    [pending, setPending] = useState(true),
    [selected, select] = useState(),
    [version, reload] = useState(0);
  useEffect(() => {
    let active = true;
    setPending(true);
    setError("");
    const timer = setTimeout(
      async () => {
        try {
          const next = await request(
            "admin/orders?" + new URLSearchParams({ mode, page, q: search }),
          );
          if (active) setResult(next);
        } catch (e) {
          if (active) setError(e.message);
        } finally {
          if (active) setPending(false);
        }
      },
      search ? 250 : 0,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [search, page, mode, version]);
  return (
    <>
      <Heading title="Orders" />
      <section className="panel">
        <div className="toolbar">
          <div className="filters">
            {["all", "live", "demo"].map((m) => (
              <button
                key={m}
                aria-pressed={m === mode}
                onClick={() => {
                  setMode(m);
                  setPage(1);
                }}
              >
                {m === "all" ? "All orders" : m === "live" ? "Live" : "Demo"}
              </button>
            ))}
          </div>
          <SearchBox
            placeholder="Order ID, customer or phone"
            value={search}
            set={(v) => {
              setSearch(v);
              setPage(1);
            }}
          />
          <Reload busy={pending} onClick={() => reload((v) => v + 1)} />
        </div>
        {error ? (
          <p role="alert">{error}</p>
        ) : pending ? (
          <div className="empty">Loading orders…</div>
        ) : !result?.rows.length ? (
          <div className="empty">
            <ShoppingBag />
            No orders found
          </div>
        ) : (
          <>
            <table className="orders">
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Customer</th>
                  <th>Total</th>
                  <th>Payment</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {result.rows.map((o) => (
                  <tr key={o.id}>
                    <td className="identity">
                      <strong>{o.id}</strong>{" "}
                      {o.demo && <b className="demo">Demo</b>}
                      <small>{date(o.date)} IST</small>
                    </td>
                    <td className="category">
                      {o.name}
                      <small>{o.phone}</small>
                    </td>
                    <td className="price">{money(o.total)}</td>
                    <td className="availability">
                      {o.codDue ? money(o.codDue) + " due" : "Paid in full"}
                    </td>
                    <td className="actions">
                      <button onClick={() => select(o)}>
                        View <ChevronRight />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="pager">
              <span>
                {result.total} order{result.total === 1 ? "" : "s"}
              </span>
              <button
                aria-label="Previous page"
                disabled={page === 1}
                onClick={() => setPage(page - 1)}
              >
                <ChevronLeft />
              </button>
              {page} / {result.pages}
              <button
                aria-label="Next page"
                disabled={page >= result.pages}
                onClick={() => setPage(page + 1)}
              >
                <ChevronRight />
              </button>
            </div>
          </>
        )}
      </section>
      {selected && <OrderDetails o={selected} close={() => select(null)} />}
    </>
  );
}
function App() {
  const [signed, setSigned] = useState(null),
    [notice, notify] = useState(""),
    [view, setView] = useState(
      location.hash === "#orders" ? "orders" : "products",
    );
  useEffect(() => {
    const expire = () => {
      setSigned(false);
      notify("Your session ended. Sign in again.");
    };
    const navigate = () =>
      setView(location.hash === "#orders" ? "orders" : "products");
    window.addEventListener("expired", expire);
    window.addEventListener("hashchange", navigate);
    request("admin/session")
      .then(() => setSigned(true))
      .catch((e) => {
        notify(e.message === "Please sign in to continue." ? "" : e.message);
        setSigned(false);
      });
    return () => {
      window.removeEventListener("expired", expire);
      window.removeEventListener("hashchange", navigate);
    };
  }, []);
  useEffect(() => {
    if (notice && signed) {
      const id = setTimeout(() => notify(""), 3200);
      return () => clearTimeout(id);
    }
  }, [notice, signed]);
  async function logout() {
    try {
      await request("admin/logout", "POST");
      notify("");
      setSigned(false);
    } catch (e) {
      notify(e.message);
    }
  }
  if (signed === null)
    return (
      <div className="checking" aria-label="Loading">
        <Brand />
      </div>
    );
  if (!signed)
    return (
      <Login
        notice={notice}
        onLogin={() => {
          notify("");
          setSigned(true);
        }}
      />
    );
  return (
    <>
      <header>
        <div className="wrap bar">
          <Brand />
          <nav>
            <a
              href="#products"
              aria-current={view === "products" ? "page" : undefined}
            >
              <Package />
              Products
            </a>
            <a
              href="#orders"
              aria-current={view === "orders" ? "page" : undefined}
            >
              <ClipboardList />
              Orders
            </a>
          </nav>
          <div className="utilities">
            <a href="/" target="_blank" rel="noopener" aria-label="View store">
              <span>View store</span>
              <ArrowUpRight />
            </a>
            <button onClick={logout} aria-label="Sign out">
              <LogOut />
              <span>Sign out</span>
            </button>
          </div>
        </div>
      </header>
      <main className="wrap">
        {view === "products" ? <Products notify={notify} /> : <Orders />}
      </main>
      {notice && (
        <div className="toast" role="status">
          {notice}
        </div>
      )}
    </>
  );
}
createRoot(document.getElementById("admin")).render(<App />);
