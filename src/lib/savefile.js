// A file the person saves where they choose: the system's own "Save as" window in the app, which then lets the app write
// that one file (src-tauri/capabilities/default.json gives it no other place outside its data folder); a download in a
// browser with no Tauri. Returns where it was saved, or null when the person cancelled. Throws when it was not written.
import { inTauri } from "./store.js";

// a portfolio's name as a file name: without what Windows or macOS refuses in one
export const fileName = (name) => `${(name ?? "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").replace(/[ .]+$/, "").trim() || "cupel"}.cupel-book.json`;

export async function saveFile(name, text) {
  if (inTauri()) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const at = await save({ defaultPath: name, filters: [{ name: "Cupel", extensions: ["json"] }] });
    if (!at) return null;
    await (await import("@tauri-apps/plugin-fs")).writeTextFile(at, text);
    return at;
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);        // not at once: the browser may not have read it yet
  return name;
}
