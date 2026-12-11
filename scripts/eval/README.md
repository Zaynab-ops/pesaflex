# Evaluation scripts (Chapter Seven)

Run against a local server (API on :4000, built app on :4173) with the demonstration data loaded.

| Script | What it measures | Run with |
|---|---|---|
| latency.mjs | Recalculation, plan load and alert latency (Table 19) | `node latency.mjs` |
| lighthouse-run.mjs | Lighthouse mobile scores on 3G and slow 4G (Table 18) | `npm i lighthouse playwright && node lighthouse-run.mjs` |
| zap-plan.yaml | OWASP ZAP automation plan: spider, passive and active scan (Table 24) | `zap.sh -cmd -autorun zap-plan.yaml` |
| accessibility.mjs | Usability and accessibility: axe-core WCAG 2.2 AA scan of every student screen (light and dark), keyboard, alerts, 360 px fit, reduced motion, plan created by a new student (Section 7.2.3) | `npm i -D @axe-core/playwright playwright && BASE_URL=http://localhost:4999 node accessibility.mjs` |

Receipt reading is evaluated with `server/scripts/ocr-eval.ts` and the category model with `server/ml/train_category_model.py`.

## k6 acceptance and load tests (Section 7.4)

Install k6 (https://grafana.com/docs/k6/latest/set-up/install-k6/), start a test server with M-Pesa in simulation
mode, then run from `scripts/k6`:

| Script | What it does | Run with |
|---|---|---|
| acceptance.js | 15 virtual students each carry out the eight pilot tasks (T1–T8) and four security checks | `k6 run -e STUDENTS=15 acceptance.js` |
| load.js | up to 100 virtual students use the app at once for 3.5 minutes | `k6 run load.js` |

Test server (development mode, new database):
`NODE_ENV=development PORT=4100 APP_URL=http://localhost:4100 CORS_ORIGINS=http://localhost:4100 DARAJA_MODE=simulate DARAJA_SIM_DELAY_MS=1500 node dist/server/src/index.js`
