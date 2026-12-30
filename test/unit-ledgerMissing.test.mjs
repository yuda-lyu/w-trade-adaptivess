import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { buildLedger, numBarOf } from '../src/eval/ledgerBuild.mjs'
import { loadLedger } from '../src/eval/ledger.mjs'
import { unitNotionalOf } from '../src/eval/unitNotional.mjs'
import { normUnit } from '../src/eval/unit.mjs'
import { lineMeanText } from '../src/eval/cfgNum.mjs'
import { libReportOf, libTextOf } from '../src/domain/libStats.mjs'
import { makeTmp, makeTrainEvaluator as makeEvaluator } from './tools/synthLedger.mjs'
import { writeSynthLib, feeDefault, readCol, ledgerDigestOf } from './tools/synthLib.mjs'


//建帳本時資料之缺值(規則 R-EV-63): null、空字串與其他不能轉為有限數者不當成 0; 數字字串不是缺值

//缺值之各種寫法(皆為 JSON 可表示者); 直接存入 Float64Array 時分別成為 0、0、0、NaN、1、0、0、NaN、16、Infinity
let MISSING = [null, '', '  ', 'abc', true, false, [], {}, '0x10', 'Infinity']
let H4 = 4 * 3600000
let isoOf = (i) => new Date(Date.UTC(2023, 0, 1) + i * H4).toISOString().slice(0, 19)
let END = '2099-01-01T00:00:00'

//flatBars, 收盤逐根微增之 K 線(波動遠小於止盈止損之 2%): 只有測試另行改動之棒才會觸及止盈或止損
let flatBars = (n = 120) => Array.from({ length: n }, (_, i) => {
    let c = 100 + i * 0.001
    return { time: isoOf(i), Open: c - 0.01, High: c + 0.05, Low: c - 0.05, Close: c, Volumn: 1000 + i }
})
//sigOf, 因子列: 只在 on 所列之棒為 1, 其餘為 -1; edit(i) 回傳非 undefined 者取代該棒之值, 回傳 'skip' 者不列該棒
let sigOf = (n, on, edit = () => undefined) => {
    let out = []
    for (let i = 0; i < n; i++) {
        let e = edit(i)
        if (e !== 'skip') {
            out.push({ time: isoOf(i), param: e === undefined ? (on.includes(i) ? 1 : -1) : e.v })
        }
    }
    return out
}
let stgOf = (mode, conds) => ({ mode, conds, settings: { rTakeProfit: 0.02, rStopLoss: 0.02, rFee: 0.0005 } })


