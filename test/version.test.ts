import test from "node:test";
import assert from "node:assert/strict";

import { SCHEMA_VERSION, VERSION } from "../src/index.js";

test("runtime version shares engine major.minor with schema version", () => {
  assert.deepEqual(VERSION.split(".").slice(0, 2), SCHEMA_VERSION.split(".").slice(0, 2));
});
