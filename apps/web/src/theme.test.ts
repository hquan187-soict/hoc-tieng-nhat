import { expect, test } from 'vitest'
import css from './app.css?raw'

function color(name: string, side: 0 | 1) {
  const value = css.match(new RegExp(`\\s${name}:\\s*([^;]+);`))?.[1] ?? ''
  const all = value.match(/#[0-9a-f]{6}/g) ?? []
  const hex = all[side] ?? all[0]
  if (!hex) throw new Error('No colour for ' + name)
  return hex
}

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const part = parseInt(hex.slice(at, at + 2), 16) / 255
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

test.each([['--text', '--canvas'], ['--text', '--surface'], ['--muted', '--canvas'], ['--muted', '--surface'],
  ['--text', '--wash'], ['--muted', '--wash'], ['--on-action', '--action'],
  ['--on-line', '--n5'], ['--on-line', '--n4'], ['--on-line', '--n3'],
  ['--n5-text', '--n5-tint'], ['--n4-text', '--n4-tint'], ['--n3-text', '--n3-tint'],
])('%s on %s is readable', (text, ground) => {
  for (const side of [0, 1] as const) {
    const [low, high] = [luminance(color(text, side)), luminance(color(ground, side))].sort((a, b) => a - b)
    expect((high + 0.05) / (low + 0.05)).toBeGreaterThanOrEqual(4.5)
  }
})

test('interface sources contain no emoji', () => {
  const sources = import.meta.glob<string>('./*.tsx', { query: '?raw', import: 'default', eager: true })
  expect(Object.keys(sources).length).toBeGreaterThan(20)
  const found = Object.entries(sources).filter(([, source]) => /\p{Extended_Pictographic}/u.test(source)).map(([file]) => file)
  expect(found).toEqual([])
})
