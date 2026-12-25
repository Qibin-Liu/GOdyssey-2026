import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import vm from 'node:vm'
import {
  auditDocumentAccessibility,
  compositeOver,
  isLargeText,
  parseCssColor,
  relativeLuminance,
  wcagContrastRatio,
  type A11yAuditOptions,
  type A11yAuditReport
} from '../scripts/a11y-dom-auditor.mjs'

type MockNodeSpec = string | {
  tag?: string,
  attrs?: Record<string, string | number | null | undefined>,
  style?: Record<string, string>,
  text?: string,
  open?: boolean,
  disabled?: boolean,
  hidden?: boolean,
  inert?: boolean,
  tabIndex?: number,
  children?: MockNodeSpec[],
  body?: Record<string, unknown>,
  htmlStyle?: Record<string, string>
}

function createMockDom(rootSpec: Exclude<MockNodeSpec, string>, { paperColor = null as string | null } = {}) {
  const allElements: Array<Record<string, unknown>> = []

  function buildNode(spec: MockNodeSpec, parent: Record<string, unknown> | null = null): Record<string, unknown> {
    if (typeof spec === 'string') {
      return {
        nodeType: 3,
        nodeValue: spec,
        textContent: spec,
        parentNode: parent,
        parentElement: parent && parent.nodeType === 1 ? parent : null
      }
    }

    const attrs: Record<string, string> = {}
    if (spec.attrs) {
      for (const [k, v] of Object.entries(spec.attrs)) {
        if (v !== null && v !== undefined) attrs[k] = String(v)
      }
    }

    const styleMap: Record<string, string> = { ...(spec.style || {}) }
    const childNodes: Array<Record<string, unknown>> = []
    const children: Array<Record<string, unknown>> = []

    const el: Record<string, unknown> = {
      nodeType: 1,
      tagName: String(spec.tag || 'div').toUpperCase(),
      attributes: attrs,
      parentNode: parent,
      parentElement: parent && parent.nodeType === 1 ? parent : null,
      childNodes,
      children,
      style: styleMap,
      computedStyle: {
        ...styleMap,
        getPropertyValue(prop: string) {
          if (Object.prototype.hasOwnProperty.call(styleMap, prop)) return String(styleMap[prop])
          const camel = prop.replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase())
          if (Object.prototype.hasOwnProperty.call(styleMap, camel)) return String(styleMap[camel])
          return ''
        }
      },
      getAttribute(name: string) {
        return Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name]! : null
      },
      hasAttribute(name: string) {
        return Object.prototype.hasOwnProperty.call(attrs, name)
      },
      get id() {
        return attrs.id || ''
      },
      get className() {
        return attrs.class || ''
      },
      get open() {
        return spec.open === true || Object.prototype.hasOwnProperty.call(attrs, 'open')
      },
      get disabled() {
        return spec.disabled === true || Object.prototype.hasOwnProperty.call(attrs, 'disabled')
      },
      get hidden() {
        return spec.hidden === true || Object.prototype.hasOwnProperty.call(attrs, 'hidden')
      },
      get inert() {
        return spec.inert === true || Object.prototype.hasOwnProperty.call(attrs, 'inert')
      },
      get tabIndex() {
        if (typeof spec.tabIndex === 'number') return spec.tabIndex
        if (Object.prototype.hasOwnProperty.call(attrs, 'tabindex')) {
          const parsed = Number.parseInt(attrs.tabindex!, 10)
          if (!Number.isNaN(parsed)) return parsed
        }
        const t = String(spec.tag || 'div').toLowerCase()
        if (t === 'button' || t === 'input' || t === 'select' || t === 'textarea') return 0
        if (t === 'a' && Object.prototype.hasOwnProperty.call(attrs, 'href')) return 0
        return -1
      },
      get textContent() {
        if (typeof spec.text === 'string' && childNodes.length === 0) return spec.text
        return childNodes.map(c => String(c.textContent || '')).join('')
      }
    }

    allElements.push(el)

    if (typeof spec.text === 'string' && (!spec.children || spec.children.length === 0)) {
      childNodes.push(buildNode(spec.text, el))
    }

    if (Array.isArray(spec.children)) {
      for (const childSpec of spec.children) {
        const child = buildNode(childSpec, el)
        childNodes.push(child)
        if (child.nodeType === 1) children.push(child)
      }
    }

    return el
  }

  const body = buildNode({ tag: 'body', ...(rootSpec.body || rootSpec) }, null)
  const htmlStyle: Record<string, string> = {
    ...(rootSpec.htmlStyle || {}),
    ...(paperColor ? { '--paper': paperColor } : {})
  }
  const documentElement: Record<string, unknown> = {
    nodeType: 1,
    tagName: 'HTML',
    attributes: {},
    parentNode: null,
    parentElement: null,
    childNodes: [body],
    children: [body],
    style: htmlStyle,
    computedStyle: {
      ...htmlStyle,
      getPropertyValue(prop: string) {
        if (Object.prototype.hasOwnProperty.call(htmlStyle, prop)) return String(htmlStyle[prop])
        const camel = prop.replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase())
        if (Object.prototype.hasOwnProperty.call(htmlStyle, camel)) return String(htmlStyle[camel])
        return ''
      }
    },
    getAttribute: () => null,
    hasAttribute: () => false,
    id: '',
    className: '',
    tabIndex: -1,
    textContent: body.textContent
  }
  body.parentNode = documentElement
  body.parentElement = documentElement

  const doc: Record<string, unknown> = {
    nodeType: 9,
    documentElement,
    body,
    getElementById(id: string) {
      return allElements.find(el => el.id === id) || null
    }
  }
  documentElement.parentNode = doc

  const getComputedStyle = (el: Record<string, unknown>) =>
    (el && el.computedStyle ? el.computedStyle : { getPropertyValue: () => '' })
  const win = { document: doc, getComputedStyle }
  doc.defaultView = win

  return { document: doc, window: win, getComputedStyle }
}

