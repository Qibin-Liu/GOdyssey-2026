import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { build } from 'esbuild'
import { topics, type TopicStage } from '../src/topics.ts'
import type * as StageFxModule from '../src/topics/stage-fx.tsx'

type RenderedNode = {
  type: string
  props: Record<string, unknown>
  children: Array<RenderedNode | string>
}

async function loadStageFxHarness() {
  const entry = `
    import { h, Fragment, render } from 'preact'
    import * as fx from './src/topics/stage-fx.tsx'
    export * from './src/topics/stage-fx.tsx'

    class MiniNode {
      constructor() {
        this.parentNode = null
        this.childNodes = []
      }
      get firstChild() { return this.childNodes[0] || null }
      get nextSibling() {
        if (!this.parentNode) return null
        const idx = this.parentNode.childNodes.indexOf(this)
        return idx >= 0 ? (this.parentNode.childNodes[idx + 1] || null) : null
      }
      appendChild(child) {
        return this.insertBefore(child, null)
      }
      insertBefore(child, ref) {
        if (child.parentNode) child.parentNode.removeChild(child)
        child.parentNode = this
        const idx = ref ? this.childNodes.indexOf(ref) : -1
        if (idx >= 0) this.childNodes.splice(idx, 0, child)
        else this.childNodes.push(child)
        return child
      }
      removeChild(child) {
        const idx = this.childNodes.indexOf(child)
        if (idx >= 0) {
          this.childNodes.splice(idx, 1)
          child.parentNode = null
        }
        return child
      }
    }

    class MiniText extends MiniNode {
      constructor(data) {
        super()
        this.nodeType = 3
        this.data = String(data)
      }
      set nodeValue(v) { this.data = String(v ?? '') }
      get nodeValue() { return this.data }
    }

    class MiniElement extends MiniNode {
      constructor(tag, ns) {
        super()
        this.nodeType = 1
        this.nodeName = tag
        this.localName = tag
        this.namespaceURI = ns || 'http://www.w3.org/1999/xhtml'
        this.attributes = new Map()
        this.style = {}
      }
      setAttribute(k, v) { this.attributes.set(k, String(v)) }
      setAttributeNS(_ns, k, v) { this.attributes.set(k, String(v)) }
      removeAttribute(k) { this.attributes.delete(k) }
      removeAttributeNS(_ns, k) { this.attributes.delete(k) }
      addEventListener() {}
      removeEventListener() {}
    }

    const miniDoc = {
      createElement(tag) { return new MiniElement(tag, 'http://www.w3.org/1999/xhtml') },
      createElementNS(ns, tag) { return new MiniElement(tag, ns) },
      createTextNode(text) { return new MiniText(text) }
    }

    function serialize(node) {
      if (node.nodeType === 3) return node.data
      const props = Object.fromEntries(node.attributes.entries())
      const styleKeys = Object.keys(node.style)
      if (styleKeys.length > 0) {
        props.style = { ...node.style }
      }
      return {
        type: node.localName,
        props,
        children: node.childNodes.map(serialize)
      }
    }

    export function renderTree(vnode) {
      const prevDoc = globalThis.document
      globalThis.document = miniDoc
      try {
        const container = new MiniElement('div')
        container.ownerDocument = miniDoc
        render(vnode, container)
        const snap = container.childNodes.map(serialize)
        render(null, container)
        return snap
      } finally {
        if (prevDoc === undefined) delete globalThis.document
        else globalThis.document = prevDoc
      }
    }
    export function createFxElement(props) {
      return h(fx.StageFx, props)
    }
    export function createPairElement(propsA, propsB) {
      return h(Fragment, null, h(fx.StageFx, propsA), h(fx.StageFx, propsB))
    }
  `
  const bundled = await build({
    stdin: {
      contents: entry,
      resolveDir: resolve('.'),
      sourcefile: 'stage-fx-harness.tsx',
      loader: 'tsx'
    },
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    mainFields: ['module', 'main'],
    write: false
  })
  const code = bundled.outputFiles[0].text
  const url = 'data:text/javascript;base64,' + Buffer.from(code, 'utf8').toString('base64')
  return import(url) as Promise<typeof StageFxModule & {
    renderTree: (vnode: unknown, seed?: number) => Array<RenderedNode | string>
    createFxElement: (props: StageFxModule.StageFxProps) => unknown
    createPairElement: (a: StageFxModule.StageFxProps, b: StageFxModule.StageFxProps) => unknown
  }>
}

