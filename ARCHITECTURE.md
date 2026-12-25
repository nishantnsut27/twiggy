# Twiggy Genie architecture

## Catalogue and commerce

The React catalogue uses the read-only restaurant and menu routes. The authenticated REST routes and Streamable HTTP MCP tools share the catalogue and commerce services in one Express process. Genie chat reaches the same tools through MCP.

~~~mermaid
flowchart LR
  Catalogue["React catalogue"] --> REST["Express REST API"]
  Chat["React chat, cart and profile"] --> REST
  Chat -->|"message, event stream"| Genie["Genie agent"]
  Genie -->|"chat and tool schemas"| Groq["Groq model"]
  Genie -->|"customer's bearer token"| MCP
  Genie -->|"conversation, open checkout"| DB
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
- A cart holds dishes from one restaurant. The assignment does not ask for this. An order has one status and one delivery, so two kitchens could not share it. The cart transaction enforces the rule for the site, Genie and external assistants. The site offers to start a new cart, and that change either replaces everything or nothing.
- Previews store the owner, version, quoted items, total, expiry, and additional approval and consumption timestamps. An MCP high-total challenge lives on the preview row and inherits its owner, cart version and expiry. Repeated first calls return the same challenge. Approval after a separate yes, challenge and preview consumption, order creation, price and quantity snapshots, and cart clearing share one transaction. A unique confirmation constraint gives the database a second check against duplicate placement.
- Order items store the name, restaurant ID and name, price, and quantity accepted at placement. Status derives from database time and is persisted when an order is tracked or cancelled. The simulator can resume after a restart without rebuilding a timer queue.

## Genie

Genie is a loop written directly in `backend/genie/agent.ts`, without an agent framework. For each message it connects an MCP client to this server's own `/mcp` with the customer's bearer token, sends the conversation and tool schemas to the model, runs the tools the model asks for and repeats until the model replies. Every tool call passes the same authentication and commerce rules as an external assistant.

`model.ts` defines the small interface the loop needs. `groq.ts` is the only file that knows the provider. It also holds the key rotation and the switch to a spare model.

### Conversation data

- `genie_conversations` has one row per customer with the open checkout, the latest order ID and a lease that allows one running turn. The lease expires after two minutes, so a crash cannot lock a customer out.
- `genie_turns` stores each message with its ordered steps: text, tool calls, checkouts and orders. The same steps rebuild both the screen and the model's context. Token use, latency and tool-call counts are stored with the turn for the evaluation.
- The browser sends only the new message. It cannot rewrite history or tool results.
- Dish cards take the name, price, spice, rating and ETA from the stored search result. They appear only for dishes that Genie names with the restaurant, so a mistake in the reply cannot change a price on a card.
- The 3D thali in `src/thali-scene.ts` is a separate bundle of about 145 kB compressed, loaded after the page. The canvas is hidden from screen readers. On the home page each katori also has a real button with its cuisine's name, and elsewhere the text next to the thali says the same thing. `src/thali-layout.ts` holds the positions that the scene, the still picture and the buttons share.
- The model sees the last eight turns, with older tool results shortened, plus the current profile and cart. A search result becomes at most eight open dishes and a count of the rest. When a search finds nothing, the result adds dishes that miss only the cuisine or the time limit, because the model often guesses those. The model also read "teen idli" as thirteen, so `backend/genie/numbers.ts` works out Hindi numbers and states them. The delivery address is never sent.
- A disconnect stops the model request but lets a running tool finish and be saved. A retry reuses the message ID, keeps finished tool calls and refuses to add the same dish again.

### Why consent lives in code

A model can be persuaded or can simply misread a reply, and an order spends money. The prompt therefore has no part in the decision.

- `place_order` is removed from the tool list and rejected if the model calls it anyway.
- When the model calls `preview_order`, its turn ends. The server stores the confirmation, and the app shows the quoted items with a fixed question.
- Every new message clears the stored confirmation before anything else happens, so only the very next message can approve it. That message must be on a short list of plain yes forms in `consent.ts`. "Ok", "yes?" and "yes, but make it two" are not on it.
- Above ₹2,000 the first yes produces a second fixed question, and only another message can answer it. The Yes button names the stage it belongs to, so a double click cannot approve both.
- The database makes each confirmation valid once, for five minutes, for one cart version.

### Asking or acting

The model decides from the prompt and the current cart. It asks one question when there is nothing to search for, when a reference has no target or when several cart lines fit equally well. Otherwise it acts and states its assumption, because edits are cheap to undo and checkout always waits for a yes.

Code limits what a wrong guess can do. Diet, allergens and caps are checked in the cart transaction. Dish IDs must come from a recent result. A cap can only be raised or removed when the customer's message says so. Restrictions stated in chat can tighten the profile but never loosen it.

### Trade-offs

- Calling `/mcp` over local HTTP costs a few milliseconds per call and keeps one path for every assistant.
- A short yes list sometimes asks again after a reply such as "ok". That is safer than guessing.
- Text that has started streaming cannot be replaced, so a failure after that point becomes a retry instead of a key switch.
- Hostile catalogue text can still influence the wording of a reply. It cannot place an order, bypass an allergy or raise a cap.

## Assignment contract

- `POST /api/eval/token` accepts a profile with `diet`, `allergens`, `city`, and optional `budget`. It creates a fresh account and returns `{"token":"..."}`. The supported diets are `veg`, `jain`, `eggetarian`, and `nonveg`.
- MCP tools are `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, and `cancel_order`. `update_cart` is an addition that sets final quantities and leaves the contract tools unchanged.
- Restaurant descriptions are untrusted dataset content. The commerce rules use structured fields and search results omit descriptions.
- The evaluation script will exercise at least 25 supplied intents end to end and report success, constraint violations, tool calls, latency, and cost.
