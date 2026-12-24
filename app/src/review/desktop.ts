import { invoke } from '@tauri-apps/api/core'
import { start } from '../app.tsx'
import type { Snapshot } from '../report.ts'
import { exhibition } from './studio.tsx'

void start('本机声画体验', () => invoke<Snapshot>('read_demo', {}), undefined, exhibition)
