// 私人工程只接受 Studio 写出的已确认事实。报错只给处理建议，不回显文件内容或路径。
export const projectLimit = 16 * 1024 * 1024
export const projectVersion = 'studio-project.v1'
export const projectFilename = 'godyssey-private-project.v1.json'

const messages = {
  format: '工程格式或记录有误，请选择完整的私人工程文件。',
  version: '暂不支持这个工程版本，请用保存它的版本打开。',
  share: '这是脱敏分享文件，无法恢复编辑。请选择私人工程文件。',
  size: '工程文件不能超过 16 MiB。',
  private: '内容中可能含有账号、凭据、网址或本机路径，请移除后再保存或打开。',
  stale: '本页记录或所选文件已变化，请重新核对。',
  sample: '虚构示例只供体验，请先开始自己的报告。',
  empty: '还没有可保存的记录或手记。'
}
export class ProjectError extends Error {
  readonly code: keyof typeof messages
  constructor(code: keyof typeof messages) {
    super(messages[code])
    this.code = code
  }
}
export function check(ok: unknown, code: keyof typeof messages = 'format'): asserts ok {
  if (!ok) throw new ProjectError(code)
}

export function fields(item: unknown, required: readonly string[], optional: readonly string[] = []) {
  check(item && typeof item === 'object' && !Array.isArray(item))
  check(required.every(k => Object.hasOwn(item, k)) &&
    Object.keys(item).every(k => required.includes(k) || optional.includes(k)))
}

export function array(value: unknown, min = 0, max = 200_000) {
  check(Array.isArray(value) && value.length >= min && value.length <= max)
}

export function unique(seen: Set<string>, value: string) {
  check(typeof value === 'string' && !seen.has(value))
  seen.add(value)
}

export function numberIn(value: number, min = 0, max = Number.MAX_SAFE_INTEGER) {
  check(Number.isSafeInteger(value) && value >= min && value <= max)
}

const localPath = /(?:[a-z]:[\\/]|\\\\|(?:^|[\s"'=：])(?:(?:~|\.{1,2})[\\/]|[\\/][^/\\\s]+[\\/])|\/(?:home|users|tmp|private|var|mnt|storage)\/|\.sqlite3\b)/iu
const resource = /(?:(?:https?|steam|ipc):\/\/|file:\/|data:[^\s]*;base64,|blob:)/iu
const account = /(?:^|\D)7656119\d{10}(?!\d)|\b[a-f\d]{32,}\b/iu
const secret = /(?:\b(?:bearer|basic)\s+[\w+/.=-]{10,}|(?:api[_ -]?key|client[_ -]?secret|authorization|session(?:[_ -]?id)?|steamloginsecure|cookies?|npsso|password|token|密钥|密码)["']?\s*[:=：]|-----BEGIN [A-Z ]*PRIVATE KEY-----)/iu
export function projectText(value: string, limit = 200, multiline = false) {
  check(typeof value === 'string' && value.length <= limit * 2 && [...value].length <= limit &&
    (multiline || (!!value && value.trim() === value)) &&
    !/[\p{Cc}\p{Cs}]/u.test(multiline ? value.replace(/[\r\n\t]/g, '') : value))
  check(!localPath.test(value) && !resource.test(value) && !account.test(value) && !secret.test(value), 'private')
}
