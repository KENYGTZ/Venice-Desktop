// Lectura de archivos de chats para « Importar conversación »: texto, Markdown, HTML, JSON
// (exportaciones con mensajes role/content, incluido el formato de ChatGPT) y .zip (la copia
// de seguridad de Venice o un zip con cualquiera de los anteriores). Sin dependencias: el zip
// se descomprime con DecompressionStream del navegador.

export interface ImportedChat {
  title: string;
  text: string;
  /** Archivo de origen (y entrada del zip, si la hay). */
  source: string;
}

const MAX_FILE_BYTES = 50 * 1024 * 1024;
const TEXT_EXT = /\.(txt|md|markdown|log|csv)$/i;

// ---------------------------------------------------------------- zip

interface ZipEntry {
  name: string;
  read: () => Promise<Uint8Array>;
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([new Uint8Array(data)]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Entradas de un zip (método 0 « stored » y 8 « deflate »). */
function readZip(buf: Uint8Array): ZipEntry[] {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  // Fin del directorio central: firma 0x06054b50, buscada desde el final (comentario ≤ 64 KiB).
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("no es un zip válido");
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  const out: ZipEntry[] = [];
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error("zip dañado");
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith("/")) continue;
    out.push({
      name,
      read: async () => {
        const lNameLen = dv.getUint16(local + 26, true);
        const lExtraLen = dv.getUint16(local + 28, true);
        const start = local + 30 + lNameLen + lExtraLen;
        const raw = buf.subarray(start, start + csize);
        if (method === 0) return raw;
        if (method === 8) return inflateRaw(raw);
        throw new Error(`compresión no admitida (${method}) en ${name}`);
      },
    });
  }
  return out;
}

// ---------------------------------------------------------------- mensajes

type Json = unknown;
const isObj = (v: Json): v is Record<string, Json> => !!v && typeof v === "object" && !Array.isArray(v);

/** Texto de un campo de contenido: cadena, lista de partes o {text}/{parts}. */
function contentText(c: Json): string {
  if (typeof c === "string") return c;
  if (Array.isArray(c)) return c.map(contentText).filter(Boolean).join("\n");
  if (isObj(c)) {
    if (typeof c.text === "string") return c.text;
    if (Array.isArray(c.parts)) return contentText(c.parts);
    if (c.content !== undefined) return contentText(c.content);
  }
  return "";
}

function roleOf(m: Record<string, Json>): string {
  const r = m.role ?? (isObj(m.author) ? m.author.role : m.author) ?? m.sender ?? m.from ?? m.type;
  return typeof r === "string" ? r.toLowerCase() : "";
}

const SPEAKER: Record<string, string> = { user: "Tú", human: "Tú", you: "Tú", assistant: "Venice", ai: "Venice", bot: "Venice", model: "Venice", system: "Sistema" };

function messageLine(m: Json): string | null {
  if (!isObj(m)) return null;
  const msg = isObj(m.message) ? m.message : m; // nodos de ChatGPT: {message:{author,content}}
  const role = roleOf(msg);
  const text = contentText(msg.content ?? msg.text ?? msg.body ?? msg.prompt ?? msg.response).trim();
  if (!role || !text) return null;
  return `${SPEAKER[role] ?? role}: ${text}`;
}

/** Mensajes de una lista o de un árbol « mapping » (exportación de ChatGPT), en orden. */
function messagesOf(v: Json): string[] | null {
  if (Array.isArray(v)) {
    const lines = v.map(messageLine).filter((l): l is string => !!l);
    return lines.length && lines.length >= v.length / 2 ? lines : null;
  }
  if (isObj(v) && isObj(v.mapping)) {
    const nodes = Object.values(v.mapping).filter(isObj);
    nodes.sort((a, b) => Number((isObj(a.message) && a.message.create_time) || 0) - Number((isObj(b.message) && b.message.create_time) || 0));
    const lines = nodes.map(messageLine).filter((l): l is string => !!l);
    return lines.length ? lines : null;
  }
  return null;
}

const titleOf = (o: Record<string, Json>, fallback: string) => {
  const t = o.title ?? o.name ?? o.subject;
  return typeof t === "string" && t.trim() ? t.trim() : fallback;
};

/** Busca conversaciones en cualquier JSON: listas de mensajes, objetos con messages/mapping… */
function chatsFromJson(v: Json, fallbackTitle: string, source: string, depth = 0): ImportedChat[] {
  if (depth > 6) return [];
  const direct = messagesOf(v);
  if (direct) return [{ title: isObj(v) ? titleOf(v, fallbackTitle) : fallbackTitle, text: direct.join("\n\n"), source }];
  if (Array.isArray(v)) return v.flatMap((x, i) => chatsFromJson(x, `${fallbackTitle} ${i + 1}`, source, depth + 1));
  if (!isObj(v)) return [];
  for (const key of ["messages", "chat", "history", "conversation", "turns", "items"]) {
    const lines = messagesOf(v[key]);
    if (lines) return [{ title: titleOf(v, fallbackTitle), text: lines.join("\n\n"), source }];
  }
  if (isObj(v.mapping)) {
    const lines = messagesOf(v);
    if (lines) return [{ title: titleOf(v, fallbackTitle), text: lines.join("\n\n"), source }];
  }
  return Object.entries(v).flatMap(([k, x]) => (x && typeof x === "object" ? chatsFromJson(x, titleOf(v, k), source, depth + 1) : []));
}

