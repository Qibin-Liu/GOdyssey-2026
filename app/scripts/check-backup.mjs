// 只运行隔离测试页。合成状态由测试器临时传入，不生成文件适配器或持久存储。
import { launchQuiet, visitFixture, isFixtureAsset } from './quiet-edge.mjs'
import { readerClick } from './check-reader-actions.mjs'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { annualTime, checkOverview } from './check-annual.mjs'
import { example, platform, sample } from '../tests/manual-data.ts'
import {
  automaticNames, blocked, canPin, checkedArchive, orderedPoints, primaryNames, slotNames
} from '../src/manual/archive.ts'

process.chdir(import.meta.dirname + '/..')

const fixtures = JSON.parse(readFileSync('../docs/backend/manual-backup-fixtures.json', 'utf8'))
assert.equal(Object.keys(fixtures).length, 11)
const out = resolve('.checks/backup')
mkdirSync(out, { recursive: true })
const url = pathToFileURL(resolve('.checks/manual/index.html')).href + '#backup-fixture-only'
const browser = await launchQuiet(chromium, {
  channel:process.env.BROWSER_CHANNEL || 'msedge', headless:true, chromiumSandbox:true,
  args:['--mute-audio','--disable-background-networking','--no-first-run']
})
const summary = [], errors = [], network = []
function log(text) { console.log(text); summary.push(text) }

