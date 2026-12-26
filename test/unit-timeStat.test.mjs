import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { spawnSync } from 'child_process'
import { timeStatOf, sideTimeOf, timeTextOf, pTextOf, TIME_STAT_VERSION, TIME_BLOCKS, TIME_MIN_WEEKS, DAY_COLS, ZERO_REL } from '../src/eval/timeStat.mjs'
import { timeFamilyOf, timeFamilyTextOf, FLIP_BLOCK, FLIP_STEP, FLIP_COUNT } from '../src/domain/timeFamily.mjs'
import { makeTmp, FD_ROOT } from './tools/synthLedger.mjs'
import { rngOf, normOf } from './tools/synthTimeLedger.mjs'


//時間誤差之統計與多個成品之校正(規則 R-EV-64; 純函數與唯讀工具; 評估器之接線見 unit-evalTime)
//  規格:
//    ①單數調整: 各側以整段期間之單數比 r = Σ成品單數 ÷ Σ隨機組單數換算, 逐日超額 = 成品損益 − r × 隨機組損益; 合計為兩側調整後相加; 輸出單數比, 偏離 1 逾 10% 者於文字註明
//      隨機組單數為 0 而成品不為 0 之側無從調整 ⇒ 該側與合計皆為 null
//    ②檢定: w-statistic 之 blockSumTest(塊長 7、14、28 日、各塊長對全部切點取平均、取標準誤最大者; 自由度 = 完整塊數 − 1); 另帶 df 與三種塊長各自之結果; 結論隨塊長改變者於文字註明
//    ③不可估(null, 不視為顯著): 完整之週少於 8、成品有單之週少於 8、逐日超額全同或只剩捨入殘差、非有限數
//    ④版本: 輸出值改變 ⇒ TIME_STAT_VERSION 調高(黃金值案)
//    ⑤從多個成品挑最好者: timeFamilyOf 以 w-statistic 之 signFlipMaxZ(塊長 28 日、塊界每次移 7 日)校正; 工具 tools/timeFamily.mjs 直接讀評估結果檔

//── 獨立參考實作(不借用 src 與其所用之統計套件; 運算形式亦不同)──
//tailOf, t 分布之單尾機率 P(T > t): 以 t = √ν tan θ 換元 ⇒ 密度正比於 cos^(ν−1) θ, 於 [−π/2, π/2] 上以 Simpson 積分
let tailOf = (t, nu) => {
    let f = (a) => Math.cos(a) ** (nu - 1)
    let simp = (a, b, n = 20000) => {
        let h = (b - a) / n
        let s = f(a) + f(b)
        for (let i = 1; i < n; i++) {
            s += f(a + i * h) * (i % 2 === 1 ? 4 : 2)
        }
        return s * h / 3
    }
    return simp(Math.atan(t / Math.sqrt(nu)), Math.PI / 2) / simp(-Math.PI / 2, Math.PI / 2)
}
let sum = (v) => v.reduce((a, x) => a + x, 0)
//refStat, 逐日超額 x 之統計: 以前綴和取塊和、以「平方和 − 平均之平方」求變異數
let refStat = (x) => {
    let T = x.length
    let cum = [0]
    for (let v of x) {
        cum.push(cum[cum.length - 1] + v)
    }
    let each = [7, 14, 28].map((B) => {
        let vs = []
        for (let o = 0; o < B; o++) {
            let q = []
            for (let i = o; i + B <= T; i += B) {
                q.push(cum[i + B] - cum[i])
            }
            if (q.length >= 2) {
                let m = sum(q) / q.length
                vs.push((q.reduce((a, v) => a + v * v, 0) - q.length * m * m) / (q.length - 1))
            }
        }
        let se = Math.sqrt(sum(vs) / vs.length * T / B)
        let df = Math.floor(T / B) - 1
        return { block: B, se, df, z: cum[T] / se, p: tailOf(cum[T] / se, df) }
    })
    let best = each.reduce((a, e) => (e.se > a.se ? e : a))
    return { excess: cum[T], each, best }
}
//refAdj, 單數調整(逐日)
let refAdj = (obs, ref) => {
    let r = sum(obs.orders) / sum(ref.orders)
    return { r, x: obs.pnl.map((v, i) => v - ref.pnl[i] * r) }
}
let near = (a, b, tol, w) => assert(Math.abs(a - b) <= tol, `${w}: ${a} 與 ${b} 相差逾 ${tol}`)

//dayOf, 人造之逐日單數與損益: 每日 1 ~ 5 單(rate 倍), 損益 = 每單之塊行情(block 日一塊)+ 漂移 + 個別雜訊
let dayOf = (seed, T, { block = 7, drift = 0, rate = 1 } = {}) => {
    let r = rngOf(seed)
    let lv = Array.from({ length: Math.ceil(T / block) + 1 }, () => normOf(r))
    let orders = Array.from({ length: T }, () => (1 + Math.floor(r() * 5)) * rate)
    return { orders, pnl: orders.map((o, d) => o * (drift + 0.3 * lv[Math.floor(d / block)]) + Math.sqrt(o) * normOf(r)) }
}
let zeros = (T) => ({ orders: new Array(T).fill(1), pnl: new Array(T).fill(0) })
//plain, 逐日損益 x(每日 1 單)對「每日 1 單、損益 0」: 單數比為 1 ⇒ 超額即 x
let plain = (x) => timeStatOf({ orders: x.map(() => 1), pnl: x }, zeros(x.length))
let NUL = { seTime: null, zTime: null, pTime: null, block: null, df: null }

