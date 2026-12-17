// Modo de la aplicación: « web » (el chat va por la vista de Venice, sin clave de API)
// o « api » (cliente API y agente automático, con clave).
import { el, state } from "./state";
import { isVeniceShown, openVenice, setVeniceBanner } from "./venice-view";

/** Modo web salvo que los ajustes digan explícitamente « api ». */
export const isWebMode = () => state.settings?.appMode !== "api";

/** Aplica el modo: en web oculta la interfaz API y la barra lateral, y crea la vista de
 *  Venice OCULTA (el puente la usa sin que se vea; el botón Venice la muestra). */
export function applyAppMode() {
  const web = isWebMode();
  el.app.classList.toggle("web-mode", web);
  el.app.classList.toggle("sidebar-hidden", web);
  setVeniceBanner(web);
  // En modo web, acceso a todo el PC por defecto (el botón « Todo el PC » lo quita).
  if (web) state.draft.systemAccess ??= true;
  if (web) void openVenice(isVeniceShown());
}
