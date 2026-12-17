// Agente sobre la web de Venice: Venice no tiene llamadas a herramientas nativas desde su
// chat web, así que se le enseña un protocolo de texto. Pide una herramienta escribiendo un
// bloque de código ```tool con un objeto JSON; la app lo ejecuta en la carpeta del proyecto
// (con las mismas herramientas y aprobaciones que el agente por API) y le devuelve el
// resultado como siguiente mensaje del mismo chat.
import type { ToolCallRec } from "./api";
import { uid } from "./state";

export interface ToolDefLite {
  name: string;
  description: string;
  parameters: { properties?: Record<string, { type?: string; description?: string }>; required?: string[] };
}

/** Cabecera con la que empiezan los mensajes de resultados (Venice la ve; el usuario no la escribe). */
export const RESULTS_HEADER = "[Resultados de herramientas]";
const MAX_RESULT_CHARS = 15_000;
const MAX_TOTAL_CHARS = 45_000;

function signature(t: ToolDefLite): string {
  const props = t.parameters.properties ?? {};
  const req = new Set(t.parameters.required ?? []);
  const args = Object.entries(props)
    .map(([k, v]) => `${k}${req.has(k) ? "" : "?"}: ${v.type ?? "any"}${v.description ? ` (${v.description})` : ""}`)
    .join("; ");
  return `- ${t.name} — ${t.description}${args ? `\n  arguments: ${args}` : ""}`;
}

/** Instrucciones que se anteponen al primer mensaje de un hilo de Venice con carpeta. */
export function agentPreamble(system: string, tools: ToolDefLite[]): string {
  return `[Instrucciones de Venice Desktop — léelas y síguelas durante toda esta conversación]

You are running inside Venice Desktop, a desktop app that gives you tools on the user's computer. IMPORTANT: these tools are NOT native functions of this chat. Never try a native function/tool call with these names: it fails with "Tool not found". You use them ONLY by writing plain text in your reply:

To call a tool, write a fenced code block whose language is \`tool\`, containing exactly ONE JSON object:
\`\`\`tool
{"name": "read_file", "arguments": {"path": "src/main.ts"}}
\`\`\`
Rules:
- You may write several tool blocks in one reply; they run in order. After your tool blocks, END your reply and wait.
- The app runs them and answers with a message that starts with "${RESULTS_HEADER}". Never invent or predict tool results.
- The JSON must be valid: inside strings escape newlines as \\n, quotes as \\" and backslashes as \\\\.
- Do not use your own built-in tools (web search, code interpreter, image generation) for the user's project: only these tools.
- When the task is finished, or you need the user's input, reply normally WITHOUT any tool block.
- Answer in the user's language (Spanish unless they write in another one), whatever the language of these instructions.

Available tools:
${tools.map(signature).join("\n")}

${system}

[Fin de las instrucciones. Mensaje del usuario:]
`;
}

/** JSON.parse tolerante: saltos de línea o tabuladores sin escapar dentro de las cadenas. */
function lenientJson(src: string): unknown {
  try {
    return JSON.parse(src);
  } catch {
    let out = "";
    let inStr = false;
    for (let i = 0; i < src.length; i++) {
      const c = src[i];
      if (inStr) {
        if (c === "\\") {
          out += c + (src[++i] ?? "");
          continue;
        }
        if (c === '"') inStr = false;
        else if (c === "\n") {
          out += "\\n";
          continue;
        } else if (c === "\r") continue;
        else if (c === "\t") {
          out += "\\t";
          continue;
        }
      } else if (c === '"') inStr = true;
      out += c;
    }
    return JSON.parse(out);
  }
}

const FENCE = /```([\w-]*)[ \t]*\n([\s\S]*?)\n```/g;

/**
 * Extrae las llamadas a herramientas de una respuesta de Venice. Devuelve las llamadas y el
 * texto sin sus bloques. Un bloque que parece una llamada pero no se puede leer se convierte
 * en una llamada con error, para que Venice lo corrija.
 */
