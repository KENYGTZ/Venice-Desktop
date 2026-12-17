// Personalización visual: color de acento, luces RGB y fondo (imagen, vídeo o gradiente
// animado). La configuración se guarda en settings.json (disco, vía el backend) para que
// sobreviva a un cierre abrupto, con respaldo inmediato en localStorage; los archivos que
// sube el usuario van en IndexedDB.
import { $, state } from "./state";
import { api } from "./api";

type RgbMode = "rainbow" | "solid" | "breathe";
type BgType = "none" | "color" | "gradient" | "image" | "video";

interface Appearance {
  accent: string | null;
  rgb: { on: boolean; mode: RgbMode; color: string; speed: number; glow: number };
  bg: { type: BgType; color: string; gradient: string; src: string; fileName: string; opacity: number; blur: number };
}

const DEFAULT_ACCENT = "#2bb5bf";
const KEY = "venice.appearance";

const GRADIENTS: { id: string; name: string }[] = [
  { id: "aurora", name: "Aurora" },
  { id: "sunset", name: "Atardecer" },
  { id: "ocean", name: "Océano" },
  { id: "forest", name: "Bosque" },
  { id: "neon", name: "Neón" },
  { id: "mono", name: "Monocromo" },
];

function defaults(): Appearance {
  return {
    accent: null,
    rgb: { on: false, mode: "rainbow", color: DEFAULT_ACCENT, speed: 5, glow: 26 },
    bg: { type: "none", color: "#1c1b19", gradient: "aurora", src: "", fileName: "", opacity: 100, blur: 0 },
  };
}

function merge(raw: string): Appearance | null {
  try {
    const d = JSON.parse(raw) as Partial<Appearance>;
    const def = defaults();
    return {
      accent: d.accent ?? def.accent,
      rgb: { ...def.rgb, ...(d.rgb ?? {}) },
      bg: { ...def.bg, ...(d.bg ?? {}) },
    };
  } catch {
    return null;
  }
}

let cfg: Appearance = defaults();

function load(): Appearance {
  // 1) disco (settings.json): sobrevive a cierres abruptos.
  const fromDisk = state.settings?.appearance;
  if (fromDisk) {
    const m = merge(fromDisk);
    if (m) return m;
  }
  // 2) respaldo local.
  try {
    const ls = localStorage.getItem(KEY);
    if (ls) {
      const m = merge(ls);
      if (m) return m;
    }
  } catch {
    /* sin acceso: defaults */
  }
  return defaults();
}

let saveTimer = 0;
function save(): void {
  const json = JSON.stringify(cfg);
  try {
    localStorage.setItem(KEY, json); // respaldo inmediato
  } catch {
    /* cuota llena: se ignora */
  }
  // Persistir en disco (settings.json), con una pequeña espera para no escribir en cada tecla.
  if (state.settings) {
    state.settings.appearance = json;
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      void api.saveSettings(state.settings).catch(() => undefined);
    }, 400);
  }
}

// ---------------------------------------------------------------- IndexedDB (archivo de fondo)
const DB_NAME = "venice-appearance";
const STORE = "files";
const BLOB_KEY = "bg-blob";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB"));
  });
}

async function idbPut(blob: Blob): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(blob, BLOB_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB put"));
  });
}

async function idbGet(): Promise<Blob | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const rq = tx.objectStore(STORE).get(BLOB_KEY);
    rq.onsuccess = () => resolve((rq.result as Blob | undefined) ?? null);
    rq.onerror = () => reject(rq.error ?? new Error("IndexedDB get"));
  });
}

// ---------------------------------------------------------------- aplicación
let bgObjectUrl: string | null = null;

