// Fil de la conversation : accueil, rendu des messages, édition et régénération.
import { INIT_AGENTS_PROMPT, toolCardHtml } from "./agent";
import { api, type Citation, type Message, type Risk } from "./api";
import { escapeHtml, renderMarkdown } from "./markdown";
import { openSshDialog, workspaceLabel } from "./ssh-ui";
import { findProject, openProjectDialog, projectChars } from "./projects-ui";
import { el, FULL_PROJECT_CHARS, opts, state } from "./state";
import { autoGrow, copy, fillTopModelSelect, icons, isVenice, toast } from "./ui";
import { chooseWorkspace, renderChrome, selectWorkspace } from "./chrome";
import { runAgent, runImage, runQueued, runTransform, runTurn, saveCurrent } from "./run";
import { fork, switchBranch } from "./branches";
import { initSpeech, speak, speakingId } from "./speech";
import { openLightbox } from "./lightbox";
import { openSettings } from "./settings-ui";
import { isWebMode } from "./app-mode";
import { openImportDialog } from "./web-import";

// ---------------------------------------------------------------- messages

export function renderWelcome() {
  // Modo web: sin pantalla de carpeta ni de clave; se escribe directamente a Venice.
  if (isWebMode()) {
    const ws = state.mode === "code" ? state.draft.workspace : undefined;
    const cur = ws ? workspaceLabel(ws) : null;
    el.messages.innerHTML = `<div class="welcome"><h2>Venice</h2>
      <p>Escribe abajo y elige el modelo: Venice responde aquí. El botón « Venice » de arriba enseña su página.</p>
      <p class="muted small">${
        cur
          ? `Modo agente en <strong>${escapeHtml(cur.name)}</strong>: Venice puede leer archivos, editarlos y ejecutar comandos en esa carpeta, siempre con tu permiso según el menú de permisos.`
          : "Modo agente en tu <strong>carpeta personal</strong> (Escritorio, Documentos, Descargas…): Venice puede leer, crear y editar archivos y ejecutar comandos, siempre con tu permiso según el menú de permisos. Para un proyecto concreto, elige otra carpeta con el botón de carpeta."
      }</p>
      <p class="muted small">Sin clave de API ni consumo: usa tu sesión de venice.ai.</p>
      <p><button class="btn-ghost sm" data-import-chat>📥 Importar conversación…</button></p>
      <p class="muted small">¿Tienes un chat del modo Agente en otro navegador? Cópialo y pégalo aquí para que Venice siga donde lo dejaste.</p>
    </div>`;
    return;
  }
  // En modo web no se pide clave nunca.
  if (!state.keyConfigured && !isWebMode()) {
    el.messages.innerHTML = `<div class="welcome"><h2>Bienvenue</h2>
      <p>Pour commencer, ajoutez votre clé API Venice.</p>
      <p class="muted small">Se guarda en este dispositivo, en el llavero del sistema.</p>
      <p><button class="btn-primary" data-open-settings>Configurar la clave API</button></p>
      <p class="muted small"><a href="https://venice.ai/settings/api" data-external>Créer une clé sur venice.ai</a></p>
    </div>`;
    return;
  }
  if (state.mode === "code") {
    const ws = state.draft.workspace;
    const recent = state.workspaces
      .filter((w) => w !== ws)
      .slice(0, 8)
      .map((w) => {
        const l = workspaceLabel(w);
        return `<button class="ws-item" data-ws="${escapeHtml(w)}" title="${escapeHtml(l.detail)}">${l.remote ? icons.server : icons.folder}<span>${escapeHtml(l.name)}</span><small>${escapeHtml(l.detail)}</small></button>`;
      })
      .join("");
    const cur = ws ? workspaceLabel(ws) : null;
    const selected = cur
      ? `<div class="ws-current selected">${cur.remote ? icons.server : icons.folder}<div><small class="ws-tag">Carpeta de esta sesión</small><strong>${escapeHtml(cur.name)}</strong><small>${escapeHtml(cur.detail)}</small></div></div>
         ${instrHint(ws!)}`
      : "";
    el.messages.innerHTML = `<div class="welcome code">
      <h2>Nueva sesión de código</h2>
      <p>${cur ? "El agente trabajará en esta carpeta. Describe la tarea abajo, o elige otra carpeta." : "¿Dónde debe trabajar el agente? Elige una carpeta de este ordenador o de un servidor remoto."}</p>
      ${selected}
      <div class="ws-choices">
        <button class="ws-choice" data-pick-ws>${icons.folder}<strong>Dossier local</strong><small>Un carpeta de cet ordinateur</small></button>
        <button class="ws-choice" data-ssh>${icons.server}<strong>Serveur SSH</strong><small>Un carpeta sur une machine distante</small></button>
      </div>
      ${projectBanner()}
      ${recent ? `<div class="ws-recent"><div class="group">Carpetas recientes</div>${recent}</div>` : ""}
      <p class="muted small center">Cada cambio y comando puede requerir tu aprobación (menú «Preguntar todo» arriba).</p>
    </div>`;
    return;
  }
  const hour = new Date().getHours();
  const greet = hour < 6 || hour >= 18 ? "Bonsoir" : "Bonjour";
  const p = findProject(state.draft.projectId);
  el.messages.innerHTML = p
    ? `<div class="welcome"><h2>${escapeHtml(p.name)}</h2><p>Nueva conversación en este proyecto.</p>${projectBanner()}</div>`
    : state.mediaMode === "video"
      ? `<div class="welcome"><h2>Generación de vídeos</h2><p>Describe la escena, el movimiento y el estilo; adjunta una imagen para animarla.</p></div>`
      : state.mediaMode === "music"
        ? `<div class="welcome"><h2>Música y sonidos</h2><p>Describe el estilo, el ambiente, los instrumentos. Para una canción, añade una línea «Letra:» seguida de la letra.</p></div>`
        : state.imageMode
      ? `<div class="welcome"><h2>Generación de imágenes</h2><p>Describe la imagen deseada: tema, estilo, encuadre, luz…</p></div>`
      : `<div class="welcome"><h2>${greet} 👋</h2><p>Comment puis-je vous aider ?</p></div>`;
}

