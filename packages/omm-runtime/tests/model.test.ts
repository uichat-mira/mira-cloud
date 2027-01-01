import assert from "node:assert/strict";
import { test } from "node:test";
import { modelLimits, validateModelText } from "../src/model.ts";

test("both model transports accept bounded text without repairing incomplete data", () => {
  const text = "文".repeat(modelLimits.characters);
  assert.equal(validateModelText(text), text);
  assert.throws(() => validateModelText(text + "!"));
  assert.throws(() => validateModelText(""));
  // Structured output parsing belongs to the caller, after token settlement.
  assert.equal(validateModelText("{"), "{");
});
