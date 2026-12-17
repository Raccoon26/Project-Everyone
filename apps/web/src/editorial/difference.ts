export function difference(old: object, current: object) {
  const previous = Object.entries(old);
  const fields = new Map<string, unknown>(Object.entries(current));
  const changes = [];
  for (const [field, before] of previous) {
    const after = fields.get(field);
    if (JSON.stringify(before) !== JSON.stringify(after))
      changes.push({ field, before, after });
    fields.delete(field);
  }
  for (const [field, after] of fields)
    changes.push({ field, before: undefined, after });
  return changes;
}
