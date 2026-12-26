export const STRICT_WEB_CSP: string
export const SECURITY_HEADERS: Readonly<Record<string, string>>
export function parseSingleByteRange(rangeHeader: string | null | undefined, totalSize: number): [number, number] | null

export type AssetsEnv = {
  ASSETS?: {
    fetch: (request: Request) => Promise<Response>
  }
}

declare const worker: {
  fetch: (request: Request, env?: AssetsEnv) => Promise<Response>
}

export default worker
