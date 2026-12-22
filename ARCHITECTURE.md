# Twiggy Genie architecture

## Catalogue and commerce

The React catalogue uses the Phase 1 read-only restaurant and menu routes. The authenticated Phase 2 routes call separate profile, search, cart, checkout, and order services. Those functions are independent of Express request objects, so the planned Streamable HTTP MCP endpoint at `/mcp` can reuse them. Genie chat will call the authenticated MCP tools.

## Data model

- Restaurants and dishes retain the supplied catalogue IDs. Repeatable commerce migrations create separate tables and reference the existing dishes.
- Each account owns one profile, zero or more bearer credentials, a cart, previews, and orders. Credentials store digests of random bearer tokens and expire after 24 hours. Customer passwords use Argon2id through node-argon2.
- A profile row carries the cart version. Cart changes, profile updates, checkout and preview approval take the same user-specific row lock. Catalogue price and availability reads during checkout take shared locks on the relevant dishes and restaurants.
- Previews store the owner, version, quoted items, total, expiry, and additional approval and consumption timestamps. Order creation, price and quantity snapshots, preview consumption, and cart clearing share one transaction. A unique confirmation constraint gives the database a second check against duplicate placement.
- Order items store the name, restaurant ID and name, price, and quantity accepted at placement. Status derives from database time and is persisted when an order is tracked or cancelled. The simulator can resume after a restart without rebuilding a timer queue.

## Assignment contract

- `POST /api/eval/token` accepts a profile with `diet`, `allergens`, `city`, and optional `budget`. It creates a fresh account and returns `{"token":"..."}`. The supported diets are `veg`, `jain`, `eggetarian`, and `nonveg`.
- MCP tools will be `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, and `cancel_order`.
- Restaurant descriptions are untrusted dataset content. The commerce rules use structured fields and search results omit descriptions.
- The evaluation script will exercise at least 25 supplied intents end to end and report success, constraint violations, tool calls, latency, and cost.
