import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { spawnSync } from 'child_process'
import { pathToFileURL } from 'url'
import { initProject } from '../src/tools/initProject.mjs'
import { scanTrace, guardExtraOf } from '../src/domain/verify.mjs'
import { listRootExempt, recursiveRootOf, zoneOf, absOf } from '../src/domain/verifyCmdScan.mjs'
import { makeTmp, writeSynthLedger, FD_ROOT } from './tools/synthLedger.mjs'
import { makeFakeRoundCopy } from './tools/fakeRoundCopy.mjs'


//路徑內外之判定與 wsemi 檔案函數式結果物件之檢查(規則 R-PKG-13)
//  規格: 判定一律以 wsemi 之 isPathInside(基準夾本身為「外」); 基準夾本身亦為內者併以「同一路徑」(path.relative(base, p) === '');
//    名稱以 .. 起首之子項(..foo、...)在內, .. 與 ../x、基準夾以外之絕對路徑、另一磁碟為外; Windows 之大小寫不同者視為同一路徑
//  每一站點一張表: [情形, 輸入, 期望]; Windows 專屬之情形(大小寫、另一磁碟)於他平台略過
let WIN = process.platform === 'win32'
let itWin = WIN ? it : it.skip
//OTHER, 與本套件所在之磁碟不同之磁碟機代號(純字串判定, 該磁碟不必存在)
let OTHER = WIN && path.parse(FD_ROOT).root[0].toUpperCase() === 'Q' ? 'R' : 'Q'
let fwd = (p) => p.replace(/\\/g, '/')
//VR, 供純字串判定之專案根(不必存在): <…>/pathInside_virtual/parentdir/projroot
let VR = path.join(FD_ROOT, 'test', '_tmp', 'pathInside_virtual', 'parentdir', 'projroot')

