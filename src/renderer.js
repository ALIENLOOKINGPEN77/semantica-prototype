import hljs from 'highlight.js/lib/core';
import hljsJS from 'highlight.js/lib/languages/javascript';
import hljsTS from 'highlight.js/lib/languages/typescript';
import hljsPY from 'highlight.js/lib/languages/python';

hljs.registerLanguage('javascript', hljsJS);
hljs.registerLanguage('typescript', hljsTS);
hljs.registerLanguage('python', hljsPY);

// Cool-to-warm: blue (hue 240) → green → yellow → red (hue 0)
function colorFromScore(score) {
  const hue = Math.round(240 - score * 240);
  return `hsla(${hue}, 90%, 55%, ${score.toFixed(3)})`;
}

const HLJS_LANG = { typescript: 'typescript', tsx: 'typescript', javascript: 'javascript', python: 'python' };

export function renderCodeChunks(container, chunks, rawScores, normalizedScores, lang = 'typescript') {
  container.innerHTML = '';
  const frag = document.createDocumentFragment();
  const hljsLang = HLJS_LANG[lang] ?? 'typescript';

  chunks.forEach((chunk, i) => {
    const wrapper = document.createElement('div');
    wrapper.className = 'chunk';
    wrapper.dataset.index = i;
    wrapper.dataset.norm = normalizedScores[i].toFixed(4);

    const meta = document.createElement('div');
    meta.className = 'chunk-meta';

    const metaName = document.createElement('span');
    metaName.className = 'chunk-meta-name';
    const typLabel = chunk.type.replace(/_/g, ' ');
    metaName.textContent = `${typLabel} · ${chunk.name} · lines ${chunk.startLine + 1}–${chunk.endLine + 1}`;

    const metaScore = document.createElement('span');
    metaScore.className = 'chunk-meta-score';
    metaScore.textContent = `cosine: ${rawScores[i].toFixed(3)} | final: ${normalizedScores[i].toFixed(3)}`;

    meta.appendChild(metaName);
    meta.appendChild(metaScore);

    const pre = document.createElement('pre');
    const code = document.createElement('code');
    code.classList.add('hljs');
    let highlighted;
    try {
      highlighted = hljs.highlight(chunk.text, { language: hljsLang });
    } catch {
      highlighted = { value: chunk.text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') };
    }
    code.innerHTML = highlighted.value;
    pre.appendChild(code);

    wrapper.appendChild(meta);
    wrapper.appendChild(pre);
    frag.appendChild(wrapper);
  });

  container.appendChild(frag);
}

export function applyCodeThreshold(container, normalizedScores, threshold) {
  const wrappers = container.querySelectorAll('.chunk');
  wrappers.forEach((wrapper, i) => {
    const score = normalizedScores[i];
    if (score < threshold) {
      wrapper.style.setProperty('--chunk-bg', 'transparent');
      wrapper.style.opacity = '0.2';
    } else {
      const denom = 1 - threshold;
      const remapped = denom < 0.001 ? 1 : (score - threshold) / denom;
      const hue = Math.round(240 - Math.min(1, remapped) * 240);
      wrapper.style.setProperty('--chunk-bg', `hsla(${hue}, 70%, 88%, 0.65)`);
      wrapper.style.opacity = '1';
    }
  });
}

export function renderSpans(container, sentences, rawScores, normalizedScores) {
  container.innerHTML = '';
  const frag = document.createDocumentFragment();

  sentences.forEach((sentence, i) => {
    const wrapper = document.createElement('span');
    wrapper.className = 'sentence';
    wrapper.dataset.index = i;

    const textSpan = document.createElement('span');
    textSpan.className = 'sentence-text';
    textSpan.textContent = sentence;

    const tipSpan = document.createElement('span');
    tipSpan.className = 'score-tip';
    tipSpan.textContent = `cosine: ${rawScores[i].toFixed(3)} | final: ${normalizedScores[i].toFixed(3)}`;

    wrapper.appendChild(textSpan);
    wrapper.appendChild(tipSpan);
    frag.appendChild(wrapper);
    frag.appendChild(document.createTextNode(' '));
  });

  container.appendChild(frag);
}

export function applyThreshold(container, normalizedScores, threshold) {
  const wrappers = container.querySelectorAll('.sentence');
  wrappers.forEach((wrapper, i) => {
    const score = normalizedScores[i];
    const textSpan = wrapper.querySelector('.sentence-text');
    if (score < threshold) {
      textSpan.style.backgroundColor = 'transparent';
    } else {
      const denom = 1 - threshold;
      const remapped = denom < 0.001 ? 1 : (score - threshold) / denom;
      textSpan.style.backgroundColor = colorFromScore(Math.min(1, remapped));
    }
  });
}
