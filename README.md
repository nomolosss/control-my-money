# Expense Tracker

An open-source, self-hosted personal expense tracking application focused on credit card data with AI-powered merchant enrichment, project-based expense grouping, and a local read-only MCP server.

## Features

- **Credit Card Import**: Upload Excel/CSV statements from Israeli banks (Max, Cal, Isracard, etc.)
- **Bank Transfers (עו"ש)**: Import bank statements or add transfers manually
- **Multi-Card Support**: Per-card and unified views
- **AI Merchant Enrichment**: Web search + LLM to identify real business names, websites, and descriptions
- **Bit Transfer Relationships**: Auto-categorize repeated transfers to the same payee
- **Projects**: Group expenses by life projects (motorcycle, car, side business, etc.)
- **Goals**: Project budgets and monthly spending limits
- **Anomaly Detection**: Alert on unusual spending
- **Duplicate Detection**: Prevent importing the same file twice
- **Local MCP Server**: Read-only access for Claude Code, Grok, and other MCP clients

## Tech Stack

| Layer | Technology |
|-------|------------|
| Framework | Next.js (App Router) |
| UI | Tailwind CSS + shadcn/ui |
| Database | SQLite (local) / Cloudflare D1 |
| Excel Parsing | SheetJS (xlsx) |
| AI | Cloudflare Workers AI or BYOK (Groq/Gemini) |
| Web Search | Cloudflare Web Search API |
| MCP | TypeScript + @modelcontextprotocol/sdk (stdio, read-only) |
| Deployment | Docker (local) + optional Cloudflare |

## Branches

- `main` — production
- `development` — day-to-day work

## Quick Start

Requires Node.js 24. The API listens on `127.0.0.1` only.

```bash
git clone git@github.com:nomolosss/control-my-money.git
cd control-my-money
git checkout development
npm install
npm test
npm run dev
```

Import a Max workbook, a Discount CSV, or the [canonical JSON](./sources/canonical.example.json):

```bash
curl -X POST --data-binary @statement.xlsx \
  "http://127.0.0.1:3000/api/import?filename=statement.xlsx"
```

Uploading last year again, plus the new month, inserts only the new rows. See [Adding a source](./docs/adding-a-source.md) for a bank and [Adding a credit card](./docs/adding-a-credit-card.md) for a card.

The database file is `data/expenses.db`. Merchant enrichment, anomaly detection, and the MCP server are not in this version.

## Documentation

- [Specification](./SPEC.md) — Full feature specification
- [Architecture](./ARCHITECTURE.md) — System design and tech decisions
- [Database Schema](./schema.sql) — SQLite schema
- [MCP Server](./MCP.md) — MCP integration details
- [Adding a source](./docs/adding-a-source.md) — JSON format and how to connect another bank
- [Adding a credit card](./docs/adding-a-credit-card.md) — same JSON for a card company, with Max as the example

## License

MIT