async function open(name, mode = '') {
  const page = await browser.newPage({ viewport:{width:1280,height:720}, offline:true, reducedMotion:'reduce' })
  page.setDefaultTimeout(4800)
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', request => { if (!isFixtureAsset(request.url())) network.push(new URL(request.url()).protocol) })
  await page.addInitScript(({states, name, mode, lists, platform}) => {
    const log = []
    window.calls = log
    let status = states[name]
    let failOnce = true, readCount = 0, restored = false, applying = false
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
    const reject = code => { throw { code, message:'should-never-render' } }
    const called = (method, data = {}) => log.push({method, data})
    const state = () => structuredClone(status)
    window.__archiveHarness = {
      async list() {
        called('list')
        if (mode === 'listLost' && applying) reject('unavailable')
        if (mode === 'postReadFailure' && restored) reject('unavailable')
        if (status.primary !== 'ready' && !(mode === 'raceBehind' && status.primary === 'behind')) reject('unavailable')
        if (mode === 'platform' && restored) return lists.overlap
        if (mode === 'lateList') await wait(520)
        return status.entries ? (restored ? lists.original : lists.edited) : lists.blank
      },
      async library() {
        called('library')
        return mode === 'platform' && restored ? platform : { status: { state:'unbound',failures:[] }, snapshot:null }
      },
      async apply(request) {
        // 日志只保留方法与动作，不记录输入字段或令牌。
        called('apply',{ action: request.action })
        applying = true
        if (mode === 'applyLost' || mode === 'listLost') {
          status = states.behind
          reject(mode === 'listLost' ? 'versionConflict' : 'unavailable')
        }
        if (mode === 'lateConfirmation') {
          if (!request.confirm) throw { code:'overlap', token:'test-token', choices:['reference'],
            conflicts:[{kind:'possibleDuplicate',entryId:'e1'}] }
          status = states.damaged
          reject('unavailable')
        }
        if (mode === 'outdatedWrite') {
          status = states.outdated
          return lists.blank
        }
        if (mode === 'healthLost') {
          status = states.saved
          return lists.original
        }
        reject('invalidInput')
      },
      archive: {
        async status() {
          called('status')
          readCount++
          if (mode === 'healthLost' && applying) reject('unavailable')
          if (mode === 'retryStatus' && readCount < 3) reject('unavailable')
          if (mode === 'lateStatus' && readCount === 2) { await wait(620); return states.behind }
          if (mode === 'invalidStatus') return { ...state(), path:'should-never-render' }
          if (mode === 'badSaved') return {
            ...state(), points:status.points.filter(p=>p.slot!=='saved'), unusable:['saved']
          }
          if (mode === 'lateStatus' && readCount === 3) return states.saved
          return state()
        },
        async backup(input) {
          called('backup', input)
          if (mode === 'conflictSave' && failOnce) {
            status = states.saved
            failOnce = false
            reject('versionConflict')
          }
          if (mode === 'saveLost') reject('unavailable')
          if (input.expectedVersion !== status.version) reject('versionConflict')
          const base = state()
          base.points = base.points.filter(p=>p.slot!=='saved')
          base.points.push({...states.saved.points[1],revision:base.revision,entries:base.entries})
          status = {...base, version:'f'.repeat(64)}
          return state()
        },
        async restore(input) {
          called('restore', input)
          if (mode === 'conflict' && failOnce) {
            status = states.afterDelete
            failOnce = false
            reject('versionConflict')
          }
          if (mode === 'pointGone') {
            status = states.initialized
            reject('notFound')
          }
          if (mode === 'restoreLost') {
            status = states.restored
            reject('unavailable')
          }
          if (mode === 'slowRestore') await wait(550)
          if (input.expectedVersion !== status.version) reject('versionConflict')
          if (input.confirm !== true || !status.points.some(p => p.slot === input.slot)) reject('invalidInput')
          restored = true
          status = input.slot === 'beforeRestore' ? states.returned : states.restored
          return state()
        }
      }
    }
  }, { states:fixtures, name, mode, platform, lists:{
    blank:sample([]), original:sample([example({minutes:135})]), edited:sample([example({note:'虚构备注'})]),
    overlap:sample([example({minutes:135,counting:'review',includeLifetime:false,
      conflicts:[{kind:'platform',sourceId:'stub',gameId:'lunar'}]})],true)
  } })
  const dialog = page.getByRole('dialog')
  const body = () => page.locator('body').innerText()
  const button = (name, scope=page) => scope.getByRole('button',{name, exact:true})
  const click = (name, scope) => readerClick(page, name, scope)
  const ui = selector => page.locator(selector).first().waitFor({state:'visible'})
  const ledger = () => page.evaluate(()=>window.calls)
  const shot = async label => {
    await page.evaluate(()=>document.fonts.ready)
    await page.screenshot({path:resolve(out,label+'.png'),animations:'disabled',fullPage:true})
  }
  const panel = async () => { await click('备份与恢复');await ui('dialog.archive .archive-health') }
  const dismiss = async () => { await click('关闭',dialog);await page.locator('dialog.archive').waitFor({state:'detached'}) }
  await visitFixture(page, url)
  await button('我的报告').waitFor()
  assert.deepEqual(await ledger(),[])
  assert.equal(await button('备份与恢复').count(),0)
  await click('我的报告')
  if(mode!=='lateList') await page.locator('.personal .reader-body,.archive-rescue button').first().waitFor()
  return { page, dialog, body, button, click, ui, ledger, shot, panel, dismiss }
}
const restores = ledger => ledger.filter(x => x.method === 'restore')
const backups = ledger => ledger.filter(x => x.method === 'backup')
const checkWidth = async page => {
  const check = await page.evaluate(()=>{
    const visible = [...document.querySelectorAll('dialog[open],dialog .archive-identity,dialog .archive-body,dialog .archive-health,dialog time')]
      .filter(el=>el.clientWidth>0 && el.scrollWidth-el.clientWidth>2)
    const box=document.querySelector('dialog[open]').getBoundingClientRect()
    const actions=[...document.querySelectorAll('dialog.archive-confirm .actions button')].map(el=>el.getBoundingClientRect())
    return {overflow:visible.map(el=>el.className || el.tagName),inFrame:box.left>=0&&box.right<=innerWidth&&box.top>=0&&box.bottom<=innerHeight,
      visibleActions:actions.every(rect=>rect.top>=box.top&&rect.bottom<=box.bottom&&rect.left>=box.left&&rect.right<=box.right)}
  })
  assert.deepEqual(check,{overflow:[],inFrame:true,visibleActions:true})
}

