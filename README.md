# Expense Tracker

An open-source, self-hosted personal expense tracking application focused on credit card data, project-based expense grouping, and a local MCP server so an assistant can name merchants.

## Features

- **Credit Card Import**: Upload Excel/CSV statements from Israeli banks (Max, Cal, Isracard, etc.)
- **Bank Transfers (עו"ש)**: Import bank statements or add transfers manually
- **Multi-Card Support**: Per-card and unified views
- **Merchant Enrichment**: An assistant looks up the business and writes the friendly name, website, and description through MCP
- **Bit Transfer Relationships**: Auto-categorize repeated transfers to the same payee
- **Projects**: Group expenses by life projects (motorcycle, car, side business, etc.)
- **Goals**: Project budgets and monthly spending limits
- **Anomaly Detection**: Alert on unusual spending
- **Duplicate Detection**: Prevent importing the same file twice
- **Local MCP Server**: Claude Code and Grok list unnamed merchants and save the name they find

## Tech Stack

| Layer | Technology |
|-------|------------|
| Framework | Next.js (App Router) |
| UI | Tailwind CSS + shadcn/ui |
| Database | SQLite (local) / Cloudflare D1 |
| Excel Parsing | SheetJS (xlsx) |
| AI | Cloudflare Workers AI or BYOK (Groq/Gemini) |
| Web Search | Cloudflare Web Search API |
| MCP | Node stdio server, no extra package |
| Deployment | Docker (local) + optional Cloudflare |

## Branches

- `main` — production
- `development` — day-to-day work

## Quick Start

Requires Node.js 24.

```bash
git clone git@github.com:nomolosss/control-my-money.git
cd control-my-money
git checkout development
npm install
npm test
npm run dev
```

`npm run dev` runs Wrangler (`wrangler dev`). The site shows the month and loads a file. Access, the remote database, and copying an existing local file are in [Access](./docs/access.md).

Naming happens only when Grok or Claude Code is run. Open this folder in either one. See [MCP Server](./MCP.md). `npm run mcp` starts the local server.

Uploading last year again, plus the new month, inserts only the new rows. See [Adding a source](./docs/adding-a-source.md) for a bank and [Adding a credit card](./docs/adding-a-credit-card.md) for a card. Anomaly detection is not in this version.

## Documentation

- [Specification](./SPEC.md) — Full feature specification
- [Architecture](./ARCHITECTURE.md) — System design and tech decisions
- [Database Schema](./schema.sql) — SQLite schema
- [MCP Server](./MCP.md) — MCP integration details
- [Access](./docs/access.md) — Cloudflare Access, Wrangler dev, and copying a local database
- [Adding a source](./docs/adding-a-source.md) — JSON format and how to connect another bank
- [Adding a credit card](./docs/adding-a-credit-card.md) — same JSON for a card company, with Max as the example

## License

MIT
