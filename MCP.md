# MCP server

A local stdio server. Grok or Claude Code looks up the merchant. This process only lists the statement text and stores the friendly name, website, and one-line description they send back.

The database is `data/expenses.db`, or `DATABASE_PATH`. The server does not call a search API or a model.

## Connect

Open this repository, then start the assistant. Both configs spawn `node mcp/server.ts` with the repo as the working directory.

- Claude Code reads [`.mcp.json`](./.mcp.json).
- Grok reads [`.grok/config.toml`](./.grok/config.toml).

```bash
npm run mcp
```

That runs the same process. Stdout is the protocol, so leave it attached to the client.

## Tools

### list_merchants

Merchants grouped by the exact statement description and Bit payee. By default this returns only groups that have no friendly name yet.

```json
{ "only_missing": true, "limit": 50 }
```

`limit` defaults to 50 and stops at 100. A blank payee comes back as `null`. Each group includes `count`, `total`, `first_date`, `last_date`, `category`, `notes`, and `source`.

### set_merchant_enrichment

Writes the enrichment columns on every charge with that exact description. This is the only write. Amount, category, project, and the original description stay as imported.

```json
{
  "description": "קפה עלית",
  "merchant_display_name": "Elite Coffee",
  "merchant_website": "https://example.com",
  "merchant_description": "Coffee shop",
  "enrichment_confidence": 0.8
}
```

`description` and `merchant_display_name` are required. Omit `merchant_website` or `merchant_description` when you do not know them; a later call that omits them clears the previous value. `enrichment_confidence` is optional and must be from 0 to 1.

Pass `payee_name` for one Bit person. Omitting it updates charges whose payee is empty, so two Bit transfers that share a description stay separate.

A description that matches nothing returns a tool error and changes zero rows.

## Not in this server

Transaction search, project totals, goals, and anomaly tools from the original design are not implemented.
