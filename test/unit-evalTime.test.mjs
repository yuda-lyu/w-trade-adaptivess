import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { spawnSync } from 'child_process'
import { getSettings } from '../src/cfg.mjs'
import { loadLedger } from '../src/eval/ledger.mjs'
import { evalScoreOf } from '../src/eval/cfgNum.mjs'
import { scoreOf } from '../src/eval/score.mjs'
import { timeStatOf, timeTextOf, TIME_STAT_VERSION } from '../src/eval/timeStat.mjs'
import { timeFamilyOf } from '../src/domain/timeFamily.mjs'
import { makeProject } from '../src/domain/domain.mjs'
import { notesOf } from '../src/domain/verify.mjs'
import { makeTexts } from '../src/domain/texts.mjs'
import { initProject, renderContract } from '../src/tools/initProject.mjs'
import { specHash } from '../src/engineApi.mjs'
import { makeTmp, writeSynthLedger, makeTrainEvaluator as makeEvaluator, FD_ROOT } from './tools/synthLedger.mjs'
import { writeTimeLedger, writeDriftLedger, busyPick, rngOf, normOf } from './tools/synthTimeLedger.mjs'


//時間誤差於評估器、判讀與文字之接線(規則 R-EV-64; 統計本身見 unit-timeStat, 既有節點之補入見 unit-fillTime)
//  規格:
//    ①評估結果: nullSideAct 帶 time(合計、做多、做空、版本)與 byWeek(分側之成品與隨機組平均之逐週單數與損益, 未調整); nullSideGeo 帶 time; 各相位依日曆日對齊後平均; 損益依進場日歸屬
//      byWeek 之各週之和 = op.bySide; 既有之欄不變
//    ②擴充介面: simulate 給 opts.byDay、replaceNull 給 opt.time 者另附逐日值與時間誤差(皆選配, 未給者回傳不變); api.timeStat(obs, ref) 收與 byDay.long 同形之兩份
//    ③目的: 無挑選內容而損益於時間上成塊者、單數多於隨機組而每單有漂移者, 時間誤差之 p 之誤判率接近名目值; 有挑選內容者仍檢得出
//    ④判讀: settings.score.ladder1.timeP(選配)給了者, 階梯 1 與「有內容」另須組成對照之時間誤差之 p ≤ 該值; 未給者既有之判定逐位不變, 只標示

let near = (a, b, tol, w) => assert(Math.abs(a - b) <= tol, `${w}: ${a} 與 ${b} 相差逾 ${tol}`)
let sum = (v) => v.reduce((a, x) => a + x, 0)

