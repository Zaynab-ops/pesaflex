# Evaluation scripts (Chapter Seven)

Run against a local server (API on :4000, built app on :4173) with the demonstration data loaded.

| Script | What it measures | Run with |
|---|---|---|
| latency.mjs | Recalculation, plan load and alert latency (Table 19) | `node latency.mjs` |
| lighthouse-run.mjs | Lighthouse mobile scores on 3G and slow 4G (Table 18) | `npm i lighthouse playwright && node lighthouse-run.mjs` |
| zap-plan.yaml | OWASP ZAP automation plan: spider, passive and active scan (Table 24) | `zap.sh -cmd -autorun zap-plan.yaml` |

Receipt reading is evaluated with `server/scripts/ocr-eval.ts` and the category model with `server/ml/train_category_model.py`.
