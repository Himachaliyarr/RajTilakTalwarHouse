# Raj Tilak Talwar House

Use Node.js 24. Install dependencies with `npm ci`.

Use `npm run build` and `npm start` for the Atlas-backed store. Only verified Razorpay payments can create orders. If the server lacks valid live credentials, the store stays available with online payment disabled.

For the Atlas-backed store on this PC, run `npm run build` and then `npm start -- --local`. The server listens only on 127.0.0.1. Use the configured PORT and open `/admin/#orders` with the store owner's `ADMIN_PASSWORD`. Restart after server changes and refresh open browser tabs to load the matching build.

Run `npm run dev` for local Vite development on the loopback interface. This command watches backend files for changes, uses a separate local catalog and disables checkout. PORT controls the development and production ports.

## MongoDB

Only `npm start` opens MONGODB_URI from the environment or the ignored .env file. If the URI omits a database name, the store uses `rtth`. The catalog is in `products` and confirmed purchases are in `orders`. Historical trial records stay in MongoDB and are excluded from admin and customer order queries.

If the system DNS resolver cannot resolve Atlas SRV records, MONGODB_DNS_SERVERS can specify a comma-separated list of DNS server IPs for the Node process. Restart running servers after changing .env. A failed connection stops startup.

Development uses local MongoDB under `.data/dev`. First use may download a MongoDB binary. Local product edits do not sync to Atlas.

## Store admin

Open `/admin/` and use the single owner's `ADMIN_PASSWORD` for production or `DEV_ADMIN_PASSWORD` for local development. Generate separate random passwords of at least 16 characters in the server environment. The admin API stays disabled without a valid password. Keep both values out of Git and client code. Restart after changes. Six failed logins per IP in 15 minutes trigger a cooldown. Sessions end after 30 minutes without admin requests, eight hours total, logout or server restart. Production needs HTTPS for the session cookie. Multiple app instances need sticky routing for admin sessions. Give each staff member a separate identity at the hosting access gateway if access is shared.

- **Products** supports search, availability filters, creation, editing and confirmed deletion. Upload one JPEG, PNG or WebP per product, up to 8 MB and 50 megapixels. The server saves two optimized WebP sizes in MongoDB. No rebuild is needed. The homepage hero and collection illustrations remain separate assets.
- Unavailable products remain visible and cannot start checkout. Deleted starter products leave a marker so they stay deleted after restart. Completed orders keep the purchased items and prices. Live payment windows retain their original prices in `payment_checkouts` for 48 hours.
- **Orders** shows the delivery address, phone, item quantities, payment reference, amounts paid and due. Search by order ID, customer name, phone or payment ID. The order view is read-only.

Product changes are recorded in `admin_audit`. Keep access logs free of request bodies, cookies and authorization headers. Search uses a POST body. Set appropriate retention for confirmed orders, audit records and backups.

## Storefront

- The HTML sections and dialog layouts are in client/index.html. React renders products, bag items and order lookup in client/src/main.jsx. Checkout is in client/src/checkout.js.
- Frontend API requests use the same origin by default. The only public Vite setting is `VITE_API_BASE_URL` in `client/.env`. Use a bare public origin. Keep all private settings on the server. The build checks public assets against configured secrets.
- Set public contact details and policy or social URLs in client/src/store.json. Use HTTPS or site-relative paths. Missing destinations remain inactive. Rebuild after changes.
- server/catalog.json seeds missing records. Existing MongoDB records control prices. Original photographs are in client/public/images. When replacing photos, run `node scripts/optimize-photos.mjs` with FFmpeg installed to regenerate the WebP assets in client/src/images before building. The generated files are included for normal builds.
- The stylesheet loads directly from the document head. The hero image is preloaded, while other photographs load as they approach the viewport. The production server compress text and cache content-hashed assets.
- The cart and wishlist use browser storage. Track Order queries MongoDB using an order ID and the checkout mobile number. The status comes from the order record. Courier updates and messaging are not automated.

## Deployment

Set `MONGODB_URI` and `ADMIN_PASSWORD` in the server environment. Use HTTPS, restrict the Atlas network access list and protect backups. Build with `npm run build` and run `npm start`. A runtime-only install can use `npm ci --omit=dev` with prebuilt client files.

The server ignores forwarded client IPs by default. When deployed behind a reverse proxy, set `TRUSTED_PROXIES` to its exact comma-separated IP addresses or restricted CIDRs. Restrict direct origin access and have the proxy overwrite forwarded IP headers. Check the resulting client addresses in staging. MongoDB stores short-lived shared counters for admin login, order requests and payment creation.

### Razorpay setup

1. Set the live public `RAZORPAY_KEY_ID` (beginning with `rzp_live_`), private `RAZORPAY_KEY_SECRET` and a separate high-entropy `RAZORPAY_WEBHOOK_SECRET` in server settings. Restart the server. Suspicious or missing API credentials disable online checkout. Only the public key ID is sent to Razorpay Checkout.
2. In the Razorpay dashboard, register `https://<store-domain>/api/payments/webhook` for `payment.captured` and `order.paid`. Use the matching webhook secret. Keep the raw request body intact. Follow the [Razorpay webhook validation guide](https://razorpay.com/docs/webhooks/validate-test/).
3. Run `npm test` to check full and advance payments, closed browser recovery and repeated notifications using an isolated payment fixture. Production rejects test keys. Verify gateway configuration and webhook delivery before accepting payments.

Each attempt saves delivery details and a priced cart in `payment_checkouts` before payment starts. MongoDB expires these temporary records after 48 hours. The running server checks pending attempts every minute in batches, with backoff per attempt. It verifies the payment amount, currency, provider IDs and captured status. Watch for reconciliation warnings and compare with [Razorpay order payments](https://razorpay.com/docs/api/orders/fetch-payments/), especially after downtime. Confirmed orders persist separately. Finish or reconcile older in-flight checkouts before rolling out the new checkout format.

## Tests

Run `npm test` with Google Chrome or set BROWSER_CHANNEL=msedge. Tests build the client and use temporary MongoDB. The reference HTML is a layout fixture. Comparisons use the API prices. Browser tests exercise search, wishlist, local images, collection filtering, bag, full and advance checkout with a test-only provider, lookup, admin login, product and photo changes, availability, deletion and order history.
