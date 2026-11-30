import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { verifyDeploy } from "./check-deploy-assets.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const readme = readFileSync(join(root, "README.md"), "utf8");
const html = readFileSync(join(root, "frontend", "index.html"), "utf8");
const frontendDir = join(root, "frontend");

// Real README must pass.
{
  const { uploads } = verifyDeploy({ readme, html, frontendDir });
  assert.equal(uploads[uploads.length - 1].key, "reads/index.html");
  assert.ok(uploads.some(u => u.key === "reads/app-20260921.js"));
  console.log("check-deploy-assets real README ok");
}

// Regression: only change the app destination back to reads/app.js → check must fail.
{
  const broken = readme.replace(
    "s3://socialdeskclub.com/reads/app-20260921.js",
    "s3://socialdeskclub.com/reads/app.js"
  );
  assert.notEqual(broken, readme, "README must contain the versioned app destination to mutate");
  assert.ok(
    broken.includes("s3://socialdeskclub.com/reads/app.js"),
    "mutated README should target reads/app.js"
  );
  assert.ok(
    !broken.includes("s3://socialdeskclub.com/reads/app-20260921.js"),
    "mutated README should no longer target reads/app-20260921.js"
  );

  let failed = false;
  try {
    verifyDeploy({ readme: broken, html, frontendDir });
  } catch (err) {
    failed = true;
    assert.match(
      String(err.message),
      /app-20260921\.js|does not load that key|Missing upload/i,
      `unexpected failure message: ${err.message}`
    );
  }
  assert.equal(failed, true, "check must fail when README uploads app.js instead of app-20260921.js");
  console.log("check-deploy-assets README app.js regression ok");
}
