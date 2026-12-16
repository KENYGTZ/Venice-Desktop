//! Vue web de venice.ai : webview enfant ancrée à gauche de la fenêtre principale,
//! avec un profil persistant (session conservée entre les lancements).
//! Le chat passe par la page web de Venice, avec la session de l'utilisateur : aucune clé d'API.

use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewBuilder, WebviewUrl};

const VENICE_LABEL: &str = "venice";
const VENICE_URL: &str = "https://venice.ai/chat";
// UA de Chrome limpio: WebView2 se delata con "Edg/" y con el nombre de la app,
// y Google corta el login. Actualizar el major cuando WebView2 suba de versión.
const CHROME_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

// Los de wry por defecto + sin frenar temporizadores ni renderizado con la ventana oculta
// o minimizada: el puente sigue leyendo a Venice aunque la app no esté delante.
// (Las mismas que `additionalBrowserArgs` de la ventana principal en tauri.conf.json.)
const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows";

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
        .data_directory(dir)
        .additional_browser_args(BROWSER_ARGS);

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

/// Ejecuta una expresión JS en la página de Venice y devuelve su resultado como JSON.
/// Es el puente del modo sin API: escribir en el chat de Venice y leer sus respuestas.
/// La expresión tiene que ser síncrona (WebView2 no espera promesas); los errores se
/// devuelven como `{"__error": "..."}` porque WebView2 no informa de las excepciones.
#[tauri::command]
pub async fn venice_eval(app: AppHandle, script: String) -> Result<String, String> {
    let view = app.get_webview(VENICE_LABEL).ok_or("sin vista de venice")?;
    let wrapped = format!(
        "(() => {{ try {{ return JSON.stringify(({script})); }} catch (e) {{ return JSON.stringify({{ __error: String(e) }}); }} }})()"
    );
    let (tx, rx) = std::sync::mpsc::channel::<String>();
    view.eval_with_callback(wrapped, move |r| {
        let _ = tx.send(r);
    })
    .map_err(|e| e.to_string())?;
    // El resultado llega por el hilo principal: se espera fuera del runtime async.
    let raw = tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(std::time::Duration::from_secs(10)))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|_| "venice_eval: sin respuesta de la página en 10 s".to_string())?;
    // WebView2 devuelve el valor (un string JSON) serializado otra vez como JSON.
    Ok(serde_json::from_str::<String>(&raw).unwrap_or(raw))
}

#[tauri::command]
pub fn close_venice(app: AppHandle) -> Result<(), String> {
    if let Some(view) = app.get_webview(VENICE_LABEL) {
        view.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}
