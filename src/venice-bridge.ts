// Puente con la página web de Venice (modo sin API): escribir en su chat y leer sus respuestas.
// Único sitio con selectores del DOM de venice.ai: si Venice cambia su web, se toca aquí.
// Las funciones `page*` se ejecutan DENTRO de la página de Venice (serializadas con toString,
// vía el comando Rust `venice_eval`): no pueden usar nada de fuera de su propio cuerpo.
import { invoke } from "@tauri-apps/api/core";

export const SEL = {
  composer: 'textarea[data-slot="composer-field"]',
  send: '[data-testid="minds-chat-send-button"]',
  stop: '[data-testid="minds-chat-stop-button"]',
  regenerate: '[data-testid="minds-chat-regenerate-button"]',
  /** Una respuesta de Venice (hay una por turno). */
  assistant: "div.assistant",
  /** Cuerpo markdown de la respuesta (excluye el bloque « Ha trabajado durante… »). */
  body: ".whitespace-normal",
  codeblock: "div.codeblock",
  codeLang: ".code-block-header span",
  /** Botón del selector de modelos (« Agente ▾ ») dentro del formulario del composer. */
  modelButton: "button.chakra-menu__menu-button",
  modelItem: '[role="menuitemradio"]',
  modelName: "p",
  modelBadge: "span",
  moreModels: '[data-testid="minds-chat-add-models-button"]',
};
type Sel = typeof SEL;

export interface PageInfo {
  url: string;
  ready: boolean;
  count: number;
  generating: boolean;
}
export interface VeniceModel {
  name: string;
  badge: string;
  description: string;
  selected: boolean;
}
export interface PageReply {
  count: number;
  text: string;
  generating: boolean;
  done: boolean;
}

