# Twiggy Genie

Twiggy Genie is a food-ordering project for India AI Open. The project has a React catalogue and commerce API. The planned web chat and MCP clients will share the same commerce operations.

The Express API, PostgreSQL migrations and seed code live in `backend/`. The React catalogue lives in `src/`. Run npm commands from the repository root.

## Local setup

Use Node.js 22.12 or later and PostgreSQL. Create an empty database named `twiggy`. Copy `.env.example` to `.env` and set `DATABASE_URL` to a connection string for a PostgreSQL user with table creation privileges in that database.

From the repository root, run the following commands.

```sh
npm ci
npm run check:data
npm run seed
npm run migrate
npm run typecheck
npm run build
npm start
```

Open [the local catalogue](http://localhost:3000). Select a city, choose a restaurant and filter the menu by dietary type. The seed validates the input before writing and can be repeated without duplicating existing records.

- `GET /api/restaurants?city=Pune` lists restaurants in Pune. Omit the query for all restaurants.
- `GET /api/restaurants/R001/menu?veg_type=veg` lists vegetarian dishes at R001. Supported values are `veg`, `egg` and `nonveg`. Omit the filter for the full menu.
- Unmatched filters return an empty JSON array. An unknown restaurant ID returns HTTP 404.

## Commerce API

Each successful signup, login, or eval token request returns `{"token":"..."}`. Use it as `Authorization: Bearer <token>` on private routes. Tokens expire after 24 hours.

| Route | Request or behavior |
|---|---|
| `POST /api/auth/signup` | `{"email":"name@example.com","password":"a password of at least 15 characters","profile":{"city":"Pune","diet":"veg"}}` |
| `POST /api/auth/login` | `{"email":"name@example.com","password":"..."}` |
| `POST /api/eval/token` | `{"diet":"veg","allergens":["peanut"],"city":"Pune","budget":500}`. Every call creates an independent account. |
| `GET /api/profile` | Read the authenticated profile. |
| `PATCH /api/profile` | Update any subset of the profile fields. |
| `GET /api/search` | Search the profile city with optional `cuisine`, `diet`, `max_price`, `min_rating` and `max_eta` query parameters. |
| `PUT /api/cart/budget` | Set an explicit whole-order limit with `{"order_budget":300}`. Send `null` to clear it. |
| `GET /api/cart` | Return the authenticated cart items and total in rupees. |
| `POST /api/cart/items` | Add `{"dish_id":"D0001","quantity":1}` to the existing line quantity. Use a dish in the profile city. |
| `PUT /api/cart/items/:dishId` | Replace the quantity on an existing line with `{"quantity":2}`. |
| `DELETE /api/cart/items/:dishId` | Remove a line. Repeating the removal returns the current cart. |
| `POST /api/checkout/preview` | Quote the current cart and return its `confirmation_id`, expiry, total, and extra-approval requirement. |
| `POST /api/checkout/confirmations/:id/approve-high-total` | For totals above ₹2,000, submit `{"approve":true}` as a separate action. |
| `POST /api/orders` | Place the order with `{"confirmation_id":"..."}` after the user confirms. |
| `GET /api/orders/:id` | Track an order belonging to the authenticated user and read its original prices and quantities. |
| `POST /api/orders/:id/cancel` | Cancel before the order goes out for delivery. Repeated cancellation returns the cancelled order. |

Profiles accept `city`, `diet`, `allergens`, `budget`, `address` and `location` as `{"lat":18.52,"lng":73.86}`. City and diet are required for creation. Use any seeded city and one of `veg`, `eggetarian`, `jain` or `nonveg`. Allergen names are `dairy`, `egg`, `gluten`, `peanut`, `shellfish`, `soy` and `tree_nut`. Set optional address, location or budget to `null` to clear it. Changing city clears the previous coordinates unless replacement coordinates are supplied.

Search returns matching restaurants with their matching dishes. All dish criteria apply to the same dish, and the account's dietary and allergen restrictions always apply. `min_rating` is the minimum dish rating. `max_price` defaults to the profile's per-dish budget when present. An explicit `max_price` overrides that search default. Search can return closed restaurants with `is_open: false`. Checkout requires each restaurant to be open.

The delivery ETA is dish prep time plus straight-line travel at 20 km/h, rounded up to the next minute. A city-only profile uses the arithmetic mean of the seeded restaurant coordinates in that city. `max_eta` is in whole minutes. These are simulation estimates.

The order budget caps the combined price of all units across all cart lines, independently of the profile search budget. An over-budget edit returns HTTP 409 (`order_budget_exceeded`) and leaves the cart intact. Changing the limit invalidates older previews. The limit resets after successful checkout.

A preview expires after five minutes and can be used once. Changing a profile or cart invalidates its older previews. Checkout rechecks the quote, quantities, profile constraints and current restaurant availability. Exactly ₹2,000 needs only the normal confirmation. The simulation starts at `PLACED`, moves to `ACCEPTED` at 3 seconds, `PREPARING` at 6, `OUT_FOR_DELIVERY` at 9, and `DELIVERED` at 12. Tracking persists the current state, and cancellation is available until 9 seconds after placement.

Commerce errors return `{"code":"...","error":"..."}`. Invalid input is 400, missing or invalid credentials are 401, missing or unowned resources are 404, and commerce conflicts are 409. Conflict codes include `diet_conflict`, `allergen_conflict`, `restaurant_closed`, `confirmation_stale`, `confirmation_expired`, `confirmation_used`, `additional_approval_required`, and `cancellation_closed`.

## Verification

Point `COMMERCE_TEST_DATABASE_URL` to a PostgreSQL test database whose user can create schemas. After `npm run build`, run `npm run check:commerce`. The runner seeds and migrates twice in its own temporary schema, starts the service on an available port, and cleans up the schema and server after the checks. It exercises the existing catalogue API, auth, isolated carts, search, checkout concurrency, delivery and cancellation.

## Status

- Available: React catalogue, repeatable seed and migrations, account profiles, eval tokens, authenticated search, cart, checkout, tracking, and cancellation.
- Planned: MCP, Genie chat, deployment, and end-to-end intent evaluations.

Dataset fields and source notes are in [data/README.md](data/README.md). The planned components and assignment contract are in [ARCHITECTURE.md](ARCHITECTURE.md).

## AI usage

Codex assisted with the initial project structure, documentation, catalogue and commerce implementation, and verification.
