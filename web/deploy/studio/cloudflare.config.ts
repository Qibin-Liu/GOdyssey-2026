// Cloudflare CLI (`cf`) 官方配置 —— GOdyssey 朋友自助浏览器制作站（生成我的报告）
// 纯前端本机内存处理（connect-src 'none'，零数据库、零对象存储、零玩家数据上传），与分享站独立部署隔离。
import { bindings, defineConfig } from 'cf/config';
import * as entrypoint from '../../worker/media-range-worker.mjs' with { type: 'cf-worker' };

export default defineConfig({
  build: {
    output: '../../dist/studio',
  },
  worker: {
    name: 'godyssey-2026-studio',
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
