import { readFileSync } from 'fs'
import { join } from 'path'
import { expect, it } from 'bun:test'

const css = readFileSync(join(__dirname, 'tokens.css'), 'utf8')
const ladder = ['2xs', 'xs', 'sm', 'md', 'lg', 'xl', '2xl', '3xl', '4xl', '5xl', '6xl']

function sizes(body: string) {
  const vars = new Map([...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(m => [m[1], m[2].trim()]))
  const px = (name: string): number => {
    const v = vars.get(name)!
    const ref = v.match(/^var\(--([\w-]+)\)$/)
    return ref ? px(ref[1]) : parseFloat(v)
  }
  return { vars, px }
}

it('keeps the coarse-pointer font ladder monotonic', () => {
  const root = css.match(/:root\s*\{([\s\S]*?)\n\}/)![1]
  const coarse = css.match(/@media \(pointer: coarse\)\s*\{\s*:root\s*\{([^}]*)\}/)![1]
  const { px } = sizes(root + coarse)
  const values = ladder.map(step => px(`fs-${step}`))
  expect(values.slice(0, 7)).toEqual([11, 12, 12, 14, 15, 16, 16])
  values.slice(1).forEach((v, i) => expect(v).toBeGreaterThanOrEqual(values[i]))
})