describe('建帳本時資料之缺值(規則 R-EV-63)', function () {
    let t
    let seq = 0
    before(() => {
        t = makeTmp('ledgerMissing')
    })
    after(() => {
        t.cleanup()
    })

    //build, 寫出策略庫並建帳本; 回傳 { meta, dir, logs, orders(逐策略之 [進場棒, 出場棒]), px, fac }
    let build = async ({ bars, params, stgs, unit = null }) => {
        let root = path.join(t.dir, `c${++seq}`)
        for (let d of ['ohlc', 'param', 'strategies']) {
            fs.mkdirSync(path.join(root, d), { recursive: true })
        }
        fs.writeFileSync(path.join(root, 'ohlc', 'K.json'), JSON.stringify(bars))
        for (let [k, v] of Object.entries(params)) {
            fs.writeFileSync(path.join(root, 'param', `${k}.json`), JSON.stringify(v))
        }
        stgs.forEach((s, i) => fs.writeFileSync(path.join(root, 'strategies', `s${i}.json`), JSON.stringify(s)))
        let dir = path.join(root, 'out')
        let logs = []
        let meta = await buildLedger({ libraryRoot: root, keyOhlc: 'K', endTime: END, outDir: dir, barHours: 4, unit, log: (m) => logs.push(m) })
        let off = readCol(dir, 'off.u32', Uint32Array)
        let ent = readCol(dir, 'ent.i32', Int32Array)
        let ext = readCol(dir, 'ext.i32', Int32Array)
        let orders = stgs.map((_, s) => Array.from({ length: off[s + 1] - off[s] }, (_, j) => [ent[off[s] + j], ext[off[s] + j]]))
        return { meta, dir, logs, orders, px: readCol(dir, 'px.f64', Float64Array), fac: readCol(dir, 'fac.f64', Float64Array) }
    }

    it('numBarOf: 各欄之缺值為 NaN, 數字與十進位之數字字串取其值, 0 仍為 0', () => {
        for (let v of [...MISSING, undefined, NaN, Infinity]) {
            assert.deepEqual(numBarOf({ time: 'x', Open: v, High: v, Low: v, Close: v, Volumn: v }), { time: 'x', Open: NaN, High: NaN, Low: NaN, Close: NaN, Volumn: NaN }, JSON.stringify(v))
        }
        assert.deepEqual(numBarOf({ time: 'x', Open: '1.5', High: ' 2 ', Low: 0, Close: '-3e1', Volumn: '0' }), { time: 'x', Open: 1.5, High: 2, Low: 0, Close: -30, Volumn: 0 })
        assert(Object.is(numBarOf({ time: 'x', Volumn: '-0' }).Volumn, 0), '-0 之成交量存為 0')
    })

    it('K 線欄與因子欄: 缺值存為 NaN, 真正之 0 仍為 0, 數字字串存為其值; 記錄提示各欄之筆數', async () => {
        let bars = flatBars()
        MISSING.forEach((v, q) => {
            for (let [c, k] of [['Open', 0], ['High', 1], ['Low', 2], ['Volumn', 3]]) {
                bars[10 + q * 5 + k][c] = v
            }
        })
        bars[70].Volumn = 0
        bars[71].Volumn = '7.5'
        bars[72].Close = '100.25'
        let pf = sigOf(120, [], (i) => (i >= 20 && i < 30 ? { v: MISSING[i - 20] } : i === 40 ? { v: 0 } : i === 41 ? { v: '0.5' } : i === 42 ? 'skip' : undefined))
        let r = await build({ bars, params: { f: pf }, stgs: [stgOf('long', [{ key: 'f', sym: '>', th: 9 }])] })
        MISSING.forEach((v, q) => {
            for (let k of [0, 1, 2, 3]) {
                let i = 10 + q * 5 + k
                let col = k === 3 ? 4 : k
                assert(Number.isNaN(r.px[i * 5 + col]), `K 線之缺值 ${JSON.stringify(v)} 第 ${col} 欄`)
            }
            assert(Number.isNaN(r.fac[20 + q]), `因子之缺值 ${JSON.stringify(v)}`)
        })
        assert.deepEqual([r.px[70 * 5 + 4], r.px[71 * 5 + 4], r.px[72 * 5 + 3]], [0, 7.5, 100.25])
        assert.deepEqual([r.fac[40], r.fac[41], r.fac[42]], [0, 0.5, NaN])
        assert.deepEqual(r.logs.filter((m) => m.includes('缺值')), ['注意: 資料有缺值(不能轉為有限數者; 不當成 0): K 線 Open 10 根、High 10 根、Low 10 根、Volumn 10 根; 因子 1 個共 10 筆'])
    })

    it('因子值為缺值者不成立(大於與小於皆同): 不因當成 0 而進場', async () => {
        //門檻 -0.5 之大於、0.5 之小於: 把缺值當成 0 時兩者皆成立
        let pf = sigOf(120, [], (i) => (i >= 20 && i < 30 ? { v: MISSING[i - 20] } : i === 40 ? { v: 0 } : { v: 5 }))
        let r = await build({ bars: flatBars(), params: { f: pf }, stgs: [stgOf('long', [{ key: 'f', sym: '<', th: 0.5 }]), stgOf('short', [{ key: 'f', sym: '<', th: 0.5 }, { key: 'f', sym: '>', th: -0.5 }])] })
        assert.deepEqual(r.orders.map((os) => os.map((o) => o[0])), [[40], [40]], '只有真正之 0 進場')
    })

    it('or 條件: 值為缺值者只該條件不成立(另一條件為真仍進場); 無此時間點者整棒略過; 同一時間點重複給值以後者為準', async () => {
        let g = sigOf(120, [20, 21, 22, 23])
        let f = sigOf(120, [], (i) => (i === 20 ? { v: null } : i === 21 ? 'skip' : i === 25 ? { v: null } : undefined))
        //第 22 根: 先給 1 後給缺值 ⇒ 缺值; 第 30 根: 先給缺值後給 1 ⇒ 有值
        f.push({ time: isoOf(30), param: null }, { time: isoOf(30), param: 1 }, { time: isoOf(22), param: 1 }, { time: isoOf(22), param: '' })
        let or = [{ key: 'f', sym: '>', th: 0, opr: 'or' }, { key: 'g', sym: '>', th: 0, opr: 'or' }]
        let r = await build({ bars: flatBars(), params: { f, g }, stgs: [stgOf('long', or), stgOf('long', [or[1], or[0]]), stgOf('long', [{ key: 'f', sym: '>', th: 0 }]), stgOf('long', [{ ...or[0], opr: 'and' }, or[1]])] })
        assert.deepEqual(r.orders.map((os) => os.map((o) => o[0])), [[20, 22, 23, 30], [20, 22, 23, 30], [30], []])
        //第 30 根最後為有值 ⇒ 不計入缺值(第 20、22、25 根共 3 筆)
        assert.deepEqual(r.logs.filter((m) => m.includes('缺值')), ['注意: 資料有缺值(不能轉為有限數者; 不當成 0): K 線無; 因子 1 個共 3 筆'])
    })

    it('高低價為缺值之棒: 不判為觸及(做多不假止損、做空不假止盈), 同一根之另一側與其後之棒照常', async () => {
        let bars = flatBars()
        bars[12].Low = null
        bars[14].Low = ''
        bars[15].High = null
        bars[60].High = 103
        let st = [stgOf('long', [{ key: 'f', sym: '>', th: 0 }]), stgOf('short', [{ key: 'f', sym: '>', th: 0 }])]
        let r = await build({ bars, params: { f: sigOf(120, [10]) }, stgs: st })
        assert.deepEqual(r.orders, [[[10, 60]], [[10, 60]]])
        //同一根之一側為缺值時另一側照常
        let b2 = flatBars()
        b2[12].Low = null
        b2[12].High = 103
        let r2 = await build({ bars: b2, params: { f: sigOf(120, [10]) }, stgs: st })
        assert.deepEqual(r2.orders, [[[10, 12]], [[10, 12]]])
        let b3 = flatBars()
        b3[12].High = null
        b3[12].Low = 97
        let r3 = await build({ bars: b3, params: { f: sigOf(120, [10]) }, stgs: st })
        assert.deepEqual(r3.orders, [[[10, 12]], [[10, 12]]])
    })

    it('收盤為缺值之棒不進場, 其餘各棒之單不變; 開盤與成交量為缺值者訂單不變', async () => {
        let st = [stgOf('long', [{ key: 'f', sym: '>', th: 0 }])]
        let params = { f: sigOf(120, [10, 11, 12]) }
        let bars = flatBars()
        bars[60].High = 103
        let r0 = await build({ bars, params, stgs: st })
        assert.deepEqual(r0.orders, [[[10, 60], [11, 60], [12, 60]]])
        let b2 = bars.map((b, i) => (i === 11 ? { ...b, Close: null } : b))
        let r2 = await build({ bars: b2, params, stgs: st })
        assert.deepEqual(r2.orders, [[[10, 60], [12, 60]]])
        let b3 = bars.map((b, i) => (i === 11 ? { ...b, Open: null, Volumn: null } : b))
        let r3 = await build({ bars: b3, params, stgs: st })
        assert.deepEqual(r3.orders, r0.orders)
    })

    describe('給 unit 而收盤為缺值之棒', () => {
        let UNIT = { rule: { stepSize: 0.001, minQty: 0.001, minNotional: 5 }, buffer: 0.1, uIni: 1000 }
        let MSG_L = { message: 'invalid unit.f64: must be meta.nBars positive finite float64 values (請重建帳本)' }
        let CFG = { warmupDays: 10, cadenceDays: 3, phases: [0], horizons: [3], nullDraws: 8, seed: 3 }
        let st = [stgOf('long', [{ key: 'f', sym: '>', th: 0 }]), stgOf('short', [{ key: 'f', sym: '>', th: 0 }])]
        let bars = flatBars(240).map((b, i) => (i % 40 === 39 ? { ...b, High: b.High * 1.03 } : b))
        let params = { f: sigOf(240, Array.from({ length: 30 }, (_, i) => 5 + i * 7)) }
        let close = (list, v = null) => bars.map((b, i) => (list.includes(i) ? { ...b, Close: v } : b))
        let unitOf = (r) => readCol(r.dir, 'unit.f64', Float64Array)
        let r0
        before(async () => {
            r0 = await build({ bars, params, stgs: st, unit: UNIT })
        })

        it('該棒之名義存 NaN, 其餘各棒不變; 名義之範圍略過之; 收盤皆為缺值 ⇒ 範圍為 null', async () => {
            let u0 = unitOf(r0)
            //第 120、121 根無訊號: 訂單不變, 只有該二根之收盤與名義不同
            let r = await build({ bars: close([120, 121]), params, stgs: st, unit: UNIT })
            assert.deepEqual(r.orders, r0.orders)
            assert.deepEqual(Array.from(unitOf(r)), Array.from(u0, (v, i) => (i === 120 || i === 121 ? NaN : v)))
            //以各棒之名義相異之首末根為缺值: 範圍取自其餘各棒
            let ends = await build({ bars: close([0, 239]), params, stgs: st, unit: UNIT })
            let w = Array.from(u0).slice(1, 239)
            assert.deepEqual([ends.meta.unitStat.notionalMin, ends.meta.unitStat.notionalMax], [Math.min(...w), Math.max(...w)])
            assert(Math.min(...u0) < Math.min(...w), '前提: 首根為最小者')
            assert(ends.logs.some((m) => m.includes(`每根棒之名義 ${Math.min(...w)} ~ ${Math.max(...w)}u, 研究用本金 1000u`)), ends.logs.join('\n'))
            let none = await build({ bars: close(bars.map((_, i) => i)), params, stgs: st, unit: UNIT })
            assert.deepEqual([none.orders, none.meta.unitStat.notionalMin, none.meta.unitStat.notionalMax], [[[], []], null, null])
            assert(none.logs.some((m) => m.includes('每根棒之名義 無(收盤皆為缺值), 研究用本金 1000u')), none.logs.join('\n'))
        })

        it('載入與評估照常: 缺值之棒沒有單, 結果同該棒有收盤時', async () => {
            let r = await build({ bars: close([120, 121]), params, stgs: st, unit: UNIT })
            let evalOf = (dir, edit = () => {}) => {
                let L = loadLedger(dir)
                edit(L)
                return makeEvaluator(L, CFG).evalPolicy(() => [0, 1])
            }
            //評估之輸出除耗時(ms)與帳本鍵外逐位相同
            let { ms, ledgerKey, ...m } = evalOf(r.dir)
            let { ms: ms0, ledgerKey: key0, ...m0 } = evalOf(r0.dir)
            assert.deepEqual(m, m0)
            assert.deepEqual([ledgerKey, key0, ledgerKey === key0], [r.meta.key, r0.meta.key, false])
            assert.deepEqual(Object.keys(ms), Object.keys(ms0))
            assert(Number.isFinite(m.op.eqYr.mean) && m.op.eqYr.mean !== 0 && m.unit !== undefined, `前提: 有成績且計基礎單位 ${JSON.stringify(m.op)}`)
            //收盤非缺值之棒之名義為 NaN, 或無 K 線欄可核對 ⇒ 載入器與評估器皆拒絕
            let MSG_E = { message: 'invalid L.unitN: must be a Float64Array of length L.nBars with positive finite values (base-unit notional of each bar)' }
            for (let edit of [(L) => (L.unitN[119] = NaN), (L) => (L.px = null)]) {
                assert.throws(() => evalOf(r.dir, edit), MSG_E)
            }
            let w = unitOf(r)
            w[119] = NaN
            fs.writeFileSync(path.join(r.dir, 'unit.f64'), Buffer.from(w.buffer))
            assert.throws(() => loadLedger(r.dir), MSG_L)
            for (let v of [0, -1, Infinity]) {
                w = Float64Array.from(unitOf(r0))
                w[120] = v
                fs.writeFileSync(path.join(r.dir, 'unit.f64'), Buffer.from(w.buffer))
                assert.throws(() => loadLedger(r.dir), MSG_L, `收盤為缺值之棒亦不得為 ${v}`)
            }
            fs.writeFileSync(path.join(r.dir, 'unit.f64'), Buffer.from(unitOf(r0).buffer))
            fs.rmSync(path.join(r.dir, 'px.f64'))
            assert.equal(loadLedger(r.dir).unitN.length, 240)
            fs.writeFileSync(path.join(r.dir, 'unit.f64'), Buffer.from(Float64Array.from(unitOf(r0), (v, i) => (i === 120 ? NaN : v)).buffer))
            assert.throws(() => loadLedger(r.dir), MSG_L, '無 K 線欄可核對')
        })

        it('有收盤而非正者仍拋錯(不寫出)', async () => {
            for (let v of [0, -5, '-5']) {
                await assert.rejects(build({ bars: close([120], v), params, stgs: st, unit: UNIT }), { message: `invalid close: must be a positive finite number at every bar with a close (required by unit; first at bar ${isoOf(120)})` })
            }
            let nu = normUnit(UNIT)
            assert.deepEqual(Array.from(unitNotionalOf([NaN, 100, NaN], nu)), [NaN, unitNotionalOf([100], nu)[0], NaN])
            for (let v of [Infinity, null, undefined, '100']) {
                assert.throws(() => unitNotionalOf([100, v], nu), { message: 'invalid close: must be a positive finite number at every bar with a close (required by unit)' })
            }
        })
    })

    describe('策略檔之門檻、費率、止盈與止損(同回測套件之口徑)', () => {
        let params = { f: sigOf(120, [10, 11], (i) => (i === 20 ? { v: 0.7 } : i === 21 ? { v: 0.3 } : undefined)) }
        let bars = flatBars().map((b, i) => (i === 60 ? { ...b, High: 103 } : b))
        let stg = (th, fee) => ({ mode: 'long', conds: [{ key: 'f', sym: '>', ...(th === undefined ? {} : { th }) }], settings: { rTakeProfit: 0.02, rStopLoss: 0.02, ...(fee === undefined ? {} : { rFee: fee }) } })
        let run = (s) => build({ bars, params, stgs: [s] })
        let colsOf = (r) => ['ent.i32', 'ext.i32', 'pnl.f32', 'keyTh.f64'].map((f) => fs.readFileSync(path.join(r.dir, f), 'hex'))
        let BAD = ['', ' ', 'abc', true, false, [], [1], {}, '0x10', 'Infinity', '1e400']

        it('門檻: 未給或 null 為 0; 數字字串同其數值(帳本與鍵逐位相同)', async () => {
            let zero = await run(stg(0, 0.001))
            assert.deepEqual(zero.orders, [[[10, 60], [11, 60], [20, 60], [21, 60]]])
            for (let th of [undefined, null, '0']) {
                let r = await run(stg(th, 0.001))
                assert.deepEqual([colsOf(r), r.meta.key], [colsOf(zero), zero.meta.key], String(th))
            }
            let half = await run(stg(0.5, 0.001))
            assert.deepEqual(half.orders, [[[10, 60], [11, 60], [20, 60]]])
            for (let th of ['0.5', ' 5e-1 ']) {
                let r = await run(stg(th, 0.001))
                assert.deepEqual([colsOf(r), r.meta.key], [colsOf(half), half.meta.key], th)
            }
        })

        it('費率: 未給或 null 為 0.0005; 數字字串同其數值(帳本與鍵逐位相同); 有效費率不等於 0.0005 者入帳本鍵', async () => {
            let [r1, r5] = [await run(stg(0, 0.001)), await run(stg(0, 0.0005))]
            assert.notDeepEqual(colsOf(r1), colsOf(r5))
            for (let fee of [undefined, null]) {
                let r = await run(stg(0, fee))
                assert.deepEqual([colsOf(r), r.meta.key], [colsOf(r5), r5.meta.key], String(fee))
            }
            let r0 = await run(stg(0, 0))
            for (let [fee, ref] of [['0.001', r1], [' 5e-4 ', r5], ['0.0005', r5], ['0', r0]]) {
                let r = await run(stg(0, fee))
                assert.deepEqual([colsOf(r), r.meta.key], [colsOf(ref), ref.meta.key], fee)
            }
            //訂單相同而費率不同(損益不同): 不得同鍵。以字串給非預設費率者原以 0.0005 計損益、鍵同預設者 ⇒ 改後必不同於該鍵
            let keys = [r5, r1, r0, await run(stg(0, 0.002))].map((r) => r.meta.key)
            assert.equal(new Set(keys).size, 4, keys.join(' '))
            assert.deepEqual(r1.orders, r5.orders, '前提: 訂單相同')
            //鍵分辨哪一隻策略之費率不同
            let two = async (a, b) => (await build({ bars, params, stgs: [stg(0, a), stg(0, b)] })).meta.key
            assert.equal(new Set([await two(0.001, 0.0005), await two(0.0005, 0.001), await two(0.001, 0.001), await two(null, '0.0005')]).size, 4)
        })

        describe('止盈與止損', () => {
            //第 60 根觸及做多之止盈(+2%)與做空之止損, 第 80 根觸及做多之止損(−2%)與做空之止盈; 於第 10、70 根進場
            let ps = { f: sigOf(120, [10, 70]) }
            let bs = flatBars().map((b, i) => (i === 60 ? { ...b, High: 103 } : i === 80 ? { ...b, Low: 97 } : b))
            let line = (tp, sl, mode = 'long') => ({ mode, conds: [{ key: 'f', sym: '>', th: 0 }], settings: { ...(tp === undefined ? {} : { rTakeProfit: tp }), ...(sl === undefined ? {} : { rStopLoss: sl }) } })
            let runL = (...ss) => build({ bars: bs, params: ps, stgs: ss })
            let cols = (r) => ['ent.i32', 'ext.i32', 'pnl.f32', 'tp.f32', 'sl.f32'].map((f) => fs.readFileSync(path.join(r.dir, f), 'hex'))

            it('數字字串同其數值(訂單、損益、止盈止損之值逐位相同); 帳本鍵不同於以數值給者(原以字串相加算出場價, 損益不同而同鍵)', async () => {
                let num = await runL(line(0.02, 0.02))
                assert.deepEqual(num.orders, [[[10, 60], [70, 80]]])
                let keys = [num.meta.key]
                for (let [tp, sl] of [['0.02', 0.02], [0.02, '0.02'], [' 2e-2 ', '0.020']]) {
                    let r = await runL(line(tp, sl))
                    assert.deepEqual(cols(r), cols(num), `${tp} ${sl}`)
                    keys.push(r.meta.key)
                }
                assert.deepEqual([new Set(keys).size, new Set(keys.slice(1)).size], [2, 1], keys.join(' '))
            })

            it('未給或 null 為不設: 該線永不觸及(做多、做空皆然), 值存為無限; 兩者皆不設者全部未結; 帳本鍵依之', async () => {
                let want = [
                    [undefined, 0.02, 'long', [[10, 80], [70, 80]]],
                    [0.02, undefined, 'long', [[10, 60], [70, -1]]],
                    [undefined, undefined, 'long', [[10, -1], [70, -1]]],
                    [undefined, 0.02, 'short', [[10, 60], [70, -1]]],
                    [0.02, undefined, 'short', [[10, 80], [70, 80]]],
                ]
                let keys = []
                for (let [tp, sl, mode, orders] of want) {
                    let r = await runL(line(tp, sl, mode))
                    assert.deepEqual(r.orders, [orders], `${tp} ${sl} ${mode}`)
                    assert.deepEqual([readCol(r.dir, 'tp.f32', Float32Array)[0], readCol(r.dir, 'sl.f32', Float32Array)[0]], [tp, sl].map((v) => (v === undefined ? Infinity : Math.fround(v))))
                    let n = await runL(line(tp === undefined ? null : tp, sl === undefined ? null : sl, mode))
                    assert.deepEqual([cols(n), n.meta.key], [cols(r), r.meta.key], 'null 同未給')
                    if (mode === 'long') {
                        keys.push(r.meta.key)
                    }
                }
                assert.deepEqual([keys.length, new Set(keys).size], [3, 3])
            })

            it('進場棒之收盤極小(以最大之有限數代替不設之線者, 該線成為有限之價而會被觸及)⇒ 不設之側視為未觸及: 該單未結、損益 0, 不得存入無限大; 有設之側照常', async () => {
                //收盤 1e-308 ⇒ 代替之線 = 最大之有限數 × 1e-308 約 1.8, 其後之價 2 即越過
                let bars = Array.from({ length: 120 }, (_, i) => {
                    let p = i === 0 ? 1e-308 : 2
                    return { time: isoOf(i), Open: p, High: p, Low: p, Close: p, Volumn: 1 }
                })
                let stg = (mode, tp, sl) => ({ mode, conds: [{ key: 'A', sym: '>', th: 0 }], settings: { rTakeProfit: tp, rStopLoss: sl } })
                let r = await build({ bars, params: { A: sigOf(120, [0]) }, stgs: [stg('long', undefined, 0.1), stg('short', 0.1, null), stg('long', 0.1, null), stg('short', null, 0.1)] })
                assert.deepEqual(r.orders, [[[0, -1]], [[0, -1]], [[0, 1]], [[0, 1]]])
                let pnl = readCol(r.dir, 'pnl.f32', Float32Array)
                assert.deepEqual([pnl[0], pnl[1]], [0, 0])
                assert.deepEqual([...pnl].map((v) => Number.isFinite(v)), [true, true, true, true])
                assert.equal(r.meta.nUnsettled, 2)
            })

            it('含不設者之策略庫照常載入與評估; 平均止盈與候選值寫明不設', async () => {
                let r = await runL(line(0.02, 0.02), line(undefined, 0.02), line(0.03, null, 'short'), line(0.05, 0.04, 'short'))
                let L = loadLedger(r.dir)
                let m = makeEvaluator(L, { warmupDays: 2, cadenceDays: 3, phases: [0], horizons: [3], nullDraws: 4, seed: 3, sideActHalf: 1 }).evalPolicy(() => [0, 1, 2])
                assert(Number.isFinite(m.nullSideAct.mean) && Number.isFinite(m.nullSideGeo.mean), JSON.stringify(m.nullSideGeo))
                for (let v of [m.sel.tpMean, m.sel.slMean, JSON.parse(JSON.stringify(m.sel.tpMean))]) {
                    assert.equal(lineMeanText(v), '含不設者')
                }
                assert.equal(lineMeanText(0.05), 0.05)
                let txt = libTextOf(libReportOf(L, { trainFrom: 0, trainEnd: 60, evFrom: 60, evTo: 120 }))
                assert.match(txt, /止盈[^\n]*0\.02 25\.0%[^\n]*不設 25\.0%\(做多 1 \/ 做空 0\)/)
                assert.match(txt, /止損[^\n]*不設 25\.0%\(做多 0 \/ 做空 1\)/)
            })

            it('給了而非正數 ⇒ 拋錯(訊息指出策略檔與欄位, 不含傳入之值)、不寫出', async () => {
                for (let v of [...BAD, 0, '0', -0.02, '-0.02']) {
                    for (let [k, s] of [['rTakeProfit', line(v, 0.02)], ['rStopLoss', line(0.02, v)]]) {
                        await assert.rejects(runL(line(0.02, 0.02), s), { message: `invalid settings.${k} of strategy s1.json: must be a positive number` }, JSON.stringify(v))
                        assert.equal(fs.existsSync(path.join(t.dir, `c${seq}`, 'out')), false)
                    }
                }
            })
        })

        it('給了而無效 ⇒ 拋錯(訊息指出策略檔與欄位, 不含傳入之值)、不寫出', async () => {
            let root = () => path.join(t.dir, `c${seq}`, 'out')
            for (let v of BAD) {
                await assert.rejects(run({ ...stg(0), conds: [stg(0).conds[0], stg(v).conds[0]] }), { message: 'invalid conds[1].th of strategy s0.json: must be a finite number' }, JSON.stringify(v))
                assert.equal(fs.existsSync(root()), false)
            }
            for (let v of [...BAD, -0.001, '-0.001']) {
                await assert.rejects(run(stg(0, v)), { message: 'invalid settings.rFee of strategy s0.json: must be a non-negative number' }, JSON.stringify(v))
                assert.equal(fs.existsSync(root()), false)
            }
        })

        it('方向、條件與因子不合者同一格式之訊息(指出策略檔與欄位, 不含傳入之值)、不寫出', async () => {
            let ok = stg(0)
            let bad = (c) => ({ ...ok, conds: [ok.conds[0], c] })
            let CASES = [
                ...['LONG', 'SECRETV', '', null, undefined, 1, {}].map((v) => [{ ...ok, mode: v }, 'invalid mode of strategy s0.json: must be long or short']),
                ...[[], null, undefined, {}, 'SECRETV', 3].map((v) => [{ ...ok, conds: v }, 'invalid conds of strategy s0.json: must be a non-empty array']),
                ...['SECRETV', '', null, undefined, 5].map((v) => [bad({ ...ok.conds[0], key: v }), 'invalid conds[1].key of strategy s0.json: must be a factor in the param folder']),
            ]
            for (let [s, message] of CASES) {
                await assert.rejects(run(s), { message }, JSON.stringify(s))
                assert.equal(fs.existsSync(path.join(t.dir, `c${seq}`, 'out')), false)
            }
        })
    })

    it('條件數逾 255 之策略檔 ⇒ 拋錯(訊息指出策略檔, 不含內容)、不寫出; 255 個照建且條件數如實(規則 R-EV-66 ③)', async () => {
        let bars = flatBars()
        let params = { f: sigOf(120, [10, 11]) }
        let stg = (n) => stgOf('long', Array.from({ length: n }, () => ({ key: 'f', sym: '>', th: 0.123 })))
        for (let n of [256, 257, 512]) {
            await assert.rejects(build({ bars, params, stgs: [stgOf('long', [{ key: 'f', sym: '>', th: 0 }]), stg(n)] }), { message: 'invalid conds of strategy s1.json: must have at most 255 items' }, String(n))
            assert.equal(fs.existsSync(path.join(t.dir, `c${seq}`, 'out')), false)
        }
        let r = await build({ bars, params, stgs: [stg(255)] })
        assert.deepEqual([...readCol(r.dir, 'nkeys.u8', Uint8Array)], [255])
        assert.deepEqual(r.orders.map((x) => x.length), [2])
    })

    it('因子檔不是陣列, 或有一列不是物件 ⇒ 拋錯(訊息指出檔名, 不含內容)、不寫出; 空陣列照建(規則 R-EV-66 ④)', async () => {
        let bars = flatBars()
        let stgs = [stgOf('long', [{ key: 'f', sym: '>', th: 0 }])]
        let ok = sigOf(120, [10, 11])
        for (let v of [{}, { time: isoOf(3), param: 1 }, 'SECRETV', 7, true, null, [...ok, null], ['SECRETV', ...ok], [...ok, 5], [ok]]) {
            await assert.rejects(build({ bars, params: { f: v }, stgs }), { message: 'invalid factor file f.json: must be an array of { time, param } objects' }, JSON.stringify(v).slice(0, 60))
            assert.equal(fs.existsSync(path.join(t.dir, `c${seq}`, 'out')), false)
        }
        assert.deepEqual((await build({ bars, params: { f: ok, g: [] }, stgs })).orders.map((x) => x.length), [2])
    })

    it('帳本鍵: 有缺值者其位置入鍵 —— 進場相同而出場不同、筆數相同而位置不同者不得同鍵; 沒有缺值者各檔與鍵同未加入本規則時', async () => {
        let st = [stgOf('long', [{ key: 'f', sym: '>', th: 0 }])]
        let params = { f: sigOf(120, [10]) }
        let bars = flatBars()
        let r0 = await build({ bars, params, stgs: st })
        let keys = [r0.meta.key]
        for (let [i, c] of [[12, 'Low'], [12, 'High'], [50, 'Volumn']]) {
            let r = await build({ bars: bars.map((b, q) => (q === i ? { ...b, [c]: null } : b)), params, stgs: st })
            assert.deepEqual(r.orders.map((os) => os.map((o) => o[0])), [[10]], '進場不變')
            keys.push(r.meta.key)
        }
        //各案皆恰一筆缺值, 只有所在之欄、因子或棒不同(末二案兩筆: 同一因子兩棒、兩個因子各一棒)
        for (let [i, c] of [[13, 'Low'], [50, 'Open'], [51, 'Volumn'], [50, 'Close']]) {
            keys.push((await build({ bars: bars.map((b, q) => (q === i ? { ...b, [c]: null } : b)), params, stgs: st })).meta.key)
        }
        let sigMiss = (list) => sigOf(120, [10], (i) => (list.includes(i) ? { v: null } : undefined))
        let two = (a, b) => build({ bars, params: { f: sigMiss(a), g: sigMiss(b) }, stgs: st })
        let base = (await two([], [])).meta.key
        assert.equal(base, r0.meta.key, '前提: 因子之個數不入鍵')
        for (let [a, b] of [[[50], []], [[51], []], [[], [50]], [[50, 51], []], [[50], [51]], [[51], [50]]]) {
            keys.push((await two(a, b)).meta.key)
        }
        assert.equal(new Set(keys).size, keys.length, keys.join(' '))
        assert.equal(keys.length, 14)
        assert.equal((await two([50], [51])).meta.key, keys.at(-2), '同一份資料重建 ⇒ 同鍵')
        //無此時間點者不是缺值, 先給缺值而後有值者以後者為準: 鍵皆不變
        let g = sigOf(120, [10], (i) => (i === 50 ? 'skip' : undefined))
        assert.equal((await build({ bars, params: { f: params.f, g }, stgs: st })).meta.key, base)
        assert.equal((await build({ bars, params: { f: [{ time: isoOf(50), param: null }, ...params.f] }, stgs: st })).meta.key, base)
        assert(!r0.logs.some((m) => m.includes('缺值')), '沒有缺值者不提示')
        //釘死值: 以加入本規則之前之版本於同一份合成資料取得(各檔之位元組、meta 與鍵); dg 為費率逐隻相異者(費率入鍵 ⇒ 只有鍵改變), dgF 為費率皆為預設者
        let unit = { rule: { stepSize: 0.001, minQty: 0.001, minNotional: 5 }, buffer: 0.1, uIni: 1000 }
        for (let [nm, o, u, dg, dgF, key] of [['a', { barHours: 4, nBars: 400, seed: 5, n: 12, vbs: true }, null, '298bed08a6bdb096', 'e50717b99f4064e0', '1f89277a0fa52c6f'], ['b', { barHours: 24, nBars: 300, seed: 6, n: 9 }, unit, '25c99ca6b6b9dca5', '1bd8eaf07c44ae72', '2bc02c90fd275862']]) {
            let pin = async (sub, edit) => {
                let lib = path.join(t.dir, `pin_${nm}${sub}`)
                fs.mkdirSync(lib, { recursive: true })
                writeSynthLib(lib, { key: 'K', ...o, edit })
                let out = `${lib}_o`
                let m = await buildLedger({ libraryRoot: lib, keyOhlc: 'K', endTime: END, outDir: out, barHours: o.barHours, unit: u, log: () => {} })
                return { out, key: m.key }
            }
            let f = await pin('F', feeDefault)
            assert.deepEqual([ledgerDigestOf(f.out), f.key], [dgF, key], nm)
            let r = await pin('', null)
            let back = ledgerDigestOf(r.out, (m) => {
                m.key = key
            })
            assert.deepEqual([back, r.key === key], [dg, false], nm)
        }
    })

    it('ctx.market 與 ctx.factor: 缺值照給 NaN, 不給 0', async () => {
        let bars = flatBars(240)
        bars[80].Volumn = null
        bars[81].Low = ''
        let r = await build({ bars, params: { f: sigOf(240, [10, 90], (i) => (i === 82 ? { v: null } : undefined)) }, stgs: [stgOf('long', [{ key: 'f', sym: '>', th: 0 }])] })
        let ev = makeEvaluator(loadLedger(r.dir), { warmupDays: 10, cadenceDays: 3, phases: [0], horizons: [3], nullDraws: 4, seed: 3 })
        let nChk = 0
        ev.runPick((ctx) => {
            if (ctx.bar > 82) {
                let m = ctx.market(ctx.bar)
                assert.deepEqual([m.volume[80], m.low[81], ctx.factor(0, ctx.bar)[82]], [NaN, NaN, NaN])
                assert.deepEqual([m.volume[79], m.low[80]], [1079, bars[80].Low])
                nChk++
            }
            return []
        }, 0)
        assert(nChk > 3, `核對 ${nChk} 次`)
    })

    it('隨機案: 因子與 K 線隨機含缺值時, 進場棒與出場棒同依規則逐棒推得之結果', async () => {
        let a = 77
        let rnd = () => {
            a = (Math.imul(a, 1664525) + 1013904223) >>> 0
            return a / 4294967296
        }
        let num = (v) => (typeof v === 'number' ? v : (typeof v === 'string' && /^-?\d/.test(v) && !/x/.test(v) ? Number(v) : undefined))
        let nOrd = 0
        let nMiss = 0
        for (let g = 0; g < 12; g++) {
            let lib = path.join(t.dir, `rnd${g}`)
            fs.mkdirSync(lib, { recursive: true })
            let { bars, F, strategies } = writeSynthLib(lib, { key: 'K', barHours: 4, nBars: 200, seed: 300 + g, n: 15, vbs: true })
            let spoil = (o, k) => {
                let u = rnd()
                if (u < 0.08) {
                    o[k] = MISSING[Math.floor(rnd() * MISSING.length)]
                    nMiss++
                }
                else if (u < 0.12) {
                    o[k] = String(o[k])
                }
            }
            bars.forEach((b) => ['Open', 'High', 'Low', 'Close', 'Volumn'].forEach((c) => spoil(b, c)))
            for (let k of Object.keys(F)) {
                F[k] = F[k].filter(() => rnd() > 0.03)
                F[k].forEach((x) => spoil(x, 'param'))
                fs.writeFileSync(path.join(lib, 'param', `${k}.json`), JSON.stringify(F[k]))
            }
            fs.writeFileSync(path.join(lib, 'ohlc', 'K.json'), JSON.stringify(bars))
            let out = path.join(t.dir, `rnd${g}_o`)
            await buildLedger({ libraryRoot: lib, keyOhlc: 'K', endTime: END, outDir: out, barHours: 4, log: () => {} })
            let off = readCol(out, 'off.u32', Uint32Array)
            let ent = readCol(out, 'ent.i32', Int32Array)
            let ext = readCol(out, 'ext.i32', Int32Array)
            let maps = Object.fromEntries(Object.entries(F).map(([k, arr]) => [k, new Map(arr.map((x) => [x.time, x.param]))]))
            strategies.forEach(({ s }, si) => {
                //參考解: 依規則逐棒推得(不經 buildLedger 與回測套件)
                let ref = []
                let { rTakeProfit: tp, rStopLoss: sl } = s.settings
                bars.forEach((b, i) => {
                    if (s.conds.some((c) => !maps[c.key].has(b.time))) {
                        return
                    }
                    let oks = s.conds.map((c) => {
                        let v = num(maps[c.key].get(b.time))
                        return [c.opr === 'or', v !== undefined && (c.sym === '<' ? v < c.th : v > c.th)]
                    })
                    let ors = oks.filter((x) => x[0])
                    let e = num(b.Close)
                    if (oks.some((x) => !x[0] && !x[1]) || (ors.length && !ors.some((x) => x[1])) || e === undefined) {
                        return
                    }
                    let up = e * (1 + (s.mode === 'long' ? tp : sl))
                    let dn = e * (1 - (s.mode === 'long' ? sl : tp))
                    let x = bars.findIndex((q, j) => j > i && (num(q.High) >= up || num(q.Low) <= dn))
                    ref.push([i, x])
                })
                nOrd += ref.length
                assert.deepEqual(Array.from({ length: off[si + 1] - off[si] }, (_, j) => [ent[off[si] + j], ext[off[si] + j]]), ref, `第 ${g} 組第 ${si} 隻`)
            })
        }
        assert(nOrd > 3000 && nMiss > 800, `訂單 ${nOrd}、缺值 ${nMiss}`)
    })
})
