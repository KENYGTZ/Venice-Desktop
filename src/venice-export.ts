// Exportar los chats del modo Agente de Venice desde otro navegador. Venice los guarda solo
// en el navegador (IndexedDB « venice-rx-db-encrypted », colecciones RxDB mindConversations y
// mindMessages; cada documento en el campo `d`) y su copia de seguridad no los incluye.
// El usuario pega este código en la consola de la pestaña de venice.ai; se descarga un JSON
// que « Importar conversación » entiende (conversations[].messages[] con role/text).

export interface ExportedChats {
  format: "venice-agent-chats";
  exportedAt: string;
  conversations: { id: string; name: string; createdAt: number; messages: { role: string; text: string; createdAt: number }[] }[];
}

/** Lee los chats de la base de datos de Venice. Se ejecuta en la página de venice.ai. */
export async function collectVeniceChats(): Promise<ExportedChats> {
  type Doc = Record<string, unknown>;
  const open = (name: string) =>
    new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open(name);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  const all = (db: IDBDatabase, store: string) =>
    new Promise<Doc[]>((res) => {
      const q = db.transaction(store, "readonly").objectStore(store).getAll();
      q.onsuccess = () => res((q.result as { d?: Doc }[]).map((x) => x.d ?? (x as Doc)));
      q.onerror = () => res([]);
    });
  // La colección con más documentos de cada tipo (el número de versión cambia con Venice).
  const pick = async (db: IDBDatabase, prefix: string) => {
    let best: Doc[] = [];
    for (const s of Array.from(db.objectStoreNames)) {
      if (!s.startsWith(prefix) || !s.endsWith("-documents")) continue;
      const docs = await all(db, s);
      if (docs.length > best.length) best = docs;
    }
    return best;
  };
  const textOf = (items: unknown): string =>
    (Array.isArray(items) ? items : [])
      .filter((it: Doc) => it && it.type !== "reasoning")
      .flatMap((it: Doc) => (Array.isArray(it.content) ? it.content : []))
      .map((c: Doc) => (typeof c?.text === "string" ? c.text : ""))
      .filter(Boolean)
      .join("\n\n");

  const names = (await indexedDB.databases()).map((d) => d.name ?? "").filter((n) => n.startsWith("venice-rx-db"));
  const convs: Doc[] = [];
  const msgs: Doc[] = [];
  for (const n of names) {
    const db = await open(n);
    convs.push(...(await pick(db, "mindConversations-")));
    msgs.push(...(await pick(db, "mindMessages-")));
    db.close();
  }
  const byConv = new Map<string, Doc[]>();
  for (const m of msgs) {
    if (m._deleted) continue;
    const id = String(m.mind_conversation_id);
    byConv.set(id, [...(byConv.get(id) ?? []), m]);
  }
  const conversations = convs
    .filter((c) => !c._deleted)
    .map((c) => ({
      id: String(c.id),
      name: typeof c.name === "string" && c.name.trim() ? c.name.trim() : "Chat de Venice",
      createdAt: Number(c.createdAtUnixTimestamp) || 0,
      messages: (byConv.get(String(c.id)) ?? [])
        .sort((a, b) => Number(a.created_at_unix_timestamp) - Number(b.created_at_unix_timestamp))
        .map((m) => ({ role: String(m.role), text: textOf(m.output_items), createdAt: Number(m.created_at_unix_timestamp) || 0 }))
        .filter((m) => m.text.trim()),
    }))
    .filter((c) => c.messages.length)
    .sort((a, b) => a.createdAt - b.createdAt);
  return { format: "venice-agent-chats", exportedAt: new Date().toISOString(), conversations };
}

/** Código para la consola de venice.ai: exporta y descarga « venice-chats-agente.json ». */
export function veniceExportSnippet(): string {
  return `// Venice Desktop: exporta tus chats del modo Agente a un archivo
(async () => {
  const data = await (${collectVeniceChats.toString()})();
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" }));
  a.download = "venice-chats-agente.json";
  document.body.append(a); a.click(); a.remove();
  console.log("Venice Desktop: " + data.conversations.length + " chats exportados en venice-chats-agente.json");
})();`;
}
