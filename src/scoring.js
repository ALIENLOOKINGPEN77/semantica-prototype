// Vectors are pre-normalized (unit length), so cosine = dot product
export function cosine(a, b) {
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot;
}

export function scoreAll(sentenceVecs, queryVec, negVecs) {
  return sentenceVecs.map(sv => {
    const sim = cosine(sv, queryVec);
    if (negVecs.length === 0) return sim;
    const maxNeg = Math.max(...negVecs.map(nv => cosine(sv, nv)));
    return sim - maxNeg;
  });
}

export function normalize(scores, mode) {
  if (mode === 'minmax') {
    const min = Math.min(...scores);
    const max = Math.max(...scores);
    const range = max - min;
    if (range === 0) return scores.map(() => 0.5);
    return scores.map(s => (s - min) / range);
  }

  // z-score → sigmoid so output stays in (0, 1)
  const n = scores.length;
  const mean = scores.reduce((a, b) => a + b, 0) / n;
  const variance = scores.reduce((a, b) => a + (b - mean) ** 2, 0) / n;
  const std = Math.sqrt(variance);
  if (std === 0) return scores.map(() => 0.5);
  return scores.map(s => 1 / (1 + Math.exp(-(s - mean) / std)));
}
