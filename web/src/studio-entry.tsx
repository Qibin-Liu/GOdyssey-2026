import { render } from 'preact'
import { siteLink } from '../contracts/site-links.ts'
import { installSafariAudioFallback } from './safari-audio.ts'
import { StudioApp } from './studio-app.tsx'
import { createBrowserStudioClient } from './studio-client.ts'

declare const __SHARE_HOME_PATH__: string | undefined

function mountStudio() {
  installSafariAudioFallback()
  const studio = createBrowserStudioClient()
  const shareHome = typeof __SHARE_HOME_PATH__ === 'string' && __SHARE_HOME_PATH__
    ? siteLink('share', __SHARE_HOME_PATH__, location.origin) : undefined
  const goHome = shareHome ? () => location.assign(shareHome) : undefined
  const root = document.getElementById('app')!
  render(null, root)
  root.replaceChildren()
  render(<StudioApp studio={studio} goHome={goHome} />, root)
  // 后退缓存可能连同表单及预览一起保存整个页面。真正离开时才释放，切换标签页不受影响。
  window.addEventListener('pagehide', () => {
    render(null, root)
    studio.wipeAll()
  })
  window.addEventListener('pageshow', event => {
    if (event.persisted) render(<StudioApp studio={studio} goHome={goHome} />, root)
  })
}

mountStudio()