describe('時間誤差之統計(timeStatOf;R-EV-64 ①②③)', function () {
    it('單數比、總和、標準誤、z、p、塊長、自由度與三種塊長各自之值,皆與獨立參考實作相符(多種長度、相依長度與單數比;含非 7 之倍數之日數、負超額)', () => {
        let ws = new Set()
        let rs = []
        for (let [seed, T, block, drift, rate] of [[1, 56, 7, 0.1, 1], [2, 182, 7, 0.2, 1.3], [3, 185, 14, 0.15, 0.7], [4, 300, 28, -0.2, 1.24], [5, 301, 3, 0.05, 2], [6, 90, 28, 0.4, 1], [7, 63, 1, 0, 1.1], [8, 730, 20, 0.03, 0.5], [9, 126, 1, 0.2, 1.05], [10, 400, 14, 0, 1.5]]) {
            let obs = dayOf(seed, T, { block, drift, rate })
            let ref = dayOf(seed + 500, T, { block: 14, drift: 0.05 })
            let a = timeStatOf(obs, ref)
            let { r, x } = refAdj(obs, ref)
            let b = refStat(x)
            ws.add(b.best.block)
            rs.push(r)
            let w = `T=${T}`
            near(a.ratio, r, 1e-6, `${w} ratio`)
            near(a.excess, b.excess, 1e-6, `${w} excess`)
            near(a.seTime, b.best.se, 1e-6, `${w} seTime`)
            near(a.zTime, b.best.z, 2e-6, `${w} zTime`)
            near(a.pTime, b.best.p, 2e-6, `${w} pTime`)
            assert.deepEqual([a.block, a.df, a.nWeeks, a.nActive], [b.best.block, b.best.df, Math.floor(T / 7), Math.ceil(T / 7)])
            assert.deepEqual(a.blocks.map((e) => [e.block, e.df]), b.each.map((e) => [e.block, e.df]))
            a.blocks.forEach((e, i) => {
                near(e.se, b.each[i].se, 1e-6, `${w} blocks[${i}].se`)
                near(e.pTime, b.each[i].p, 2e-6, `${w} blocks[${i}].pTime`)
            })
            assert.equal(a.zTime < 0, a.excess < 0)
            assert(a.zTime < 0 ? a.pTime > 0.5 : a.pTime < 0.5, '單尾: 負超額之 p 大於 0.5')
        }
        assert.deepEqual([...ws].sort((p, q) => p - q), [7, 14, 28], '鑑別前提: 三種塊長皆曾為最大者')
        assert(rs.some((r) => r > 1.2) && rs.some((r) => r < 0.8), '鑑別前提: 單數比有大於與小於 1 者')
        assert.deepEqual([TIME_BLOCKS, TIME_MIN_WEEKS], [[7, 14, 28], 8])
        //參考實作本身: 與 t 分布之公開臨界值相符(單尾 0.05: 自由度 3、10、25 = 2.3534、1.8125、1.7081)
        for (let [nu, c] of [[3, 2.353363], [10, 1.812461], [25, 1.708141]]) {
            near(tailOf(c, nu), 0.05, 1e-6, `t 臨界值 自由度 ${nu}`)
        }
    })

    it('單數較多而每單之損益與隨機組相同者:超額為 0、不可估(多出之單數 × 漂移不是挑選內容);未調整者會得到極小之 p', () => {
        let r = rngOf(77)
        let T = 182
        let o = Array.from({ length: T }, () => 1 + Math.floor(r() * 4))
        let per = Array.from({ length: T }, () => 0.2 + 0.1 * normOf(r))
        let ref = { orders: o, pnl: o.map((v, d) => v * per[d]) }
        for (let k of [1.24, 3, 0.5]) {
            let obs = { orders: o.map((v) => v * k), pnl: o.map((v, d) => v * k * per[d]) }
            assert.deepEqual(timeStatOf(obs, ref), { excess: 0, ratio: k, ...NUL, nWeeks: 26, nActive: 26, blocks: [7, 14, 28].map((b) => ({ block: b, se: null, df: Math.floor(T / b) - 1, pTime: null })) }, `單數比 ${k}`)
        }
        //鑑別前提: 不調整(直接相減)者於單數比 1.24 即顯著
        let raw = refStat(o.map((v, d) => v * 0.24 * per[d]))
        assert(raw.best.p < 1e-4, `未調整之 p ${raw.best.p}`)
    })

    it('單數比為整段期間一個值:在有利之時段多下單之差仍留在超額內(調整不消去下單時機)', () => {
        //奇數週每單賺 1、偶數週每單賠 1; 隨機組每日 2 單, 成品於奇數週每日 3 單、偶數週每日 1 單(總單數相同)
        let T = 140
        let good = (d) => Math.floor(d / 7) % 2 === 0
        let ref = { orders: Array.from({ length: T }, () => 2), pnl: Array.from({ length: T }, (_, d) => (good(d) ? 2 : -2)) }
        let obs = { orders: Array.from({ length: T }, (_, d) => (good(d) ? 3 : 1)), pnl: Array.from({ length: T }, (_, d) => (good(d) ? 3 : -1)) }
        let a = timeStatOf(obs, ref)
        assert.deepEqual([a.ratio, a.excess], [1, T])
    })

    it('換單位:逐日損益同乘一個正數者 z、p、塊長、單數比不變,excess 與 seTime 等比;定型陣列與一般陣列相同;輸入不被改寫', () => {
        let obs = dayOf(31, 200, { block: 14, drift: 0.3, rate: 1.2 })
        let ref = dayOf(32, 200, { drift: 0.1 })
        let keep = JSON.stringify([obs, ref])
        let a = timeStatOf(obs, ref)
        let mul = (v, k) => ({ orders: v.orders, pnl: v.pnl.map((x) => x * k) })
        for (let k of [1e-3, 1e4]) {
            let b = timeStatOf(mul(obs, k), mul(ref, k))
            near(b.zTime, a.zTime, 1e-5, `×${k} zTime`)
            near(b.pTime, a.pTime, 1e-6, `×${k} pTime`)
            assert.deepEqual([b.block, b.ratio], [a.block, a.ratio])
            near(b.excess / k, a.excess, 1e-3, `×${k} excess`)
        }
        let f = (v) => ({ orders: Float64Array.from(v.orders), pnl: Float64Array.from(v.pnl) })
        assert.deepEqual(timeStatOf(f(obs), f(ref)), a)
        assert.equal(JSON.stringify([obs, ref]), keep)
    })

    it('不可估(null,不拋錯、不視為顯著):完整之週不足 8、全零、定值、與隨機組逐日相同、只剩捨入殘差、含非有限數、空陣列;界線之兩側', () => {
        let x = dayOf(41, 200, { drift: 5 }).pnl
        //55 日 = 7 個完整週: 不足; 56 日 = 8 個: 可估
        let s55 = plain(x.slice(0, 55))
        assert.deepEqual({ ...s55, excess: 0 }, { excess: 0, ratio: 1, ...NUL, nWeeks: 7, nActive: 8, blocks: [] })
        assert(s55.excess > 100, 'excess 照給')
        assert(Number.isFinite(plain(x.slice(0, 56)).pTime))
        let nb = (n) => [7, 14, 28].map((b) => ({ block: b, se: null, df: Math.floor(n / b) - 1, pTime: null }))
        assert.deepEqual(plain(new Array(200).fill(0)), { excess: 0, ratio: 1, ...NUL, nWeeks: 28, nActive: 29, blocks: nb(200) })
        assert.deepEqual(plain(new Array(196).fill(0.1)), { excess: 19.6, ratio: 1, ...NUL, nWeeks: 28, nActive: 28, blocks: nb(196) })
        let o = x.map(() => 1)
        assert.deepEqual(timeStatOf({ orders: o, pnl: x }, { orders: o, pnl: x.slice() }), { excess: 0, ratio: 1, ...NUL, nWeeks: 28, nActive: 29, blocks: nb(200) })
        //逐日相同而經不同運算次序得到(差為捨入殘差): 不據以相除
        let [p, q] = [x.map((v) => v * 0.1 + v * 0.2), x.map((v) => v * 0.3)]
        assert(p.some((v, i) => v !== q[i]), '鑑別前提: 兩種次序之值確有末位之差')
        assert.deepEqual(timeStatOf({ orders: o, pnl: p }, { orders: o, pnl: q }), { excess: 0, ratio: 1, ...NUL, nWeeks: 28, nActive: 29, blocks: nb(200) })
        //逐日超額為定值而只差捨入之末位: 標準誤約 1e-16(不是 0), 據以相除則 p 趨近 0(規則 R-EV-64 ④: 只剩捨入殘差者無從估計)
        let z = Array.from({ length: 196 }, (_, i) => (i % 2 ? 0.3 : 0.1 * 3))
        assert(z[0] !== z[1], '鑑別前提: 兩種寫法之值確有末位之差')
        assert.deepEqual(plain(z), { excess: 58.8, ratio: 1, ...NUL, nWeeks: 28, nActive: 28, blocks: nb(196) })
        for (let bad of [NaN, Infinity]) {
            let y = x.slice()
            y[7] = bad
            let r = plain(y)
            assert.deepEqual([r.excess, r.seTime, r.zTime, r.pTime, r.blocks], [null, null, null, null, []])
        }
        //兩者皆無單(含空陣列): 沒有比較之對象
        let none = { orders: new Array(70).fill(0), pnl: new Array(70).fill(0) }
        assert.equal(timeStatOf(none, none), null)
        assert.equal(timeStatOf({ orders: [], pnl: [] }, { orders: [], pnl: [] }), null)
        //成品有單而隨機組無單: 無從調整
        assert.equal(timeStatOf({ orders: new Array(70).fill(1), pnl: new Array(70).fill(1) }, none), null)
        //成品無單而隨機組有單: 單數比 0、超額 0
        let r0 = timeStatOf(none, { orders: new Array(70).fill(1), pnl: new Array(70).fill(1) })
        assert.deepEqual([r0.ratio, r0.excess, r0.pTime, r0.nActive], [0, 0, null, 0])
    })

    it('成品有單之週少於 8 者不可估(只有少數幾週有單,塊和多為 0 而 p 失真);有單之週恰為 8 者可估', () => {
        let r = rngOf(91)
        let T = 182
        let ref = { orders: new Array(T).fill(1), pnl: Array.from({ length: T }, () => 0.01 * normOf(r)) }
        let of = (weeks) => {
            let orders = new Array(T).fill(0)
            let pnl = new Array(T).fill(0)
            for (let w = 0; w < weeks; w++) {
                orders[w * 21 + 3] = 2
                pnl[w * 21 + 3] = 3 + w % 2
            }
            return { orders, pnl }
        }
        let a = timeStatOf(of(7), ref)
        assert.deepEqual([a.nWeeks, a.nActive, a.pTime, a.seTime, a.blocks], [26, 7, null, null, []])
        assert(a.excess > 20, 'excess 照給')
        assert(timeTextOf({ both: a, long: a, short: null }).includes('有單之週太少(7 週,少於 8 週)'))
        let b = timeStatOf(of(8), ref)
        assert.equal(b.nActive, 8)
        assert(b.pTime > 0 && b.pTime < 0.05, `有單之週 8: p ${b.pTime}`)
        //以單數判定, 不以損益: 有單而損益恰為 0 之週亦計
        let c = of(8)
        c.pnl[3] = 0
        assert.equal(timeStatOf(c, ref).nActive, 8)
    })
})

