import { createPassage as passage } from '../../experience/threshold.ts'

export function createPassage() {
  return passage(() => {
    const mode = document.querySelector<HTMLElement>('.gate-choices')?.dataset.gate
    if (mode === 'solid') return 'dial'
    return mode === 'dial' || mode === 'tide' ? mode : undefined
  })
}