function hexLum(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return 0.5;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

function applyAccent(): void {
  const root = document.documentElement;
  if (cfg.accent) {
    root.style.setProperty("--accent", cfg.accent);
    root.style.setProperty("--accent-hover", `color-mix(in srgb, ${cfg.accent} 80%, white)`);
    root.style.setProperty("--accent-text", hexLum(cfg.accent) > 0.6 ? "#111111" : "#ffffff");
  } else {
    root.style.removeProperty("--accent");
    root.style.removeProperty("--accent-hover");
    root.style.removeProperty("--accent-text");
  }
}

function applyRgb(): void {
  const root = document.documentElement;
  const r = cfg.rgb;
  root.classList.toggle("rgb-on", r.on);
  root.classList.toggle("rgb-rainbow", r.on && r.mode === "rainbow");
  root.classList.toggle("rgb-breathe", r.on && r.mode === "breathe");
  root.style.setProperty("--rgb-color", r.mode === "rainbow" ? "#ff0040" : r.color);
  root.style.setProperty("--rgb-speed", `${22 - r.speed * 2}s`);
  root.style.setProperty("--rgb-glow", `${r.glow}px`);
}

async function applyBg(): Promise<void> {
  const root = document.documentElement;
  const media = $<HTMLDivElement>("#app-bg-media");
  const b = cfg.bg;

  media.className = "";
  media.removeAttribute("style");
  media.textContent = "";
  if (bgObjectUrl) {
    URL.revokeObjectURL(bgObjectUrl);
    bgObjectUrl = null;
  }

  const has = b.type !== "none";
  root.classList.toggle("has-bg", has);
  root.style.setProperty("--bg-opacity", String(b.opacity / 100));
  root.style.setProperty("--bg-blur", `${b.blur}px`);
  if (!has) return;

  if (b.type === "color") {
    media.style.background = b.color;
    return;
  }
  if (b.type === "gradient") {
    media.className = `ap-grad ap-${b.gradient}`;
    return;
  }

  let url = "";
  if (b.src === "idb") {
    const blob = await idbGet();
    if (blob) {
      bgObjectUrl = URL.createObjectURL(blob);
      url = bgObjectUrl;
    }
  } else if (b.src.startsWith("url:")) {
    url = b.src.slice(4);
  }
  if (!url) return;

  if (b.type === "image") {
    media.style.backgroundImage = `url("${url.replace(/"/g, "%22")}")`;
  } else {
    const v = document.createElement("video");
    v.src = url;
    v.autoplay = true;
    v.loop = true;
    v.muted = true;
    v.playsInline = true;
    media.appendChild(v);
    void v.play().catch(() => undefined);
  }
}

async function applyAppearance(): Promise<void> {
  applyAccent();
  applyRgb();
  await applyBg();
}

// ---------------------------------------------------------------- interfaz de ajustes
function el<T extends HTMLElement>(sel: string): T {
  return $<T>(sel);
}

function showBgRows(): void {
  const t = cfg.bg.type;
  el<HTMLDivElement>("#s-bg-color-row").hidden = t !== "color";
  el<HTMLDivElement>("#s-bg-gallery").hidden = t !== "gradient";
  el<HTMLDivElement>("#s-bg-file-row").hidden = t !== "image" && t !== "video";
  el<HTMLDivElement>("#s-bg-tune").hidden = t === "none";
  el<HTMLParagraphElement>("#s-bg-file-name").textContent = cfg.bg.fileName ? `Archivo: ${cfg.bg.fileName}` : "";
}

function buildGallery(): void {
  const box = el<HTMLDivElement>("#s-bg-gallery");
  box.textContent = "";
  for (const g of GRADIENTS) {
    const sw = document.createElement("div");
    sw.className = `bg-swatch ap-grad ap-${g.id}`;
    sw.title = g.name;
    sw.dataset.id = g.id;
    sw.classList.toggle("sel", cfg.bg.gradient === g.id);
    sw.addEventListener("click", () => {
      cfg.bg.gradient = g.id;
      cfg.bg.type = "gradient";
      box.querySelectorAll(".bg-swatch").forEach((o) => o.classList.remove("sel"));
      sw.classList.add("sel");
      save();
      void applyAppearance();
    });
    box.appendChild(sw);
  }
}

function syncControls(): void {
  el<HTMLInputElement>("#s-accent").value = cfg.accent ?? DEFAULT_ACCENT;
  el<HTMLInputElement>("#s-rgb-on").checked = cfg.rgb.on;
  el<HTMLSelectElement>("#s-rgb-mode").value = cfg.rgb.mode;
  el<HTMLInputElement>("#s-rgb-color").value = cfg.rgb.color;
  el<HTMLInputElement>("#s-rgb-speed").value = String(cfg.rgb.speed);
  el<HTMLInputElement>("#s-rgb-glow").value = String(cfg.rgb.glow);
  el<HTMLDivElement>("#s-rgb-opts").hidden = !cfg.rgb.on;
  el<HTMLSelectElement>("#s-bg-type").value = cfg.bg.type;
  el<HTMLInputElement>("#s-bg-color").value = cfg.bg.color;
  el<HTMLInputElement>("#s-bg-url").value = cfg.bg.src.startsWith("url:") ? cfg.bg.src.slice(4) : "";
  el<HTMLInputElement>("#s-bg-opacity").value = String(cfg.bg.opacity);
  el<HTMLInputElement>("#s-bg-blur").value = String(cfg.bg.blur);
  showBgRows();
}

function pickFile(): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/*,video/*";
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (!file) return;
    const kind: BgType = file.type.startsWith("video") ? "video" : "image";
    void idbPut(file)
      .then(() => {
        cfg.bg.type = kind;
        cfg.bg.src = "idb";
        cfg.bg.fileName = file.name;
        el<HTMLSelectElement>("#s-bg-type").value = kind;
        save();
        syncControls();
        return applyAppearance();
      })
      .catch(() => undefined);
  });
  input.click();
}

function bindControls(): void {
  el<HTMLInputElement>("#s-accent").addEventListener("input", (e) => {
    cfg.accent = (e.target as HTMLInputElement).value;
    save();
    applyAccent();
  });
  el<HTMLButtonElement>("#s-accent-reset").addEventListener("click", () => {
    cfg.accent = null;
    el<HTMLInputElement>("#s-accent").value = DEFAULT_ACCENT;
    save();
    applyAccent();
  });

  el<HTMLInputElement>("#s-rgb-on").addEventListener("change", (e) => {
    cfg.rgb.on = (e.target as HTMLInputElement).checked;
    el<HTMLDivElement>("#s-rgb-opts").hidden = !cfg.rgb.on;
    save();
    applyRgb();
  });
  el<HTMLSelectElement>("#s-rgb-mode").addEventListener("change", (e) => {
    cfg.rgb.mode = (e.target as HTMLSelectElement).value as RgbMode;
    save();
    applyRgb();
  });
  el<HTMLInputElement>("#s-rgb-color").addEventListener("input", (e) => {
    cfg.rgb.color = (e.target as HTMLInputElement).value;
    save();
    applyRgb();
  });
  el<HTMLInputElement>("#s-rgb-speed").addEventListener("input", (e) => {
    cfg.rgb.speed = Number((e.target as HTMLInputElement).value);
    save();
    applyRgb();
  });
  el<HTMLInputElement>("#s-rgb-glow").addEventListener("input", (e) => {
    cfg.rgb.glow = Number((e.target as HTMLInputElement).value);
    save();
    applyRgb();
  });

  el<HTMLSelectElement>("#s-bg-type").addEventListener("change", (e) => {
    cfg.bg.type = (e.target as HTMLSelectElement).value as BgType;
    save();
    showBgRows();
    void applyAppearance();
  });
  el<HTMLInputElement>("#s-bg-color").addEventListener("input", (e) => {
    cfg.bg.color = (e.target as HTMLInputElement).value;
    cfg.bg.type = "color";
    el<HTMLSelectElement>("#s-bg-type").value = "color";
    save();
    showBgRows();
    void applyAppearance();
  });
  el<HTMLInputElement>("#s-bg-url").addEventListener("change", (e) => {
    const v = (e.target as HTMLInputElement).value.trim();
    if (!v) return;
    cfg.bg.src = `url:${v}`;
    cfg.bg.fileName = "";
    if (cfg.bg.type !== "image" && cfg.bg.type !== "video") {
      cfg.bg.type = /\.(mp4|webm|ogg|mov)(\?|$)/i.test(v) ? "video" : "image";
      el<HTMLSelectElement>("#s-bg-type").value = cfg.bg.type;
    }
    save();
    showBgRows();
    void applyAppearance();
  });
  el<HTMLButtonElement>("#s-bg-upload").addEventListener("click", pickFile);
  el<HTMLInputElement>("#s-bg-opacity").addEventListener("input", (e) => {
    cfg.bg.opacity = Number((e.target as HTMLInputElement).value);
    save();
    document.documentElement.style.setProperty("--bg-opacity", String(cfg.bg.opacity / 100));
  });
  el<HTMLInputElement>("#s-bg-blur").addEventListener("input", (e) => {
    cfg.bg.blur = Number((e.target as HTMLInputElement).value);
    save();
    document.documentElement.style.setProperty("--bg-blur", `${cfg.bg.blur}px`);
  });
}

/** Carga la configuración guardada, la aplica y cablea los controles de ajustes. */
export function initAppearance(): void {
  cfg = load();
  void applyAppearance();
  buildGallery();
  syncControls();
  bindControls();
}
