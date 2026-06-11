export function splitSentences(text, mode) {
  const raw = mode === 'segmenter' && typeof Intl !== 'undefined' && Intl.Segmenter
    ? splitWithSegmenter(text)
    : splitWithRegex(text);
  return raw.map(s => s.trim()).filter(s => s.length > 0);
}

function splitWithSegmenter(text) {
  const seg = new Intl.Segmenter(undefined, { granularity: 'sentence' });
  return Array.from(seg.segment(text), s => s.segment);
}

function splitWithRegex(text) {
  // Split after sentence-ending punctuation followed by whitespace + capital/quote
  return text.split(/(?<=[.!?])\s+(?=[A-Z"'])/u);
}
