# Adding a source

Every bank and card file is turned into one JSON document. The loader then inserts the new rows and skips the ones already stored. Uploading last year plus the new month does not create a second copy of last year. Credit cards have their own page: [Adding a credit card](./adding-a-credit-card.md).

Post that JSON as the request body to `POST /api/import`, or teach the server to recognize the bank's file and build the JSON itself. A sample document is in [sources/canonical.example.json](../sources/canonical.example.json).

## The document

```json
{
  "provider": "discount",
  "source": "bank",
  "transactions": [
    {
      "date": "2026-11-25",
      "amount": 1757,
      "currency": "ILS",
      "description": "transfer out",
      "notes": null,
      "category": null,
      "value_date": "2026-11-25",
      "external_id": null,
      "card_last4": null,
      "card_name": null,
      "payee_name": null,
      "is_bit": false
    }
  ]
}
```

| Field | Required | Meaning |
|---|---|---|
| `provider` | yes | Short lowercase name of the bank or card company: `max`, `discount`. |
| `source` | yes | `credit` for a card, `bank` for a checking account. |
| `date` | yes | `YYYY-MM-DD`. The day the movement happened. |
| `amount` | yes | Money out is positive. Money in is negative. See below. |
| `currency` | no | Defaults to `ILS`. |
| `description` | yes | The text from the statement. |
| `notes` | no | Extra text. Not used to decide if a row already exists. |
| `category` | no | A category, if the file has one. |
| `value_date` | no | Value date, when the bank has one. Used to tell two similar rows apart. |
| `external_id` | no | An id that stays the same every time the bank exports the row. |
| `card_last4` | no | Four digits. Creates or reuses a card. |
| `card_name` | no | Name stored on a new card, such as `max executive`. |
| `payee_name` | no | Person on a Bit transfer. |
| `is_bit` | no | `true` when the row is a Bit transfer. |

## Money sign

Positive is money leaving you: a card charge, a transfer out, a fee. Negative is money arriving: salary, a cash deposit, a refund.

Write the JSON with that sign. If the bank file uses the opposite sign, the parser flips it. Discount does. Max already uses a positive charge, so the Max parser does not flip.

## What happens on a repeat upload

The same file bytes are refused. The response is `duplicate_file: true` and nothing is inserted.

A later file with the old rows plus new ones is accepted:

- A row with `external_id` matches that id for the same `provider`, even if the description changed.
- A row without `external_id` matches `provider`, date, amount, description, value date, and card last 4. When several rows are identical, the second copy matches the second copy from the earlier file.
- Notes, category, and the running balance are not part of the match.

Rows that match are counted as `skipped_duplicates`. The others are inserted.

Discount's `אסמכתה` column in the current export is a line counter (`1000`, `999`, `998`, …). It changes when the download is longer, so it is not an `external_id`. The match uses the movement itself. A new reference number on an old salary does not create a second salary.

Use `external_id` only when you have checked that the bank keeps that value across two downloads of the same month.

## What is stored

The ledger keeps source, card, date, amount, currency, description, notes, category, Bit payee, and the match hash. `value_date` is not its own column. When it differs from `date`, the parser puts it in `notes` (`יום ערך 2026-11-23`). The hash still uses the value date, so the match works on the next upload.

## Connect a new bank or card

1. Drop a real sample in `<name>_data_example/` and add that folder to `.gitignore`. Statements stay off the public repo.
2. Add `lib/import-<name>.ts`. Export a function that returns `{ provider, source, transactions }` using `emptyTransaction` from `lib/canonical.ts`.
3. Recognize the file in `lib/parse-upload.ts`. Zip files are Max. Text that contains `תיאור התנועה` is Discount. A body that starts with `{` is this JSON.
4. Add a test that imports a small fixture, then imports the same rows plus one new row with different reference numbers. Expect the old rows to be skipped and the new row to be inserted.
5. Do not put a value in `external_id` until two real downloads show that the value is unchanged.

The loader in `lib/store.ts` is shared. A new source does not get its own insert code.

## Sources that exist now

### Max

Excel workbook from the Max site. `provider` is `max`, `source` is `credit`. The parser reads both sheets, skips the total row, and uses the purchase date (`תאריך עסקה`) and the charge amount (`סכום חיוב`). The billing date is not stored.

### Discount

Checking-account export, tab-separated, UTF-16. `provider` is `discount`, `source` is `bank`.

| Column | Use |
|---|---|
| `תאריך` | `date` |
| `יום ערך` | `value_date` |
| `תיאור התנועה` | `description` |
| `זכות/חובה ₪` | `amount`, sign flipped |
| `ערוץ ביצוע` | `notes` |
| `אסמכתה` | ignored |

A line such as `מקס איט פי חיוב` is the card bill leaving the bank. The Max file has the individual purchases inside that bill. Import both. Adding the bank total to the card total counts those purchases twice. Use the bank rows for money that moved, and the Max rows for what was bought.

## Load the JSON yourself

```bash
curl -X POST --data-binary @sources/canonical.example.json \
  "http://127.0.0.1:3000/api/import?filename=statement.json"
```

A Max workbook or a Discount CSV can be posted the same way. The server picks the parser from the file contents.
