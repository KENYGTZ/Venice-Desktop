// Fase 2 (parte 2): que Venice controle la pantalla.
// Bucle cerrado: capturo la pantalla -> se la mando a Venice pidiéndole UNA acción en JSON ->
// la muestro y TÚ la apruebas (freno) -> la ejecuto en el escritorio -> vuelvo a capturar para
// verificar el resultado -> repito. Reutiliza el puente de Venice (veniceSend/veniceRead).
import { api } from "./api";
import type { DesktopAction } from "./api";
import { $ } from "./state";
import { toast } from "./ui";
import { veniceInfo, veniceRead, veniceSend, veniceOpenThread, type AttachFile } from "./venice-bridge";

const MAX_STEPS = 40;
const REPLY_TIMEOUT_MS = 120_000;
const POLL_MS = 500;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Acción que Venice propone (incluye "done" para terminar, que no es acción de escritorio). */
interface Proposed {
  kind: DesktopAction["kind"] | "done";
  x?: number;
  y?: number;
  text?: string;
  reason?: string;
}

type Decision = "approve" | "reject" | "stop";

let running = false;
let decide: ((d: Decision) => void) | null = null;

const num = (v: unknown): number | undefined => {
  const n = typeof v === "string" ? parseFloat(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? Math.round(n) : undefined;
};

/** Saca el JSON de la respuesta de Venice y lo normaliza (acepta claves en español o inglés). */
function parseAction(reply: string): Proposed | null {
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(reply);
  const raw = fence ? fence[1] : reply;
  const b = raw.indexOf("{");
  const e = raw.lastIndexOf("}");
  if (b < 0 || e <= b) return null;
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(raw.slice(b, e + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
  const a = (obj.accion ?? obj.action ?? obj) as Record<string, unknown>;
  const kind = String(a.tipo ?? a.kind ?? "").trim().toLowerCase().replace(/\s+/g, "_");
  const valid = ["move", "click", "double_click", "right_click", "type", "key", "done"];
  if (!valid.includes(kind)) return null;
  const textVal = a.texto ?? a.text ?? a.tecla ?? a.key;
  return {
    kind: kind as Proposed["kind"],
    x: num(a.x),
    y: num(a.y),
    text: textVal == null ? undefined : String(textVal),
    reason: typeof obj.razon === "string" ? obj.razon : typeof obj.reason === "string" ? obj.reason : undefined,
  };
}

function systemPrompt(goal: string, w: number, h: number): string {
  return [
    "Controlas el ordenador del usuario. Te paso una CAPTURA de toda la pantalla",
    `(resolución real ${w}×${h} píxeles; 0,0 = esquina superior izquierda).`,
    `OBJETIVO del usuario: «${goal}».`,
    "",
    "Responde SIEMPRE con UN ÚNICO bloque JSON y nada más, con este formato:",
    "```json",
    '{"razon":"qué ves y por qué esta acción","accion":{"tipo":"click","x":100,"y":200,"texto":""}}',
    "```",
    "Tipos de acción:",
    "- click, double_click, right_click, move → usan x,y en píxeles absolutos de la captura.",
    "- type → escribe el contenido de «texto» (cualquier carácter).",
    "- key → «texto» es una tecla o combinación: ENTER, TAB, ESC, BACKSPACE, DELETE, UP, DOWN,",
    "  LEFT, RIGHT, HOME, END, PAGEUP, PAGEDOWN, o combinaciones como CTRL+A, CTRL+C, ALT+F4.",
    "- done → cuando la tarea esté terminada.",
    "Una sola acción por respuesta. Después te mandaré una captura nueva del resultado para que lo verifiques.",
  ].join("\n");
}

/** Manda una captura + instrucción a Venice y espera su respuesta completa. */
async function askVenice(prompt: string, b64: string): Promise<string> {
  const file: AttachFile = { name: `pantalla-${Date.now()}.png`, type: "image/png", b64 };
  const before = (await veniceInfo()).count;
  await veniceSend(prompt, before, [file]);
  const end = Date.now() + REPLY_TIMEOUT_MS;
  for (;;) {
    if (!running) throw new Error("Parado.");
    await sleep(POLL_MS);
    const r = await veniceRead().catch(() => null);
    if (r && r.count > before && r.done) return r.text;
    if (Date.now() > end) throw new Error("Venice tardó demasiado en responder.");
  }
}

// --- UI -------------------------------------------------------------------

function el(id: string) {
  return $<HTMLElement>(id);
}

function logLine(html: string, cls = ""): void {
  const log = el("#sc-log");
  const div = document.createElement("div");
  div.className = "sc-item " + cls;
  div.innerHTML = html;
  log.appendChild(div);
  log.scrollTop = log.scrollHeight;
}

function describe(a: Proposed): string {
  switch (a.kind) {
    case "click": return `Clic en (${a.x}, ${a.y})`;
    case "double_click": return `Doble clic en (${a.x}, ${a.y})`;
    case "right_click": return `Clic derecho en (${a.x}, ${a.y})`;
    case "move": return `Mover el ratón a (${a.x}, ${a.y})`;
    case "type": return `Escribir: «${a.text ?? ""}»`;
    case "key": return `Pulsar tecla: ${a.text ?? ""}`;
    case "done": return "Terminar (tarea completada)";
  }
}

function showButtons(opts: { approve?: boolean; reject?: boolean; stop?: boolean; start?: boolean }): void {
  el("#sc-approve").hidden = !opts.approve;
  el("#sc-reject").hidden = !opts.reject;
  el("#sc-stop").hidden = !opts.stop;
  el("#sc-start").hidden = !opts.start;
}

/** Espera a que el usuario apruebe, rechace o pare. Con auto-aprobar, resuelve solo. */
function waitDecision(auto: boolean): Promise<Decision> {
  if (auto) return Promise.resolve("approve");
  return new Promise<Decision>((resolve) => {
    decide = (d) => { decide = null; resolve(d); };
  });
}

const POINTER_KINDS = ["move", "click", "double_click", "right_click"];

async function runLoop(goal: string, auto: boolean): Promise<void> {
  running = true;
  el("#sc-setup").hidden = true;
  try {
    await veniceOpenThread(null); // conversación limpia para el control
  } catch {
    logLine("No pude abrir un chat nuevo en Venice; sigo en el actual.", "sc-warn");
  }
  for (let step = 1; running && step <= MAX_STEPS; step++) {
    logLine(`<b>Paso ${step}</b> · capturando la pantalla…`, "sc-muted");
    let b64: string;
    let w = 0;
    let h = 0;
    try {
      const cap = await api.captureScreen();
      b64 = cap.b64;
      w = cap.width;
      h = cap.height;
    } catch (e) {
      logLine(`Error al capturar: ${msg(e)}`, "sc-err");
      break;
    }
    logLine("Pensando… (Venice está mirando la pantalla)", "sc-muted");
    showButtons({ stop: true });
    let reply: string;
    try {
      reply = await askVenice(systemPrompt(goal, w, h), b64);
    } catch (e) {
      logLine(running ? `Venice no respondió: ${msg(e)}` : "Parado.", running ? "sc-err" : "sc-muted");
      break;
    }
    if (!running) break;
    const action = parseAction(reply);
    if (!action) {
      logLine("No entendí la acción de Venice. Respuesta:<br><small>" + escapeHtml(reply.slice(0, 400)) + "</small>", "sc-err");
      break;
    }
    if (action.reason) logLine(escapeHtml(action.reason), "sc-reason");
    if (action.kind === "done") {
      logLine("✅ Venice dice que la tarea está terminada.", "sc-ok");
      break;
    }
    logLine(`Acción propuesta: <b>${escapeHtml(describe(action))}</b>`, "sc-action-row");
    // Aviso de ventana elevada (la entrada sintética no le llegaría).
    if (POINTER_KINDS.includes(action.kind) && action.x != null && action.y != null) {
      try {
        if (await api.windowElevatedAt(action.x, action.y)) {
          logLine("⚠ Esa zona parece de un programa abierto como administrador: el clic podría no surtir efecto.", "sc-warn");
        }
      } catch { /* si no se puede comprobar, seguimos sin aviso */ }
    }
    if (!running) break;
    showButtons(auto ? { stop: true } : { approve: true, reject: true, stop: true });
    const d = await waitDecision(auto);
    if (d === "stop") { running = false; logLine("⏹ Parado por ti.", "sc-muted"); break; }
    if (d === "reject") { logLine("↩ Rechazada. Fin de la sesión.", "sc-muted"); break; }
    try {
      await api.desktopAction({ kind: action.kind, x: action.x, y: action.y, text: action.text });
      logLine("Ejecutada. Vuelvo a capturar para verificar…", "sc-ok");
    } catch (e) {
      logLine(`La acción falló: ${msg(e)}`, "sc-err");
      break;
    }
    await sleep(600); // deja que la pantalla reaccione antes de la próxima captura
  }
  running = false;
  showButtons({ start: true });
  el("#sc-setup").hidden = false;
}

function msg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
function escapeHtml(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));
}

export function initScreenControl(): void {
  const dlg = $<HTMLDialogElement>("#screen-control");
  el("#control-btn").addEventListener("click", () => {
    el("#sc-log").innerHTML = "";
    el("#sc-setup").hidden = false;
    showButtons({ start: true });
    dlg.showModal();
  });
  el("#sc-close").addEventListener("click", () => { running = false; decide?.("stop"); dlg.close(); });
  el("#sc-start").addEventListener("click", () => {
    const goal = $<HTMLTextAreaElement>("#sc-goal").value.trim();
    if (!goal) { toast("Escribe primero qué quieres que haga.", true); return; }
    const auto = $<HTMLInputElement>("#sc-auto").checked;
    if (auto && !confirm("Modo automático: Venice ejecutará cada acción SIN que la apruebes. ¿Seguro?")) return;
    void runLoop(goal, auto);
  });
  el("#sc-approve").addEventListener("click", () => decide?.("approve"));
  el("#sc-reject").addEventListener("click", () => decide?.("reject"));
  el("#sc-stop").addEventListener("click", () => { running = false; decide?.("stop"); });
}
