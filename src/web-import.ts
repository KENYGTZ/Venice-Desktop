// Modo web: importar una conversación pegada como texto (por ejemplo, un chat del modo
// Agente de Venice copiado desde otro navegador, que la copia de seguridad de Venice no
// incluye). Se guarda como un mensaje « importado » y Venice la recibe como contexto,
// junto con las instrucciones del agente, en el primer mensaje del hilo.
import type { Conversation } from "./api";
import { $, el, errMsg, state, uid } from "./state";
import { toast } from "./ui";
import { renderSidebar } from "./sidebar";
import { renderConversation } from "./thread";
import { saveCurrent } from "./run";
import { ensureAgent, WEB_MODEL } from "./web-run";

/** Más allá de esto se conserva el final de la conversación (lo más reciente). */
export const MAX_IMPORT_CHARS = 60_000;

const dlg = () => $<HTMLDialogElement>("#import-dialog");
const titleIn = () => $<HTMLInputElement>("#import-title");
const textIn = () => $<HTMLTextAreaElement>("#import-text");
const count = () => $<HTMLParagraphElement>("#import-count");

function updateCount() {
  const n = textIn().value.trim().length;
  count().textContent = !n
    ? ""
    : n > MAX_IMPORT_CHARS
      ? `${n.toLocaleString("es-ES")} caracteres: es muy larga, Venice recibirá solo los últimos ${MAX_IMPORT_CHARS.toLocaleString("es-ES")}.`
      : `${n.toLocaleString("es-ES")} caracteres.`;
}

export function openImportDialog() {
  titleIn().value = "";
  textIn().value = "";
  updateCount();
  dlg().showModal();
  textIn().focus();
}

/** Contexto importado de la conversación, listo para anteponerlo al primer mensaje a Venice. */
export function importedContext(conv: Conversation): string {
  const text = conv.messages
    .filter((m) => m.imported)
    .map((m) => m.content)
    .join("\n\n---\n\n");
  if (!text) return "";
  const cut = text.length > MAX_IMPORT_CHARS ? `[… se omitió el principio de la conversación]\n${text.slice(-MAX_IMPORT_CHARS)}` : text;
  return `[Conversación anterior del usuario, importada como contexto. Úsala para saber de qué veníais hablando; no la repitas.]
<<<
${cut}
>>>

[Nuevo mensaje del usuario:]
`;
}

async function doImport() {
  const text = textIn().value.trim();
  if (!text) return toast("Pega primero la conversación.", true);
  const firstLine = text.split("\n").find((l) => l.trim())?.trim() ?? "";
  const title = (titleIn().value.trim() || `Importada: ${firstLine}`).replace(/\s+/g, " ").slice(0, 60);
  const now = Date.now();
  const conv: Conversation = {
    id: uid(),
    title,
    kind: "code",
    model: WEB_MODEL,
    createdAt: now,
    updatedAt: now,
    systemPrompt: null,
    messages: [{ id: uid(), role: "user", content: text, createdAt: now, imported: true }],
    permissionMode: "ask",
  };
  try {
    await ensureAgent(conv);
  } catch (e) {
    toast(`Sin carpeta personal: ${errMsg(e)}`, true);
  }
  state.current = conv;
  dlg().close();
  renderSidebar();
  renderConversation();
  await saveCurrent();
  el.input.focus();
  toast("Conversación importada: escribe qué quieres hacer y Venice la tendrá en cuenta.");
}

export function initImport() {
  textIn().addEventListener("input", updateCount);
  $("#import-cancel").addEventListener("click", () => dlg().close());
  $<HTMLFormElement>("#import-form").addEventListener("submit", (e) => {
    e.preventDefault();
    void doImport();
  });
}
