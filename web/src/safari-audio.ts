// 网页端 Safari / iOS 音频容器探测：
// 当宿主浏览器不支持 Ogg Opus（canPlayType('audio/ogg; codecs="opus"') 为空）且支持 MP4 AAC-LC 时，
// 自动启用同源 .m4a 音轨与拼刀采样后备解码，确保 iPhone / iPad / macOS Safari 与桌面端听感一致。

declare global {
  interface Window {
    __GO_PREFER_AAC__?: boolean
  }
}

export function shouldPreferAacAudio(
  probe?: Pick<HTMLAudioElement, 'canPlayType'>
): boolean {
  try {
    const audio = probe ?? (typeof Audio !== 'undefined' ? new Audio() : undefined)
    if (!audio || typeof audio.canPlayType !== 'function') return false
    const opus = audio.canPlayType('audio/ogg; codecs="opus"') || audio.canPlayType('audio/ogg')
    if (opus === 'probably' || opus === 'maybe') return false
    const aac = audio.canPlayType('audio/mp4; codecs="mp4a.40.2"') || audio.canPlayType('audio/mp4')
    return aac === 'probably' || aac === 'maybe'
  } catch {
    return false
  }
}

export function installSafariAudioFallback(): boolean {
  if (typeof window === 'undefined') return false
  if (typeof window.__GO_PREFER_AAC__ === 'boolean') {
    return window.__GO_PREFER_AAC__
  }
  const prefer = shouldPreferAacAudio()
  window.__GO_PREFER_AAC__ = prefer
  return prefer
}
