# Home inventory backend

Standalone Node.js + Express + MongoDB API. Push this folder as your backend repository. Requires Node.js 20.19+ or 22.12+.

## Development

1. `npm ci`
2. Copy `.env.example` to `.env` and configure `MONGODB_URI`. The supplied connection is already configured in the local ignored `.env`.
3. `npm run dev` starts the API on http://localhost:4000.

The database name is explicitly set to `inventory_db`. MongoDB Atlas must allow the backend server's outbound IP address.

## Deploy

Use install command `npm ci` and start command `npm start`. No build step is needed. Set these environment variables in your hosting platform:

- `MONGODB_URI`: MongoDB connection string.
- `CLIENT_ORIGIN`: frontend origin, for example `https://your-frontend.example.com`, without a trailing slash.
- `PORT`: supplied by the host, or defaults to 4000.
- `JWT_SECRET`: a random secret of at least 32 characters. Use the same secret across backend instances.
- `ADMIN_EMAIL` and `ADMIN_PASSWORD`: create the initial login account on startup. Password must contain 12-256 characters. The local `.env` already has generated credentials. Passwords are stored as salted scrypt hashes in MongoDB. These variables only create a missing account; changing them does not reset an existing password.

Keep `.env` out of Git. Rotate credentials shared in chat before deployment. The backend serves JSON only and does not require frontend files.

## Checks

`npm test` runs validation tests. With the API running, `npm run smoke` checks item CRUD, quantity editing, category creation and deletion, duplicate categories, category selection and in-use category deletion protection. It removes its temporary items and category afterward. Optionally set `API_URL` to a different API base URL including `/api`.

## API

| Method | Path | Purpose |
|---|---|---|
| GET | /api/health | Database connection status |
| GET | /api/items | List items |
| POST | /api/items | Create item |
| PUT | /api/items/:id | Edit item, including quantity |
| DELETE | /api/items/:id | Delete item |
| GET | /api/categories | List saved categories |
| POST | /api/categories | Create category with `name` |
| DELETE | /api/categories/:id | Delete an empty category |

Items accept only `name`, `quantity` (a nonnegative integer), and `category` (an existing category name). Category names are unique ignoring case. A category containing items cannot be deleted: move or remove those items first. Transactions prevent deletion racing with item assignment; MongoDB Atlas supports these transactions. Local MongoDB must run as a replica set.

Existing products remain available as items. On startup, their categories become saved categories and the obsolete unique SKU index is removed. Legacy extra fields remain stored but are not used or returned by the API.

## Login

`POST /api/auth/login` accepts `{ "email": "...", "password": "..." }` and returns `{ accessToken, refreshToken, expiresIn: 900, user }`. Send `Authorization: Bearer <accessToken>` on item/category requests. The access JWT expires after 15 minutes.

`POST /api/auth/refresh` accepts `{ "refreshToken": "..." }` without requiring a valid access token, and returns a new access/refresh pair. Refresh tokens are random secrets; only SHA-256 hashes are stored in MongoDB. Each refresh token is single-use and rotates atomically. Refresh sessions expire 30 days after login, with no sliding extension. Used, expired and revoked refresh tokens return 401. Access tokens cannot be used as refresh tokens.

`GET /api/auth/me` checks the session. `POST /api/auth/logout` invalidates all access and refresh tokens for the signed-in account.

## Registration and account ownership

`POST /api/auth/register` accepts `{ "email": "...", "password": "..." }`. Passwords must contain 12-256 characters. Successful registration returns status 201 and the same token pair and user details as login, signing the user in immediately. Emails are normalized and unique; duplicates return 409. Registration and login share an IP-based rate limit. Email verification and password recovery are not implemented.

Every account has its own items and categories. All inventory queries and mutations are scoped to the authenticated user; clients cannot set an owner. Category names are unique within each account. Existing inventory without an owner is assigned on startup to `ADMIN_EMAIL`, or the oldest existing account if no admin email is configured. If legacy inventory exists without any account, configure the admin credentials before startup. New empty installations may register their first account through the frontend.

With the API running, `node src/registration-smoke.js` tests registration, duplicate-email races, login/refresh and cross-account isolation. It removes only its temporary users and their inventory afterward.

The frontend keeps the token pair in session storage for that browser tab. On a protected request's 401 response, it refreshes the tokens and retries the original request once. Concurrent requests share the refresh operation. A temporary network/server failure preserves the session. Login is required when the refresh session expires, is revoked or is invalid. Use HTTPS in deployment. Login attempts are rate limited per IP (20 per 15 minutes per backend instance). If deploying behind a reverse proxy, configure Express proxy trust to match the hosting provider before relying on IP-based limits.

The smoke test uses `ADMIN_EMAIL` and `ADMIN_PASSWORD` from the environment or local `.env`, and tests logout, which signs that account out of all sessions.
