// Cloudflare CLI (`cf`) 官方配置 —— GOdyssey 2026 年报分享站（看我的 2026）
// 默认关闭 workers.dev 与版本预览副入口（workersDev: false, previewUrls: false），仅通过绑定了 Cloudflare Access 或经本人确认的自定义域访问。
import { bindings, defineConfig } from 'cf/config';
import * as entrypoint from '../../worker/media-range-worker.mjs' with { type: 'cf-worker' };

export default defineConfig({
  build: {
    output: '../../dist/share',
  },
  worker: {
    name: 'godyssey-2026-share',
    entrypoint,
    compatibilityDate: '2026-12-27',
    workersDev: false,
    previewUrls: false,
    observability: {
      enabled: true,
      traces: {
        enabled: true,
      },
    },
    env: {
      ASSETS: bindings.assets(),
    },
    assets: {
      htmlHandling: 'auto-trailing-slash',
      notFoundHandling: 'none',
      runWorkerFirst: ['/media/*.mp4', '/media/*.m4a', '/media/*.ogg'],
    },
  },
});
