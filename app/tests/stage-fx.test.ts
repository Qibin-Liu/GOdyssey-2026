import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { build } from 'esbuild'
import { topics, type TopicStage } from '../src/topics.ts'
import { stageBeats } from '../src/topics/stage-beats.ts'
import type * as StageFxModule from '../src/topics/stage-fx.tsx'

const appRoot = resolve(import.meta.dirname, '..')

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
        Object.defineProperty(this.style, 'setProperty', {
          value: (k, v) => {
            if (v == null || v === '') delete this.style[k]
            else this.style[k] = String(v)
          },
          enumerable: false
        })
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
    // 在同一棵树上更新属性。每次独立序列化会漏掉整幅画被重挂、动画没有重播两类问题。
    export function playSequence(sequence) {
      const prevDoc = globalThis.document
      globalThis.document = miniDoc
      const container = new MiniElement('div')
      container.ownerDocument = miniDoc
      try {
        return sequence.map(props => {
          render(createFxElement(props), container)
          const all = []
          function walk(n) {
            if (n.attributes) all.push(n)
            n.childNodes.forEach(walk)
          }
          walk(container)
          return {
            root: container.firstChild,
            action: all.find(n => n.attributes.has('data-action')),
            stable: all.filter(n => n.localName === 'image' || n.localName === 'defs' ||
              n.attributes.has('data-slot'))
          }
        })
      } finally {
        render(null, container)
        if (prevDoc === undefined) delete globalThis.document
        else globalThis.document = prevDoc
      }
    }
  `
  const bundled = await build({
    stdin: {
      contents: entry,
      resolveDir: appRoot,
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
    playSequence: (sequence: StageFxModule.StageFxProps[]) => Array<{
      root: unknown, action: unknown, stable: unknown[]
    }>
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
const sceneStages = topics.filter(stage => stage.id !== 'ink-rain' && stage.id !== 'twelve-chimes')

test('十个常规月各提供一个 aria-hidden 画内视觉反馈层，十月和十二月专属场景不叠加第二层', async () => {
  const fx = await fxPromise
  assert.equal(topics.length, 12)

  for (const stage of topics) {
    for (const stillSrc of ['./media/sample.webp', undefined]) {
      const activeTree = fx.renderTree(
        fx.createFxElement({ stage, stillSrc, playing: true, step: 2 })
      )
      if (stage.id === 'ink-rain' || stage.id === 'twelve-chimes') {
        assert.deepEqual(activeTree, [], stage.id + ' 使用专属组件，不能叠加旧的圈光')
        assert.deepEqual(fx.renderTree(fx.createFxElement({ stage, stillSrc, playing: false, step: 0 })), [])
        continue
      }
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

  // 01: clipPath + SVG <image> + 原位天空遮罩 + 裂隙走光 + 躺椅票据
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
  assert.deepEqual(stamps.map(s => s.note), ['门闩已扣紧', '窗外雨声未停', '上一份进度已妥善归档'])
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

test('04–09 舞台几何坐标、09 出血同比例缩放与 11 调频指针精度核验', async () => {
  const fx = await fxPromise

  // 04: 相纸柔暖微光框 + 扫光带 + 蓝腕环微光椭圆
  const nodes04 = collectElements(
    fx.renderTree(fx.createFxElement({ stage: topics[3], stillSrc: './media/m04.webp', playing: true, step: 0 }))
  )
  assert.ok(nodes04.some(n => n.type === 'polygon' && String(n.props.class ?? '').includes('stage-fx-m04-frame')))
  assert.ok(nodes04.some(n => n.type === 'rect' && String(n.props.class ?? '').includes('stage-fx-m04-scan')))
  assert.ok(nodes04.some(n => n.type === 'ellipse' && String(n.props.class ?? '').includes('stage-fx-m04-wrist')))

  // 05: 弯道两条胎迹与雪峰日光
  const nodes05 = collectElements(
    fx.renderTree(fx.createFxElement({ stage: topics[4], stillSrc: './media/m05.webp', playing: true, step: 0 }))
  )
  assert.equal(nodes05.filter(n => n.type === 'path').length, 2)
  assert.ok(nodes05.some(n => n.type === 'ellipse' && String(n.props.class ?? '').includes('stage-fx-m05-peak')))

  // 06: 光圈叶片与红窗双筒镜反光
  const nodes06 = collectElements(
    fx.renderTree(fx.createFxElement({ stage: topics[5], stillSrc: './media/m06.webp', playing: true, step: 0 }))
  )
  assert.ok(nodes06.some(n => n.type === 'g' && String(n.props.class ?? '').includes('stage-fx-m06-ring')))
  assert.equal(
    nodes06.filter(n => n.type === 'circle' && n.props.fill === '#ffffff').length,
    2,
    '06 应包含红窗双筒镜两点冷白反光'
  )

  // 07: 三面白帆和船尾浪迹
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
})

test('useId 前缀隔离：十章双实例均只引用本层定义和许可底图', async () => {
  const fx = await fxPromise
  for (const stage of sceneStages) {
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
      if (el.type === 'use') assert.ok(idSet.has(String(el.props.href).slice(1)))
      if (el.type === 'image') assert.match(String(el.props.href), /^\.\/media\/[ab]\.webp$/)
    }
  }
})

test('十章连点、换支和普通重渲染只在新操作时重播，保留画框、遮片、原图与指针', async () => {
  const fx = await fxPromise
  for (const stage of sceneStages) {
    const first = { stage, playing: true, stillSrc: './media/base.webp', strike: 1, step: 0 }
    const next = { ...first, strike: 2 }
    const [initial, layout, repeat, branch, closed] = fx.playSequence([
      first, first, next, { ...next, step: 1 }, { ...next, playing: false }
    ])
    assert.ok(initial.action && initial.root && initial.stable.length, stage.id)
    assert.equal(initial.action, layout.action, stage.id)
    assert.notEqual(initial.action, repeat.action, stage.id)
    assert.notEqual(repeat.action, branch.action, stage.id)
    for (const frame of [layout, repeat, branch]) {
      assert.equal(frame.root, initial.root, stage.id)
      assert.equal(frame.stable.length, initial.stable.length, stage.id)
      frame.stable.forEach((ref, i) => assert.equal(ref, initial.stable[i], stage.id))
    }
    assert.equal(closed.action, undefined, stage.id)
    if (stage.id !== 'one-more-floor') assert.equal(closed.root, null, stage.id)
  }
})

test('五张牌、三台和三行存档各自循环，负数与越界序号不产生空动画', async () => {
  const fx = await fxPromise
  const view = (stage: TopicStage, step: number) => collectElements(fx.renderTree(
    fx.createFxElement({ stage, step, stillSrc: './media/base.webp', playing: true })
  ))
  const cards = ['card-flame', 'card-dagger', 'card-arc', 'card-cross', 'card-slash']
  const panels = ['radio-rotor', 'radio-night', 'radio-wink']
  for (let step = -1; step < 11; step++) {
    const card = (step+5)%5, panel = (step+3)%3
    const hand = view(topics[2], step)
    assert.ok(hand.some(n => n.props['data-card'] === String(card)))
    assert.ok(hand.some(n => n.props.class === cards[card]))
    const radio = view(topics[10], step)
    assert.ok(radio.some(n => n.props['data-panel'] === String(panel)))
    assert.deepEqual(panels.filter(cls => radio.some(n => n.props.class === cls)), [panels[panel]])
    assert.equal(fx.resolveAutoSaveInk(topics[1], step).index, panel)
  }
})

test('声画共用时刻落实到落锤、走纸、显影、三帆船首、五座塔与四层窗的 SVG', async () => {
  const fx = await fxPromise
  const onset = (month: number, cls: string) => collectElements(fx.renderTree(
    fx.createFxElement({ stage: topics[month-1], step: 0, playing: true, stillSrc: './media/base.webp' })
  )).filter(node => node.props.class === cls).map(node =>
    Number.parseFloat((node.props.style as { animationDelay: string }).animationDelay))
  const b = stageBeats
  assert.deepEqual(onset(1, 'stage-fx-m01-balloon'), [b.arcadia.knot])
  assert.equal(onset(1, 'stage-fx-m01-trail')[0], b.arcadia.rift)
  assert.deepEqual(onset(2, 'typing-print'), b.typing.keys)
  assert.deepEqual(onset(2, 'typing-feed'), [b.typing.return])
  assert.deepEqual(onset(4, 'lunar-wash'), [b.lunar.photo])
  assert.deepEqual(onset(5, 'road-sun'), [b.road.snow])
  assert.deepEqual(onset(6, 'stage-fx-m06-ring'), [b.lens.clicks[0]])
  assert.deepEqual(onset(7, 'ship-billow'), b.sail.sails)
  assert.equal(onset(7, 'ship-break')[0], b.sail.bow)
  assert.deepEqual(onset(8, 'tower-light'), b.towers.lights)
  assert.deepEqual(onset(8, 'tower-reply'), [b.towers.reply])
  assert.deepEqual([...new Set(onset(9, 'autumn-light'))], b.autumn.floors)
  assert.deepEqual(onset(11, 'radio-preset'), [b.radio.lock])
})

test('减少动效零动画铁律与净机白名单铁律校验', () => {
  const cssPath = resolve(appRoot, 'src/topics/stage-fx.css')
  const tsxPath = resolve(appRoot, 'src/topics/stage-fx.tsx')
  const testPath = resolve(appRoot, 'tests/stage-fx.test.ts')
  const css = readFileSync(cssPath, 'utf8')
  const tsx = readFileSync(tsxPath, 'utf8')
  const scenes = ['scene-details.tsx', 'scene-expedition.tsx'].map(path =>
    readFileSync(resolve(appRoot, 'src/topics', path), 'utf8')).join('\n')
  assert.doesNotMatch(scenes, /requestAnimationFrame|setTimeout|setInterval|Math\.random|https?:\/\//)
  assert.doesNotMatch(css, /\binfinite\b/)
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
  for (const [label, content] of [['stage-fx.tsx', tsx], ['分月绘制', scenes], ['stage-fx.css', css], ['stage-fx.test.ts', self]] as const) {
    for (const marker of forbidden) {
      assert.equal(
        content.toLowerCase().includes(marker.toLowerCase()),
        false,
        `${label} 命中净机白名单禁词: ${marker}`
      )
    }
  }
})
