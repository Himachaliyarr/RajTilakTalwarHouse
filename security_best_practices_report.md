# Raj Tilak Talwar House security review

## Fixes ke baad ki status

Local working tree mein saare 7 findings par changes kiye gaye. Owner ki preference ke mutabik admin login password-only hai. MFA aur separate staff accounts enable nahi kiye. Agar password kisi aur ko milta hai toh woh account access kar sakta hai.

**Verification** — `npm test` ke 21/21 tests pass hue. Temporary MongoDB aur mock provider se browser checkout, secret visibility, duplicate notifications, restart ke baad recovery, admin access aur lookup privacy check ki gayi.

| ID | Current behaviour | Code |
| --- | --- | --- |
| 01 | Server payment se pehle delivery aur prices save karta hai. Verified callback, signed webhook aur background recovery ek hi receipt banate hain. Pending data ki TTL 48 hours hai. | `server/checkout.js:129–181,226–305,342–502` |
| 02 | Website se simulation hata di gayi hai. Development mein alag local database, separate admin password aur disabled checkout hai. Atlas sirf production startup par connect hota hai. | `server/config.js:52–67`, `server/index.js:6–29` |
| 03 | Ek IP se payment creation ke 8 requests per minute allowed hain. MongoDB counters server instances mein shared hain. Same attempt par gateway order reuse hota hai. | `server/limits.js:5–48`, `server/checkout.js:342–407` |
| 04 | Proxy trust default off hai. Hosting setup ke mutabik explicit IPs ya CIDRs configure karne hain. | `server/config.js:4–22` |
| 05 | 15 minutes mein 6 failed logins per IP, 30-minute idle timeout, 8-hour maximum session, masked input aur product audit log. | `server/admin.js:102–198`, `client/admin/main.jsx:27–35,74–119` |
| 06 | Test helper upgrade ke baad full aur production-only npm audits mein 0 known vulnerabilities report hui. | `package.json:34–40` |
| 07 | Tracking response sirf displayed fields bhejta hai. Admin search POST body mein jaati hai. | `server/checkout.js:310–339`, `server/admin.js:199–255` |

**Secrets aur payments** — 45 built files mein 5 configured private values ka match nahi mila. Build guard aur API configuration validation lagayi gayi hai (`scripts/public-assets.mjs:6–48`, `server/config.js:25–50`). Current local Razorpay credentials placeholder jaise hain aur Key ID mein configured secret ki value bhi hai. Is configuration mein live checkout disabled hai. Private keys chat ya frontend mein share na karein.

