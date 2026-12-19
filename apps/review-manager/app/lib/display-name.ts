// Public display name (spec 2.4): first name + initial of the last name.
// "Emily Johnson" -> "Emily J.", "David" -> "David", nothing -> "Verified Customer".
// The full name is never stored by the app; only this abbreviation is.

export const FALLBACK_DISPLAY_NAME = "Verified Customer";

function clean(v: unknown): string {
  return typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f<>]/g, "").replace(/\s+/g, " ").trim() : "";
}

export function displayName(firstName: unknown, lastName: unknown): string {
  let first = clean(firstName);
  let last = clean(lastName);
  // Some checkouts put the whole name in one field.
  if (first && !last && first.includes(" ")) {
    const parts = first.split(" ");
    first = parts[0];
    last = parts[parts.length - 1];
  } else if (!first && last.includes(" ")) {
    const parts = last.split(" ");
    first = parts[0];
    last = parts[parts.length - 1];
  }
  if (first.includes("@") || last.includes("@")) return FALLBACK_DISPLAY_NAME;
  first = first.split(" ")[0].slice(0, 40);
  const initial = Array.from(last)[0];
  if (first && initial) return `${first} ${initial.toLocaleUpperCase()}.`;
  if (first) return first;
  // Last name only: showing it would expose the full surname, so fall back.
  return FALLBACK_DISPLAY_NAME;
}
