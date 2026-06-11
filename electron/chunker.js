import { Parser, Language } from 'web-tree-sitter';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));

let parserReady = false;
const loadedLangs = {};

async function ensureParser() {
  if (parserReady) return;
  await Parser.init({
    locateFile: (name) => join(__dirname, '..', 'public', name),
  });
  parserReady = true;
}

async function loadLang(name) {
  if (loadedLangs[name]) return loadedLangs[name];
  const wasmDir = join(__dirname, '..', 'public');
  const wasmMap = {
    typescript: join(wasmDir, 'tree-sitter-typescript.wasm'),
    tsx: join(wasmDir, 'tree-sitter-tsx.wasm'),
    javascript: join(wasmDir, 'tree-sitter-javascript.wasm'),
    python: join(wasmDir, 'tree-sitter-python.wasm'),
  };
  const lang = await Language.load(wasmMap[name] || wasmMap.typescript);
  loadedLangs[name] = lang;
  return lang;
}

export function detectLanguage(filename) {
  const ext = (filename ?? '').split('.').pop().toLowerCase();
  return { ts: 'typescript', tsx: 'tsx', js: 'javascript', jsx: 'javascript', py: 'python' }[ext] ?? 'typescript';
}

const CHUNK_TYPES = new Set([
  'function_declaration',
  'generator_function_declaration',
  'method_definition',
  'class_declaration',
  'export_statement',
  'lexical_declaration',
  'variable_declaration',
  'function_definition',
  'class_definition',
  'decorated_definition',
]);

function extractName(node) {
  for (const child of node.namedChildren) {
    if (child.type === 'identifier' || child.type === 'property_identifier') return child.text;
  }
  if (node.type === 'lexical_declaration' || node.type === 'variable_declaration') {
    const decl = node.namedChildren.find(c => c.type === 'variable_declarator');
    const id = decl?.namedChildren.find(c => c.type === 'identifier');
    if (id) return id.text;
  }
  return null;
}

function walk(node, lines, out) {
  for (const child of node.namedChildren) {
    if (CHUNK_TYPES.has(child.type)) {
      const text = lines.slice(child.startPosition.row, child.endPosition.row + 1).join('\n');
      if (text.trim().length > 15) {
        out.push({
          text,
          startLine: child.startPosition.row,
          endLine: child.endPosition.row,
          type: child.type,
          name: extractName(child) ?? `line ${child.startPosition.row + 1}`,
        });
      }
    } else {
      walk(child, lines, out);
    }
  }
}

function fallback(code, linesPerChunk = 20) {
  const lines = code.split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i += linesPerChunk) {
    const slice = lines.slice(i, i + linesPerChunk);
    const text = slice.join('\n').trim();
    if (text) {
      out.push({
        text,
        startLine: i,
        endLine: Math.min(i + linesPerChunk - 1, lines.length - 1),
        type: 'block',
        name: `lines ${i + 1}–${i + slice.length}`,
      });
    }
  }
  return out;
}

export async function splitCode(code, lang) {
  try {
    await ensureParser();
    const language = await loadLang(lang);
    const parser = new Parser();
    parser.setLanguage(language);
    const tree = parser.parse(code);
    const lines = code.split('\n');
    const chunks = [];
    walk(tree.rootNode, lines, chunks);
    return chunks.length > 0 ? chunks : fallback(code);
  } catch (e) {
    console.warn('tree-sitter parse failed, using fallback:', e.message);
    return fallback(code);
  }
}
