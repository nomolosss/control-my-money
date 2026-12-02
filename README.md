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

## Quick Start

```bash
# Clone and install
git clone https://github.com/your-username/expense-tracker.git
cd expense-tracker
npm install

# Run locally
npm run dev

# Run MCP server
npm run mcp
```

## Documentation

- [Specification](./SPEC.md) — Full feature specification
- [Architecture](./ARCHITECTURE.md) — System design and tech decisions
- [Database Schema](./schema.sql) — SQLite schema
- [MCP Server](./MCP.md) — MCP integration details

## License

MIT
