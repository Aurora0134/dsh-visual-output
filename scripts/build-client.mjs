/**
 * Inline src/normalize.js and src/chart.js into the Client factory.
 *
 * The Client module loader only reaches the frozen baseline module table, so a
 * relative import from client.js is not available. Generating client.js keeps
 * one parser source while still shipping a self-contained browser module.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const template = readFileSync(new URL('src/client-template.js', root), 'utf8');

const inlined = {
  '    /*__NORMALIZE__*/': readFileSync(new URL('src/normalize.js', root), 'utf8'),
  '    /*__CHART__*/': readFileSync(new URL('src/chart.js', root), 'utf8'),
};

let client = template;
for (const [marker, source] of Object.entries(inlined)) {
  const body = source.replace(/^export\s+/gm, '');
  if (!template.includes(marker)) throw new Error('client template is missing the ' + marker.trim() + ' marker');
  if (/^\s*(?:import|export)\s/m.test(body)) throw new Error(marker.trim() + ' source still contains module syntax');
  const indented = body.split('\n').map((line) => (line === '' ? '' : '    ' + line)).join('\n');
  client = client.replace(marker, () => indented);
}
writeFileSync(new URL('client.js', root), client);
console.log('client.js written:', client.length, 'bytes');