describe('評估結果之時間誤差(nullSideAct.time / byWeek、nullSideGeo.time;R-EV-64 ①③)', function () {
    this.timeout(240000)
    let t
    before(() => {
        t = makeTmp('evalTime')
    })
    after(() => {
        t.cleanup()
    })
    let k = 0
    //mk, 一份時間成塊之合成帳本與其評估器
    let mk = (o = {}, cfg = {}) => {
        let g = writeTimeLedger(path.join(t.dir, `L${k++}`), o)
        let L = loadLedger(g.dir)
        let ev = makeEvaluator(L, { warmupDays: g.warmupDays, cadenceDays: 7, phases: [0, 3], horizons: [7], nullDraws: 19, seed: 11, ...cfg })
        return { g, L, ev }
    }
    let famOf = (g, f = 0) => g.fam.map((v, s) => (v === f ? s : -1)).filter((s) => s >= 0)
    //daysOf, 由帳本之逐單欄直接計成品之逐日單數與損益(無執行規則: 各決策視窗內被選策略之每一單皆收); 依進場日歸屬、各相位依日曆日對齊後平均
    let daysOf = (L, runs, cad = 42) => {
        let b0 = Math.min(...runs.map((r) => r.bars[0]))
        let b1 = Math.max(...runs.map((r) => r.bars[r.bars.length - 1] + cad))
        let T = Math.ceil((b1 - b0) / 6)
        let out = { b0, b1, T, lo: new Array(T).fill(0), lp: new Array(T).fill(0), so: new Array(T).fill(0), sp: new Array(T).fill(0) }
        for (let r of runs) {
            r.bars.forEach((b, i) => {
                for (let s of r.sels[i]) {
                    for (let j = L.off[s]; j < L.off[s + 1]; j++) {
                        if (L.ent[j] >= b && L.ent[j] < b + cad) {
                            let d = Math.floor((L.ent[j] - b0) / 6)
                            let a = L.mode[s] > 0 ? ['lo', 'lp'] : ['so', 'sp']
                            out[a[0]][d] += 1 / runs.length
                            out[a[1]][d] += (L.ext[j] >= 0 ? L.pnl[j] : 0) / runs.length
                        }
                    }
                }
            })
        }
        return out
    }
    let toWeeks = (v) => {
        let w = new Array(Math.ceil(v.length / 7)).fill(0)
        v.forEach((x, d) => {
            w[Math.floor(d / 7)] += x
        })
        return w
    }
    let nearAll = (a, b, tol, w) => {
        assert.equal(a.length, b.length, `${w}: 長度`)
        a.forEach((v, i) => near(v, b[i], tol, `${w}[${i}]`))
    }
    let dayExt = { name: 'd', fn: (api) => ({ text: 'ok', day: api.simulate(api.phases.map((p) => p.sels), null, { byDay: true }).byDay }) }

    it('成品之逐週值 = 由帳本之逐單欄直接重算者(兩相位依日曆日對齊、依進場日歸屬);各週之和 = op.bySide;simulate 重放成品之 byDay 逐日相符', () => {
        let { g, L, ev } = mk({ seed: 3, weeks: 20 })
        let runs = null
        let m = ev.evalPolicy(() => famOf(g), {
            onRuns: (r) => {
                runs = r
            },
            ext: [dayExt],
        })
        assert.equal(m.ext.d.error, undefined)
        assert.notEqual(runs[0].bars[0], runs[1].bars[0], '鑑別前提: 兩相位之起點不同(對齊才有意義)')
        let ref = daysOf(L, runs)
        let W = m.nullSideAct.byWeek
        assert.deepEqual(Object.keys(W), ['from', 'days', 'long', 'short', 'excess'])
        assert.equal(W.days, ref.T)
        assert.equal(W.from, new Date(Date.parse('2022-07-01T00:00:00Z') + ref.b0 * 4 * 3600000).toISOString().slice(0, 19))
        assert.deepEqual(Object.keys(W.long), ['orders', 'pnl', 'nullOrders', 'nullPnl'])
        for (let [sd, o, p] of [['long', 'lo', 'lp'], ['short', 'so', 'sp']]) {
            nearAll(W[sd].orders, toWeeks(ref[o]), 1e-11, `${sd} orders`)
            nearAll(W[sd].pnl, toWeeks(ref[p]), 1e-11, `${sd} pnl`)
            near(sum(W[sd].orders), m.op.bySide[sd].orders, 2e-4, `${sd} 單數之和`)
            near(sum(W[sd].pnl), m.op.bySide[sd].pnl, 2e-4, `${sd} 損益之和`)
            nearAll(m.ext.d.day[sd].orders, ref[o], 1e-9, `${sd} byDay orders`)
            nearAll(m.ext.d.day[sd].pnl, ref[p], 1e-9, `${sd} byDay pnl`)
        }
        assert(sum(W.long.orders) > 100 && sum(W.short.orders) > 100, '鑑別前提: 兩側皆有足夠之單')
        assert.notDeepEqual(W.long.pnl, W.short.pnl)
    })

    it('time 由各側依自己之單數比調整、合計為兩側相加:以逐週值核對單數比與超額;nullSideGeo.time 之時間軸相同而隨機組不同;版本隨附', () => {
        let { g, ev } = mk({ seed: 4, weeks: 20 })
        let m = ev.evalPolicy(() => famOf(g), {})
        let A = m.nullSideAct
        let W = A.byWeek
        assert.deepEqual(Object.keys(A.time), ['both', 'long', 'short', 'ver'])
        assert.equal(A.time.ver, TIME_STAT_VERSION)
        let adj = (sd) => {
            let r = sum(W[sd].orders) / sum(W[sd].nullOrders)
            return { r, ex: sum(W[sd].pnl) - r * sum(W[sd].nullPnl) }
        }
        nearAll(W.excess, W.long.pnl.map((v, i) => v - adj('long').r * W.long.nullPnl[i] + W.short.pnl[i] - adj('short').r * W.short.nullPnl[i]), 1e-9, '逐週之合計超額')
        near(sum(W.excess), A.time.both.excess, 1e-6, '逐週之合計超額之和')
        for (let sd of ['long', 'short']) {
            near(A.time[sd].ratio, adj(sd).r, 1e-5, `${sd} ratio`)
            near(A.time[sd].excess, adj(sd).ex, 1e-6, `${sd} excess`)
        }
        assert(Math.abs(A.time.long.ratio - A.time.short.ratio) > 0.02, '鑑別前提: 兩側之單數比不同')
        near(A.time.both.excess, A.time.long.excess + A.time.short.excess, 3e-6, '合計 = 兩側之和')
        near(A.time.both.ratio, (sum(W.long.orders) + sum(W.short.orders)) / (sum(W.long.nullOrders) + sum(W.short.nullOrders)), 1e-5, 'both ratio')
        assert.deepEqual([m.nullSideGeo.time.both.nWeeks, m.nullSideGeo.time.ver], [A.time.both.nWeeks, TIME_STAT_VERSION])
        assert.notDeepEqual(m.nullSideGeo.time, A.time, '兩個虛無之隨機組不同')
        assert.equal(m.nullSideGeo.byWeek, undefined)
    })

    it('隨機組與成品之逐日值對在同一時間軸:選集含全部策略者,各抽必換成同一組策略 ⇒ 單數比 1、超額 0、兩者之逐週值相同、無從估計(不視為顯著)', () => {
        let { g, ev } = mk({ seed: 14, weeks: 16 })
        let all = Array.from({ length: g.n }, (_, s) => s)
        let A = ev.evalPolicy(() => all, {}).nullSideAct
        assert(A.excess === 0 && A.sd === 0, '鑑別前提: 隨機替換即同一組策略')
        for (let sd of ['long', 'short']) {
            assert.deepEqual(A.byWeek[sd].nullOrders, A.byWeek[sd].orders)
            nearAll(A.byWeek[sd].nullPnl, A.byWeek[sd].pnl, 2e-6, sd)
        }
        for (let s of ['both', 'long', 'short']) {
            assert.deepEqual([A.time[s].ratio, A.time[s].excess, A.time[s].pTime], [1, 0, null], s)
        }
        assert(timeTextOf(A.time).includes('無從估計:超額無起伏'))
        assert(A.byWeek.excess.length === 16 && A.byWeek.excess.every((x) => x === 0), '逐週之合計超額恰為 0')
        let r = timeFamilyOf([{ name: 'all', byWeek: A.byWeek }])
        assert.deepEqual([r.n, r.rows[0].note, r.rows[0].p], [0, '逐週超額全為 0', null], '校正時不參與')
    })

    it('退化:週數不足(7 週)⇒ 只有超額與單數比;只有做多 ⇒ 做空為 null、合計 = 做多;選集恆空 ⇒ 不拋錯;未算虛無(nullDraws 0)⇒ 無此欄;挑選有單之週少於 8 ⇒ 無從估計', () => {
        let s = mk({ seed: 7, weeks: 7 }, { phases: [0] })
        let a = s.ev.evalPolicy(() => famOf(s.g), {}).nullSideAct
        assert.deepEqual([a.time.both.nWeeks, a.time.both.seTime, a.time.both.zTime, a.time.both.pTime, a.time.both.block], [7, null, null, null, null])
        assert(Number.isFinite(a.time.both.excess) && a.time.both.excess !== 0)
        assert.equal(a.byWeek.long.pnl.length, 7)
        let x = mk({ seed: 8, weeks: 20 })
        let m = x.ev.evalPolicy(() => famOf(x.g).filter((v) => x.g.side[v] > 0), {})
        assert.deepEqual([m.nullSideAct.time.short, m.nullSideAct.byWeek.short], [null, null])
        assert.deepEqual(m.nullSideAct.time.both, m.nullSideAct.time.long, '只有一側 ⇒ 合計 = 該側')
        assert(Number.isFinite(m.nullSideAct.time.long.pTime))
        assert.equal(m.nullSideGeo.time.short, null)
        let e = x.ev.evalPolicy(() => [], {})
        assert.deepEqual([e.nullSideAct && e.nullSideAct.time ? e.nullSideAct.time.both : null], [null])
        let q = x.ev.evalPolicy(() => famOf(x.g), { nullDraws: 0 })
        assert.deepEqual([q.nullSideAct, q.nullSideGeo], [null, null])
        //只於前 5 個決策有選集(單相位): 有單之週 5
        let f = mk({ seed: 8, weeks: 20 }, { phases: [0] })
        let few = f.ev.evalPolicy((ctx) => (ctx.k < 5 ? famOf(f.g) : []), {}).nullSideAct.time.both
        assert.deepEqual([few.nWeeks, few.nActive, few.pTime], [20, 5, null])
    })

    it('執行規則(accept)下逐週之和 = op.bySide(只計成立之單);決策間隔 3.5 日、末日只有半日而有單者,末日之單仍計入(日數進位)', () => {
        let { g, ev } = mk({ seed: 9, weeks: 16 })
        let m = ev.evalPolicy(() => famOf(g), { accept: (sig, book) => book.open < 2 })
        assert(m.op.acceptRate < 0.9, '鑑別前提: 執行規則確有拒單')
        for (let sd of ['long', 'short']) {
            near(sum(m.nullSideAct.byWeek[sd].orders), m.op.bySide[sd].orders, 2e-4, `${sd} orders`)
            near(sum(m.nullSideAct.byWeek[sd].pnl), m.op.bySide[sd].pnl, 2e-4, `${sd} pnl`)
        }
        //暖機後 109 日 = 31 個 3.5 日之決策視窗(108.5 日)+ 半日 ⇒ 時間軸 109 日, 第 109 日只有前半日在視窗內
        let h = mk({ seed: 10, weeks: 109 / 7 }, { cadenceDays: 3.5, phases: [0] })
        let runs = null
        let all = Array.from({ length: h.g.n }, (_, s) => s)
        let mh = h.ev.evalPolicy(() => all, {
            onRuns: (r) => {
                runs = r
            },
            ext: [dayExt],
        })
        let ref = daysOf(h.L, runs, 21)
        assert.deepEqual([(ref.b1 - ref.b0) / 6, ref.T], [108.5, 109], '鑑別前提: 最後一個決策視窗止於半日')
        assert(ref.lo[108] > 0 && ref.so[108] > 0, '鑑別前提: 末日兩側皆有單')
        assert.equal(mh.nullSideAct.byWeek.days, 109)
        for (let [sd, o, p] of [['long', 'lo', 'lp'], ['short', 'so', 'sp']]) {
            assert.equal(mh.ext.d.day[sd].orders.length, 109)
            nearAll(mh.ext.d.day[sd].orders, ref[o], 1e-9, `3.5 日 ${sd} byDay orders`)
            nearAll(mh.nullSideAct.byWeek[sd].pnl, toWeeks(ref[p]), 2e-6, `3.5 日 ${sd} pnl`)
            near(sum(mh.nullSideAct.byWeek[sd].orders), mh.op.bySide[sd].orders, 2e-4, `3.5 日 ${sd} 單數之和`)
        }
    })

    it('評估期間不是整日數者(決策間隔 0.5 日、共 55.5 日):完整之週以實際之整日數計為 7(日數進位後為 56 日)⇒ 無從估計;組成對照、幾何對照、api.replaceNull 之 time 與 api.timeStat 皆然;逐日值仍為 56 格', () => {
        let h = mk({ seed: 15, weeks: 8 }, { cadenceDays: 0.5, phases: [0], horizons: [0.5] })
        let runs = null
        let got = null
        let ext = {
            name: 'd',
            fn: (api) => {
                let day = (shift) => api.simulate(api.phases.map((p) => p.sels.map((s) => Array.from(s, (v) => (v + shift) % api.n))), null, { byDay: true }).byDay.long
                let [x, y] = [day(0), day(2)]
                got = { len: x.pnl.length, rn: api.replaceNull({ time: true }).time.both, ts: api.timeStat(x, y), cut: api.timeStat({ orders: x.orders.slice(0, 55), pnl: x.pnl.slice(0, 55) }, { orders: y.orders.slice(0, 55), pnl: y.pnl.slice(0, 55) }) }
                return { text: 'ok' }
            },
        }
        //只評估前 111 個 0.5 日之決策視窗
        let m = h.ev.evalPolicy(() => famOf(h.g), {
            toBar: 28 * 6 + 111 * 3,
            onRuns: (r) => {
                runs = r
            },
            ext: [ext],
        })
        assert.equal(m.ext.d.error, undefined)
        assert.equal((runs[0].bars.at(-1) + 3 - runs[0].bars[0]) / 6, 55.5, '鑑別前提: 評估期間共 55.5 日')
        assert.deepEqual([m.nullSideAct.byWeek.days, got.len], [56, 56])
        for (let [nm, x] of [['組成對照', m.nullSideAct.time.both], ['幾何對照', m.nullSideGeo.time.both], ['replaceNull', got.rn], ['timeStat', got.ts], ['timeStat(55 個整日)', got.cut]]) {
            assert.deepEqual([x.nWeeks, x.pTime, x.block], [7, null, null], nm)
            assert(Number.isFinite(x.excess), nm)
        }
        //多一個視窗(56 個整日)者為 8 週而可估
        let w = h.ev.evalPolicy(() => famOf(h.g), { toBar: 28 * 6 + 112 * 3 }).nullSideAct
        assert.deepEqual([w.byWeek.days, w.time.both.nWeeks, w.time.both.pTime !== null], [56, 8, true])
    })

    it('給了基礎單位(L.unitN / L.unit)者:逐週與逐日之損益為依進場棒之實際名義計之 u(與 op.bySide 同一口徑),單數不變;無執行規則與有執行規則(恆收)兩條路徑皆然', () => {
        let { g, L, ev } = mk({ seed: 12, weeks: 16 })
        let L2 = loadLedger(g.dir)
        //各棒之名義相異 ⇒ 漏乘或乘錯棒者對不上
        L2.unitN = Float64Array.from({ length: L2.nBars }, (_, i) => 20 + ((i * 7919) % 2400) * 0.01)
        L2.unit = { rule: { stepSize: 0.001, minQty: 0.001, minNotional: 20 }, buffer: 0.1, uIni: 1e9 }
        let evU = makeEvaluator(L2, { warmupDays: g.warmupDays, cadenceDays: 7, phases: [0, 3], horizons: [7], nullDraws: 19, seed: 11 })
        for (let [nm, accept] of [['全收', null], ['逐訊號', () => true]]) {
            let runs = null
            let m = evU.evalPolicy(() => famOf(g), {
                ...(accept ? { accept } : {}),
                onRuns: (r) => {
                    runs = r
                },
                ext: [dayExt],
            })
            assert.equal(m.ext.d.error, undefined)
            let pnlU = Float64Array.from(L.pnl, (v, j) => v * L2.unitN[L.ent[j]])
            let ref = daysOf({ ...L, off: L.off, ent: L.ent, ext: L.ext, mode: L.mode, pnl: pnlU }, runs)
            let W = m.nullSideAct.byWeek
            let W0 = ev.evalPolicy(() => famOf(g), {}).nullSideAct.byWeek
            for (let [sd, o, p] of [['long', 'lo', 'lp'], ['short', 'so', 'sp']]) {
                nearAll(m.ext.d.day[sd].pnl, ref[p], 1e-6, `${nm} ${sd} 逐日 pnl`)
                nearAll(m.ext.d.day[sd].orders, ref[o], 1e-9, `${nm} ${sd} 逐日 orders`)
                nearAll(W[sd].pnl, toWeeks(ref[p]), 2e-5, `${nm} ${sd} 逐週 pnl`)
                near(sum(W[sd].pnl), m.op.bySide[sd].pnl, 1e-3, `${nm} ${sd} pnl 之和`)
                assert.deepEqual(W[sd].orders, W0[sd].orders)
                assert.deepEqual(W[sd].nullOrders, W0[sd].nullOrders)
            }
        }
    })

    it('已知無內容而損益於時間上成塊:原 p ≤ 0.05(抽 19 次,即勝過全部抽樣)之比例遠高於名目值,時間誤差之 p 接近名目值;已知有內容者仍檢得出(每種 100 組人造帳本)', () => {
        let N = 100
        let run = (o, seed0) => {
            let c = { p: 0, time: 0 }
            for (let i = 0; i < N; i++) {
                let { g, ev } = mk({ weeks: 26, blockDays: 28, ...o, seed: seed0 + i }, { phases: [0], seed: 5 + i })
                let a = ev.evalPolicy(() => famOf(g), {}).nullSideAct
                c.p += a.p <= 0.05 ? 1 : 0
                c.time += a.time.both.pTime !== null && a.time.both.pTime <= 0.05 ? 1 : 0
                fs.rmSync(g.dir, { recursive: true, force: true })
            }
            return { p: c.p / N, time: c.time / N }
        }
        //門檻取在 30 組不同起始種子之分布之外(量測見規則 R-EV-64)
        let no = run({ edge: 0 }, 2000)
        assert(no.p >= 0.1, `無內容: 原 p 之誤判率 ${no.p}`)
        assert(no.time <= 0.15, `無內容: 時間誤差之 p 之誤判率 ${no.time}`)
        assert(no.time < no.p, `無內容: 時間誤差之 p 之誤判率 ${no.time} 應低於 ${no.p}`)
        let yes = run({ edge: 1 }, 3000)
        assert(yes.time >= 0.8, `有內容: 時間誤差之 p 之檢出率 ${yes.time}`)
    })

    it('單數約為隨機組之 1.24 倍、每單有漂移而沒有挑選內容:按單數調整後之誤判率不逾名目 5% 加 2 倍標準誤;同一組資料不調整者明顯超過(80 組人造帳本、26 週)', () => {
        let N = 80
        let c = { adj: 0, raw: 0, ratio: 0 }
        for (let i = 0; i < N; i++) {
            let g = writeDriftLedger(path.join(t.dir, 'drift'), { seed: 26100 + i, weeks: 26, drift: 0.2 })
            let ev = makeEvaluator(loadLedger(g.dir), { warmupDays: g.warmupDays, cadenceDays: 7, phases: [0], horizons: [7], nullDraws: 39, seed: 11 + i })
            let a = ev.evalPolicy(busyPick, {
                ext: [{
                    name: 'd',
                    fn: (api) => ({ text: 'ok', day: api.simulate(api.phases.map((p) => p.sels), null, { byDay: true }).byDay.long.orders.length }),
                }]
            }).nullSideAct
            c.ratio += a.time.long.ratio / N
            c.adj += a.time.both.pTime !== null && a.time.both.pTime <= 0.05 ? 1 : 0
            //不調整: 逐週值直接相減(置於各週之首日), 單數比以 1 計
            let x = new Array(a.byWeek.days).fill(0)
            a.byWeek.long.pnl.forEach((v, w) => {
                x[w * 7] = v - a.byWeek.long.nullPnl[w]
            })
            let one = x.map(() => 1)
            let r = timeStatOf({ orders: one, pnl: x }, { orders: one, pnl: x.map(() => 0) })
            c.raw += r.pTime !== null && r.pTime <= 0.05 ? 1 : 0
            fs.rmSync(g.dir, { recursive: true, force: true })
        }
        let lim = 0.05 + 2 * Math.sqrt(0.05 * 0.95 / N)
        assert(c.ratio > 1.18 && c.ratio < 1.3, `鑑別前提: 單數比 ${c.ratio}`)
        assert(c.adj / N <= lim, `調整後之誤判率 ${c.adj / N}(上限 ${lim})`)
        assert(c.raw / N > lim, `不調整之誤判率 ${c.raw / N}(應超過 ${lim})`)
    })

    it('6 個皆無內容之成品挑最好者:未校正之時間誤差之 p 常過 0.05,timeFamilyOf 校正後接近名目值;其中一個有內容者仍檢得出(每種 40 組人造帳本)', () => {
        let N = 40
        let run = (o, seed0) => {
            let c = { raw: 0, adj: 0 }
            for (let i = 0; i < N; i++) {
                let g = writeTimeLedger(path.join(t.dir, 'multi'), { weeks: 26, blockDays: 14, ...o, seed: seed0 + i })
                let ev = makeEvaluator(loadLedger(g.dir), { warmupDays: g.warmupDays, cadenceDays: 7, phases: [0], horizons: [7], nullDraws: 9, seed: 5 + i })
                let ms = [0, 1, 2, 3, 4, 5].map((f) => ev.evalPolicy(() => famOf(g, f), {}))
                c.raw += Math.min(...ms.map((m) => m.nullSideAct.time.both.pTime)) <= 0.05 ? 1 : 0
                let r = timeFamilyOf(ms.map((m, j) => ({ name: `n${j}`, byWeek: m.nullSideAct.byWeek })))
                assert.equal(r.n, 6)
                c.adj += Math.min(...r.rows.map((x) => x.p)) <= 0.05 ? 1 : 0
                fs.rmSync(g.dir, { recursive: true, force: true })
            }
            return { raw: c.raw / N, adj: c.adj / N }
        }
        let no = run({ edge: 0 }, 7000)
        assert(no.raw >= 0.1, `無內容: 未校正 ${no.raw}`)
        assert(no.adj <= 0.175, `無內容: 校正後 ${no.adj}`)
        assert(no.adj < no.raw)
        let yes = run({ edge: 1.5 }, 8000)
        assert(yes.adj >= 0.75, `有內容: 校正後 ${yes.adj}`)
    })
})

