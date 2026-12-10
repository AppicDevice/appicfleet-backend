import { pdf } from '@react-pdf/renderer'
import type { ReactElement } from 'react'

/**
 * Renders a @react-pdf/renderer document tree to a Node Buffer.
 */
export async function renderPdfToBuffer(element: ReactElement): Promise<Buffer> {
  const instance = pdf(element)
  const result = await instance.toBuffer()
  if (Buffer.isBuffer(result)) return result

  const chunks: Buffer[] = []
  for await (const chunk of result as AsyncIterable<Uint8Array | Buffer | string>) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }
  return Buffer.concat(chunks)
}