//GOLDEN, 下列固定輸入之輸出(算法之版本 1): 值已與獨立參考實作(refStat)相符後才寫入
let GOLDEN = {
    excess: 72.49,
    ratio: 1.326667,
    seTime: 10.910165,
    zTime: 6.644262,
    pTime: 0.000008,
    block: 7,
    df: 13,
    nWeeks: 14,
    nActive: 15,
    blocks: [
        { block: 7, se: 10.910165, df: 13, pTime: 0.000008 },
        { block: 14, se: 8.896141, df: 6, pTime: 0.000092 },
        { block: 28, se: 4.53255, df: 2, pTime: 0.001943 },
    ],
}

describe('版本與黃金值(R-EV-64 ④)', function () {
    //黃金值之輸入以整數算式給(不經亂數): 100 日、單數比不為 1
    let T = 100
    let obs = { orders: Array.from({ length: T }, (_, d) => 1 + d % 3), pnl: Array.from({ length: T }, (_, d) => ((d * 37) % 23 - 8) / 4) }
    let ref = { orders: Array.from({ length: T }, (_, d) => 1 + (d * 5) % 2), pnl: Array.from({ length: T }, (_, d) => ((d * 19) % 17 - 8) / 8) }

    it('固定輸入之輸出逐位為黃金值,且與獨立參考實作相符;w-statistic 或本檔之算法改變輸出值時,本案轉紅 ⇒ 調高 TIME_STAT_VERSION 並改寫本案', () => {
        assert.equal(TIME_STAT_VERSION, 1)
        let a = timeStatOf(obs, ref)
        assert.deepEqual(a, GOLDEN)
        let b = refStat(refAdj(obs, ref).x)
        near(a.excess, b.excess, 1e-6, 'excess')
        near(a.seTime, b.best.se, 1e-6, 'seTime')
        near(a.pTime, b.best.p, 2e-6, 'pTime')
        a.blocks.forEach((e, i) => {
            near(e.se, b.each[i].se, 1e-6, `blocks[${i}].se`)
            near(e.pTime, b.each[i].p, 2e-6, `blocks[${i}].pTime`)
        })
    })

    it('說明檔(timeStatOf 之範例)之數值與實際相同', () => {
        let o = { orders: Array.from({ length: 84 }, () => 1), pnl: Array.from({ length: 84 }, (_, d) => (d % 7 === 0 ? 1 + Math.floor(d / 7) % 4 : 0)) }
        let r = { orders: Array.from({ length: 84 }, () => 1), pnl: Array.from({ length: 84 }, () => 0) }
        let t = timeStatOf(o, r)
        let src = fs.readFileSync(path.join(FD_ROOT, 'src', 'eval', 'timeStat.mjs'), 'utf8')
        let line = src.split('\n').find((s) => s.includes('// => t.excess'))
        assert(line, '找不到範例')
        assert.equal(line.split('// => ')[1].trim(), ['excess', 'ratio', 'seTime', 'zTime', 'pTime', 'block', 'df', 'nWeeks', 'nActive'].map((k) => `t.${k} ${k === 'pTime' ? t[k].toFixed(6) : t[k]}`).join(', '))
    })
})