function instrHint(ws: string): string {
  const files = state.instructions.get(ws);
  if (!files) return "";
  if (files.length) {
    return `<p class="instr-hint">✓ Instrucciones cargadas automáticamente: <strong>${files.map((f) => escapeHtml(f.name)).join(", ")}</strong></p>`;
  }
  return `<p class="instr-hint">Sin archivo <code>AGENTS.md</code>: el agente redescubre el proyecto en cada sesión.
    <button class="btn-ghost sm" data-init-agents>Que lo genere el agente</button></p>`;
}

function projectBanner(): string {
  const p = findProject(state.draft.projectId);
  if (!p) return "";
  const n = p.files.length;
  const bits = [
    p.instructions.trim() ? "consignes" : "",
    n ? `${n} archivo${n > 1 ? "s" : ""} de referencia` : "",
    p.workspace ? `carpeta ${workspaceLabel(p.workspace).name}` : "",
    projectChars(p) > FULL_PROJECT_CHARS
      ? "recherche locale par extraits"
      : `≈ ${Math.round(projectChars(p) / 3.5).toLocaleString("es-ES")} tokens de contexte`,
  ].filter(Boolean);
  return `<div class="project-banner">${icons.folder}<div><strong>Projet ${escapeHtml(p.name)}</strong><small>${bits.join(" · ")}</small></div>
    <button class="btn-ghost sm" data-edit-project>Modifier</button></div>`;
}

