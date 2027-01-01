import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** Bundled under backend/assets so production dist/ can still find it (tsc does not copy PNGs). */
function resolvePaidStampPath(): string | undefined {
  const moduleDir = path.dirname(fileURLToPath(import.meta.url))
  const candidates = [
    path.resolve(moduleDir, '../../../assets/paid.png'),
    path.join(process.cwd(), 'assets', 'paid.png'),
    path.join(process.cwd(), 'backend', 'assets', 'paid.png'),
    path.resolve(moduleDir, '../../assets/paid.png'),
    path.join(process.cwd(), 'src', 'assets', 'paid.png'),
  ]
  return candidates.find((candidate) => {
    try {
      return fs.existsSync(candidate)
    } catch {
      return false
    }
  })
}

const paidStampPath = resolvePaidStampPath()

export const paidStampSrc = paidStampPath
  ? `data:image/png;base64,${fs.readFileSync(paidStampPath).toString('base64')}`
  : undefined

if (!paidStampSrc) {
  console.warn(
    '[receipt-pdf] paid.png not found; receipt PDF will render without the paid stamp. Ship backend/assets/paid.png with the deploy.',
  )
}
