import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

// Evaluate the helper functions from app.js without a DOM.
const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "app.js"), "utf8");
const start = src.indexOf("function normalizeIsbn");
const end = src.indexOf("function authorsFromOpenLibrary");
assert.ok(start > 0 && end > start);
const slice = src.slice(start, end);
const fn = new Function(`${slice}; return { normalizeIsbn, isbnCheckOk };`);
const { normalizeIsbn, isbnCheckOk } = fn();

assert.equal(normalizeIsbn("978-0-7432-7356-5"), "9780743273565");
assert.equal(isbnCheckOk("9780743273565"), true);
assert.equal(isbnCheckOk("9780743493466"), false);
assert.equal(isbnCheckOk(normalizeIsbn("059035342x")), true);
assert.equal(isbnCheckOk("123"), false);
console.log("isbn helpers ok");
