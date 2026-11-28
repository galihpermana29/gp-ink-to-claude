// Adds data-ink-src="relative/file.tsx:line:col" to every host (lowercase) JSX element.
import { parse } from '@babel/parser';
import MagicString from 'magic-string';

export function tagJsx(code, absPath, relPath) {
  if (!code.includes('<')) return;
  let ast;
  try {
    ast = parse(code, {
      sourceType: 'module',
      plugins: ['jsx', 'typescript', 'decorators-legacy'],
      errorRecovery: true,
    });
  } catch {
    return;
  }

  const s = new MagicString(code);
  const rel = relPath.split('\\').join('/');
  let changed = false;

  const visit = (node) => {
    if (!node || typeof node.type !== 'string') return;
    if (node.type === 'JSXOpeningElement') {
      const n = node.name;
      const isHost = n.type === 'JSXIdentifier' && /^[a-z]/.test(n.name);
      const already = node.attributes.some((a) => a.type === 'JSXAttribute' && a.name?.name === 'data-ink-src');
      if (isHost && !already) {
        const { line, column } = node.loc.start;
        s.appendLeft(n.end, ` data-ink-src="${rel}:${line}:${column + 1}"`);
        changed = true;
      }
    }
    for (const key in node) {
      if (key === 'loc' || key === 'leadingComments' || key === 'trailingComments') continue;
      const v = node[key];
      if (Array.isArray(v)) v.forEach(visit);
      else if (v && typeof v === 'object' && typeof v.type === 'string') visit(v);
    }
  };
  visit(ast.program);

  if (!changed) return;
  return { code: s.toString(), map: s.generateMap({ source: absPath, includeContent: true, hires: 'boundary' }) };
}
