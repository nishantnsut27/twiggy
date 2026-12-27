# Twiggy Genie

Order food by saying what you want, in Twiggy's own chat or in any AI assistant that speaks MCP.

"Order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian." Genie finds the dish, fills the cart, shows the total and waits. Nothing is ordered until you say yes.

**[Open the live app](https://twiggynishu.vercel.app)** · [Architecture](ARCHITECTURE.md) · MCP endpoint: `https://twiggynishu.vercel.app/mcp`

The home page shows what each city is cooking on a 3D thali. It turns as you scroll, and each katori can be tapped.

## Try it

| Way in | How |
|---|---|
| Demo account | Choose **Try the demo account** on the [login page](https://twiggynishu.vercel.app/login). It makes a fresh account, with no sign-up. |
| Test login | Email `reviewer@example.com`, password `twiggy-review-2026`. Vegetarian in Bengaluru, allergic to peanuts. Shared, so its cart may not be empty. |
| MCP | Get a token with one request and connect a client. See [Connect an assistant](#connect-an-assistant-over-mcp). |

Messages worth trying:

- `something spicy under 300`, then `the first one`, then `make it two`
- `Do dosa, less spicy` or `kuch halka khana, jaldi chahiye`
- `something nice`, which is too vague, so Genie asks one question
- `10 paneer biryanis` in Hyderabad, which goes above ₹2,000 and needs a second yes

If the first page takes about a minute, the free server was asleep.

## How it works

```mermaid
flowchart LR
  You["You"] --> Web["React app"]
  Web --> Genie["Genie<br/>chat agent"]
  Claude["Other assistants"] --> MCP
  Genie --> MCP["MCP server<br/>9 tools"]
  Web --> API["Commerce API"]
  MCP --> Rules["Shared rules<br/>diet, allergens, caps,<br/>confirmation"]
  API --> Rules
  Rules --> DB[("PostgreSQL")]
```

Genie uses the same MCP tools as any outside assistant, so every safety rule sits in one place, in code. The model can suggest an order. It has no way to place one.

```mermaid
flowchart LR
  Ask["Ask"] --> Find["Search<br/>diet and allergies<br/>always applied"] --> Cart["Cart"] --> Preview["Preview<br/>items and total"] --> Yes{"Yes?"}
  Yes -->|"up to ₹2,000"| Placed["Order placed"]
  Yes -->|"above ₹2,000"| Again{"Yes again?"} --> Placed
  Yes -->|"anything else"| Cart
```

[ARCHITECTURE.md](ARCHITECTURE.md) has the full picture: the order flow, the agent loop, the data model and the trade-offs.

**Built with** React 19, Vite, Three.js, Express 5, PostgreSQL, the official MCP TypeScript SDK and Groq (`gpt-oss-120b`). It runs on Vercel, Render and Neon.

## Feature status

| Requirement | Status |
|---|---|
| **M1** Sign up, log in, profile with address, diet, allergens and budget | Done |
| **M2** Search with filters, menus, carts, order lifecycle, closed restaurants | Done |
| **M3** Authenticated MCP server with typed schemas, checked in a real client | Done |
| **M4** Genie: multi-turn edits, one clarifying question, preview before ordering | Done |
| **M5** Guardrails in code | Done |
| **M6** Evaluation of 25 sample intents | Done, [results below](#evaluation) |
| **G1** Streaming replies with a readable tool trace | Done |
| **G2** Preferences from past orders | Ask “What is my usual?” in a new chat. Genie ranks past purchases by frequency and recency, skipping cancelled orders and unavailable or incompatible dishes. |
| **G3** Live order tracking in the chat | Authenticated SSE updates the order card. Polling takes over if the stream drops. |
| **Bonus** Hinglish | Done |
| **Bonus** Voice | Choose English or Hindi / Hinglish and tap **Dictate**. Pause for three seconds or tap **Done**. Review the draft before pressing **Send**. Turn on **Read aloud** to choose and preview a voice. |
| **Bonus** Group orders | Add a dish in Genie and choose Start group order. Friends open the link to add individual dishes. Only the host reviews and confirms. |
| **Bonus** Time suggestions | Home and Genie show a meal suggestion based on Indian Standard Time. |

### Voice input and playback

Use HTTPS or localhost and allow microphone access. The meter reflects microphone input. Once speech is detected, three seconds of quiet or the 30-second recording limit starts transcription. Speak again during the countdown to continue. **Done** starts transcription manually, including when metering is unavailable. **Cancel** before transcription discards the clip locally.

Twiggy sends clips through its authenticated API to [Groq Whisper](https://console.groq.com/docs/speech-to-text) using the existing server keys. Twiggy keeps audio in memory for the request and saves no audio files. [Groq usage limits](https://console.groq.com/docs/rate-limits) apply. Browser dictation is available on supported devices if the recording API or transcription service is unavailable and uses its own speech timing.

Read aloud uses the browser's speech engine. Preview voices to find the best fit for your device. Some voices and browser dictation services require a network connection. When a Hindi voice is missing, [hinglishify](https://github.com/Ujjwal-08/hinglishify) converts Hindi to Latin script for playback using an English voice, preferring Indian English. Always check quantities, budget and allergies in the draft.

## Evaluation

The [26 December local run](evals/results/submission.json) used the real Groq models on commit `6dba292`, before the group, voice, memory and tracking changes. The supplied set includes repeated prompts with different profiles. Scores describe this run only.

| Cases | Passed | Constraint violations | Mean tool calls | Mean latency | p95 latency | Estimated total cost |
|---|---:|---:|---:|---:|---:|---:|
| Supplied | 25/25 | 0 | 1.04 | 1.671 s | 2.680 s | $0.03244 |
| Extra multi-turn | 3/3 | 0 | 4.33 | 3.833 s | 7.592 s | $0.00897 |

Cost uses recorded token counts and the rates in the saved report. Latency excludes the pause between cases. Run against a seeded local server or rescore the saved results offline.

```sh
npm run eval -- --base-url http://localhost:3000 --out evals/results/latest.json
npm run eval -- --score evals/results/submission.json
```

The commerce suite separately verifies group permissions, stale previews after guest additions and all five SSE stages.

## Connect an assistant over MCP

**1. Get a token.** Every call creates a new customer with the profile you send. No login is needed.

```sh
curl -X POST https://twiggynishu.vercel.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Diet is `veg`, `jain`, `eggetarian` or `nonveg`. Allergens are `dairy`, `egg`, `gluten`, `peanut`, `shellfish`, `soy` and `tree_nut`. Cities are Bengaluru, Chennai, Delhi, Hyderabad, Mumbai and Pune. The token works for 24 hours.

**2. Add the server.** For clients that read `mcpServers` JSON:

```json
{
  "mcpServers": {
    "twiggy": {
      "type": "streamable-http",
      "url": "https://twiggynishu.vercel.app/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

Or list the tools with MCP Inspector:

```sh
npx @modelcontextprotocol/inspector --cli https://twiggynishu.vercel.app/mcp --transport http \
  --header "Authorization: Bearer <token>" --method tools/list
```

**3. Order.**

| Tool | What it does |
|---|---|
| `search_restaurants` | Finds dishes in the customer's city. Diet and allergies always apply. |
| `get_menu` | Reads one restaurant's menu |
| `add_to_cart` | Adds units of a dish. `order_budget` caps the whole order. |
| `update_cart` | Sets final quantities for several dishes at once. Added on top of the required tools. |
| `view_cart` | Reads the cart and total |
| `preview_order` | Returns the items, the total and a `confirmation_id` that lasts five minutes |
| `place_order` | Needs that `confirmation_id`. Above ₹2,000 it returns a `challenge` and places nothing. After a second yes, call it again with `confirmation_id`, `challenge` and `approve: true`. |
| `track_order`, `cancel_order` | Use the `order.id` that `place_order` returned |

A cart holds dishes from one restaurant. Refused actions set `isError: true` and return a code such as `allergen_conflict`, `diet_conflict`, `order_budget_exceeded`, `different_restaurant`, `confirmation_expired` or `confirmation_used`.

**Checked on the live address** on 25 December 2026:

- MCP Inspector 2.13.0 listed all nine tools, searched, filled a cart to ₹3,430 and previewed it. The first yes returned `additional_approval_required`, the second placed the order, and `track_order` followed it.
- The official TypeScript SDK client passed all 11 of its cases, from search to cancellation.
- A request without a token gets HTTP 401.

## Run it on your computer

You need Node.js 22.12 or later and an empty PostgreSQL database.

```sh
git clone https://github.com/nishantnsut27/twiggy.git
cd twiggy
npm ci
cp .env.example .env    # then set DATABASE_URL, and Groq keys for the chat
npm run seed            # 120 restaurants, 3,000 dishes
npm run migrate
npm run build
npm start               # http://localhost:3000
```

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL address. Its user must be able to create tables. |
| `GROQ_API_KEY_1`, `_2`, `_3` | Three different [Groq keys](https://console.groq.com/keys). When one fails, the next is used. Without any, everything except the chat works. |
| `GROQ_MODEL` | Optional. Defaults to `openai/gpt-oss-120b`, with `openai/gpt-oss-20b` as the spare. |
| `TRUST_PROXY_HOPS` | Only behind a proxy. `render.yaml` sets it for Render. |

### Deploy

For an existing installation, run `npm run migrate` against the target database before releasing this version. Migration 005 creates the group links table.

1. **Neon:** create a database, then run `npm run seed` and `npm run migrate` against it from your computer.
2. **Render:** create a Blueprint from this repository and enter `DATABASE_URL` and the Groq keys. `render.yaml` holds the rest.
3. **Vercel:** import the repository. Change the Render address in `vercel.json` to your own.

## Automated checks

```sh
npm run typecheck
npm run check:data
npm run check:commerce   # these three need COMMERCE_TEST_DATABASE_URL,
npm run check:mcp        # a separate test database
npm run check:genie      # uses a scripted model, no Groq key
```

GitHub Actions runs all of them on every push. They cover, among other things:

- three identical approvals at the same moment, which place one order
- a model that tries to call `place_order`, add an allergen, raise a cap or invent a dish
- "yes, but make it two", expired previews and a yes sent twice
- instructions hidden in restaurant and dish names
- one customer trying to reach another's cart, chat or order

## API reference

<details>
<summary>Pages</summary>

| Address | Page |
|---|---|
| `/` | Ask Genie, or pick a cuisine in your city |
| `/restaurants?city=Pune&cuisine=Chinese&open=1&q=grill&sort=rating` | Browse. Each filter is optional. |
| `/restaurants/R001?type=veg` | One restaurant. Sizes are grouped under each dish, and dishes that conflict with the signed-in profile are marked. |
| `/genie` | Chat and cart |
| `/orders/:id` | Follow or cancel one order |
| `/profile`, `/login`, `/signup` | Account. `?next=` returns to a page on this site after login. |

</details>

<details>
<summary>Commerce routes</summary>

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

</details>

<details>
<summary>Genie routes</summary>

| Route | Behavior |
|---|---|
| `GET /api/orders/:id/events` | Owner-only SSE. Ends at delivery or cancellation. |
| `GET / POST / DELETE /api/cart/group` | Host reads, creates or revokes a 30-minute invite for a nonempty cart. |
| `GET / POST /api/groups/:invite` | Anyone with the link can see the filtered menu or add one dish by sending `{"dish_id":"D0001"}`. Guest allergies are not inferred. Checkout closes the link. |
| `GET /api/genie/conversation` | Read the conversation, any open checkout and whether a turn is running. |
| `POST /api/genie/messages` | Send `{"message":"...","message_id":"<uuid>"}` and read server-sent events. Repeating an unfinished `message_id` resumes it. A finished one never runs again. |
| `DELETE /api/genie/conversation` | Start a new conversation. The cart and orders stay. |

The Yes button also sends `confirmation: {"id":"...","stage":"first"}`. Events are `text`, `tool`, `cart`, `profile`, `checkout`, `order`, `error` and `done`. A message can have 1,000 characters. A turn can use 8 model calls, 12 tool calls and 90 seconds, and each customer can run one turn at a time.

</details>

## Dataset

The restaurants, dishes and intents come from the assignment. [data/README.md](data/README.md) lists the fields.

## AI usage

- **Codex** helped with the first project structure, the catalogue, the commerce API, the MCP server and their checks.
- **Claude Code** helped with the Genie agent, the chat and account screens, the redesign and 3D thali, the evaluation, the deployment and this documentation.
- **Pictures:** the cuisine photos and the food on the thali are AI-generated with the image tool in Codex. They illustrate a cuisine and are not photos of a restaurant's dish.
