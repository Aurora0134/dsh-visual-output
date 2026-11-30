/**
 * Inline src/normalize.js, src/chart.js, and src/cards.js into the Client factory.
 *
 * The Client module loader only reaches the frozen baseline module table, so a
 * relative import from client.js is not available. Generating client.js keeps
 * one parser source while still shipping a self-contained browser module.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const template = readFileSync(new URL('src/client-template.js', root), 'utf8');

/**
 * Prepare one source for inlining: strip the module syntax. Cards is the only
 * source that imports from a sibling ('./chart.js' for relaxJson and
 * CHART_LIMITS), and the chart source is inlined ahead of it, so the import
 * line is removed instead of resolved.
 * @param {string} source the file text
 * @returns {string} the inlinable text
 */
function prepare(source) {
  return source
    .replace(/^import\s*\{[^}]*\}\s*from\s*['"]\.\/(?:chart|normalize)\.js['"];?[ \t]*\r?\n/gm, '')
    .replace(/^export\s+/gm, '');
}

const sources = {
  '    /*__NORMALIZE__*/': readFileSync(new URL('src/normalize.js', root), 'utf8'),
  '    /*__CHART__*/': readFileSync(new URL('src/chart.js', root), 'utf8'),
  '    /*__CARDS__*/': readFileSync(new URL('src/cards.js', root), 'utf8'),
};

let client = template;
for (const [marker, source] of Object.entries(sources)) {
  const body = prepare(source);
  if (!template.includes(marker)) throw new Error('client template is missing the ' + marker.trim() + ' marker');
  if (/^\s*(?:import|export)\s/m.test(body)) throw new Error(marker.trim() + ' source still contains module syntax');
  const indented = body.split('\n').map((line) => (line === '' ? '' : '    ' + line)).join('\n');
  client = client.replace(marker, () => indented);
}
writeFileSync(new URL('client.js', root), client);
console.log('client.js written:', client.length, 'bytes');
