export type RgbaColor = { r: number, g: number, b: number, a: number }

export type A11yIssue = {
  code:
    | 'MISSING_ACCESSIBLE_NAME'
    | 'FOCUSABLE_INSIDE_ARIA_HIDDEN'
    | 'POSITIVE_TABINDEX'
    | 'INVALID_ARIA_PRESSED'
    | 'DUPLICATE_ARIA_CURRENT'
    | 'LOW_CONTRAST',
  type: string,
  selector: string,
  message: string,
  text?: string,
  ratio?: number,
  required?: number,
  fg?: string,
  bg?: string,
  tabIndex?: number,
  container?: string,
  count?: number,
  value?: string | null
}

export type A11yAuditOptions = {
  document?: unknown,
  window?: unknown,
  getComputedStyle?: unknown,
  contrastSelectors?: string[] | string,
  minNormalContrast?: number,
  minLargeContrast?: number,
  baseBackground?: string
}

export type A11yAuditReport = {
  ok: boolean,
  checkedControls: number,
  checkedTextNodes: number,
  minContrastRatio: number | null,
  issues: A11yIssue[]
}

export function parseCssColor(str: string): RgbaColor | null
export function compositeOver(fg: string | RgbaColor, bg: string | RgbaColor): RgbaColor
export function relativeLuminance(color: string | RgbaColor): number
export function wcagContrastRatio(fg: string | RgbaColor, bg: string | RgbaColor): number
export function isLargeText(fontSizePx: number | string, fontWeightNum?: number | string): boolean
export function auditDocumentAccessibility(options?: A11yAuditOptions): A11yAuditReport
