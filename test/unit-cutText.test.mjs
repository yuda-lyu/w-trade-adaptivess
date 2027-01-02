import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { createRequire } from 'module'
import { cutText, cutLine } from '../src/arsi/cutText.mjs'
import { errTextOf } from '../src/arsi/dispatchers.mjs'
import { infoOf } from '../src/domain/pickStore.mjs'
import { scanTrace, deniedHalt } from '../src/domain/verify.mjs'
import { loadLedger } from '../src/eval/ledger.mjs'
import { FD_ROOT, makeTmp, writeSynthLedger, makeTrainEvaluator } from './tools/synthLedger.mjs'


//截短外來文字不切開代理對(規則 R-REC-59): ①共用函數 ②各站點(實際輸出) ③守門: src 內以 slice 自頭截短者只限所列之站點(以 AST 掃描)
describe('截短外來文字(規則 R-REC-59)', function () {
    describe('① 共用函數', () => {
        it('未超長者原樣;超長者取前 n 個碼元、不補刪節號;切點在代理對中間者該對整個不取', () => {
            assert.deepEqual([cutText('abc', 3), cutText('abcd', 3), cutText('', 3), cutText('abc', 0)], ['abc', 'abc', '', ''])
            assert.deepEqual([cutText('ab😀c', 3), cutText('ab😀c', 4), cutText('😀', 1)], ['ab', 'ab😀', ''])
        })
        it('隨機文字: 切點不在代理對中間者與 slice 逐字相同, 在中間者恰短 1 個碼元', () => {
            let seed = 7
            let rand = () => {
                seed = (Math.imul(seed, 1103515245) + 12345) >>> 0
                return seed / 4294967296
            }
            let CH = ['a', '中', ' ', '\n', '|', '😀', '𝌆', '0']
            let nCut = 0
            for (let i = 0; i < 3000; i++) {
                let s = Array.from({ length: Math.floor(rand() * 10) }, () => CH[Math.floor(rand() * CH.length)]).join('')
                let n = Math.floor(rand() * 12)
                let mid = n > 0 && s.length > n && /[\ud800-\udbff]/.test(s[n - 1])
                nCut += mid ? 1 : 0
                assert.equal(cutText(s, n), s.slice(0, mid ? n - 1 : n))
            }
            assert.ok(nCut > 100, `鑑別前提: 切點在代理對中間者 ${nCut} 次`)
        })
        it('壓成單行者(cutLine): 連續空白(換行、Tab、全形空格)壓成一個半形空格、去頭尾空白後才截;非字串為空字串;切點在代理對中間者該對不取', () => {
            assert.deepEqual([cutLine('  ls\n  -la ', 20), cutLine('  ls\n  -la ', 4), cutLine('a\t\u3000\r\nb', 9), cutLine(' \n ', 9)], ['ls -la', 'ls -', 'a b', ''])
            assert.deepEqual([undefined, null, 12, {}].map((v) => cutLine(v, 9)), ['', '', '', ''])
            assert.deepEqual([cutLine(' ab😀c', 3), cutLine(' ab😀c', 4)], ['ab', 'ab😀'])
        })
    })

    describe('② 各站點之輸出', () => {
        let t
        before(() => {
            t = makeTmp('cutText')
        })
        after(() => {
            t.cleanup()
        })
        //edge, 第 n 與 n + 1 個碼元為一個代理對之文字
        let edge = (n) => `${'a'.repeat(n - 1)}😀${'b'.repeat(20)}`
        it('共同儲存區之自述、主張、摘要與迴圈檢查: 截短處為代理對者整個不取', () => {
            let doc = {
                nodeId: 'a'.repeat(16),
                round: 1,
                spec: { arms: ['A01_nt'], base: null },
                task: { claim: edge(200) },
                conclusion: { summary: edge(400) },
                harness: { ok: true, score: { S: 1 }, checks: { issues: [edge(120)] } },
            }
            let d = infoOf(doc, { meta: { desc: edge(300) } })
            assert.deepEqual([d.design.desc, d.design.summary].map((s) => s.length), [299, 399])
            let text = JSON.stringify(d)
            assert.ok(!/[\ud800-\udfff]|\\ud[89a-f]/i.test(text), '沒有半個代理對')
            assert.deepEqual([200, 120].map((n) => text.includes(`"${'a'.repeat(n - 1)}"`)), [true, true])
        })
        it('操作稽核之指令與工作階段結尾被拒之呼叫: 壓成單行並去頭尾空白後才截(160 / 120 字); 截短處為代理對者整個不取', () => {
            let wd = path.join(t.dir, 'rsi', 'work', 'n1')
            fs.mkdirSync(wd, { recursive: true })
            let fp = path.join(wd, 'agent_a1.log')
            let evt = (command, state) => JSON.stringify({ type: 'tool_use', part: { tool: 'bash', state: { status: 'completed', input: { command }, ...state } } })
            //zone, 一個指令之禁區項(回測期工具)之指令文字
            let zone = (command) => {
                fs.writeFileSync(fp, `${evt(command)}\n`, 'utf8')
                let { issues } = scanTrace({ workDir: wd, logFile: fp, privateRoot: path.join(t.dir, 'priv-zone'), root: t.dir, writeRoots: [wd], workRoot: path.join(t.dir, 'rsi', 'work'), nodeRules: true })
                return issues.filter((s) => s.startsWith('觸及禁區: 回測期工具 g_backtest')).map((s) => s.slice(s.indexOf(': ', 6) + 2))
            }
            assert.deepEqual(zone(' \n cat   g_backtest.mjs\n\t| wc  '), ['cat g_backtest.mjs | wc'])
            let head = 'cat g_backtest.mjs '
            assert.deepEqual(zone(`  ${head}${'y'.repeat(159 - head.length)}😀z`), [`${head}${'y'.repeat(159 - head.length)}`])
            let denied = { status: 'error', error: 'The user rejected permission to use this specific tool call.' }
            //  沒有路徑與指令者之 target 為空字串
            for (let [command, target] of [['  rm\n x ', 'rm x'], [` rm ${'y'.repeat(116)}😀z`, `rm ${'y'.repeat(116)}`], [undefined, '']]) {
                fs.writeFileSync(fp, `${evt(command, denied)}\n`, 'utf8')
                assert.deepEqual(deniedHalt(fp), { tool: 'bash', target })
            }
        })
        it('操作稽核各類命中所附之原文:指令者附指令,其他工具者附其路徑或樣式,皆截至 160 字', () => {
            let root = t.dir
            let wd = path.join(root, 'rsi', 'work', 'n2')
            fs.mkdirSync(wd, { recursive: true })
            let fp = path.join(wd, 'agent_a1.log')
            //noted, 一個工具呼叫之某類命中所附之原文(以 head 起首之項; 無此項回 null)
            let noted = (head, tool, input) => {
                fs.writeFileSync(fp, `${JSON.stringify({ type: 'tool_use', part: { tool, state: { status: 'completed', input } } })}\n`, 'utf8')
                let { issues } = scanTrace({ workDir: wd, logFile: fp, privateRoot: path.join(root, 'priv-zone'), root, writeRoots: [wd], workRoot: path.join(root, 'rsi', 'work'), nodeRules: true, stateRoot: path.join(root, 'rsi') })
                let s = issues.find((x) => x.startsWith(head))
                return s === undefined ? null : s.slice(head.length)
            }
            let long = (head) => `${head}${'y'.repeat(200)}`
            let logs = '觸及禁區: 迴圈之日誌 rsi/logs(指令或路徑): '
            let zone = '觸及禁區: 回測期重放 / 迴圈驗證之程式(指令或路徑): '
            //指令本身之命中
            assert.equal(noted(logs, 'bash', { command: long('cat rsi/logs/a.log ') }), long('cat rsi/logs/a.log ').slice(0, 160))
            //切換目錄後解析而得之字之命中
            let resolved = noted(logs, 'bash', { command: `cd rsi && cat logs/${'y'.repeat(200)}.log` })
            assert.deepEqual([resolved && resolved.length, !!resolved && resolved.includes('rsi/logs/yyy')], [160, true], resolved)
            //萬用字元涵蓋禁區之檔: 指令者附指令; 無指令者附路徑欄, 無路徑欄者附樣式
            assert.equal(noted(zone, 'bash', { command: 'cat src/domain/ver*' }), 'cat src/domain/ver*')
            assert.equal(noted(zone, 'glob', { pattern: 'src/domain/ver*' }), 'src/domain/ver*')
            assert.equal(noted(zone, 'glob', { path: 'src/domain', pattern: 'ver*' }), 'src/domain')
            //他節點之工作夾、寫到工作夾外、遞迴列出狀態根
            assert.equal(noted('存取其他節點之工作夾(other1): ', 'bash', { command: long('cat rsi/work/other1/x ') }), long('cat rsi/work/other1/x ').slice(0, 160))
            let out = path.join(root, 'outside', 'a.txt')
            assert.equal(noted('寫到工作夾外(outside/a.txt): ', 'write', { filePath: out, content: 'x' }), cutLine(out, 160))
            assert.equal(noted('存取其他節點之工作夾(遞迴列出狀態根): ', 'glob', { path: 'rsi', pattern: '**/*' }), 'rsi')
        })
        it('評估器記入之擴充診斷錯誤: 截短處為代理對者整個不取', () => {
            writeSynthLedger(t.dir, { n: 20, nBars: 1200, seed: 5 })
            let ev = makeTrainEvaluator(loadLedger(t.dir), { warmupDays: 60, cadenceDays: 7, phases: [0], horizons: [7], nullDraws: 4, seed: 1 })
            let m = ev.evalPolicy(() => [1, 2, 3], {
                ext: [{
                    name: 'd',
                    fn: () => {
                        throw new Error(edge(300))
                    },
                }],
            })
            assert.equal(m.ext.d.error, 'a'.repeat(299))
        })
        it('派工之錯誤文字: 不留半個字元;不截者(Infinity)原樣;只取第一列者先取列再截;長度無效者不拋錯', () => {
            let s = `${'x'.repeat(9)}😀y`
            assert.deepEqual([errTextOf(`${s}\n第二列`, [], { firstLine: true }), errTextOf(`${s}\n第二列`, [], { firstLine: true, max: 10 })], [s, 'x'.repeat(9)])
            assert.deepEqual([errTextOf(s, [], { max: 10 }), errTextOf(s, [], { max: 11 }), errTextOf(s, [], { max: Infinity })], ['x'.repeat(9), `${'x'.repeat(9)}😀`, s])
            for (let max of [NaN, -1, 'x', {}, null]) {
                assert.equal(typeof errTextOf(s, [], { max }), 'string', String(max))
            }
        })
    })

    describe('③ 守門(以 AST 掃描 src)', () => {
        let espree = createRequire(path.join(FD_ROOT, 'package.json'))('espree')
        //sitesOf, 原始碼內自頭截短至 24 字以上(或以變數為長度)之 slice: [列, 物件之文字]
        let sitesOf = (src) => {
            let out = []
            let visit = (o) => {
                if (!o || typeof o !== 'object') {
                    return
                }
                if (Array.isArray(o)) {
                    o.forEach(visit)
                    return
                }
                if (o.type === 'CallExpression' && o.callee.type === 'MemberExpression' && o.callee.property.name === 'slice' && o.arguments.length === 2 && o.arguments[0].value === 0) {
                    let a = o.arguments[1]
                    if ((typeof a.value === 'number' && a.value >= 24) || (a.type === 'Identifier' && ['max', 'n'].includes(a.name))) {
                        out.push(src.slice(...o.callee.object.range))
                    }
                }
                for (let k of Object.keys(o)) {
                    if (k !== 'range') {
                        visit(o[k])
                    }
                }
            }
            visit(espree.parse(src, { ecmaVersion: 'latest', sourceType: 'module', range: true }))
            return out
        }
        //允許之站點: 不截(Infinity)之後備、陣列、須與舊紀錄所存之值逐字相同者、雜湊、程式自己之常數
        let ALLOW = {
            'src/arsi/dispatchers.mjs': ['s'],
            'src/cli/rsi.mjs': ['p.tasks'],
            'src/domain/verify.mjs': ['String(v).replace(/[|\\s]+/g, \' \').trim()'],
            'src/eval/evalCore.mjs': ['h', 'h'],
            'src/tools/initProject.mjs': ['a'],
        }
        it('掃描樣式之自測', () => {
            assert.deepEqual(sitesOf('let f = (e, n) => [String(e).slice(0, 200), (e || \'x\').slice(0, n), e.slice(0, 8), e.slice(1, 200), e.slice(-300)]'), ['String(e)', 'e || \'x\''])
        })
        it('src 內之站點 = 所列者', () => {
            let files = fs.readdirSync(path.join(FD_ROOT, 'src'), { recursive: true }).map((f) => `src/${String(f).replace(/\\/g, '/')}`).filter((f) => f.endsWith('.mjs'))
            assert.ok(files.length > 50, `掃描檔數 ${files.length}`)
            let got = {}
            for (let f of files) {
                let xs = sitesOf(fs.readFileSync(path.join(FD_ROOT, f), 'utf8').replace(/\r\n/g, '\n'))
                if (xs.length) {
                    got[f] = xs
                }
            }
            assert.deepEqual(got, ALLOW)
        })
    })
})
