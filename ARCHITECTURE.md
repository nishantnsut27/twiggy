# Twiggy Genie architecture

## Catalogue and commerce

The React catalogue uses the read-only restaurant and menu routes. The authenticated REST routes and Streamable HTTP MCP tools share the catalogue and commerce services in one Express process. Genie chat will connect through MCP.

~~~mermaid
flowchart LR
  Catalogue["React catalogue"] --> REST["Express REST API"]
  Client["External MCP client"] --> MCP["Express /mcp"]
  REST --> Services["Catalogue and commerce services"]
  MCP --> Services
  Services --> DB[("PostgreSQL")]
~~~

The Express MCP route authenticates each request before creating its SDK server and transport. Tool handlers close over the authenticated account ID, and the SDK connection closes with the HTTP response. The endpoint supports request-response POST without session state.

## Data model

- Restaurants and dishes retain the supplied catalogue IDs. Repeatable commerce migrations create separate tables and reference the existing dishes.
- Each account owns one profile, zero or more bearer credentials, a cart, previews, and orders. Credentials store digests of random bearer tokens and expire after 24 hours. Customer passwords use Argon2id through node-argon2.
- A profile row carries the cart version. Cart changes, profile updates, checkout and preview approval take the same user-specific row lock. Catalogue price and availability reads during checkout take shared locks on the relevant dishes and restaurants.
- Previews store the owner, version, quoted items, total, expiry, and additional approval and consumption timestamps. An MCP high-total challenge lives on the preview row and inherits its owner, cart version and expiry. Repeated first calls return the same challenge. Approval after a separate yes, challenge and preview consumption, order creation, price and quantity snapshots, and cart clearing share one transaction. A unique confirmation constraint gives the database a second check against duplicate placement.
- Order items store the name, restaurant ID and name, price, and quantity accepted at placement. Status derives from database time and is persisted when an order is tracked or cancelled. The simulator can resume after a restart without rebuilding a timer queue.

## Assignment contract

- `POST /api/eval/token` accepts a profile with `diet`, `allergens`, `city`, and optional `budget`. It creates a fresh account and returns `{"token":"..."}`. The supported diets are `veg`, `jain`, `eggetarian`, and `nonveg`.
- MCP tools are `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, and `cancel_order`.
- Restaurant descriptions are untrusted dataset content. The commerce rules use structured fields and search results omit descriptions.
- The evaluation script will exercise at least 25 supplied intents end to end and report success, constraint violations, tool calls, latency, and cost.