describe('擴充介面(simulate 之 byDay、replaceNull 之 time、api.timeStat;R-EV-64 ②)', function () {
    this.timeout(120000)
    let t
    let ev
    let ids
    before(() => {
        t = makeTmp('evalTimeApi')
        writeSynthLedger(path.join(t.dir, 'L'), { n: 60, nBars: 1500, seed: 3 })
        ev = makeEvaluator(loadLedger(path.join(t.dir, 'L')), { warmupDays: 60, cadenceDays: 7, phases: [0, 3], horizons: [7], nullDraws: 8, seed: 11 })
        ids = (ctx) => [1, 4, 7, 10, 13, 16, 3, 9].map((s) => (s + ctx.k) % ctx.n)
    })
    after(() => {
        t.cleanup()
    })
    let runExt = (fn) => {
        let m = ev.evalPolicy(ids, { ext: [{ name: 'd', fn }] })
        assert.equal(m.ext.d.error, undefined, `擴充診斷拋錯: ${m.ext.d.error}`)
        return m
    }
    //dayOf, 人造之逐日 { orders, pnl }
    let dayOf = (seed, T, drift = 0, rate = 1) => {
        let r = rngOf(seed)
        let orders = Array.from({ length: T }, () => (1 + Math.floor(r() * 4)) * rate)
        return { orders, pnl: orders.map((o) => o * drift + normOf(r)) }
    }

    it('api.timeStat 收兩份 { orders, pnl }(與 byDay.long 同形),先按單數調整;與 timeStatOf 相同;收一般陣列、定型陣列與數字字串;不改寫輸入', () => {
        let x = dayOf(61, 120, 0.4, 1.5)
        let y = dayOf(62, 120, 0.1)
        let want = timeStatOf(x, y)
        assert(want.ratio > 1.3, '鑑別前提: 單數比不為 1')
        runExt((api) => {
            let keep = JSON.stringify([x, y])
            assert.deepEqual(api.timeStat(x, y), want)
            let f = (v) => ({ orders: Float64Array.from(v.orders), pnl: Float64Array.from(v.pnl) })
            assert.deepEqual(api.timeStat(f(x), f(y)), want)
            assert.deepEqual(api.timeStat({ orders: x.orders.map((v) => String(v)), pnl: x.pnl.map((v) => String(v)) }, y), want, '數字字串轉為數值後計算')
            assert.equal(JSON.stringify([x, y]), keep)
            let none = { orders: new Array(120).fill(0), pnl: new Array(120).fill(0) }
            assert.deepEqual([api.timeStat(none, none), api.timeStat(x, none)], [null, null], '兩組皆無單、ref 無單而 obs 有單')
            return { text: 'ok' }
        })
    })

    it('simulate 之 byDay.long 直接交給 api.timeStat;以另一組選集之逐日平均為對照者,與自行組出逐日超額之 timeStatOf 相同', () => {
        runExt((api) => {
            let day = (shift) => api.simulate(api.phases.map((p) => p.sels.map((s) => Array.from(s, (v) => (v + shift) % api.n))), null, { byDay: true }).byDay
            let obs = day(0)
            let refs = [5, 11, 17].map(day)
            let mean = (sd, f) => obs[sd][f].map((_, i) => (refs[0][sd][f][i] + refs[1][sd][f][i] + refs[2][sd][f][i]) / 3)
            for (let sd of ['long', 'short']) {
                let ref = { orders: mean(sd, 'orders'), pnl: mean(sd, 'pnl') }
                let s = api.timeStat(obs[sd], ref)
                assert.deepEqual(s, timeStatOf(obs[sd], ref))
                assert(s.pTime > 0 && s.pTime < 1, sd)
            }
            return { text: 'ok' }
        })
    })

    it('合約 §7 之用法示例(可直接存為 metrics/ 之檔)實跑:輸出不超過字元上限,各側之值齊備', async () => {
        let md = fs.readFileSync(path.join(FD_ROOT, 'contract', 'pick-contract.md'), 'utf8').replace(/\r\n/g, '\n')
        let blocks = md.split('```js').slice(1).map((b) => b.split('```')[0]).filter((b) => b.includes('api.timeStat('))
        assert.equal(blocks.length, 1)
        let code = blocks[0].split('\n').map((l) => l.replace(/^ {4}/, '')).join('\n')
        let fn = (await import(`data:text/javascript;base64,${Buffer.from(code, 'utf8').toString('base64')}`)).default
        let m = runExt(fn)
        assert.equal(typeof m.ext.d.text, 'string')
        for (let sd of ['long', 'short']) {
            let s = m.ext.d[sd]
            assert(Number.isFinite(s.excess) && Number.isFinite(s.ratio) && s.pTime > 0 && s.pTime < 1, JSON.stringify(s))
        }
    })

    it('api.timeStat 之無效輸入 ⇒ 拋錯(訊息為英文、指明參數與元素、不帶輸入值);不影響其後之呼叫', () => {
        let x = dayOf(63, 90, 0.4)
        let y = dayOf(64, 90)
        let M1 = 'invalid obs: must be an object { orders, pnl } of two arrays or typed arrays with the same length'
        let M2 = 'invalid ref: must be an object { orders, pnl } of two arrays or typed arrays with the same length as obs'
        runExt((api) => {
            let msgOf = (...a) => {
                try {
                    api.timeStat(...a)
                }
                catch (err) {
                    return err.message
                }
                return null
            }
            //只給逐日損益(舊形狀)、缺一欄、兩欄不等長者皆拒
            for (let bad of [undefined, null, 'abc', 5, {}, () => 1, x.pnl, { pnl: x.pnl }, { orders: x.orders }, { orders: 'abc', pnl: x.pnl }, { orders: x.orders.slice(1), pnl: x.pnl }]) {
                assert.equal(msgOf(bad, y), M1)
                assert.equal(msgOf(x, bad), M2)
            }
            assert.equal(msgOf(x), M2, 'ref 必給')
            assert.equal(msgOf(x, dayOf(65, 91)), M2)
            let set = (o, f, v) => ({ ...o, [f]: o[f].map((u, i) => (i === 4 ? v : u)) })
            for (let bad of [NaN, Infinity, 'secret-value', '', ' ', null, undefined, true, {}, 5n]) {
                assert.equal(msgOf(set(x, 'pnl', bad), y), 'invalid obs.pnl[4]: must be a finite number')
                assert.equal(msgOf(x, set(y, 'pnl', bad)), 'invalid ref.pnl[4]: must be a finite number')
                assert.equal(msgOf(set(x, 'orders', bad), y), 'invalid obs.orders[4]: must be a non-negative number')
                assert.equal(msgOf(x, set(y, 'orders', bad)), 'invalid ref.orders[4]: must be a non-negative number')
            }
            assert.equal(msgOf(set(x, 'orders', -1), y), 'invalid obs.orders[4]: must be a non-negative number')
            assert.equal(msgOf(set(x, 'pnl', -1), y), null)
            //讀取即拋錯者視為無此欄; 稀疏陣列之缺格 = undefined ⇒ 無效
            let getBad = () => {
                throw new Error('secret-value')
            }
            assert.equal(msgOf(Object.defineProperty({ pnl: x.pnl }, 'orders', { get: getBad }), y), M1)
            let hole = x.pnl.slice()
            delete hole[4]
            assert.equal(msgOf({ orders: x.orders, pnl: hole }, y), 'invalid obs.pnl[4]: must be a finite number')
            assert.deepEqual(api.timeStat(x, y), timeStatOf(x, y))
            return { text: 'ok' }
        })
    })

    it('simulate 之 opts.byDay:未給、false、null 者回傳之形狀與各值不變(既有診斷之輸出不因此變大);給不給皆同一次重放;無效者拒絕', () => {
        runExt((api) => {
            let sels = api.phases.map((p) => p.sels)
            let a = api.simulate(sels)
            assert.deepEqual(Object.keys(a), ['mean', 'byPhase', 'thirds', 'bySide', 'byGroup'])
            for (let v of [undefined, null, false]) {
                assert.deepEqual(api.simulate(sels, null, { byDay: v }), a)
            }
            let { byDay, ...b } = api.simulate(sels, null, { byDay: true })
            assert.deepEqual(b, a)
            assert.deepEqual([Object.keys(byDay), Object.keys(byDay.short)], [['long', 'short'], ['orders', 'pnl']])
            for (let bad of ['true', 1, 0, {}, []]) {
                assert.throws(() => api.simulate(sels, null, { byDay: bad }), (err) => err.message === 'invalid opts.byDay: must be a boolean')
            }
            return { text: 'ok' }
        })
    })

    it('replaceNull 之 opt.time:未給、false、null 者回傳與未加入本鍵時逐鍵相同(不收集逐日值);true 者另附 time,其餘各值不變;與 onlyDecisions 併用者,成品之逐日值為遮罩內決策之重放;無效者拒絕', () => {
        let m = runExt((api) => {
            let a = api.replaceNull()
            assert.deepEqual(Object.keys(a), ['draws', 'mean', 'sd', 'p', 'z', 'excess', 'thirdsMean'])
            for (let v of [undefined, null, false]) {
                assert.deepEqual(api.replaceNull({ time: v }), a)
            }
            let { time, ...rest } = api.replaceNull({ time: true })
            assert.deepEqual(rest, a)
            assert.deepEqual(Object.keys(time), ['both', 'long', 'short', 'ver'])
            //遮罩: 全為真 = 未給; 只留前半之決策者, 逐日超額只含該半段
            let mask = (f) => api.phases.map((p) => p.bars.map((_, i) => f(i, p.bars.length)))
            let p0 = api.replaceNull({ onlyDecisions: mask(() => true) })
            assert.equal(p0.time, undefined)
            let { time: tAll, ...restAll } = api.replaceNull({ onlyDecisions: mask(() => true), time: true })
            assert.deepEqual(restAll, p0)
            assert.deepEqual(tAll, time)
            let half = api.replaceNull({ onlyDecisions: mask((i, n) => i < n / 2), time: true })
            assert(half.time.both.nActive < time.both.nActive, `${half.time.both.nActive} < ${time.both.nActive}`)
            for (let bad of ['true', 1, 0, {}, []]) {
                assert.throws(() => api.replaceNull({ time: bad }), (err) => err.message === 'invalid opt.time: must be a boolean')
            }
            //成品之逐日值與 simulate 重放者同一口徑: 單數比 × 隨機組單數之和 = 成品單數之和
            let obs = api.simulate(api.phases.map((p) => p.sels), null, { byDay: true }).byDay
            return { text: 'ok', time, nObs: obs.long.orders.reduce((s, v) => s + v, 0) }
        })
        let W = m.nullSideAct.byWeek
        near(m.ext.d.nObs, sum(W.long.orders), 1e-4, '成品做多之單數')
        assert.equal(m.ext.d.time.both.nWeeks, m.nullSideAct.time.both.nWeeks)
        assert.notDeepEqual(m.ext.d.time, m.nullSideAct.time, '各抽之亂數不同')
    })

    it('函數凍結、每個診斷各一份;於 simulate 之執行規則內可呼叫(不重放);不改 selHash 與任何既有欄', () => {
        let base = ev.evalPolicy(ids, {})
        let fs2 = []
        let x = dayOf(66, 90, 0.4)
        let y = dayOf(67, 90)
        let one = (api) => {
            fs2.push(api.timeStat)
            let inner = null
            api.simulate(api.phases.map((p) => p.sels), null, {
                accept: () => {
                    inner = inner || api.timeStat(x, y)
                    return true
                }
            })
            return { text: 'ok', inner }
        }
        let m = ev.evalPolicy(ids, { ext: [{ name: 'a', fn: one }, { name: 'b', fn: one }] })
        assert.equal(m.ext.a.error, undefined)
        assert.deepEqual(m.ext.a.inner, timeStatOf(x, y))
        assert(Object.isFrozen(fs2[0]) && Object.isFrozen(fs2[1]) && fs2[0] !== fs2[1])
        for (let key of Object.keys(base).filter((q) => q !== 'ms' && q !== 'ext')) {
            assert.deepEqual(m[key], base[key], key)
        }
    })

    it('內建物件被改:診斷改寫 Math.sqrt 或 Array.prototype.push 後呼叫 api.timeStat ⇒ 拋 EVAL_INTEGRITY(不以被改之內建物件計算),該次評估失敗;還原後照常', () => {
        let x = dayOf(68, 90, 0.4)
        let y = dayOf(69, 90)
        for (let [nm, set] of [
            ['Math.sqrt', () => {
                let o = Math.sqrt
                Math.sqrt = () => 1e-9
                return () => {
                    Math.sqrt = o
                }
            }],
            ['Array.prototype.push', () => {
                let o = Array.prototype.push
                // eslint-disable-next-line no-extend-native
                Array.prototype.push = function () {
                    return this.length
                }
                return () => {
                    // eslint-disable-next-line no-extend-native
                    Array.prototype.push = o
                }
            }],
        ]) {
            let back = null
            let got = null
            let inner = null
            let outer = null
            try {
                ev.evalPolicy(ids, {
                    ext: [{
                        name: 'd',
                        fn: (api) => {
                            back = set()
                            try {
                                got = api.timeStat(x, y)
                            }
                            catch (err) {
                                inner = err
                            }
                            back()
                            return { text: 'ok' }
                        }
                    }]
                })
            }
            catch (err) {
                outer = err
            }
            assert.equal(got, null, `${nm}: 未回傳任何統計`)
            assert.deepEqual([inner && inner.code, inner && inner.items.includes(nm), outer && outer.code], ['EVAL_INTEGRITY', true, 'EVAL_INTEGRITY'], `${nm}: 診斷自行攔下者該次評估仍失敗`)
        }
        assert.deepEqual(runExt((api) => ({ text: 'ok', s: api.timeStat(x, y) })).ext.d.s, timeStatOf(x, y))
    })
})

