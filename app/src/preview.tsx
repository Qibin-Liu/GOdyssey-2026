import fixture from '../../docs/contracts/example.synthetic.json'
import type { Snapshot } from './report.ts'
import { start } from './app.tsx'

void start('浏览器预览', async () => fixture as Snapshot)
