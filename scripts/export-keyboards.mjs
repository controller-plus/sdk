// Writes every keyboard layout as data for the native apps (iOS and Android bundle the JSON and
// draw the keys themselves, exactly as web/surface.mjs does). Source of truth: src/keyboards.mjs.
//   node scripts/export-keyboards.mjs > keyboards.json
// For each layout, page ("letters", "symbols") and shift state: the key rows with every position
// kept (a control key's position becomes null), each key { t: text, a?: [alternates] }.
import { LAYOUTS, keyRows } from "../src/keyboards.mjs";

const pack = (rows) => rows.map((row) => row.map((k) => (k.kind === "char" ? (k.alt?.length ? { t: k.text, a: k.alt } : { t: k.text }) : null)));
const out = { version: 1, layouts: [] };
for (const layout of LAYOUTS) {
  const entry = { ...layout, pages: {} };
  for (const charset of ["letters", "text"]) {
    for (const page of ["letters", "symbols"]) {
      const probe = keyRows(layout.id, { charset, page });
      if (page === "symbols" && !probe.pages.includes("symbols")) continue;
      const key = `${charset}/${page}`;
      entry.pages[key] = { lower: pack(keyRows(layout.id, { charset, page, shift: false }).rows), upper: pack(keyRows(layout.id, { charset, page, shift: true }).rows), pages: probe.pages };
    }
  }
  entry.digits = pack(keyRows(layout.id, { charset: "digits" }).rows);
  out.layouts.push(entry);
}
process.stdout.write(JSON.stringify(out));
