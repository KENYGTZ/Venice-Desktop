// Selector de modelos del modo web, abajo en la caja de texto. La lista son los modelos que
// el usuario tiene activados en el selector de Venice; elegir uno lo elige en Venice.
// « Más modelos… » enseña la vista de Venice con su catálogo para activar otros.
import { $, errMsg, state } from "./state";
import { escapeHtml } from "./markdown";
import { isWebMode } from "./app-mode";
import { veniceModels, veniceSelectModel, type VeniceModel } from "./venice-bridge";
import { showVenice } from "./venice-view";

type Toast = (msg: string, isError?: boolean) => void;
const MORE = "__more";
const sel = $<HTMLSelectElement>("#web-model");
let models: VeniceModel[] = [];
let loading: Promise<void> | null = null;
let toast: Toast = () => {};

/** Modelo elegido ahora mismo en Venice (null si aún no se ha leído). */
export const currentWebModel = () => models.find((m) => m.selected)?.name ?? null;

function render() {
  const cur = models.find((m) => m.selected);
  sel.innerHTML =
    (models.length ? "" : `<option value="">Modelo…</option>`) +
    models.map((m) => `<option value="${escapeHtml(m.name)}"${m.selected ? " selected" : ""}>${escapeHtml(m.name)}${m.badge ? ` · ${escapeHtml(m.badge)}` : ""}</option>`).join("") +
    `<option value="${MORE}">Más modelos…</option>`;
  sel.title = cur ? `${cur.name}${cur.description ? ` — ${cur.description}` : ""}` : "Modelo de Venice";
}

/** Relee los modelos de Venice (no mientras Venice está respondiendo). */
export function refreshWebModels(): Promise<void> {
  if (!isWebMode() || state.busy) return Promise.resolve();
  loading ??= (async () => {
    try {
      const list = await veniceModels();
      if (list?.length) models = list;
    } catch {
      // Venice aún cargando o sin sesión: se reintenta al abrir el selector.
    } finally {
      loading = null;
      render();
    }
  })();
  return loading;
}

async function choose(value: string) {
  if (value === MORE) {
    render(); // vuelve a marcar el modelo actual
    showVenice(true);
    await veniceSelectModel(null).catch((e) => toast(errMsg(e), true));
    return;
  }
  if (!value || value === currentWebModel()) return;
  if (state.busy) {
    render();
    return toast("Espera a que Venice termine de responder para cambiar de modelo.", true);
  }
  try {
    await veniceSelectModel(value);
    for (const m of models) m.selected = m.name === value;
    render();
    await refreshWebModels(); // confirma lo que Venice ha marcado
  } catch (e) {
    toast(errMsg(e), true);
    await refreshWebModels();
  }
}

export function initWebModels(deps: { toast: Toast }) {
  toast = deps.toast;
  render();
  sel.addEventListener("change", () => void choose(sel.value));
  // Al abrir el selector se relee la lista (por si se activaron modelos en Venice).
  sel.addEventListener("focus", () => void refreshWebModels());
}
