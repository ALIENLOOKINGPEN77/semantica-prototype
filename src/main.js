import { loadEmbedder, embed, loadReranker, rerank } from './embeddings.js';
import { splitSentences } from './splitter.js';
import { scoreAll, normalize } from './scoring.js';
import { renderSpans, applyThreshold } from './renderer.js';
import './style.css';

const $ = id => document.getElementById(id);
const qs = sel => document.querySelector(sel);
const qsAll = sel => document.querySelectorAll(sel);

let sentences = null;
let cachedRawScores = null;
let cachedNormalized = null;

const textInput = $('text-input');
const fileBtn = $('file-btn');
const fileInput = $('file-input');
const queryInput = $('query');
const negInput = $('negatives');
const processBtn = $('process-btn');
const thresholdSlider = $('threshold');
const thresholdVal = $('threshold-val');
const output = $('output');
const statusText = $('status-text');
const spinner = $('spinner');
const crossEncoderCheck = $('cross-encoder');

function setStatus(msg, busy = false) {
  statusText.textContent = msg;
  spinner.classList.toggle('active', busy);
}

function getSplitterMode() {
  return qs('input[name="splitter"]:checked').value;
}

function getNormMode() {
  return qs('input[name="norm"]:checked').value;
}

async function init() {
  setStatus('Loading model…', true);
  processBtn.disabled = true;
  try {
    await loadEmbedder(prog => {
      if (prog.status === 'progress' && prog.file) {
        const name = prog.file.split('/').pop();
        setStatus(`Downloading ${name} — ${Math.round(prog.progress ?? 0)}%`, true);
      }
    });
    setStatus('Ready.');
    processBtn.disabled = false;
  } catch (e) {
    setStatus(`Model load failed: ${e.message}`);
  }
}

fileBtn.addEventListener('click', () => fileInput.click());

fileInput.addEventListener('change', e => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = ev => { textInput.value = ev.target.result; };
  reader.readAsText(file);
  fileInput.value = '';
});

processBtn.addEventListener('click', async () => {
  const text = textInput.value.trim();
  const query = queryInput.value.trim();
  if (!text || !query) {
    setStatus('Enter both text and a query.');
    return;
  }

  const splitterMode = getSplitterMode();
  const normMode = getNormMode();
  const useReranker = crossEncoderCheck.checked;
  const negText = negInput.value.trim();
  const negTerms = negText
    ? negText.split(',').map(s => s.trim()).filter(Boolean)
    : [];

  sentences = splitSentences(text, splitterMode);
  if (sentences.length === 0) {
    setStatus('No sentences found.');
    return;
  }

  processBtn.disabled = true;
  output.innerHTML = '';

  try {
    setStatus(`Embedding query${negTerms.length ? ' + negatives' : ''}…`, true);
    const headVecs = await embed([query, ...negTerms]);
    const queryVec = headVecs[0];
    const negVecs = headVecs.slice(1);

    setStatus(`Embedding ${sentences.length} sentences…`, true);
    const sentVecs = await embed(sentences);

    let rawScores;

    if (useReranker) {
      setStatus('Loading cross-encoder…', true);
      await loadReranker(prog => {
        if (prog.status === 'progress' && prog.file) {
          setStatus(`Downloading cross-encoder — ${Math.round(prog.progress ?? 0)}%`, true);
        }
      });
      rawScores = await rerank(query, sentences, (i, n) => {
        setStatus(`Cross-encoding ${i + 1} / ${n}…`, true);
      });
    } else {
      rawScores = scoreAll(sentVecs, queryVec, negVecs);
    }

    cachedRawScores = rawScores;
    cachedNormalized = normalize(rawScores, normMode);

    renderSpans(output, sentences, cachedRawScores, cachedNormalized);
    applyThreshold(output, cachedNormalized, parseFloat(thresholdSlider.value));

    setStatus(`Done — ${sentences.length} sentences scored.`);
  } catch (e) {
    setStatus(`Error: ${e.message}`);
    console.error(e);
  }

  processBtn.disabled = false;
});

thresholdSlider.addEventListener('input', () => {
  const val = parseFloat(thresholdSlider.value);
  thresholdVal.textContent = val.toFixed(2);
  if (cachedNormalized) {
    applyThreshold(output, cachedNormalized, val);
  }
});

qsAll('input[name="norm"]').forEach(radio => {
  radio.addEventListener('change', () => {
    if (!cachedRawScores || !sentences) return;
    cachedNormalized = normalize(cachedRawScores, getNormMode());
    renderSpans(output, sentences, cachedRawScores, cachedNormalized);
    applyThreshold(output, cachedNormalized, parseFloat(thresholdSlider.value));
  });
});

init();
