// Modo web: importar conversaciones desde archivos (o pegadas como texto). Los chats del modo
// Agente de Venice viven en cada navegador y su copia de seguridad no los incluye; aquí se
// registran en la app como conversaciones de agente con un mensaje « importado », y Venice lo
// recibe como contexto, junto con las instrucciones del agente, en el primer mensaje del hilo.
import type { Conversation } from "./api";
import { api } from "./api";
import { $, el, errMsg, state, uid } from "./state";
import { toast } from "./ui";
import { refreshConvs, renderSidebar } from "./sidebar";
import { renderConversation } from "./thread";
import { saveCurrent } from "./run";
import { ensureAgent, WEB_MODEL } from "./web-run";
import { readChatFiles, type ImportedChat } from "./chat-files";
import { escapeHtml } from "./markdown";
import { veniceExportSnippet } from "./venice-export";
import { copy } from "./ui";

/** Tope de caracteres que se envían a Venice por conversación. Por encima se conserva el
 *  principio y el final (en un traspaso lo importante suele estar al principio). */
export const MAX_IMPORT_CHARS = 120_000;

/** Recorta dejando el principio y el final, con una marca de lo omitido en medio. */
export function trimForVenice(text: string): string {
  if (text.length <= MAX_IMPORT_CHARS) return text;
  const head = Math.ceil(MAX_IMPORT_CHARS * 0.6);
  const tail = MAX_IMPORT_CHARS - head;
  const omit = text.length - head - tail;
  return `${text.slice(0, head)}\n\n[… se omitieron ${omit.toLocaleString("es-ES")} caracteres del medio de la conversación …]\n\n${text.slice(-tail)}`;
}

const dlg = () => $<HTMLDialogElement>("#import-dialog");
const titleIn = () => $<HTMLInputElement>("#import-title");
const textIn = () => $<HTMLTextAreaElement>("#import-text");
const count = () => $<HTMLParagraphElement>("#import-count");
const drop = () => $<HTMLDivElement>("#import-drop");
const fileIn = () => $<HTMLInputElement>("#import-files");
const found = () => $<HTMLUListElement>("#import-found");

let fromFiles: ImportedChat[] = [];
let notes: string[] = [];
let reading = false;

const fmt = (n: number) => n.toLocaleString("es-ES");

function render() {
  const list = found();
  list.hidden = !fromFiles.length && !notes.length;
  list.innerHTML =
    fromFiles
      .map((c) => `<li><span>${escapeHtml(c.title)}</span><small>${fmt(c.text.length)} car.${c.text.length > MAX_IMPORT_CHARS ? " · se usará el principio y el final" : ""} · ${escapeHtml(c.source)}</small></li>`)
      .join("") + notes.map((n) => `<li class="note">${escapeHtml(n)}</li>`).join("");
  const pasted = textIn().value.trim().length;
  const total = fromFiles.length + (pasted ? 1 : 0);
  count().textContent = reading
    ? "Leyendo archivos…"
    : total
      ? `${total > 1 ? `${total} conversaciones listas` : "1 conversación lista"} para importar.${pasted > MAX_IMPORT_CHARS ? ` El texto pegado es muy largo: Venice recibirá el principio y el final (unos ${fmt(MAX_IMPORT_CHARS)} caracteres).` : ""}`
      : "";
}

async function addFiles(files: File[]) {
  if (!files.length) return;
  reading = true;
  render();
  try {
    const r = await readChatFiles(files);
    fromFiles.push(...r.chats);
    notes.push(...r.notes);
  } catch (e) {
    notes.push(errMsg(e));
  } finally {
    reading = false;
    render();
  }
}

export function openImportDialog() {
  fromFiles = [];
  notes = [];
  titleIn().value = "";
  textIn().value = "";
  fileIn().value = "";
  render();
  dlg().showModal();
}