export function parseToolCalls(text: string, known: Set<string>): { calls: ToolCallRec[]; text: string } {
  const calls: ToolCallRec[] = [];
  const rest = text.replace(FENCE, (whole, lang: string, body: string) => {
    const l = lang.toLowerCase();
    const trimmed = body.trim();
    if (!(l === "tool" || ((l === "json" || l === "") && trimmed.startsWith("{") && /"name"\s*:/.test(trimmed)))) return whole;
    let name = "";
    let args: Record<string, unknown> = {};
    let problem = "";
    try {
      const v = lenientJson(trimmed) as Record<string, unknown>;
      name = typeof v?.name === "string" ? v.name : "";
      const a = v?.arguments ?? v?.args ?? v?.parameters;
      if (a && typeof a === "object") args = a as Record<string, unknown>;
      else if (typeof a === "string") args = lenientJson(a) as Record<string, unknown>;
      else {
        const { name: _n, ...flat } = v ?? {};
        args = flat;
      }
      if (!name) problem = 'Falta "name" en el bloque tool.';
      else if (!known.has(name)) problem = `Herramienta desconocida: « ${name} ». Usa solo las de la lista.`;
    } catch (e) {
      problem = `El bloque tool no es JSON válido (${e instanceof Error ? e.message : String(e)}). Repite la llamada con JSON válido.`;
    }
    if (l !== "tool" && problem) return whole; // un bloque json cualquiera, no una llamada
    calls.push({
      id: uid(),
      name: name || "tool",
      arguments: JSON.stringify(args),
      status: problem ? "error" : "queued",
      ...(problem ? { result: `Error: ${problem}` } : {}),
    });
    return "";
  });
  return { calls, text: rest.replace(/\n{3,}/g, "\n\n").trim() };
}

/** ¿La respuesta muestra que Venice intentó llamadas nativas en vez de bloques ```tool? */
export function triedNativeTools(text: string): boolean {
  return /tool not found|herramientas? nativas?|native (tool|function)|function call|no (pude|puedo|he podido) (usar|llamar|ejecutar) (las |ninguna )?herramientas?|llamadas? a herramientas? (fallaron|falló)/i.test(text);
}

export const NATIVE_NUDGE = `${"[Venice Desktop]"} Has intentado llamar a las herramientas como funciones nativas del chat, y eso no funciona aquí. Escríbelas como texto en tu respuesta, con un bloque de código de lenguaje tool, por ejemplo:
\`\`\`tool
{"name": "list_files", "arguments": {"path": "."}}
\`\`\`
Sigue con la tarea así.`;

const STATUS: Record<ToolCallRec["status"], string> = {
  queued: "no ejecutada",
  pending: "no ejecutada",
  running: "no ejecutada",
  done: "ok",
  error: "error",
  denied: "rechazada por el usuario",
};

/** Mensaje con los resultados que se devuelve a Venice. */
export function resultsMessage(calls: ToolCallRec[]): string {
  let budget = MAX_TOTAL_CHARS;
  const parts = calls.map((c, i) => {
    let r = c.result ?? "(sin salida)";
    const cap = Math.max(1_000, Math.min(MAX_RESULT_CHARS, budget));
    if (r.length > cap) r = `${r.slice(0, cap)}\n[… salida cortada: ${r.length - cap} caracteres más. Pide un fragmento concreto si lo necesitas.]`;
    budget -= r.length;
    return `### ${i + 1}. ${c.name} ${c.arguments.length > 300 ? c.arguments.slice(0, 300) + "…" : c.arguments}\nestado: ${STATUS[c.status]}\n\`\`\`\n${r}\n\`\`\``;
  });
  return `${RESULTS_HEADER}\n\n${parts.join("\n\n")}\n\nSigue con la tarea: más bloques tool si hacen falta, o la respuesta final sin bloques.`;
}