async function allSamples() {
  for (const [name,value] of Object.entries(fixtures)) {
    const state=checkedArchive(value)
    const { page,dialog,body,button,click,panel,ui,ledger,shot }=await open(name)
    if (blocked(state) || name==='uninitialized') {
      assert.equal(await button('管理记录').count(),0)
      assert.equal(await button('手动补录').count(),0)
      assert.doesNotMatch(await body(), /纸月航行|0 条/)
      assert.doesNotMatch(await body(), annualTime)
    }
    await panel()
    const meta=await dialog.innerText()
    assert(meta.includes(primaryNames[state.primary]), name)
    assert(meta.includes(automaticNames[state.automatic]), name)
    assert.doesNotMatch(meta,/纸月航行|虚构备注|自定义甲|should-never-render|[0-9a-f]{64}/)
    assert.equal(await dialog.locator('input,textarea,select').count(),0)
    assert.equal(await dialog.locator('.pin-row button').isEnabled(),canPin(state))
    const primary=await dialog.locator('.archive-health section').first().innerText()
    if(state.entries===null) {
      assert.match(primary,/条数未知/)
      assert.doesNotMatch(primary,/0 条|修订 0/)
    } else {
      assert(primary.includes('修订 '+state.revision))
      assert(primary.includes(state.entries+' 条'))
    }
    const ordered=orderedPoints(state)
    assert.deepEqual(await dialog.locator('.archive-points li').evaluateAll(items=>items.map(i=>i.dataset.slot)),ordered.map(p=>p.slot))
    for(const slot of state.unusable){
      assert(meta.includes(slotNames[slot]))
      assert.equal(await page.locator('[data-slot="'+slot+'"]').count(),0)
    }
    await checkWidth(page)
    if(['returned','behind','bothAutosUnusable','outdated','missing','uninitialized'].includes(name))await shot(name)
    for (const point of ordered) {
      const row=dialog.locator('[data-slot="'+point.slot+'"]')
      assert.equal(await row.locator('time').getAttribute('datetime'),point.modifiedAt)
      assert((await row.innerText()).includes('修订 '+point.revision+' · '+point.entries+' 条'))
      await row.getByRole('button').click()
      await ui('.archive-confirm')
      assert.equal(await page.evaluate(()=>document.activeElement.innerText),'取消')
      const summary=await dialog.innerText()
      assert(summary.includes(slotNames[point.slot]))
      assert(summary.includes('修订 '+point.revision+' · '+point.entries+' 条'))
      assert(summary.includes('UTC') && summary.includes('平台数据与合成演示保持不变'))
      if(!point.entries) assert(summary.includes('恢复后手填列表将为空'))
      if(state.entries===null) assert(summary.includes('条数未知'))
      if(point.slot==='beforeRestore')await button('确认回到恢复前').waitFor()
      else await button('确认整库恢复').waitFor()
      if(name==='afterDelete' && point.slot==='saved')await shot('zero-to-one')
      await page.keyboard.press('Escape')
      await ui('dialog.archive')
      assert.equal(await page.evaluate(()=>document.activeElement.closest('[data-slot]')?.dataset.slot),point.slot)
    }
    if(name==='returned'){
      for (const [width,height] of [[960,600],[390,844],[320,568]]){
        await page.setViewportSize({width,height})
        await checkWidth(page)
        await shot('points-'+width)
        await click('回到恢复前')
        await checkWidth(page)
        assert(await page.locator('.archive-confirm .warning strong').evaluate(el=>
          el.getBoundingClientRect().bottom<=document.querySelector('.actions').getBoundingClientRect().top))
        await shot('confirm-'+width)
        await click('取消')
      }
    }
    assert.equal(restores(await ledger()).length,0)
    assert.equal(backups(await ledger()).length,0)
    await page.close()
  }
  log('11 份后端状态与每个可用槽位逐项比对，检查 0 条与未知、不可用副本、默认取消焦点、Esc、档案工具和四档窗口')
}

