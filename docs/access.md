# Access and the first copy

Production is one Worker behind Cloudflare Access. Do this yourself. Do not commit an email, a service token, a client secret, or an audience value.

## Access

The Zero Trust free plan is enough for one user.

Create one Access application on the hostname you choose. Identity is one-time PIN.

The Include policy is your email, plus one service token. No bypass policy.

Set Wrangler `ACCESS_TEAM` and `ACCESS_AUD` to that application. They are the empty `[vars]` in `wrangler.toml`. Leave `ACCESS_DEV_BYPASS` unset in production.

## Local development

`npm run dev` is `wrangler dev`. Local dev uses an uncommitted `.dev.vars` containing:

```
ACCESS_DEV_BYPASS=1
```

`.dev.vars` is gitignored. Do not commit it.

## Remote database

Create the remote D1 with:

```bash
wrangler d1 create expenses
```

That creates an empty database. Create the tables before the first request. After `wrangler d1 create expenses` and before deploy or the first local page load:

```bash
wrangler d1 execute expenses --local --file=schema.sql
wrangler d1 execute expenses --remote --file=schema.sql
```

Put the id in `database_id` in `wrangler.toml`, then add the hostname route:

```toml
[[routes]]
pattern = "<hostname>"
custom_domain = true
```

Deploy only when you ask. Do not deploy as part of ordinary work in this repo.

## Copy an existing local database

If `data/expenses.db` has rows, copy them with `copyDatabase` onto a local destination:

```bash
node scripts/copy-local-db.ts data/expenses.db /tmp/expenses.sqlite
```

The command prints only the transaction count. It does not print descriptions, payees, or amounts. If the source is missing or has zero transactions, it prints `0` and copies nothing else.

After that schema is already applied, load inserts only:

```bash
sqlite3 /tmp/expenses.sqlite .dump | grep '^INSERT INTO' > /tmp/expenses.sql
wrangler d1 execute expenses --remote --file=/tmp/expenses.sql
```

`/tmp/expenses.sql` is insert statements only: no `BEGIN`, no `COMMIT`, no `CREATE`. `--file` does not accept the sqlite binary. Do not invent a second migration format. The same insert file can be loaded with `--local` when local dev should show the copy. The tables stay the ones `copyDatabase` copies from `schema.sql`: `cards`, `projects`, `goals`, `relationship_rules`, `transactions`, and `imports`.
