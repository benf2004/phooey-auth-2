// Reject ambiguous field names before JSON.parse collapses them. The contract
// uses only literal ASCII identifiers. String values remain normal JSON strings.
export function wireJSON(text: string): unknown {
  const invalid = () => Error('Invalid service data.')
  const scopes: (Set<string> | null)[] = []
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '{' || c === '[') {
      if (scopes.length === 16) throw invalid()
      scopes.push(c === '{' ? new Set() : null)
    } else if (c === '}' || c === ']') {
      if (!scopes.length) throw invalid()
      scopes.pop()
    } else if (c === '"') {
      const start = ++i
      while (i < text.length && text[i] !== '"') {
        if (text[i] === '\\') i++
        i++
      }
      if (i >= text.length) throw invalid()
      let pos = i + 1
      while (pos < text.length && ' \n\t\r'.includes(text[pos])) pos++
      if (text[pos] !== ':') continue
      const seen = scopes.at(-1)
      const key = text.slice(start, i)
      if (!seen || seen.size >= 128 || !/^[_a-zA-Z][_a-zA-Z0-9]{0,126}$/.test(key) || seen.has(key))
        throw invalid()
      seen.add(key)
    }
  }
  try {
    return JSON.parse(text)
  } catch {
    throw invalid()
  }
}