async function refusal() {
  for(const mode of ['applyLost','listLost','lateConfirmation','raceBehind']){
    const { page,click,button,dialog,body,ledger,panel,ui }=await open(mode==='raceBehind'?'behind':'saved',mode)
    if(mode!=='raceBehind') {
      await click('管理记录')
      await click('编辑',dialog)
      await dialog.locator('[name="minutes"]').fill('28')
      await click('保存记录')
      if(mode==='lateConfirmation') await click('仅留作备查')
    }
    await ui('.archive-rescue [role=alert]')
    assert.doesNotMatch(await body(),/虚构备注|纸月航行|保存记录|重试同一操作|管理记录|仅留作备查/)
    assert.doesNotMatch(await body(),annualTime)
    assert.equal(await page.locator('dialog,form,textarea,.personal-strip,.highlights').count(),0)
    await panel()
    assert(await dialog.locator('.pin-row button').isDisabled())
    if(mode==='lateConfirmation'){
      await click('恢复固定还原点')
      await click('确认整库恢复')
      await button('进入 08 月').waitFor()
      assert.doesNotMatch(await body(),/撤回请用/, '主库损坏时，早先留下的副本不保证能回退本次恢复')
      assert.match(await body(),/2\s*小时\s*15\s*分钟/)
      await click('手动补录')
      assert.equal(await dialog.locator('textarea').inputValue(),'')
      assert.equal(await dialog.locator('[name="title"]').inputValue(),'')
      assert.equal(await button('仅留作备查').count(),0)
      assert.equal((await ledger()).filter(x=>x.method==='apply').length,2)
    }
    await page.close()
  }
  for(const mode of ['outdatedWrite','healthLost']){
    const { page,click,dialog,body,button }=await open('saved',mode)
    await click('管理记录')
    if(mode==='outdatedWrite'){
      await click('删除',dialog)
      await click('确认删除',dialog)
      await dialog.getByText(/自动副本落后/).first().waitFor()
      assert.match(await dialog.innerText(),/0 条记录/)
      assert(await button('手动补录',dialog).isEnabled())
    } else {
      await click('编辑',dialog)
      await click('保存记录')
      await dialog.getByText('自动副本状态未知').waitFor()
      assert.match(await dialog.innerText(),/2 小时 15 分钟/)
      assert.doesNotMatch(await body(),/重试同一操作|个人档案暂不可用/)
    }
    await page.close()
  }
  log('清除失效列表、重叠令牌和表单，隔离旧连接，已写入时不把副本落后或状态读取失败当作保存失败')
}

async function errorsAndRetries(){
  for (const mode of ['conflict','pointGone','restoreLost','saveLost','conflictSave']) {
    const { page,panel,click,ui,button,dialog,ledger }=await open('saved',mode)
    await panel()
    const save=mode==='saveLost'||mode==='conflictSave'
    await click(save?'更新固定还原点':'恢复固定还原点')
    await click(save?'确认替换':'确认整库恢复')
    await ui('.archive-health')
    const text=await dialog.innerText()
    const expected={conflict:'版本已变化',pointGone:'所选还原点已不可用',restoreLost:'无法确认恢复结果',
      saveLost:'此前成功的手填操作仍然有效',conflictSave:'版本已变化'}
    assert(text.includes(expected[mode]),text)
    assert.doesNotMatch(text,/should-never-render|确认整库恢复|确认替换/)
    const logbook=await ledger()
    assert.deepEqual(logbook.slice(-2).map(c=>c.method),[save?'backup':'restore','status'])
    assert.equal(backups(logbook).length+restores(logbook).length,1)
    if(mode==='pointGone')assert.equal(await button('恢复固定还原点').count(),0)
    if(mode==='conflict') {
      await click('恢复固定还原点')
      assert.match(await dialog.innerText(),/修订 2 · 0 条/)
      assert.equal(restores(await ledger()).length,1)
      await click('确认整库恢复')
      await button('进入 08 月').waitFor()
      assert.deepEqual(restores(await ledger()).map(c=>c.data),
        [fixtures.saved,fixtures.afterDelete].map(s=>({ expectedVersion:s.version, slot:'saved', confirm:true })))
    }
    await page.close()
  }
  for(const mode of ['retryStatus','invalidStatus','badSaved']){
    const { page,click,dialog,button,ui }=await open('saved',mode)
    await click('备份与恢复')
    if(mode==='badSaved'){
      await ui('.archive-health')
      assert.equal(await button('恢复固定还原点').count(),0)
      assert(await button('保存固定还原点').isDisabled())
      await button('恢复自动副本 A').waitFor()
    } else {
      await dialog.getByText(/未能读取还原点/).waitFor()
      assert.doesNotMatch(await dialog.innerText(),/should-never-render|确认保存|确认整库恢复/)
      if (mode==='retryStatus'){
        await click('刷新状态')
        await ui('.archive-health')
      }
    }
    await page.close()
  }
  log('版本过期先刷新再二次确认，还原点消失、锁定、状态失败、坏固定副本和应答不明均不重放')
}