function messageHtml(m: Message, next: Message | undefined): string {
  if (m.role === "user" && m.imported) {
    return `<div class="msg imported" data-id="${m.id}"><details><summary>📥 Conversación importada · ${m.content.length.toLocaleString("es-ES")} caracteres (Venice la recibe como contexto en tu primer mensaje)</summary><pre>${escapeHtml(m.content)}</pre></details></div>`;
  }
  if (m.role === "user" && m.auto) {
    return `<div class="msg auto" data-id="${m.id}">↻ Reinicio automático: el agente había anunciado una acción sin ejecutarla</div>`;
  }
  if (m.role === "user") {
    const imgs = (m.images ?? []).map((src) => `<img src="${src}" alt="image jointe" />`).join("");
    const files = (m.files ?? []).map((f) => `<span class="chip">${icons.file}${escapeHtml(f.name)}</span>`).join("");
    return `<div class="msg user" data-id="${m.id}">
      ${imgs || files ? `<div class="msg-attachments">${imgs}${files}</div>` : ""}
      <div class="bubble">${escapeHtml(m.content).replace(/\n/g, "<br>")}</div>
      ${branchNav(m)}
      <div class="msg-actions">
        <button class="icon-btn sm" data-act="copy" title="Copiar">${icons.copy}</button>
        <button class="icon-btn sm" data-act="edit" title="Editar y reenviar">${icons.edit}</button>
      </div>
    </div>`;
  }
  const streaming = state.busy?.msgId === m.id;
  const reasoning = m.reasoning
    ? `<details class="reasoning"${streaming && !m.content ? " open" : ""}><summary>Raisonnement</summary><div class="md">${renderMarkdown(m.reasoning)}</div></details>`
    : "";
  const tools = (m.toolCalls ?? []).map((tc) => toolCardHtml(tc, state.risks.get(tc.name) ?? guessRisk(tc.name))).join("");
  const generated = (m.generated ?? [])
    .map((src, i) => `<figure class="gen-image"><img src="${src}" alt="imagen generada" /><button class="icon-btn sm" data-save-image="${i}" title="Guardar la imagen">${icons.download}</button></figure>`)
    .join("");
  const body = m.content
    ? renderMarkdown(withCitationLinks(m.content, m.citations))
    : streaming && !m.reasoning && !tools ? '<span class="typing"><i></i><i></i><i></i></span>' : "";
  const meta = [m.model, m.e2ee ? "🔐 cifrado de extremo a extremo" : "", m.usage ? `${m.usage.promptTokens} → ${m.usage.completionTokens} tokens` : "", m.seed != null ? `graine ${m.seed}` : "", m.blurred ? "difuminada (modo seguro)" : "", m.cancelled ? "interrumpido" : ""]
    .filter(Boolean)
    .join(" · ");
  const error = m.error
    ? `<div class="msg-error">${escapeHtml(m.error)} <button class="btn-ghost sm" data-act="retry">Reintentar</button></div>`
    : "";
  const endOfTurn = !next || next.role === "user";
  // Pendant l'exécution, le dernier message n'a pas encore d'actions (copier, régénérer…).
  const speaking = speakingId() === m.id;
  const canSpeak = isVenice() && !m.generated?.length && !m.media && !!m.content.trim();
  const actions = streaming || !endOfTurn || (state.busy && !next)
    ? ""
    : `<div class="msg-actions">
        ${m.generated?.length || m.media ? "" : `<button class="icon-btn sm" data-act="copy" title="Copiar">${icons.copy}</button>`}
        ${canSpeak ? `<button class="icon-btn sm${speaking ? " on" : ""}" data-act="speak" title="${speaking ? "Detener la lectura" : "Leer en voz alta"}">${speaking ? icons.stop : icons.speaker}</button>` : ""}
        ${m.seed != null ? `<button class="icon-btn sm" data-act="seed" title="Reutilizar la semilla ${m.seed} para las próximas imágenes (variaciones parecidas)">${icons.seed}</button>` : ""}
        ${!next && !isImageOp(m) ? `<button class="icon-btn sm" data-act="retry" title="${m.generated?.length ? "Generar otra imagen" : m.media ? "Generar de nuevo" : "Regenerar"}">${icons.retry}</button>` : ""}
        <span class="meta">${escapeHtml(meta)}</span>
      </div>`;
  const main = `${reasoning}${body ? `<div class="md">${body}</div>` : ""}${generated ? `<div class="gen-images">${generated}</div>` : ""}${m.media ? mediaHtml(m) : ""}${sourcesHtml(m.citations)}${tools ? `<div class="tools">${tools}</div>` : ""}${error}`;
  return `<div class="msg assistant${streaming ? " streaming" : ""}" data-id="${m.id}">
    ${m.compare ? compareHtml(m, main, streaming) : main}${actions}
  </div>`;
}

