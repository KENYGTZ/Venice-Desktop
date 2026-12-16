// Modo web: el mensaje se escribe en el chat de Venice (su web, con la sesión del usuario)
// y la respuesta se lee de la página y se muestra en la conversación de la app.
import type { Conversation, Message } from "./api";
import { el, errMsg, opts, state, uid } from "./state";
import { autoGrow, toast } from "./ui";
import { renderSidebar } from "./sidebar";
import { updateComposerState } from "./chrome";
import { renderConversation, rerenderMessage } from "./thread";
import { saveCurrent } from "./run";
import { veniceInfo, veniceOpenThread, veniceRead, veniceSend, veniceStop } from "./venice-bridge";
import { showVenice } from "./venice-view";
import { currentWebModel } from "./web-models";

export const WEB_MODEL = "venice-web";
const POLL_MS = 600;
const MAX_WAIT_MS = 10 * 60_000;

type WebConversation = Conversation & { veniceUrl?: string };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Envío desde la caja de texto en modo web. */
export async function sendWeb() {
  if (state.busy) return stopWeb();
  const text = el.input.value.trim();
  if (!text) return;
  if (!state.current) {
    const o = opts();
    const now = Date.now();
    state.current = {
      id: uid(),
      title: text.replace(/\s+/g, " ").slice(0, 60),
      kind: o.kind,
      model: WEB_MODEL,
      createdAt: now,
      updatedAt: now,
      systemPrompt: null,
      messages: [],
      ...(o.projectId ? { projectId: o.projectId } : {}),
    };
  }
  state.current.messages.push({ id: uid(), role: "user", content: text, createdAt: Date.now() });
  el.input.value = "";
  autoGrow(el.input);
  await runWebTurn(text);
}

export async function stopWeb() {
  if (!state.busy) return;
  state.busy.stopped = true;
  await veniceStop().catch(() => {});
}

/** Envía `prompt` a Venice en el hilo de la conversación actual y vuelca la respuesta. */
export async function runWebTurn(prompt: string): Promise<Message | null> {
  const conv = state.current as WebConversation | null;
  if (!conv) return null;
  const msg: Message = { id: uid(), role: "assistant", content: "", model: currentWebModel() ?? WEB_MODEL, createdAt: Date.now() };
  conv.messages.push(msg);
  state.busy = { requestId: "", msgId: msg.id, stopped: false };
  updateComposerState();
  renderSidebar();
  renderConversation();
  await saveCurrent();
  try {
    // Mismo hilo de Venice que la última vez; si la conversación es nueva, un chat nuevo.
    await veniceOpenThread(conv.veniceUrl ?? null);
    const before = (await veniceInfo()).count;
    await veniceSend(prompt, before);
    const end = Date.now() + MAX_WAIT_MS;
    let started = false;
    for (;;) {
      await sleep(POLL_MS);
      const r = await veniceRead().catch(() => null);
      if (r && r.count < before) throw new Error("La página de Venice ha cambiado mientras respondía.");
      if (r && r.count > before) {
        started = true;
        if (r.text !== msg.content) {
          msg.content = r.text;
          rerenderMessage(msg);
        }
        if (r.done) break;
      }
      if (state.busy?.stopped) break;
      if (Date.now() > end) throw new Error(started ? "Venice tarda demasiado: respuesta cortada." : "Venice no ha respondido.");
    }
    conv.veniceUrl = (await veniceInfo()).url;
  } catch (e) {
    msg.error = errMsg(e);
    toast(errMsg(e), true);
    // Si la página de Venice no responde (sesión cerrada, aviso, captcha…), se enseña para verlo.
    showVenice(true);
  } finally {
    state.busy = null;
    conv.updatedAt = Date.now();
    rerenderMessage(msg, true);
    updateComposerState();
    renderSidebar();
    await saveCurrent();
  }
  return msg;
}
