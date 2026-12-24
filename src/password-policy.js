import policy from './password-policy.json' with { type: 'json' }

// Used only when choosing a password. The comparison copy is never used as key material.
const exact = new Set(policy.exact)
export function requireNewPassword(value) {
  const points = Array.from(value)
  if (points.length < 15) throw Error('Use a password of at least 15 characters.')
  const comparison = value.toLowerCase()
  if (
    points.every((point) => point === points[0]) ||
    exact.has(comparison) ||
    policy.sequences.some((unit) =>
      unit.repeat(Math.ceil(comparison.length / unit.length)).startsWith(comparison),
    )
  )
    throw Error('This password is too common. Choose a different passphrase or use a password manager.')
}
