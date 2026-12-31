import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import type { StageDish } from '../src/topics.ts'
import type * as MidnightModule from '../src/topics/midnight.tsx'

// 在内存中运行正式组件的 Preact 差异更新，核对重敲时哪些节点真正重建。
export class Element {
  nodeType = 1
  dataset: Record<string,string> = {}
  localName: string
  parentNode?: Element
  namespaceURI: string
  childNodes: Element[] = []
  attrs = new Map<string,string>()
  style: Record<string,unknown> = {
    setProperty: (key:string,value:string) => { this.style[key]=value }
  }
  constructor(ns: string, name: string) { this.namespaceURI=ns; this.localName=name }
  get firstChild() { return this.childNodes[0] }
  get nextSibling(): Element | undefined {
    const children=this.parentNode?.childNodes
    return children && children[children.indexOf(this)+1]
  }
  insertBefore(item: Element, before?: Element) {
    item.parentNode?.removeChild(item)
    item.parentNode=this
    this.childNodes.splice(before ? this.childNodes.indexOf(before) : this.childNodes.length,0,item)
    return item
  }
  appendChild(item: Element) { return this.insertBefore(item) }
  removeChild(item: Element) {
    this.childNodes.splice(this.childNodes.indexOf(item),1)
    item.parentNode=undefined
  }
  setAttribute(key:string,value:string) { this.attrs.set(key,String(value)) }
  removeAttribute(key:string) { this.attrs.delete(key) }
  all(): Element[] { return [this,...this.childNodes.flatMap(node=>node.all())] }
  byClass(name:string) { return this.all().filter(el=>el.attrs.get('class')?.split(' ').includes(name)) }
}

export async function stageArt() {
  const result = await build({
    stdin: {
      contents: `import { h, render } from 'preact'
        import { Midnight } from '../src/topics/midnight.tsx'
        import { Duel } from '../src/topics/duel.tsx'
        export { chimeAt } from '../src/topics/midnight.tsx'
        export const plate = (root, active, strike, motion) => render(h(Midnight,{active,strike,motion}),root)
        export const duel = (root, active, strike, motion, clock) => render(h(Duel,{active,strike,motion,clock}),root)
        export const close = root => render(null,root)`,
      resolveDir: fileURLToPath(new URL('.',import.meta.url)),
      loader:'tsx'
    },
    bundle:true,write:false,format:'esm',platform:'neutral',mainFields:['module','main'],
    jsx:'automatic',jsxImportSource:'preact'
  })
  return import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].contents).toString('base64')) as Promise<{
    plate(root:Element, active:StageDish|undefined, strike:number, motion:boolean): void
    duel(root:Element, active:boolean, strike:number, motion:boolean, clock?:()=>number|undefined):void
    close(root:Element):void
    chimeAt:typeof MidnightModule.chimeAt
  }>
}