describe('分側(sideTimeOf;R-EV-64 ①)', function () {
    //pack, 逐日之 [做多單數, 做多損益, 做空單數, 做空損益]
    let pack = (l, s) => Float64Array.from({ length: l.orders.length * DAY_COLS }, (_, i) => [l.orders, l.pnl, s.orders, s.pnl][i % DAY_COLS][Math.floor(i / DAY_COLS)])
    let scale = (v, k) => ({ orders: v.orders.map((x) => x * k), pnl: v.pnl.map((x) => x * k) })

    it('各側以自己之單數比調整、合計為兩側調整後相加(不以合計之單數比調整);成品除以相位數、隨機組除以相位數 × 抽數;逐週值為未調整者', () => {
        let T = 186
        let l = dayOf(11, T, { drift: 0.4, rate: 3 })
        let s = dayOf(12, T, { drift: -0.3, rate: 1 })
        let nl = dayOf(13, T, { drift: 0.3 })
        let ns = dayOf(14, T, { drift: -0.3, rate: 2 })
        //2 個相位、4 抽: 各抽之值為平均之 0.5、1.5、1、1 倍(平均不變)
        let { time, week } = sideTimeOf(pack(scale(l, 2), scale(s, 2)), [0.5, 1.5, 1, 1].map((k) => pack(scale(nl, 2 * k), scale(ns, 2 * k))), 2)
        let al = refAdj(l, nl)
        let as = refAdj(s, ns)
        assert(al.r > 2 && as.r < 0.7, '鑑別前提: 兩側之單數比相異')
        near(time.long.ratio, al.r, 1e-6, 'long ratio')
        near(time.short.ratio, as.r, 1e-6, 'short ratio')
        near(time.both.ratio, (sum(l.orders) + sum(s.orders)) / (sum(nl.orders) + sum(ns.orders)), 1e-6, 'both ratio')
        for (let [nm, x] of [['long', al.x], ['short', as.x], ['both', al.x.map((v, i) => v + as.x[i])]]) {
            let b = refStat(x)
            near(time[nm].excess, b.excess, 1e-6, `${nm} excess`)
            near(time[nm].seTime, b.best.se, 2e-6, `${nm} seTime`)
            near(time[nm].pTime, b.best.p, 2e-6, `${nm} pTime`)
        }
        //鑑別前提: 以合計之單數比調整者得到不同之超額
        let R = time.both.ratio
        assert(Math.abs(time.both.excess - (sum(l.pnl) + sum(s.pnl) - R * (sum(nl.pnl) + sum(ns.pnl)))) > 1)
        assert.equal(week.days, T)
        for (let [sd, a, b] of [['long', l, nl], ['short', s, ns]]) {
            assert.deepEqual(Object.keys(week[sd]), ['orders', 'pnl', 'nullOrders', 'nullPnl'])
            for (let [k, v] of [['orders', a.orders], ['pnl', a.pnl], ['nullOrders', b.orders], ['nullPnl', b.pnl]]) {
                assert.equal(week[sd][k].length, 27, '末週不足 7 日亦成一週')
                week[sd][k].forEach((x, i) => near(x, sum(v.slice(i * 7, i * 7 + 7)), 1e-12, `${sd} ${k}[${i}]`))
            }
        }
        //excess, 逐週之合計超額(兩側各以自己之單數比調整後相加)
        let ex = al.x.map((v, i) => v + as.x[i])
        assert.equal(week.excess.length, 27)
        week.excess.forEach((x, i) => near(x, sum(ex.slice(i * 7, i * 7 + 7)), 1e-12, `excess[${i}]`))
    })

    it('逐日超額全在歸零之界線內 ⇒ 逐週之合計超額恰為 0,該成品於 timeFamilyOf 為「逐週超額全為 0」而不參與;逐週值不捨入,損益極小者照樣可分辨', () => {
        let T = 182
        let fam = (r) => timeFamilyOf([{ name: 'a', byWeek: { from: '2022-07-29T00:00:00', ...r.week } }]).rows[0]
        let empty = { orders: new Array(T).fill(0), pnl: new Array(T).fill(0) }
        //成品之單數與損益皆為隨機組之 3 倍 ⇒ 沒有超額; 各週之損益於小數第 6 位以下有值(逐週值若捨入至 6 位, 乘回單數比後即不為 0)
        let nl = dayOf(41, T, { drift: 0.4 })
        let ns = dayOf(42, T, { drift: -0.3 })
        let a = sideTimeOf(pack(scale(nl, 3), scale(ns, 3)), [pack(nl, ns)], 1)
        assert.deepEqual([a.time.both.excess, a.time.both.pTime], [0, null])
        assert(a.week.excess.length === 26 && a.week.excess.every((x) => x === 0), '逐週之合計超額恰為 0')
        assert.deepEqual([fam(a).note, fam(a).z, fam(a).p], ['逐週超額全為 0', null, null])
        //週內大賺大賠互抵: 逐週之損益只剩捨入殘差, 以逐週值自己之量級判定者會把殘差當成超額 ⇒ 界線須取逐日者
        let v = (d) => 1e6 * Math.sqrt(2 + Math.floor(d / 7)) * [1, -1 / 3, -2 / 3, 0, 0, 0, 0][d % 7]
        let cl = { orders: new Array(T).fill(3), pnl: Array.from({ length: T }, (_, d) => v(d)) }
        let b = sideTimeOf(pack(cl, empty), [0.1, 0.7, 2.2].map((k) => pack(scale(cl, k), empty)), 1)
        let own = b.week.long.pnl.map((x, i) => Math.abs(x - b.time.long.ratio * b.week.long.nullPnl[i]) / (Math.abs(x) + Math.abs(b.week.long.nullPnl[i]) || 1))
        assert(own.some((x) => x > ZERO_REL), '鑑別前提: 殘差相對於逐週值自己之量級逾歸零之界線')
        assert.deepEqual([b.time.both.excess, b.time.both.pTime], [0, null])
        assert(b.week.excess.every((x) => x === 0))
        assert.equal(fam(b).note, '逐週超額全為 0')
        //損益極小(1e-7 倍): 逐週值不得成為 0; 校正之 z、p 與原值者相同
        let ol = dayOf(43, T, { drift: 0.5 })
        let c = sideTimeOf(pack(ol, empty), [pack(nl, empty)], 1)
        let d = sideTimeOf(pack({ ...ol, pnl: ol.pnl.map((x) => x * 1e-7) }, empty), [pack({ ...nl, pnl: nl.pnl.map((x) => x * 1e-7) }, empty)], 1)
        assert(fam(c).p < 1 && fam(c).note === null, '鑑別前提: 有超額者參與')
        near(fam(d).z, fam(c).z, 1e-9, 'z')
        assert.deepEqual([fam(d).p, fam(d).pRaw], [fam(c).p, fam(c).pRaw])
        near(fam(d).excess * 1e7, fam(c).excess, 1e-9, 'excess')
    })

    it('完整週數以實際之整日數計(第 4 個參數;末日只有一部分者不計為一日),末日之單照常計入各和;未給者為逐日值之長度', () => {
        //56 格而末日只有半日(實際 55.5 日) ⇒ 完整之週 7 ⇒ 無從估計; 第 56 格之單仍計入超額與單數
        let l = dayOf(44, 56, { drift: 0.4 })
        let nl = dayOf(45, 56, {})
        let empty = { orders: new Array(56).fill(0), pnl: new Array(56).fill(0) }
        let of = (days) => sideTimeOf(pack(l, empty), [pack(nl, empty)], 1, days)
        let a = of(55)
        let b = of(56)
        assert.deepEqual([b.time.long.nWeeks, b.time.both.nWeeks], [8, 8])
        assert(Number.isFinite(b.time.long.pTime), '鑑別前提: 56 個整日者可估')
        assert.deepEqual([a.time.long.nWeeks, a.time.long.pTime, a.time.long.seTime, a.time.both.nWeeks, a.time.both.pTime], [7, null, null, 7, null])
        assert.deepEqual([a.time.long.excess, a.time.long.ratio, a.time.long.nActive], [b.time.long.excess, b.time.long.ratio, 8])
        assert.deepEqual(a.week, b.week, '逐週值與日數(格數)不變')
        assert.deepEqual(of(undefined), b)
        assert(timeTextOf(a.time).includes('完整之週只有 7 週,少於 8 週'))
        let obs = { orders: l.orders, pnl: l.pnl }
        let ref = { orders: nl.orders, pnl: nl.pnl }
        assert.deepEqual([timeStatOf(obs, ref, 55).nWeeks, timeStatOf(obs, ref, 55).pTime, timeStatOf(obs, ref).nWeeks], [7, null, 8])
    })

    it('某側隨機組無單而成品有單 ⇒ 該側與合計皆為 null(逐週值照給);某側兩者皆無單 ⇒ 該側 null、合計 = 另一側;文字分別註明', () => {
        let T = 140
        let l = dayOf(21, T, { drift: 0.4 })
        let nl = dayOf(22, T, {})
        let none = { orders: new Array(T).fill(0), pnl: new Array(T).fill(0) }
        let few = { orders: none.orders.map((_, d) => (d === 5 ? 1 : 0)), pnl: none.pnl.map((_, d) => (d === 5 ? 2 : 0)) }
        let a = sideTimeOf(pack(l, few), [pack(nl, none)], 1)
        assert.deepEqual([a.time.both, a.time.short], [null, null])
        assert(Number.isFinite(a.time.long.pTime))
        assert.equal(sum(a.week.short.pnl), 2)
        assert.equal(a.week.excess, null, '任一側無從調整者, 逐週之合計超額亦無從計')
        assert(timeTextOf(a.time).startsWith('合計 無單,或隨機組無單而無從按單數調整 | 做多 損益超額 '), timeTextOf(a.time))
        assert(timeTextOf(a.time).endsWith(' | 做空 無單,或隨機組無單而無從按單數調整'))
        let b = sideTimeOf(pack(l, none), [pack(nl, none)], 1)
        assert.deepEqual([b.time.short, b.week.short], [null, null])
        assert.deepEqual(b.time.both, b.time.long)
        assert(timeTextOf(b.time).endsWith(' | 做空 無單'))
        let c = sideTimeOf(pack(none, none), [pack(none, none)], 1)
        assert.deepEqual(c, { time: { both: null, long: null, short: null, ver: TIME_STAT_VERSION }, week: { days: T, long: null, short: null, excess: null } })
    })
})

