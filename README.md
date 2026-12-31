# Raj Tilak Talwar House

Use Node.js 24. Install dependencies with `npm ci`.

## Local development

From the project root, run `npm ci` once. Start each app in its own terminal:

```sh
cd client
npm run dev
```

```sh
cd server
npm run dev
```

Open the client at http://localhost:5173. The API runs at http://localhost:5001 (health: http://localhost:5001/api/health). Vite forwards `/api` requests to the server. The client reads `client/.env`; the server reads `server/.env` and restarts when server code changes. `VITE_API_BASE_URL` points the client to the API, and `CLIENT_ORIGIN` lets the server accept that frontend origin. Keep `PORT=5001` in `server/.env` for the development proxy.

Use `npm run build` to build the separately hosted frontend. Run `npm start` from the repository root to start the API-only backend; it listens on the hosting platform's port and does not serve the frontend. The backend root returning 404 is expected; check `/api/health`. Only verified Razorpay payments can create orders. If the server lacks valid live credentials, checkout stays unavailable.

For a built local store, run `npm run build` after client changes and `npm run start:local` to launch the API. It listens only on 127.0.0.1. With PORT=5001, open the Vite frontend at http://localhost:5173; the API is at http://localhost:5001.

## MongoDB

`npm start` reads the ignored `server/.env`; `npm run start:deploy` reads the deployment environment. If the URI omits a database name, the store uses `rtth`. The catalog is in `products` and confirmed purchases are in `orders`. Historical trial records stay in MongoDB and are excluded from admin and customer order queries.

If the system DNS resolver cannot resolve Atlas SRV records, MONGODB_DNS_SERVERS can specify a comma-separated list of DNS server IPs for the Node process. Restart running servers after changing .env. A failed connection stops startup.

## Store admin

Open `/admin/` as Super Admin with the initial username `admin` and the existing `ADMIN_PASSWORD`. Choose a long, unique password in the server environment. The admin API stays disabled without a valid password. Keep the password out of Git and client code. Restart after changes. Set ADMIN_LOGIN_LIMIT=6 and ADMIN_LOGIN_WINDOW_MINUTES=15 in the server environment to control failed sign-ins per IP. Both take positive whole numbers. The defaults allow six failures per 15 minutes. Sessions end after 30 minutes without admin requests, eight hours total, logout or server restart. Production needs HTTPS for the session cookie. Multiple app instances need sticky routing for admin sessions.

- **My Profile** lets each admin edit their own name, username, email, mobile and profile photo. The contact email is separate from the login username. Password changes require the current password and end other sessions. After the owner changes their password, only the personal password works. Keep a valid server setting to enable the API. Changing the environment variable alone will no longer reset the owner password.
- **Manage Admins** is available only to the Super Admin. Open **Blocked IPs** and choose **Unblock**, or expand **Reset login limit manually** to enter an IP address. Refresh to see new blocks. Failed sign-ins store the IP and last attempted username in the temporary MongoDB counter until reset or TTL cleanup. The username is unverified. The limit covers one IPv4 address or IPv6 /56 network. This also affects other users sharing that address or network. Create staff accounts with unique usernames (including email addresses) and nonblank passwords. Grant Products for catalog changes, Inventory for availability and Orders for customer order details. Staff without permissions can only edit their profile. Products created without Inventory permission start unavailable. Saving access settings, resetting passwords, disabling or deleting staff invalidates their sessions.
- MongoDB stores profiles and salted scrypt password hashes in `admin_accounts`. Back up this collection with the store.

- **Products** supports search, availability filters, creation, editing and confirmed deletion. Upload one JPEG, PNG or WebP per product, up to 8 MB and 50 megapixels. The server saves two optimized WebP sizes in MongoDB. No rebuild is needed. The homepage hero and collection illustrations remain separate assets.
- Unavailable products remain visible and cannot start checkout. Deleted starter products leave a marker so they stay deleted after restart. Completed orders keep the purchased items and prices. Live payment windows retain their original prices in `payment_checkouts` for 48 hours.
- **Orders** shows the delivery address, phone, item quantities, payment reference, amounts paid and due. Search by order ID, customer name, phone or payment ID. The order view is read-only.

