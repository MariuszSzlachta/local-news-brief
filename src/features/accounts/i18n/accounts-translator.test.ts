import assert from "node:assert/strict";
import test from "node:test";
import { polishAccounts } from "@/features/accounts/i18n/accounts-translator";
import en from "@/features/accounts/i18n/en.json" with { type: "json" };
import pl from "@/features/accounts/i18n/pl.json" with { type: "json" };

void test("accepts: normal case", () => {
  assert.equal(polishAccounts("form.fields.codeInstruction", { digits: 8 }), "Wpisz 8 cyfr.");
});
void test("handles: singular and few forms", () => {
  assert.equal(polishAccounts("form.fields.codeInstruction", { digits: 1 }), "Wpisz 1 cyfrę.");
  assert.equal(polishAccounts("form.fields.codeInstruction", { digits: 2 }), "Wpisz 2 cyfry.");
});
void test("rejects: mismatched dictionary keys", () => {
  assert.deepEqual(keys(en), keys(pl));
});

type Catalog = { readonly [key: string]: string | Catalog };

const keys = (value: Catalog | string, prefix = ""): readonly string[] => {
  if (typeof value === "string") {
    return [prefix];
  }
  return Object.entries(value).flatMap(([key, child]) =>
    keys(child, prefix ? `${prefix}.${key}` : key)).toSorted();
};
