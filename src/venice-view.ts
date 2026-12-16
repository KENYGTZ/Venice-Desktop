// Vue web de venice.ai : webview enfant (côté Rust) ancrée dans la bande gauche réservée
// (#venice-zone). Le séparateur règle sa largeur ; les coordonnées envoyées à Rust sont
// en pixels physiques (CSS × devicePixelRatio). En mode web, une franja (#venice-banner)
// occupe le haut de la bande et la webview se place juste en dessous.
//
// La vista puede existir oculta: el puente (venice-bridge.ts) escribe y lee en ella aunque
// no se vea. El botón Venice solo la muestra u oculta; no la destruye.
import { invoke } from "@tauri-apps/api/core";
import { $, errMsg } from "./state";

const DIVIDER_W = 6;
const MIN_VIEW = 320; // largeur minimale de la vue Venice
const MIN_REST = 480; // place minimale laissée à l'interface de l'application

type Toast = (msg: string, isError?: boolean) => void;

const btn = $<HTMLButtonElement>("#venice-btn");
const zone = $<HTMLDivElement>("#venice-zone");
const banner = $<HTMLDivElement>("#venice-banner");
const divider = $<HTMLDivElement>("#venice-divider");

let toast: Toast = () => {};
let created = false; // la webview existe
let shown = false; // el usuario quiere verla
let dialogOpen = false; // un <dialog> de la app la taparía
let width = Math.round(window.innerWidth * 0.45);
let raf = 0;

const clamp = (w: number) => Math.max(MIN_VIEW, Math.min(Math.round(w), window.innerWidth - MIN_REST));
const report = (e: unknown) => {
  console.error(errMsg(e));
  toast(errMsg(e), true);
};

function apply() {
  if (!created || !shown) return;
  width = clamp(width);
  document.documentElement.style.setProperty("--venice-w", `${width}px`);
  const dpr = window.devicePixelRatio || 1;
  const top = banner.hidden ? 0 : banner.offsetHeight;
  invoke("set_venice_bounds", { x: 0, y: top * dpr, w: width * dpr, h: (window.innerHeight - top) * dpr }).catch(report);
}
const schedule = () => {
  if (!raf) raf = requestAnimationFrame(() => ((raf = 0), apply()));
};

/** Pone la zona reservada, el botón y la webview nativa de acuerdo con el estado. */
function sync() {
  const on = created && shown;
  zone.hidden = !on;
  divider.hidden = !on;
  btn.classList.toggle("active", on);
  if (created) invoke("set_venice_visible", { visible: on && !dialogOpen }).catch(report);
  if (on) apply();
}

/** Crea la vista de Venice si no existe; `visible` decide si se muestra. */
export async function openVenice(visible = true) {
  try {
    if (!created) {
      await invoke("open_venice");
      created = true;
    }
    shown = visible;
    sync();
  } catch (e) {
    report(e);
  }
}

/** Muestra u oculta la vista (sin destruirla). */
export function showVenice(on: boolean) {
  if (!created) return void openVenice(on);
  shown = on;
  sync();
}

export const isVeniceShown = () => created && shown;

/** Affiche ou masque la franja « Modo web » et replace la webview en conséquence. */
export function setVeniceBanner(on: boolean) {
  banner.hidden = !on;
  apply();
}

export function initVeniceView(deps: { toast: Toast }) {
  toast = deps.toast;

  btn.addEventListener("click", () => showVenice(!(created && shown)));

  divider.addEventListener("pointerdown", (e) => {
    divider.setPointerCapture(e.pointerId);
    divider.classList.add("dragging");
    e.preventDefault();
  });
  divider.addEventListener("pointermove", (e) => {
    if (!divider.hasPointerCapture(e.pointerId)) return;
    width = e.clientX - DIVIDER_W / 2;
    schedule();
  });
  const endDrag = (e: PointerEvent) => {
    if (divider.hasPointerCapture(e.pointerId)) divider.releasePointerCapture(e.pointerId);
    divider.classList.remove("dragging");
  };
  divider.addEventListener("pointerup", endDrag);
  divider.addEventListener("pointercancel", endDrag);

  window.addEventListener("resize", schedule);

  // La webview nativa queda por encima del HTML: se oculta mientras haya un <dialog> abierto.
  new MutationObserver(() => {
    const now = !!document.querySelector("dialog[open]");
    if (now === dialogOpen) return;
    dialogOpen = now;
    sync();
  }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["open"] });
}
