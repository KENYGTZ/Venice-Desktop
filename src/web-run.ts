// Modo web: el mensaje se escribe en el chat de Venice (su web, con la sesión del usuario)
// y la respuesta se lee de la página y se muestra en la conversación de la app.
// Con una carpeta de trabajo, la conversación es un agente: Venice pide herramientas con
// bloques ```tool (web-agent.ts), la app las ejecuta con aprobación y le devuelve el resultado.
import type { Conversation, Message } from "./api";
import { api } from "./api";
import { desktopDir, documentDir, downloadDir } from "@tauri-apps/api/path";
import { el, errMsg, opts, state, sysPrompt, toolCtx, uid } from "./state";
import { autoGrow, toast } from "./ui";
import { renderSidebar } from "./sidebar";
import { loadInstructions, updateComposerState } from "./chrome";
import { renderConversation, rerenderMessage } from "./thread";
import { renderActivity, runToolCalls, saveCurrent } from "./run";
import { veniceInfo, veniceOpenThread, veniceRead, veniceSend, veniceStop, type AttachFile } from "./venice-bridge";
import { renderAttachments } from "./attachments";
import { showVenice } from "./venice-view";
import { currentWebModel } from "./web-models";
import { importedContext } from "./web-import";
import { agentPreamble, NATIVE_NUDGE, parseToolCalls, resultsMessage, triedNativeTools, type ToolDefLite } from "./web-agent";

export const WEB_MODEL = "venice-web";
const POLL_MS = 600;
const MAX_WAIT_MS = 10 * 60_000;
const MAX_STEPS = 40;
/** Herramientas que el agente web puede usar (sin las que necesitan la API de Venice). */
const WEB_AGENT_TOOLS = new Set(["list_files", "read_file", "search_files", "write_file", "edit_file", "run_command", "git_status", "git_diff", "git_log"]);