/** Appels de source « ^1^ » ou « ^1,2^ » de la recherche Venice → liens vers les sources. */
export function withCitationLinks(text: string, citations?: Citation[]): string {
  if (!citations?.length) return text;
  return text.replace(/\^(\d+(?:\s*,\s*\d+)*)\^/g, (all, nums: string) => {
    const links = nums
      .split(",")
      .map((n) => Number(n.trim()))
      .map((n) => (citations[n - 1] ? `[[${n}]](${citations[n - 1].url.replace(/\)/g, "%29")})` : ""))
      .filter(Boolean);
    return links.length ? links.join("") : all;
  });
}

function sourcesHtml(citations?: Citation[]): string {
  if (!citations?.length) return "";
  const host = (u: string) => {
    try {
      return new URL(u).hostname.replace(/^www\./, "");
    } catch {
      return u;
    }
  };
  const items = citations
    .map((c, i) => `<li><a href="${escapeHtml(c.url)}" data-external title="${escapeHtml(c.url)}"><span class="src-n">${i + 1}</span>${escapeHtml(c.title)}<small>${escapeHtml(host(c.url))}${c.date ? ` · ${escapeHtml(c.date.slice(0, 10))}` : ""}</small></a></li>`)
    .join("");
  return `<details class="sources"><summary>${citations.length} source${citations.length > 1 ? "s" : ""} web</summary><ol>${items}</ol></details>`;
}

// ---------------------------------------------------------------- vidéos et sons générés

/** URL locales (blob) des médias déjà chargés. */
const mediaUrls = new Map<string, string>();
const mediaLoading = new Set<string>();

function mediaHtml(m: Message): string {
  const media = m.media!;
  const url = mediaUrls.get(media.id);
  if (!url) {
    loadMedia(m);
    return `<div class="gen-media loading">Cargando el medio…</div>`;
  }
  const player = media.kind === "video" ? `<video controls preload="metadata" src="${url}"></video>` : `<audio controls preload="metadata" src="${url}"></audio>`;
  const mb = (media.size / 1048576).toLocaleString("es-ES", { maximumFractionDigits: 1 });
  return `<div class="gen-media ${media.kind}">${player}<div class="row"><button class="btn-ghost sm" data-act="media-save">${icons.download} Guardar</button><span class="muted small">${mb} MB · guardado en este dispositivo</span></div></div>`;
}

/** Lit le média (déchiffré par Rust) et l'expose à la WebView sous forme d'URL blob. */
async function loadMedia(m: Message) {
  const id = m.media!.id;
  if (mediaLoading.has(id)) return;
  mediaLoading.add(id);
  try {
    const bin = atob(await api.mediaRead(id));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    mediaUrls.set(id, URL.createObjectURL(new Blob([bytes], { type: m.media!.mime })));
    rerenderMessage(m);
  } catch (e) {
    toast(`Medio ilegible: ${e instanceof Error ? e.message : String(e)}`, true);
  } finally {
    mediaLoading.delete(id);
  }
}

const mediaExt = (mime: string) => (mime.includes("mp4") ? "mp4" : mime.includes("webm") ? "webm" : mime.includes("wav") ? "wav" : mime.includes("flac") ? "flac" : mime.includes("mpeg") || mime.includes("mp3") ? "mp3" : "bin");