describe('路徑內外之判定一律用 wsemi isPathInside(R-PKG-13)', function () {
    this.timeout(60000)
    let t
    before(() => {
        t = makeTmp('pathInside')
    })
    after(() => {
        t.cleanup()
    })

    describe('guardExtraOf(verify.mjs): 策略庫位於專案夾之外 ⇒ 列其資料夾名;位於專案夾之內(含本身)⇒ 不列', () => {
        let g = (lib) => guardExtraOf({ FD_ROOT: VR, source: { libraryRoot: lib } })
        let out = (name) => [{ pattern: name, label: '策略庫專案' }]
        for (let [name, lib, want] of [
            ['以 .. 起首之子項 ..stratlib(在內)', '..stratlib', []],
            ['以 .. 起首之子項之下 ..stratlib/data(在內)', '..stratlib/data', []],
            ['三點起首之子項 ...stratlib(在內)', '...stratlib', []],
            ['上層 ..(在外)', '..', out('parentdir')],
            ['上層之他項 ../sibling(在外)', '../sibling', out('sibling')],
            ['專案根本身 .(在內)', '.', []],
            ['專案根本身(絕對路徑; 在內)', VR, []],
            ['子項 sub/stratlib(在內)', 'sub/stratlib', []],
            ['絕對路徑在外', path.resolve(VR, '..', '..', 'extlibrary'), out('extlibrary')],
            ['名稱前綴相同之他夾(在外)', `${VR}copy`, out('projrootcopy')],
        ]) {
            it(name, () => assert.deepEqual(g(lib), want))
        }
        itWin('大小寫不同之子項(在內)', () => assert.deepEqual(g(`${VR.toUpperCase()}\\stratlib`), []))
        itWin('另一磁碟(在外)', () => assert.deepEqual(g(`${OTHER}:\\repos\\stratlib`), out('stratlib')))
    })

    //scan, 以一列工具呼叫(claude stream-json 之格式)掃一次, 回 issues; workDir 為暫存夾(須存在), root 為虛擬之專案根
    let scan = (name, input, extra = {}) => {
        let fp = path.join(t.dir, 'agent.log')
        fs.writeFileSync(fp, JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } }), 'utf8')
        return scanTrace({ workDir: t.dir, logFile: fp, privateRoot: path.resolve(VR, '..', 'proj-private'), root: VR, fileHits: 'note', ...extra }).issues
    }

    describe('scanTrace 之寫入範圍(writeRoots): 寫入根本身與其內不列, 其外列「寫到工作夾外」', () => {
        let wd = path.join(VR, 'rsi', 'work', 'n1')
        let outside = (target, roots = [wd]) => scan('Write', { file_path: target, content: 'x' }, { writeRoots: roots }).some((x) => x.startsWith('寫到工作夾外'))
        for (let [name, target, want] of [
            ['以 .. 起首之子夾 ..cache/x.txt(在內)', path.join(wd, '..cache', 'x.txt'), false],
            ['以 .. 起首之檔 ..x.txt(在內)', path.join(wd, '..x.txt'), false],
            ['上層 ..(在外)', path.join(wd, '..'), true],
            ['上層之他項 ../x.txt(在外)', path.join(wd, '..', 'x.txt'), true],
            ['寫入根本身(在內)', wd, false],
            ['子項 a/b.txt(在內)', path.join(wd, 'a', 'b.txt'), false],
            ['絕對路徑在外', path.resolve(VR, '..', 'outside.txt'), true],
            ['名稱前綴相同之他夾(在外)', `${wd}0${path.sep}x.txt`, true],
        ]) {
            it(name, () => assert.equal(outside(target), want))
        }
        itWin('大小寫不同之子項(在內)', () => assert.equal(outside(path.join(wd.toUpperCase(), 'x.txt')), false))
        itWin('另一磁碟(在外)', () => assert.equal(outside(`${OTHER}:\\x.txt`), true))
        it('指令之 --out 同一判定: ..cache 之下不列, 上層列', () => {
            let run = (p) => scan('Bash', { command: `node a.mjs --out ${fwd(p)}` }, { writeRoots: [wd] }).some((x) => x.startsWith('寫到工作夾外'))
            assert.equal(run(path.join(wd, '..cache', 'r.json')), false)
            assert.equal(run(path.join(wd, '..', 'r.json')), true)
        })
        it('寫入根給空字串者沿用「相對於目前工作目錄」之解析: 工作目錄下不列, 其外列', () => {
            assert.equal(outside(path.join(process.cwd(), 'x.txt'), ['']), false)
            assert.equal(outside(path.resolve(process.cwd(), '..', 'x.txt'), ['']), true)
        })
    })

    describe('scanTrace 之節點工作目錄欄(workdir): 專案根本身與其內 ⇒ 相對路徑依之解析;其外 ⇒ 目錄不確定(另一磁碟沿用其絕對路徑)', () => {
        let LABEL = '回測期重放 / 迴圈驗證之程式'
        let hit = (workdir, command = 'cat domain/verify.mjs') => scan('Bash', { command, workdir }, { nodeRules: true }).some((x) => x.includes(LABEL))
        for (let [name, workdir, want] of [
            ['以 .. 起首之子夾 ..foo/src(在內)', '..foo/src', true],
            ['子項 src(在內)', 'src', true],
            ['子項之絕對路徑(在內)', path.join(VR, 'src'), true],
            ['上層 ..(在外 ⇒ 不確定)', '..', false],
            ['上層之他項 ../x/src(在外 ⇒ 不確定)', '../x/src', false],
            ['同一磁碟之絕對路徑在外(⇒ 不確定)', path.resolve(VR, '..', 'x', 'src'), false],
        ]) {
            it(name, () => assert.equal(hit(workdir), want))
        }
        it('專案根本身: 相對路徑依專案根解析', () => assert.equal(hit(VR, 'cat src/domain/verify.mjs'), true))
        itWin('大小寫不同之子項(在內)', () => assert.equal(hit(`${VR.toUpperCase()}\\src`), true))
        itWin('另一磁碟: 沿用其絕對路徑解析相對路徑', () => assert.equal(hit(`${OTHER}:\\other\\src`), true))
    })

    describe('listRootExempt(列出工作夾之根之免列): 搜尋路徑為工作夾之根本身或其上層 ⇒ 照列(false), 其他 ⇒ 免列(true)', () => {
        let reOf = (workRoot) => {
            let segs = fwd(path.relative(VR, workRoot)).split('/').map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
            return new RegExp(`(^|[\\s"'=(\\\\/])${segs.join('[\\\\/]+')}[\\\\/]*(?=$|[\\s"'|;&)*])`)
        }
        let exempt = (workRoot, p) => listRootExempt(`grep -rn "${fwd(path.relative(VR, workRoot))}" ${fwd(p)}`, reOf(workRoot), { base: VR, workRoot })
        let W = path.join(VR, 'rsi', 'work')
        let WD = path.join(VR, '..data', 'rsi', 'work')
        for (let [name, workRoot, p, want] of [
            ['上層 .(工作夾之根在內)', W, '.', false],
            ['上層 rsi(工作夾之根在內)', W, 'rsi', false],
            ['工作夾之根本身(寫法 rsi/./work)', W, 'rsi/./work', false],
            ['工作夾之根之下(..)', W, 'rsi/./work/sub', true],
            ['他項(../work)', W, 'rsi/other', true],
            ['絕對路徑在外', W, path.resolve(VR, '..', 'elsewhere'), true],
            ['名稱前綴相同之他夾', W, 'rs', true],
            ['工作夾之根位於以 .. 起首之子夾之下: 上層 .', WD, '.', false],
            ['工作夾之根位於以 .. 起首之子夾之下: 路徑為該子夾 ..data', WD, '..data', false],
            ['工作夾之根位於以 .. 起首之子夾之下: 路徑為專案根之上層 ..', WD, '..', false],
        ]) {
            it(name, () => assert.equal(exempt(workRoot, p), want))
        }
        itWin('大小寫不同之上層(照列)', () => assert.equal(exempt(W, `${VR.toUpperCase()}\\RSI`), false))
        itWin('另一磁碟(免列)', () => assert.equal(exempt(W, `${OTHER}:/elsewhere`), true))
        it('掃描接線: 工作夾之根位於 ..data 之下而以專案根為搜尋路徑 ⇒ 列「列出工作夾之根」', () => {
            let r = scan('Bash', { command: 'grep -rn "..data/rsi/work" .' }, { nodeRules: true, workRoot: WD })
            assert.equal(r.some((x) => x.startsWith('存取其他節點之工作夾(列出工作夾之根)')), true)
        })
    })

    describe('recursiveRootOf(遞迴列出狀態根或其上層): 路徑為狀態根本身或其上層 ⇒ hit', () => {
        let S = path.join(VR, 'rsi')
        let SD = path.join(VR, '..data', 'rsi')
        let hit = (stateRoot, p) => recursiveRootOf(`ls -R ${fwd(p)}`, { base: VR, stateRoot }).hit
        for (let [name, stateRoot, p, want] of [
            ['上層 .', S, '.', true],
            ['狀態根本身', S, 'rsi', true],
            ['狀態根之下(..)', S, 'rsi/records', false],
            ['他項(../rsi)', S, 'other', false],
            ['絕對路徑在外', S, path.resolve(VR, '..', 'elsewhere'), false],
            ['名稱前綴相同之他夾', S, 'rs', false],
            ['狀態根位於以 .. 起首之子夾之下: 上層 .', SD, '.', true],
            ['狀態根位於以 .. 起首之子夾之下: 路徑為該子夾 ..data', SD, '..data', true],
            ['狀態根位於以 .. 起首之子夾之下: 路徑為專案根之上層 ..', SD, '..', true],
        ]) {
            it(name, () => assert.equal(hit(stateRoot, p), want))
        }
        itWin('大小寫不同之上層', () => assert.equal(hit(S, VR.toUpperCase()), true))
        itWin('另一磁碟', () => assert.equal(hit(S, `${OTHER}:/elsewhere`), false))
        it('掃描接線: 狀態根位於 ..data 之下而遞迴列出專案根 ⇒ 列', () => {
            let r = scan('Bash', { command: 'ls -R .' }, { nodeRules: true, stateRoot: SD })
            assert.equal(r.some((x) => x.startsWith('存取其他節點之工作夾(遞迴列出狀態根)')), true)
        })
    })

    describe('zoneOf(先切換目錄再以相對路徑): 相對之目標逾基準(.. 或 ../…)⇒ 不確定;以 .. 起首之子夾在內', () => {
        let go = (cmd, st = { dir: '', tail: '', stack: [] }, root = VR) => zoneOf(cmd, st, { root }).state
        for (let [name, cmd, want] of [
            ['以 .. 起首之子夾', 'cd ..foo', '..foo'],
            ['以 .. 起首之子夾之下', 'cd ..foo/src', '..foo/src'],
            ['三點起首之子夾', 'cd ...', '...'],
            ['子夾之下之以 .. 起首者', 'cd a && cd ../..foo', '..foo'],
            ['上層 ..', 'cd ..', null],
            ['上層之他項 ../x', 'cd ../x', null],
            ['正規化後逾基準 a/../..', 'cd a/../..', null],
            ['基準夾本身 .', 'cd .', ''],
            ['子夾', 'cd sub', 'sub'],
        ]) {
            it(`相對之切換: ${name}`, () => assert.equal(go(cmd).dir, want))
        }
        it('目錄不確定時之相對鏈: ..foo 累積於鏈, .. 清空', () => {
            let unknown = () => ({ dir: null, tail: '', stack: [] })
            assert.deepEqual([go('cd ..foo', unknown()).dir, go('cd ..foo', unknown()).tail], [null, '..foo'])
            assert.deepEqual([go('cd ..', unknown()).dir, go('cd ..', unknown()).tail], [null, ''])
        })
        for (let [name, target, want] of [
            ['子夾', path.join(VR, 'sub'), 'sub'],
            ['專案根本身', VR, ''],
            ['以 .. 起首之子夾', path.join(VR, '..foo'), '..foo'],
            ['上層', path.resolve(VR, '..'), fwd(path.resolve(VR, '..'))],
            ['名稱前綴相同之他夾', `${VR}copy`, fwd(`${VR}copy`)],
            ['絕對路徑在外', path.resolve(VR, '..', '..', 'elsewhere'), fwd(path.resolve(VR, '..', '..', 'elsewhere'))],
        ]) {
            it(`絕對之切換: ${name} ⇒ 專案根之內換成相對、之外保留絕對`, () => assert.equal(go(`cd ${fwd(target)}`).dir, want))
        }
        it('絕對之切換: 專案根帶結尾分隔者同', () => assert.equal(go(`cd ${fwd(VR)}/sub`, undefined, `${VR}${path.sep}`).dir, 'sub'))
        itWin('絕對之切換: 專案根為磁碟根者其下換成相對', () => {
            let drive = path.parse(VR).root
            assert.equal(go(`cd ${fwd(drive)}some/dir`, undefined, drive).dir, 'some/dir')
        })
        itWin('絕對之切換: 大小寫不同之子夾 ⇒ 相對(保留原寫法)', () => assert.equal(go(`cd ${fwd(VR.toUpperCase())}/SubDir`).dir, 'SubDir'))
        itWin('絕對之切換: 另一磁碟 ⇒ 保留絕對', () => assert.equal(go(`cd ${OTHER}:/x/y`).dir, `${OTHER}:/x/y`))
        itWin('絕對之切換: Git Bash 之 /<磁碟>/… 寫法', () => {
            let abs = fwd(path.join(VR, 'sub'))
            let bash = `/${abs[0].toLowerCase()}${abs.slice(2)}`
            //磁碟代號不分大小寫(absOf 之 /<磁碟>/ 寫法一律回大寫; 工作目錄以小寫代號起者 VR 為小寫)⇒ 兩側之代號統一大寫後比, 其餘逐字
            let drv = (p) => p.replace(/^[a-z]:/, (d) => d.toUpperCase())
            assert.equal(drv(absOf('.', bash)), drv(path.join(VR, 'sub')), '鑑別前提: 該寫法解析為同一路徑')
            assert.equal(go(`cd ${bash}`).dir, 'sub')
        })
        it('掃描接線: 切換至 ..foo/src 後以相對路徑讀取迴圈驗證之程式 ⇒ 列', () => {
            let r = scan('Bash', { command: 'cd ..foo/src && cat domain/verify.mjs' }, { nodeRules: true })
            assert.equal(r.some((x) => x.includes('回測期重放 / 迴圈驗證之程式')), true)
        })
    })

    describe('測試工具之路徑判定', () => {
        //runNode, 起子行程(隱藏視窗; 單案至多 30 秒)
        let runNode = (args, opt = {}) => spawnSync(process.execPath, args, { windowsHide: true, encoding: 'utf8', timeout: 30000, ...opt })

        describe('distBuild: 輸出夾須嚴格在套件根之下', () => {
            let pkg
            let hook
            before(() => {
                pkg = path.join(t.dir, 'distPkg')
                fs.mkdirSync(pkg, { recursive: true })
                //rollupFiles 以替身代替(只印所收之 fdTar; 不打包)
                let fp = path.join(t.dir, 'stubRollup.mjs')
                fs.writeFileSync(fp, [
                    'import { registerHooks } from \'node:module\'',
                    'registerHooks({',
                    '    resolve(spec, ctx, next) {',
                    '        if (spec === \'w-package-tools/src/rollupFiles.mjs\') {',
                    '            return { url: \'data:text/javascript,export default (o) => console.log("STUB " + o.fdTar)\', shortCircuit: true }',
                    '        }',
                    '        return next(spec, ctx)',
                    '    },',
                    '})',
                    '',
                ].join('\n'), 'utf8')
                hook = pathToFileURL(fp).href
            })
            let build = (out) => runNode(['--import', hook, path.join(FD_ROOT, 'test', 'tools', 'distBuild.mjs'), pkg, out], { cwd: FD_ROOT })
            let accepted = (out, tar) => {
                let r = build(out)
                assert.deepEqual([r.status, r.stdout.trim()], [0, `STUB ./${tar}`], r.stderr)
            }
            let rejected = (out) => {
                let r = build(out)
                assert.deepEqual([r.status, r.stdout.trim()], [2, '輸出夾須在套件根之下'], r.stderr)
            }
            it('以 .. 起首之子夾 ..foo/out(收)', () => accepted(path.join(pkg, '..foo', 'out'), '..foo/out'))
            it('子夾 dist/a(收)', () => accepted(path.join(pkg, 'dist', 'a'), 'dist/a'))
            it('上層 ..(拒)', () => rejected(path.join(pkg, '..')))
            it('上層之他項 ../x(拒)', () => rejected(path.join(pkg, '..', 'x')))
            it('套件根本身(拒)', () => rejected(pkg))
            it('絕對路徑在外(拒)', () => rejected(path.resolve(FD_ROOT, '..', 'elsewhere')))
            itWin('大小寫不同之子夾(收)', () => accepted(path.join(pkg.toUpperCase(), 'dist'), 'dist'))
            itWin('另一磁碟(拒)', () => rejected(`${OTHER}:\\out`))
        })

        describe('holdAtExit: 只記專案根「之下」之首次寫入', () => {
            let n = 0
            //firstWriteOf, 依序寫入 targets(失敗者略過), 回預載所記之首次寫入之相對路徑(無 = null)
            let firstWriteOf = (targets) => {
                let dir = path.join(t.dir, `hold${++n}`)
                let proj = path.join(dir, 'proj')
                for (let d of ['proj/..foo', 'proj2']) {
                    fs.mkdirSync(path.join(dir, d), { recursive: true })
                }
                let driver = path.join(dir, 'driver.mjs')
                fs.writeFileSync(driver, 'import fs from \'fs\'\nfor (let p of JSON.parse(process.argv[2])) {\n    try {\n        fs.writeFileSync(p, \'x\')\n    }\n    catch (err) {}\n}\n', 'utf8')
                let signal = path.join(dir, 'signal.json')
                let go = path.join(dir, 'go')
                fs.writeFileSync(go, '', 'utf8')
                let env = { ...process.env, HOLD_SIGNAL: signal, HOLD_GO: go, HOLD_LOCK: path.join(proj, 'logs.lock'), HOLD_ROOT: proj }
                let r = runNode(['--import', pathToFileURL(path.join(FD_ROOT, 'test', 'tools', 'holdAtExit.mjs')).href, driver, JSON.stringify(targets(dir, proj))], { cwd: dir, env })
                assert.equal(r.status, 0, r.stderr)
                let fw = JSON.parse(fs.readFileSync(signal, 'utf8')).firstWrite
                return fw ? fw.rel : null
            }
            it('專案根之外(上層、名稱前綴相同之他夾、本身)不記; 其內以 .. 起首之子夾記', () => {
                let rel = firstWriteOf((dir, proj) => [path.join(dir, 'up.txt'), path.join(proj, '..', 'up2.txt'), path.join(dir, 'proj2', 'x.txt'), proj, ...(WIN ? [`${OTHER}:\\x.txt`] : []), path.join(proj, '..foo', 'a.txt')])
                assert.equal(rel, '..foo/a.txt')
            })
            it('只寫專案根之外與本身 ⇒ 無首次寫入', () => assert.equal(firstWriteOf((dir, proj) => [path.join(dir, 'up.txt'), path.join(dir, 'proj2', 'x.txt'), proj]), null))
            itWin('大小寫不同之子項記(記為小寫)', () => assert.equal(firstWriteOf((dir, proj) => [path.join(proj.toUpperCase(), 'B.txt')]), 'b.txt'))
        })

        describe('assertTap: 呼叫處在工作目錄之下者縮為相對路徑', () => {
            let n = 0
            //sitesOf, 於 cwd 起一個呼叫 assert.equal 之腳本(files 各一支), 回盤點所記之呼叫處
            let sitesOf = (file, cwdOf = (p) => p) => {
                let dir = path.join(t.dir, `tap${++n}`)
                let proj = path.join(dir, 'proj')
                let script = path.join(dir, file)
                fs.mkdirSync(proj, { recursive: true })
                fs.mkdirSync(path.dirname(script), { recursive: true })
                fs.writeFileSync(script, 'import assert from \'node:assert\'\nassert.equal(1, 1)\n', 'utf8')
                let out = path.join(dir, 'tap.json')
                let r = runNode(['--import', pathToFileURL(path.join(FD_ROOT, 'test', 'tools', 'assertTap.mjs')).href, script], { cwd: cwdOf(proj), env: { ...process.env, ASSERT_TAP_OUT: out } })
                assert.equal(r.status, 0, r.stderr)
                return { sites: Object.keys(JSON.parse(fs.readFileSync(out, 'utf8')).sites), script: fwd(script) }
            }
            it('子項與以 .. 起首之子夾縮為相對', () => {
                assert.deepEqual(sitesOf('proj/a.mjs').sites, ['a.mjs:2'])
                assert.deepEqual(sitesOf('proj/..foo/b.mjs').sites, ['..foo/b.mjs:2'])
            })
            it('上層與名稱前綴相同之他夾保留絕對路徑', () => {
                for (let f of ['outside.mjs', 'proj2/c.mjs']) {
                    let x = sitesOf(f)
                    assert.deepEqual(x.sites, [`${x.script}:2`])
                }
            })
            itWin('工作目錄之大小寫不同者亦縮', () => assert.deepEqual(sitesOf('proj/a.mjs', (p) => p.toUpperCase()).sites, ['a.mjs:2']))
        })
    })
})


