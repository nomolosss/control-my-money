import assert from "node:assert/strict";
import test from "node:test";
import { cardLabel, formatIls, jerusalemMonth, merchantLabel } from "../lib/present.ts";

test("a UTC instant already in the next Jerusalem day is that month", () => {
  assert.equal(jerusalemMonth(new Date("2026-01-31T22:30:00.000Z")), "2026-02");
});

test("merchantLabel uses a display name, then the description, then nothing", () => {
  assert.equal(
    merchantLabel({ merchant_display_name: "Elite Coffee", description: "קפה עלית" }),
    "Elite Coffee",
  );
  assert.equal(merchantLabel({ merchant_display_name: null, description: "קפה עלית" }), "קפה עלית");
  assert.equal(merchantLabel({ merchant_display_name: "  ", description: "קפה עלית" }), "קפה עלית");
  assert.equal(merchantLabel({ merchant_display_name: null, description: null }), "");
  assert.equal(merchantLabel({ merchant_display_name: "  ", description: "  " }), "");
});

test("cardLabel uses a label, otherwise the statement name and last four", () => {
  assert.equal(
    cardLabel({ card_label: "אשראי של אישתי", card_name: "max executive", card_last4: "8110" }),
    "אשראי של אישתי",
  );
  assert.equal(
    cardLabel({ card_label: null, card_name: "max executive", card_last4: "8110" }),
    "max executive 8110",
  );
  assert.equal(
    cardLabel({ card_label: "  ", card_name: "max executive", card_last4: null }),
    "max executive",
  );
  assert.equal(cardLabel({ card_label: null, card_name: null, card_last4: "8110" }), "8110");
  assert.equal(cardLabel({ card_label: null, card_name: "  ", card_last4: "  " }), "");
});

test("formatIls shows two decimals, a space, and the shekel sign", () => {
  assert.equal(formatIls(40), "40.00 ₪");
  assert.equal(formatIls(-500), "-500.00 ₪");
});
