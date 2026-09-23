import fs from 'fs';
import * as acorn from 'acorn';

const src = fs.readFileSync('/tmp/opencode/shared_eager_C7rCrEd_Jx.js', 'utf8');

// Find the source position of the export assignment "k.encodeTCN=m" and "k.decodeTCN=p"
const encIdx = src.indexOf('encodeTCN=m');
const decIdx = src.indexOf('decodeTCN=p');
console.log('marker positions', encIdx, decIdx);

const ast = acorn.parse(src, { ecmaVersion: 2022, locations: true, sourceType: 'module' });

// Walk: find VariableDeclarations / assignments that reference the exports
// We'll find enclosing scopes of the marker positions instead: simpler -
// find the function node (IIFE) that contains both marker positions.
let targetFn = null;
function findScopes(node, start, end, parentScopes) {
  // track function scopes
}
// Simple approach: collect all Function/Arrow function nodes that contain both positions
const scopes = [];
function walk(node, scopeStack) {
  if (!node || typeof node.type !== 'string') return;
  if ((node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' ||
       node.type === 'ArrowFunctionExpression') && node.body) {
    const s = node.start, e = node.end;
    const hasEnc = s <= encIdx && encIdx <= e;
    const hasDec = s <= decIdx && decIdx <= e;
    if (hasEnc && hasDec) {
      scopes.push({ node, start: s, end: e, depth: scopeStack.length });
    }
    scopeStack.push(node);
  }
  for (const key in node) {
    if (key === 'loc' || key === 'start' || key === 'end' || key === 'range' || key === 'parent') continue;
    const v = node[key];
    if (Array.isArray(v)) { for (const c of v) if (c && typeof c.type === 'string') walk(c, scopeStack); }
    else if (v && typeof v.type === 'string') walk(v, scopeStack);
  }
  if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' ||
      node.type === 'ArrowFunctionExpression') scopeStack.pop();
}
walk(ast, []);
// sort by depth descending; the innermost function containing both markers is the chess module wrapper
scopes.sort((a,b)=> b.depth - a.depth);
console.log('scopes containing both markers:', scopes.length);

if (scopes.length) {
  const f = scopes[0];
  console.log('innermost wrapper at', f.start, f.end);
  // Now find m and p declarations within this function
  const bodyStart = f.node.body.start, bodyEnd = f.node.body.end;
  const chunk = src.slice(bodyStart, bodyEnd);
  // find function named m and p in this chunk
  const fnM = /function\s+m\s*\(/.exec(chunk);
  const fnP = /function\s+p\s*\(/.exec(chunk);
  const fnM2 = /var\s+m\s*=\s*function/.exec(chunk);
  const fnP2 = /var\s+p\s*=\s*function/.exec(chunk);
  console.log('function m found in chunk @', fnM ? fnM.index : -1);
  console.log('function p found in chunk @', fnP ? fnP.index : -1);
  console.log('var m=function found in chunk @', fnM2 ? fnM2.index : -1);
  console.log('var p=function found in chunk @', fnP2 ? fnP2.index : -1);
  fs.writeFileSync('/tmp/opencode/tools/chess_module.js', chunk);
  console.log('wrote chess_module.js', chunk.length);
}
