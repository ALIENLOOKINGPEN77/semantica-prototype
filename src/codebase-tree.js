import { hierarchy, tree } from 'd3-hierarchy';
import { select } from 'd3-selection';
import { linkHorizontal } from 'd3-shape';

const ROW_H     = 26;
const COL_W     = 220;
const RECT_W    = 200;
const LABEL_MAX = 28;

let nodeIdCounter = 0;

function assignIds(node) {
  node._id = ++nodeIdCounter;
  if (node.children) node.children.forEach(assignIds);
  return node;
}

function truncate(s, n) {
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

export function nodeColor(d, threshold) {
  if (d.data.undiscovered) return '#4B5563';
  const score = d.data.score ?? 0;
  if (score < threshold) return 'rgba(55,65,81,0.07)';
  const hue = Math.round(240 - Math.min(1, score) * 240);
  return `hsla(${hue}, 70%, 88%, 0.9)`;
}

export function buildTreeData(chunks, projectRoot) {
  nodeIdCounter = 0;
  const fileScores = new Map();
  for (const c of chunks) {
    const cur = fileScores.get(c.path) ?? -1;
    if (c.normScore > cur) fileScores.set(c.path, c.normScore);
  }

  const root = { name: projectRoot.split(/[\\/]/).pop(), isFile: false, children: {}, score: 0 };

  for (const [filePath, score] of fileScores) {
    const rel = filePath.replace(projectRoot, '').replace(/^[/\\]/, '').replace(/\\/g, '/');
    const parts = rel.split('/');
    let node = root;
    for (let i = 0; i < parts.length - 1; i++) {
      if (!node.children[parts[i]]) {
        node.children[parts[i]] = { name: parts[i], isFile: false, children: {}, score: 0, collapsed: false };
      }
      node = node.children[parts[i]];
    }
    const fname = parts[parts.length - 1];
    node.children[fname] = { name: fname, path: filePath, isFile: true, score, undiscovered: false };
  }

  function toArray(n) {
    if (n.isFile) return n;
    n.children = Object.values(n.children).map(toArray);
    n.children.sort((a, b) => b.score - a.score);
    n.score = n.children.length > 0 ? Math.max(...n.children.map(c => c.score)) : 0;
    return n;
  }

  return assignIds(toArray(root));
}

export function markUndiscovered(rootData, filePath, undiscovered) {
  function find(node) {
    if (node.isFile && node.path === filePath) { node.undiscovered = undiscovered; return true; }
    if (node.children) {
      for (const c of node.children) { if (find(c)) return true; }
    }
    return false;
  }
  find(rootData);
}

export function collapseAll(rootData) {
  function rec(n) {
    if (!n.isFile) {
      n.collapsed = true;
      if (n.children) n.children.forEach(rec);
    }
  }
  if (rootData.children) rootData.children.forEach(rec);
  rootData.collapsed = false; // keep root open
}

export function expandAll(rootData) {
  function rec(n) { n.collapsed = false; if (n.children) n.children.forEach(rec); }
  rec(rootData);
}

export function renderTree(container, rootData, opts = {}) {
  const { onFileClick = () => {}, threshold = 0.3, selectedPath = null } = opts;

  function getChildren(d) {
    return d.collapsed ? null : d.children;
  }

  const root = hierarchy(rootData, getChildren);
  const layout = tree().nodeSize([ROW_H, COL_W]);
  layout(root);

  let x0 = Infinity, x1 = -Infinity;
  root.each(d => { if (d.x < x0) x0 = d.x; if (d.x > x1) x1 = d.x; });
  const svgH = Math.max(x1 - x0 + ROW_H * 2, 200);
  const svgW = (root.height + 1) * COL_W + 60;

  let svg = select(container).select('svg.tree-svg');
  if (svg.empty()) svg = select(container).append('svg').attr('class', 'tree-svg');
  svg.attr('width', svgW).attr('height', svgH);

  let g = svg.select('g.tree-root');
  if (g.empty()) g = svg.append('g').attr('class', 'tree-root');
  g.attr('transform', `translate(10,${-x0 + ROW_H})`);

  // Links
  g.selectAll('path.tree-link')
    .data(root.links(), d => `${d.source.data._id}-${d.target.data._id}`)
    .join('path')
    .attr('class', 'tree-link')
    .attr('d', linkHorizontal().x(d => d.y).y(d => d.x));

  // Nodes
  const nodes = g.selectAll('g.tree-node')
    .data(root.descendants(), d => d.data._id)
    .join(
      enter => {
        const ng = enter.append('g').attr('class', 'tree-node');
        ng.append('rect');
        ng.append('text').attr('class', 'node-label');
        return ng;
      }
    )
    .attr('class', d => `tree-node${d.data.undiscovered ? ' undiscovered' : ''}`)
    .attr('transform', d => `translate(${d.y},${d.x})`)
    .style('cursor', 'pointer')
    .on('click', (event, d) => {
      event.stopPropagation();
      if (d.data.isFile) {
        onFileClick(d.data.path);
      } else {
        d.data.collapsed = !d.data.collapsed;
        renderTree(container, rootData, opts);
      }
    });

  nodes.select('rect')
    .attr('x', 2)
    .attr('y', -ROW_H / 2 + 2)
    .attr('width', RECT_W)
    .attr('height', ROW_H - 4)
    .attr('rx', 3)
    .attr('fill', d => nodeColor(d, threshold))
    .attr('stroke', d => (d.data.isFile && d.data.path === selectedPath) ? '#6366f1' : 'none')
    .attr('stroke-width', d => (d.data.isFile && d.data.path === selectedPath) ? 2 : 0);

  nodes.select('text.node-label')
    .attr('x', 8)
    .attr('dy', '0.35em')
    .attr('fill', '#374151')
    .attr('font-size', '0.7rem')
    .attr('font-family', 'inherit')
    .attr('pointer-events', 'none')
    .text(d => {
      const icon = d.data.isFile ? '  ' : (d.data.collapsed || !d.data.children || d.data.children.length === 0 ? '▶ ' : '▾ ');
      return icon + truncate(d.data.name, LABEL_MAX);
    });
}

export function updateColors(container, threshold, selectedPath = null) {
  select(container).selectAll('g.tree-node').each(function(d) {
    select(this).select('rect')
      .attr('fill', nodeColor(d, threshold))
      .attr('stroke', (d.data.isFile && d.data.path === selectedPath) ? '#6366f1' : 'none')
      .attr('stroke-width', (d.data.isFile && d.data.path === selectedPath) ? 2 : 0);
  });
}
