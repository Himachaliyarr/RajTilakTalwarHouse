import React, { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

const rupees = (value) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(value);

function App() {
  const [products, setProducts] = useState([]);
  const [cart, setCart] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem("rtth-cart") || "[]");
    } catch {
      return [];
    }
  });
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch("/api/products")
      .then((response) => {
        if (!response.ok) throw new Error("Could not load products");
        return response.json();
      })
      .then((rows) => setProducts(rows))
      .catch((reason) => setError(reason.message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    localStorage.setItem("rtth-cart", JSON.stringify(cart));
  }, [cart]);

  const visibleProducts = useMemo(() => {
    const query = search.trim().toLowerCase();
    return query
      ? products.filter((product) =>
          `${product.title} ${product.category} ${product.summary}`
            .toLowerCase()
            .includes(query),
        )
      : products;
  }, [products, search]);

  const cartCount = cart.reduce((sum, item) => sum + item.qty, 0);
  const cartTotal = cart.reduce((sum, item) => sum + item.price * item.qty, 0);

  const addToCart = (product) => {
    setCart((current) => {
      const existing = current.find((item) => item.id === product.id);
      if (existing)
        return current.map((item) =>
          item.id === product.id ? { ...item, qty: item.qty + 1 } : item,
        );
      return [
        ...current,
        { id: product.id, title: product.title, price: product.price, qty: 1 },
      ];
    });
  };

  const changeQuantity = (id, change) => {
    setCart((current) =>
      current
        .map((item) =>
          item.id === id ? { ...item, qty: item.qty + change } : item,
        )
        .filter((item) => item.qty > 0),
    );
  };

  return (
    <div className="store">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">RT</span>
          <div>
            <strong>Raj Tilak</strong>
            <span>Talwar House</span>
          </div>
        </div>
        <label className="search">
          <span aria-hidden="true">⌕</span>
          <input
            id="store-search-input"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search talwars..."
          />
        </label>
        <button id="header-cart-btn" className="cart-button" type="button">
          Bag <strong>{cartCount}</strong>
        </button>
      </header>

      <main>
        <section className="hero">
          <p>Royal heritage. Handcrafted detail.</p>
          <h1>Celebrate a timeless legacy</h1>
        </section>

        {loading && <p className="message">Loading collection...</p>}
        {error && <p className="message error">{error}</p>}

        {!loading && !error && (
          <section id="products" className="product-grid">
            {visibleProducts.map((product) => (
              <article key={product.id}>
                <div className="product-art" aria-label={product.alt}>
                  <span>RTTH</span>
                </div>
                <div className="product-info">
                  <p>{product.category}</p>
                  <h2>{product.title}</h2>
                  <strong>{rupees(product.price)}</strong>
                  <button
                    className="quick-view-btn"
                    type="button"
                    onClick={() => addToCart(product)}
                  >
                    Add to bag
                  </button>
                </div>
              </article>
            ))}
          </section>
        )}

        <section className="cart-panel" aria-label="Shopping bag">
          <h2>Your bag</h2>
          {cart.length === 0 ? (
            <p>Your bag is empty.</p>
          ) : (
            <>
              {cart.map((item) => (
                <div className="cart-row" key={item.id}>
                  <span>{item.title}</span>
                  <div>
                    <button
                      type="button"
                      aria-label="Decrease quantity"
                      onClick={() => changeQuantity(item.id, -1)}
                    >
                      -
                    </button>
                    <strong>{item.qty}</strong>
                    <button
                      type="button"
                      aria-label="Increase quantity"
                      onClick={() => changeQuantity(item.id, 1)}
                    >
                      +
                    </button>
                  </div>
                  <strong>{rupees(item.price * item.qty)}</strong>
                </div>
              ))}
              <div className="cart-total">
                <span>Subtotal</span>
                <strong id="cart-subtotal">{rupees(cartTotal)}</strong>
              </div>
            </>
          )}
        </section>
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
