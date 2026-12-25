# Twiggy Genie

Twiggy Genie is a food-ordering project for India AI Open. It has a React catalogue, a commerce API, an authenticated MCP server and Genie, a web chat that orders through the same MCP tools.

The Express API, PostgreSQL migrations and seed code live in `backend/`. The chat agent lives in `backend/genie/`. The React app lives in `src/`. Run npm commands from the repository root.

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

Open [Twiggy](http://localhost:3000). Every page has its own address, so it can be refreshed, shared and reached with Back.

| Address | Page |
|---|---|
| `/` | Ask Genie, or pick a cuisine in your city |
| `/restaurants?city=Pune&cuisine=Chinese&open=1&q=grill&sort=rating` | Browse. Each filter is optional. |
| `/restaurants/R001?type=veg` | One restaurant. Sizes are grouped under each dish, and dishes that conflict with the signed-in profile are marked. |
| `/genie` | Chat and cart |
| `/orders/:id` | Follow or cancel one order |
| `/profile`, `/login`, `/signup` | Account. `?next=` returns to a page on this site after login. |

The server sends the React app for page addresses. Unknown `/api` paths return a JSON 404, and missing files return 404. The seed validates the input before writing and can be repeated without duplicating existing records.

- `GET /api/restaurants?city=Pune` lists restaurants in Pune. Omit the query for all restaurants.
- `GET /api/restaurants/R001/menu?veg_type=veg` lists vegetarian dishes at R001. Supported values are `veg`, `egg` and `nonveg`. Omit the filter for the full menu.
- Unmatched filters return an empty JSON array. An unknown restaurant ID returns HTTP 404.

## Genie chat

Open [Genie](http://localhost:3000/genie), then create an account, log in or choose **Try the demo account**. Ask for food in English or Hinglish. Each tool call appears as a short summary that opens to its arguments, result and duration. The cart panel follows the tool responses and has its own quantity controls. Editing the cart closes an open checkout, because the server no longer accepts its confirmation.

Dishes that Genie finds appear as a list under its reply, with an **Add** button on each. The list only holds dishes from that search. **Ask Genie** next to a menu dish opens the chat with that request typed in, ready to send.

The steel thali is a Three.js scene. On the home page it holds one katori for each cuisine in the chosen city, filled with a dish picked for that city in `src/thali-dishes.ts`. Scrolling the cuisine list, dragging the thali or tapping a katori brings that cuisine to the front, and a tap or drag also opens a card with a link to its restaurants. Beside the chat it follows the cart: one covered katori for each dish up to six, and one large cover once the order is placed.

A still picture of the city's thali shows first, and the 3D scene replaces it after the page has loaded. The scene stops drawing when nothing changes and does not animate when reduced motion is on. Browsers without a GPU keep the still picture. After changing `src/thali-scene.ts`, `src/thali-dishes.ts` or a city's cuisines, render the pictures in `src/assets/thali/` again.

Set at least three Groq API keys so Genie can switch when one fails. With fewer, chat still works and the server logs a warning at startup. With none, the rest of the app works and chat returns HTTP 503.

| Variable | Purpose |
|---|---|
| `GROQ_API_KEY_1`, `GROQ_API_KEY_2`, `GROQ_API_KEY_3` | Three different [Groq API keys](https://console.groq.com/keys). Add `GROQ_API_KEY_4` and so on for more. Server only. |
| `GROQ_MODEL` | Optional main model. Defaults to `openai/gpt-oss-120b`. `openai/gpt-oss-20b` is always the spare. |
| `GROQ_BASE_URL` | Optional. The automated checks use it to point at a fake model. |

**Key rotation.** Each model request starts with the key that worked last. If it fails for any reason before text reaches the customer, the next key is tried. A key that returns 429 rests for the time in `retry-after`, and a rejected key (401 or 403) rests for ten minutes. Groq counts each model's limits separately, so when no key can use the main model, the same keys answer with the spare model. If that fails too, Genie waits up to 25 seconds, tries once more and then says about how many minutes to wait. Logs name keys by position and never print them. Groq applies rate limits to the [organization](https://console.groq.com/docs/rate-limits), so keys from one organization share a quota. Rotation between them helps when a key is revoked, but does not raise the limit.

| Route | Behavior |
|---|---|
| `GET /api/genie/conversation` | Read the conversation, any open checkout and whether a turn is running. |
| `POST /api/genie/messages` | Send `{"message":"...","message_id":"<uuid>"}` and read server-sent events. Repeating an unfinished `message_id` resumes it. A finished one never runs again. |
| `DELETE /api/genie/conversation` | Start a new conversation. The cart and orders stay. |

The Yes button also sends `confirmation: {"id":"...","stage":"first"}`. Events are `text`, `tool`, `cart`, `profile`, `checkout`, `order`, `error` and `done`. A message can have 1,000 characters. A turn can use 8 model calls, 12 tool calls and 90 seconds, and each customer can run one turn at a time.

## Commerce API

Each successful signup, login, or eval token request returns `{"token":"..."}`. Use it as `Authorization: Bearer <token>` on private routes. Tokens expire after 24 hours.

| Route | Request or behavior |
|---|---|
| `POST /api/auth/signup` | `{"email":"name@example.com","password":"a password of at least 15 characters","profile":{"city":"Pune","diet":"veg"}}` |
| `POST /api/auth/login` | `{"email":"name@example.com","password":"..."}` |
| `POST /api/eval/token` | `{"diet":"veg","allergens":["peanut"],"city":"Pune","budget":500}`. Every call creates an independent account. |
| `GET /api/profile` | Read the authenticated profile. |
| `PATCH /api/profile` | Update any subset of the profile fields. |
| `GET /api/search` | Search the profile city with optional `query`, `cuisine`, `diet`, `max_price`, `min_rating`, `max_eta`, `min_spice` and `max_spice` query parameters. |
| `PUT /api/cart/budget` | Set an explicit whole-order limit with `{"order_budget":300}`. Send `null` to clear it. |
| `GET /api/cart` | Return the authenticated cart items and total in rupees. |
| `POST /api/cart/items` | Add `{"dish_id":"D0001","quantity":1}` to the existing line quantity. Use a dish in the profile city. A dish from another restaurant returns HTTP 409 (`different_restaurant`). Add `"replace":true` to remove the other restaurant's dishes in the same change. |
| `PUT /api/cart/items/:dishId` | Replace the quantity on an existing line with `{"quantity":2}`. |
| `DELETE /api/cart/items/:dishId` | Remove a line. Repeating the removal returns the current cart. |
| `POST /api/checkout/preview` | Quote the current cart and return its `confirmation_id`, expiry, total, and extra-approval requirement. |
| `POST /api/checkout/confirmations/:id/approve-high-total` | For totals above ₹2,000, submit `{"approve":true}` as a separate action. |
| `POST /api/orders` | Place the order with `{"confirmation_id":"..."}` after the user confirms. |
| `GET /api/orders/:id` | Track an order belonging to the authenticated user and read its original prices and quantities. |
| `POST /api/orders/:id/cancel` | Cancel before the order goes out for delivery. Repeated cancellation returns the cancelled order. |

Profiles accept `city`, `diet`, `allergens`, `budget`, `address` and `location` as `{"lat":18.52,"lng":73.86}`. City and diet are required for creation. Use any seeded city and one of `veg`, `eggetarian`, `jain` or `nonveg`. Allergen names are `dairy`, `egg`, `gluten`, `peanut`, `shellfish`, `soy` and `tree_nut`. Set optional address, location or budget to `null` to clear it. Changing city clears the previous coordinates unless replacement coordinates are supplied.

Search returns matching restaurants with their matching dishes. All dish criteria apply to the same dish, and the account's dietary and allergen restrictions always apply. `query` matches words in a dish or restaurant name. Spice runs from 0 to 5. `min_rating` is the minimum dish rating. `max_price` defaults to the profile's per-dish budget when present. An explicit `max_price` overrides that search default. Search can return closed restaurants with `is_open: false`. Checkout requires each restaurant to be open.

The delivery ETA is dish prep time plus straight-line travel at 20 km/h, rounded up to the next minute. A city-only profile uses the arithmetic mean of the seeded restaurant coordinates in that city. `max_eta` is in whole minutes. These are simulation estimates.

The order budget caps the combined price of all units across all cart lines, independently of the profile search budget. An over-budget edit returns HTTP 409 (`order_budget_exceeded`) and leaves the cart intact. Changing the limit invalidates older previews. The limit resets after successful checkout.

A preview expires after five minutes and can be used once. Changing a profile or cart invalidates its older previews. Checkout rechecks the quote, quantities, profile constraints and current restaurant availability. Exactly ₹2,000 needs only the normal confirmation. The simulation starts at `PLACED`, moves to `ACCEPTED` at 3 seconds, `PREPARING` at 6, `OUT_FOR_DELIVERY` at 9, and `DELIVERED` at 12. Tracking persists the current state, and cancellation is available until 9 seconds after placement.

Commerce errors return `{"code":"...","error":"..."}`. Invalid input is 400, missing or invalid credentials are 401, missing or unowned resources are 404, and commerce conflicts are 409. Conflict codes include `diet_conflict`, `allergen_conflict`, `restaurant_closed`, `different_restaurant`, `confirmation_stale`, `confirmation_expired`, `confirmation_used`, `additional_approval_required`, and `cancellation_closed`.

## MCP setup

Run the local setup above before connecting an MCP client. Set `DATABASE_URL` before `seed`, `migrate` and `start`. `PORT` defaults to 3000. For automated checks, set `COMMERCE_TEST_DATABASE_URL` to a separate PostgreSQL database with schema creation privileges. MCP uses the commerce database and requires no LLM key.

Mint a fresh token for each test customer. This PowerShell example stores the token in the current shell.

~~~powershell
$base = 'http://127.0.0.1:3000'
$profile = @{ city = 'Pune'; diet = 'veg'; allergens = @('dairy') } | ConvertTo-Json
$twiggyToken = (Invoke-RestMethod -Method Post -Uri "$base/api/eval/token" -ContentType 'application/json' -Body $profile).token
~~~

Configure the client for Streamable HTTP and supply `Authorization: Bearer <token>` through its credential configuration. For clients that accept `mcpServers` JSON, the server entry looks like this.

~~~json
{
  "mcpServers": {
    "twiggy": {
      "type": "streamable-http",
      "url": "http://127.0.0.1:3000/mcp",
      "headers": { "Authorization": "Bearer <fresh eval token>" }
    }
  }
}
~~~

Use HTTPS for a remote endpoint. The server uses stateless HTTP POST, with bearer authentication on every request. GET and DELETE return HTTP 405 in this stateless mode. Inspector's CLI can use an explicit authorization header. [Inspector CLI reference](https://raw.githubusercontent.com/modelcontextprotocol/inspector/refs/heads/v1/main/README.md)

The tools are `search_restaurants`, `get_menu`, `add_to_cart`, `update_cart`, `view_cart`, `preview_order`, `place_order`, `track_order` and `cancel_order`. `add_to_cart` adds units. A cart holds dishes from one restaurant, so adding from a second one returns `different_restaurant`. `update_cart` sets final quantities for several lines in one all-or-nothing change, so a swap that fails leaves the cart intact, and quantity 0 removes a line. Successful results use `structuredContent` with a text representation for older clients. Commerce errors set `isError: true` and return a JSON code and message in text content. Catalogue names and other display fields are untrusted data.

### Checkout through an assistant

1. Call `preview_order`. Show the returned items and total and wait for the customer's first explicit yes.
2. Call `place_order` with `confirmation_id` alone. Totals up to and including ₹2,000 place the order. A higher total returns `status: "additional_approval_required"` with the quoted total, expiry and challenge.
3. Show that total again and ask a second explicit question. On a separate yes, call `place_order` with the original `confirmation_id`, the returned `challenge` and `approve: true`. End checkout on a refusal. After an edit or expiration, get a fresh preview.
4. Use the placed order's `order.id` as `order_id` for tracking or cancellation.

### Client verification

The official TypeScript SDK client ran against a local Express process and disposable PostgreSQL. It discovered all nine tools. At ₹2,000 the first confirmation placed the order. At ₹2,001 the first confirmation returned a challenge, and the second confirmation placed and tracked one order. Three concurrent second-confirmation attempts produced one placement and two `confirmation_used` results. The suite also checked rejected credentials, owner isolation, caps across quantities, allergen and restaurant checks, invalid and expired approvals, rollback and cancellation.

SDK client transcript with bearer tokens and challenge redacted. The client supplied scripted affirmative replies for the two confirmation steps.

~~~
tools/list → nine tools with typed inputs and outputs
₹2,000 preview → first yes → placed
₹2,001 preview → first yes → additional_approval_required, challenge=[redacted], no order created
₹2,001 second yes → placed exactly once → track_order returned PLACED and the quoted items
~~~


Before `update_cart` was added, MCP Inspector CLI 1.0.9 independently verified the ₹2,001 flow against the local HTTP endpoint with a fresh eval token. Bearer token, challenge and order ID are redacted.

~~~
tools/list → search_restaurants, get_menu, add_to_cart, view_cart, preview_order, place_order, track_order, cancel_order
preview_order → ₹2,001, requires_additional_approval=true
place_order (first approval) → additional_approval_required, challenge=[redacted], 0 orders
place_order (second approval) → placed, order=[redacted], ₹2,001
track_order → PLACED, original items and total verified
~~~


## Verification

Point `COMMERCE_TEST_DATABASE_URL` to a PostgreSQL test database whose user can create schemas. After `npm run build`, run `npm run check:commerce`. Then run `npm run check:mcp` and `npm run check:genie`. The three can run at the same time. Each runner seeds and migrates twice in its own temporary schema, starts the service on an available port, and cleans up the schema and server after the checks. All three passed on disposable PostgreSQL. Dataset validation and the production build passed. The commerce suite exercises the catalogue API, auth, isolated carts, search, checkout concurrency, delivery and cancellation.

`npm run check:genie` needs no provider key. It runs the real server and Groq client against a scripted fake model that streams in Groq's format. It passed for:

- Quantity edits, atomic swaps, and cart and order events that match the tool responses.
- A model that tries to call `place_order`, add an allergen, raise a cap or invent a dish. Every attempt was blocked.
- No order after a preview, "yes, but…", an unrelated reply, a refusal, an expired or stale preview, or a yes to something else. One order after a valid yes, even when it was sent twice.
- One yes at ₹2,000 and two separate yeses at ₹2,001.
- Instructions hidden in dish and restaurant names, and isolation between two customers.
- Key rotation, the spare model, rate limits, interrupted replies, safe retries and stopping.
- Near matches when a guessed cuisine or time limit finds nothing.
- Confirmation IDs, challenges, bearer tokens and provider keys absent from model context, the tool trace and logs.

Chromium runs at 1280, 390 and 320 pixels covered sign-in, chat, cart, both approvals, reload during checkout, order status, cancellation, stop, retry and an expired session.

These checks prove the rules in code. They do not measure how well the real model understands requests. Short conversations against the live Groq model ran locally on 25 December 2026: search, Hinglish, a clarifying question, adding for two and checkout. **The evaluation over the sample intents has not been run yet.**

## Status

- Available: React catalogue, repeatable seed and migrations, account profiles, eval tokens, authenticated search, cart, checkout, tracking, cancellation, authenticated Streamable HTTP MCP, sign-in and profile screens, and Genie chat with streaming replies, a tool trace, a live cart and confirmed checkout.
- Planned: deployment and end-to-end intent evaluations.

Dataset fields and source notes are in [data/README.md](data/README.md). The planned components and assignment contract are in [ARCHITECTURE.md](ARCHITECTURE.md).

## AI usage

- Codex assisted with the initial project structure, documentation, catalogue, commerce and MCP implementation, and verification.
- Claude Code assisted with the Genie agent, chat and account screens, the interface redesign and 3D thali, their checks and documentation.
- The cuisine photos and the food on the thali are AI-generated images, made with the image tool in Codex. They illustrate a cuisine, may show a dish that no restaurant lists, and do not show a restaurant's actual dish.