describe('判讀之選配條件 settings.score.ladder1.timeP 與標示(R-EV-64 ④)', function () {
    this.timeout(240000)
    let t
    before(() => {
        t = makeTmp('evalTimeP')
    })
    after(() => {
        t.cleanup()
    })
    let LIM = { monthlyOrders: 400, peakHold: 50 }
    let SC = { ladder1: { S: 15, nullP: 0.05 }, ladder2: { freshMin: 10, worstPhaseMin: 5 }, ladder3: { monthlyOrders: 300, peakHold: 30 }, freqBands: [100, 250] }
    let withP = (timeP, o = {}) => ({ ...SC, ladder1: { ...SC.ladder1, ...o, timeP } })
    let bothOf = (pt) => ({ excess: 3, ratio: 1, seTime: 1, zTime: 3, pTime: pt, block: 7, df: 19, nWeeks: 20, nActive: 20, blocks: [] })
    //pTime 之各種情形: 數值、無從估計(null)、舊節點(無 time 欄)、合計無值(noSide)
    let mOf = (pt, { p = 0.02, triggered = true, recent = null } = {}) => ({
        op: { eqYr: { mean: 40, min: 30 }, monthlyOrders: { mean: 80 }, peakHold: { max: 25 } },
        fresh: { 7: { eqYr: { mean: 20 } } },
        sel: { sizeMax: 40 },
        null: { p: 0.01 },
        nullSideAct: { excess: 3, p, share: 0.3, mean: 5, half: 50, triggered, ...(pt === undefined ? {} : { time: { both: pt === 'noSide' ? null : bothOf(pt), long: null, short: null, ver: 1 } }) },
        ext: recent ? { nullRecentAct: { text: 'x', side: recent } } : {},
    })
    let PT = [undefined, null, 'noSide', 0.000001, 0.05, 0.0504, 0.9]

    it('scoreOf:未給(含 null)者與未加入此鍵時之輸出逐字相同(不論 time 之值);給了者另須 pTime ≤ timeP,無值或無從估計者不過、不論 triggered;數字字串同數字;無效者拒絕', () => {
        assert.deepEqual(Object.keys(evalScoreOf(SC, 'score').ladder1), ['S', 'nullP'])
        for (let pt of [undefined, null, 'noSide', 0.001, 0.9]) {
            for (let p of [0.02, 0.2]) {
                let a = scoreOf(mOf(pt, { p }), { limits: LIM, score: SC })
                assert.deepEqual(scoreOf(mOf(pt, { p }), { limits: LIM, score: withP(null) }), a)
                assert.deepEqual(a, scoreOf(mOf(undefined, { p }), { limits: LIM, score: SC }))
                assert(!JSON.stringify(a).includes('時間誤差'))
            }
        }
        let lad = (pt, timeP, o) => scoreOf(mOf(pt, o), { limits: LIM, score: withP(timeP) })
        assert.deepEqual([0.01, 0.05, 0.050001, 0.9, null, undefined, 'noSide'].map((pt) => lad(pt, 0.05).ladder >= 1), [true, true, false, false, false, false, false])
        assert.equal(lad(0.9, 0.05, { triggered: false }).ladder, 0, '不論 triggered')
        assert(lad(0.01, 0.05).ladder >= 1)
        assert.equal(lad(0.01, 0.05, { p: 0.2 }).ladder, 0, '只收緊: 原條件不過者不因此通過')
        assert.deepEqual(lad(0.03, '0.02'), lad(0.03, 0.02))
        assert(JSON.stringify(lad(0.9, 0.05).flags).includes('時間誤差之 p 0.9'), JSON.stringify(lad(0.9, 0.05).flags))
        assert(JSON.stringify(lad(null, 0.05).flags).includes('時間誤差之 p 無從估計'), JSON.stringify(lad(null, 0.05).flags))
        for (let bad of [-0.1, 1.5, 'abc', true, {}]) {
            assert.throws(() => evalScoreOf(withP(bad), 'score'), /^Error: invalid score\.ladder1\.timeP: must be /)
        }
    })

    //mkP, 合成專案(不起子行程); 派工為替身: 只記下任務書而回失敗
    let mkP = (score) => {
        let briefs = []
        let st = getSettings()
        let d = path.join(t.dir, `proj_${Math.random().toString(36).slice(2, 8)}`)
        st.resources = {}
        st.rsi = { ...st.rsi, root: path.join(d, 'rsi'), docLimits: false, maxArmsPerNode: 4, autoFill: false }
        st.records = { nodeDir: path.join(d, 'rsi/records/nodes'), dreamDir: path.join(d, 'rsi/records/dreams'), trashDir: path.join(d, 'rsi/records/trash'), workDir: path.join(d, 'rsi/work'), toolboxDir: path.join(d, 'rsi/toolbox') }
        st.eval.ledgerDir = path.join(d, 'ledger')
        fs.mkdirSync(st.eval.ledgerDir, { recursive: true })
        fs.writeFileSync(path.join(st.eval.ledgerDir, 'meta.json'), JSON.stringify({ key: 'synthTP' }), 'utf8')
        st.score = score
        let dispatch = async (role, { prompt }) => {
            briefs.push(fs.readFileSync(path.join(path.resolve(st.FD_ROOT, /請閱讀 (\S+)\/brief\.md/.exec(prompt)[1]), 'brief.md'), 'utf8'))
            return { ok: false, error: 'fake' }
        }
        let P = makeProject(st, { dispatch, gate: null, catalogFile: path.join(d, 'catalog.json') })
        P.rsi.init()
        return { P, st, briefs }
    }
    let nodeOf = (m) => ({ raw: { metrics: m } })

    it('「有內容」:給了者內建版與近期活躍度版各另須其時間誤差之 p;未給者不看;與 scoreOf 同一解讀;近期版之 side 無 time 而 timeP 已設 ⇒ 不計入(須補算)', () => {
        let off = mkP(SC).P
        let on = mkP(withP(0.05)).P
        assert.deepEqual(PT.map((pt) => off.hasContent(nodeOf(mOf(pt)))), PT.map(() => true))
        assert.deepEqual(PT.map((pt) => on.hasContent(nodeOf(mOf(pt)))), [false, false, false, true, true, false, false])
        for (let pt of PT) {
            assert.equal(on.hasContent(nodeOf(mOf(pt))), scoreOf(mOf(pt), { limits: LIM, score: withP(0.05) }).ladder >= 1)
        }
        let rec = (pt) => ({ excess: 2, p: 0.01, ...(pt === undefined ? {} : { time: { both: { pTime: pt } } }) })
        assert.deepEqual([undefined, 0.01, 0.2].map((pt) => off.hasContent(nodeOf(mOf(0.01, { recent: rec(pt) })))), [true, true, true])
        assert.deepEqual([undefined, 0.01, 0.2].map((pt) => on.hasContent(nodeOf(mOf(0.01, { recent: rec(pt) })))), [false, true, false])
    })

    //mapOf, 依 cases(各節點之 metrics)入樹後之搜尋地圖、看板與各節點之列
    let mapOf = (score, cases) => {
        let { P, st, briefs } = mkP(score)
        let arms = P.selectable.map((a) => a.id)
        let ids = cases.map((c, i) => {
            let spec = { arms: [arms[i]], base: null }
            let id = P.idOf(spec)
            let m0 = mOf(c.pt, c)
            let m = { ...m0, op: { eqYr: { mean: 40 + i, min: 30 + i, byPhase: [1, 2, 3, 4, 5, 6, 7].map((v) => v + i) }, monthlyOrders: { mean: 80 + i }, peakHold: { max: 25 } }, null: { mean: -3 - i, excess: 7 + i, z: 1.8, p: 0.01, sigPerPick: 1 }, sel: { longRatio: 0.5 + i / 100, sizeMax: 4, sizeMean: 3, sigPerPick: 1.05 + i / 100 } }
            let raw = { selHash: `s${i}`, metrics: m, issues: [], train: { longRatio: 0.51, tags: [], shortShare: 0.24 } }
            P.rsi.store.putNode({ id, spec, specHash: specHash(spec), status: 'executed', parents: [], round: 1, raw, score: { S: 37 + i, ladder: 1, flags: { vetoed: false, why: [] } }, evidence: { trust: 'trusted' } })
            return id
        })
        P.writeBoard()
        let read = (f) => fs.readFileSync(path.join(st.rsi.root, f), 'utf8')
        let map = read('SEARCH_MAP.md')
        let board = read('ARMS_BOARD.md')
        return { P, briefs, ids, map, board, tree: ids.map((id) => map.split('\n').find((s) => s.includes(`\`${id.slice(0, 8)}\` `))), rows: ids.map((id) => board.split('\n').find((s) => s.startsWith(`| \`${id}\` |`))) }
    }
    //cases: 過、未過、無值(舊節點)、無從估計、內建不過(原條件)、近期版過而無 time、近期版之 time 未過
    let rec = (p, pt) => ({ excess: 2, p, ...(pt === undefined ? {} : { time: { both: { pTime: pt } } }) })
    let CASES = [{ pt: 0.01 }, { pt: 0.2345 }, { pt: undefined }, { pt: null }, { pt: 0.3, p: 0.4 }, { pt: 0.01, recent: rec(0.01) }]
    let hasC = (s) => s.includes(';**有內容**')

    it('搜尋地圖與看板:未給 timeP 者「有內容」不變而標示時間誤差(未過者帶 p 值、無值者註明);原條件不過者不標;說明寫明門檻與「不等於已證實有挑選內容」', () => {
        let a = mapOf(SC, CASES)
        assert.deepEqual(a.tree.map(hasC), [true, true, true, true, false, true], '判定不受時間誤差影響')
        let mark = (s) => ['時間誤差未過(0.2345)', '無時間誤差之值', '近期版未算時間誤差,須補算'].filter((x) => s.includes(x))
        assert.deepEqual(a.tree.map(mark), [[], ['時間誤差未過(0.2345)'], ['無時間誤差之值'], ['無時間誤差之值'], [], []])
        assert.deepEqual(a.rows.map(mark), [[], ['時間誤差未過(0.2345)'], ['無時間誤差之值'], ['無時間誤差之值'], [], []])
        assert(a.tree.every((s) => s.includes('時間誤差之 p ')), '各節點並列時間誤差之 p')
        assert(a.rows[1].includes(' / 0.2345 / '), a.rows[1])
        for (let s of ['此為機械判準,不等於已證實有挑選內容', '時間誤差之 p', '合約 §5', '> 0.05 者標「時間誤差未過(p 值)」']) {
            assert(a.map.includes(s), `搜尋地圖: ${s}`)
        }
        assert(!a.map.includes('活躍度定義不一致 —— '), '缺 time 者不列為活躍度定義不一致')
        assert(a.board.includes('有無挑選內容,先以這兩欄之超額與 p 初判'), '看板之說明')
        assert(!/無效/.test(a.board.split('\n').filter((s) => s.includes('時間誤差')).join('')), 'p 大只寫分辨不出')
    })

    it('搜尋地圖:給了 timeP 者「有內容」另須其條件、說明寫明;近期版缺 time 者標「近期版未算時間誤差,須補算」、未過者標其 p,皆不標「活躍度定義不一致」', () => {
        let b = mapOf(withP(0.05), [...CASES.slice(0, 5), { pt: 0.01, recent: rec(0.01) }, { pt: 0.01, recent: rec(0.01, 0.3) }, { pt: 0.01, recent: rec(0.01, 0.02) }, { pt: 0.01, recent: rec(0.4, 0.3) }])
        assert.deepEqual(b.tree.map(hasC), [true, false, false, false, false, false, false, true, false])
        assert(b.tree[5].includes('近期版未算時間誤差,須補算') && !b.tree[5].includes('活躍度定義不一致'), b.tree[5])
        assert(b.tree[6].includes('近期版之時間誤差未過(0.3)') && !b.tree[6].includes('活躍度定義不一致'), b.tree[6])
        assert(b.tree[8].includes('活躍度定義不一致') && !b.tree[8].includes('近期版之時間誤差未過'), '近期版之原有條件不過者照舊')
        assert(b.map.includes('、時間誤差之 p ≤ 0.05'))
        //標示之門檻: 未給 timeP 者為 nullP、給了者為 timeP
        let c = mapOf(withP(0.3), [{ pt: 0.2345 }])
        assert.deepEqual([hasC(c.tree[0]), c.tree[0].includes('時間誤差未過')], [true, false])
        let d = mapOf({ ...SC, ladder1: { S: 15, nullP: 0.3 } }, [{ pt: 0.2345 }, { pt: 0.31 }])
        assert.deepEqual(d.tree.map((s) => s.includes('時間誤差未過')), [false, true])
    })

    it('做夢任務書之節點一覽(由樹產生;派工為替身):「組成對照」一欄並列時間誤差之 p 與標示;無值者 —', async () => {
        let a = mapOf(SC, CASES)
        await a.P.redream(1)
        assert(a.briefs.length >= 1, '鑑別前提: 確有派做夢')
        let row = a.ids.map((id) => a.briefs[0].split('\n').find((s) => s.startsWith(`| \`${id}\` |`)))
        assert(row.every((s) => typeof s === 'string'), '各節點各一列')
        //夾具之值: 超額 3、p 0.02(第 5 個為 0.4)
        let comp = (s) => s.split(' | ').find((x) => x.startsWith('3.0 / ')).split(' / ').slice(0, 3).join(' / ')
        assert.deepEqual(row.map(comp), ['3.0 / 0.02 / 0.01', '3.0 / 0.02 / 0.2345', '3.0 / 0.02 / —', '3.0 / 0.02 / —', '3.0 / 0.4 / 0.3', '3.0 / 0.02 / 0.01'])
        assert.deepEqual(row.map((s) => [s.includes('(時間誤差未過(0.2345))'), s.includes('(無時間誤差之值)')]), [[false, false], [true, false], [false, true], [false, true], [false, false], [false, false]])
    })

    it('節點文件之補充說明(notesOf):緊接組成對照一列之後;單數比偏離 1 逾 10% 與結論隨塊長改變者註明;無此值者註明', () => {
        //其餘之欄取自一次真之評估; 只有時間誤差之值為指定者
        let g = writeTimeLedger(path.join(t.dir, 'notes'), { seed: 3, weeks: 12 })
        let m0 = makeEvaluator(loadLedger(g.dir), { warmupDays: g.warmupDays, cadenceDays: 7, phases: [0], horizons: [7], nullDraws: 4, seed: 11 }).evalPolicy(() => [0, 1, 2, 3], {})
        let m = {
            ...m0,
            nullSideAct: { ...m0.nullSideAct, time: { both: { ...bothOf(0.03), ratio: 1.3, blocks: [{ block: 7, se: 1, df: 19, pTime: 0.01 }, { block: 14, se: 1, df: 9, pTime: 0.02 }, { block: 28, se: 1, df: 4, pTime: 0.09 }] }, long: null, short: null, ver: 1 } },
        }
        let n = notesOf(m, null, null, null, false, null, 0.05)
        let i = n.findIndex((s) => s.startsWith('同側同活躍度虛無(組成對照'))
        assert(i >= 0 && n[i + 1].startsWith('組成對照之時間誤差('), n[i + 1])
        assert(n[i + 1].includes('單數比 1.30,與隨機組相差逾 10%、已按單數調整') && n[i + 1].includes('以 0.05 判定之結論隨塊長改變') && n[i + 1].includes('分辨不出') && n[i + 1].includes('合約 §5'), n[i + 1])
        assert(!notesOf(m, null, null, null, false, null, 0.1).join('').includes('隨塊長改變'))
        let q = notesOf({ ...m, nullSideAct: { ...m.nullSideAct, time: undefined } })
        assert(q.includes('組成對照之時間誤差: 本次評估無此值'))
    })

    it('專案之合約:未給者逐字不變;給了者只多一句,且不含「p ≤ 」字樣(階梯之錨點之次數不變)', () => {
        let refSt = JSON.parse(fs.readFileSync(path.join(FD_ROOT, 'settings.json'), 'utf8'))
        let ref = fs.readFileSync(path.join(FD_ROOT, 'contract', 'pick-contract.md'), 'utf8')
        let stOf = (o = {}) => {
            let s = JSON.parse(JSON.stringify(refSt))
            Object.assign(s.score.ladder1, o)
            return s
        }
        assert.equal(renderContract(ref, { settings: stOf() }), ref)
        assert.equal(renderContract(ref, { settings: stOf({ timeP: null }) }), ref)
        let c = renderContract(ref, { settings: stOf({ timeP: 0.03 }) })
        assert.equal(c.replace(',且組成對照之時間誤差之 `pTime` ≤ 0.03', ''), ref, '只多這一句')
        assert.equal(c.split('p ≤ 0.05').length, ref.split('p ≤ 0.05').length)
    })

    it('initProject 實跑至寫檔:timeP 為 0.05、0.055、與 nullP 不同值三案皆寫出合約,階梯 1 之兩個門檻各為所設之值(原: 插入之字樣與錨點相同而中止)', () => {
        let refSt = JSON.parse(fs.readFileSync(path.join(FD_ROOT, 'settings.json'), 'utf8'))
        let ref = fs.readFileSync(path.join(FD_ROOT, 'contract', 'pick-contract.md'), 'utf8')
        let nRef = ref.split('p ≤ 0.05').length - 1
        for (let [i, [nullP, timeP]] of [[0.05, 0.05], [0.05, 0.055], [0.1, 0.05], [0.01, 0.055]].entries()) {
            let root = path.join(t.dir, `init${i}`)
            fs.mkdirSync(root, { recursive: true })
            let s = JSON.parse(JSON.stringify(refSt))
            Object.assign(s.score.ladder1, { nullP, timeP })
            fs.writeFileSync(path.join(root, 'settings.json'), JSON.stringify(s, null, 4), 'utf8')
            initProject({ root })
            let c = fs.readFileSync(path.join(root, 'docs', 'pick-contract.md'), 'utf8')
            assert(c.includes(`之 \`p ≤ ${nullP}\`,且組成對照之時間誤差之 \`pTime\` ≤ ${timeP};2 = `), `nullP ${nullP}, timeP ${timeP}`)
            assert.equal(c.split(`p ≤ ${nullP}`).length - 1, nRef, '虛無 p 之各處皆為所設之值')
            assert.equal(c.split('`pTime` ≤ ').length - 1, 1 + (ref.split('`pTime` ≤ ').length - 1))
        }
    })

    it('節點任務書:未給者不含此條件且輸出相同,給了者之階梯 1 寫明', () => {
        let refSt = JSON.parse(fs.readFileSync(path.join(FD_ROOT, 'settings.json'), 'utf8'))
        let root = path.join(t.dir, 'tb')
        let arm = { id: 'A04_act', layer: 'A', layerName: '資格層', title: 't', desc: 'd', grid: null }
        let brief = (timeP) => {
            let s = JSON.parse(JSON.stringify(refSt))
            if (timeP !== undefined) {
                s.score.ladder1.timeP = timeP
            }
            let st = { ...s, FD_ROOT: root, rsi: { root: path.join(root, 'rsi'), guides: false, maxArmsPerNode: 3 }, records: { nodeDir: path.join(root, 'n'), dreamDir: path.join(root, 'd'), workDir: path.join(root, 'w') }, eval: { ...s.eval, ledgerDir: path.join(root, 'ledger') } }
            return makeTexts({ st, FD_ROOT: root }).nodeBrief({ workDir: path.join(root, 'w', 'nodeX'), task: { goal: 'g', type: 'explore', claim: null, arms: [arm], base: null, refs: [], direction: null, toolbox: { dir: 'rsi/toolbox', index: 'rsi/toolbox/README.md', indexName: 'README.md', nTools: 3 } }, round: 2, nodeId: 'nodeX', attempt: 1 })
        }
        let b0 = brief()
        assert(!b0.includes('、時間誤差 p ≤ '))
        assert.equal(brief(null), b0)
        assert(brief(0.03).includes(`且各虛無之 p ≤ ${refSt.score.ladder1.nullP}、時間誤差 p ≤ 0.03;2 = `))
        assert(b0.includes('之超額與 p,及前者之時間誤差之 p(大者未排除期間運氣)**'))
    })
})