// ---------------------------------------------------------------- copia de Venice

/** Copia de seguridad de Venice: tablas Dexie en db/chunk-*.json; los chats están en « conversations ». */
async function chatsFromVeniceBackup(entries: ZipEntry[], source: string): Promise<{ chats: ImportedChat[]; note: string }> {
  const dec = new TextDecoder();
  const chats: ImportedChat[] = [];
  for (const e of entries.filter((x) => /^db\/chunk-\d+\.json$/.test(x.name))) {
    const j = JSON.parse(dec.decode(await e.read())) as Json;
    const data = isObj(j) && isObj(j.data) ? j.data : null;
    const rowsByTable = data && Array.isArray(data.data) ? data.data : [];
    for (const t of rowsByTable) {
      if (!isObj(t) || t.tableName !== "conversations" || !Array.isArray(t.rows)) continue;
      t.rows.forEach((row, i) => chats.push(...chatsFromJson(row, isObj(row) ? titleOf(row, `Chat ${i + 1}`) : `Chat ${i + 1}`, source)));
    }
  }
  return {
    chats,
    note: chats.length
      ? ""
      : `La copia de Venice « ${source} » no tiene chats guardados (Venice no incluye en ella los chats del modo Agente). Copia esos chats desde el navegador y pégalos abajo.`,
  };
}

// ---------------------------------------------------------------- archivos

function htmlText(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("script, style, noscript, svg").forEach((n) => n.remove());
  doc.querySelectorAll("br").forEach((n) => n.replaceWith("\n"));
  doc.querySelectorAll("p, div, li, h1, h2, h3, h4, pre, tr, section, article").forEach((n) => n.append("\n"));
  return (doc.body?.textContent ?? "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

const baseName = (name: string) => name.replace(/^.*[\\/]/, "").replace(/\.[^.]+$/, "");

async function chatsFromBytes(name: string, bytes: Uint8Array, source: string): Promise<{ chats: ImportedChat[]; notes: string[] }> {
  const lower = name.toLowerCase();
  const dec = new TextDecoder();
  if (lower.endsWith(".zip")) {
    const entries = readZip(bytes);
    if (entries.some((e) => e.name === "manifest.json") && entries.some((e) => e.name.startsWith("db/"))) {
      const r = await chatsFromVeniceBackup(entries, source);
      return { chats: r.chats, notes: r.note ? [r.note] : [] };
    }
    const all = { chats: [] as ImportedChat[], notes: [] as string[] };
    for (const e of entries) {
      if (!/\.(txt|md|markdown|json|html?|zip)$/i.test(e.name)) continue;
      const r = await chatsFromBytes(e.name, await e.read(), `${source} › ${e.name}`);
      all.chats.push(...r.chats);
      all.notes.push(...r.notes);
    }
    return all;
  }
  const text = dec.decode(bytes).replace(/^﻿/, "");
  if (lower.endsWith(".json")) {
    try {
      const chats = chatsFromJson(JSON.parse(text), baseName(name), source);
      if (chats.length) return { chats, notes: [] };
    } catch {
      // JSON inválido: se importa como texto
    }
    return { chats: [{ title: baseName(name), text, source }], notes: [] };
  }
  if (/\.html?$/i.test(lower)) return { chats: [{ title: baseName(name), text: htmlText(text), source }], notes: [] };
  if (TEXT_EXT.test(lower) || !/[\u0000-\u0008\u000E-\u001F]/.test(text.slice(0, 2000))) {
    return { chats: [{ title: baseName(name), text, source }], notes: [] };
  }
  return { chats: [], notes: [`« ${name} » no parece un archivo de texto: no se ha importado.`] };
}

/** Conversaciones encontradas en los archivos, más avisos para el usuario. */
export async function readChatFiles(files: File[]): Promise<{ chats: ImportedChat[]; notes: string[] }> {
  const all = { chats: [] as ImportedChat[], notes: [] as string[] };
  for (const f of files) {
    if (f.size > MAX_FILE_BYTES) {
      all.notes.push(`« ${f.name} » es demasiado grande (más de 50 MB).`);
      continue;
    }
    try {
      const r = await chatsFromBytes(f.name, new Uint8Array(await f.arrayBuffer()), f.name);
      all.chats.push(...r.chats.filter((c) => c.text.trim()));
      all.notes.push(...r.notes);
    } catch (e) {
      all.notes.push(`« ${f.name} »: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return all;
}
