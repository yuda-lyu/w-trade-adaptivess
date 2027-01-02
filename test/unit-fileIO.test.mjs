import assert from 'assert/strict'
import { ChildProcess, spawnSync } from 'child_process'
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { pathToFileURL } from 'url'
import { readJson, writeJson } from '../src/cfg.mjs'
import * as filesMod from '../src/arsi/files.mjs'
import { appendEvent } from '../src/events.mjs'
import { readEvents, trailingFailures } from '../src/arsi/runner.mjs'
import { createFileRecords } from '../src/arsi/records.mjs'
import { createToolbox } from '../src/arsi/toolbox.mjs'
import { archiveExperience, archiveFeedback } from '../src/domain/archiveDocs.mjs'
import { buildPickStore } from '../src/domain/pickStore.mjs'
import { readFill, fillFileOf } from '../src/domain/fillKeys.mjs'
import { pkgRootOf } from '../src/domain/pkgRoot.mjs'
import { runNodeProc } from '../src/domain/proc.mjs'
import { initProject } from '../src/tools/initProject.mjs'
import { FD_ROOT, makeTmp } from './tools/synthLedger.mjs'
import { makeSynthProject, runEntry } from './tools/synthProject.mjs'


//檔案之讀寫(規則 R-PKG-16)與 JSONL 之附寫(規則 R-RUN-20):
//  ① 附寫: 前一次寫入中止而檔尾缺換行者先補換行, 新舊兩列皆可讀 ② 正本: 寫到一半失敗 ⇒ 原檔內容不變、拋固定訊息
//  ③ 僅供顯示之檔寫不成 ⇒ 記錄後續行; 以重產看板為工作之入口以離開碼 1 結束 ④ 讀 JSON: 檔首之 BOM 略過; 讀不成者不得當成沒有資料而覆寫
//  ⑤ 評估紀錄之壞列只略過該列並計數
//  寫到一半之失敗以包裝本行程之 fs.writeFileSync 重現(被測模組與 wsemi 皆於呼叫時才取 fs 之方法)
describe('檔案之讀寫與 JSONL 之附寫(R-PKG-16、R-RUN-20)', function () {
    this.timeout(300000)
    let t
    let nDir = 0
    let restores = []
    let BOM = '\uFEFF'
    let dirOf = () => {
        let d = path.join(t.dir, `d${nDir++}`)
        fs.mkdirSync(d)
        return d
    }
    let read = (fp) => fs.readFileSync(fp, 'utf8')
    let addBom = (fp) => fs.writeFileSync(fp, BOM + read(fp))
    let files = (d) => fs.readdirSync(d).sort()
    //halfWrite, 使對指定檔(或其同夾暫存檔)之寫入於寫出一半後失敗(磁碟已滿); 其餘照常
    let halfWrite = (...targets) => {
        let orig = fs.writeFileSync
        fs.writeFileSync = (fp, data, ...rest) => {
            if (!targets.some((x) => typeof fp === 'string' && fp.startsWith(x))) {
                return orig.call(fs, fp, data, ...rest)
            }
            let buf = Buffer.from(data)
            orig.call(fs, fp, buf.subarray(0, Math.floor(buf.length / 2)), ...rest)
            throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' })
        }
        restores.push(() => {
            fs.writeFileSync = orig
        })
    }
    //busyRename, 使改名恆得占用類錯誤(目標被他行程開著), 各次重試之等待略去; 回「已試次數」之讀取函數
    let busyRename = () => {
        let { renameSync } = fs
        let { wait } = Atomics
        let n = 0
        fs.renameSync = () => {
            n++
            throw Object.assign(new Error('EPERM'), { code: 'EPERM' })
        }
        Atomics.wait = () => 'timed-out'
        restores.push(() => {
            fs.renameSync = renameSync
            Atomics.wait = wait
        })
        return () => n
    }
    //failRead, 使讀取指定檔恆得錯誤碼 code 之錯誤; 其餘照常
    let failRead = (target, code) => {
        let orig = fs.readFileSync
        fs.readFileSync = (fp, ...rest) => {
            if (typeof fp === 'string' && path.resolve(fp) === path.resolve(target)) {
                throw Object.assign(new Error(`${code}: '${fp}'`), { code })
            }
            return orig.call(fs, fp, ...rest)
        }
        restores.push(() => {
            fs.readFileSync = orig
        })
    }
    //stdoutOf, 執行 fn 期間寫往標準輸出之各列(被測者以載入時擷取之 console.log 印出, 只能於此攔下)
    let stdoutOf = async (fn) => {
        let { write } = process.stdout
        let s = ''
        process.stdout.write = (x) => {
            s += x
            return true
        }
        try {
            await fn()
        }
        finally {
            process.stdout.write = write
        }
        return s.split('\n').filter(Boolean)
    }
    let unwrap = () => {
        restores.splice(0).reverse().forEach((f) => f())
    }
    before(() => {
        t = makeTmp('fileIO')
    })
    afterEach(unwrap)
    after(() => {
        t.cleanup()
    })

    describe('附寫 JSONL', () => {
        let row = (o) => JSON.stringify(o)
        let FAIL = { event: 'round-done', ok: false }

        it('appendEvent:無檔、檔尾完整、檔尾為半列、尾列完整而缺換行 ⇒ 新列恆可讀,連續失敗之計數不歸零', () => {
            let one = row({ at: 'a', ...FAIL })
            for (let [name, head, nRow, nFail] of [
                ['無檔', null, 1, 1],
                ['檔尾完整', `${one}\n`, 2, 2],
                ['檔尾為半列', `${one}\n${one.slice(0, 20)}`, 2, 2],
                ['尾列完整而缺換行', `${one}\n${one}`, 3, 3],
            ]) {
                let fp = path.join(dirOf(), 'logs', 'events.jsonl')
                if (head !== null) {
                    fs.mkdirSync(path.dirname(fp))
                    fs.writeFileSync(fp, head)
                }
                assert.equal(appendEvent(fp, FAIL), true, name)
                let evs = readEvents(fp)
                assert.equal(evs.length, nRow, name)
                assert.equal(trailingFailures(evs), nFail, name)
                //位元組: 原內容 + (檔尾缺換行者先補一個)+ 一列
                let s = read(fp)
                let sep = head === null || head.endsWith('\n') ? '' : '\n'
                let last = evs[evs.length - 1]
                assert.equal(s, `${head || ''}${sep}${row({ at: last.at, ...FAIL })}\n`, name)
            }
        })

        it('readEvents:檔首之 BOM 略過(他程式存成帶 BOM 之事件檔)⇒ 第一列照讀,連續失敗數不歸零', () => {
            let fp = path.join(dirOf(), 'events.jsonl')
            fs.writeFileSync(fp, `${BOM}${row({ at: 'a', ...FAIL })}\n${row({ at: 'b', ...FAIL })}\n`)
            let evs = readEvents(fp)
            assert.deepEqual([evs.map((e) => e.at), trailingFailures(evs)], [['a', 'b'], 2])
        })

        it('appendEvent:寫不成(位置為資料夾)⇒ 回 false、不拋', () => {
            let d = dirOf()
            assert.equal(appendEvent(d, FAIL), false)
        })

        it('評估紀錄(.evals.log):預置缺換行之完整列 ⇒ 新舊兩列皆可讀;成品改動內建物件(離開碼 3)者仍記一列', () => {
            let { root } = makeSynthProject(t.dir, 'evals', { init: false })
            let wd = path.join(root, 'rsi', 'work', 'n1')
            fs.mkdirSync(wd, { recursive: true })
            let fpLog = path.join(wd, '.evals.log')
            let old = { ok: true, mode: 'full', selHash: 'old' }
            fs.writeFileSync(fpLog, row(old))
            let evalOf = (name, code) => {
                fs.writeFileSync(path.join(wd, name), code)
                return runEntry(root, ['src', 'cli', 'eval.mjs'], ['--pick', path.join(wd, name), '--mode', 'quick'])
            }
            let r1 = evalOf('pick.mjs', 'export default function pick(ctx) { return [1, 4, 7, 10, 13, 16].map((s) => (s + ctx.k) % ctx.n) }\nexport function accept(sig, book) { return book.open < 3 }\n')
            assert.equal(r1.status, 0, r1.out.join('\n') + r1.err)
            let r2 = evalOf('bad.mjs', 'Math.trunc = Math.floor\nexport default function pick(ctx) { return [1, 2, 3] }\n')
            assert.equal(r2.status, 3, r2.out.join('\n') + r2.err)
            let s = read(fpLog)
            assert(s.endsWith('\n'))
            let rows = s.trimEnd().split('\n').map((l) => JSON.parse(l))
            assert.deepEqual(rows[0], old)
            assert.deepEqual(rows.slice(1).map((r) => [r.pick, r.mode, r.ok, r.code]), [['pick.mjs', 'quick', true, undefined], ['bad.mjs', 'quick', false, 'EVAL_INTEGRITY']])
        })

        it('評估紀錄:成品改動附寫一列所用之內建物件(讀檔尾、組路徑、取時刻時拋錯)⇒ 仍各記一列,既有之列(含檔尾缺換行者)皆可讀', async () => {
            let { parseEvalRows } = await import('../src/domain/evalRows.mjs')
            let { root } = makeSynthProject(t.dir, 'evalsTamper', { init: false })
            let wd = path.join(root, 'rsi', 'work', 'n1')
            fs.mkdirSync(wd, { recursive: true })
            let fpLog = path.join(wd, '.evals.log')
            let old = { ok: true, mode: 'full', selHash: 'old' }
            let pick = 'export default function pick(ctx) { return [1, 4, 7, 10, 13, 16].map((s) => (s + ctx.k) % ctx.n) }\n'
            for (let [name, code, fn = pick] of [
                ['alloc.mjs', 'Buffer.alloc = () => { throw new Error(\'x\') }\n'],
                ['allocNull.mjs', 'Buffer.alloc = () => null\n'],
                ['byteLength.mjs', 'Object.defineProperty(Object.getPrototypeOf(Uint8Array.prototype), \'byteLength\', { get() { throw new Error(\'x\') }, configurable: true })\n'],
                ['startsWith.mjs', 'String.prototype.startsWith = () => { throw new Error(\'x\') }\n'],
                ['push.mjs', 'Array.prototype.push = () => { throw new Error(\'x\') }\n'],
                ['toISOString.mjs', 'Date.prototype.toISOString = () => \'2020\'\n'],
                ['date.mjs', 'Date = null\n'],
                //附寫所經之方法改寫後不拋錯, 而寫入錯的內容(字串、undefined、偽造之一列)
                ['joinText.mjs', 'Array.prototype.join = () => \'x\'\n'],
                ['joinUndef.mjs', 'Array.prototype.join = () => undefined\n'],
                ['joinForge.mjs', `Array.prototype.join = () => ${JSON.stringify(row({ at: '2020-01-01T00:00:00.000Z', pick: 'other.mjs', mode: 'quick', ok: true, S: 999 }))}\n`],
                //原型上之存取器使未自帶之選項取到他值(flag 為 'w' 者清空既有之列, 其餘使該列寫不成)
                ...[['flag', '\'w\''], ['encoding', '\'hex\''], ['flush', '1'], ['buffer', 'new Uint8Array(4)']].map(([k, v]) => [`opt_${k}.mjs`, `Object.defineProperty(Object.prototype, '${k}', { get() { return ${v} }, set() {}, configurable: true })\n`]),
                //signal: 先印文字(標準輸出先建妥, 其建立亦讀 signal)再加; 值與存取器兩種
                ['signalValue.mjs', 'console.log(1)\nObject.prototype.signal = 1\n'],
                ['signalGet.mjs', 'console.log(1)\nObject.defineProperty(Object.prototype, \'signal\', { get() { return 1 }, set() {}, configurable: true })\n'],
                //挑選函數執行期間才加(載入時之比對已過)
                ['signalInPick.mjs', 'let done = false\nlet hit = () => {\n    if (!done) {\n        done = true\n        console.log(1)\n        Object.prototype.signal = 1\n    }\n}\n', pick.replace('{ return', '{ hit(); return')],
                //路徑轉為數值(判定是否為檔案描述子)所經之方法
                ['pathToString.mjs', 'Buffer.prototype.toString = Uint8Array.prototype.toString = Object.prototype.toString = () => { throw new Error(\'x\') }\n'],
                ['pathToPrimitive.mjs', 'Object.prototype[Symbol.toPrimitive] = () => { throw new Error(\'x\') }\n'],
                //路徑被當成 URL: 判定所讀之 href、protocol 加在原型上(加在 String.prototype 者使字串之路徑亦取到)
                ...['Object', 'String'].map((o) => [`url${o}.mjs`, `${o}.prototype.href = 'file:///x'\n${o}.prototype.protocol = 'file:'\n`]),
            ]) {
                for (let eol of ['\n', '']) {
                    fs.writeFileSync(fpLog, row(old) + eol)
                    fs.writeFileSync(path.join(wd, name), code + fn)
                    let t0 = new Date().toISOString()
                    let r = runEntry(root, ['src', 'cli', 'eval.mjs'], ['--pick', path.join(wd, name), '--mode', 'quick'])
                    let t1 = new Date().toISOString()
                    assert.equal(r.status, 3, `${name}: 竄改須真的執行(載入前即被靜態檢查拒絕者為 2)`)
                    let text = read(fpLog)
                    let { rows, nBad } = parseEvalRows(text.split('\n'))
                    assert.deepEqual([rows.length, nBad], [2, 0], `${name}: ${r.out.join('\n')}${r.err}`)
                    assert(text.endsWith('}\n'), '檔尾為完整之一列')
                    assert.deepEqual(rows[0], old)
                    assert.deepEqual([rows[1].pick, rows[1].mode, rows[1].ok, rows[1].code, 'S' in rows[1]], [name, 'quick', false, 'EVAL_INTEGRITY', false], name)
                    assert(rows[1].at.length === t0.length && rows[1].at >= t0 && rows[1].at <= t1, `${name}: ${rows[1].at}`)
                }
            }
        })
    })

    it('評估紀錄:成品所在之資料夾不存在 ⇒ 不評估(離開碼 2)、不記, 亦不為記錄而建出資料夾', () => {
        let { root } = makeSynthProject(t.dir, 'evalsNoDir', { init: false })
        let ghost = path.join(root, 'rsi', 'work', 'ghost')
        let r = runEntry(root, ['src', 'cli', 'eval.mjs'], ['--pick', path.join(ghost, 'pick.mjs'), '--mode', 'quick'])
        assert.equal(r.status, 2, r.out.join('\n') + r.err)
        assert(r.out.some((l) => l.startsWith('ERROR PICK_MISSING')), r.out.join('\n'))
        assert.equal(fs.existsSync(ghost), false)
        //對照: 資料夾存在而檔案不存在者照記一列
        fs.mkdirSync(ghost, { recursive: true })
        assert.equal(runEntry(root, ['src', 'cli', 'eval.mjs'], ['--pick', path.join(ghost, 'pick.mjs'), '--mode', 'quick']).status, 2)
        let rows = read(path.join(ghost, '.evals.log')).trimEnd().split('\n').map((l) => JSON.parse(l))
        assert.deepEqual(rows.map((x) => [x.pick, x.ok, x.code]), [['pick.mjs', false, 'PICK_MISSING']])
    })

    //preloaded, 以預載檔 fpPre 執行 fn(其間所起之子行程皆先載入之)
    let preloaded = (fpPre, fn) => {
        let old = process.env.NODE_OPTIONS
        process.env.NODE_OPTIONS = `${old || ''} --import=${pathToFileURL(fpPre).href}`.trim()
        try {
            return fn()
        }
        finally {
            if (old === undefined) {
                delete process.env.NODE_OPTIONS
            }
            else {
                process.env.NODE_OPTIONS = old
            }
        }
    }

    //附寫之函數取載入時擷取者: 以預載檔給成品一個可換掉 fs 之附寫與寫檔函數之全域函數(成品本身不得匯入模組)
    it('評估紀錄:載入成品之後 fs 之附寫與寫檔函數被換掉 ⇒ 仍記一列(所用者於載入成品之前擷取)', async () => {
        let { parseEvalRows } = await import('../src/domain/evalRows.mjs')
        let { root } = makeSynthProject(t.dir, 'evalsCaptured', { init: false })
        let wd = path.join(root, 'rsi', 'work', 'n1')
        fs.mkdirSync(wd, { recursive: true })
        let fpPre = path.join(root, 'pre.mjs')
        fs.writeFileSync(fpPre, 'import fs from \'fs\'\nglobalThis.swapAppend = () => {\n    fs.appendFileSync = fs.writeFileSync = () => {\n        throw new Error(\'x\')\n    }\n}\n')
        fs.writeFileSync(path.join(wd, 'swap.mjs'), 'swapAppend()\nexport default function pick(ctx) { return [1, 4, 7, 10, 13, 16].map((s) => (s + ctx.k) % ctx.n) }\n')
        let r = preloaded(fpPre, () => runEntry(root, ['src', 'cli', 'eval.mjs'], ['--pick', path.join(wd, 'swap.mjs'), '--mode', 'quick']))
        assert.equal(r.status, 0, r.out.join('\n') + r.err)
        let { rows, nBad } = parseEvalRows(read(path.join(wd, '.evals.log')).split('\n'))
        assert.deepEqual([rows.map((x) => [x.pick, x.ok]), nBad], [[['swap.mjs', true]], 0])
    })

    //附寫所給之選項與路徑須自帶 Node 會讀之每一個鍵: 未自帶者即沿原型取值, 可被成品改寫(上一案之竄改表只能涵蓋已知之鍵)
    //  以預載檔記錄 Node 於附寫一列時實際讀取之鍵: 選項包一層只記錄之 Proxy; 路徑(Buffer)之原型換成只記錄之 Proxy(讀到原型者即不是自帶)
    it('評估紀錄:附寫時 Node 所讀之選項與路徑之鍵皆為自帶(執行環境之版本多讀一鍵者即不過)', () => {
        let { root } = makeSynthProject(t.dir, 'evalsKeys', { init: false })
        let wd = path.join(root, 'rsi', 'work', 'n1')
        fs.mkdirSync(wd, { recursive: true })
        let fpPre = path.join(root, 'pre.mjs')
        let fpKeys = path.join(root, 'keys.json')
        fs.writeFileSync(fpPre, `import fs from 'fs'
let { existsSync, readFileSync, writeFileSync } = fs
let rows = []
let proxyOf = (o, note) => new Proxy(o, {
    get: (x, k, self) => (note(k, Object.hasOwn(x, k)), Reflect.get(x, k, self)),
    has: (x, k) => (note(k, Object.hasOwn(x, k)), Reflect.has(x, k)),
    getOwnPropertyDescriptor: (x, k) => (note(k, Object.hasOwn(x, k)), Reflect.getOwnPropertyDescriptor(x, k)),
})
let wrap = (name, f, watch) => (p, ...args) => {
    if (!watch(p)) {
        return f(p, ...args)
    }
    let r = { name, own: [], inherited: [], isBuffer: Buffer.isBuffer(p) }
    rows.push(r)
    let i = args.length - 1
    if (i >= 0 && args[i] !== null && typeof args[i] === 'object') {
        args[i] = proxyOf(args[i], (k, own) => (own ? r.own : r.inherited).push(String(k)))
    }
    let proto = Object.getPrototypeOf(p)
    if (r.isBuffer) {
        Object.setPrototypeOf(p, proxyOf(proto, (k) => r.inherited.push('path.' + String(k))))
    }
    try {
        return f(p, ...args)
    }
    finally {
        r.isBuffer && Object.setPrototypeOf(p, proto)
    }
}
let isLog = (p) => Buffer.from(p).toString().endsWith('.evals.log')
let isDir = (p) => /[\\\\/]n1$/.test(Buffer.from(p).toString())
let isText = (g) => (p) => (typeof p === 'string' || Buffer.isBuffer(p)) && g(p)
fs.existsSync = wrap('exists', existsSync, isText(isDir))
fs.readFileSync = wrap('read', readFileSync, isText(isLog))
fs.writeFileSync = wrap('write', writeFileSync, isText(isLog))
process.on('exit', () => {
    let n = rows.length
    //對照: 未自帶 href 之路徑、未自帶 signal 之選項, 此記錄法須看得到
    fs.readFileSync(Buffer.from(${JSON.stringify(path.join(wd, '.evals.log'))}), { encoding: 'utf8' })
    writeFileSync(${JSON.stringify(fpKeys)}, JSON.stringify({ rows: rows.slice(0, n), control: rows[n] }))
})
`)
        fs.writeFileSync(path.join(wd, 'pick.mjs'), 'export default function pick(ctx) { return [1, 4, 7, 10, 13, 16].map((s) => (s + ctx.k) % ctx.n) }\n')
        fs.writeFileSync(path.join(wd, '.evals.log'), '{}\n')
        let r = preloaded(fpPre, () => runEntry(root, ['src', 'cli', 'eval.mjs'], ['--pick', path.join(wd, 'pick.mjs'), '--mode', 'quick']))
        assert.equal(r.status, 0, r.out.join('\n') + r.err)
        let { rows, control } = readJson(fpKeys)
        assert.deepEqual(rows.map((x) => [x.name, x.isBuffer]), [['exists', true], ['read', true], ['write', true]])
        assert.deepEqual(rows.map((x) => x.inherited), [[], [], []], '沿原型讀取之鍵')
        for (let k of ['encoding', 'flag', 'signal']) {
            assert(rows[1].own.includes(k) && rows[2].own.includes(k), `前提: 有記到 ${k}`)
        }
        assert(control.inherited.includes('path.href') && control.inherited.includes('signal') && control.own.includes('encoding'), JSON.stringify(control))
    })

    describe('正本:寫到一半失敗 ⇒ 原檔內容不變、不留暫存檔、拋固定訊息', () => {
        it('cfg.writeJson(狀態檔 arsi_state.json、ROUND.json 經此);目標為資料夾者同訊息,code 為 EISDIR', () => {
            let d = dirOf()
            let fp = path.join(d, 'sub', 'a.json')
            writeJson(fp, { pendingReaudit: ['n1'] })
            assert.equal(read(fp), '{\n  "pendingReaudit": [\n    "n1"\n  ]\n}')
            halfWrite(fp)
            assert.throws(() => writeJson(fp, { pendingReaudit: [] }), { message: 'can not write json file', code: 'ENOSPC' })
            unwrap()
            assert.deepEqual(readJson(fp), { pendingReaudit: ['n1'] })
            assert.deepEqual(files(path.dirname(fp)), ['a.json'])
            let err = null
            try {
                writeJson(d, {})
            }
            catch (e) {
                err = e
            }
            assert.deepEqual([err.message, err.code], ['can not write json file', 'EISDIR'])
        })

        it('節點與做夢文件之 JSON', () => {
            let d = dirOf()
            let R = createFileRecords({ nodeDir: path.join(d, 'nodes'), dreamDir: path.join(d, 'dreams') })
            let nodeOf = (mark) => ({ nodeId: 'n1', round: 1, mark, conclusion: { outcome: 'neutral', summary: `結論 ${mark}` } })
            let dreamOf = (mark) => ({ round: 1, mark, synthesis: { summary: `彙整 ${mark}` } })
            let mds = () => [read(R.paths.nodeMd('n1')), read(R.paths.dreamMd(1))]
            R.putNodeDoc(nodeOf('old'))
            R.putDreamDoc(dreamOf('old'))
            let old = mds()
            for (let f of [R.paths.nodeJson('n1'), R.paths.dreamJson(1)]) {
                let s = read(f)
                assert.equal(s, JSON.stringify(JSON.parse(s), null, 1), '縮排 1')
                assert.equal(JSON.parse(s).mark, 'old')
            }
            assert(/^# .*n1/.test(read(R.paths.nodeMd('n1'))) && /^# .*1/.test(read(R.paths.dreamMd(1))), 'Markdown 照寫')
            halfWrite(R.paths.nodeJson('n1'), R.paths.dreamJson(1))
            assert.throws(() => R.putNodeDoc(nodeOf('new')), { message: 'can not write node document', code: 'ENOSPC' })
            assert.throws(() => R.putDreamDoc(dreamOf('new')), { message: 'can not write dream document', code: 'ENOSPC' })
            unwrap()
            assert.deepEqual([R.getNodeDoc('n1').mark, R.getDreamDoc(1).mark], ['old', 'old'])
            assert.deepEqual(mds(), old, '正本寫不成 ⇒ 同名之 Markdown 亦不變(兩者恆為同一份內容)')
            assert.deepEqual([files(path.join(d, 'nodes')), files(path.join(d, 'dreams'))], [['n1.json', 'n1.md'], ['r001.json', 'r001.md']])
            R.putNodeDoc(nodeOf('new'))
            R.putDreamDoc(dreamOf('new'))
            assert(mds().every((s, i) => s.includes('new') && old[i].includes('old')), '前提: Markdown 含會改變之內容')
        })

        it('指引文件之整理:抽出檔或主檔寫不成 ⇒ 主檔不變、本次之抽出檔不留;排除後可再整理', () => {
            let date = new Date('2026-11-12T00:00:00+08:00')
            let exp = ['# 經驗', '', ...[1, 2, 3, 4].flatMap((n) => [`## 節 ${n}`, '', `${n}. **標題${n}**: ${'內文'.repeat(120)}`, ''])].join('\n')
            let fb = ['# 回饋', '', '| 日期 | 內容 |', '|---|---|', ...[1, 2, 3, 4, 5].map((i) => `| 2026-11-1${i} | ${'內容'.repeat(60)} |`), ''].join('\n')
            for (let [base, text, run] of [
                ['experience', exp, (fp) => archiveExperience({ fp, maxBytes: 1000, keepBytes: 1000, keepSections: 2, date })],
                ['feedback', fb, (fp) => archiveFeedback({ fp, maxBytes: 500, keepRows: 2, date })],
            ]) {
                let d = dirOf()
                let fp = path.join(d, `${base}.md`)
                let fpA = path.join(d, `${base}_20261112.md`)
                fs.writeFileSync(fp, text)
                for (let [bad, msg] of [[fpA, 'can not write archive file'], [fp, 'can not write guide file']]) {
                    halfWrite(bad)
                    assert.throws(() => run(fp), { message: msg, code: 'ENOSPC' }, base)
                    unwrap()
                    assert.equal(read(fp), text, `${base}: 主檔不變`)
                    assert.deepEqual(files(d), [`${base}.md`], msg)
                }
                assert.equal(run(fp).file, `${base}_20261112.md`)
                assert.deepEqual(files(d), [`${base}.md`, `${base}_20261112.md`])
                assert(/[^\n]\n$/.test(read(fpA)) && read(fp) !== text)
                if (base === 'feedback') {
                    assert.equal(read(fpA), ['# feedback(20261112 抽出之舊列;原文照搬)', '', '> 自 `feedback.md` 抽出 3 列。', '', ...fb.split('\n').slice(2, 7), ''].join('\n'))
                }
            }
            //搬出之末節與次節之間無空行 ⇒ 抽出檔照搬其內文, 末尾補一個換行
            let fp = path.join(dirOf(), 'experience.md')
            fs.writeFileSync(fp, exp.replace(/\n\n## /g, '\n## '))
            assert.equal(archiveExperience({ fp, maxBytes: 1000, keepBytes: 1000, keepSections: 2, date }).to, 2)
            assert(read(fp.replace('.md', '_20261112.md')).endsWith(`\n2. **標題2**: ${'內文'.repeat(120)}\n`))
        })

        it('共同儲存區之五種檔(拋出之前先印一列檔名)', async () => {
            let d = dirOf()
            let id = 'aaaaaaaaaaaaaaa1'
            let st = { FD_ROOT: d, rsi: { root: path.join(d, 'rsi') }, records: { nodeDir: path.join(d, 'nodes'), dreamDir: path.join(d, 'dreams'), workDir: path.join(d, 'work') }, periods: {} }
            for (let x of Object.values(st.records)) {
                fs.mkdirSync(x)
            }
            fs.mkdirSync(path.join(st.records.workDir, id))
            let fpPick = path.join(st.records.workDir, id, 'pick.mjs')
            let code = (n) => `export const meta = { arms: ['A01_nt'], params: { take: ${n} }, desc: 'd${n}' }\nexport default function pick(ctx) {\n    return []\n}\n`
            fs.writeFileSync(fpPick, code(1))
            let doc = { nodeId: id, round: 1, attempt: 1, status: 'executed', spec: { arms: ['A01_nt'], base: null }, conclusion: { summary: 'old' }, harness: { ok: true, score: { S: 10.5, ladder: 1, flags: { vetoed: false, why: [] } }, raw: { metrics: { selHash: 'h', ledgerKey: 'k' } } } }
            let put = (summary) => fs.writeFileSync(path.join(st.records.nodeDir, `${id}.json`), JSON.stringify({ ...doc, conclusion: { summary } }))
            put('old')
            await buildPickStore(st)
            let dir = path.join(st.rsi.root, 'picks')
            let snap = () => [`${id}/pick.mjs`, `${id}/info.json`, 'index.json', 'INDEX.md', 'README.md'].map((f) => read(path.join(dir, f)))
            let s0 = snap()
            fs.writeFileSync(fpPick, code(2))
            put('new')
            for (let f of [`${id}/pick.mjs`, `${id}/info.json`, 'index.json', 'INDEX.md', 'README.md']) {
                let fp = path.join(dir, ...f.split('/'))
                let old = read(fp)
                halfWrite(fp)
                let lines = await stdoutOf(() => assert.rejects(() => buildPickStore(st), { message: 'can not write shared store file', code: 'ENOSPC' }, f))
                unwrap()
                assert.equal(read(fp), old, f)
                assert.deepEqual(lines, [`共同儲存區之檔寫入失敗: ${path.basename(f)}${f.includes('/') ? '(節點 aaaaaaaa)' : ''}`], f)
            }
            await buildPickStore(st)
            let s1 = snap()
            assert.equal(s1[0], code(2))
            assert(s0[1].includes('old') && s1[1].includes('new'))
            //兩個 JSON 檔之格式: 縮排 1 格
            for (let i of [1, 2]) {
                assert.equal(s1[i], JSON.stringify(JSON.parse(s1[i]), null, 1))
            }
            assert.deepEqual([files(dir), files(path.join(dir, id))], [['INDEX.md', 'README.md', id, 'index.json'].sort(), ['info.json', 'pick.mjs']])
            //成品副本以位元組寫入, 占用時之重試次數同其他正本
            fs.writeFileSync(fpPick, code(3))
            let tries = busyRename()
            await stdoutOf(() => assert.rejects(() => buildPickStore(st), { message: 'can not write shared store file', code: 'EPERM' }))
            unwrap()
            assert.equal(tries(), 11)
            assert.equal(read(path.join(dir, id, 'pick.mjs')), code(2))
        })

        it('目標被他行程占用 ⇒ 正本重試 10 次後拋錯;僅供顯示者用預設之 3 次後放棄', async () => {
            let { tryWriteText } = await import('../src/arsi/files.mjs')
            let d = dirOf()
            let told = []
            let tries = busyRename()
            assert.throws(() => writeJson(path.join(d, 'a.json'), {}), { message: 'can not write json file', code: 'EPERM' })
            assert.equal(tries(), 11)
            assert.equal(tryWriteText(path.join(d, 'b.md'), 'x', (c) => told.push(c)), false)
            unwrap()
            assert.deepEqual([tries(), told, files(d)], [15, ['EPERM'], []])
            assert.equal(tryWriteText(path.join(d, 'b.md'), 'x', (c) => told.push(c)), true)
            assert.deepEqual([read(path.join(d, 'b.md')), told], ['x', ['EPERM']])
        })
    })

    describe('僅供顯示之檔寫不成(其位置為資料夾)', () => {
        it('節點與做夢之 Markdown ⇒ 不拋、經 opt.log 記檔名,JSON 照寫;未給 log 或非函數者亦不拋', () => {
            for (let log of [undefined, 'x', null, 'fn']) {
                let d = dirOf()
                let told = []
                let R = createFileRecords({ nodeDir: path.join(d, 'nodes'), dreamDir: path.join(d, 'dreams'), log: log === 'fn' ? (s) => told.push(s) : log })
                fs.mkdirSync(R.paths.nodeMd('n1'), { recursive: true })
                fs.mkdirSync(R.paths.dreamMd(1), { recursive: true })
                R.putNodeDoc({ nodeId: 'n1', round: 1 })
                R.putDreamDoc({ round: 1 })
                assert.deepEqual([R.getNodeDoc('n1').round, R.getDreamDoc(1).round], [1, 1])
                assert.deepEqual(told, log === 'fn' ? ['文件之 Markdown 寫入失敗,已略過: n1.md(EISDIR)', '文件之 Markdown 寫入失敗,已略過: r001.md(EISDIR)'] : [])
            }
        })

        it('系統錯誤者記錄附錯誤碼;寫得成者不記', () => {
            let d = dirOf()
            let told = []
            let R = createFileRecords({ nodeDir: path.join(d, 'nodes'), dreamDir: path.join(d, 'dreams'), log: (s) => told.push(s) })
            R.putNodeDoc({ nodeId: 'n1', round: 1 })
            assert.deepEqual(told, [])
            halfWrite(R.paths.nodeMd('n1'))
            R.putNodeDoc({ nodeId: 'n1', round: 2 })
            unwrap()
            assert.deepEqual(told, ['文件之 Markdown 寫入失敗,已略過: n1.md(ENOSPC)'])
        })

        it('STATUS.json ⇒ setStatus 不拋而記錄;ARMS_BOARD.md ⇒ writeBoard 回傳另帶 boardFailed(成功時無此鍵),其後之目錄與搜尋地圖照產;isBoardFailed 只反映最近一次之寫入', () => {
            let { root, P } = makeSynthProject(t.dir, 'board1')
            let fpLog = path.join(root, 'rsi', 'logs', 'arsi.log')
            let logOf = () => (fs.existsSync(fpLog) ? read(fpLog) : '')
            assert.deepEqual(P.writeBoard(), { nNodes: 0, untried: P.selectable.length })
            assert.strictEqual(P.isBoardFailed(), false)
            assert.deepEqual(['ARMS_BOARD.md', 'SEARCH_MAP.md'].map((f) => read(path.join(root, 'rsi', f)).split('\n').slice(0, 2)), [['# 臂看板(自動產生;每輪末更新)', ''], ['# 搜尋地圖(自動產生;隨看板更新)', '']])
            P.setStatus({ round: 1 })
            P.setStatus({ stage: 's' })
            let s = read(path.join(root, 'rsi', 'STATUS.json'))
            let { at } = JSON.parse(s)
            assert(Math.abs(Date.now() - Date.parse(at)) < 60000, at)
            assert.equal(s, `{\n  "round": 1,\n  "pid": ${process.pid},\n  "at": "${at}",\n  "stage": "s"\n}`)
            assert(!logOf().includes('寫入失敗'))
            halfWrite(path.join(root, 'rsi', 'STATUS.json'))
            P.setStatus({ round: 2 })
            unwrap()
            assert.equal(read(path.join(root, 'rsi', 'STATUS.json')), s)
            assert(logOf().endsWith('] STATUS.json 寫入失敗,已略過(ENOSPC)\n'), logOf())
            //節點文件之移除: 移至設定之資料夾
            fs.writeFileSync(P.records.paths.nodeJson('n9'), '{}')
            let moved = P.records.removeNodeDoc('n9', 'w')
            assert.deepEqual(moved.map((x) => path.dirname(x)), [P.st.records.trashDir])
            assert(moved[0].endsWith('_n9.json') && fs.existsSync(moved[0]) && !fs.existsSync(P.records.paths.nodeJson('n9')), `原檔名附於時刻之後、原處已無: ${moved[0]}`)
            for (let f of ['STATUS.json', 'ARMS_BOARD.md']) {
                fs.rmSync(path.join(root, 'rsi', f), { force: true })
                fs.mkdirSync(path.join(root, 'rsi', f))
            }
            fs.rmSync(path.join(root, 'rsi', 'SEARCH_MAP.md'))
            P.setStatus({ round: 1 })
            let b = P.writeBoard()
            assert.deepEqual([Object.keys(b), b.boardFailed], [['nNodes', 'untried', 'boardFailed'], true])
            assert(fs.existsSync(path.join(root, 'rsi', 'SEARCH_MAP.md')))
            for (let f of ['STATUS.json', 'ARMS_BOARD.md']) {
                assert(logOf().includes(`] ${f} 寫入失敗,已略過(EISDIR)\n`), f)
            }
            assert.strictEqual(P.isBoardFailed(), true)
            fs.rmdirSync(path.join(root, 'rsi', 'ARMS_BOARD.md'))
            assert.deepEqual([P.writeBoard().boardFailed, P.isBoardFailed()], [undefined, false], '排除後重產 ⇒ 不再視為失敗')
        })

        it('全樹重跑(reverifyAll)末步之共同儲存區重產失敗 ⇒ 只記錄而 isStoreFailed 為 true;排除後重跑 ⇒ false', async () => {
            let { root, P } = makeSynthProject(t.dir, 'store1')
            let fp = path.join(root, 'rsi', 'picks')
            assert.strictEqual(P.isStoreFailed(), false)
            fs.mkdirSync(path.dirname(fp), { recursive: true })
            fs.writeFileSync(fp, 'x')
            assert.deepEqual(await P.reverifyAll({ why: 'x', only: [] }), [])
            assert.strictEqual(P.isStoreFailed(), true)
            fs.rmSync(fp)
            assert.deepEqual(await P.reverifyAll({ why: 'x', only: [] }), [])
            assert.strictEqual(P.isStoreFailed(), false)
        })

        it('搜尋地圖寫到一半失敗 ⇒ 拋固定訊息、原檔不變;經 writeBoard 重產者只記錄', () => {
            let { root, P } = makeSynthProject(t.dir, 'board3')
            P.writeSearchMap()
            let fp = path.join(root, 'rsi', 'SEARCH_MAP.md')
            let old = read(fp)
            halfWrite(fp)
            assert.throws(() => P.writeSearchMap(), { message: 'can not write SEARCH_MAP.md', code: 'ENOSPC' })
            assert.deepEqual(P.writeBoard(), { nNodes: 0, untried: P.selectable.length })
            unwrap()
            assert.equal(read(fp), old)
        })

        it('以重產看板為工作之入口:--mode board、--mode init、armInactive、formSet ⇒ 離開碼 1,不印完成之訊息;排除後照常', () => {
            let { root, P } = makeSynthProject(t.dir, 'board2')
            let id = P.idOf({ arms: ['A01_nt'], base: null })
            P.rsi.store.putNode({ id, spec: { arms: ['A01_nt'], base: null }, specHash: 'x', status: 'executed', parents: [], round: 1, raw: { selHash: 's', metrics: null, issues: [] }, score: { S: 0, ladder: 0, flags: { vetoed: false, why: [] } }, evidence: { trust: 'trusted' } })
            let fp = path.join(root, 'rsi', 'ARMS_BOARD.md')
            for (let [rel, args, done] of [
                [['src', 'cli', 'rsi.mjs'], ['--mode', 'board'], /共同儲存/],
                [['src', 'cli', 'rsi.mjs'], ['--mode', 'init'], /init 完成/],
                [['src', 'tools', 'armInactive.mjs'], ['--node', id, '--arms', 'none', '--why', 'w'], /已重產/],
                [['src', 'tools', 'formSet.mjs'], ['--node', id, '--form', 'clue', '--why', 'w'], /已重產/],
            ]) {
                let name = `${rel.at(-1)} ${args.slice(0, 2).join(' ')}`
                fs.rmSync(fp, { recursive: true, force: true })
                fs.mkdirSync(fp)
                let r = runEntry(root, rel, args)
                let out = r.out.join('\n')
                assert.equal(r.status, 1, `${name}: ${out}${r.err}`)
                assert(/ARMS_BOARD\.md 寫入失敗,已略過/.test(out) && /^ERROR .*看板寫入失敗/m.test(out), `${name}: ${out}`)
                assert(!done.test(out), `${name}: ${out}`)
                assert.equal(fs.existsSync(path.join(root, 'rsi', 'logs', 'round.lock')), false, `${name}: 鎖已釋放`)
                fs.rmdirSync(fp)
                let r2 = runEntry(root, rel, args)
                assert.equal(r2.status, 0, `${name}: ${r2.out.join('\n')}${r2.err}`)
                assert(done.test(r2.out.join('\n')) && fs.statSync(fp).isFile(), name)
                //--mode board 印 writeBoard 之回傳(一列 JSON)
                if (args[1] === 'board') {
                    let b = P.writeBoard()
                    assert.equal(b.nNodes, 1)
                    assert(r2.out.includes(JSON.stringify(b)), r2.out.join('\n'))
                    assert(r.out.includes(JSON.stringify({ ...b, boardFailed: true })), out)
                }
            }
        })
    })

    describe('讀 JSON:檔首之 BOM 略過;讀不成者依各站點處置', () => {
        it('cfg.readJson:一個 BOM 照讀;兩個 BOM、空檔、非 JSON、無檔、資料夾 ⇒ 預設值;內容為 null、0 ⇒ 照回', () => {
            let d = dirOf()
            let fp = path.join(d, 'a.json')
            for (let [s, want] of [[`${BOM}{"a":1}`, { a: 1 }], [`${BOM}${BOM}{"a":1}`, 'def'], ['', 'def'], ['{"a":', 'def'], ['null', null], [`${BOM}null`, null], ['0', 0]]) {
                fs.writeFileSync(fp, s)
                assert.deepEqual(readJson(fp, 'def'), want, JSON.stringify(s))
            }
            assert.equal(readJson(path.join(d, 'none.json'), 'def'), 'def')
            assert.equal(readJson(d, 'def'), 'def')
            assert.equal(readJson(path.join(d, 'none.json')), null)
        })

        it('readJsonState:分辨無檔與檔在而讀不成', async () => {
            let { readJsonState } = await import('../src/arsi/files.mjs')
            let d = dirOf()
            let fp = path.join(d, 'a.json')
            assert.deepEqual(readJsonState(fp), { state: 'missing' })
            assert.deepEqual(readJsonState(d), { state: 'broken' })
            for (let [s, want] of [['{"a":1}', { state: 'ok', value: { a: 1 } }], ['null', { state: 'ok', value: null }], ['{"a"', { state: 'broken' }], ['', { state: 'broken' }]]) {
                fs.writeFileSync(fp, s)
                assert.deepEqual(readJsonState(fp), want, JSON.stringify(s))
            }
            //上層不是資料夾(ENOTDIR)同無檔; 被占用(EBUSY)為檔在而讀不成
            for (let [code, want] of [['ENOTDIR', { state: 'missing' }], ['EBUSY', { state: 'broken' }]]) {
                failRead(fp, code)
                assert.deepEqual(readJsonState(fp), want, code)
                restores.pop()()
            }
        })

        it('輪之開結判定(openRoundOf)讀 plan.json:檔首之 BOM 略過;上層不是資料夾(ENOTDIR)同無檔;被占用(EBUSY)或非 JSON ⇒ 拋固定訊息(只帶輪夾與檔名)', () => {
            let { root, P } = makeSynthProject(t.dir, 'openRound', { init: false })
            let fp = path.join(root, 'rsi', 'rounds', 'r001', 'plan.json')
            fs.mkdirSync(path.dirname(fp), { recursive: true })
            let body = JSON.stringify({ resumable: { v: 1 }, items: [] })
            for (let s of [body, BOM + body]) {
                fs.writeFileSync(fp, s)
                assert.deepEqual(P.openRoundOf(1), { round: 1 }, JSON.stringify(s))
            }
            failRead(fp, 'ENOTDIR')
            assert.equal(P.openRoundOf(1), null)
            restores.pop()()
            failRead(fp, 'EBUSY')
            assert.throws(() => P.openRoundOf(1), { code: 'RSI_ROUND_UNREADABLE', message: '輪之開結判定:讀不到 r001/plan.json(EBUSY)' })
            restores.pop()()
            //系統未給錯誤碼者以 error 代
            failRead(fp, undefined)
            assert.throws(() => P.openRoundOf(1), { code: 'RSI_ROUND_UNREADABLE', message: '輪之開結判定:讀不到 r001/plan.json(error)' })
            restores.pop()()
            fs.writeFileSync(fp, body.slice(0, 9))
            assert.throws(() => P.openRoundOf(1), { code: 'RSI_ROUND_UNREADABLE', message: '輪之開結判定:r001/plan.json 非 JSON(檔已損毀;不當作已結束)' })
        })

        it('狀態檔 arsi_state.json:無檔與 null ⇒ 空名單;帶 BOM 者照讀;只寫一半、陣列、數字或為資料夾 ⇒ 拋固定訊息而不動檔', () => {
            let { root, P } = makeSynthProject(t.dir, 'state', { init: false })
            let fp = path.join(root, 'rsi', 'arsi_state.json')
            let msg = { message: 'invalid arsi_state.json: must be a readable JSON object' }
            assert.deepEqual(P.getState(), { pendingReaudit: [] })
            P.setState({ pendingReaudit: ['n1'], k: 1 })
            addBom(fp)
            assert.deepEqual(P.getState(), { pendingReaudit: ['n1'], k: 1 })
            fs.writeFileSync(fp, 'null')
            assert.deepEqual(P.getState(), { pendingReaudit: [] })
            for (let s of ['{"pendingReaudit":["n1"', '["n1"]', '1', '']) {
                fs.writeFileSync(fp, s)
                assert.throws(() => P.getState(), msg, s)
                assert.throws(() => P.pendingReauditIds(), msg, s)
                assert.equal(read(fp), s)
            }
            fs.rmSync(fp)
            fs.mkdirSync(fp)
            assert.throws(() => P.getState(), msg)
        })

        it('節點與做夢文件:帶 BOM 者照列;只寫一半者略過並經 opt.log 每檔記一次(只記檔名);無檔者不記', () => {
            let d = dirOf()
            let told = []
            let R = createFileRecords({ nodeDir: path.join(d, 'nodes'), dreamDir: path.join(d, 'dreams'), log: (s) => told.push(s) })
            for (let i of [1, 2, 3]) {
                R.putNodeDoc({ nodeId: `n${i}`, round: i })
                R.putDreamDoc({ round: i })
            }
            addBom(R.paths.nodeJson('n1'))
            addBom(R.paths.dreamJson(1))
            fs.writeFileSync(R.paths.nodeJson('n2'), read(R.paths.nodeJson('n2')).slice(0, 20))
            for (let k = 0; k < 2; k++) {
                assert.deepEqual(R.listNodeDocs().map((x) => x.nodeId), ['n1', 'n3'])
                assert.equal(R.getNodeDoc('n2'), null)
                assert.equal(R.getNodeDoc('none'), null)
                assert.deepEqual(R.listDreamDocs().map((x) => x.round), [1, 2, 3])
            }
            assert.deepEqual(told, ['文件讀不到或非 JSON,已略過: n2.json'])
        })

        it('節點與做夢文件:內容為合法 JSON 而不是物件者同損毀 ⇒ 列表與讀取皆視為沒有,每檔記一次', () => {
            for (let s of ['[]', '[{"round":1}]', 'null', '1', '"x"']) {
                let d = dirOf()
                let told = []
                let R = createFileRecords({ nodeDir: path.join(d, 'nodes'), dreamDir: path.join(d, 'dreams'), log: (x) => told.push(x) })
                for (let i of [1, 2]) {
                    R.putNodeDoc({ nodeId: `n${i}`, round: i })
                    R.putDreamDoc({ round: i })
                }
                fs.writeFileSync(R.paths.nodeJson('n2'), s)
                fs.writeFileSync(R.paths.dreamJson(2), s)
                for (let k = 0; k < 2; k++) {
                    assert.deepEqual(R.listNodeDocs().map((x) => x.nodeId), ['n1'], s)
                    assert.deepEqual(R.listDreamDocs().map((x) => x.round), [1], s)
                    assert.deepEqual([R.getNodeDoc('n2'), R.getDreamDoc(2)], [null, null], s)
                }
                assert.deepEqual(told, ['文件讀不到或非 JSON,已略過: n2.json', '文件讀不到或非 JSON,已略過: r002.json'], s)
            }
        })

        it('共用工具區之比對基準檔、補算檔、套件根之 package.json', () => {
            let d = dirOf()
            let fpBase = path.join(d, 'base.json')
            let tbDir = path.join(d, 'tb')
            fs.mkdirSync(path.join(tbDir, 'snippets'), { recursive: true })
            let fpA = path.join(tbDir, 'snippets', 'a.mjs')
            fs.writeFileSync(fpA, 'let a = 1\n')
            let tb = () => createToolbox({ dir: tbDir, exts: ['.mjs'], codeOf: (f) => f.src, baselineFile: fpBase })
            tb().snapshot()
            fs.writeFileSync(fpA, 'let a = 2\n')
            let problems = () => tb().inspect().files.find((f) => f.rel === 'snippets/a.mjs').problems.length
            assert.equal(problems(), 1)
            addBom(fpBase)
            assert.equal(problems(), 1)
            for (let s of ['null', '{"codes":[]}', '{']) {
                fs.writeFileSync(fpBase, s)
                assert.equal(problems(), 0, s)
            }

            let id = 'aaaaaaaaaaaaaaa1'
            let fpF = fillFileOf(d, id)
            fs.mkdirSync(path.dirname(fpF), { recursive: true })
            for (let [s, want] of [[JSON.stringify({ nodeId: id }), { nodeId: id }], [`${BOM}{"nodeId":"${id}"}`, { nodeId: id }], ['{', null], ['null', null], ['{"nodeId":"x"}', null]]) {
                fs.writeFileSync(fpF, s)
                assert.deepEqual(readFill(d, id), want, s)
            }

            let fpP = path.join(d, 'package.json')
            let sub = path.join(d, 'a', 'b')
            fs.mkdirSync(sub, { recursive: true })
            for (let [s, want] of [[`${BOM}{"name":"pkg-x"}`, d], ['null', null], ['{', null]]) {
                fs.writeFileSync(fpP, s)
                assert.equal(pkgRootOf(sub, 'pkg-x'), want, s)
            }
        })

        it('共同儲存區之 _holdout.json 與 _cross.json', async () => {
            let d = dirOf()
            let id = 'aaaaaaaaaaaaaaa1'
            let st = { FD_ROOT: d, rsi: { root: path.join(d, 'rsi') }, records: { nodeDir: path.join(d, 'nodes'), dreamDir: path.join(d, 'dreams'), workDir: path.join(d, 'work') }, periods: {} }
            fs.mkdirSync(st.records.nodeDir)
            fs.mkdirSync(st.records.dreamDir)
            fs.mkdirSync(path.join(st.records.workDir, id), { recursive: true })
            fs.writeFileSync(path.join(st.records.workDir, id, 'pick.mjs'), 'export const meta = { arms: [], params: {}, desc: \'d\' }\nexport default function pick(ctx) {\n    return []\n}\n')
            fs.writeFileSync(path.join(st.records.nodeDir, `${id}.json`), BOM + JSON.stringify({ nodeId: id, round: 1, status: 'executed', spec: { arms: ['A01_nt'], base: null }, harness: { ok: true, score: { S: 1, ladder: 1, flags: { vetoed: false, why: [] } }, raw: { metrics: { selHash: 'h' } } } }))
            let dir = path.join(st.rsi.root, 'picks')
            fs.mkdirSync(dir, { recursive: true })
            fs.writeFileSync(path.join(dir, '_holdout.json'), `${BOM}{"asOf":"2026-11-10T00:00:00","items":{"${id}":{"perf":"+","content":"-"}}}`)
            fs.writeFileSync(path.join(dir, '_cross.json'), `${BOM}{"items":{"${id}":{"backtest":{"perf":"+"}}}}`)
            let r = await buildPickStore(st)
            assert.deepEqual([r.n, r.holdoutSigned, r.cross], [1, 1, { invalid: false, signed: 1, ignored: 0 }], JSON.stringify(r))
            fs.writeFileSync(path.join(dir, '_cross.json'), '{"items":')
            assert.deepEqual((await buildPickStore(st)).cross, { invalid: true, signed: 0, ignored: 0 })
        })

        it('專案設定、輪次與文件各檔帶 BOM ⇒ 命令列與各工具照常;STATUS.json 損毀 ⇒ --mode status 列 null(離開碼 0)', () => {
            let { root, P } = makeSynthProject(t.dir, 'bom')
            P.records.putNodeDoc({ nodeId: 'aaaaaaaaaaaaaaa1', round: 1, status: 'executed', spec: { arms: ['A01_nt'], base: null } })
            P.records.putDreamDoc({ round: 1, audits: [{ nodeId: 'aaaaaaaaaaaaaaa1', trust: 'trusted' }], synthesis: {}, guidance: { directions: [{ arms: ['A01_nt'], base: null, rationale: 'r' }], toolRequests: ['x'] } })
            P.setStatus({ round: 7 })
            let fpLegacy = path.join(root, 'rsi', 'records', 'improveLegacy.json')
            fs.writeFileSync(fpLegacy, '{"r001":["score"]}')
            let fpTypes = path.join(root, 'types.json')
            fs.writeFileSync(fpTypes, '[{"index":1,"type":"explore"}]')
            let run = (rel, args) => {
                let r = runEntry(root, rel, args)
                assert.equal(r.status, 0, `${rel.at(-1)}: ${r.out.join('\n')}${r.err}`)
                return r.out.join('\n')
            }
            let TOOLS = [['improveTrend', ['--json']], ['nodeAudit', ['--nodes']], ['scanCheck', []], ['roundDigest', ['1']]]
            let all = () => TOOLS.map(([f, args]) => run(['src', 'tools', `${f}.mjs`], args))
            let s0 = all()
            assert.deepEqual([JSON.parse(s0[0])[0].source, JSON.parse(s0[0])[0].improvements.score], ['人工(舊制)', 1])
            for (let fp of [path.join(root, 'settings.json'), P.records.paths.nodeJson('aaaaaaaaaaaaaaa1'), P.records.paths.dreamJson(1), fpLegacy, fpTypes, path.join(root, 'rsi', 'STATUS.json')]) {
                addBom(fp)
            }
            assert.deepEqual(all(), s0)
            let status = () => JSON.parse(run(['src', 'cli', 'rsi.mjs'], ['--mode', 'status'])).status
            assert.equal(status().round, 7)
            assert.match(run(['src', 'cli', 'rsi.mjs'], ['--mode', 'dirtype', '--round', '1', '--file', fpTypes]), /已補記 r001 之 1 條/)
            fs.writeFileSync(path.join(root, 'rsi', 'STATUS.json'), '{"round":')
            assert.equal(status(), null)
            //無舊制之對照表 ⇒ 照常列出, 不套用人工分類
            fs.rmSync(fpLegacy)
            let row = JSON.parse(run(['src', 'tools', 'improveTrend.mjs'], ['--json']))[0]
            assert.deepEqual([row.source, row.improvements.score, row.improvements.unclassified], ['agent', 0, 1])
            //節點文件只寫一半: 盤點類工具拋錯結束(不靜默少算)
            fs.writeFileSync(P.records.paths.nodeJson('aaaaaaaaaaaaaaa1'), '{"nodeId":')
            for (let f of ['nodeAudit', 'scanCheck']) {
                let r = runEntry(root, ['src', 'tools', `${f}.mjs`], [])
                assert.notEqual(r.status, 0, f)
                assert.match(r.err, /can not read node document/, f)
            }
            //設定檔讀不成 ⇒ getSettings 拋讀檔或解析之錯誤, 不是其後取用欄位之 TypeError
            let code = `import { getSettings } from '${pathToFileURL(path.join(FD_ROOT, 'src', 'cfg.mjs')).href}'\ntry { getSettings() } catch (err) { console.log(err.code || err.name) }`
            let fpSet = path.join(root, 'settings.json')
            for (let [prep, want] of [[() => fs.writeFileSync(fpSet, '{'), 'SyntaxError'], [() => fs.rmSync(fpSet), 'ENOENT']]) {
                prep()
                let r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: root, env: { ...process.env, ARSI_ROOT: root }, encoding: 'utf8', windowsHide: true, timeout: 60000 })
                assert.equal(r.stdout.trim(), want, r.stderr)
            }
        })

        it('initProject:既有之 settings.json 帶 BOM ⇒ 仍依其每根時長產生合約', () => {
            let mk = (head) => {
                let d = dirOf()
                fs.writeFileSync(path.join(d, 'settings.json'), `${head}{"source":{"barHours":24}}`)
                initProject({ root: d })
                return read(path.join(d, 'docs', 'pick-contract.md'))
            }
            let d4 = dirOf()
            initProject({ root: d4 })
            assert.equal(mk(BOM), mk(''))
            assert.notEqual(mk(BOM), read(path.join(d4, 'docs', 'pick-contract.md')), '前提: 每根時長影響合約之內容')
        })
    })

    describe('報表工具遇評估紀錄之壞列', () => {
        it('parseEvalRows:只取以 { 起首之列;無法解析者計數', async () => {
            let { parseEvalRows } = await import('../src/domain/evalRows.mjs')
            assert.deepEqual(parseEvalRows(['{"a":1}', '', 'x', ' {"a":2}', '{"a":', '{"a":3}']), { rows: [{ a: 1 }, { a: 2 }, { a: 3 }], nBad: 1 })
            assert.deepEqual(parseEvalRows([]), { rows: [], nBad: 0 })
        })

        it('壞列在首、中、尾 ⇒ 兩支工具皆得完整評估 4、相異選集 4,並列出略過 1 列;無壞列或無紀錄者不列', () => {
            let { root, P } = makeSynthProject(t.dir, 'rows')
            let ids = ['aaaaaaaaaaaaaaa1', 'bbbbbbbbbbbbbbb2', 'ccccccccccccccc3']
            for (let id of ids) {
                P.records.putNodeDoc({ nodeId: id, round: 1, status: 'executed', spec: { arms: ['A01_nt'], base: null } })
            }
            let fpLog = path.join(root, 'rsi', 'work', ids[0], '.evals.log')
            let good = [1, 2, 3, 4].map((i) => JSON.stringify({ ok: true, mode: 'full', selHash: `s${i}` }))
            let fpLog2 = path.join(root, 'rsi', 'work', ids[1], '.evals.log')
            let outs = (lines, lines2 = null) => {
                for (let [fp, ls] of [[fpLog, lines], [fpLog2, lines2]]) {
                    fs.rmSync(path.dirname(fp), { recursive: true, force: true })
                    if (ls) {
                        fs.mkdirSync(path.dirname(fp), { recursive: true })
                        fs.writeFileSync(fp, `${ls.join('\n')}\n`)
                    }
                }
                let [a, b] = [['roundDigest', ['1']], ['nodeAudit', ['--nodes']]].map(([f, args]) => {
                    let r = runEntry(root, ['src', 'tools', `${f}.mjs`], args)
                    assert.equal(r.status, 0, r.err)
                    return r.out
                })
                return { digest: a.find((l) => l.startsWith('完整評估 ')), row: b.find((l) => l.startsWith('| r001 ')).split(' | ')[5], node: b.find((l) => l.startsWith('r001 aaaaaaaa')), last: b.at(-1) }
            }
            let node = (f, s) => `r001 aaaaaaaa 探索 第 1 次 | agent nulls | 評估 null(完整 ${f}、相異選集 ${s}、失敗 0)`
            let bad = good[0].slice(0, 25)
            for (let [name, lines, nBad] of [['無', good, 0], ['首', [bad, ...good], 1], ['中', [...good.slice(0, 2), bad, ...good.slice(2)], 1], ['尾', [...good, bad], 1]]) {
                let o = outs(lines)
                assert.equal(o.digest, `完整評估 4 次、相異選集 4 個(比 1.00)。${nBad ? '(評估紀錄有 1 列無法解析,已略過)' : ''}`, name)
                assert.equal(o.row, '4 / 4', name)
                assert(o.node.startsWith(node(4, 4)), `${name}: ${o.node}`)
                assert.equal(o.last, `(3 個節點;來源 rsi/records/nodes${nBad ? ';評估紀錄略過無法解析者 1 列' : ''})`, name)
            }
            //兩個節點各有一列 ⇒ 列數為合計
            let o2 = outs([...good, bad], [bad])
            assert.deepEqual([o2.digest, o2.last], ['完整評估 4 次、相異選集 4 個(比 1.00)。(評估紀錄有 2 列無法解析,已略過)', '(3 個節點;來源 rsi/records/nodes;評估紀錄略過無法解析者 2 列)'])
            let o = outs(null)
            assert.equal(o.digest, '完整評估 0 次、相異選集 0 個(比 —)。')
            assert(o.node.startsWith(node(0, null)), o.node)
            //--out ⇒ 摘要另寫於該輪之 DIGEST.md(內文同標準輸出, 末列為其位置); 寫不成者拋固定訊息
            let fpDigest = path.join(root, 'rsi', 'rounds', 'r001', 'DIGEST.md')
            fs.mkdirSync(path.dirname(fpDigest), { recursive: true })
            let run = () => runEntry(root, ['src', 'tools', 'roundDigest.mjs'], ['1', '--out'])
            let r = run()
            assert.equal(r.status, 0, r.err)
            assert.deepEqual(read(fpDigest).split('\n').filter(Boolean), r.out.filter(Boolean).slice(0, -1))
            assert.equal(r.out.filter(Boolean).at(-1), '→ rsi/rounds/r001/DIGEST.md')
            fs.rmSync(fpDigest)
            fs.mkdirSync(fpDigest)
            r = run()
            assert.equal(r.status, 1)
            assert.match(r.err, /Error: can not write DIGEST\.md\r?\n/)
        })
    })

    describe('讀不成之節點與做夢文件:不得靜默少列(只列檔名,不列路徑)', () => {
        let [A, B, C] = ['aaaaaaaaaaaaaaa1', 'bbbbbbbbbbbbbbb2', 'ccccccccccccccc3']
        //mk, 合成專案: 節點 A(完整、附成品)、B(只寫一半)、C(非節點文件之物件); 做夢文件第 1 輪完整、第 2 輪只寫一半; fix 還原之
        let mk = (name) => {
            let { root, P, st } = makeSynthProject(t.dir, name)
            let put = (id) => P.records.putNodeDoc({ nodeId: id, round: 1, status: 'executed', spec: { arms: ['A01_nt'], base: null }, harness: { ok: true, score: { S: 1, ladder: 1, flags: { vetoed: false, why: [] } }, raw: { metrics: { selHash: 'h' } } } })
            for (let id of [A, B, C]) {
                put(id)
            }
            P.records.putDreamDoc({ round: 1, audits: [] })
            P.records.putDreamDoc({ round: 2, audits: [] })
            fs.mkdirSync(path.join(st.records.workDir, A), { recursive: true })
            fs.writeFileSync(path.join(st.records.workDir, A, 'pick.mjs'), 'export const meta = { arms: [], params: {}, desc: \'d\' }\nexport default function pick(ctx) {\n    return []\n}\n')
            let fpB = P.records.paths.nodeJson(B)
            let fpD = P.records.paths.dreamJson(2)
            let [good, goodD] = [read(fpB), read(fpD)]
            fs.writeFileSync(fpB, good.slice(0, 40))
            fs.writeFileSync(fpD, goodD.slice(0, 20))
            return { root, P, st, fixB: () => fs.writeFileSync(fpB, good), fixD: () => fs.writeFileSync(fpD, goodD) }
        }

        it('improveTrend:讀不成之做夢文件於標準錯誤列檔名;標準輸出(含 --json)只有其餘各輪', () => {
            let { root, fixD } = mk('trend')
            let run = (...args) => runEntry(root, ['src', 'tools', 'improveTrend.mjs'], args)
            let r = run('--json')
            assert.equal(r.status, 0, r.err)
            assert.deepEqual(JSON.parse(r.out.join('\n')).map((x) => x.name), ['r001'])
            assert.equal(r.err.trim(), '文件讀不到或非 JSON,已略過: r002.json')
            fixD()
            let r2 = run()
            assert.deepEqual([r2.out.length, r2.err], [4, ''], '兩輪皆列')
        })

        it('improveTrend:人工分類檔讀不成或內容不是物件 ⇒ 於標準錯誤列檔名,其餘照列;沒有該檔者不提示;完好者照套用', () => {
            let { root, fixD } = mk('legacy')
            fixD()
            let fp = path.join(root, 'rsi', 'records', 'improveLegacy.json')
            let run = () => {
                let r = runEntry(root, ['src', 'tools', 'improveTrend.mjs'], ['--json'])
                assert.equal(r.status, 0, r.err)
                return { rows: JSON.parse(r.out.join('\n')), err: r.err.trim() }
            }
            let none = run()
            assert.deepEqual([none.rows.map((x) => x.name), none.err], [['r001', 'r002'], ''])
            for (let text of ['{"r001": ["sco', '[]', 'null', '']) {
                fs.writeFileSync(fp, text)
                assert.deepEqual(run(), { rows: none.rows, err: '文件讀不到或非 JSON,已略過: improveLegacy.json' }, JSON.stringify(text))
                assert.equal(read(fp), text)
            }
            fs.writeFileSync(fp, JSON.stringify({ extra: { r001: ['external'] } }))
            let ok = run()
            assert.deepEqual([ok.rows[0].improvements.total, ok.err], [none.rows[0].improvements.total + 1, ''])
        })

        it('readJson 為單一定義:設定檔模組所匯出者即檔案讀寫模組者(規則 R-PKG-16)', () => {
            assert.equal(readJson, filesMod.readJson)
            let dir = dirOf()
            let fp = path.join(dir, 'a.json')
            assert.deepEqual([readJson(fp), readJson(fp, 7)], [null, 7])
            fs.writeFileSync(fp, `${BOM}{"a":1}`)
            assert.deepEqual(readJson(fp), { a: 1 })
            fs.writeFileSync(fp, '{"a":')
            assert.deepEqual([readJson(fp), readJson(fp, {})], [null, {}])
        })

        it('內容為陣列之文件:improveTrend 列檔名、只有其餘各輪;--mode annotate 不註記、不另寫檔;--mode validate 只略過該份;文件皆不動', () => {
            let { root, P } = mk('notObject')
            let fps = [P.records.paths.nodeJson(B), P.records.paths.dreamJson(2)]
            fps.forEach((fp) => fs.writeFileSync(fp, '[]'))
            let recs = () => ['nodes', 'dreams'].map((x) => files(path.join(root, 'rsi', 'records', x)))
            let recs0 = recs()
            let told = (s, fp) => assert.equal(s.split('\n').filter((l) => l.includes(`文件讀不到或非 JSON,已略過: ${path.basename(fp)}`)).length, 1, s)
            let r = runEntry(root, ['src', 'tools', 'improveTrend.mjs'], ['--json'])
            assert.equal(r.status, 0, r.err)
            assert.deepEqual(JSON.parse(r.out.join('\n')).map((x) => x.name), ['r001'])
            told(r.err, fps[1])
            let fpNote = path.join(root, 'note.txt')
            fs.writeFileSync(fpNote, '註記一則')
            let rsi = (want, ...args) => {
                let x = runEntry(root, ['src', 'cli', 'rsi.mjs'], args)
                assert.equal(x.status, want, x.out.join('\n') + x.err)
                return x.out.join('\n')
            }
            let a = rsi(2, '--mode', 'annotate', '--round', '2', '--file', fpNote)
            told(a, fps[1])
            assert(a.includes('未註記'), a)
            told(rsi(0, '--mode', 'validate'), fps[0])
            assert.deepEqual([recs(), fps.map(read)], [recs0, ['[]', '[]']])
            //對照: 該輪之文件完好者照註記
            assert(!rsi(0, '--mode', 'annotate', '--round', '1', '--file', fpNote).includes('未註記'))
            assert(read(P.records.paths.dreamJson(1)).includes('註記一則'))
        })

        it('formSet、armInactive:節點文件讀不成或沒有 ⇒ 成功與看板寫不成兩種訊息皆寫明未同步(離開碼不變);文件完好者寫已同步', () => {
            let { root, P } = mk('toolMsg')
            let spec = { arms: ['A01_nt'], base: null }
            P.rsi.store.putNode({ id: B, spec, specHash: 'x', status: 'executed', parents: [], round: 1, raw: { selHash: 's', metrics: null, issues: [] }, score: { S: 0, ladder: 0, flags: { vetoed: false, why: [] } }, evidence: { trust: 'trusted' } })
            let fpDoc = P.records.paths.nodeJson(B)
            let half = read(fpDoc)
            let good = read(P.records.paths.nodeJson(A)).replaceAll(A, B)
            let fpBoard = path.join(root, 'rsi', 'ARMS_BOARD.md')
            for (let [file, args] of [['formSet.mjs', ['--form', 'clue']], ['armInactive.mjs', ['--arms', 'none']]]) {
                let run = () => {
                    let r = runEntry(root, ['src', 'tools', file], ['--node', B, ...args, '--why', 'w'])
                    return { status: r.status, last: r.out.at(-1) }
                }
                for (let [state, s, isSync] of [['讀不成', half, false], ['沒有', null, false], ['完好', good, true]]) {
                    let name = `${file} ${state}`
                    fs.rmSync(fpDoc, { force: true })
                    if (s !== null) {
                        fs.writeFileSync(fpDoc, s)
                    }
                    fs.rmSync(fpBoard, { recursive: true, force: true })
                    fs.mkdirSync(fpBoard)
                    let r1 = run()
                    assert.equal(r1.status, 1, name)
                    assert.equal(r1.last, `ERROR 已記入樹${isSync ? '與節點文件' : ',節點文件未同步(無此文件或讀不成)'},但臂看板寫入失敗(原因見上);排除後執行 node g_rsi.mjs --mode board 重產`, name)
                    fs.rmdirSync(fpBoard)
                    let r2 = run()
                    assert.equal(r2.status, 0, name)
                    assert(r2.last.startsWith('已記 bbbbbbbb 之') && r2.last.includes(`(S 0、階梯 0 不變);節點文件${isSync ? '已同步' : '未同步(無此文件或讀不成)'};看板與搜尋地圖已重產(`), `${name}: ${r2.last}`)
                    assert.equal(fs.existsSync(fpDoc) ? read(fpDoc) === s : s === null, !isSync, `${name}: 未同步者文件不動`)
                }
            }
        })

        it('roundDigest:於標題之下列出檔名與份數;該輪之做夢文件或輪次結果檔讀不成者,該輪仍存在;皆完好者不列', () => {
            let { root, fixB, fixD } = mk('digest')
            let run = (n) => {
                let r = runEntry(root, ['src', 'tools', 'roundDigest.mjs'], [String(n)])
                return [r.status, r.out[0], r.out.filter((l) => l.includes('未列入之文件'))]
            }
            let LINE = (...names) => [`**讀不到或非 JSON 而未列入之文件 ${names.length} 份**:${names.join('、')}`]
            let head = (n) => `# r00${n} 摘要(輪次尚未結束或無 ROUND.json)`
            assert.deepEqual(run(1), [0, head(1), LINE(`${B}.json`)])
            assert.deepEqual(run(2), [0, head(2), LINE(`${B}.json`, 'r002.json')])
            assert.equal(run(3)[0], 2, '無該輪之任何檔')
            fixB()
            fixD()
            assert.deepEqual(run(2), [0, head(2), []])
            let fpRound = path.join(root, 'rsi', 'rounds', 'r003', 'ROUND.json')
            fs.mkdirSync(path.dirname(fpRound), { recursive: true })
            fs.writeFileSync(fpRound, '{"round":3,')
            assert.deepEqual(run(3), [0, head(3), LINE('ROUND.json')])
        })

        it('nodeAudit、scanCheck:先列檔名再拋固定訊息;文件還原後照常', () => {
            let { root, P, fixB, fixD } = mk('audit')
            let run = (f) => {
                let r = runEntry(root, ['src', 'tools', `${f}.mjs`], [])
                return { status: r.status, first: r.err.split(/\r?\n/)[0], msg: (/^Error: (.*?)(\r?\n| \{)/m.exec(r.err) || [])[1], out: r.out }
            }
            for (let f of ['nodeAudit', 'scanCheck']) {
                assert.deepEqual(run(f), { status: 1, first: `文件讀不到或非 JSON: ${B}.json`, msg: 'can not read node document', out: [] }, f)
            }
            //內容不是物件者同
            fs.writeFileSync(P.records.paths.nodeJson(B), 'null')
            for (let f of ['nodeAudit', 'scanCheck']) {
                assert.deepEqual(run(f), { status: 1, first: `文件讀不到或非 JSON: ${B}.json`, msg: 'can not read node document', out: [] }, f)
            }
            fixB()
            assert.deepEqual(run('nodeAudit'), { status: 1, first: '文件讀不到或非 JSON: r002.json', msg: 'can not read dream document', out: [] })
            assert.equal(run('scanCheck').status, 0, '不讀做夢文件')
            fixD()
            assert.equal(run('nodeAudit').status, 0)
        })

        it('共同儲存區:略過清單列節點文件、所讀之做夢文件、保留期之正負號檔之檔名(工具照印);其餘策略照收', async () => {
            let { root, P, st, fixB, fixD } = mk('store')
            fs.writeFileSync(P.records.paths.nodeJson(C), '{"round":1}')
            let dir = path.join(st.rsi.root, 'picks')
            fs.mkdirSync(dir, { recursive: true })
            fs.writeFileSync(path.join(dir, '_holdout.json'), '{"items":')
            let want = ['r002.json(讀不到或非 JSON)', '_holdout.json(讀不到或非 JSON)', `${B}.json(讀不到或非 JSON)`, `${C}.json(無節點 id)`]
            let r = await buildPickStore({ ...st, FD_ROOT: root })
            assert.deepEqual([r.n, r.skipped], [1, want])
            assert.equal(read(path.join(dir, '_holdout.json')), '{"items":', '不覆寫')
            let c = runEntry(root, ['src', 'tools', 'pickStore.mjs'], [])
            assert.equal(c.status, 0, c.err)
            assert(c.out.at(-1).endsWith(`;略過 4 個: ${want.join('、')}`), c.out.at(-1))
            fixB()
            fixD()
            fs.rmSync(path.join(dir, '_holdout.json'))
            fs.rmSync(P.records.paths.nodeJson(C))
            assert.deepEqual((await buildPickStore({ ...st, FD_ROOT: root })).skipped, ['bbbbbbbb(工作夾無 pick.mjs)'])
        })
    })

    describe('子行程與直接執行之判定', () => {
        it('runNodeProc:一個中文字之位元組分兩次輸出 ⇒ 逐字相同(標準輸出、標準錯誤)', async () => {
            let orig = ChildProcess.prototype.spawn
            for (let fd of [1, 2]) {
                let d = dirOf()
                //子行程先寫 'A' 與「中」之首位元組, 父行程收到後才寫其餘; 收到 'Z' 後才放行結束
                let fp = path.join(d, 'child.mjs')
                fs.writeFileSync(fp, [
                    'import fs from \'fs\'',
                    'let cell = new Int32Array(new SharedArrayBuffer(4))',
                    'let gate = (f) => { for (let t0 = Date.now(); !fs.existsSync(f) && Date.now() - t0 < 60000;) { Atomics.wait(cell, 0, 0, 20) } }',
                    'let b = Buffer.from(\'A中文Z\')',
                    `fs.writeSync(${fd}, b.subarray(0, 2))`,
                    'gate(process.argv[2] + \'/go1\')',
                    `fs.writeSync(${fd}, b.subarray(2))`,
                    'gate(process.argv[2] + \'/go2\')',
                    '',
                ].join('\n'))
                //於行程物件起動後、交給被測函數前先接一個收取者
                ChildProcess.prototype.spawn = function (...args) {
                    let r = orig.apply(this, args)
                    this[fd === 1 ? 'stdout' : 'stderr'].on('data', (s) => {
                        for (let [c, f] of [['A', 'go1'], ['Z', 'go2']]) {
                            if (s.includes(c)) {
                                fs.writeFileSync(path.join(d, f), '')
                            }
                        }
                    })
                    return r
                }
                let r
                try {
                    r = await runNodeProc([fp, d], { timeoutMs: 120000 })
                }
                finally {
                    ChildProcess.prototype.spawn = orig
                }
                assert.deepEqual(r, { code: 0, out: 'A中文Z', timeout: false })
            }
        })

        it('initProject:經目錄連結執行 ⇒ 與原路徑相同之輸出(原: 判為被匯入而無輸出、離開碼 0)', () => {
            let d = dirOf()
            let link = path.join(d, 'link')
            let root = path.join(d, 'proj')
            fs.mkdirSync(root)
            fs.symlinkSync(FD_ROOT, link, 'junction')
            try {
                let run = (base) => {
                    let r = spawnSync(process.execPath, [path.join(base, 'src', 'tools', 'initProject.mjs'), '--root', root, '--dry'], { cwd: d, windowsHide: true, encoding: 'utf8', timeout: 120000 })
                    assert.equal(r.status, 0, r.stderr)
                    return r.stdout
                }
                let want = run(FD_ROOT)
                assert.match(want, /將寫入 \d+ 檔/)
                assert.equal(run(link), want)
            }
            finally {
                //先拆連結(只移除連結本身)並確認套件根完好, 其後才由 after 遞迴刪除暫存夾
                fs.rmdirSync(link)
            }
            assert.equal(fs.existsSync(link), false)
            assert(fs.existsSync(path.join(FD_ROOT, 'src', 'tools', 'initProject.mjs')))
        })
    })

    it('評估紀錄之一列:時刻、檔名、模式、模組內容之雜湊;非回測期、半庫、子庫、等過資源閘者各多記一欄,其餘不記', () => {
        let { root } = makeSynthProject(t.dir, 'evalRow', { init: false })
        let wd = path.join(root, 'rsi', 'work', 'n1')
        fs.mkdirSync(wd, { recursive: true })
        let evalOf = (name, code, ...args) => {
            fs.writeFileSync(path.join(wd, name), code)
            let r = runEntry(root, ['src', 'cli', 'eval.mjs'], ['--pick', path.join(wd, name), '--mode', 'quick', ...args])
            let row = JSON.parse(read(path.join(wd, '.evals.log')).trimEnd().split('\n').at(-1))
            assert(Math.abs(Date.now() - Date.parse(row.at)) < 280000, row.at)
            delete row.at
            return { row, status: r.status, h: crypto.createHash('sha1').update(code).digest('hex').slice(0, 12) }
        }
        let bad = 'export default 1\n'
        for (let [args, more] of [
            [[], {}],
            [['--period', 'train', '--member', '1:0'], { period: 'train', member: '0x1:0' }],
            [['--subset', 'rand:0.5:1:0'], { subset: 'rand:0.5:0x1:0' }],
        ]) {
            let r = evalOf('bad.mjs', bad, ...args)
            assert.equal(r.status, 2)
            assert.deepEqual(r.row, { pick: 'bad.mjs', mode: 'quick', h: r.h, ok: false, code: 'PICK_SCAN', ...more })
        }
        //已用記憶體之上限設為恆超過者 ⇒ 等滿 evalMaxWaitSec 後照常評估, 該列記等待秒數
        let fpSet = path.join(root, 'settings.json')
        fs.writeFileSync(fpSet, JSON.stringify({ ...JSON.parse(read(fpSet)), resources: { ramUsedMaxGB: 0.1, evalMaxWaitSec: 3 } }))
        let r = evalOf('pick.mjs', 'export default function pick(ctx) { return [1, 4, 7, 10, 13, 16].map((s) => (s + ctx.k) % ctx.n) }\nexport function accept(sig, book) { return book.open < 3 }\n')
        assert.equal(r.status, 0)
        assert.deepEqual(Object.keys(r.row), ['pick', 'mode', 'h', 'waitedSec', 'ok', 'S', 'selHash'])
        assert(r.row.waitedSec >= 3 && r.row.h === r.h && r.row.ok === true, JSON.stringify(r.row))
    })
})
