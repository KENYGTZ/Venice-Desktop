// Personalización visual: color de acento, luces RGB y fondo (imagen, vídeo o gradiente
// animado). Vive por completo en el renderer: la configuración en localStorage y los
// archivos que sube el usuario en IndexedDB. No toca el backend ni la configuración de Rust.
import { $ } from "./state";

type RgbMode = "rainbow" | "solid" | "breathe";
type BgType = "none" | "color" | "gradient" | "image" | "video";

interface Appearance {
  accent: string | null;
  rgb: { on: boolean; mode: RgbMode; color: string; speed: number; glow: number };
  bg: { type: BgType; color: string; gradient: string; src: string; fileName: string; opacity: number; blur: number };
}

const DEFAULT_ACCENT = "#2bb5bf";
const KEY = "venice.appearance";

/** Gradientes animados incluidos (clases .ap-<id> en styles.css). */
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

let state: Appearance = defaults();

function load(): Appearance {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaults();
    const d = JSON.parse(raw) as Partial<Appearance>;
    const def = defaults();
    return {
      accent: d.accent ?? def.accent,
      rgb: { ...def.rgb, ...(d.rgb ?? {}) },
      bg: { ...def.bg, ...(d.bg ?? {}) },
    };
  } catch {
    return defaults();
  }
}

function save(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* cuota llena: se ignora, la apariencia sigue aplicada en memoria */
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

/** Luminancia relativa aproximada de un color #rrggbb (0 = negro, 1 = blanco). */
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
  if (state.accent) {
    root.style.setProperty("--accent", state.accent);
    root.style.setProperty("--accent-hover", `color-mix(in srgb, ${state.accent} 80%, white)`);
    root.style.setProperty("--accent-text", hexLum(state.accent) > 0.6 ? "#111111" : "#ffffff");
  } else {
    root.style.removeProperty("--accent");
    root.style.removeProperty("--accent-hover");
    root.style.removeProperty("--accent-text");
  }
}

function applyRgb(): void {
  const root = document.documentElement;
  const r = state.rgb;
  root.classList.toggle("rgb-on", r.on);
  root.classList.toggle("rgb-rainbow", r.on && r.mode === "rainbow");
  root.classList.toggle("rgb-breathe", r.on && r.mode === "breathe");
  // En arcoíris, un color base muy saturado que el giro de tono (hue-rotate) recorre entero.
  root.style.setProperty("--rgb-color", r.mode === "rainbow" ? "#ff0040" : r.color);
  root.style.setProperty("--rgb-speed", `${22 - r.speed * 2}s`); // 1 → 20 s … 10 → 2 s
  root.style.setProperty("--rgb-glow", `${r.glow}px`);
}

async function applyBg(): Promise<void> {
  const root = document.documentElement;
  const media = $<HTMLDivElement>("#app-bg-media");
  const b = state.bg;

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

  // image / video: resolver el origen (archivo subido en IndexedDB o URL)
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
  const t = state.bg.type;
  el<HTMLDivElement>("#s-bg-color-row").hidden = t !== "color";
  el<HTMLDivElement>("#s-bg-gallery").hidden = t !== "gradient";
  el<HTMLDivElement>("#s-bg-file-row").hidden = t !== "image" && t !== "video";
  el<HTMLDivElement>("#s-bg-tune").hidden = t === "none";
  const name = el<HTMLParagraphElement>("#s-bg-file-name");
  name.textContent = state.bg.fileName ? `Archivo: ${state.bg.fileName}` : "";
}

function buildGallery(): void {
  const box = el<HTMLDivElement>("#s-bg-gallery");
  box.textContent = "";
  for (const g of GRADIENTS) {
    const sw = document.createElement("div");
    sw.className = `bg-swatch ap-grad ap-${g.id}`;
    sw.title = g.name;
    sw.dataset.id = g.id;
    sw.classList.toggle("sel", state.bg.gradient === g.id);
    sw.addEventListener("click", () => {
      state.bg.gradient = g.id;
      state.bg.type = "gradient";
      box.querySelectorAll(".bg-swatch").forEach((o) => o.classList.remove("sel"));
      sw.classList.add("sel");
      save();
      void applyAppearance();
    });
    box.appendChild(sw);
  }
}