**Deployment par baaki** — Alag valid provider credentials, [Razorpay webhook registration](https://razorpay.com/docs/webhooks/validate-test/), HTTPS, hosting proxy aur Atlas access permissions verify karein. Deployment, live database aur real transactions test nahi kiye gaye. [Setup instructions](README.md#deployment)

---

## Original review before fixes

Neeche findings aur line numbers purane code ke hain. Current status upar di gayi hai.

Real payments accept karne se pehle **payment recovery** aur **demo/live data separation** ko priority dein. Browser band hone par captured payment ka order miss ho sakta hai. Current local configuration mein demo aur regular server ek hi Atlas database use kar sakte hain. Review mein kisi real payment ke missing hone ya data breach ka evidence nahi mila. Live transaction records inspect nahi kiye gaye.

Production dependencies ke npm audit mein **0 known vulnerabilities** report hui. Full audit ki **2 critical package entries** development ke ek hi MongoDB driver se judi hain. Neeche severity store par possible impact aur current configuration ke hisaab se hai. Package advisory ki severity alag se di hai.

## High priority

### 01. Payment ho sakta hai aur order record miss ho sakta hai

**Impact** — Payment capture ke turant baad browser close ya network fail hua toh staff ko paid order aur uski delivery details nahi mil sakti hain.

`client/src/checkout.js:13–33,48,112–139` mein browser Razorpay callback ke baad final order bhejta hai. Retry data tab ki memory mein hai. `server/app.js:23–28,179–196,253–265,302–326` par checkout snapshot mein cart aur mode hain. Snapshot ki expiry 48 ghante hai. Final delivery details baad mein aati hain. App mein independent webhook ya scheduled reconciliation handler nahi mila. `server/app.js:321–338` mein same request ki retry par saved payment ID ka comparison bhi missing hai.

**Fix** — Payment window se pehle server par pending order banayein. Usmein zaroori delivery fields, server-calculated amount, currency aur provider order ID rakhein. Abandoned records ki retention limit set karein. Browser callback aur verified webhook ek hi confirmation logic use karein. Provider order, payment ID, capture status, amount aur currency match karke ek baar hi fulfillment karein. Unresolved payments ko scheduled reconciliation aur staff alert se cover karein. [Razorpay webhook guidance](https://razorpay.com/docs/webhooks/)

**Verification** — Mock provider ke saath browser close, delayed response aur repeated event ke tests mein har valid payment ka ek hi order bane. Mismatched payment ko purane order ki receipt na mile.

### 02. Demo aur live data ki boundary configuration par depend karti hai

**Impact** — Agar production bhi yahi Atlas database use karta hai, toh signed-in demo admin ka product change live store par dikhega aur live customer orders bhi demo panel se accessible honge.

`package.json:7–10` aur `server/index.js:5–19,32–49,58` mein sabhi modes same environment file padhte hain. Configured MongoDB URI hone par demo checkout simulated hai, database shared hai. Local dev server loopback par bind hota hai. Current local dev settings real payment mode select karti hain. Key validity test nahi ki. `server/admin.js:168–198,248–271` mein admin dono order modes dekh sakta hai aur catalog edit kar sakta hai. Shared catalog ka behaviour `README.md:25` par documented hai.

**Fix** — Demo ke liye local database ya dedicated Atlas database, restricted database user aur alag admin credential rakhein. Development mein test payment keys use karein. Non-production startup par live payment configuration reject karein.

**Verification** — Do temporary databases use karke confirm karein ki demo product edit doosre catalog ko affect nahi karta aur demo admin ko live orders nahi milte.

## Medium priority

### 03. Payment order creation par application rate limit missing hai

`server/app.js:123–134` ka limiter orders routes par hai. `server/app.js:150–200` ka separate payment route har valid request par gateway order create karta hai aur checkout snapshot save karta hai. Repeated requests provider quota aur database resources consume kar sakti hain. Hosting provider ki limits verify nahi hui.

**Fix** — Payment creation ke liye route-specific limit, checkout attempt par duplicate request handling aur provider usage alerts add karein. Multiple instances hon toh shared limiter use karein. Mock gateway ke saath verify karein ki repeated submit se duplicate order create na ho. [OWASP API resource limits](https://owasp.org/API-Security/editions/2023/en/0xa4-unrestricted-resource-consumption/)

### 04. IP-based limits exactly one proxy assume karti hain

`server/app.js:98,123–129` aur `server/admin.js:130–135` mein Express ek proxy trust karta hai aur limits client IP par depend karti hain. Direct origin access ya different proxy paths hone par client IP unreliable ho sakta hai. Actual hosting topology verify nahi hui.

**Fix** — Direct deployment mein proxy trust disable karein. Reverse proxy ho toh trusted proxy addresses aur forwarded headers ka handling hosting setup ke mutabik configure karein. Staging par confirm karein ki login aur orders ki limits sahi client par apply hoti hain. [Express proxy guide](https://expressjs.com/en/guide/behind-proxies.html)

### 05. Ek password poore admin panel ka access deta hai

`server/admin.js:102–168,190–198,248–271` mein single admin password hai. Login ke baad order details aur product deletion dono accessible hain. App mein second factor, individual staff identities aur product changes ka durable audit trail nahi mila. Password compromise hone par customer details aur catalog dono risk mein honge.

**Fix** — Admin ke liye MFA enable karein. Multiple staff members ke liye individual accounts aur role-based access dein. Product edit, stock change aur deletion ke liye actor, product ID aur timestamp record karein. Customer details aur secrets ko logs se bahar rakhein. [OWASP authentication guidance](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html)

### 06. Test dependency mein purana MongoDB driver hai

**Advisory severity — Critical.** Full npm audit ne nested `mongodb@7.5.0` aur uske parent `mongodb-memory-server-core@11.6.0` ko flag kiya. Is driver ke affected configurations mein database traffic galat destination par ja sakta hai. Review mein local tests par iska actual impact establish nahi hua.

`package.json:23,29–33`, `package-lock.json:3116–3119,3175–3179,3199–3203` aur `server/index.js:10–18` ke mutabik development helper aur production driver alag hain. Atlas path ka direct driver `7.10.1` hai. Affected nested package temporary MongoDB tooling ka hissa hai. [SRV validation advisory](https://github.com/advisories/GHSA-qmhq-mh7j-xr7c), [timeout advisory](https://github.com/advisories/GHSA-77w5-j825-v4qm) aur [OIDC advisory](https://github.com/advisories/GHSA-c5cf-gf4q-92vj)

**Fix** — Memory server helper ko compatible release par upgrade karein jisme nested driver kam se kam `7.9.0` ho. Lockfile, Node compatibility, full audit aur tests dobara verify karein. Production runtime mein dev dependencies omit karein.

## Lower priority

### 07. Order tracking response aur admin search mein extra data

`server/app.js:135–148,302–320` par lookup ke liye order ID aur phone chahiye. Contact fields response se remove hoti hain. Payment ID, method aur doosre internal fields abhi bhi return hote hain. `client/src/main.jsx:327–346` mein sirf order ID, status, items aur amounts dikhte hain. `client/admin/main.jsx:669` aur `server/admin.js:176–186` par staff name ya phone se search kare toh search term request URL mein jaata hai. Access logs mein URL store hone par customer details bhi log ho sakti hain.

**Fix** — Tracking ke liye dedicated response mein sirf displayed fields bhejein. Admin search terms ko access logs mein redact karein ya search request body mein bhejein aur body logging disable rakhein. Completed orders aur backups ke liye retention aur deletion policy verify karein.

## Checks aur scope

| Check | Result |
| --- | --- |
| `node --test tests/*.test.js` | 11/11 pass. Temporary MongoDB, demo checkout aur mock payment provider use hue. Ismein UI tests bhi shamil hain. |
| `npm audit --omit=dev` | 0 known findings |
| `npm audit` | 2 critical package entries, finding 06 |
| Client build | `client/dist` ki 45 files mein current Atlas URI, admin password aur Razorpay key secret ki exact values nahi mili. |
| Git | Root aur client ki `.env` files ignored hain. In dono exact paths ki tracked history nahi mili. |

**Existing safeguards** — Server price aur availability validate karta hai. Payment confirmation par signature, provider order ID, capture status aur amount check hote hain. Live payment ID par unique index hai (`server/app.js:45–73,253–299`). Admin cookies production mein Secure, HttpOnly aur SameSite Strict hain. Login attempts limited hain. Uploaded images validate aur re-encode hoti hain (`server/admin.js:34–63,105–166`).

**Scope** — Local working tree, existing client build, configuration flags, dependency audit aur automated tests review kiye. App code, packages aur credentials mein change nahi kiya. Live payments, production database records, deployed HTTPS, proxy, access logs, backups aur Atlas permissions verify nahi kiye. Deployment par [Atlas IP access list](https://www.mongodb.com/docs/atlas/security/ip-access-list/), database roles, HTTPS aur Razorpay webhook delivery verify karna baaki hai.
