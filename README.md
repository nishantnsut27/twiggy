# Twiggy Genie

Twiggy Genie is a food-ordering project for India AI Open. The planned system has a commerce API, an authenticated MCP endpoint, and a web chat that orders through the same tools.

## Local setup

Use Node.js 22.12 or later and PostgreSQL. Create an empty database named `twiggy`. Copy `.env.example` to `.env` and set `DATABASE_URL` to a connection string for a PostgreSQL user with table creation privileges in that database.

From the repository root, run the following commands.

```sh
npm ci
npm run check:data
npm run seed
npm run typecheck
npm run build
npm start
```

Open [the local catalogue](http://localhost:3000). Select a city, choose a restaurant and filter the menu by dietary type. The seed validates the input before writing and can be repeated without duplicating existing records.

- `GET /api/restaurants?city=Pune` lists restaurants in Pune. Omit the query for all restaurants.
- `GET /api/restaurants/R001/menu?veg_type=veg` lists vegetarian dishes at R001. Supported values are `veg`, `egg` and `nonveg`. Omit the filter for the full menu.
- Unmatched filters return an empty JSON array. An unknown restaurant ID returns HTTP 404.

## Status

- Available: PostgreSQL catalogue, repeatable seed, read-only Express API, React catalogue and dataset validation.
- Planned: account profiles, advanced search, carts, order tracking, MCP, Genie chat, deployment, and end-to-end evaluations.

Dataset fields and source notes are in [data/README.md](data/README.md). The planned components and assignment contract are in [ARCHITECTURE.md](ARCHITECTURE.md).

## AI usage

Codex assisted with the initial project structure, documentation, catalogue implementation and verification.