async function lifecycle() {
  {
    const { page,click,panel,ui,button,dialog,ledger,dismiss }=await open('initialized')
    await panel()
    await click('保存固定还原点')
    assert.match(await dialog.innerText(),/每个档案可保留一份/)
    await click('取消')
    assert.equal(backups(await ledger()).length,0)
    await click('保存固定还原点')
    await click('确认保存')
    await ui('.archive-health')
    await click('更新固定还原点')
    assert.match(await dialog.innerText(),/原固定还原点会被本次内容替换/)
    await click('确认替换')
    await button('恢复固定还原点').waitFor()
    assert.deepEqual(backups(await ledger()).map(c=>c.data),
      [{expectedVersion:fixtures.initialized.version},{expectedVersion:'f'.repeat(64)}])
    await dismiss()
    await page.close()
  }
  {
    const { page,click,panel,button,ledger,body,dialog }=await open('saved','platform')
    await panel()
    await click('恢复固定还原点')
    await click('确认整库恢复')
    await page.locator('.archive-trigger[title="管理记录 · 1 待核对"]').waitFor()
    assert.deepEqual((await ledger()).slice(-4).map(c=>c.method),['restore','list','library','status'])
    assert.match(await body(),/3\s*小时/)
    assert.doesNotMatch(await body(),/5\s*小时|虚构备注/)
    await click('管理记录')
    assert.match(await dialog.innerText(),/已知 3 小时/)
    await click('关闭')
    const before=await ledger()
    await click('切回演示')
    await button('我的报告').waitFor()
    await checkOverview(page)
    assert.deepEqual(await ledger(),before)
    await page.close()
  }
  {
    const { page,click,panel,button,ledger,body }=await open('saved','slowRestore')
    await panel()
    await click('恢复固定还原点')
    await click('确认整库恢复')
    await button('正在处理…').waitFor()
    await page.keyboard.press('Escape')
    assert(await button('取消').isDisabled())
    await button('进入 08 月').waitFor()
    assert.equal(restores(await ledger()).length,1)
    assert.match(await body(),/已恢复全部/)
    assert.doesNotMatch(await body(),/撤回请用/, '副本修订与恢复前不一致时不提示直接撤回')
    await click('备份与恢复')
    await click('回到恢复前')
    await click('确认回到恢复前')
    await button('手动补录').waitFor()
    assert.equal(restores(await ledger()).at(-1).data.slot,'beforeRestore')
    assert.doesNotMatch(await body(),/纸月航行|2\s*小时/)
    await page.close()
  }
  {
    const { page,click,panel,ui,dialog,ledger,body }=await open('saved','postReadFailure')
    await panel()
    await click('恢复固定还原点')
    await click('确认整库恢复')
    await ui('.archive-rescue [role=alert]')
    assert.equal(await dialog.count(),0)
    assert.match(await body(),/已恢复全部手填记录。未能读取/)
    assert.doesNotMatch(await body(),/纸月航行|1\s*小时\s*30\s*分钟/)
    assert.equal(restores(await ledger()).length,1)
    await panel()
    await page.close()
  }
  {
    const { page,click,button,ledger,body }=await open('saved','lateList')
    await click('切回演示')
    await button('我的报告').waitFor()
    await page.waitForTimeout(680)
    assert.deepEqual((await ledger()).map(c=>c.method),['list'])
    await checkOverview(page)
    await page.close()
  }
  {
    const { page,click,button,ui,panel,dismiss,body }=await open('saved','lateStatus')
    await click('备份与恢复')
    await ui('dialog.archive')
    await dismiss()
    await panel()
    await click('恢复固定还原点')
    await click('确认整库恢复')
    await button('进入 08 月').waitFor()
    await page.waitForTimeout(760)
    assert.match(await body(),/2\s*小时\s*15\s*分钟/)
    assert.doesNotMatch(await body(),/版本待核对/)
    await page.close()
  }
  log('固定保存与替换、恢复后按列表再读平台、回退、阻止二次提交、恢复后读取失败、迟到列表与过期状态、演示零个人调用')
}

try {
  await allSamples()
  await refusal()
  await errorsAndRetries()
  await lifecycle()
  assert.deepEqual(errors,[])
  assert.deepEqual(network,[])
  log('Edge 离线模拟完成，外部请求 0，未捕获错误 0')
  writeFileSync(resolve(out,'results.json'),JSON.stringify({browser:browser.version(),summary},null,2))
} finally {
  await browser.close()
}
