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

This single-workspace system has no authentication. Add authentication and access control before exposing inventory operations publicly.
