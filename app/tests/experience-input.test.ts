import test from 'node:test'
import assert from 'node:assert/strict'
import { attachHold } from '../src/experience/input.ts'

function fixture() {
  const view = new EventTarget()
  const document = Object.assign(new EventTarget(), { hidden: false, defaultView: view })
  const captured = new Set<number>()
  const button = Object.assign(new EventTarget(), {
    ownerDocument: document, disabled: false,
    focus() {},
    setPointerCapture(id: number) { captured.add(id) },
    hasPointerCapture(id: number) { return captured.has(id) },
    releasePointerCapture(id: number) { captured.delete(id) }
  })
  const events: string[] = []
  const detach = attachHold(button as unknown as HTMLButtonElement, {
    press: () => events.push('press'),
    release: () => events.push('release'),
    cancel: () => events.push('cancel')
  })
  function send(type: string, detail: object = {}, target: EventTarget = button) {
    const event = Object.assign(new Event(type, { cancelable: true }), {
      pointerId: 8, isPrimary: true, button: 0, detail: 0, ...detail
    })
    target.dispatchEvent(event)
    return event.defaultPrevented
  }
  return { button, view, document, events, captured, send, detach }
}

test('长按只接受首个主指针，移出后抬起仅结算一次', () => {
  const { send, view, captured, events } = fixture()
  send('pointerdown', { isPrimary: false })
  send('pointerdown', { button: 2 })
  assert.deepEqual(events, [])
  assert.ok(send('pointerdown'))
  assert.ok(captured.has(8))
  assert.equal(send('touchmove', { touches: [{}] }), true)
  assert.equal(send('touchmove', { touches: [{}, {}] }), false)
  send('pointerdown', { pointerId: 9 })
  send('pointercancel', { pointerId: 9 })
  send('keydown', { key: ' ' })
  send('keyup', { key: ' ' })
  assert.deepEqual(events, ['press'])
  send('pointerup', {}, view)
  assert.equal(captured.size, 0)
  assert.equal(send('touchmove', { touches: [{}] }), false)
  send('lostpointercapture')
  send('pointerup')
  send('click', { detail: 1 })
  assert.deepEqual(events, ['press', 'release'])
})

test('空格和 Enter 抑制重复及默认 click，单独辅助点击仍可触发', async () => {
  for (const key of [' ', 'Enter']) {
    const { send, events } = fixture()
    assert.ok(send('keydown', { key }))
    assert.ok(send('keydown', { key, repeat: true }))
    send('click')
    send('keyup', { key: key === 'Enter' ? ' ' : 'Enter' })
    assert.deepEqual(events, ['press'])
    assert.ok(send('keyup', { key }))
    send('click')
    assert.deepEqual(events, ['press', 'release'])
    await Promise.resolve()
    assert.ok(send('click'))
    assert.deepEqual(events, ['press', 'release', 'press', 'release'])
  }
})

test('失焦、取消、丢失捕获、Esc、隐藏、卸载均不触发落水', () => {
  for (const cause of ['blur', 'window-blur', 'pagehide', 'pointercancel', 'lostpointercapture',
    'Escape', 'visibilitychange', 'disabled', 'detach']) {
    const { button, view, document, send, captured, events, detach } = fixture()
    send('pointerdown')
    if (cause === 'window-blur') send('blur', {}, view)
    else if (cause === 'pagehide') send('pagehide', {}, view)
    else if (cause === 'Escape') assert.ok(send('keydown', { key: 'Escape' }))
    else if (cause === 'visibilitychange') { document.hidden = true; send(cause, {}, document) }
    else if (cause === 'disabled') button.disabled = true
    else if (cause === 'detach') detach()
    else send(cause)
    send('pointerup')
    send('click', { detail: 1 })
    detach()
    send('pointerdown')
    send('keydown', { key: ' ' })
    assert.deepEqual(events, ['press', 'cancel'], cause)
    assert.equal(captured.size, 0)
  }
})

test('未按住时不截获 Esc。禁用、隐藏和修饰键不开始手势', () => {
  const { button, document, events, send } = fixture()
  assert.equal(send('keydown', { key: 'Escape' }), false)
  button.disabled = true
  send('click')
  send('pointerdown')
  send('keydown', { key: 'Enter' })
  button.disabled = false
  document.hidden = true
  send('pointerdown')
  send('keydown', { key: ' ' })
  document.hidden = false
  send('keydown', { key: ' ', ctrlKey: true })
  assert.deepEqual(events, [])
})
