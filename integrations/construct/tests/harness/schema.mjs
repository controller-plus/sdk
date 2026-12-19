// A small JSON Schema checker for the subset Scirra's addon schemas use: type, required, properties,
// additionalProperties, items, enum, const, minItems, minProperties, uniqueItems and local $ref.
export function validate(schema, value, root = schema, at = "$") {
  const errors = [];
  const fail = (m) => errors.push(`${at}: ${m}`);
  if (schema.$ref) {
    const target = schema.$ref.replace(/^#\//, "").split("/").reduce((o, k) => o?.[k], root);
    if (!target) return [`${at}: unresolved ${schema.$ref}`];
    return validate(target, value, root, at);
  }
  const kind = Array.isArray(value) ? "array" : value === null ? "null" : typeof value;
  if (schema.type && !(schema.type === kind || (schema.type === "integer" && Number.isInteger(value)) || (schema.type === "number" && kind === "number"))) {
    fail(`expected ${schema.type}, got ${kind}`); return errors;
  }
  if (schema.enum && !schema.enum.includes(value)) fail(`${JSON.stringify(value)} is not one of ${schema.enum.join(", ")}`);
  if ("const" in schema && value !== schema.const) fail(`must be ${JSON.stringify(schema.const)}`);
  if (kind === "array") {
    if (schema.minItems && value.length < schema.minItems) fail("too few items");
    if (schema.uniqueItems && new Set(value.map((v) => JSON.stringify(v))).size !== value.length) fail("items must be unique");
    if (schema.items) value.forEach((v, i) => errors.push(...validate(schema.items, v, root, `${at}[${i}]`)));
  }
  if (kind === "object") {
    const keys = Object.keys(value);
    if (schema.minProperties && keys.length < schema.minProperties) fail("too few properties");
    for (const r of schema.required ?? []) if (!(r in value)) fail(`missing "${r}"`);
    for (const k of keys) {
      if (k === "$schema") continue;
      if (schema.properties?.[k]) errors.push(...validate(schema.properties[k], value[k], root, `${at}.${k}`));
      else if (schema.additionalProperties === false) fail(`unexpected "${k}"`);
      else if (schema.additionalProperties && typeof schema.additionalProperties === "object")
        errors.push(...validate(schema.additionalProperties, value[k], root, `${at}.${k}`));
    }
  }
  return errors;
}
