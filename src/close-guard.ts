// Evita que la ventana se cierre por accidente y pierdas una respuesta a medias.
// - Modo API/código: sabemos si está generando (state.busy).
// - Modo web: el chat va por la webview de Venice y no podemos saber desde aquí si está
//   generando, así que confirmamos siempre el cierre para no arriesgar perder la respuesta.
import { getCurrentWindow } from "@tauri-apps/api/window";
import { $, state } from "./state";
import { isWebMode } from "./app-mode";

export function initCloseGuard(): void {
  const win = getCurrentWindow();
  const dlg = $<HTMLDialogElement>("#close-confirm");
  const msg = $<HTMLParagraphElement>("#close-confirm-msg");

  $<HTMLButtonElement>("#close-confirm-no").addEventListener("click", () => dlg.close());
  $<HTMLButtonElement>("#close-confirm-yes").addEventListener("click", () => {
    dlg.close();
    void win.destroy();
  });

  void win.onCloseRequested((event) => {
    const working = !!state.busy;
    if (!working && !isWebMode()) return; // modo API y nada en curso: cierre directo
    event.preventDefault();
    msg.textContent = working
      ? "Hay una respuesta en curso. Si cierras ahora, se perderá."
      : "Si Venice está generando una respuesta, se perderá. ¿Cerrar de todas formas?";
    if (!dlg.open) dlg.showModal();
  });
}
