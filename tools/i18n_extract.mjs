import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const htmlPath = join(root, 'index.html');

let html = readFileSync(htmlPath, 'utf8');
const keys = {};
let counter = 0;
let lastAnchor = 'doc';

const ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];

// 1. Atributos visibles.
for (const attr of ATTRS) {
  const re = new RegExp('(' + attr + '=")([^"]+)(")', 'g');
  html = html.replace(re, (whole, pre, value, post) => {
    if (!/[A-Za-z\u00C0-\u00FF]{2,}/.test(value)) return whole;
    const key = 'a' + (++counter);
    keys[key] = { kind: attr, text: value };
    const attrName = 'data-i18n-' + attr;
    return attrName + '="' + key + '" ' + pre + value + post;
  });
}

// 2. Nodos de texto, con marcado del elemento contenedor cuando aplica.
const parts = html.split(/(<[^>]+>)/);
let inSkip = 0;

for (let i = 0; i < parts.length; i += 1) {
  const part = parts[i];

  if (part.startsWith('<')) {
    const tag = part;
    if (/^<(script|style|svg)\b/i.test(tag) && !/\/>$/.test(tag)) inSkip += 1;
    if (/^<\/(script|style|svg)>/i.test(tag)) inSkip = Math.max(0, inSkip - 1);
    const idMatch = tag.match(/\bid="([^"]+)"/);
    if (idMatch) lastAnchor = idMatch[1];
    continue;
  }

  if (inSkip > 0) continue;
  if (!/[A-Za-z\u00C0-\u00FF]{2,}/.test(part)) continue;
  if (!part.trim()) continue;

  const key = 't' + (++counter);
  const text = part.trim();
  keys[key] = { kind: 'text', text, anchor: lastAnchor };

  const prev = parts[i - 1] ?? '';
  const next = parts[i + 1] ?? '';
  const openName = prev.match(/^<([a-zA-Z][a-zA-Z0-9]*)\b/);
  const closesRightAfter = openName && new RegExp('^</' + openName[1] + '>').test(next);

  const lead = part.slice(0, part.indexOf(text));
  const tail = part.slice(part.indexOf(text) + text.length);

  if (closesRightAfter && !/\bdata-i18n=/.test(prev)) {
    parts[i - 1] = prev.replace(/>$/, ' data-i18n="' + key + '">');
    parts[i] = lead + text + tail;
  } else {
    parts[i] = lead + '<span data-i18n="' + key + '">' + text + '</span>' + tail;
  }
}

writeFileSync(join(root, 'tools', 'i18n_keys.json'), JSON.stringify(keys, null, 2) + '\n');
writeFileSync(htmlPath, parts.join(''));

console.log('cadenas extraidas: ' + Object.keys(keys).length);