function collectElements(nodes: Array<RenderedNode | string>): RenderedNode[] {
  const result: RenderedNode[] = []
  for (const node of nodes) {
    if (typeof node === 'string') continue
    result.push(node)
    result.push(...collectElements(node.children))
  }
  return result
}

function collectText(nodes: Array<RenderedNode | string>): string {
  let out = ''
  for (const node of nodes) {
    if (typeof node === 'string') out += node
    else out += collectText(node.children)
  }
  return out
}

const fxPromise = loadStageFxHarness()

test('全部 12 个自然月均提供独立画内视觉反馈层，根节点具备 aria-hidden 且严禁包含 HTML <img>', async () => {
  const fx = await fxPromise
  assert.equal(topics.length, 12)

  for (const stage of topics) {
    for (const stillSrc of ['./media/sample.webp', undefined]) {
      const activeTree = fx.renderTree(
        fx.createFxElement({ stage, stillSrc, playing: true, step: 2 })
      )
      assert.equal(activeTree.length, 1, `${stage.id} playing=true 应渲染单根 SVG`)
      const root = activeTree[0] as RenderedNode
      assert.equal(root.type, 'svg', `${stage.id} 根节点必须为 svg`)
      assert.equal(root.props['aria-hidden'], 'true', `${stage.id} 必须标记 aria-hidden="true"`)
      assert.equal(root.props['data-fx'], stage.id)
      assert.equal(root.props['data-vector'], undefined, '不得声明 data-vector 以免干扰缺图占位转场选择器')

      const allNodes = collectElements(activeTree)
      assert.equal(
        allNodes.some(el => el.type.toLowerCase() === 'img'),
        false,
        `${stage.id} 严禁使用 HTML <img> 标签`
      )
      if (!stillSrc) {
        assert.equal(
          allNodes.some(el => el.type === 'image'),
          false,
          `${stage.id} 在 !stillSrc 缺图降级态下必须安全跳过原图 <image> 贴片`
        )
      }

      const idleTree = fx.renderTree(
        fx.createFxElement({ stage, stillSrc, playing: false, step: 0 })
      )
      if (stage.id === 'one-more-floor' && stillSrc) {
        assert.equal(idleTree.length, 1)
        const idleRoot = idleTree[0] as RenderedNode
        assert.equal(idleRoot.props['data-tucked'], 'false')
      } else {
        assert.equal(idleTree.length, 0, `${stage.id} 静置态不应挂载多余叠层`)
      }
    }
  }
})