Account and product changes are recorded in `admin_audit`. Keep access logs free of request bodies, cookies and authorization headers. Search uses a POST body. Set appropriate retention for confirmed orders, audit records and backups.

## Storefront

- The HTML sections and dialog layouts are in client/index.html. React renders products, bag items and order lookup in client/src/main.jsx. Checkout is in client/src/checkout.js.
- Frontend API requests use the same origin by default. The only public Vite setting is `VITE_API_BASE_URL` in `client/.env`. Use a bare public origin. Keep all private settings on the server. The build checks public assets against configured secrets.
- Set public contact details and policy or social URLs in client/src/store.json. Use HTTPS or site-relative paths. Missing destinations remain inactive. Rebuild after changes.
- server/catalog.json seeds missing records. Existing MongoDB records control prices. Original photographs are in client/public/images. When replacing photos, run `node scripts/optimize-photos.mjs` with FFmpeg installed to regenerate the WebP assets in client/src/images before building. The generated files are included for normal builds.
- The stylesheet loads directly from the document head. The hero image is preloaded, while other photographs load as they approach the viewport. The production server compress text and cache content-hashed assets.
- The cart and wishlist use browser storage. Track Order queries MongoDB using an order ID and the checkout mobile number. The status comes from the order record. Courier updates and messaging are not automated.

## Deployment

Set `MONGODB_URI`, `ADMIN_PASSWORD`, and `CLIENT_ORIGIN` in the backend runtime environment. Set `VITE_API_BASE_URL` in the frontend build environment to the backend's public origin. Use HTTPS, restrict the Atlas network access list and protect backups. Build the frontend with `npm run build`; set Hostinger's app root to the repository root and start command to `npm start`. The backend serves the API only; deploy `client/dist` separately as the frontend. A runtime-only backend install can use `npm ci --omit=dev`.

The server ignores forwarded client IPs by default. When deployed behind a reverse proxy, set `TRUSTED_PROXIES` to its exact comma-separated IP addresses or restricted CIDRs. Restrict direct origin access and have the proxy overwrite forwarded IP headers. Check the resulting client addresses in staging. MongoDB stores short-lived shared counters for admin login, order requests and payment creation.

### Razorpay setup

1. Set the live public `RAZORPAY_KEY_ID` (beginning with `rzp_live_`), private `RAZORPAY_KEY_SECRET` and a separate high-entropy `RAZORPAY_WEBHOOK_SECRET` in server settings. Restart the server. Suspicious or missing API credentials disable online checkout. Only the public key ID is sent to Razorpay Checkout.
2. In the Razorpay dashboard, register `https://<store-domain>/api/payments/webhook` for `payment.captured` and `order.paid`. Use the matching webhook secret. Keep the raw request body intact. Follow the [Razorpay webhook validation guide](https://razorpay.com/docs/webhooks/validate-test/).
3. Run `npm test` to check full and advance payments, closed browser recovery and repeated notifications using an isolated payment fixture. Production rejects test keys. Verify gateway configuration and webhook delivery before accepting payments.

Each attempt saves delivery details and a priced cart in `payment_checkouts` before payment starts. MongoDB expires these temporary records after 48 hours. The running server checks pending attempts every minute in batches, with backoff per attempt. It verifies the payment amount, currency, provider IDs and captured status. Watch for reconciliation warnings and compare with [Razorpay order payments](https://razorpay.com/docs/api/orders/fetch-payments/), especially after downtime. Confirmed orders persist separately. Finish or reconcile older in-flight checkouts before rolling out the new checkout format.

## Tests

Run `npm test` with Google Chrome or set BROWSER_CHANNEL=msedge. Tests build the client and use temporary MongoDB. The reference HTML is a layout fixture. Comparisons use the API prices. Browser tests exercise search, wishlist, local images, collection filtering, bag, full and advance checkout with a test-only provider, lookup, admin login, product and photo changes, availability, deletion and order history.
