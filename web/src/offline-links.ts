// 双击版只构建空白工作台和合成示例。文件互跳不带当前页面的参数、片段、路径或报告数据。
export function siteLink(target: 'share' | 'studio', path: string): string {
  if (path !== '../' + target + '/') throw new Error('离线版不接受自定义跳转地址。')
  return target === 'studio' ? './studio.html' : './index.html'
}
