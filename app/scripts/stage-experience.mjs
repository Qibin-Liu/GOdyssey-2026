// 生成一个本机可双击的单文件入口。普通桌面构建、发行配置和个人档案均不引用它。
import { constants, copyFileSync, existsSync, lstatSync, readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import {sha256} from './review-media.mjs'

const source='src-tauri/target/debug/examples/experience.exe'
const name='GOdyssey-Experience.exe'
const receipt='.checks/experience-exe.sha256'
const bytes=readFileSync(source)
assert.equal(bytes.toString('ascii',0,2),'MZ')
const digest=sha256(bytes)
assert(lstatSync('.checks').isDirectory())
if(existsSync(receipt)) assert(lstatSync(receipt).isFile())
if(existsSync(name)){
  const stat=lstatSync(name)
  assert(stat.isFile() && stat.nlink===1)
  const before=sha256(readFileSync(name))
  if (digest!==before) {
    assert(existsSync(receipt)&&readFileSync(receipt,'utf8').trim()===before,
      '发现同名的其他程序，保留原文件。可直接打开 '+source)
    copyFileSync(source,name)
  }
} else copyFileSync(source,name,constants.COPYFILE_EXCL)
assert.equal(sha256(readFileSync(name)),digest)
writeFileSync(receipt,digest+'\n')
console.log('本机声画体验 · '+name+' · '+(bytes.length/1048576).toFixed(1)+' MiB · 已与构建副本核对 SHA-256')
