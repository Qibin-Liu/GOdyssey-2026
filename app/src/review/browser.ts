import data from '../../../docs/contracts/example.synthetic.json'
import { start } from '../app.tsx'
import type { Snapshot } from '../report.ts'
import { exhibition } from './studio.tsx'

void start('离线体验', async () => data as Snapshot, undefined, exhibition)