/** Deux réponses côte à côte : modèle principal et modèle comparé. */
function compareHtml(m: Message, main: string, streaming: boolean): string {
  const c = m.compare!;
  const body = c.content
    ? `<div class="md">${renderMarkdown(c.content)}</div>`
    : streaming && !c.error ? '<span class="typing"><i></i><i></i><i></i></span>' : "";
  const reasoning = c.reasoning ? `<details class="reasoning"><summary>Raisonnement</summary><div class="md">${renderMarkdown(c.reasoning)}</div></details>` : "";
  const keep = !streaming && !m.toolCalls?.length && c.content ? '<button class="btn-ghost sm" data-act="keep-compare" title="Continuer la conversation avec cette réponse">Conservar esta respuesta</button>' : "";
  return `<div class="compare-grid">
    <div class="cmp-col"><div class="cmp-head"><strong>${escapeHtml(m.model ?? "")}</strong></div>${main}</div>
    <div class="cmp-col"><div class="cmp-head"><strong>${escapeHtml(c.model)}</strong>${keep}</div>${reasoning}${body}${c.error ? `<div class="msg-error">${escapeHtml(c.error)}</div>` : ""}</div>
  </div>`;
}

/** Navigation entre les versions d'un message (‹ 2/3 ›). */
function branchNav(m: Message): string {
  const n = m.branches?.length ?? 0;
  if (n < 2) return "";
  const i = m.branch ?? 0;
  return `<span class="branch-nav" title="Versions de ce message et de leur suite">
    <button class="icon-btn sm" data-act="branch-prev"${i === 0 ? " disabled" : ""} title="Versión anterior">‹</button>
    <span>${i + 1}/${n}</span>
    <button class="icon-btn sm" data-act="branch-next"${i === n - 1 ? " disabled" : ""} title="Version suivante">›</button>
  </span>`;
}

/** Risque déduit du nom quand la définition n'est pas (encore) chargée. */
export function guessRisk(name: string): Risk {
  if (name === "write_file" || name === "edit_file") return "write";
  if (name === "run_command") return "exec";
  if (name.startsWith("mcp_")) return "mcp";
  return "read";
}

const nearBottom = () => el.messages.scrollHeight - el.messages.scrollTop - el.messages.clientHeight < 120;
export const scrollBottom = () => (el.messages.scrollTop = el.messages.scrollHeight);

export function renderConversation() {
  renderChrome();
  const c = state.current;
  if (!c || c.messages.length === 0) return renderWelcome();
  const divider = (i: number) =>
    c.compaction && c.compaction.upto === i
      ? `<details class="compaction"><summary>Contexto compactado aquí el ${new Date(c.compaction.at).toLocaleString("es-ES")}: los mensajes anteriores se reemplazan por este resumen para el modelo</summary><div class="md">${renderMarkdown(c.compaction.summary)}</div></details>`
      : "";
  el.messages.innerHTML = `<div class="thread">${c.messages.map((m, i) => divider(i) + messageHtml(m, c.messages[i + 1])).join("")}${divider(c.messages.length)}</div>`;
  scrollBottom();
}

/** Re-rendu d'un seul message, limité à une fois par frame pendant le streaming. */
const dirty = new Set<Message>();
let rafPending = false;
export function rerenderMessage(m: Message, force = false) {
  dirty.add(m);
  const draw = () => {
    rafPending = false;
    const c = state.current;
    if (!c) return dirty.clear();
    const stick = nearBottom();
    for (const msg of dirty) {
      const node = el.messages.querySelector(`.msg[data-id="${msg.id}"]`);
      const idx = c.messages.indexOf(msg);
      if (idx < 0) continue;
      if (!node) {
        // Nouveau message (tour suivant de l'agent) : on l'ajoute au fil.
        const thread = el.messages.querySelector(".thread");
        if (!thread) {
          renderConversation();
          break;
        }
        thread.insertAdjacentHTML("beforeend", messageHtml(msg, c.messages[idx + 1]));
        // Le message précédent perd ses actions de fin de tour.
        const prev = c.messages[idx - 1];
        const prevNode = prev && el.messages.querySelector(`.msg[data-id="${prev.id}"]`);
        if (prevNode) prevNode.outerHTML = messageHtml(prev, msg);
        continue;
      }
      const openDetails = [...node.querySelectorAll("details")].map((d) => d.open);
      node.outerHTML = messageHtml(msg, c.messages[idx + 1]);
      const fresh = el.messages.querySelector(`.msg[data-id="${msg.id}"]`);
      fresh?.querySelectorAll("details").forEach((d, i) => {
        if (openDetails[i] !== undefined) d.open = openDetails[i];
      });
    }
    dirty.clear();
    if (stick) scrollBottom();
  };
  if (force) return draw();
  if (!rafPending) {
    rafPending = true;
    requestAnimationFrame(draw);
  }
}

