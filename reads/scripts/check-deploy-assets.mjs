#!/usr/bin/env node
/**
 * Verify README deploy commands against index.html:
 * - each aws s3 cp local file maps to the exact S3 key the HTML loads
 * - index.html is uploaded last
 */
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const BUCKET_PREFIX = "s3://socialdeskclub.com/";

/** Parse `aws s3 cp <local> s3://socialdeskclub.com/<key>` lines (allows trailing `\`). */
export function parseAwsUploads(readme) {
  const uploads = [];
  const re =
    /aws\s+s3\s+cp\s+(\S+)\s+(s3:\/\/socialdeskclub\.com\/\S+)/g;
  let m;
  while ((m = re.exec(readme)) !== null) {
    const local = m[1];
    const dest = m[2].replace(/\\$/, "");
    assert.ok(
      dest.startsWith(BUCKET_PREFIX),
      `Unexpected dest (must be under ${BUCKET_PREFIX}): ${dest}`
    );
    const key = dest.slice(BUCKET_PREFIX.length); // e.g. reads/app-20260921.js
    uploads.push({ local, dest, key });
  }
  return uploads;
}

/** Local JS/CSS href/src basenames from index.html (not remote URLs). */
export function parseHtmlAssetBasenames(html) {
  return [
    ...new Set(
      [...html.matchAll(/\b(?:href|src)="([^"]+)"/g)]
        .map(m => m[1])
        .filter(ref => !/^(https?:|\/\/|#|data:|mailto:)/i.test(ref))
        .map(ref => ref.split("/").pop())
        .filter(name => /\.(js|css)$/i.test(name))
    ),
  ];
}

/**
 * @param {{ readme: string, html: string, frontendDir?: string }} opts
 * @returns {{ uploads: Array<{local:string,dest:string,key:string}>, expectedKeys: string[] }}
 */
export function verifyDeploy({ readme, html, frontendDir }) {
  const expectedBasenames = parseHtmlAssetBasenames(html);
  assert.ok(expectedBasenames.length > 0, "index.html has no local JS/CSS assets");

  const expectedKeys = expectedBasenames.map(name => `reads/${name}`);
  expectedKeys.push("reads/index.html");

  const uploads = parseAwsUploads(readme);
  assert.ok(uploads.length > 0, "README has no aws s3 cp upload commands");

  const last = uploads[uploads.length - 1];
  assert.equal(
    last.key,
    "reads/index.html",
    `index.html must upload last; last command targets ${last.key}`
  );
  assert.match(
    last.local,
    /(?:^|\/)index\.html$/,
    `Last upload local path must be index.html, got ${last.local}`
  );

  const keyToUpload = new Map();
  for (const u of uploads) {
    assert.ok(
      !keyToUpload.has(u.key),
      `Duplicate upload destination ${u.key}`
    );
    keyToUpload.set(u.key, u);
  }

  for (const key of expectedKeys) {
    const u = keyToUpload.get(key);
    assert.ok(
      u,
      `Missing upload to s3://socialdeskclub.com/${key} (required by HTML / index)`
    );
  }

  for (const u of uploads) {
    if (u.key === "reads/index.html") continue;
    assert.ok(
      expectedKeys.includes(u.key),
      `README uploads ${u.local} → ${u.key}, but index.html does not load that key`
    );
  }

  // Local sources: JS/CSS uploads come from reads/frontend/*; files must exist when checking the real tree.
  if (frontendDir) {
    for (const u of uploads) {
      const base = u.local.split("/").pop();
      const localPath = join(frontendDir, base);
      assert.ok(
        existsSync(localPath),
        `Missing local source for ${u.local} (expected ${localPath})`
      );
    }
  }

  return { uploads, expectedKeys };
}

function main() {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const frontendDir = join(root, "frontend");
  const readme = readFileSync(join(root, "README.md"), "utf8");
  const html = readFileSync(join(frontendDir, "index.html"), "utf8");

  const { uploads } = verifyDeploy({ readme, html, frontendDir });

  console.log("README upload commands match index.html:");
  for (const u of uploads) {
    console.log(`  ${u.local} → ${u.key}${u.key === "reads/index.html" ? " (last)" : ""}`);
  }
}

const isMain =
  process.argv[1] &&
  fileURLToPath(import.meta.url) === process.argv[1];

if (isMain) {
  main();
}