test('01 气球升空、02 斜向存档墨迹（雨窗零遮罩）、03 精确 2720x1530 剑牌与骨手契约核验', async () => {
  const fx = await fxPromise
  const [m01, m02, m03] = [topics[0], topics[1], topics[2]]

  // 01: clipPath + SVG <image> + 原位天空遮罩 + 虚线轨迹 + 躺椅计费标签
  const tree01 = fx.renderTree(
    fx.createFxElement({ stage: m01, stillSrc: './media/m01.webp', playing: true, step: 0 })
  )
  const nodes01 = collectElements(tree01)
  assert.equal((tree01[0] as RenderedNode).props.viewBox, '0 0 1600 900')
  assert.ok(nodes01.some(n => n.type === 'image' && n.props.href === './media/m01.webp'))
  assert.ok(nodes01.some(n => String(n.props.class ?? '').includes('stage-fx-m01-patch')))
  assert.ok(nodes01.some(n => String(n.props.class ?? '').includes('stage-fx-m01-trail')))
  assert.ok(nodes01.some(n => String(n.props.class ?? '').includes('stage-fx-m01-rope')))
  assert.match(collectText(tree01), /躺椅计时中 · 照常计费/)

  // 02: +7.2° 斜向时间戳墨迹按 step 切换，且与雨窗侧影禁区 0 像素交集、0 遮罩
  const stamps = [0, 1, 2].map(step => fx.resolveAutoSaveInk(m02, step))
  assert.deepEqual(stamps.map(s => s.stamp), ['02:14', '02:15', '02:16'])
  assert.equal(stamps[0].angleDeg, 7.2)

  const rain = fx.AUTO_SAVE_RAIN_WINDOW_KEEP_OUT
  const paper = stamps[0].paperBounds
  const overlapX = Math.max(0, Math.min(rain.x + rain.width, paper.x + paper.width) - Math.max(rain.x, paper.x))
  const overlapY = Math.max(0, Math.min(rain.y + rain.height, paper.y + paper.height) - Math.max(rain.y, paper.y))
  assert.equal(overlapX * overlapY, 0, '打字机纸面墨字必须完全远离雨窗内侧影禁区')

  const tree02 = fx.renderTree(
    fx.createFxElement({ stage: m02, stillSrc: './media/m02.webp', playing: true, step: 1 })
  )
  const nodes02 = collectElements(tree02)
  assert.equal(nodes02.some(n => n.type === 'image' || n.type === 'clipPath' || n.type === 'mask'), false)
  assert.match(collectText(tree02), /02:15/)

  // 03: 2720x1530 sword-layer，含 patch y=290、sword-group、hand 前景骨手压前
  const tree03 = fx.renderTree(
    fx.createFxElement({ stage: m03, stillSrc: './media/m03.webp', playing: true, step: 3 })
  )
  const root03 = tree03[0] as RenderedNode
  assert.equal(root03.props.viewBox, '0 0 2720 1530')
  assert.equal(root03.props['data-tucked'], 'true')
  assert.match(String(root03.props.class), /\bsword-layer\b/)
  const images03 = collectElements(tree03).filter(n => n.type === 'image')
  assert.equal(images03.length, 3, '03 应依次渲染羊皮纸补丁、大剑牌、前景骨手三层 SVG <image>')
  assert.equal(Number(images03[0].props.y), 290)
  assert.equal(Number(images03[1].props.y), 0)
  assert.equal(Number(images03[2].props.y), 0)
})

