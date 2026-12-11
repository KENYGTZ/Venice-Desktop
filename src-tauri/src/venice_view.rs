//! Vue web de venice.ai : webview enfant ancrée à gauche de la fenêtre principale,
//! avec un profil persistant (session conservée entre les lancements).
//! Le chat passe par la page web de Venice, avec la session de l'utilisateur : aucune clé d'API.

use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewBuilder, WebviewUrl};

const VENICE_LABEL: &str = "venice";
const VENICE_URL: &str = "https://venice.ai/chat";
// UA de Chrome limpio: WebView2 se delata con "Edg/" y con el nombre de la app,
// y Google corta el login. Actualizar el major cuando WebView2 suba de versión.
const CHROME_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

#[tauri::command]
pub async fn open_venice(app: AppHandle) -> Result<(), String> {
    let win = app.get_window("main").ok_or("sin ventana principal")?;
    if app.get_webview(VENICE_LABEL).is_some() {
        return Ok(());
    }
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("venice-profile");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

    let url = WebviewUrl::External(VENICE_URL.parse().map_err(|e| format!("{e:?}"))?);
    let builder = WebviewBuilder::new(VENICE_LABEL, url)
        .user_agent(CHROME_UA)
        .data_directory(dir);

    // Sin plan alternativo: si la webview hija no se crea, se informa y se para ahí.
    eprintln!("ADD_CHILD: intentando");
    let r = win.add_child(builder, PhysicalPosition::new(0, 0), PhysicalSize::new(600, 800));
    eprintln!("ADD_CHILD: {:?}", r.as_ref().map(|v| v.label()));
    if let Err(e) = r {
        return Err(format!("add_child: {e}"));
    }
    Ok(())
}

#[tauri::command]
pub fn set_venice_bounds(app: AppHandle, x: f64, y: f64, w: f64, h: f64) -> Result<(), String> {
    let view = app.get_webview(VENICE_LABEL).ok_or("sin vista de venice")?;
    view.set_position(PhysicalPosition::new(x as i32, y as i32)).map_err(|e| e.to_string())?;
    view.set_size(PhysicalSize::new(w.max(1.0) as u32, h.max(1.0) as u32)).map_err(|e| e.to_string())?;
    Ok(())
}

/// Oculta o muestra la vista sin destruirla: la webview nativa queda por encima del HTML
/// y taparía los diálogos de la app (Réglages…) mientras están abiertos.
#[tauri::command]
pub fn set_venice_visible(app: AppHandle, visible: bool) -> Result<(), String> {
    let Some(view) = app.get_webview(VENICE_LABEL) else { return Ok(()) };
    if visible { view.show() } else { view.hide() }.map_err(|e| e.to_string())
}

#[tauri::command]
pub fn close_venice(app: AppHandle) -> Result<(), String> {
    if let Some(view) = app.get_webview(VENICE_LABEL) {
        view.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}
