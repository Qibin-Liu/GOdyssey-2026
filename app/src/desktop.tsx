import { invoke } from '@tauri-apps/api/core'
import type { Snapshot } from './report.ts'
import { start } from './app.tsx'
import { Personal } from './manual/personal.tsx'
import type { Client } from './manual/model.ts'

// 此入口不导入预览样本。调用或校验失败时显示错误，禁止切换数据源。
const client: Client = {
  list: () => invoke('manual_list', {}),
  library: () => invoke('read_library', {}),
  apply: request => invoke('manual_apply', request),
  archive: {
    status: () => invoke('manual_backup_status', {}),
    backup: ({ expectedVersion }) => invoke('manual_backup', { expectedVersion }),
    restore: ({ expectedVersion, slot, confirm }) => invoke('manual_restore', { expectedVersion, slot, confirm })
  }
}

void start('桌面演示', () => invoke<Snapshot>('read_demo', {}), { Page: Personal, client })
