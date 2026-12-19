// Writes addon/aces.json and addon/lang/en-US.json from aces-spec.mjs.
import { writeFileSync } from "node:fs";
import { CATEGORIES, CONDITIONS, ACTIONS, EXPRESSIONS, PROPERTIES, PLUGIN_ID } from "./aces-spec.mjs";

const here = new URL("../addon/", import.meta.url);

export function build() {
  const aces = {}, lang = { conditions: {}, actions: {}, expressions: {} };
  const bucket = (c) => (aces[c] ??= { conditions: [], actions: [], expressions: [] });
  const params = (list = []) => list.map(({ id, type, initialValue, items }) => ({ id, type, ...(initialValue !== undefined ? { initialValue } : {}), ...(items ? { items } : {}) }));
  const langParams = (list = []) => Object.fromEntries(list.map((p) => [p.id, { name: p.name, desc: p.desc, ...(p.labels ? { items: p.labels } : {}) }]));
  for (const [cat, id, script, listName, display, desc, o] of CONDITIONS) {
    bucket(cat).conditions.push({ id, scriptName: script, ...(o.highlight ? { highlight: true } : {}), ...(o.trigger ? { isTrigger: true } : {}), ...(o.params ? { params: params(o.params) } : {}) });
    lang.conditions[id] = { "list-name": listName, "display-text": display, description: desc, ...(o.params ? { params: langParams(o.params) } : {}) };
  }
  for (const [cat, id, script, listName, display, desc, o] of ACTIONS) {
    bucket(cat).actions.push({ id, scriptName: script, ...(o.highlight ? { highlight: true } : {}), ...(o.async ? { isAsync: true } : {}), ...(o.params ? { params: params(o.params) } : {}) });
    lang.actions[id] = { "list-name": listName, "display-text": display, description: desc, ...(o.params ? { params: langParams(o.params) } : {}) };
  }
  for (const [cat, id, name, returnType, desc, p] of EXPRESSIONS) {
    bucket(cat).expressions.push({ id, expressionName: name, returnType, ...(p.length ? { params: p.map(({ id, type }) => ({ id, type })) } : {}) });
    lang.expressions[id] = { description: desc, "translated-name": name, ...(p.length ? { params: langParams(p) } : {}) };
  }
  const key = PLUGIN_ID.toLowerCase();
  const text = { plugins: { [key]: {
    name: "Controller+ phones", description: "Use phones as game controllers. Join by QR code, read each player's buttons and sticks, and send private screens, sound and vibration.",
    "help-url": "https://controller.plus/docs/construct",
    properties: Object.fromEntries(PROPERTIES.map((p) => [p.id, { name: p.name, desc: p.desc }])),
    aceCategories: CATEGORIES, ...lang } } };
  return {
    aces: { $schema: "../../aces.schema.json", ...aces },
    lang: { $schema: "../../../plugin.lang.schema.json", languageTag: "en-US", fileDescription: "Strings for the Controller+ phones plugin.", text },
  };
}

if (import.meta.url === new URL(process.argv[1], "file:").href || process.argv[1]?.endsWith("gen-aces.mjs")) {
  const { aces, lang } = build();
  delete aces.$schema; delete lang.$schema;
  writeFileSync(new URL("aces.json", here), JSON.stringify(aces, null, "\t") + "\n");
  writeFileSync(new URL("lang/en-US.json", here), JSON.stringify(lang, null, "\t") + "\n");
  console.log("wrote aces.json and lang/en-US.json");
}
