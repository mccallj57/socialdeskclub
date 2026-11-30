#!/usr/bin/env node
/**
 * Ensure S3 upload basenames match what index.html actually loads.
 * Local source files stay app.js / style.css; remote keys are versioned.
 */
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const frontend = join(root, "frontend");
const htmlPath = join(frontend, "index.html");
const html = readFileSync(htmlPath, "utf8");

/** Remote object basename → local source file under reads/frontend/ */
const DEPLOY_MAP = {
  "app-20260921.js": "app.js",
  "style-20260921.css": "style.css",
};

const localRefs = [...html.matchAll(/\b(?:href|src)="([^"]+)"/g)]
  .map(m => m[1])
  .filter(ref => !/^(https?:|\/\/|#|data:|mailto:)/i.test(ref))
  .map(ref => ref.split("/").pop())
  .filter(name => /\.(js|css)$/i.test(name));

const uniqueRefs = [...new Set(localRefs)];

for (const name of uniqueRefs) {
  assert.ok(
    DEPLOY_MAP[name],
    `index.html loads "${name}" but check-deploy-assets DEPLOY_MAP / README upload paths do not include it`
  );
}

for (const [remoteName, localName] of Object.entries(DEPLOY_MAP)) {
  assert.ok(
    uniqueRefs.includes(remoteName),
    `DEPLOY_MAP uploads "${remoteName}" but index.html does not reference it`
  );
  const localPath = join(frontend, localName);
  assert.ok(existsSync(localPath), `Missing local source file ${localName}`);
}

console.log("deploy asset names match index.html:");
for (const [remoteName, localName] of Object.entries(DEPLOY_MAP)) {
  console.log(`  ${localName} → reads/${remoteName}`);
}
console.log("  index.html → reads/index.html (upload last)");
