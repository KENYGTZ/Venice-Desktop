// Modo de la aplicación: « web » (el chat va por la vista de Venice, sin clave de API)
// o « api » (cliente API y agente automático, con clave).
import { el, state } from "./state";
import { openVenice, setVeniceBanner } from "./venice-view";

/** Modo web salvo que los ajustes digan explícitamente « api ». */
export const isWebMode = () => state.settings?.appMode !== "api";

/** Aplica el modo: en web oculta la interfaz API y la barra lateral, y abre Venice. */
export function applyAppMode() {
  const web = isWebMode();
  el.app.classList.toggle("web-mode", web);
  el.app.classList.toggle("sidebar-hidden", web);
  setVeniceBanner(web);
  if (web) void openVenice();
}