describe('命令列之輸出(R-EV-64 ①)', function () {
    this.timeout(180000)
    let t
    before(() => {
        t = makeTmp('evalTimeCli')
    })
    after(() => {
        t.cleanup()
    })

    it('g_eval.mjs --mode full:於同側同活躍度虛無之後印一列時間誤差;結果檔帶 time 與 byWeek,可直接交給 tools/timeFamily.mjs', () => {
        let root = path.join(t.dir, 'p')
        writeSynthLedger(path.join(root, 'ledger', 'eval'), { n: 60, nBars: 2400, seed: 7 })
        fs.mkdirSync(path.join(root, 'rsi', 'toolbox', 'metrics'), { recursive: true })
        fs.writeFileSync(path.join(root, 'settings.json'), JSON.stringify({
            periods: { train: { start: '2022-07-01T00:00:00', end: '2023-01-17T00:00:00' }, backtest: { start: '2023-01-17T00:00:00', end: '2023-08-05T00:00:00' } },
            eval: { ledgerDir: './ledger/eval', warmupDays: 60, cadenceDays: 7, phases: [0, 3], horizons: [7], nullDraws: 8, seed: 1, limits: { monthlyOrders: 400, peakHold: 50 } },
            score: { ladder1: { S: 15, nullP: 0.05 }, ladder2: { freshMin: 10, worstPhaseMin: 5 }, ladder3: { monthlyOrders: 300, peakHold: 30 }, freqBands: [100, 250] },
            rsi: { root: './rsi' },
            records: {},
            dispatch: {},
        }), 'utf8')
        let env = { ...process.env, ARSI_ROOT: root }
        delete env.ARSI_HARNESS
        let outs = [1, 2].map((q) => {
            fs.writeFileSync(path.join(root, `pick_${q}.mjs`), `export default function pick(ctx) { return [1, 4, 7, 10, 13, 16].map((s) => (s * ${q} + ctx.k) % ctx.n) }\n`, 'utf8')
            let out = path.join(root, `r${q}.json`)
            let r = spawnSync(process.execPath, [path.join(FD_ROOT, 'src', 'cli', 'eval.mjs'), '--pick', path.join(root, `pick_${q}.mjs`), '--mode', 'full', '--out', out], { cwd: root, env, windowsHide: true, encoding: 'utf8', timeout: 150000 })
            assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`.slice(0, 1500))
            let lines = r.stdout.split('\n')
            let i = lines.findIndex((s) => s.startsWith('組成對照之時間誤差'))
            assert(i > 0, r.stdout.slice(0, 3000))
            assert(/同側同活躍度虛無/.test(lines[i - 1]), lines[i - 1])
            assert(/合計 損益超額 .*做多 損益超額 .*做空 損益超額 /.test(lines[i]), lines[i])
            assert(lines[i].includes('tools/timeFamily.mjs') && lines[i].includes('分辨不出'), lines[i])
            let m = JSON.parse(fs.readFileSync(out, 'utf8')).metrics
            assert.deepEqual(Object.keys(m.nullSideAct).slice(-2), ['time', 'byWeek'])
            assert.deepEqual(Object.keys(m.nullSideAct.byWeek.long), ['orders', 'pnl', 'nullOrders', 'nullPnl'])
            assert.deepEqual(Object.keys(m.nullSideGeo).slice(-1), ['time'])
            assert(lines[i].endsWith(timeTextOf(m.nullSideAct.time, 0.05)))
            return { out, m }
        })
        let r = spawnSync(process.execPath, [path.join(FD_ROOT, 'src', 'tools', 'timeFamily.mjs'), ...outs.map((o) => o.out), '--json'], { cwd: root, env, windowsHide: true, encoding: 'utf8', timeout: 60000 })
        assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`.slice(0, 1500))
        let j = JSON.parse(r.stdout)
        assert.deepEqual([j.n, j.rows.length], [2, 2])
        j.rows.forEach((x, i) => near(x.excess, outs[i].m.nullSideAct.time.both.excess, 1e-6, `第 ${i} 個成品之超額與 time.both 同一口徑`))
    })
})
