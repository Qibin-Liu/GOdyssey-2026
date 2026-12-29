// 在纯数据树中读取回顾。原页永远不交给浏览器的 DOM、CSS 引擎或资源加载器。
import { defaultTreeAdapter, parse, type DefaultTreeAdapterTypes as Html } from 'parse5'

export type Element = Html.Element
export type Parent = Html.ParentNode

export const attr = (el: Element, name: string) => el.attrs.find(a => a.name === name && !a.namespace)?.value
const ignore = new Set(['head','script','style','noscript','iframe','object','embed','svg','math','template','form'])
const hidden = (el: Element) => ignore.has(el.tagName) || attr(el, 'hidden') !== undefined ||
  attr(el, 'aria-hidden')?.trim().toLowerCase() === 'true' ||
  /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\s*(?:!\s*important\s*)?(?:;|$)/i.test(attr(el, 'style') ?? '')

export function visiblePage(html: string) {
  const tooLarge = () => { throw new Error('回顾正文结构过大，请核对文件。') }
  // 在建树前限制标签数量。Chrome 单文件正文可以很长，但此处不应含图片附件。
  let tags = 0
  for (let at = html.indexOf('<'); at !== -1; at = html.indexOf('<', at + 1)) {
    if (html[at + 1] !== '/' && ++tags > 100_000) tooLarge()
  }
  let open = 0
  const root = parse(html, {
    treeAdapter: {
      ...defaultTreeAdapter,
      onItemPush() { if (++open > 200) tooLarge() },
      onItemPop() { open-- }
    }
  })
  let nodes = 0
  function keep(parent: Parent, depth: number) {
    if (depth > 200) tooLarge()
    parent.childNodes = parent.childNodes.filter(child => {
      if (++nodes > 300_000) tooLarge()
      if (!('tagName' in child)) return 'value' in child
      if (hidden(child)) return false
      keep(child, depth + 1)
      return true
    })
  }
  keep(root, 0)
  return root
}

export function descendants(parent: Parent, tag: string) {
  const list: Element[] = []
  function visit(node: Parent) {
    for (const child of node.childNodes) if ('tagName' in child) {
      if (child.tagName === tag) list.push(child)
      visit(child)
    }
  }
  visit(parent)
  return list
}

export function texts(parent: Parent) {
  const list: string[] = []
  function visit(node: Parent) {
    for (const child of node.childNodes) {
      if ('value' in child) list.push(child.value)
      else if ('tagName' in child) visit(child)
    }
  }
  visit(parent)
  return list
}
export const leaf = (el: Element) => !el.childNodes.some(child => 'tagName' in child)
export const parentOf = (el: Element) => el.parentNode && 'tagName' in el.parentNode ? el.parentNode : undefined
export function sibling(el: Element, dir: -1 | 1 = 1): Element | undefined {
  const children = parentOf(el)?.childNodes
  if (!children) return
  for (let i = children.indexOf(el) + dir; i >= 0 && i < children.length; i += dir) {
    const child = children[i]
    if ('tagName' in child) return child
  }
}

/*! parse5
Copyright (c) 2013-2019 Ivan Nikulin (ifaaan@gmail.com, https://github.com/inikulin)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
*/
/*! entities
Copyright (c) Felix Böhm
All rights reserved.

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.

Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.

THIS IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS,
EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
*/
