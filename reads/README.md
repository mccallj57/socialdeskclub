# Social Desk Club Reads

Frontend for **Reads as Deeds** (`https://socialdeskclub.com/reads/`). Member auth and book storage stay on the existing Reads API:

`https://i0u0tcrbfb.execute-api.us-west-2.amazonaws.com`

## ISBN lookup fix

Add Book → By ISBN now:

1. Normalizes hyphens/spaces and validates ISBN-10 / ISBN-13 check digits locally
2. Calls `GET /api/search/isbn/{isbn}`
3. If the API cannot resolve the book, falls back to Open Library in the browser
4. Offers **Manual Entry** (and the “Add this book manually instead” button) when lookup still fails
5. Ignores stale ISBN/title lookup results after a newer search, tab change, or closing the modal

The Manual Entry tab and fallback button were present in the HTML but previously had no JavaScript handlers.

## Deploy frontend only

`index.html` loads versioned asset names (`app-20260921.js`, `style-20260921.css`). Local sources stay `app.js` / `style.css`; upload them under those remote names, then upload `index.html` last.

From an AWS account that can write the site bucket (`us-west-2`, `s3://socialdeskclub.com`):

```bash
# Fail if README / upload paths drift from what index.html references
node reads/scripts/check-deploy-assets.mjs

aws s3 cp reads/frontend/app.js s3://socialdeskclub.com/reads/app-20260921.js \
  --content-type application/javascript --cache-control no-cache
aws s3 cp reads/frontend/style.css s3://socialdeskclub.com/reads/style-20260921.css \
  --content-type text/css --cache-control no-cache
aws s3 cp reads/frontend/index.html s3://socialdeskclub.com/reads/index.html \
  --content-type text/html --cache-control no-cache
```

Invalidate CloudFront for `/reads/*` if the distribution caches these objects.

## Local smoke check

```bash
node reads/frontend/isbn.test.mjs
node reads/scripts/check-deploy-assets.mjs
node reads/scripts/check-deploy-assets.test.mjs
cd reads/frontend && python3 -m http.server 8765 --bind 127.0.0.1
```

API CORS allows `socialdeskclub.com` origins; for localhost testing, exercise lookup via curl or the live site after deploy.
