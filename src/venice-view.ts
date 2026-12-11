// Vue web de venice.ai : webview enfant (côté Rust) ancrée dans la bande gauche réservée
// (#venice-zone). Le séparateur règle sa largeur ; les coordonnées envoyées à Rust sont
// en pixels physiques (CSS × devicePixelRatio). En mode web, une franja (#venice-banner)
// occupe le haut de la bande et la webview se place juste en dessous.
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
let open = false;
let width = Math.round(window.innerWidth * 0.45);
let raf = 0;

const clamp = (w: number) => Math.max(MIN_VIEW, Math.min(Math.round(w), window.innerWidth - MIN_REST));

function apply() {
  if (!open) return;
  width = clamp(width);
  document.documentElement.style.setProperty("--venice-w", `${width}px`);
  const dpr = window.devicePixelRatio || 1;
  const top = banner.hidden ? 0 : banner.offsetHeight;
  invoke("set_venice_bounds", { x: 0, y: top * dpr, w: width * dpr, h: (window.innerHeight - top) * dpr }).catch((e) =>
    toast(errMsg(e), true),
  );
}
const schedule = () => {
  if (!raf) raf = requestAnimationFrame(() => ((raf = 0), apply()));
};

function show(on: boolean) {
  open = on;
  zone.hidden = !on;
  divider.hidden = !on;
  btn.classList.toggle("active", on);
}

/** Ouvre la vue Venice (sans effet si elle l'est déjà). */
export async function openVenice() {
  if (open) return;
  try {
    await invoke("open_venice");
    show(true);
    apply();
  } catch (e) {
    console.error(errMsg(e));
    toast(errMsg(e), true);
  }
}

/** Affiche ou masque la franja « Modo web » et replace la webview en conséquence. */
export function setVeniceBanner(on: boolean) {
  banner.hidden = !on;
  apply();
}

export function initVeniceView(deps: { toast: Toast }) {
  toast = deps.toast;

  btn.addEventListener("click", async () => {
    if (!open) return openVenice();
    try {
      await invoke("close_venice");
      show(false);
    } catch (e) {
      console.error(errMsg(e));
      toast(errMsg(e), true);
    }
  });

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
  let dialogOpen = false;
  new MutationObserver(() => {
    const now = !!document.querySelector("dialog[open]");
    if (now === dialogOpen) return;
    dialogOpen = now;
    if (open) invoke("set_venice_visible", { visible: !now }).catch((e) => toast(errMsg(e), true));
  }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["open"] });
}
