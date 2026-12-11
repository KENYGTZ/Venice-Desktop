// Vue web de venice.ai : webview enfant (côté Rust) ancrée dans la bande gauche réservée
// (#venice-zone). Le séparateur règle sa largeur ; les coordonnées envoyées à Rust sont
// en pixels physiques (CSS × devicePixelRatio).
import { invoke } from "@tauri-apps/api/core";
import { $, errMsg } from "./state";

const DIVIDER_W = 6;
const MIN_VIEW = 320; // largeur minimale de la vue Venice
const MIN_REST = 480; // place minimale laissée à l'interface de l'application

export function initVeniceView({ toast }: { toast: (msg: string, isError?: boolean) => void }) {
  const btn = $<HTMLButtonElement>("#venice-btn");
  const zone = $<HTMLDivElement>("#venice-zone");
  const divider = $<HTMLDivElement>("#venice-divider");

  let open = false;
  let width = Math.round(window.innerWidth * 0.45);
  let raf = 0;

  const clamp = (w: number) => Math.max(MIN_VIEW, Math.min(Math.round(w), window.innerWidth - MIN_REST));

  const apply = () => {
    if (!open) return;
    width = clamp(width);
    document.documentElement.style.setProperty("--venice-w", `${width}px`);
    const dpr = window.devicePixelRatio || 1;
    invoke("set_venice_bounds", { x: 0, y: 0, w: width * dpr, h: window.innerHeight * dpr }).catch((e) =>
      toast(errMsg(e), true),
    );
  };
  const schedule = () => {
    if (!raf) raf = requestAnimationFrame(() => ((raf = 0), apply()));
  };

  const show = (on: boolean) => {
    open = on;
    zone.hidden = !on;
    divider.hidden = !on;
    btn.classList.toggle("active", on);
  };

  btn.addEventListener("click", async () => {
    try {
      if (open) {
        await invoke("close_venice");
        show(false);
      } else {
        await invoke("open_venice");
        show(true);
        apply();
      }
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
}
