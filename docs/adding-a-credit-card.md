# Adding a credit card

A card file becomes the same JSON document as a bank file. The loader, the repeat-upload rules, and the money sign are in [Adding a source](./adding-a-source.md). This page is only the card case.

`source` is `credit`. `provider` is the card company: `max` today, and later `cal`, `isracard`, or `amex`. A sample document is in [sources/credit-card.example.json](../sources/credit-card.example.json).

## The document

```json
{
  "provider": "max",
  "source": "credit",
  "transactions": [
    {
      "date": "2026-11-15",
      "amount": 159,
      "currency": "ILS",
      "description": "קי אס פי חולון מזרח בע\"מ",
      "notes": null,
      "category": "חשמל ומחשבים",
      "value_date": null,
      "external_id": null,
      "card_last4": "8110",
      "card_name": "max executive",
      "payee_name": null,
      "is_bit": false
    }
  ]
}
```

A card row needs two fields a bank row does not:

| Field | Required for a card | Meaning |
|---|---|---|
| `card_last4` | yes | Four digits. The loader creates the card or reuses the one with those digits. Without it, the charge is stored and attached to no card. |
| `card_name` | no | Printed name, such as `max executive`. Saved only when the card is created. A later file does not rename a card you already have. |

`card_name` is the name from the statement. Your own name is `label`, and it is not part of this JSON. Set it after the import:

```bash
curl -X PATCH http://127.0.0.1:3000/api/cards/1 \
  -H 'content-type: application/json' \
  -d '{"label":"אשראי של אישתי"}'
```

Send `"label": null` to clear it. A later import keeps the label and still leaves `name` as `max executive`. Each charge comes back with both `card_name` and `card_label`.

`date` is the purchase date, not the day the bill is charged. `amount` is the amount you pay in shekels: positive for a charge, negative for a refund or a credit. `description` is the merchant line as printed. `category` is the issuer's category when the file has one.

`external_id` stays empty unless two downloads of the same month show an id that does not change. A row number in the file is not that id.

## Repeat upload

A card export is usually one billing month, not a rolling year. Downloading that month again, or a file that contains some of the same charges, skips the charges already stored and inserts the new ones.

A charge matches `provider`, purchase date, amount, merchant, value date, and `card_last4`. The same merchant and amount twice on the same day and the same card are both kept. The second copy matches the second copy on the next upload.

Notes and category are not part of the match. Fixing a category in the app is not wiped by importing the file again, because the existing row is skipped rather than updated.

## Bit

When the merchant line contains `BIT` or `ביט` and the notes contain `למי:`, the parser sets `is_bit` and `payee_name`. A rule for that payee fills the project and category on the next import. Put the payee in `payee_name` yourself when you build the JSON by hand.

## Max, the card that exists now

Excel from the Max site. `provider` is `max`, `source` is `credit`. Both sheets are read: `עסקאות במועד החיוב` and `עסקאות חו"ל ומט"ח`. The total row `סך הכל` is skipped. The line `8110-max executive` above the table names the card.

| Column | Use |
|---|---|
| `תאריך עסקה` | `date` |
| `שם בית העסק` | `description` |
| `סכום חיוב` | `amount`. Already positive for a charge, so the parser does not flip the sign. |
| `מטבע חיוב` | `currency`. `₪` becomes `ILS`. |
| `קטגוריה` | `category` |
| `4 ספרות אחרונות של כרטיס האשראי` | `card_last4` |
| `הערות` | `notes`. `למי: …` is the Bit payee. |
| `תאריך חיוב` | not stored |
| `סכום עסקה מקורי`, `מטבע עסקה מקורי`, `שער המרה` | not stored |
| `סוג עסקה`, `אופן ביצוע ההעסקה` | not stored |

The billing month in the header (`12/2026`) is the statement, not the purchase date. Purchases from November sit on November dates even when the file is the December bill.

## The bank line is not the card

Discount shows the card bill as one row, for example `מקס איט פי חיוב`. That row is money leaving the checking account. This file is the list of purchases inside that bill. Import both. Do not add them together.

## Connect another card company

1. Drop a real sample in `<name>_data_example/` and add that folder to `.gitignore`.
2. Add `lib/import-<name>.ts`. Return `{ provider: "<name>", source: "credit", transactions }` using `emptyTransaction` from `lib/canonical.ts`. Fill `cardLast4` from the file. Use the purchase date and the shekel charge. Flip the sign only when the file shows charges as negative.
3. Recognize the file in `lib/parse-upload.ts`. Today every `.xlsx` is sent to the Max parser, because a workbook starts with the same bytes. A second card company that also exports Excel has to be chosen by its header row, before `parseMaxWorkbook` runs. A CSV is easier: look for a column name that file has and Max does not.
4. Add a test that imports a small fixture, then imports those charges plus one new charge. The old charges are skipped. Two identical charges in the first file are both still there after the second import.
5. Leave `external_id` empty until two real downloads prove the id is stable.

The insert code in `lib/store.ts` stays as it is.

## Load it

```bash
curl -X POST --data-binary @sources/credit-card.example.json \
  "http://127.0.0.1:3000/api/import?filename=card.json"

curl -X POST --data-binary @statement.xlsx \
  "http://127.0.0.1:3000/api/import?filename=max.xlsx"
```