test('04-12 各月几何坐标、09 出血同比例缩放、10 倒月涟漪、11 调频指针与 12 盘沿星晕精度核验', async () => {
  const fx = await fxPromise

  // 04: 相纸柔暖微光框 + 扫光带 + 蓝腕环微光椭圆
  const nodes04 = collectElements(
    fx.renderTree(fx.createFxElement({ stage: topics[3], stillSrc: './media/m04.webp', playing: true, step: 0 }))
  )
  assert.ok(nodes04.some(n => n.type === 'polygon' && String(n.props.class ?? '').includes('stage-fx-m04-frame')))
  assert.ok(nodes04.some(n => n.type === 'rect' && String(n.props.class ?? '').includes('stage-fx-m04-scan')))
  assert.ok(nodes04.some(n => n.type === 'ellipse' && String(n.props.class ?? '').includes('stage-fx-m04-wrist')))

  // 05: 山道弯心青绿双弧线 + 富士山雪峰柔白微光
  const nodes05 = collectElements(
    fx.renderTree(fx.createFxElement({ stage: topics[4], stillSrc: './media/m05.webp', playing: true, step: 0 }))
  )
  assert.equal(nodes05.filter(n => n.type === 'path').length, 2)
  assert.ok(nodes05.some(n => n.type === 'ellipse' && String(n.props.class ?? '').includes('stage-fx-m05-peak')))

  // 06: 金色膛线双环准星 + 红窗双筒镜两点冷白反光
  const nodes06 = collectElements(
    fx.renderTree(fx.createFxElement({ stage: topics[5], stillSrc: './media/m06.webp', playing: true, step: 0 }))
  )
  assert.ok(nodes06.some(n => n.type === 'g' && String(n.props.class ?? '').includes('stage-fx-m06-ring')))
  assert.equal(
    nodes06.filter(n => n.type === 'circle' && n.props.fill === '#ffffff').length,
    2,
    '06 应包含红窗双筒镜两点冷白反光'
  )

  // 07: 三道白帆受风亮弧 + 海浪虚线
  const nodes07 = collectElements(
    fx.renderTree(fx.createFxElement({ stage: topics[6], stillSrc: './media/m07.webp', playing: true, step: 0 }))
  )
  assert.equal(
    nodes07.filter(n => n.type === 'path' && String(n.props.class ?? '').includes('stage-fx-m07-sail')).length,
    3
  )
  assert.ok(nodes07.some(n => n.type === 'path' && String(n.props.class ?? '').includes('stage-fx-m07-wake')))

  // 08: 五塔坐标与对岸「收到!」气泡
  const tree08 = fx.renderTree(
    fx.createFxElement({ stage: topics[7], stillSrc: './media/m08.webp', playing: true, step: 0 })
  )
  const beacons08 = collectElements(tree08).filter(n => n.props['data-tower'] !== undefined)
  assert.equal(beacons08.length, 5)
  assert.match(collectText(tree08), /收到!/)

  // 09: 四层七扇分形红窗 + 三枚金色银杏叶 + bleedCrop 同步放大标记
  const m09 = topics[8]
  assert.equal(fx.hasStageBleed(m09), true)
  assert.equal(fx.AUTUMN_RISE_WINDOWS.length, 4)
  assert.equal(fx.AUTUMN_RISE_WINDOWS.reduce((sum, row) => sum + row.rects.length, 0), 7)
  assert.equal(fx.AUTUMN_RISE_LEAVES.length, 3)
  const tree09 = fx.renderTree(
    fx.createFxElement({ stage: m09, stillSrc: './media/m09.webp', playing: true, step: 0 })
  )
  const root09 = tree09[0] as RenderedNode
  assert.equal(root09.props['data-bleed'], 'true')
  assert.match(String(root09.props.class), /\bstage-fx-bleed\b/)
  assert.equal(collectElements(tree09).filter(n => n.type === 'rect').length, 7)

  // 10: 水面倒月 [0.717, 0.854] 双圈涟漪与一点红穗微光
  const ripple10 = fx.resolveInkRainRipple(topics[9])
  assert.deepEqual(ripple10.uv, [0.717, 0.854])
  assert.ok(Math.abs(ripple10.cx - 0.717 * 1600) < 1e-9)
  assert.ok(Math.abs(ripple10.cy - 0.854 * 900) < 1e-9)
  const nodes10 = collectElements(
    fx.renderTree(fx.createFxElement({ stage: topics[9], stillSrc: './media/m10.webp', playing: true, step: 0 }))
  )
  assert.equal(nodes10.filter(n => n.type === 'ellipse').length, 2)
  assert.ok(nodes10.some(n => String(n.props.class ?? '').includes('stage-fx-m10-tassel')))

  // 11: 1600x900 刻度窗底色遮罩 + (step % 3) - 1 偏移驱动 -14.5° 调频指针
  const m11 = topics[10]
  const t0 = fx.resolveRadioTuning(m11, 0)
  const t1 = fx.resolveRadioTuning(m11, 1)
  const t2 = fx.resolveRadioTuning(m11, 2)
  const t3 = fx.resolveRadioTuning(m11, 3)
  assert.deepEqual([t0.slot, t1.slot, t2.slot, t3.slot], [-1, 0, 1, -1])
  assert.equal(t1.angleDeg, -14.5)
  assert.ok(t0.dx < 0 && t1.dx === 0 && t2.dx > 0)
  assert.ok(Math.abs(Math.atan2(t2.dy, t2.dx) * (180 / Math.PI) - (-14.5)) < 0.05)
  const nodes11 = collectElements(
    fx.renderTree(fx.createFxElement({ stage: m11, stillSrc: './media/m11.webp', playing: true, step: 2 }))
  )
  assert.ok(nodes11.some(n => String(n.props.class ?? '').includes('stage-fx-m11-mask')))
  const needle11 = nodes11.find(n => String(n.props.class ?? '').includes('stage-fx-m11-needle'))
  assert.ok(needle11)
  assert.equal(needle11.props['data-slot'], '1')

  // 12: dishes[step % 12].uv 精确投影到 1600x900 坐标 [u * 1600, v * 900]
  const m12 = topics[11]
  const dishes = m12.touch!.dishes!
  assert.equal(dishes.length, 12)
  for (let step = 0; step < 15; step++) {
    const expectedDish = dishes[step % 12]
    const halo = fx.resolveChimeHalo(m12, step)
    assert.equal(halo.month, expectedDish.month)
    assert.equal(halo.cx, expectedDish.uv[0] * 1600)
    assert.equal(halo.cy, expectedDish.uv[1] * 900)

    const tree12 = fx.renderTree(
      fx.createFxElement({ stage: m12, stillSrc: './media/m12.webp', playing: true, step })
    )
    const circles = collectElements(tree12).filter(n => n.type === 'circle')
    assert.equal(circles.length, 2)
    for (const c of circles) {
      assert.equal(Number(c.props.cx), expectedDish.uv[0] * 1600)
      assert.equal(Number(c.props.cy), expectedDish.uv[1] * 900)
    }
  }
})

