# SV HUB

SV HUB is a marketplace MVP with a Node.js/Express API, MongoDB catalog/cart/order storage, Firebase email-link authentication, and a free rule-based shopping assistant. Razorpay is intentionally not enabled yet.

## Local development

Use Node.js 20+ and MongoDB Atlas or local MongoDB.

1. Run `npm install`.
2. Copy `.env.example` to `.env`; configure `MONGODB_URI`, `JWT_SECRET`, and `FIREBASE_SERVICE_ACCOUNT_JSON`.
3. Set the Firebase web config in `index.html` as shown below; the web config is public Firebase client configuration, not a server credential.
4. Add `localhost` to Firebase Authentication > Settings > Authorized domains. Enable Authentication > Sign-in method > Email/Password (email link sign-in uses this provider).
5. Run `npm start` and visit `http://localhost:3000`.

## Firebase setup

The browser uses Firebase Authentication email-link sign-in (passwordless; it sends a sign-in link, not a numeric OTP). Set the web app config in `index.html` in the `window.SV_HUB_FIREBASE_CONFIG` object. Add your Render service domain and localhost to Firebase Authentication's authorized domains.

For the backend, open Firebase Console > Project settings > Service accounts > Generate new private key. Store the complete JSON privately in Render as `FIREBASE_SERVICE_ACCOUNT_JSON`. Never commit or share the service-account JSON. The backend verifies Firebase ID tokens with Firebase Admin, then issues an SV HUB API session token.

## Render deployment

Connect this repository to Render as a Node web service. Build command: `npm install`; start command: `npm start`; health check path: `/api/health`. Set `MONGODB_URI`, `JWT_SECRET` (at least 32 random characters), and `FIREBASE_SERVICE_ACCOUNT_JSON` in the Render dashboard. MongoDB Atlas must allow connections from the Render service. Configure `CORS_ORIGIN` only if you host the site separately; for same-origin hosting, leave it empty.

## API

- `GET /api/health` — service, MongoDB, Firebase configuration status
- `POST /api/auth/firebase/session` — verifies Firebase ID token and returns API JWT
- `GET /api/auth/me` — current account (Bearer JWT)
- `GET /api/products?q=&category=` — search active products
- `GET /api/cart`, `POST /api/cart/items`, `DELETE /api/cart/items/:productId` — signed-in cart
- `POST /api/orders`, `GET /api/orders` — creates an unpaid order and lists order history
- `POST /api/chat` — rule-based shopping FAQ helper (no paid AI key)

The app seeds sample products when the MongoDB products collection is empty. Orders are explicitly unpaid: there is no Razorpay checkout, and do not accept offline payment based on this API.

## Important

This is an MVP, not a production-ready marketplace. Before launch, build admin and seller controls, product administration, shipping/address/tax/refund workflows, order cancellation and idempotency, privacy/terms pages, backups, monitoring and security tests. Email-link availability and quotas depend on Firebase's current plan and project configuration. Never commit database credentials or private keys. If a database URI/password has ever been posted publicly, rotate it in MongoDB Atlas.
