// Evita que la ventana se cierre por accidente mientras Venice está generando una
// respuesta. Si hay una tarea en curso (state.busy no es null), el cierre se frena y
// se pide confirmación en vez de perder lo que se esté generando.
import { getCurrentWindow } from "@tauri-apps/api/window";
import { $, state } from "./state";

export function initCloseGuard(): void {
  const win = getCurrentWindow();
  const dlg = $<HTMLDialogElement>("#close-confirm");

  $<HTMLButtonElement>("#close-confirm-no").addEventListener("click", () => dlg.close());
  $<HTMLButtonElement>("#close-confirm-yes").addEventListener("click", () => {
    dlg.close();
    void win.destroy();
  });

  void win.onCloseRequested((event) => {
    if (!state.busy) return; // nada en curso: cierre normal
    event.preventDefault(); // trabajando: no cerrar todavía
    if (!dlg.open) dlg.showModal();
  });
}