async function evalIn<T>(expr: string): Promise<T> {
  const raw = await invoke<string>("venice_eval", { script: expr });
  const v = JSON.parse(raw);
  if (v && typeof v === "object" && "__error" in v) throw new Error(`Venice : ${String(v.__error)}`);
  return v as T;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const call = <T>(fn: (...a: any[]) => unknown, ...args: unknown[]) =>
  evalIn<T>(`(${fn.toString()})(${args.map((a) => JSON.stringify(a)).join(",")})`);

// ---------------------------------------------------------------- dentro de la página

function pageInfo(S: Sel): PageInfo {
  return {
    url: location.href,
    ready: !!document.querySelector(S.composer),
    count: document.querySelectorAll(S.assistant).length,
    generating: !!document.querySelector(S.stop),
  };
}

function pageNavigate(url: string): boolean {
  location.href = url;
  return true;
}

function pageType(S: Sel, text: string): boolean {
  const ta = document.querySelector<HTMLTextAreaElement>(S.composer);
  if (!ta) return false;
  // Setter nativo + InputEvent real: si no, React no ve el cambio y el botón Enviar no aparece.
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  ta.focus();
  setter.call(ta, text);
  ta.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
  return true;
}

function pageClickSend(S: Sel): boolean {
  const b = document.querySelector<HTMLButtonElement>(S.send);
  if (!b || b.disabled) return false;
  b.click();
  return true;
}

function pageClickStop(S: Sel): boolean {
  const b = document.querySelector<HTMLButtonElement>(S.stop);
  b?.click();
  return !!b;
}

function pageRead(S: Sel): PageReply {
  const inline = (n: Node): string => {
    if (n.nodeType === 3) return n.nodeValue ?? "";
    if (n.nodeType !== 1) return "";
    const e = n as HTMLElement;
    const t = e.tagName;
    if (t === "BUTTON" || t.toLowerCase() === "svg") return "";
    const inner = () => [...e.childNodes].map(inline).join("");
    if (t === "CODE") return "`" + (e.textContent ?? "") + "`";
    if (t === "STRONG" || t === "B") return "**" + inner() + "**";
    if (t === "EM" || t === "I") return "*" + inner() + "*";
    if (t === "A") return "[" + inner() + "](" + (e.getAttribute("href") ?? "") + ")";
    if (t === "BR") return "\n";
    return inner();
  };
  const md = (root: Element): string => {
    const out: string[] = [];
    const block = (n: Node, indent: string) => {
      if (n.nodeType === 3) {
        const s = (n.nodeValue ?? "").trim();
        if (s) out.push(indent + s);
        return;
      }
      if (n.nodeType !== 1) return;
      const e = n as HTMLElement;
      const t = e.tagName;
      if (e.matches(S.codeblock)) {
        const lang = e.querySelector(S.codeLang)?.textContent?.trim() ?? "";
        const code = (e.querySelector("pre") as HTMLElement | null)?.innerText ?? "";
        out.push("```" + lang + "\n" + code.replace(/\n$/, "") + "\n```");
        return;
      }
      if (t === "PRE") return void out.push("```\n" + e.innerText.replace(/\n$/, "") + "\n```");
      if (/^H[1-6]$/.test(t)) return void out.push("#".repeat(Number(t[1])) + " " + inline(e).trim());
      if (t === "P") return void out.push(indent + inline(e).trim());
      if (t === "UL" || t === "OL") {
        let i = 1;
        for (const li of e.children) {
          if (li.tagName !== "LI") continue;
          const kids = [...li.childNodes];
          const nested = (c: Node) => c.nodeType === 1 && /^(UL|OL)$/.test((c as Element).tagName);
          const head = kids.filter((c) => !nested(c)).map(inline).join("").trim();
          out.push(indent + (t === "OL" ? `${i++}. ` : "- ") + head);
          for (const c of kids) if (nested(c)) block(c, indent + "  ");
        }
        return;
      }
      if (t === "BLOCKQUOTE") return void out.push(inline(e).trim().split("\n").map((l) => "> " + l).join("\n"));
      if (t === "TABLE") {
        const rows = [...e.querySelectorAll("tr")].map((r) => "| " + [...r.children].map((c) => inline(c).trim()).join(" | ") + " |");
        if (rows.length) rows.splice(1, 0, "|" + " --- |".repeat(e.querySelector("tr")!.children.length));
        return void out.push(rows.join("\n"));
      }
      if (t === "HR") return void out.push("---");
      if (t === "BUTTON" || t.toLowerCase() === "svg") return;
      for (const c of e.childNodes) block(c, indent);
    };
    for (const c of root.childNodes) block(c, "");
    return out.join("\n\n");
  };
  const all = document.querySelectorAll(S.assistant);
  const last = all[all.length - 1];
  const bodies = last ? [...last.querySelectorAll(S.body)].filter((b) => !b.parentElement?.closest(S.body)) : [];
  const generating = !!document.querySelector(S.stop);
  return {
    count: all.length,
    text: bodies.map(md).join("\n\n").trim(),
    generating,
    done: !generating && !!last?.querySelector(S.regenerate),
  };
}

/** Abre (true) o cierra (false) el menú de modelos; devuelve si existe el botón. */
function pageModelMenu(S: Sel, open: boolean): boolean {
  const form = document.querySelector(S.composer)?.closest("form");
  const b = form?.querySelector<HTMLButtonElement>(S.modelButton);
  if (!b) return false;
  if ((b.getAttribute("aria-expanded") === "true") !== open) b.click();
  return true;
}

function pageModels(S: Sel): VeniceModel[] | null {
  const form = document.querySelector(S.composer)?.closest("form");
  const b = form?.querySelector(S.modelButton);
  const list = b && document.getElementById(b.getAttribute("aria-controls") ?? "");
  if (!list) return null;
  // textContent y no innerText: con la vista oculta no hay renderizado y innerText sale vacío.
  return [...list.querySelectorAll(S.modelItem)].map((i) => {
    const ps = i.querySelectorAll(S.modelName);
    return {
      name: ps[0]?.textContent?.trim() ?? "",
      // El primer span sin hijos con texto (« Privado », « Anon »): los de fuera envuelven todo.
      badge: [...i.querySelectorAll(S.modelBadge)].filter((s) => !s.children.length).map((s) => s.textContent?.trim() ?? "").find(Boolean) ?? "",
      description: ps[1]?.textContent?.trim() ?? "",
      selected: i.getAttribute("aria-checked") === "true",
    };
  });
}

function pageClickModel(S: Sel, name: string | null): boolean {
  const form = document.querySelector(S.composer)?.closest("form");
  const b = form?.querySelector(S.modelButton);
  const list = b && document.getElementById(b.getAttribute("aria-controls") ?? "");
  if (!list) return false;
  const target =
    name === null
      ? list.querySelector<HTMLElement>(S.moreModels)
      : [...list.querySelectorAll<HTMLElement>(S.modelItem)].find((i) => i.querySelector(S.modelName)?.textContent?.trim() === name);
  target?.click();
  return !!target;
}

// ---------------------------------------------------------------- lado de la app

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const veniceInfo = () => call<PageInfo>(pageInfo, SEL);
export const veniceRead = () => call<PageReply>(pageRead, SEL);
export const veniceStop = () => call<boolean>(pageClickStop, SEL);

const samePath = (a: string, b: string) => new URL(a).pathname.replace(/\/$/, "") === new URL(b).pathname.replace(/\/$/, "");

/** Espera a que la página tenga el composer (y, si se indica, a que esté en `path`). */
async function waitReady(path?: string, timeoutMs = 30000): Promise<PageInfo> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    // Durante la navegación la evaluación puede fallar: se reintenta.
    const info = await veniceInfo().catch(() => null);
    if (info?.ready && (!path || samePath(info.url, path))) return info;
    if (Date.now() > end) throw new Error("La página de Venice no está lista (¿sesión iniciada?).");
    await sleep(500);
  }
}