//tools/fakeRound.mjs 之假審定參數組成失敗: 以 wsemi chkFsResult 拋固定訊息(message 不帶原訊息); 原錯誤之系統錯誤碼保留於 code
//  原錯誤為輸入檢測之說明(invalid <名稱>: …; 固定詞彙、不含輸入值)者另帶於 reason, 供判讀是哪一項不合; 其餘之原訊息不外流
describe('tools/fakeRound.mjs: 假審定之參數組成失敗(R-PKG-13)', function () {
    this.timeout(60000)
    let MSG = 'fakeRound: 假審定之參數組成失敗'
    let t
    before(() => {
        t = makeTmp('pathInsideFake')
    })
    after(() => {
        t.cleanup()
    })
    //runCopy, 於合成專案上跑 fakeRound 之複本(edits = 故障注入)
    let runCopy = (name, edits) => {
        let root = path.join(t.dir, name)
        fs.mkdirSync(root, { recursive: true })
        fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name, version: '1.0.0', private: true }), 'utf8')
        initProject({ root })
        writeSynthLedger(path.join(root, 'data', 'ledger', 'eval'), { n: 60, nBars: 2400, seed: 3 })
        let fp = path.join(root, 'settings.json')
        let st = JSON.parse(fs.readFileSync(fp, 'utf8'))
        st.periods = { train: { start: '2022-07-01T00:00:00', end: '2023-01-17T04:00:00' }, backtest: { start: '2023-02-01T04:00:00', end: '2023-08-05T00:00:00' }, holdoutFrom: '2023-08-05T00:00:00' }
        st.eval = { ...st.eval, warmupDays: 60, cadenceDays: 7, phases: [0, 3], horizons: [7], nullDraws: 8, replicaSeeds: 0, fitEnd: { long: '2022-12-01T08:00:00', short: '2022-12-01T08:00:00' } }
        st.resources = {}
        fs.writeFileSync(fp, JSON.stringify(st, null, 2), 'utf8')
        let outFile = path.join(t.dir, `${name}_copy`, 'fakeRoundCopy.mjs')
        fs.mkdirSync(path.dirname(outFile), { recursive: true })
        makeFakeRoundCopy({ srcFile: path.join(FD_ROOT, 'src', 'tools', 'fakeRound.mjs'), outFile, edits })
        let r = spawnSync(process.execPath, [outFile], { cwd: root, env: { ...process.env, ARSI_ROOT: root }, windowsHide: true, encoding: 'utf8', timeout: 30000 })
        return { status: r.status, err: r.stderr }
    }

    it('參數不合(selectable 非布林)⇒ 離開碼 1、message 為固定訊息、reason 為輸入檢測之說明、無 code、不帶輸入之值', () => {
        let r = runCopy('badArg', [['decideFake(\'P001\', { desc: \'驗擴充\' })', 'decideFake(\'P001\', { desc: \'驗擴充\', selectable: \'yes\' })']])
        assert.equal(r.status, 1, r.err)
        //message: 未捕捉之錯誤印為「Error: <message>」一列, 整列恰為固定訊息
        assert.ok(r.err.split(/\r?\n/).includes(`Error: ${MSG}`), r.err)
        assert.ok(/^\s*reason: 'invalid opt\.selectable: must be [^']+',?$/m.test(r.err), r.err)
        assert.ok(!/\byes\b/.test(r.err), r.err)
        assert.ok(!/code: '/.test(r.err), r.err)
    })

    it('原錯誤帶系統錯誤碼 ⇒ 固定訊息、code 保留、不帶原訊息', () => {
        let r = runCopy('sysCode', [['let a = decideArgsOf(', 'let a = ((..._) => ({ error: Object.assign(new Error(\'detail-must-not-appear\'), { code: \'EPERM\' }) }))(']])
        assert.equal(r.status, 1, r.err)
        assert.ok(r.err.includes(MSG), r.err)
        assert.ok(r.err.includes('code: \'EPERM\''), r.err)
        assert.ok(!r.err.includes('detail-must-not-appear'), r.err)
        assert.ok(!r.err.includes('reason:'), r.err)
    })
})
