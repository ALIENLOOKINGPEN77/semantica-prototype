import { renderCodeChunks, applyCodeThreshold } from './renderer.js';
import { buildTreeData, renderTree, updateColors, markUndiscovered, collapseAll, expandAll } from './codebase-tree.js';
import 'highlight.js/styles/github.css';

const $ = id => document.getElementById(id);

const openBtn         = $('open-project-btn');
const projectLabel    = $('codebase-project-path');
const queryInput      = $('codebase-query');
const searchBtn       = $('codebase-search-btn');
const statusText      = $('codebase-status-text');
const spinner         = $('codebase-spinner');
const thresholdEl     = $('codebase-threshold');
const thresholdVal    = $('codebase-threshold-val');
const treeContainer   = $('codebase-tree');
const detailContainer = $('codebase-detail');
const reindexBtn      = $('codebase-reindex-btn');
const collapseBtn     = $('codebase-collapse-btn');
const expandBtn       = $('codebase-expand-btn');
const sidebar         = $('codebase-sidebar');
const overlay         = $('codebase-overlay');
const sidebarFilename = $('codebase-sidebar-filename');
const sidebarCloseBtn = $('codebase-sidebar-close');

let projectRoot  = null;
let treeData     = null;
let lastResults  = null;
let threshold    = 0.3;
let selectedPath = null;

function setStatus(msg, busy = false) {
  statusText.textContent = msg;
  spinner.classList.toggle('active', busy);
}

function setTreeButtons(enabled) {
  collapseBtn.disabled = !enabled;
  expandBtn.disabled   = !enabled;
}

// ── Sidebar ──

function openSidebar(filePath) {
  selectedPath = filePath;
  sidebarFilename.textContent = filePath.split(/[\\/]/).pop();
  sidebar.classList.add('open');
  overlay.classList.add('active');
  if (treeData) renderTree(treeContainer, treeData, { onFileClick, threshold, selectedPath });
}

function closeSidebar() {
  selectedPath = null;
  sidebar.classList.remove('open');
  overlay.classList.remove('active');
  if (treeData) renderTree(treeContainer, treeData, { onFileClick, threshold, selectedPath: null });
}

sidebarCloseBtn.addEventListener('click', closeSidebar);
overlay.addEventListener('click', closeSidebar);

// ── Open Project ──

openBtn.addEventListener('click', async () => {
  if (!window.api) { setStatus('Not running in Electron.'); return; }
  setStatus('Opening…', true);
  openBtn.disabled = true;
  searchBtn.disabled = true;
  setTreeButtons(false);
  treeContainer.innerHTML = '';
  detailContainer.innerHTML = '';
  closeSidebar();
  treeData = null;
  lastResults = null;

  const result = await window.api.openFolder();
  openBtn.disabled = false;

  if (!result) { setStatus('No folder selected.'); return; }
  projectRoot = result.path;
  projectLabel.textContent = result.path;
  setStatus('Indexing…', true);
});

// ── IPC event listeners ──

if (window.api) {
  window.api.onIndexStart(({ total }) => {
    setStatus(`Indexing ${total} files…`, true);
  });

  window.api.onProgress(({ stage, file, current, total, progress, done }) => {
    if (stage === 'model') {
      const pct  = Math.round(progress ?? 0);
      const name = (file ?? '').split('/').pop();
      setStatus(`Downloading model: ${name} ${pct}%`, true);
    } else if (stage === 'file' && !done) {
      setStatus(`Embedding file ${current ?? ''}/${total ?? ''}: ${file ? file.split(/[\\/]/).pop() : ''}`, true);
    }
  });

  window.api.onDone(({ totalChunks, totalFiles, error }) => {
    if (error) {
      setStatus(`Error: ${error}`);
    } else {
      setStatus(`Indexed ${totalFiles} files (${totalChunks} chunks). Enter a query.`);
      searchBtn.disabled = false;
    }
  });

  window.api.onFileChanged(({ file }) => {
    if (treeData) {
      markUndiscovered(treeData, file, true);
      renderTree(treeContainer, treeData, { onFileClick, threshold, selectedPath });
    }
    setStatus(`Re-indexing: ${file.split(/[\\/]/).pop()}`, true);
  });
}

