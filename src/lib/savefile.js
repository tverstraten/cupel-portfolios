// A file the person saves where they choose: the system's own "Save as" window in the app, which then lets the app write
// that one file (src-tauri/capabilities/default.json gives it no other place outside its data folder); a download in a
// browser with no Tauri. Returns where it was saved, or null when the person cancelled. Throws when it was not written.
import { inTauri } from "./store.js";

// a portfolio's name as a file name: without what Windows or macOS refuses in one
export const fileName = (name) => `${(name ?? "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").replace(/[ .]+$/, "").trim() || "cupel"}.cupel-book.json`;

// Native paths are granted by the system picker only for this session.
// The stored display path alone is never authority to overwrite a file.
export async function openPortfolio() {
  const { open } = await import("@tauri-apps/plugin-dialog");
  const at = await open({ multiple:false, directory:false, filters:[{name:"Cupel", extensions:["json"]}] });
  if (!at) return null;
  const text = await (await import("@tauri-apps/plugin-fs")).readTextFile(at);
  return { at, text };
}

export async function saveFile(name, text, target = null) {
  if (inTauri()) {
    if (target) {
      const fs = await import("@tauri-apps/plugin-fs");
      if (await fs.readTextFile(target.at) !== target.text) throw new Error("file.other");
      await fs.writeTextFile(target.at, text);
      return target.at;
    }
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