describe('文字(timeTextOf、pTextOf;R-EV-64 ①②)', function () {
    it('p 之寫法:4 位小數、小於 0.0001 者 <0.0001、無值者 —;極小之 pTime 記為 0.000001,不因四捨五入而成 0', () => {
        assert.deepEqual([0.05, 0.0504, 0.05004, 0.0001, 0.00004, 0.000001, 1, null, undefined, NaN].map((p) => pTextOf(p)), ['0.05', '0.0504', '0.05', '0.0001', '<0.0001', '<0.0001', '1', '—', '—', '—'])
        //每日超額約 1 而起伏很小: p 遠小於 0.0000005
        let t = plain(Array.from({ length: 196 }, (_, i) => 1 + 0.01 * (i % 5)))
        assert(t.zTime > 100)
        assert.deepEqual([t.pTime, t.blocks.map((b) => b.pTime)], [0.000001, [0.000001, 0.000001, 0.000001]])
    })

    it('各項、單數比偏離 1 逾 10% 之註明、結論隨塊長改變之註明(依所給之門檻);無從估計者註明原因;非物件者空字串', () => {
        let x = { excess: 12.5, ratio: 1.24, seTime: 5, zTime: 2.5, pTime: 0.03, block: 14, df: 12, nWeeks: 26, nActive: 25, blocks: [{ block: 7, se: 4, df: 25, pTime: 0.002 }, { block: 14, se: 5, df: 12, pTime: 0.03 }, { block: 28, se: 4.5, df: 5, pTime: 0.06 }] }
        let one = (o, pMax) => timeTextOf({ both: { ...x, ...o }, long: null, short: null }, pMax).split(' | ')[0]
        assert.equal(one({}, 0.05), '合計 損益超額 12.5(單數比 1.24,與隨機組相差逾 10%、已按單數調整)、時間標準誤 5、z 2.50、p 0.03(塊長 14 日、自由度 12、共 26 週、有單 25 週;各塊長之 p:7 日 0.002、14 日 0.03、28 日 0.06;以 0.05 判定之結論隨塊長改變)')
        assert.equal(one({}), one({}, 0.05), '門檻預設 0.05')
        assert(!one({}, 0.1).includes('隨塊長改變'))
        assert(!one({}, 0.001).includes('隨塊長改變'))
        assert(one({}, 0.01).includes('以 0.01 判定之結論隨塊長改變'))
        for (let [r, has] of [[1.1, false], [1.101, true], [0.9, false], [0.899, true], [1, false]]) {
            assert.equal(one({ ratio: r }).includes('與隨機組相差逾 10%'), has, `單數比 ${r}`)
        }
        assert(one({ pTime: null, nWeeks: 7, nActive: 7 }).endsWith('、無從估計:完整之週只有 7 週,少於 8 週'))
        assert(one({ pTime: null, nActive: 3 }).endsWith('、無從估計:有單之週太少(3 週,少於 8 週)'))
        assert(one({ pTime: null }).endsWith('、無從估計:超額無起伏'))
        assert.deepEqual([undefined, null, 'x', 5].map((v) => timeTextOf(v)), ['', '', '', ''])
        assert(!/無效/.test(one({ pTime: 0.9 })), 'p 大只代表分辨不出, 不寫無效')
    })
})