// ── Search ──

searchBtn.addEventListener('click', async () => {
  const query = queryInput.value.trim();
  if (!query) { setStatus('Enter a query.'); return; }
  if (!window.api) return;

  setStatus('Searching…', true);
  searchBtn.disabled = true;

  try {
    const results = await window.api.search(query);
    lastResults = results;

    if (results.length === 0) {
      setStatus('No results. Try a different query.');
      searchBtn.disabled = false;
      return;
    }

    treeData = buildTreeData(results, projectRoot);
    renderTree(treeContainer, treeData, { onFileClick, threshold, selectedPath });
    setTreeButtons(true);
    setStatus(`${results.length} chunks matched across ${new Set(results.map(r => r.path)).size} files.`);
  } catch (e) {
    setStatus(`Search error: ${e.message}`);
  }

  searchBtn.disabled = false;
});

queryInput.addEventListener('keydown', e => {
  if (e.key === 'Enter') searchBtn.click();
});

// ── File click → sidebar ──

async function onFileClick(filePath) {
  if (!window.api) return;
  openSidebar(filePath);
  detailContainer.innerHTML = '<div style="padding:1rem;color:#6b7280;font-size:0.82rem">Loading…</div>';

  try {
    const chunks = await window.api.getChunks(filePath);
    if (chunks.length === 0) {
      detailContainer.innerHTML = '<div style="padding:1rem;color:#9ca3af;font-size:0.82rem">No indexed chunks for this file.</div>';
      return;
    }

    const fileResults = (lastResults ?? []).filter(r => r.path === filePath);
    const scoreMap    = new Map(fileResults.map(r => [r.startLine, r]));
    const rawScores   = chunks.map(c => scoreMap.get(c.startLine)?.rawScore  ?? 0);
    const normScores  = chunks.map(c => scoreMap.get(c.startLine)?.normScore ?? 0);

    const lang = detectLangFromPath(filePath);
    renderCodeChunks(detailContainer, chunks, rawScores, normScores, lang);
    applyCodeThreshold(detailContainer, normScores, threshold);
  } catch (e) {
    detailContainer.innerHTML = `<div style="padding:1rem;color:#ef4444;font-size:0.82rem">Error: ${e.message}</div>`;
  }
}

function detectLangFromPath(filePath) {
  const ext = filePath.split('.').pop().toLowerCase();
  return { ts: 'typescript', tsx: 'tsx', js: 'javascript', jsx: 'javascript', py: 'python' }[ext] ?? 'typescript';
}

// ── Threshold ──

thresholdEl.addEventListener('input', () => {
  threshold = parseFloat(thresholdEl.value);
  thresholdVal.textContent = threshold.toFixed(2);
  if (treeData) {
    updateColors(treeContainer, threshold, selectedPath);
  }
  if (detailContainer.querySelector('.chunk')) {
    const normScores = Array.from(detailContainer.querySelectorAll('.chunk'))
      .map(el => parseFloat(el.dataset.norm ?? 0));
    applyCodeThreshold(detailContainer, normScores, threshold);
  }
});

// ── Collapse / Expand ──

collapseBtn.addEventListener('click', () => {
  if (!treeData) return;
  collapseAll(treeData);
  renderTree(treeContainer, treeData, { onFileClick, threshold, selectedPath });
});

expandBtn.addEventListener('click', () => {
  if (!treeData) return;
  expandAll(treeData);
  renderTree(treeContainer, treeData, { onFileClick, threshold, selectedPath });
});

// ── Re-index ──

if (reindexBtn) {
  reindexBtn.addEventListener('click', async () => {
    if (!window.api) return;
    setStatus('Re-indexing…', true);
    reindexBtn.disabled = true;
    await window.api.reindex();
    reindexBtn.disabled = false;
  });
}

export function activateCodebaseTab() {
  if (!window.api) {
    setStatus('Running in browser — open via Electron for codebase search.');
    openBtn.disabled = true;
    searchBtn.disabled = true;
  }
}
