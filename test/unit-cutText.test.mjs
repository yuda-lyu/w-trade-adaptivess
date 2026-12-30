import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { createRequire } from 'module'
import { cutText } from '../src/arsi/cutText.mjs'
import { errTextOf } from '../src/arsi/dispatchers.mjs'
import { infoOf } from '../src/domain/pickStore.mjs'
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
