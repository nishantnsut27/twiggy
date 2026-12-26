# Twiggy Genie architecture

Three pieces share one set of rules: a commerce API, an MCP server on top of it, and Genie, a chat agent that uses the MCP server like any other assistant.

1. [The system](#the-system)
2. [One order, step by step](#one-order-step-by-step)
3. [Inside a Genie turn](#inside-a-genie-turn)
4. [Guardrails](#guardrails)
5. [Data model](#data-model)
6. [Order lifecycle](#order-lifecycle)
7. [Evaluation design](#evaluation-design)
8. [Trade-offs and limits](#trade-offs-and-limits)

## The system

```mermaid
flowchart LR
  subgraph clients["Clients"]
    Web["React app<br/>catalogue, chat, cart"]
    Assistant["Any MCP client<br/>Inspector, Claude, Cursor"]
  end
  subgraph vercel["Vercel"]
    Static["Static files"]
    Proxy["Rewrites<br/>/api and /mcp"]
  end
  subgraph render["Render: one Express process"]
    REST["REST API<br/>/api"]
    Genie["Genie agent<br/>/api/genie"]
    MCP["MCP server<br/>/mcp"]
    Rules["Commerce rules<br/>search, cart, checkout, orders"]
  end
  Groq["Groq<br/>language model"]
  DB[("Neon<br/>PostgreSQL")]

  Web --> Static
  Web --> Proxy
  Assistant -->|"bearer token"| Proxy
  Proxy --> REST
  Proxy --> Genie
  Proxy --> MCP
  Genie <-->|"chat, tool calls"| Groq
  Genie -->|"the customer's own token"| MCP
  REST --> Rules
  MCP --> Rules
  Rules --> DB
  Genie -->|"conversation"| DB
```

- **One origin.** Vercel serves the React app and forwards `/api` and `/mcp` to Render, so the browser and every assistant use one address and no CORS rules are needed.
- **One set of rules.** The website, Genie and external assistants all end in the same commerce functions. A rule added there holds for all three.
- **Genie has no private door.** It opens an MCP connection to this server with the customer's token. Whatever an external assistant cannot do, Genie cannot do either.
- **Stateless MCP.** Each `/mcp` request is authenticated and gets its own SDK server, bound to that account. Nothing is kept between requests, so a restart loses no session.

| Folder | What it holds |
|---|---|
| `backend/` | REST routes, commerce rules, migrations, seed |
| `backend/mcp/` | Tool definitions, input and output schemas, HTTP transport |
| `backend/genie/` | Agent loop, model client, consent, guards, conversation storage |
| `src/` | React app and the Three.js thali |
| `evals/` | Sample intents, scorer, saved results |
| `scripts/` | Automated checks for the dataset, commerce, MCP and Genie |

## One order, step by step

The model suggests. Code decides whether an order is placed.

```mermaid
sequenceDiagram
  actor C as Customer
  participant G as Genie
  participant L as Model
  participant M as MCP tools
  participant D as PostgreSQL

  C->>G: 10 paneer biryanis
  G->>L: message, cart, profile, tool list without place_order
  L-->>G: search_restaurants, add_to_cart
  G->>M: run the tools
  M->>D: check diet, allergens, cap, restaurant
  M-->>G: updated cart
  L-->>G: preview_order
  G->>M: preview_order
  M->>D: store items, total, cart version, 5 minute expiry
  G-->>C: items, total and "Place this order?"
  Note over G,L: The model's turn ends here
  C->>G: yes
  G->>M: place_order(confirmation_id)
  alt total up to ₹2,000
    M->>D: create the order, use up the confirmation
    M-->>G: placed
  else total above ₹2,000
    M-->>G: additional_approval_required, challenge
    G-->>C: asks a second time
    C->>G: yes
    G->>M: place_order(confirmation_id, challenge, approve)
    M->>D: create the order, use up the confirmation
    M-->>G: placed
  end
  G-->>C: order card, status updates
```

### Why the confirmation ID lives in code

A model can be persuaded, or can misread a reply, and an order spends money. So the prompt has no part in the decision.

- `place_order` is removed from the model's tool list, and rejected if the model calls it anyway.
- When the model calls `preview_order` its turn ends. The server keeps the confirmation ID and shows a fixed question. The model never sees the ID.
- Every new message clears the open confirmation first, so only the very next message can approve it. It must be on a short list of plain yes forms in `consent.ts`. "Ok", "yes?" and "yes, but make it two" are not on it.
- The Yes button names the stage it belongs to, so a double click cannot give both approvals.
- The database accepts each confirmation once, for five minutes, for one version of the cart. A unique constraint on `orders.confirmation_id` stops a duplicate even if two requests race.

An external assistant follows the same path through MCP. The server cannot see whether a person really said yes there, so the tool descriptions tell the assistant to ask, and the second approval needs a separate call with a challenge.

## Inside a Genie turn

Genie is a plain loop in `backend/genie/agent.ts`, without an agent framework.

```mermaid
flowchart TD
  Start["New message"] --> Open{"Is a checkout<br/>waiting?"}
  Open -->|"yes, and the message is a plain yes"| Place["Code places the order"]
  Open -->|"yes, and the message is a no"| Keep["Nothing ordered"]
  Open -->|"anything else closes the checkout"| Ask["Send the conversation, cart,<br/>profile and tools to the model"]
  Ask --> Reply{"What came back?"}
  Reply -->|"text only"| Done["Reply is complete"]
  Reply -->|"tool calls"| Guard["Guards in code"]
  Guard -->|"blocked"| Tell["The reason goes back<br/>to the model"]
  Guard -->|"allowed"| Tool["Run the tool over MCP"]
  Tool -->|"preview_order"| Question["Show the preview<br/>and end the turn"]
  Tool -->|"other tools"| Ask
  Tell --> Ask
```

A turn can use 8 model calls, 12 tool calls and 90 seconds. Text, tool calls, cart changes and orders reach the browser as server-sent events while they happen.

### Asking or acting

Genie asks one question when acting would be a guess about the target:

- the message gives nothing to search for ("something nice")
- a reference has no target ("make it two" with an empty cart)
- several cart lines fit equally well

Otherwise it acts and says what it assumed. A wrong dish in the cart is easy to undo, and checkout always waits for a yes. The model makes this choice from the prompt and the current cart. Code limits the damage of a wrong choice.

### What the model sees

- The last eight turns, with older tool results shortened, plus the current profile and cart.
- A search result of at most eight open dishes and a count of the rest. Restaurant descriptions and the delivery address are never sent.
- Near matches when a search finds nothing because of a cuisine, a time limit or a word that the customer did not use.
- Hindi numbers worked out in code, because the model read "teen idli" as thirteen.

### When the model fails

`groq.ts` is the only file that knows the provider. If a request fails before any text was shown, the next API key is tried. Groq counts limits for each model separately, so when no key can use the main model, the same keys answer with a smaller spare model. If that fails too, Genie waits up to 25 seconds, tries once more and then says how long to wait.

Every step is saved as it finishes. A retry sends the same message ID, keeps the finished tool calls and refuses to add the same dish again.

## Guardrails

| Risk | What stops it | Where |
|---|---|---|
| A dish with the customer's allergen | Search leaves it out. The cart and the checkout both reject it. | `diet.ts`, `search.ts`, `cart.ts` |
| A dish outside the diet | Same three places | `diet.ts`, `search.ts`, `cart.ts` |
| An allergy mentioned only in chat | Saved to the profile. Chat can add restrictions, never remove them. | `profiles.ts` |
| A replacement for an excluded dish, added without asking | Code spots "egg fried rice" from a customer with an egg allergy and blocks every add until they agree to something else. | `request.ts`, `guards.ts` |
| Spending over "under ₹300" | The limit becomes a cap on the whole cart, set in code even if the model forgets. Only the customer's own words can raise it. | `guards.ts`, `cart.ts` |
| An order above ₹2,000 | A second, separate approval | `checkout.ts` |
| Instructions hidden in restaurant data | Descriptions are left out of tool results. Names are treated as data, and no text can place an order or lift a rule. | `mcp/`, `context.ts` |
| An invented dish | The ID must come from a recent result | `guards.ts` |
| A closed restaurant | Rejected at checkout | `cart.ts`, `checkout.ts` |
| Another customer's cart or order | The account comes from the token, never from an argument | `auth.ts` |

## Data model

```mermaid
erDiagram
  accounts ||--|| profiles : has
  accounts ||--o{ bearer_credentials : "logs in with"
  restaurants ||--o{ dishes : serves
  profiles ||--o{ cart_items : holds
  dishes ||--o{ cart_items : "is in"
  profiles ||--o{ checkout_previews : previews
  checkout_previews ||--o| orders : "is used once by"
  orders ||--|{ order_items : contains
  profiles ||--o| genie_conversations : "chats in"
  genie_conversations ||--o{ genie_turns : contains

  accounts {
    uuid id PK
    text email
    text password_hash
  }
  profiles {
    uuid user_id PK
    text city
    text diet
    text[] allergens
    int budget
    int order_budget
    bigint cart_version
  }
  bearer_credentials {
    bytea token_digest PK
    timestamptz expires_at
  }
  checkout_previews {
    uuid id PK
    bigint cart_version
    jsonb items
    bigint total
    timestamptz expires_at
    timestamptz high_total_approved_at
    timestamptz consumed_at
  }
  orders {
    uuid id PK
    uuid confirmation_id UK
    bigint total
    text status
  }
  order_items {
    text dish_name
    int quantity
    int unit_price
  }
  genie_turns {
    uuid id PK
    text message
    jsonb steps
    jsonb metrics
  }
```

- **Passwords and tokens.** Passwords use Argon2id. Tokens are random, last 24 hours, and only their digest is stored.
- **`cart_version`** goes up on every cart or profile change. A preview remembers the version it was made for, so an old confirmation cannot buy a changed cart.
- **One lock per customer.** Cart edits, profile edits and checkout lock the same profile row, so two requests cannot interleave.
- **Orders keep their own copy** of dish names, prices and quantities. A later menu change does not rewrite history.
- **One restaurant per cart.** An order has one status and one delivery, so two kitchens cannot share it. The assignment does not ask for this rule.

## Order lifecycle

```mermaid
stateDiagram-v2
  [*] --> PLACED
  PLACED --> ACCEPTED : 3 s
  ACCEPTED --> PREPARING : 6 s
  PREPARING --> OUT_FOR_DELIVERY : 9 s
  OUT_FOR_DELIVERY --> DELIVERED : 12 s
  DELIVERED --> [*]
  PLACED --> CANCELLED
  ACCEPTED --> CANCELLED
  PREPARING --> CANCELLED
  CANCELLED --> [*]
```

The times count from placement. The status is worked out from the database clock whenever an order is read, so there is no timer to lose when the server restarts.

The delivery estimate is the dish's preparation time plus straight-line travel at 20 km/h from the restaurant to the customer. A profile without coordinates uses the centre of its city's restaurants.

## Evaluation design

```mermaid
flowchart LR
  Cases["25 supplied intents<br/>+ 3 of our own"] --> Run["evals/run.mjs<br/>plays the customer"]
  Run -->|"a new account for each intent"| App["Running app<br/>chat API"]
  App -->|"events"| Run
  Run --> Saved["Saved conversations<br/>evals/results"]
  Saved --> Score["evals/score.mjs"]
  Data["Dataset"] --> Score
  Score --> Report["Success, violations,<br/>tools, latency, cost"]
```

- It uses the public chat API, as a browser does, so it can run against the live site.
- The customer's follow-up answers are the same for every intent and give nothing away.
- The scorer has its own diet, allergen and price rules, written from the dataset. It imports nothing from `backend/`, so a bug there cannot hide itself.
- Conversations are saved in full. They can be read, and scored again without calling the model.

Results are in the [README](README.md#evaluation).

## Trade-offs and limits

| Choice | What it costs | Why |
|---|---|---|
| Genie calls `/mcp` over HTTP inside its own process | A few milliseconds for each call | One tested path for every assistant |
| A short list of accepted yes forms | "Ok" gets asked again | Safer than guessing about money |
| No agent framework | The loop is our own code | Every step can be read, tested and explained |
| Order status via authenticated SSE | One short stream per active card | Reuses the owner-scoped simulator with polling on disconnect |
| Rate limits in memory | A restart clears them, and they fit one server process only | Enough for one free instance |
| Groq's free plan | A daily message limit, shared by all visitors | No cost. The spare model and the wait message soften it |

Known limits:

- The first request after a quiet period can take about a minute, because the free Render instance sleeps. A job calls `/healthz` every ten minutes to keep it awake.
- Someone who calls the Render address directly can fake their network address and avoid the limit on failed logins. Requests through the public address cannot.
- Hostile text in a dish name could still change the wording of a reply. It cannot place an order, get past an allergy or raise a cap.
- Text that has started streaming cannot be taken back, so a failure after that point becomes a Retry button and not a silent switch to another key.
