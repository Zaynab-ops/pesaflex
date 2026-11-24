/**
 * Suggests a spending category from a short text (an M-Pesa counterparty, a receipt merchant or a
 * note). The model is trained in Python (server/ml/train_category_model.py: TF-IDF character
 * n-grams + logistic regression) and exported as JSON; this file applies exactly the same
 * arithmetic as scikit-learn, so no Python service is needed at run time. The student always
 * confirms or changes the suggestion, and corrections are stored for retraining.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

interface Model {
  version: number; test_accuracy: number; ngram_range: [number, number]; sublinear_tf: boolean;
  vocabulary: Record<string, number>; idf: number[]; classes: string[]; coef: number[][]; intercept: number[];
}
let model: Model | null = null;
const load = () => (model ??= JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'ml', 'category-model.json'), 'utf8')) as Model);

/** Same as normalise() in the training script: lower case, letters only, single spaces. */
export const normalise = (s: string) => s.toLowerCase().replace(/[^a-z]+/g, ' ').replace(/ +/g, ' ').trim();

/** scikit-learn's "char_wb" analyser: n-grams inside each word, padded with a space on both sides. */
export function charWbNgrams(text: string, minN: number, maxN: number) {
  const out: string[] = [];
  for (const word of text.split(' ').filter(Boolean)) {
    const w = ` ${word} `;
    for (let n = minN; n <= maxN; n++) {
      let offset = 0;
      out.push(w.slice(offset, offset + n));
      while (offset + n < w.length) { offset++; out.push(w.slice(offset, offset + n)); }
      if (offset === 0) break; // a word shorter than n is counted once
    }
  }
  return out;
}

export interface Prediction { slug: string; confidence: number; ranked: { slug: string; p: number }[] }

export function predictCategory(text: string): Prediction | null {
  const m = load();
  const t = normalise(text);
  if (!t) return null;
  // term counts -> sublinear tf -> tf-idf -> l2 normalisation
  const counts = new Map<number, number>();
  for (const g of charWbNgrams(t, m.ngram_range[0], m.ngram_range[1])) {
    const j = m.vocabulary[g];
    if (j !== undefined) counts.set(j, (counts.get(j) ?? 0) + 1);
  }
  if (!counts.size) return null;
  const x = new Map<number, number>();
  let norm = 0;
  for (const [j, c] of counts) {
    const v = (m.sublinear_tf ? 1 + Math.log(c) : c) * m.idf[j]!;
    x.set(j, v); norm += v * v;
  }
  norm = Math.sqrt(norm);
  // multinomial logistic regression: softmax of the class scores
  const scores = m.classes.map((_, k) => {
    let z = m.intercept[k]!;
    const row = m.coef[k]!;
    for (const [j, v] of x) z += row[j]! * (v / norm);
    return z;
  });
  const max = Math.max(...scores);
  const exps = scores.map((z) => Math.exp(z - max));
  const sum = exps.reduce((a, b) => a + b, 0);
  const ranked = m.classes.map((slug, k) => ({ slug, p: exps[k]! / sum })).sort((a, b) => b.p - a.p);
  return { slug: ranked[0]!.slug, confidence: ranked[0]!.p, ranked: ranked.slice(0, 3) };
}

export const modelInfo = () => { const m = load(); return { version: m.version, testAccuracy: m.test_accuracy, classes: m.classes }; };
