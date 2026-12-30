# Raj Tilak Talwar House

Use Node.js 24. Install dependencies with `npm ci`.

Run `npm run demo` for a local build at http://127.0.0.1:3010. Override the port with DEMO_PORT. Checkout is always simulated in this preview. Use fictional details.

Run `npm run dev` for Vite development. PORT controls the development and production ports. Set DEMO_CHECKOUT=true for simulated payments in development.

## MongoDB

All three launch commands read MONGODB_URI from the environment or the ignored .env file. If the URI omits a database name, the store uses `rtth`. The catalog is in `products` and checkouts are in `orders`. Filter by `{ demo: false }` for real orders. Preview orders have `demo: true` and can only be looked up in demo mode.

If the system DNS resolver cannot resolve Atlas SRV records, MONGODB_DNS_SERVERS can specify a comma-separated list of DNS server IPs for the Node process. Restart running servers after changing .env. A failed connection stops startup.

Only when MONGODB_URI is absent do development and preview start local MongoDB under .data and .data/demo respectively. First use may download a MongoDB binary. Switching to Atlas leaves existing local records in place.

## Store admin

Open `/admin/` on the running store. Sign in with the value of `ADMIN_PASSWORD` in the server environment. Use a unique random password of at least 16 characters. The admin API stays disabled without it. Keep it out of Git and client code. Changing the password requires a restart. A session lasts up to eight hours or until logout or server restart. Production needs HTTPS for the session cookie.

- **Products** supports search, availability filters, creation, editing and confirmed deletion. Upload one JPEG, PNG or WebP per product, up to 8 MB and 50 megapixels. The server saves two optimized WebP sizes in MongoDB. No rebuild is needed. The homepage hero and collection illustrations remain separate assets.
- Unavailable products remain visible and cannot start checkout. Deleted starter products leave a marker so they stay deleted after restart. Completed orders keep the purchased items and prices. Live payment windows retain their original prices in `payment_checkouts` for 48 hours.
- **Orders** shows the delivery address, phone, item quantities, payment reference, amounts paid and due. Filter by live or demo and search by order ID, customer name, phone or payment ID. The order view is read-only.

Both panels use the same catalog when they share a database. Admin changes in the demo affect the live catalog in this configuration. Use a separate database to practice editing.

## Storefront

- The HTML sections and dialog layouts are in client/index.html. React renders products, bag items and order lookup in client/src/main.jsx. Checkout is in client/src/checkout.js.
- Frontend API requests use the same origin by default. For a separate frontend/API deployment, copy `client/.env.example` to `client/.env`, set `VITE_API_BASE_URL` to the public API origin, and allow the frontend origin in the API's CORS configuration before building. Never put secrets in frontend environment variables.
- Set public contact details and policy or social URLs in client/src/store.json. Use HTTPS or site-relative paths. Missing destinations remain inactive. Rebuild after changes.
- server/catalog.json seeds missing records. Existing MongoDB records control prices. Original photographs are in client/public/images. When replacing photos, run `node scripts/optimize-photos.mjs` with FFmpeg installed to regenerate the WebP assets in client/src/images before building. The generated files are included for normal builds.
- The stylesheet loads directly from the document head. The hero image is preloaded, while other photographs load as they approach the viewport. The demo and production servers compress text and cache content-hashed assets.
- The cart and wishlist use browser storage. Track Order queries MongoDB using an order ID and the checkout mobile number. The status comes from the order record. Courier updates and messaging are not automated.

## Deployment

Set MONGODB_URI, RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and DEMO_CHECKOUT=false. Run `npm run build` then `npm start`. Use HTTPS and protect the database and backups. Verify Razorpay capture, order reconciliation, shipping, store policies and contact details before accepting real payments. Customer delivery details are stored in MongoDB.

## Tests

Run `npm test` with Google Chrome or set BROWSER_CHANNEL=msedge. Tests build the client and use temporary MongoDB. The reference HTML is a layout fixture. Comparisons use the API prices. Browser tests exercise search, wishlist, local images, collection filtering, bag, full and advance demo checkout, lookup, admin login, product and photo changes, availability, deletion and order history.
