import assert from 'assert/strict'
import vm from 'vm'
import { isPlain } from '../src/arsi/inputs.mjs'
import { runRounds } from '../src/arsi/runner.mjs'
import { checkNodeAgentPart, renderNodeMd } from '../src/arsi/records.mjs'
import { maxArmsOf } from '../src/arsi/rsiNums.mjs'
import { normUnit } from '../src/eval/unit.mjs'
import { crossOf } from '../src/domain/pickStore.mjs'
import { registryOf, sameKey } from '../src/domain/fillPlan.mjs'
import { sideReadCfgOf } from '../src/domain/sideRead.mjs'
import { exposureCfgOf } from '../src/domain/verifyExposure.mjs'
import { memberCheckOf } from '../src/domain/verifyMember.mjs'
import { makeTmp } from './tools/synthLedger.mjs'
import { makeSynthProject, runEntry } from './tools/synthProject.mjs'


//一般物件之判定(單一實作為 wsemi isPlainObj: 原型為 Object.prototype〔含其他 realm〕或 null)於各站點之接線; 及兩處呈現(盤點工具之中位數、節點文件表格之儲存格)
//  鑑別: 類別實例帶有效之欄位 —— 誤收者會採用其值(裸 Map 無該欄, 收與不收之結果相同)
describe('一般物件之判定與呈現', function () {
    this.timeout(120000)
    class Box {}
    let boxed = (o) => Object.assign(new Box(), o)

    it('其他 realm(vm)之一般物件照收:isPlain 為真,runRounds 之結果同本 realm 之物件', async () => {
        let o = vm.runInNewContext('({ rounds: 2 })')
        assert.notEqual(Object.getPrototypeOf(o), Object.prototype, '前提: 非本 realm 之原型')
        assert.equal(isPlain(o), true)
        let runRound = async ({ index }) => ({ index })
        o.runRound = runRound
        assert.deepEqual(await runRounds(o), await runRounds({ rounds: 2, runRound }))
        for (let v of [[], new Map(), new Date(0), boxed({}), null, () => 0]) {
            assert.equal(isPlain(v), false)
        }
    })

    it('normUnit:Map、Date、類別實例 ⇒ invalid unit;rule 為 Map 或類別實例 ⇒ invalid unit.rule;無原型之物件照收', () => {
        let u = { rule: { stepSize: 0.001, minQty: 0.001, minNotional: 20 }, uIni: 10000 }
        for (let v of [new Map(), new Date(0), boxed(u)]) {
            assert.throws(() => normUnit(v), { message: 'invalid unit: must be an object { rule, buffer, uIni } or null' })
        }
        for (let rule of [new Map(), boxed(u.rule)]) {
            assert.throws(() => normUnit({ ...u, rule }), { message: 'invalid unit.rule: must be an object { stepSize, minQty, minNotional }' })
        }
        assert.deepEqual(normUnit(Object.assign(Object.create(null), u)), normUnit(u))
    })

    it('其他標的之正負號檔(crossOf):帶 items 之 Map、類別實例之 items ⇒ null;段為類別實例者忽略並計數', () => {
        let items = { a1: { backtest: { perf: '+' } } }
        assert.equal(crossOf(Object.assign(new Map(), { items })), null)
        assert.equal(crossOf({ items: boxed(items) }), null)
        let cr = crossOf({ items: { a1: { backtest: boxed({ perf: '+' }) } } })
        assert.equal(cr.signsOf('a1').backtest.perf, null)
        assert.equal(cr.ignored(), 1)
        assert.equal(crossOf({ items }).signsOf('a1').backtest.perf, '+', '對照')
    })

    it('設定與附算之鍵:類別實例視為未給(用預設、判為不同鍵、當作無前次登錄)', () => {
        for (let [name, f, o, get] of [
            ['maxArmsOf', maxArmsOf, { maxArmsPerNode: 9 }, (r) => r],
            ['sideReadCfgOf', sideReadCfgOf, { top: 77 }, (r) => r.top],
            ['exposureCfgOf', exposureCfgOf, { minShift: 0.77 }, (r) => r.minShift],
            ['memberCheckOf', memberCheckOf, { minRetention: 0.77 }, (r) => r.minRetention],
        ]) {
            assert.equal(get(f(o)), Object.values(o)[0], `${name}: 對照`)
            assert.deepEqual(f(boxed(o)), f(undefined), name)
        }
        let k = { pick: 'a', evaluator: 'e' }
        assert.deepEqual([sameKey(k, k), sameKey(boxed(k), k), sameKey(k, boxed(k))], [true, false, false])
        let prev = { a: { hash: 'h1', since: 's' } }
        let reg = (p) => registryOf(p, [{ name: 'a', hash: 'h1' }], 'now').a.since
        assert.deepEqual([reg(prev), reg(boxed(prev)), reg({ a: boxed(prev.a) })], ['s', null, 'now'])
    })

    it('節點文件之檢查:類別實例 ⇒ 不是 JSON 物件', () => {
        assert.deepEqual(checkNodeAgentPart(boxed({ plan: {} })), ['節點文件不是 JSON 物件'])
        assert.notDeepEqual(checkNodeAgentPart({ plan: {} }), ['節點文件不是 JSON 物件'], '對照')
    })

    it('節點文件之表格:值含換行者併為一列;數字與無換行者原樣(連續空白不壓縮);豎線原樣(跳脫為 \\|;原:換為斜線)', () => {
        let claimed = { a: 'x\ny', b: 'x\r\ny | z', c: 'x  y', d: 1.23456, e: '' }
        let md = renderNodeMd({ nodeId: 'n1', round: 1, spec: { arms: ['A01_nt'], base: null }, results: { claimed }, harness: { summary: [{ key: 'a', label: '甲\n乙', value: 'p\nq' }] } })
        let rows = md.split('\n').filter((l) => l.startsWith('| ') && !l.startsWith('| 項 '))
        for (let l of ['| 甲 乙 | x y | p q |', '| b | x y \\| z | — |', '| c | x  y | — |', '| d | 1.2346 | — |', '| e | — | — |']) {
            assert(rows.includes(l), `${l}\n${rows.join('\n')}`)
        }
    })

    it('盤點工具之中位欄:偶數筆取中間兩值之平均;奇數、單筆、無值照舊', () => {
        let t = makeTmp('plainObjAudit')
        try {
            let { root, P } = makeSynthProject(t.dir, 'med')
            let n = 0
            let put = (round, sec, nEvals, trial) => {
                P.records.putNodeDoc({ nodeId: `${n++}`.padStart(16, 'a'), round, status: 'executed', spec: { arms: ['A01_nt'], base: null }, task: { type: 'explore', ...(trial ? { trial: { id: 'T', variant: 'x' } } : {}) }, agent: sec === null ? null : { durationSec: sec }, harness: { ok: true, checks: { nEvals, issues: [] } } })
            }
            put(1, 100, 2, true)
            put(1, 10, 5, true)
            put(2, 90, 1)
            put(2, 10, 3)
            put(2, 20, 8)
            put(3, 7, 4)
            put(4, null, null)
            let r = runEntry(root, ['src', 'tools', 'nodeAudit.mjs'], [])
            assert.equal(r.status, 0, r.err)
            let cells = (pfx) => r.out.find((l) => l.startsWith(pfx)).split(' | ')
            assert.deepEqual([1, 2, 3, 4].map((i) => cells(`| r00${i} `).slice(3, 5)), [['55 / 100', '3.5'], ['20 / 90', '3'], ['7 / 7', '4'], ['null / —', 'null']])
            assert.equal(cells('| T/x ')[3], '55')
        }
        finally {
            t.cleanup()
        }
    })
})
