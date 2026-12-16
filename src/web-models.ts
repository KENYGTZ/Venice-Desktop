// Selector de modelos del modo web, abajo en la caja de texto. Lista el catálogo de chat de
// Venice entero: arriba los modelos activados en su selector y debajo el resto. Elegir uno
// que no está activado lo activa primero en Venice y luego lo selecciona.
import { $, errMsg, state } from "./state";
import { escapeHtml } from "./markdown";
import { isWebMode } from "./app-mode";
import { veniceCatalog, veniceEnableModel, veniceModels, veniceSelectModel, type CatalogModel, type VeniceModel } from "./venice-bridge";

type Toast = (msg: string, isError?: boolean) => void;
const sel = $<HTMLSelectElement>("#web-model");
let models: VeniceModel[] = []; // los del selector de Venice (con el elegido)
let catalog: CatalogModel[] = []; // todos los de chat
let working = "";
let toast: Toast = () => {};

// Las operaciones abren menús en la página de Venice: una sola a la vez.
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job, job);
  queue = run.catch(() => undefined);
  return run;
}

/** Modelo elegido ahora mismo en Venice (null si aún no se ha leído). */
export const currentWebModel = () => models.find((m) => m.selected)?.name ?? null;

const info = (name: string) => catalog.find((c) => c.name === name);
function label(name: string, badge: string) {
  const extra = [badge, info(name)?.credits ? "créditos" : ""].filter(Boolean).join(" · ");
  return escapeHtml(extra ? `${name} · ${extra}` : name);
}

let painted = "";
function render() {
  // Repintar un <select> abierto lo cierra: solo si algo ha cambiado.
  const key = JSON.stringify([working, models, catalog]);
  if (key === painted && sel.options.length && sel.value === (currentWebModel() ?? "")) return;
  painted = key;
  if (working) {
    sel.innerHTML = `<option>${escapeHtml(working)}</option>`;
    sel.disabled = true;
    return;
  }
  sel.disabled = false;
  const mine = new Set(models.map((m) => m.name));
  const rest = catalog.filter((c) => !mine.has(c.name));
  const opt = (name: string, badge: string, selected = false) =>
    `<option value="${escapeHtml(name)}"${selected ? " selected" : ""}>${label(name, badge)}</option>`;
  sel.innerHTML =
    (models.length ? "" : `<option value="">Modelo…</option>`) +
    (models.length ? `<optgroup label="Tus modelos">${models.map((m) => opt(m.name, m.badge, m.selected)).join("")}</optgroup>` : "") +
    (rest.length ? `<optgroup label="Más modelos de Venice">${rest.map((c) => opt(c.name, c.badge)).join("")}</optgroup>` : "");
  const cur = models.find((m) => m.selected);
  sel.title = cur
    ? `${cur.name}${cur.description ? ` — ${cur.description}` : ""}${info(cur.name)?.credits ? " (gasta créditos de Venice)" : ""}`
    : "Modelo de Venice";
}

async function readModels(withCatalog: boolean) {
  const list = await veniceModels();
  if (list?.length) models = list;
  if (withCatalog || !catalog.length) {
    const all = await veniceCatalog();
    if (all?.length) catalog = all;
  }
}

/** Relee los modelos de Venice (no mientras Venice está respondiendo). */
export function refreshWebModels(withCatalog = false): Promise<void> {
  if (!isWebMode() || state.busy || working) return Promise.resolve();
  return serial(() => readModels(withCatalog).catch(() => undefined)).finally(render);
}

/** Al arrancar Venice tarda en cargar: se reintenta hasta tener la lista. */
async function initialLoad() {
  for (let i = 0; i < 10 && !models.length; i++) {
    await refreshWebModels(true);
    if (!models.length) await new Promise((r) => setTimeout(r, 3000));
  }
}

async function choose(name: string) {
  if (!name || name === currentWebModel()) return;
  if (state.busy) {
    render();
    return toast("Espera a que Venice termine de responder para cambiar de modelo.", true);
  }
  const enabled = models.some((m) => m.name === name);
  working = enabled ? `Cambiando a ${name}…` : `Activando ${name} en Venice…`;
  render();
  try {
    await serial(async () => {
      if (!enabled) await veniceEnableModel(name);
      // Tras activarlo, el menú de Venice tarda un momento en incluirlo.
      for (let i = 0; ; i++) {
        try {
          await veniceSelectModel(name);
          break;
        } catch (e) {
          if (enabled || i >= 3) throw e;
          await new Promise((r) => setTimeout(r, 700));
        }
      }
      await readModels(!enabled);
    });
    if (currentWebModel() !== name) toast(`Venice no ha cambiado a « ${name} ».`, true);
  } catch (e) {
    toast(errMsg(e), true);
    await serial(() => readModels(false).catch(() => undefined));
  } finally {
    working = "";
    render();
  }
}

export function initWebModels(deps: { toast: Toast }) {
  toast = deps.toast;
  render();
  sel.addEventListener("change", () => void choose(sel.value));
  // Al volver a la ventana se relee qué modelo está elegido (por si se cambió en Venice).
  window.addEventListener("focus", () => void refreshWebModels());
  void initialLoad();
}
