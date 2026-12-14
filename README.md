# Pocket

Pocket is three small money tools in one web app, in English, Traditional Chinese and Simplified Chinese:

- **Trips.** A group shares one private link. Anyone can add a cost by typing a sentence ("I paid 3,200 yen for ramen for all of us"), photographing a receipt or filling in a form. Pocket converts currencies at European Central Bank reference rates and works out the fewest payments that settle everyone.
- **Subscriptions.** Drop in up to a year of bank or card statements (CSV, or PDF with selectable text). Pocket lists each subscription, what it costs a month and a year, and what changed: price rises, trials that turned into charges, paying twice, renewals coming up.
- **Paperwork.** Paste or photograph a letter, bill or text message. Pocket says what it is, whether it looks like a scam, how much is owed and by when, and what to do next.

It is a free personal project with no accounts, ads or tracking.

## How it works

The app is a static React site. A Cloudflare Worker with a D1 database stores trips and calls Workers AI. The AI drafts and code checks; nothing the model says reaches the screen unchecked.

| Step | Where it runs | What checks it |
|---|---|---|
| Receipt and letter photos to text | PaddleOCR (PP-OCRv3) on onnxruntime-web, in the browser | The person sees and can edit the text |
| Sentence or receipt text to an expense draft | Gemma 4 26B A4B on Workers AI | zod schema; member names resolved in code; a "$" with a non-dollar currency is marked unsure; the review form before saving |
| Shares, conversion and balances | Shared TypeScript, in whole minor units with BigInt rates | The Worker recomputes every saved cost and rejects any mismatch |
| Settle-up | Exact subset search in a Web Worker | Property tests against brute force |
| Finding subscriptions | Rules in code, in the browser | 15 planted subscriptions in a seed statement |
| Naming unknown merchants | Gemma 4, sent the merchant name only | Shown as a best guess |
| Explaining a document | Gemma 4, sent the text with card, account and Social Security numbers replaced | Amounts and fixed dates must appear in the text; relative deadlines are computed in code with US federal holidays; scam rules can add a warning but never remove one; phone numbers and links not in the document or a fixed directory are dropped |

The model was chosen by comparing five Workers AI models on seed sets: see [eval/bakeoff-stage-a.md](eval/bakeoff-stage-a.md).

### Privacy

Photos, PDFs and statement files never leave the device. Trip data is stored until a trip goes 365 days without a change; deleted costs are kept 30 days. The Worker logs route, status and timing, never request bodies, and limits use a salted hash of the IP address that changes daily. The page makes no requests to any host but its own and the API.

## Repository

```
shared/   money, settle-up, CSV reading, subscription rules, masking, paperwork rules, prompts, schemas
worker/   Cloudflare Worker: trips API, AI routes, budgets and rate limits, D1 migrations
app/      React app, OCR and PDF reading, settle-up worker, three languages
e2e/      Playwright tests (desktop Chromium, 390 px Chromium and WebKit)
eval/     model comparison runner, seed sets and results
data/     merchant directory with cancel steps, official organizations and contact routes
```

## Running it

Node 22 or later.

```sh
npm install
node scripts/fetch-fonts.mjs   # the typeface files are not kept in git
npm test                 # shared rules and the OCR test
npm run test:worker      # Worker API against a local D1
npm run typecheck
npx playwright test      # starts a mock-AI Worker on :8788 and the app on :5174
```

To use the app with live AI, log in with `wrangler login`, create `worker/.dev.vars` with `AI_MODE=live`, `DEV_ROUTES=1`, `ALLOWED_ORIGINS=http://localhost:5173` and an `IP_SALT_SEED`, then run `wrangler dev` in `worker/` and `VITE_API=http://127.0.0.1:8787 npm run dev`.

The OCR test and one browser test read seed receipt photos from outside the repo; set `POCKET_SEEDS` to that folder or they skip.

## Credits

- Text recognition models: PaddleOCR PP-OCRv3 (Apache-2.0), converted to ONNX by the RapidOCR project. See `app/public/models/ocr/NOTICE.txt`.
- Exchange rates: European Central Bank reference rates through Frankfurter.
- Typeface: Chillax by the Indian Type Foundry, from Fontshare. The font files are downloaded at build time and served by the site; they are not in this repository.
