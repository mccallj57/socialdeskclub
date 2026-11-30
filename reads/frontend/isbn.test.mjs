import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

// Evaluate helper functions from app.js without a browser DOM.
const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "app.js"), "utf8");

function extract(startMarker, endMarker) {
  const start = src.indexOf(startMarker);
  const end = src.indexOf(endMarker);
  assert.ok(start > 0 && end > start, `slice ${startMarker}`);
  return src.slice(start, end);
}

const isbnSlice = extract("function normalizeIsbn", "function authorsFromOpenLibrary");
const { normalizeIsbn, isbnCheckOk } = new Function(`${isbnSlice}; return { normalizeIsbn, isbnCheckOk };`)();

assert.equal(normalizeIsbn("978-0-7432-7356-5"), "9780743273565");
assert.equal(isbnCheckOk("9780743273565"), true);
assert.equal(isbnCheckOk("9780743493466"), false);
assert.equal(isbnCheckOk(normalizeIsbn("059035342x")), true);
assert.equal(isbnCheckOk("123"), false);

// Minimal DOM stub for escapeHtml.
globalThis.document = {
  createElement() {
    let text = "";
    return {
      set textContent(v) { text = v == null ? "" : String(v); },
      get textContent() { return text; },
      get innerHTML() {
        return text
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;");
      },
    };
  },
};

const escapeSlice = extract("function escapeHtml", "// --- Auth ---");
const { escapeHtml, safeHttpsUrl, safeIsbn, attrUrl } = new Function(
  `${isbnSlice}\n${escapeSlice}; return { escapeHtml, safeHttpsUrl, safeIsbn, attrUrl };`
)();

assert.equal(safeHttpsUrl("javascript:alert(1)"), "");
assert.equal(safeHttpsUrl("data:text/html,x"), "");
assert.equal(safeHttpsUrl("http://covers.openlibrary.org/b/id/1-L.jpg"), "https://covers.openlibrary.org/b/id/1-L.jpg");
assert.equal(safeHttpsUrl("ftp://example.com/x"), "");
assert.equal(
  safeHttpsUrl("https://covers.openlibrary.org/b/isbn/9780743273565-M.jpg"),
  "https://covers.openlibrary.org/b/isbn/9780743273565-M.jpg"
);
// URL parser percent-encodes quotes; still https-only, and attrUrl HTML-escapes the value.
assert.equal(safeHttpsUrl('https://evil.example/"onload=alert(1)').startsWith("https://evil.example/"), true);
assert.equal(attrUrl('https://evil.example/"onload=alert(1)').includes('"'), false);
assert.equal(safeIsbn('9780743273565"><img src=x onerror=alert(1)>'), "");
assert.equal(safeIsbn("9780743273565"), "9780743273565");
assert.ok(attrUrl("https://example.com/a.png").includes("https://example.com/a.png"));
assert.equal(attrUrl("javascript:alert(1)"), "");
assert.ok(escapeHtml(`"><img src=x onerror=alert(1)>`).includes("&quot;"));

console.log("isbn helpers ok");
console.log("xss helpers ok");
