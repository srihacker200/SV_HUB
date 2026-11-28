# SV HUB

SV HUB is a responsive Indian marketplace starter with an Express/Node.js API, MongoDB persistence, phone OTP sign-in, Razorpay order checkout, and an optional Gemini-powered shopping chatbot.

## Run locally

Requirements: Node.js 20+ and a MongoDB database (local or MongoDB Atlas).

1. `npm install`
2. Copy `.env.example` to `.env` and set `MONGODB_URI`, `JWT_SECRET` and `OTP_SECRET`.
3. For local OTP testing without an SMS provider, keep `NODE_ENV=development`; the OTP is printed to the server console. Never use this mode in production.
4. Run `npm run dev` and open `http://localhost:3000`.

The first successful database connection seeds four sample products if the products collection is empty. The API health endpoint is `/api/health`.

## Deploy on Render

The included `render.yaml` defines a Node web service. Connect this repository to Render and configure the environment variables in the Render dashboard:

- `MONGODB_URI`: MongoDB Atlas connection string; allow Render's outbound network access in Atlas Network Access (or configure an appropriate allowlist).
- `JWT_SECRET` and `OTP_SECRET`: long, unique random secrets. Render can generate these when prompted by the blueprint.
- `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`: begin with Razorpay test-mode keys. Never put secrets in frontend code or commit them.
- `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`: required for real SMS OTP delivery in production.
- `GEMINI_API_KEY`: optional; enables AI chatbot responses. Without it, the chatbot/API returns a safe demo response.
- `CORS_ORIGIN`: optional comma-separated origin allowlist if hosting the frontend separately. Same-origin Render deployment needs no CORS configuration.

Render uses `npm install` and `npm start`; the health check is `/api/health`. Keep the Render service and database credentials private.

## API overview

- `GET /api/health` — service/database status
- `GET /api/products?q=&category=` — product catalog search
- `POST /api/auth/otp/request` — `{ "phone": "+919876543210" }`
- `POST /api/auth/otp/verify` — `{ "phone": "+919876543210", "otp": "123456" }`; returns a 7-day bearer token
- `GET /api/auth/me` — current account (Bearer token)
- `GET /api/cart`, `POST /api/cart/items`, `DELETE /api/cart/items/:productId` — authenticated cart
- `POST /api/orders/checkout` — creates a Razorpay order from the signed-in user's cart
- `POST /api/orders/verify-payment` — verifies Razorpay's payment signature on the server
- `GET /api/orders` — signed-in user's order history
- `POST /api/chat` — `{ "message": "Help me choose headphones" }`

## Important production notes

This is an initial full-stack MVP, not a fully audited commerce platform. The included OTP flow supports Twilio SMS; production accounts must configure a verified sender and comply with local telecom regulations. Razorpay checkout needs a frontend Razorpay Checkout.js integration and live/test credentials before customers can pay; the backend intentionally keeps the secret key server-side. Add product/seller administration, address and shipping workflows, refund/webhook handling, monitoring, privacy/terms review, and security testing before launching to customers. The current public storefront can show sample/static products; API integration into every UI interaction is a follow-up frontend task.