/** Abre un hilo concreto de Venice, o uno nuevo si `url` es null. */
export async function veniceOpenThread(url: string | null): Promise<PageInfo> {
  const info = await waitReady();
  if (url) {
    if (samePath(info.url, url)) return info;
  } else if (info.count === 0) {
    return info; // ya es un chat vacío
  }
  const target = url ?? newChatUrl(info.url);
  await call<boolean>(pageNavigate, target).catch(() => true);
  // Hasta que la URL no es la nueva, el composer que se ve es el de la página que se va.
  await waitReady(target);
  await sleep(1200); // React termina de montar la página nueva
  return waitReady(target);
}

/** /chat/agent/ID → /chat/agent ; /chat/ID → /chat */
function newChatUrl(current: string): string {
  const u = new URL(current);
  u.pathname = u.pathname.startsWith("/chat/agent") ? "/chat/agent" : "/chat";
  u.search = "";
  u.hash = "";
  return u.toString();
}

/** Modelos que el usuario tiene activados en el selector de Venice (null si no hay selector). */
export async function veniceModels(): Promise<VeniceModel[] | null> {
  await waitReady();
  if (!(await call<boolean>(pageModelMenu, SEL, true))) return null;
  try {
    // El menú se monta un instante después de abrirlo.
    for (let i = 0; i < 10; i++) {
      await sleep(150);
      const list = await call<VeniceModel[] | null>(pageModels, SEL);
      if (list?.length) return list;
    }
    return null;
  } finally {
    await call<boolean>(pageModelMenu, SEL, false).catch(() => false);
  }
}

/** Elige un modelo en Venice por su nombre; `null` = « Más modelos » (catálogo de Venice). */
export async function veniceSelectModel(name: string | null): Promise<void> {
  await waitReady();
  if (!(await call<boolean>(pageModelMenu, SEL, true))) throw new Error("Venice no muestra el selector de modelos.");
  for (let i = 0; i < 10; i++) {
    await sleep(150);
    if (await call<boolean>(pageClickModel, SEL, name)) return;
  }
  await call<boolean>(pageModelMenu, SEL, false).catch(() => false);
  throw new Error(name ? `Venice no tiene el modelo « ${name} ».` : "Venice no muestra « Más modelos ».");
}

/** Escribe el texto en el chat de Venice, lo envía y espera a que Venice lo acepte. */
export async function veniceSend(text: string, before: number): Promise<void> {
  let clicked = false;
  // Si React aún no estaba listo, el texto se pierde y el botón no sale: se reescribe.
  for (let attempt = 0; attempt < 3 && !clicked; attempt++) {
    if (!(await call<boolean>(pageType, SEL, text))) throw new Error("No encuentro la caja de texto de Venice.");
    for (let i = 0; i < 10 && !clicked; i++) {
      await sleep(150);
      clicked = await call<boolean>(pageClickSend, SEL);
    }
  }
  if (!clicked) throw new Error("Venice no muestra el botón de enviar.");
  // Aceptado = empieza a generar o aparece una respuesta nueva.
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    const info = await veniceInfo().catch(() => null);
    if (info && (info.generating || info.count > before)) return;
  }
  throw new Error("Venice no ha aceptado el mensaje.");
}
