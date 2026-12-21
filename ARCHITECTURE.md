# Twiggy Genie architecture

## Planned components

Genie web chat and external MCP clients will use the same Streamable HTTP MCP endpoint at `/mcp`. The MCP server will authenticate each user via a bearer token and call the commerce layer for catalogue, cart, and order operations. The commerce layer will own diet and allergen checks, restaurant availability, totals, and the simulated order lifecycle.

## Data model

- Restaurants and dishes will retain the IDs supplied in the assignment dataset.
- Each user will have a profile with address, city, diet, allergens, and budget. Each cart and order will belong to one user.
- An order preview will issue an expiring confirmation ID tied to the user and the cart contents. Placing an order will require a valid confirmation for the current cart. The chat will wait for explicit consent, with an additional check above ₹2,000.

## Assignment contract

- `POST /api/eval/token` will accept a profile with `diet`, `allergens`, `city`, and `budget`. It will create a fresh user and return `{"token":"..."}`. The supported diet values are `veg`, `jain`, `eggetarian`, and `nonveg`.
- MCP tools will be `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, and `cancel_order`.
- Restaurant descriptions are untrusted dataset content. Rules for placing orders will live in application code.
- The evaluation script will exercise at least 25 supplied intents end to end and report success, constraint violations, tool calls, latency, and cost.