function syncControls(): void {
  el<HTMLInputElement>("#s-accent").value = state.accent ?? DEFAULT_ACCENT;
  el<HTMLInputElement>("#s-rgb-on").checked = state.rgb.on;
  el<HTMLSelectElement>("#s-rgb-mode").value = state.rgb.mode;
  el<HTMLInputElement>("#s-rgb-color").value = state.rgb.color;
  el<HTMLInputElement>("#s-rgb-speed").value = String(state.rgb.speed);
  el<HTMLInputElement>("#s-rgb-glow").value = String(state.rgb.glow);
  el<HTMLDivElement>("#s-rgb-opts").hidden = !state.rgb.on;
  el<HTMLSelectElement>("#s-bg-type").value = state.bg.type;
  el<HTMLInputElement>("#s-bg-color").value = state.bg.color;
  el<HTMLInputElement>("#s-bg-url").value = state.bg.src.startsWith("url:") ? state.bg.src.slice(4) : "";
  el<HTMLInputElement>("#s-bg-opacity").value = String(state.bg.opacity);
  el<HTMLInputElement>("#s-bg-blur").value = String(state.bg.blur);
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
        state.bg.type = kind;
        state.bg.src = "idb";
        state.bg.fileName = file.name;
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
    state.accent = (e.target as HTMLInputElement).value;
    save();
    applyAccent();
  });
  el<HTMLButtonElement>("#s-accent-reset").addEventListener("click", () => {
    state.accent = null;
    el<HTMLInputElement>("#s-accent").value = DEFAULT_ACCENT;
    save();
    applyAccent();
  });

  el<HTMLInputElement>("#s-rgb-on").addEventListener("change", (e) => {
    state.rgb.on = (e.target as HTMLInputElement).checked;
    el<HTMLDivElement>("#s-rgb-opts").hidden = !state.rgb.on;
    save();
    applyRgb();
  });
  el<HTMLSelectElement>("#s-rgb-mode").addEventListener("change", (e) => {
    state.rgb.mode = (e.target as HTMLSelectElement).value as RgbMode;
    save();
    applyRgb();
  });
  el<HTMLInputElement>("#s-rgb-color").addEventListener("input", (e) => {
    state.rgb.color = (e.target as HTMLInputElement).value;
    save();
    applyRgb();
  });
  el<HTMLInputElement>("#s-rgb-speed").addEventListener("input", (e) => {
    state.rgb.speed = Number((e.target as HTMLInputElement).value);
    save();
    applyRgb();
  });
  el<HTMLInputElement>("#s-rgb-glow").addEventListener("input", (e) => {
    state.rgb.glow = Number((e.target as HTMLInputElement).value);
    save();
    applyRgb();
  });

  el<HTMLSelectElement>("#s-bg-type").addEventListener("change", (e) => {
    state.bg.type = (e.target as HTMLSelectElement).value as BgType;
    save();
    showBgRows();
    void applyAppearance();
  });
  el<HTMLInputElement>("#s-bg-color").addEventListener("input", (e) => {
    state.bg.color = (e.target as HTMLInputElement).value;
    state.bg.type = "color";
    el<HTMLSelectElement>("#s-bg-type").value = "color";
    save();
    showBgRows();
    void applyAppearance();
  });
  el<HTMLInputElement>("#s-bg-url").addEventListener("change", (e) => {
    const v = (e.target as HTMLInputElement).value.trim();
    if (!v) return;
    state.bg.src = `url:${v}`;
    state.bg.fileName = "";
    if (state.bg.type !== "image" && state.bg.type !== "video") {
      state.bg.type = /\.(mp4|webm|ogg|mov)(\?|$)/i.test(v) ? "video" : "image";
      el<HTMLSelectElement>("#s-bg-type").value = state.bg.type;
    }
    save();
    showBgRows();
    void applyAppearance();
  });
  el<HTMLButtonElement>("#s-bg-upload").addEventListener("click", pickFile);
  el<HTMLInputElement>("#s-bg-opacity").addEventListener("input", (e) => {
    state.bg.opacity = Number((e.target as HTMLInputElement).value);
    save();
    document.documentElement.style.setProperty("--bg-opacity", String(state.bg.opacity / 100));
  });
  el<HTMLInputElement>("#s-bg-blur").addEventListener("input", (e) => {
    state.bg.blur = Number((e.target as HTMLInputElement).value);
    save();
    document.documentElement.style.setProperty("--bg-blur", `${state.bg.blur}px`);
  });
}

/** Carga la configuración guardada, la aplica y cablea los controles de ajustes. */
export function initAppearance(): void {
  state = load();
  void applyAppearance();
  buildGallery();
  syncControls();
  bindControls();
}