function runSerializedAuditInCleanVm(
  mockEnv: ReturnType<typeof createMockDom>,
  options: A11yAuditOptions = {}
): A11yAuditReport {
  const fnSource = auditDocumentAccessibility.toString()
  const sandbox = {
    document: mockEnv.document,
    window: mockEnv.window,
    getComputedStyle: mockEnv.getComputedStyle,
    __options: options
  }
  const context = vm.createContext(sandbox)
  const script = `
    const fn = new Function('return (' + ${JSON.stringify(fnSource)} + ')')();
    JSON.stringify(fn(__options));
  `
  return JSON.parse(vm.runInContext(script, context) as string) as A11yAuditReport
}

describe('a11y-dom-auditor · Pure Color & WCAG 2.2 Contrast Math', () => {
  it('parses CSS color formats and computes exact WCAG 2.2 contrast ratios', () => {
    assert.deepEqual(parseCssColor('#000'), { r: 0, g: 0, b: 0, a: 1 })
    assert.deepEqual(parseCssColor('#fff'), { r: 255, g: 255, b: 255, a: 1 })
    assert.deepEqual(parseCssColor('#ae3d0f'), { r: 174, g: 61, b: 15, a: 1 })
    assert.deepEqual(parseCssColor('rgb(10 20 30 / 0.25)'), { r: 10, g: 20, b: 30, a: 0.25 })

    assert.equal(relativeLuminance({ r: 0, g: 0, b: 0, a: 1 }), 0)
    assert.ok(Math.abs(wcagContrastRatio('#000', '#fff') - 21) < 1e-6)
    assert.ok(wcagContrastRatio('#ae3d0f', '#c7ecef') > 4.5)
    assert.ok(wcagContrastRatio('#535d47', '#f2e6cf') > 5.0)

    const overWhite = compositeOver('rgba(0, 0, 0, 0.5)', '#ffffff')
    assert.ok(Math.abs(overWhite.r - 127.5) < 1e-6)
    assert.equal(isLargeText(24, 400), true)
    assert.equal(isLargeText(18.66, 700), true)
    assert.equal(isLargeText(18.66, 600), false)
  })
})

describe('a11y-dom-auditor · Closure-Free VM Serialization & DOM Rules', () => {
  it('passes valid documents and scopes checks to topmost <dialog open>', () => {
    const env = createMockDom(
      {
        children: [
          { tag: 'button', attrs: { id: 'bg-nameless' } },
          {
            tag: 'dialog',
            attrs: { id: 'top-dialog', open: '' },
            style: { zIndex: '20', backgroundColor: '#ffffff' },
            children: [
              { tag: 'h2', text: '核对平台预览差异', style: { color: '#111111', fontSize: '24px', fontWeight: '700' } },
              { tag: 'button', attrs: { id: 'confirm-btn' }, text: '确认写入本机档案' }
            ]
          }
        ]
      },
      { paperColor: '#091318' }
    )

    const report = runSerializedAuditInCleanVm(env)
    assert.equal(report.ok, true)
    assert.equal(report.checkedControls, 1)
    assert.ok((report.minContrastRatio ?? 0) > 15)
  })

  it('flags MISSING_ACCESSIBLE_NAME, FOCUSABLE_INSIDE_ARIA_HIDDEN, POSITIVE_TABINDEX, and LOW_CONTRAST', () => {
    const env = createMockDom(
      {
        children: [
          { tag: 'button', attrs: { id: 'icon-only' }, children: [{ tag: 'span', attrs: { 'aria-hidden': 'true' }, text: '★' }] },
          { tag: 'div', attrs: { 'aria-hidden': 'true' }, children: [{ tag: 'button', attrs: { id: 'trap-btn' }, text: 'Trapped' }] },
          { tag: 'button', attrs: { id: 'pos-tab', tabindex: '3' }, text: 'Bad Tab' },
          { tag: 'p', attrs: { class: 'story' }, text: 'Low contrast copy', style: { color: '#223038', fontSize: '15px' } }
        ]
      },
      { paperColor: '#091318' }
    )

    const report = runSerializedAuditInCleanVm(env)
    assert.equal(report.ok, false)
    const codes = new Set(report.issues.map(i => i.code))
    assert.ok(codes.has('MISSING_ACCESSIBLE_NAME'))
    assert.ok(codes.has('FOCUSABLE_INSIDE_ARIA_HIDDEN'))
    assert.ok(codes.has('POSITIVE_TABINDEX'))
    assert.ok(codes.has('LOW_CONTRAST'))
  })
})