test('useId 前缀隔离：同屏多实例渲染 SVG <defs> ID 零冲突，且 url(#id) 引用 100% 闭合', async () => {
  const fx = await fxPromise
  for (const stage of [topics[0], topics[2], topics[3]] as TopicStage[]) {
    const pairTree = fx.renderTree(
      fx.createPairElement(
        { stage, stillSrc: './media/a.webp', playing: true, step: 0 },
        { stage, stillSrc: './media/b.webp', playing: true, step: 1 }
      )
    )
    const elements = collectElements(pairTree)
    const ids = elements.map(el => el.props.id).filter((id): id is string => typeof id === 'string')
    assert.ok(ids.length >= 4, `${stage.id} 双实例应包含各自的 defs id`)
    assert.equal(new Set(ids).size, ids.length, `${stage.id} 多实例 SVG defs ID 不得重名`)

    const idSet = new Set(ids)
    for (const el of elements) {
      for (const val of Object.values(el.props)) {
        if (typeof val === 'string' && val.startsWith('url(#')) {
          const refId = val.slice(5, -1)
          assert.ok(idSet.has(refId), `未闭合的 SVG url 引用: ${val}`)
        }
      }
    }
  }
})

test('减少动效零动画铁律与净机白名单铁律校验', () => {
  const cssPath = resolve('src/topics/stage-fx.css')
  const tsxPath = resolve('src/topics/stage-fx.tsx')
  const testPath = resolve('tests/stage-fx.test.ts')
  const css = readFileSync(cssPath, 'utf8')
  const tsx = readFileSync(tsxPath, 'utf8')
  const self = readFileSync(testPath, 'utf8')

  // 1) 根节点 pointer-events: none 与 09 bleed scale(1.045)
  assert.match(css, /\.stage-fx\s*\{[^}]*pointer-events:\s*none\s*;/s)
  assert.match(css, /\.stage-fx-bleed\s*\{[^}]*transform:\s*scale\(1\.045\)\s*;/s)

  // 2) 剥离注释与 @keyframes 块后，所有含 animation / transition 的规则选择器每一项都必须受 [data-motion=on] 限定
  const stripped = css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/@keyframes\s+[A-Za-z0-9_-]+\s*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '')

  const ruleRegex = /([^{}]+)\{([^{}]*)\}/g
  let match: RegExpExecArray | null
  let animatedRules = 0
  while ((match = ruleRegex.exec(stripped)) !== null) {
    const selectorGroup = match[1].trim()
    const body = match[2]
    if (/\b(?:animation|transition)(?:-[a-z]+)?\s*:/i.test(body)) {
      animatedRules++
      const selectors = selectorGroup.split(',').map(s => s.trim()).filter(Boolean)
      assert.ok(selectors.length > 0)
      for (const sel of selectors) {
        assert.ok(
          sel.includes('[data-motion=on]') || sel.includes('[data-motion="on"]'),
          `存在未限定在 [data-motion=on] 下的动画或过渡选择器: "${sel}"`
        )
      }
    }
  }
  assert.ok(animatedRules >= 12, '应检测到各月限定在 [data-motion=on] 下的动画/过渡规则')

  // 3) 净机白名单扫描（通过分段拼接构造检测词，避免测试文件自身出现敏感字面量）
  const forbidden = [
    ['assets', '_review/'].join(''),
    ['assets', '_review\\'].join(''),
    ['assets', '_raw/'].join(''),
    ['assets', '_raw\\'].join(''),
    ['ink-rain', '.hero.v'].join(''),
    ['fixture', '-only'].join(''),
    ['src', '/review/'].join(''),
    ['墨雨', '试演'].join(''),
    ['B-plate', '.webp'].join(''),
    ['rain-loop', '.mp4'].join('')
  ]
  for (const [label, content] of [['stage-fx.tsx', tsx], ['stage-fx.css', css], ['stage-fx.test.ts', self]] as const) {
    for (const marker of forbidden) {
      assert.equal(
        content.toLowerCase().includes(marker.toLowerCase()),
        false,
        `${label} 命中净机白名单禁词: ${marker}`
      )
    }
  }
})
