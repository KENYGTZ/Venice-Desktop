// Fase 2 (parte 1): enseñarle la pantalla a Venice. Captura toda la pantalla (comando del
// backend) y la adjunta al mensaje como una imagen más; al enviar, Venice la recibe y la ve.
import { api } from "./api";
import { renderAttachments } from "./attachments";
import { $, state } from "./state";
import { toast } from "./ui";

export function initScreenShare(): void {
  const btn = $<HTMLButtonElement>("#screen-btn");
  btn.addEventListener("click", async () => {
    if (btn.classList.contains("capturing")) return;
    btn.classList.add("capturing");
    try {
      const cap = await api.captureScreen();
      state.pending.images.push(`data:image/png;base64,${cap.b64}`);
      renderAttachments();
      toast("Captura de tu pantalla añadida. Escribe tu pregunta y envíala para que Venice la vea.");
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      toast(`No pude capturar la pantalla: ${m}`, true);
    } finally {
      btn.classList.remove("capturing");
    }
  });
}
