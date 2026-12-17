import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(root, 'index.html'), 'utf8');
const parts = html.split(/(<[^>]+>)/);

const stack = [];
let skip = 0;
const leftovers = [];

for (let i = 0; i < parts.length; i += 1) {
  const part = parts[i];
  if (part.startsWith('<')) {
    if (/^<(script|style|svg)\b/i.test(part) && !/\/>$/.test(part)) skip += 1;
    if (/^<\/(script|style|svg)>/i.test(part)) skip = Math.max(0, skip - 1);

    const close = part.match(/^<\/([a-zA-Z][\w-]*)/);
    const open = part.match(/^<([a-zA-Z][\w-]*)/);
    if (close) {
      for (let d = stack.length - 1; d >= 0; d -= 1) {
        if (stack[d].name === close[1]) {
          stack.splice(d, 1);
          break;
        }
      }
    } else if (open && !/\/>$/.test(part)) {
      stack.push({ name: open[1], i18n: /\bdata-i18n=/.test(part) });
    }
    continue;
  }
  if (skip > 0) continue;
  if (!/[A-Za-z\u00C0-\u00FF]{2,}/.test(part)) continue;
  if (stack.some((n) => n.i18n)) continue;
  leftovers.push(part.trim());
}

console.log('textos sin marcar: ' + leftovers.length);
leftovers.slice(0, 25).forEach((x) => console.log('  · ' + x.slice(0, 70)));
