# Expense Tracker — Architecture

## 1. System Overview

```
┌─────────────────────────────────────────────────────────────────┐
│                         User Browser                             │
│                    Next.js App (React)                           │
└────────────────────────────┬────────────────────────────────────┘
                             │
┌────────────────────────────▼────────────────────────────────────┐
│                      Next.js Server                              │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────────────────┐  │
│  │   API       │  │   Excel     │  │   AI Enrichment         │  │
│  │   Routes    │  │   Parser    │  │   Service               │  │
│  └──────┬──────┘  └─────────────┘  └───────────┬─────────────┘  │
│         │                                       │                │
│  ┌──────▼───────────────────────────────────────▼─────────────┐ │
│  │                    Database Layer                           │ │
│  │              SQLite (local) / D1 (Cloudflare)               │ │
│  └─────────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────┐
│                      MCP Server (separate process)               │
│  ┌─────────────────────────────────────────────────────────────┐│
│  │  stdio transport │ read-only │ better-sqlite3               ││
│  └─────────────────────────────────────────────────────────────┘│
└─────────────────────────────────────────────────────────────────┘
```

## 2. Tech Stack Decisions

### 2.1 Frontend: Next.js (App Router)

**Why:**
- User preference for React
- Mature ecosystem
- Excellent TypeScript support
- Easy deployment options

**Structure:**
- App Router for routing
- Server Components for data fetching
- Client Components for interactivity

### 2.2 UI: Tailwind CSS + shadcn/ui

**Why:**
- Rapid development
- Consistent design system
- Accessible components
- Easy customization

### 2.3 Database: SQLite / Cloudflare D1

**Why:**
- Simple deployment (single file for local)
- D1 is SQLite-compatible (easy migration)
- Sufficient for personal use
- Low cost on Cloudflare

**Local:** `better-sqlite3`  
**Cloudflare:** D1 binding

### 2.4 Excel Parsing: SheetJS (xlsx)

**Why:**
- Industry standard
- Handles complex Excel formats
- Good Hebrew support

### 2.5 AI: Cloudflare Workers AI / BYOK

**Options:**
1. Cloudflare Workers AI (integrated, cheap)
2. Groq (fast, cheap)
3. Gemini (good quality)
4. Ollama (fully local)

**Recommendation:** Start with Groq or Gemini (BYOK), add Workers AI later.

### 2.6 Web Search: Cloudflare Web Search API

**Why:**
- Integrated with Cloudflare ecosystem
- No additional API key needed
- Good results for merchant lookup

### 2.7 MCP Server: Official TypeScript SDK

**Why:**
- Standard protocol
- stdio transport for local security
- Read-only by design

## 3. Project Structure

```
expense-tracker/
├── app/
│   ├── (dashboard)/
│   │   ├── layout.tsx
│   │   ├── page.tsx                 # Dashboard
│   │   ├── transactions/
│   │   │   └── page.tsx
│   │   ├── projects/
│   │   │   ├── page.tsx
│   │   │   └── [id]/
│   │   │       └── page.tsx
│   │   ├── goals/
│   │   │   └── page.tsx
│   │   └── import/
│   │       └── page.tsx
│   ├── api/
│   │   ├── transactions/
│   │   │   └── route.ts
│   │   ├── import/
│   │   │   └── route.ts
│   │   ├── projects/
│   │   │   └── route.ts
│   │   ├── goals/
│   │   │   └── route.ts
│   │   └── enrich/
│   │       └── route.ts
│   ├── layout.tsx
│   └── globals.css
├── components/
│   ├── ui/                          # shadcn/ui components
│   ├── transactions/
│   ├── projects/
│   ├── goals/
│   └── dashboard/
├── lib/
│   ├── db.ts                        # Database connection
│   ├── import.ts                    # Excel/CSV parsing
│   ├── enrichment.ts                # AI + web search
│   ├── anomalies.ts                 # Anomaly detection
│   └── utils.ts
├── mcp/
│   ├── server.ts                    # MCP server entry
│   └── tools.ts                     # Tool definitions
├── schema.sql
├── docker-compose.yml
├── Dockerfile
├── package.json
├── tailwind.config.ts
├── tsconfig.json
└── README.md
```

## 4. Data Flow

### 4.1 Import Flow

```
User uploads Excel
        │
        ▼
┌───────────────────┐
│  Parse with       │
│  SheetJS          │
└─────────┬─────────┘
          │
          ▼
┌───────────────────┐
│  Calculate hashes │
│  Check duplicates │
└─────────┬─────────┘
          │
          ▼
┌───────────────────┐
│  Detect Bit       │
│  transfers        │
└─────────┬─────────┘
          │
          ▼
┌───────────────────┐
│  Save to DB       │
└─────────┬─────────┘
          │
          ▼
┌───────────────────┐
│  Queue enrichment │
│  (optional)       │
└───────────────────┘
```

### 4.2 Enrichment Flow

```
Transaction description
        │
        ▼
┌───────────────────┐
│  Web Search API   │
│  (merchant name)  │
└─────────┬─────────┘
          │
          ▼
┌───────────────────┐
│  LLM analyzes     │
│  search results   │
└─────────┬─────────┘
          │
          ▼
┌───────────────────┐
│  Extract:         │
│  - Display name   │
│  - Website        │
│  - Description    │
│  - Confidence     │
└─────────┬─────────┘
          │
          ▼
┌───────────────────┐
│  Update           │
│  transaction      │
└───────────────────┘
```

## 5. Deployment Options

### 5.1 Local (Docker)

```yaml
# docker-compose.yml
services:
  app:
    build: .
    ports:
      - "3000:3000"
    volumes:
      - ./data:/app/data
    environment:
      - DATABASE_PATH=/app/data/expenses.db
```

### 5.2 Cloudflare

- Next.js deployed via `@cloudflare/next-on-pages` or OpenNext
- D1 for database
- Workers AI for LLM
- Web Search API for merchant lookup

### 5.3 Hybrid

- Run locally with SQLite
- Optional sync to Cloudflare D1 (future)

## 6. Security Considerations

### 6.1 Data Storage

- SQLite file stored locally
- No credentials stored (user uploads files manually)
- Optional encryption at rest (future)

### 6.2 MCP Server

- stdio transport only (no network)
- Read-only database connection
- No write tools exposed
- Runs as separate process

### 6.3 AI Enrichment

- User-initiated or opt-in
- No sensitive data sent beyond merchant name
- API keys stored in environment variables

## 7. Performance Considerations

- Index on `transactions.date`, `transactions.card_id`, `transactions.project_id`
- Pagination for transaction lists
- Background enrichment (don't block import)
- Caching for enrichment results (same merchant)