el.messages.addEventListener("click", async (ev) => {
  const t = ev.target as HTMLElement;
  if (t.closest("[data-open-settings]")) return openSettings();
  if (t.closest("[data-import-chat]")) return openImportDialog();
  if (t.closest("[data-pick-ws]")) return chooseWorkspace();
  if (t.closest("[data-ssh]")) return openSshDialog();
  if (t.closest("[data-edit-project]")) return openProjectDialog(findProject(opts().projectId));
  if (t.closest("[data-init-agents]")) {
    el.input.value = INIT_AGENTS_PROMPT;
    autoGrow(el.input);
    return el.input.focus();
  }
  const wsItem = t.closest<HTMLElement>("[data-ws]");
  if (wsItem) return selectWorkspace(wsItem.dataset.ws!);

  const approve = t.closest<HTMLElement>("[data-approve]");
  if (approve) {
    const id = approve.closest<HTMLElement>("[data-tc]")?.dataset.tc;
    const resolve = id && state.approvals.get(id);
    if (resolve) resolve(approve.dataset.approve as "allow" | "always" | "deny");
    return;
  }

  const saveBtn = t.closest<HTMLElement>("[data-save-image]");
  if (saveBtn && state.current) {
    const m = state.current.messages.find((x) => x.id === saveBtn.closest<HTMLElement>(".msg")?.dataset.id);
    const src = m?.generated?.[Number(saveBtn.dataset.saveImage)];
    if (!m || !src) return;
    try {
      if (await api.saveImage(src, imageName(m))) toast("Imagen guardada");
    } catch (e) {
      toast(String(e), true);
    }
    return;
  }
  const zoomImg = t.closest<HTMLImageElement>(".gen-image img, .msg-attachments img");
  if (zoomImg && state.current) {
    const m = state.current.messages.find((x) => x.id === zoomImg.closest<HTMLElement>(".msg")?.dataset.id);
    const transform = isVenice() ? (op: Parameters<typeof runTransform>[0], src: string, prompt?: string) => runTransform(op, src, prompt) : undefined;
    return openLightbox(zoomImg.src, m ? imageName(m) : "image", { transform });
  }

  const codeBtn = t.closest<HTMLElement>(".copy-code");
  if (codeBtn) {
    const code = codeBtn.closest(".code-block")?.querySelector("code")?.textContent ?? "";
    return copy(code, codeBtn);
  }

  const actBtn = t.closest<HTMLElement>("[data-act]");
  const msgEl = t.closest<HTMLElement>(".msg");
  if (!actBtn || !msgEl || !state.current) return;
  const msg = state.current.messages.find((m) => m.id === msgEl.dataset.id);
  if (!msg) return;

  switch (actBtn.dataset.act) {
    case "copy":
      return copy(turnText(msg), actBtn);
    case "retry":
      return regenerate(msg);
    case "keep-compare": {
      const c = msg.compare;
      if (!c || state.busy) return;
      msg.compare = { model: msg.model ?? "", content: msg.content, reasoning: msg.reasoning, usage: msg.usage };
      Object.assign(msg, { model: c.model, content: c.content, reasoning: c.reasoning, usage: c.usage, citations: undefined, error: undefined });
      rerenderMessage(msg, true);
      return saveCurrent();
    }
    case "media-save":
      if (!msg.media) return;
      try {
        if (await api.mediaExport(msg.media.id, imageName(msg), mediaExt(msg.media.mime))) toast("Medio guardado");
      } catch (e) {
        toast(String(e), true);
      }
      return;
    case "branch-prev":
    case "branch-next": {
      if (state.busy) return;
      const idx = state.current.messages.indexOf(msg);
      switchBranch(state.current, idx, (msg.branch ?? 0) + (actBtn.dataset.act === "branch-next" ? 1 : -1));
      renderConversation();
      return saveCurrent();
    }
    case "seed":
      state.lockedSeed = msg.seed ?? null;
      if (!state.imageMode && state.current) {
        state.current.media = "image";
        fillTopModelSelect();
      }
      renderChrome();
      return toast(`Semilla ${msg.seed} reutilizada para las próximas imágenes`);
    case "speak":
      return speak(msg.id, turnText(msg)).catch((e) => toast(`No se pudo reproducir: ${e instanceof Error ? e.message : String(e)}`, true));
    case "edit":
      return editMessage(msg, msgEl);
  }
});

