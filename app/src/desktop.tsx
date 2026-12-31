import { invoke as callHost, type InvokeArgs } from '@tauri-apps/api/core'
import { render } from 'preact'
import { LocalJournal, type Task } from './local-journal.ts'
import { installJournal, instrument } from './diagnostics.tsx'
import type { Snapshot } from './report.ts'
import { start } from './app.tsx'
import { Personal } from './manual/personal.tsx'
import type { Client } from './manual/model.ts'

// 仅可信宿主可启用。独立试演和网页预览不持有日志命令。
const host = window as Window & { __GO_LOCAL_DIAGNOSTICS__?: boolean, __GO_PERSONAL_ONLY__?: boolean }
if (host.__GO_LOCAL_DIAGNOSTICS__ === true) {
  installJournal(new LocalJournal(request => callHost('local_diagnostics', request)))
}
function invoke<T>(event: Task, args: InvokeArgs) {
  return instrument(event, () => callHost<T>(event, args))
}

// 此入口不导入预览样本。调用或校验失败时显示错误，禁止切换数据源。
const client: Client = {
  list: () => invoke('manual_list', {}),
  library: () => invoke('read_library', {}),
  apply: request => invoke('manual_apply', request),
  profile: {
    last: () => invoke('private_profile', { action: 'lastImport' }),
    undo: token => invoke('private_profile', { action: 'undoImport', token, confirm: true }),
    export: expectedVersion => invoke('private_profile', { action: 'exportTransfer', expectedVersion, confirm: true }),
    inspect: () => invoke('private_profile', { action: 'inspectTransfer' }),
    receive: expectedVersion => invoke('private_profile', { action: 'receiveTransfer', expectedVersion, confirm: true })
  },
  notebook: {
    read: () => invoke('private_notebook', { action: 'read' }),
    save: (expectedRevision, content) => invoke('private_notebook', { action: 'save', expectedRevision, content })
  },
  archive: {
    status: () => invoke('manual_backup_status', {}),
    backup: ({ expectedVersion }) => invoke('manual_backup', { expectedVersion }),
    restore: ({ expectedVersion, slot, confirm }) => invoke('manual_restore', { expectedVersion, slot, confirm })
  },
  platform: {
    localSteamCatalog: true,
    status: () => invoke('platform_status', {}),
    open: target => invoke('platform_open', { target }),
    steamLogin: jobId => invoke('platform_steam_login', { jobId }),
    task: (jobId, action) => invoke('platform_task', { jobId, action }),
    discard: previewToken => invoke('platform_discard', { previewToken }),
    steamKey: input => invoke('platform_steam_key', input),
    preview: payload => invoke('platform_preview', payload),
    apply: input => invoke('platform_apply', input)
  }
}

if (host.__GO_PERSONAL_ONLY__ === true) {
  const root = document.getElementById('app')!
  root.replaceChildren()
  render(<Personal client={client} />, root)
} else {
  void start('桌面演示', () => invoke<Snapshot>('read_demo', {}), { Page: Personal, client })
}
