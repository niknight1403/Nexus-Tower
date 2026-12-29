import test from "node:test";
import assert from "node:assert/strict";
import { total } from "../src/cart.js";

test("cart totals include no unexplained starting value", () => {
  assert.equal(total([]), 0);
  assert.equal(total([{ price: 5 }, { price: 7 }]), 12);
});
