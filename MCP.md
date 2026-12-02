# MCP Server — Specification

## 1. Overview

A local, read-only MCP (Model Context Protocol) server that allows AI assistants (Claude Code, Grok, Cursor, etc.) to query expense data.

**Key Principles:**
- Local only (stdio transport, no network)
- Read-only (no write operations)
- Separate process from the main app

## 2. Architecture

```
┌─────────────────┐     stdio      ┌─────────────────┐
│  Claude Code    │ ◄────────────► │   MCP Server    │
│  / Grok         │   JSON-RPC     │   (Node.js)     │
└─────────────────┘                └────────┬────────┘
                                            │
                                            │ readonly
                                            ▼
                                   ┌─────────────────┐
                                   │    SQLite DB    │
                                   │  (expenses.db)  │
                                   └─────────────────┘
```

## 3. Transport

**stdio** — The MCP client spawns the server as a child process and communicates via stdin/stdout.

**Configuration (Claude Code / Claude Desktop):**

```json
{
  "mcpServers": {
    "expenses": {
      "command": "node",
      "args": ["./mcp/server.js"],
      "cwd": "/path/to/expense-tracker"
    }
  }
}
```

## 4. Tools

### 4.1 get_transactions

Get transactions with optional filters.

**Input:**
```json
{
  "from_date": "2024-01-01",
  "to_date": "2024-12-31",
  "project_id": 1,
  "card_id": 2,
  "source": "credit",
  "category": "Food",
  "limit": 100
}
```

**Output:**
```json
{
  "transactions": [
    {
      "id": 1,
      "date": "2024-11-15",
      "amount": 250.00,
      "description": "קי אס פי חולון מזרח בע\"מ",
      "merchant_display_name": "KSP Electronics",
      "category": "Electronics",
      "project_id": 1,
      "card_id": 1
    }
  ]
}
```

### 4.2 get_projects_summary

Get spending summary per project.

**Input:**
```json
{
  "from_date": "2024-01-01",
  "to_date": "2024-12-31"
}
```

**Output:**
```json
{
  "projects": [
    {
      "id": 1,
      "name": "Motorcycle",
      "total_spent": 4500.00,
      "transaction_count": 12,
      "budget": 10000.00,
      "remaining": 5500.00
    }
  ]
}
```

### 4.3 get_goals_status

Get current status of all goals.

**Input:** None

**Output:**
```json
{
  "goals": [
    {
      "id": 1,
      "name": "Motorcycle Budget",
      "type": "project",
      "target_amount": 10000.00,
      "spent": 4500.00,
      "remaining": 5500.00,
      "progress_percent": 45
    },
    {
      "id": 2,
      "name": "Monthly Limit",
      "type": "monthly",
      "target_amount": 9000.00,
      "spent": 6200.00,
      "remaining": 2800.00,
      "progress_percent": 69
    }
  ]
}
```

### 4.4 get_spending_by_category

Get spending breakdown by category.

**Input:**
```json
{
  "from_date": "2024-11-01",
  "to_date": "2024-11-30"
}
```

**Output:**
```json
{
  "categories": [
    { "category": "Food", "total": 1500.00, "count": 25 },
    { "category": "Transport", "total": 800.00, "count": 12 },
    { "category": "Electronics", "total": 2500.00, "count": 3 }
  ]
}
```

### 4.5 search_transactions

Search transactions by text.

**Input:**
```json
{
  "query": "KSP",
  "limit": 20
}
```

**Output:**
```json
{
  "transactions": [...]
}
```

### 4.6 get_anomalies

Get detected anomalies.

**Input:**
```json
{
  "from_date": "2024-11-01",
  "limit": 10
}
```

**Output:**
```json
{
  "anomalies": [
    {
      "transaction_id": 42,
      "type": "large_amount",
      "description": "Transaction 3x larger than usual for this merchant",
      "amount": 1500.00,
      "average": 500.00
    }
  ]
}
```

### 4.7 get_bit_transfers

Get Bit transfers, optionally filtered by payee.

**Input:**
```json
{
  "payee_name": "שי קמחי",
  "from_date": "2024-01-01"
}
```

**Output:**
```json
{
  "transfers": [
    {
      "id": 10,
      "date": "2024-11-01",
      "amount": 300.00,
      "payee_name": "שי קמחי",
      "category": "Private Teacher"
    }
  ]
}
```

## 5. Implementation

### 5.1 Server Setup

```typescript
// mcp/server.ts
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import Database from "better-sqlite3";

const db = new Database(process.env.DATABASE_PATH || "./data/expenses.db", {
  readonly: true,
});

const server = new McpServer({
  name: "expense-tracker",
  version: "1.0.0",
});

// Register tools...

const transport = new StdioServerTransport();
await server.connect(transport);
```

### 5.2 Tool Registration Example

```typescript
server.tool(
  "get_transactions",
  "Get transactions with optional filters",
  {
    from_date: z.string().optional(),
    to_date: z.string().optional(),
    project_id: z.number().optional(),
    card_id: z.number().optional(),
    limit: z.number().default(100),
  },
  async ({ from_date, to_date, project_id, card_id, limit }) => {
    const rows = db.prepare(`
      SELECT * FROM transactions
      WHERE date >= ? AND date <= ?
      ${project_id ? "AND project_id = ?" : ""}
      ${card_id ? "AND card_id = ?" : ""}
      ORDER BY date DESC
      LIMIT ?
    `).all(/* params */);

    return {
      content: [{ type: "text", text: JSON.stringify(rows, null, 2) }],
    };
  }
);
```

## 6. Security

| Aspect | Implementation |
|--------|----------------|
| Transport | stdio only (no HTTP) |
| Database | Opened with `readonly: true` |
| Tools | Read-only queries only |
| Network | None |
| Authentication | Not needed (local process) |

## 7. Usage Examples

**Claude Code:**
```
> How much did I spend on the motorcycle project last month?

> Show me all Bit transfers to שי קמחי

> What are my biggest expenses this month?

> Am I on track with my monthly budget?
```

## 8. Future Tools (Not in v1)

- `compare_periods` — Compare spending between two periods
- `get_merchant_history` — All transactions for a specific merchant
- `forecast_spending` — Predict end-of-month spending