/** Retouche (agrandissement…) : le résultat ne se régénère pas comme une image. */
function isImageOp(m: Message): boolean {
  const msgs = state.current?.messages ?? [];
  return !!msgs[msgs.indexOf(m) - 1]?.imageOp;
}

/** Nom de fichier d'une image générée : début de la description qui l'a produite. */
function imageName(m: Message): string {
  const msgs = state.current?.messages ?? [];
  const prompt = msgs[msgs.indexOf(m) - 1]?.content ?? "image";
  return prompt.replace(/[^\p{L}\p{N} _-]+/gu, " ").trim().slice(0, 50).replace(/\s+/g, "-") || "image";
}

/** Texte d'un tour complet de l'agent (plusieurs messages assistant consécutifs). */
function turnText(msg: Message): string {
  if (msg.role === "user" || !state.current) return msg.content;
  const msgs = state.current.messages;
  let i = msgs.indexOf(msg);
  const parts: string[] = [];
  while (i >= 0 && msgs[i].role === "assistant") parts.unshift(msgs[i--].content);
  return parts.filter((p) => p.trim()).join("\n\n");
}

function editMessage(msg: Message, node: HTMLElement) {
  if (state.busy) return;
  const bubble = node.querySelector<HTMLElement>(".bubble")!;
  const box = document.createElement("div");
  box.className = "edit-box";
  box.innerHTML = `<textarea rows="3"></textarea>
    <div class="row end"><button class="btn-ghost" data-edit="cancel">Annuler</button>
    <button class="btn-primary" data-edit="send">Enviar</button></div>`;
  const ta = box.querySelector("textarea")!;
  ta.value = msg.content;
  bubble.replaceWith(box);
  node.querySelector(".msg-actions")?.remove();
  ta.focus();
  autoGrow(ta);
  ta.addEventListener("input", () => autoGrow(ta));
  box.addEventListener("click", async (e) => {
    const action = (e.target as HTMLElement).dataset.edit;
    if (action === "cancel") renderConversation();
    if (action === "send") {
      const text = ta.value.trim();
      if (!text || !state.current) return;
      const idx = state.current.messages.findIndex((m) => m.id === msg.id);
      // L'ancienne version et sa suite restent consultables (‹ 1/2 ›).
      fork(state.current, idx);
      msg.content = text;
      state.current.messages = state.current.messages.slice(0, idx + 1);
      await runTurn();
    }
  });
}

async function regenerate(msg: Message) {
  if (state.busy || !state.current) return;
  const msgs = state.current.messages;
  let idx = msgs.indexOf(msg);
  // On repart du dernier message utilisateur précédant ce tour.
  while (idx >= 0 && msgs[idx].role !== "user") idx--;
  if (idx < 0) return;
  fork(state.current, idx);
  state.current.messages = state.current.messages.slice(0, idx + 1);
  renderConversation();
  await (msg.generated?.length ? runImage() : msg.media ? runQueued(msg.media.kind === "video" ? "video" : "music") : runAgent());
}

// Bouton lecture/arrêt à jour quand la lecture commence ou se termine.
initSpeech(() => {
  const c = state.current;
  if (!c) return;
  for (const m of c.messages) if (m.role === "assistant" && m.content) rerenderMessage(m);
});
