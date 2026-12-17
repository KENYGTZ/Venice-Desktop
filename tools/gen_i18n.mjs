import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const keys = JSON.parse(readFileSync(join(root, 'tools', 'i18n_keys.json'), 'utf8'));
const fr = {
  ...JSON.parse(readFileSync(join(root, 'tools', 'fr1.json'), 'utf8')),
  ...JSON.parse(readFileSync(join(root, 'tools', 'fr2.json'), 'utf8')),
};

const es = {};
for (const [key, value] of Object.entries(keys)) es[key] = value.text;

const dump = (obj) => JSON.stringify(obj, null, 2).replace(/\n/g, '\n');

const out = `// GENERADO por tools/gen_i18n.mjs desde tools/i18n_keys.json y tools/fr*.json.
// No editar a mano: vuelve a ejecutar el generador.

export type Lang = 'es' | 'fr';

const es: Record<string, string> = ${dump(es)};

const fr: Record<string, string> = ${dump(fr)};

let current: Lang = 'es';

export function currentLang(): Lang {
  return current;
}

/** Cadena del idioma activo; si falta, la del otro y aviso. */
export function t(key: string): string {
  const primary = current === 'es' ? es : fr;
  const fallback = current === 'es' ? fr : es;
  const value = primary[key];
  if (value !== undefined) return value;
  console.warn('[i18n] clave ausente', key, 'en', current);
  return fallback[key] ?? key;
}

/** Aplica el diccionario a los nodos marcados del arbol. */
export function applyI18n(scope: ParentNode = document): void {
  scope.querySelectorAll<HTMLElement>('[data-i18n]').forEach((node) => {
    const key = node.dataset.i18n;
    if (key) node.textContent = t(key);
  });
  const attrs: Array<[string, string]> = [
    ['data-i18n-placeholder', 'placeholder'],
    ['data-i18n-title', 'title'],
    ['data-i18n-aria-label', 'aria-label'],
    ['data-i18n-alt', 'alt'],
  ];
  for (const [attr, target] of attrs) {
    scope.querySelectorAll<HTMLElement>('[' + attr + ']').forEach((node) => {
      const key = node.getAttribute(attr);
      if (key) node.setAttribute(target, t(key));
    });
  }
}

/** Guarda, aplica y ajusta el idioma del documento. */
export function setLang(lang: Lang): void {
  current = lang;
  try {
    localStorage.setItem('venice.lang', lang);
  } catch {
    /* sin almacenamiento: el idioma dura la sesion */
  }
  document.documentElement.lang = lang;
  applyI18n();
}

/** Idioma guardado, por defecto espanol. */
export function initLang(): Lang {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem('venice.lang');
  } catch {
    saved = null;
  }
  current = saved === 'fr' ? 'fr' : 'es';
  document.documentElement.lang = current;
  return current;
}
`;

writeFileSync(join(root, 'src', 'i18n.ts'), out);
console.log('i18n.ts generado con ' + Object.keys(es).length + ' claves');
