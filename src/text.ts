const STOPWORDS = new Set(
  (
    "a an and are as at be by can do does for from have how i if in into is it its my " +
    "of on or our so that the their them then there this to was we what when where " +
    "which who will with you your"
  ).split(" "),
);

/** Lowercase word tokens without stopwords, with a light plural strip. */
export function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+/g) ?? [])
    .filter((w) => !STOPWORDS.has(w))
    .map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w));
}

/** Split prose into sentences on ., ! or ? followed by whitespace. */
export function sentences(text: string): string[] {
  return text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}