/** Contexto importado de la conversación, listo para anteponerlo al primer mensaje a Venice. */
export function importedContext(conv: Conversation): string {
  const text = conv.messages
    .filter((m) => m.imported)
    .map((m) => m.content)
    .join("\n\n---\n\n");
  if (!text) return "";
  const cut = trimForVenice(text);
  return `[Conversación anterior del usuario, importada como contexto. Úsala para saber de qué veníais hablando; no la repitas.]
<<<
${cut}
>>>

[Nuevo mensaje del usuario:]
`;
}

async function makeConversation(title: string, text: string, at: number): Promise<Conversation> {
  const conv: Conversation = {
    id: uid(),
    title: title.replace(/\s+/g, " ").slice(0, 60) || "Conversación importada",
    kind: "code",
    model: WEB_MODEL,
    createdAt: at,
    updatedAt: at,
    systemPrompt: null,
    messages: [{ id: uid(), role: "user", content: text, createdAt: at, imported: true }],
    permissionMode: "ask",
  };
  await ensureAgent(conv);
  return conv;
}

async function doImport() {
  if (reading) return toast("Espera a que terminen de leerse los archivos.", true);
  const pasted = textIn().value.trim();
  const items: { title: string; text: string }[] = fromFiles.map((c) => ({ title: `Importada: ${c.title}`, text: c.text }));
  if (pasted) {
    const firstLine = pasted.split("\n").find((l) => l.trim())?.trim() ?? "";
    items.push({ title: titleIn().value.trim() || `Importada: ${firstLine}`, text: pasted });
  }
  if (!items.length) return toast("Pasa algún archivo o pega el texto de un chat.", true);
  let last: Conversation | null = null;
  let saved = 0;
  try {
    const now = Date.now();
    for (const [i, it] of items.entries()) {
      // Fechas escalonadas: en la barra lateral quedan en el orden de importación.
      const conv = await makeConversation(it.title, it.text, now - (items.length - 1 - i));
      await api.saveConversation(conv);
      last = conv;
      saved++;
    }
  } catch (e) {
    toast(`Importación incompleta (${saved} de ${items.length}): ${errMsg(e)}`, true);
  }
  if (!last) return;
  dlg().close();
  state.current = last;
  await refreshConvs().catch(() => undefined);
  renderSidebar();
  renderConversation();
  await saveCurrent();
  el.input.focus();
  toast(
    saved > 1
      ? `${saved} conversaciones importadas: están en la barra lateral. Abre una y escribe; Venice tendrá en cuenta su contenido.`
      : "Conversación importada: escribe qué quieres hacer y Venice la tendrá en cuenta.",
  );
}

export function initImport() {
  textIn().addEventListener("input", render);
  $("#import-cancel").addEventListener("click", () => dlg().close());
  $("#import-copy-code").addEventListener("click", async (e) => {
    try {
      await copy(veniceExportSnippet(), e.currentTarget as HTMLElement);
      toast("Código copiado: pégalo en la consola (F12) de la pestaña de Venice en Opera.");
    } catch (err) {
      toast(`No se pudo copiar: ${errMsg(err)}`, true);
    }
  });
  $("#import-pick").addEventListener("click", (e) => {
    e.stopPropagation();
    fileIn().click();
  });
  drop().addEventListener("click", () => fileIn().click());
  drop().addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") fileIn().click();
  });
  fileIn().addEventListener("change", () => {
    void addFiles([...(fileIn().files ?? [])]);
    fileIn().value = "";
  });
  // Arrastrar archivos sobre la ventana de importación (y no a los adjuntos del mensaje).
  dlg().addEventListener("dragover", (e) => {
    e.preventDefault();
    drop().classList.add("over");
  });
  dlg().addEventListener("dragleave", (e) => {
    if (!dlg().contains(e.relatedTarget as Node | null)) drop().classList.remove("over");
  });
  dlg().addEventListener("drop", (e) => {
    e.preventDefault();
    e.stopPropagation();
    drop().classList.remove("over");
    void addFiles([...(e.dataTransfer?.files ?? [])]);
  });
  $<HTMLFormElement>("#import-form").addEventListener("submit", (e) => {
    e.preventDefault();
    void doImport();
  });
}