describe('從多個成品挑最好者之校正(timeFamilyOf 與 tools/timeFamily.mjs;R-EV-64 ⑤)', function () {
    this.timeout(120000)
    //mkItem, 人造之逐週值(兩側; 各側之隨機組單數與成品不同)
    let mkItem = (name, seed, days, edge = 0) => {
        let r = rngOf(seed)
        let nW = Math.ceil(days / 7)
        let side = () => {
            let orders = Array.from({ length: nW }, () => 3 + Math.floor(r() * 5))
            let nullOrders = Array.from({ length: nW }, () => 2 + r() * 3)
            return { orders, pnl: orders.map((o) => o * edge + Math.sqrt(o) * normOf(r)), nullOrders, nullPnl: nullOrders.map((o) => o * 0.1 * normOf(r)) }
        }
        return { name, byWeek: { from: '2022-07-29T00:00:00', days, long: side(), short: side() } }
    }
    //refFamily, 獨立參考實作: 逐週超額(各側以自己之單數比調整)每 4 週一塊, 塊界每次移 1 週(頭尾之零塊保留), 遞迴列出全部正負號; 各起點之 p 取最大
    let refFamily = (items) => {
        let xs = items.map((it) => {
            let x = null
            for (let sd of ['long', 'short']) {
                let v = it.byWeek[sd]
                if (v) {
                    let k = sum(v.orders) / sum(v.nullOrders)
                    let y = v.pnl.map((p, i) => p - k * v.nullPnl[i])
                    x = x ? x.map((a, i) => a + y[i]) : y
                }
            }
            return x
        })
        let out = xs.map(() => ({ p: 0, raw: 0 }))
        for (let o of [0, 1, 2, 3]) {
            let cut = (x) => {
                let b = o > 0 ? [sum(x.slice(0, o))] : []
                for (let i = o; i < x.length; i += 4) {
                    b.push(sum(x.slice(i, i + 4)))
                }
                let q = Math.hypot(...b)
                return b.map((v) => v / q)
            }
            let B = xs.map(cut)
            let z = B.map(sum)
            let cnt = xs.map(() => ({ p: 0, raw: 0 }))
            let tot = 0
            let walk = (k, s) => {
                if (k === B[0].length) {
                    tot++
                    let m = Math.max(...s)
                    s.forEach((v, j) => {
                        cnt[j].raw += v >= z[j] - 1e-9 ? 1 : 0
                        cnt[j].p += m >= z[j] - 1e-9 ? 1 : 0
                    })
                    return
                }
                walk(k + 1, s.map((v, j) => v + B[j][k]))
                walk(k + 1, s.map((v, j) => v - B[j][k]))
            }
            walk(0, B.map(() => 0))
            cnt.forEach((c, j) => {
                out[j] = { p: Math.max(out[j].p, c.p / tot), raw: Math.max(out[j].raw, c.raw / tot) }
            })
        }
        return { out, xs }
    }

    it('各成品自己之 p、校正後之 p、超額與單數比,皆與獨立參考實作(列出全部正負號)相符;校正後之 p 不小於自己之 p', () => {
        for (let days of [182, 157]) { //157 日: 末週不足 7 日
            let items = [mkItem('a', 1, days), mkItem('b', 2, days, 0.6), mkItem('c', 3, days, 0.2), mkItem('d', 4, days, -0.3)]
            let r = timeFamilyOf(items)
            let { out, xs } = refFamily(items)
            assert.deepEqual([r.from, r.days, r.n, r.exact], ['2022-07-29T00:00:00', days, 4, true])
            assert.deepEqual(r.rows.map((x) => x.name), ['a', 'b', 'c', 'd'], '依輸入之次序')
            r.rows.forEach((x, i) => {
                near(x.p, out[i].p, 1e-12, `${x.name} p`)
                near(x.pRaw, out[i].raw, 1e-12, `${x.name} pRaw`)
                near(x.excess, sum(xs[i]), 1e-9, `${x.name} excess`)
                near(x.ratio, sum(['long', 'short'].map((s) => sum(items[i].byWeek[s].orders))) / sum(['long', 'short'].map((s) => sum(items[i].byWeek[s].nullOrders))), 1e-12, `${x.name} ratio`)
                assert(x.p >= x.pRaw && x.note === null)
            })
            assert(r.rows.some((x) => x.p > x.pRaw), '鑑別前提: 校正有作用')
            assert.equal(r.pMin, 1 / 2 ** r.nBlock)
        }
        assert.deepEqual([FLIP_BLOCK, FLIP_STEP, FLIP_COUNT], [28, 7, 16384])
    })

    it('塊數多於 14(不窮舉)者:種子固定,重算相同;成品之次序不影響各自之結果;輸入不被改寫', () => {
        let items = [mkItem('a', 11, 66 * 7), mkItem('b', 12, 66 * 7, 0.4)]
        let keep = JSON.stringify(items)
        let r = timeFamilyOf(items)
        assert.deepEqual([r.exact, r.pMin], [false, 1 / 16385])
        assert.deepEqual(timeFamilyOf(items), r)
        assert.deepEqual(timeFamilyOf(items.slice().reverse()).rows.reverse(), r.rows)
        assert.equal(JSON.stringify(items), keep)
    })

    it('不參與者於該列註明而不影響其餘成品:無單、隨機組於某側無單、逐週超額全為 0(含只剩捨入殘差);全部不參與者亦不拋錯', () => {
        let items = [mkItem('a', 21, 182, 0.5), mkItem('b', 22, 182)]
        let base = timeFamilyOf(items)
        let z = new Array(26).fill(0)
        let same = mkItem('same', 23, 182)
        for (let sd of ['long', 'short']) {
            let v = same.byWeek[sd]
            v.pnl = v.nullPnl.map((p, i) => (p * 0.1 + p * 0.2) / 0.3 + 0 * i)
            v.nullOrders = v.orders.slice()
        }
        let noNull = mkItem('noNull', 24, 182)
        noNull.byWeek.short = { ...noNull.byWeek.short, nullOrders: z, nullPnl: z }
        let extra = [{ name: 'none', byWeek: { ...items[0].byWeek, long: null, short: null } }, same, noNull]
        let r = timeFamilyOf([...items, ...extra])
        assert.deepEqual(r.rows.slice(0, 2), base.rows)
        assert.deepEqual([r.n, r.nBlock, r.pMin], [2, base.nBlock, base.pMin])
        assert.deepEqual(r.rows.slice(2).map((x) => [x.name, x.z, x.pRaw, x.p, x.note]), [['none', null, null, null, '無單'], ['same', null, null, null, '逐週超額全為 0'], ['noNull', null, null, null, '隨機組於某側無單, 無從按單數調整']])
        let q = timeFamilyOf(extra)
        assert.deepEqual([q.n, q.nBlock, q.exact, q.pMin], [0, 0, null, null])
        assert(timeFamilyTextOf(q).includes('不參與: 無單'))
    })

    it('無效輸入拋錯(英文、帶序號、不帶輸入值):非陣列、空陣列、缺 byWeek、逐週值之長度或內容不符、評估期間不同', () => {
        let a = mkItem('secret-name', 31, 182)
        let bad = (f) => {
            let b = JSON.parse(JSON.stringify(a))
            f(b)
            return b
        }
        let M = 'must be { name, byWeek } with byWeek = metrics.nullSideAct.byWeek of a full evaluation'
        for (let v of [undefined, null, {}, 'x', []]) {
            assert.throws(() => timeFamilyOf(v), (err) => err.message === 'invalid items: must be a non-empty array')
        }
        for (let b of [null, 5, {}, bad((x) => {
            delete x.byWeek.long
        }), bad((x) => {
            x.byWeek.long.pnl.pop()
        }), bad((x) => {
            x.byWeek.short.nullPnl[3] = null
        }), bad((x) => {
            x.byWeek.days = 7.5
        }), bad((x) => {
            x.byWeek.excess = new Array(25).fill(0)
        }), bad((x) => {
            x.byWeek.excess = new Array(26).fill(null)
        }), bad((x) => {
            x.byWeek.excess = null
        }), bad((x) => {
            x.byWeek.from = 5
        })]) {
            assert.throws(() => timeFamilyOf([a, b]), (err) => err.message === `invalid items[1]: ${M}`)
        }
        for (let b of [mkItem('b', 32, 175), bad((x) => {
            x.byWeek.from = '2022-08-05T00:00:00'
        })]) {
            assert.throws(() => timeFamilyOf([a, b]), (err) => err.message === 'invalid items[1]: must cover the same evaluation period as items[0]')
        }
    })

    it('文字:兩行說明(期間、參與數、塊長、可得之最小 p)與每個成品一行,依校正後之 p 由小至大、不參與者在後', () => {
        let items = [mkItem('weak', 41, 182), { name: 'none', byWeek: { ...mkItem('x', 42, 182).byWeek, long: null, short: null } }, mkItem('strong', 43, 182, 1.5)]
        let r = timeFamilyOf(items)
        let L = timeFamilyTextOf(r).split('\n')
        assert.equal(L.length, 5)
        assert(L[0].includes('2022-07-29T00:00:00 起 182 日;參與 2 個、不參與 1 個;塊長 28 日、塊界每次移 7 日') && L[0].includes(`p 不可能小於 ${pTextOf(r.pMin)}`), L[0])
        assert(L[1].includes('須給入參與挑選之全部成品') && L[1].includes('分辨不出') && L[1].includes('不可採信'), L[1])
        assert.deepEqual(L.slice(2).map((s) => s.trim().split(':')[0]), ['strong', 'weak', 'none'])
        assert(L[2].includes(`校正後之 p ${pTextOf(r.rows[2].p)}`))
    })

    describe('工具 tools/timeFamily.mjs', function () {
        let t
        let fps
        let items
        before(() => {
            t = makeTmp('timeFamily')
            items = [mkItem('n1', 51, 182), mkItem('n2', 52, 182, 1)]
            fps = items.map((it) => {
                let d = path.join(t.dir, it.name)
                fs.mkdirSync(d, { recursive: true })
                let fp = path.join(d, 'harness_full.json')
                fs.writeFileSync(fp, JSON.stringify({ metrics: { nullSideAct: { byWeek: it.byWeek } } }), 'utf8')
                return fp
            })
        })
        after(() => {
            t.cleanup()
        })
        let run = (args, env = process.env) => {
            let r = spawnSync(process.execPath, [path.join(FD_ROOT, 'src', 'tools', 'timeFamily.mjs'), ...args], { cwd: t.dir, env, windowsHide: true, encoding: 'utf8', timeout: 60000 })
            return { code: r.status, out: r.stdout, err: r.stderr }
        }

        it('讀各結果檔之 metrics.nullSideAct.byWeek,名稱為路徑之末兩段;預設印文字,--json 印完整結果;離開碼 0;不寫任何檔', () => {
            let want = timeFamilyOf(items.map((it) => ({ ...it, name: `${it.name}/harness_full.json` })))
            let before = fs.readdirSync(t.dir, { recursive: true }).sort()
            let a = run(fps)
            assert.deepEqual([a.code, a.out.trim()], [0, timeFamilyTextOf(want)])
            let b = run([...fps.map((f) => path.relative(t.dir, f)), '--json'])
            assert.equal(b.code, 0)
            assert.deepEqual(JSON.parse(b.out), JSON.parse(JSON.stringify(want)))
            assert.deepEqual(fs.readdirSync(t.dir, { recursive: true }).sort(), before)
        })

        it('未給檔、檔讀不到、無此欄(節點文件不存逐週值)、評估期間不同、未列之旗標 ⇒ 離開碼 2,訊息只帶第幾個檔、不帶路徑與內容', () => {
            let bad = path.join(t.dir, 'secret_noweek.json')
            fs.writeFileSync(bad, JSON.stringify({ metrics: { nullSideAct: { p: 0.01 } } }), 'utf8')
            let other = path.join(t.dir, 'secret_other.json')
            fs.writeFileSync(other, JSON.stringify({ metrics: { nullSideAct: { byWeek: mkItem('o', 53, 175).byWeek } } }), 'utf8')
            let broken = path.join(t.dir, 'secret_broken.json')
            fs.writeFileSync(broken, '{"metrics":', 'utf8')
            let cases = [[[], /^用法: /], [[fps[0], path.join(t.dir, 'secret_absent.json')], /^invalid file 2: /], [[bad, fps[0]], /^invalid file 1: /], [[fps[0], broken], /^invalid file 2: /], [[fps[0], other], /^ERROR invalid items\[1\]: must cover the same evaluation period/], [[fps[0], '--secret'], /./]]
            for (let [args, re] of cases) {
                let r = run(args)
                assert.equal(r.code, 2, `${args.length} ${r.out} ${r.err}`)
                assert.match(r.out + r.err, re)
                assert(!/secret/.test(r.out + r.err), r.out + r.err)
            }
        })
    })
})
