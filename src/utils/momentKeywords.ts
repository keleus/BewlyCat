export function parseMomentKeywords(raw: string) {
  const words = raw
    .split(/[\n,，;；]+/)
    .map((word) => word.trim().toLowerCase())
    .filter(Boolean)
  return [...new Set(words)]
}