type WebConversation = Conversation & {
  /** Hilo de Venice de esta conversación. */
  veniceUrl?: string;
  /** Resultados aún no enviados a Venice (el usuario rechazó una acción): van con su siguiente mensaje. */
  pendingWebResults?: string;
  /** Carpeta para la que Venice ya recibió las instrucciones del agente en este hilo. */
  webAgentFor?: string;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const isAgent = (c: Conversation) => c.kind === "code" && !!c.workspace;

let home: string | null = null;
/** Carpeta personal del usuario (autorizada como carpeta de trabajo por defecto del modo web). */
export async function homeFolder(): Promise<string> {
  home ??= await api.homeWorkspace();
  return home;
}

/** Con la carpeta personal como raíz: dónde están Escritorio, Documentos y Descargas. */
async function homeHint(ws: string): Promise<string> {
  if (ws !== (await homeFolder().catch(() => null))) return "";
  const rel = (p: string) => {
    const a = p.replace(/[\\/]+$/, "");
    return a.toLowerCase().startsWith(ws.toLowerCase()) ? a.slice(ws.length).replace(/^[\\/]+/, "") || "." : a;
  };
  const dirs: string[] = [];
  for (const [label, get] of [["Desktop", desktopDir], ["Documents", documentDir], ["Downloads", downloadDir]] as const) {
    try {
      dirs.push(`${label}: ${rel(await get())}`);
    } catch {
      // carpeta especial que no existe en este equipo
    }
  }
  return `\n\nThe project root is the user's personal (home) folder, not a code project. Use paths relative to it. ${dirs.join(" · ")}. When the user says "escritorio", "documentos" or "descargas", use those folders.`;
}

/** Acceso a todo el PC (Windows): rutas absolutas en cualquier disco, con aprobación fuera de la carpeta. */
const FULL_PC_HINT = `

FULL PC ACCESS IS ON. The user wants you to be able to open and change anything on this Windows PC, not only the personal folder:
- list_files, read_file, search_files, write_file and edit_file accept ABSOLUTE Windows paths on any drive (e.g. "C:\\Program Files", "D:\\Juegos\\config.ini"). Relative paths stay relative to the personal folder.
- To find something whose location you do not know, use run_command with PowerShell, for example: Get-ChildItem -Path C:\\ -Recurse -Filter "*godot*" -ErrorAction SilentlyContinue | Select-Object -First 20 FullName. To list drives: Get-PSDrive -PSProvider FileSystem.
- run_command can also open programs or files (Start-Process "ruta"), change settings and run any command; it starts in the personal folder.
- The user approves every change outside the personal folder in the app. Never say you cannot access the PC: use the tools.
- Files under C:\\Windows or C:\\Program Files may need administrator rights; if access is denied, tell the user.`;

/** En modo web toda conversación es un agente: sin carpeta elegida, la personal. */
export async function ensureAgent(conv: Conversation) {
  // Acceso a todo el PC salvo que el usuario lo haya quitado en esta conversación.
  conv.systemAccess ??= true;
  if (conv.workspace) return;
  conv.kind = "code";
  conv.workspace = await homeFolder();
  conv.permissionMode ??= "ask";
  conv.mcp = false;
  conv.webSearch = false;
}

/** Envío desde la caja de texto en modo web. */
export async function sendWeb() {
  if (state.busy) return stopWeb();
  const text = el.input.value.trim();
  if (!text && !state.pending.images.length) return;
  if (!state.current) {
    const o = opts();
    const now = Date.now();
    state.current = {
      id: uid(),
      title: text.replace(/\s+/g, " ").slice(0, 60) || "Imagen",
      kind: "code",
      model: WEB_MODEL,
      createdAt: now,
      updatedAt: now,
      systemPrompt: null,
      messages: [],
      ...(o.workspace ? { workspace: o.workspace } : {}),
      permissionMode: o.permissionMode,
      systemAccess: o.systemAccess,
      ...(o.projectId ? { projectId: o.projectId } : {}),
    };
  }
  const conv = state.current as WebConversation;
  try {
    await ensureAgent(conv);
  } catch (e) {
    toast(`Sin carpeta personal: ${errMsg(e)}`, true);
  }
  // Imágenes adjuntadas en la caja de la app: se mandan a Venice y se guardan en el mensaje.
  const images = state.pending.images.slice();
  const otros = state.pending.files.length;
  state.pending.images = [];
  state.pending.files = [];
  renderAttachments();
  if (otros) toast("Venice solo recibe imágenes aquí. Para otros archivos, pídele al agente que los lea de tu PC.");
  conv.messages.push({ id: uid(), role: "user", content: text, createdAt: Date.now(), ...(images.length ? { images } : {}) });
  el.input.value = "";
  autoGrow(el.input);
  let prompt = text;
  if (conv.pendingWebResults) {
    prompt = `${conv.pendingWebResults}\n\nMensaje del usuario:\n${text}`;
    delete conv.pendingWebResults;
  }
  await runWebTurn(prompt, images);
}

export async function stopWeb() {
  if (!state.busy) return;
  state.busy.stopped = true;
  // Una aprobación pendiente cuenta como rechazo.
  for (const resolve of state.approvals.values()) resolve("deny");
  await veniceStop().catch(() => {});
}

/** Un intercambio: envía `prompt` al hilo de Venice de la conversación y vuelca la respuesta en `msg`. */
/** data:URL (p. ej. de los adjuntos de la app) → archivo para Venice. */
function dataUrlToAttach(url: string, i: number): AttachFile | null {
  const m = /^data:([^;]+);base64,(.*)$/s.exec(url);
  if (!m) return null;
  const type = m[1];
  const ext = (type.split("/")[1] || "png").replace("+xml", "").replace("jpeg", "jpg").replace("svg", "svg");
  return { name: `imagen-${i + 1}.${ext}`, type, b64: m[2] };
}

async function exchange(conv: WebConversation, msg: Message, prompt: string, images: string[] = []) {
  // Mismo hilo de Venice que la última vez; si la conversación es nueva, un chat nuevo.
  await veniceOpenThread(conv.veniceUrl ?? null);
  const before = (await veniceInfo()).count;
  const files = images.map(dataUrlToAttach).filter((f): f is AttachFile => !!f);
  await veniceSend(prompt, before, files);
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
}

async function agentTools(conv: Conversation): Promise<ToolDefLite[]> {
  const defs = await api.toolDefinitions(toolCtx(conv));
  const out: ToolDefLite[] = [];
  for (const d of defs) {
    const f = d.definition.function;
    if (!WEB_AGENT_TOOLS.has(f.name)) continue;
    state.risks.set(f.name, d.risk);
    out.push({ name: f.name, description: f.description, parameters: f.parameters as ToolDefLite["parameters"] });
  }
  return out;
}

function activity(phase: string, step: number, runStart: number) {
  state.activity = { phase, since: Date.now(), runStart, step, maxSteps: MAX_STEPS };
  renderActivity();
}

/**
 * Envía `prompt` a Venice y, si la conversación tiene carpeta, sigue el bucle del agente:
 * ejecuta los bloques ```tool de cada respuesta y devuelve los resultados hasta que Venice
 * contesta sin herramientas, el usuario rechaza una acción o pulsa parar.
 */
export async function runWebTurn(prompt: string, images: string[] = []): Promise<Message | null> {
  const conv = state.current as WebConversation | null;
  if (!conv) return null;
  const runStart = Date.now();
  state.busy = { requestId: "", msgId: "", stopped: false };
  state.lastRun = null;
  const timer = window.setInterval(renderActivity, 1000);
  updateComposerState();
  renderSidebar();
  let last: Message | null = null;
  let outcome: { kind: "done" | "stopped" | "denied" | "error" | "limit"; text: string } = { kind: "done", text: "" };
  let steps = 0;
  let nudged = false;
  let primed = false;
  try {
    let tools: ToolDefLite[] = [];
    const known = new Set<string>();
    if (isAgent(conv)) {
      activity("Preparando las herramientas…", 1, runStart);
      await loadInstructions(conv.workspace!);
      tools = await agentTools(conv);
      for (const t of tools) known.add(t.name);
      // Primera tarea de este hilo de Venice con esta carpeta (hilo nuevo, o una conversación
      // que antes era solo chat): primero las instrucciones del agente, luego la tarea.
      // La clave incluye el acceso a todo el PC: si cambia, Venice recibe de nuevo las instrucciones.
      const agentKey = conv.workspace + (conv.systemAccess ? "|pc" : "");
      if (conv.webAgentFor !== agentKey) {
        const system = sysPrompt(conv).replace("(French by default)", "(Spanish by default)") + (await homeHint(conv.workspace!)) + (conv.systemAccess ? FULL_PC_HINT : "");
        prompt = agentPreamble(system, tools) + importedContext(conv) + prompt;
        primed = true;
      }
    }
    for (let step = 1; ; step++) {
      if (step > MAX_STEPS) {
        outcome = { kind: "limit", text: `Límite de ${MAX_STEPS} pasos: escribe « Continúa » para seguir.` };
        break;
      }
      steps = step;
      const msg: Message = { id: uid(), role: "assistant", content: "", model: currentWebModel() ?? WEB_MODEL, createdAt: Date.now() };
      conv.messages.push(msg);
      last = msg;
      state.busy.msgId = msg.id;
      renderConversation();
      if (known.size) activity("Venice está respondiendo…", step, runStart);
      try {
        // Las imágenes del usuario van solo en el primer envío (su mensaje), no en los resultados.
        await exchange(conv, msg, prompt, step === 1 ? images : []);
        if (primed) conv.webAgentFor = conv.workspace + (conv.systemAccess ? "|pc" : "");
      } catch (e) {
        msg.error = errMsg(e);
        toast(errMsg(e), true);
        // Si la página de Venice no responde (sesión cerrada, aviso, captcha…), se enseña para verlo.
        showVenice(true);
        outcome = { kind: "error", text: `Error: ${msg.error}` };
        break;
      }
      if (state.busy?.stopped) {
        outcome = { kind: "stopped", text: "Parado." };
        break;
      }
      if (!known.size) break;
      const { calls, text } = parseToolCalls(msg.content, known);
      if (!calls.length) {
        // Venice intentó sus herramientas nativas: se le recuerda el formato (una vez por tarea).
        if (!nudged && triedNativeTools(msg.content)) {
          nudged = true;
          prompt = NATIVE_NUDGE;
          continue;
        }
        break;
      }
      msg.content = text;
      msg.toolCalls = calls;
      rerenderMessage(msg, true);
      await saveCurrent();
      activity("Ejecutando herramientas", step, runStart);
      const res = await runToolCalls(conv, msg);
      if (res === "stopped") {
        outcome = { kind: "stopped", text: "Parado." };
        break;
      }
      if (res === "denied") {
        // Venice no sabe aún que se rechazó: se le dirá con el siguiente mensaje del usuario.
        conv.pendingWebResults = resultsMessage(calls);
        outcome = { kind: "denied", text: "En pausa: has rechazado una acción. Escribe cómo seguir." };
        break;
      }
      prompt = resultsMessage(calls);
    }
  } catch (e) {
    toast(errMsg(e), true);
    outcome = { kind: "error", text: `Error: ${errMsg(e)}` };
  } finally {
    clearInterval(timer);
    state.busy = null;
    state.activity = null;
    for (const resolve of state.approvals.values()) resolve("deny");
    state.approvals.clear();
    if (isAgent(conv)) {
      const secs = Math.round((Date.now() - runStart) / 1000);
      state.lastRun = {
        kind: outcome.kind,
        text: outcome.kind === "done" ? `Listo en ${secs} s · ${steps} paso${steps > 1 ? "s" : ""}` : outcome.text,
        canContinue: outcome.kind !== "done" && outcome.kind !== "denied",
        convId: conv.id,
      };
    }
    conv.updatedAt = Date.now();
    if (last) rerenderMessage(last, true);
    renderActivity();
    updateComposerState();
    renderSidebar();
    await saveCurrent();
  }
  return last;
}
