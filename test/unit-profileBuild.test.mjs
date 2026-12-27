import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { loadLedger } from '../src/eval/ledger.mjs'
import { PROFILE_FILE, PROFILE_MSG, profileKeyOfBody, normProfile, isProfile, loadProfile, profileKeyOf } from '../src/eval/profile.mjs'
import { PROFILE_DEFAULTS, profileSettingsOf, marketOf, dayRowsOf, clusterOf, designOf, warmupOf, computeProfile, buildProfile } from '../src/profile/profileBuild.mjs'
import rollingCorr from 'w-statistic/src/rollingCorr.mjs'
import phiBitset from 'w-cluster/src/phiBitset.mjs'
import claraMedoids from 'w-cluster/src/claraMedoids.mjs'
import * as FK from '../src/domain/fillKeys.mjs'
import { makeProject } from '../src/domain/domain.mjs'
import { EVAL_VERSION } from '../src/domain/evalVersion.mjs'
import { makeTmp, writeSynthLedger, makeTrainEvaluator } from './tools/synthLedger.mjs'
import { makeSynthProject } from './tools/synthProject.mjs'
import { writeSynthLib } from './tools/synthLib.mjs'
import { buildLedger } from '../src/eval/ledgerBuild.mjs'


//策略之側寫與行為群之建置(規則 R-EV-60): 設定、市況、設計段、各欄、行為群、暖機、寫檔與讀檔、評估器之指紋與評估環境之鍵
//  各欄之 oracle 依規則之文字另行實作(市況以樸素之迴圈逐棒重算; 十分位、三分位、分位數、phi 皆獨立寫出); 合成資料之各欄逐策略相異, 界線之案(設計段之起訖、市況缺值、分位之等號)逐一安排
//  真實資料之逐值比對(與依同一定義另行撰寫之獨立實作之輸出)見規則帳本 R-EV-60 之驗收紀錄(不在本測試: 需策略庫之真實帳本)
let lcg = (seed) => {
    let a = seed >>> 0
    return () => {
        a = (Math.imul(a, 1664525) + 1013904223) >>> 0
        return a / 4294967296
    }
}
let msgOf = (fn) => {
    try {
        fn()
    }
    catch (err) {
        return err instanceof Error ? err.message : `非 Error: ${String(err)}`
    }
    return null
}
let sameArr = (a, b, what) => {
    assert.equal(a.length, b.length, `${what}: 長度`)
    for (let i = 0; i < a.length; i++) {
        assert(Object.is(a[i], b[i]) || (Number.isNaN(a[i]) && Number.isNaN(b[i])), `${what}[${i}]: ${a[i]} ≠ ${b[i]}`)
    }
}
//nearArr, 缺值之位置相同、其餘之絕對差 ≤ tol(R2 = w-statistic rollingCorr 之平方, 與樸素之 sxy² ÷ (sxx·syy) 之捨入不同; 規則 R-EV-60 ⑩)
let nearArr = (a, b, tol, what) => {
    assert.equal(a.length, b.length, `${what}: 長度`)
    for (let i = 0; i < a.length; i++) {
        assert.equal(Number.isNaN(a[i]), Number.isNaN(b[i]), `${what}[${i}]: 缺值之位置`)
        if (!Number.isNaN(a[i])) {
            assert(Math.abs(a[i] - b[i]) <= tol, `${what}[${i}]: ${a[i]} vs ${b[i]}`)
        }
    }
}
//closesOf, 正之隨機漫步(逐根相異)
let closesOf = (N, seed, c0 = 100) => {
    let r = lcg(seed)
    let out = new Float64Array(N)
    let c = c0
    for (let i = 0; i < N; i++) {
        c = Math.max(1, c * (1 + (r() - 0.5) * 0.06))
        out[i] = c
    }
    return out
}

//naiveMarket, 規則之文字之樸素實作(逐棒、逐窗重算): sp = 收盤 ÷ 近 w 根之均 − 1; G = 同相位(每 bpd 根)之前 180 個值中嚴格較小之比例 + 同值之半(任一缺值 ⇒ 無值); R2 = 近 7 日 ln 收盤對時間之決定係數(ln 收盤之變異為 0 ⇒ 無值)
let naiveMarket = (closeExt, nW, bpd) => {
    let c = Array.from(closeExt)
    let N = c.length
    let spOf = (w) => {
        let out = new Array(N).fill(NaN)
        for (let e = w - 1; e < N; e++) {
            let s = 0
            for (let k = e - w + 1; k <= e; k++) {
                s += c[k]
            }
            out[e] = c[e] / (s / w) - 1
        }
        return out
    }
    let rankOf = (v) => v.map((x, e) => {
        let prev = []
        for (let k = 1; k <= 180; k++) {
            prev.push(e - bpd * k >= 0 ? v[e - bpd * k] : NaN)
        }
        if (!Number.isFinite(x) || prev.some((u) => !Number.isFinite(u))) {
            return NaN
        }
        return (prev.filter((u) => u < x).length + 0.5 * prev.filter((u) => u === x).length) / 180
    })
    let w = 7 * bpd
    let mx = (w - 1) / 2
    let sxx = 0
    for (let i = 0; i < w; i++) {
        sxx += (i - mx) ** 2
    }
    let r2 = c.map((_, e) => {
        if (e < w - 1) {
            return NaN
        }
        let ys = []
        for (let i = 0; i < w; i++) {
            ys.push(Math.log(c[e - w + 1 + i]))
        }
        let my = 0
        for (let y of ys) {
            my += y
        }
        my /= w
        let sxy = 0
        let syy = 0
        ys.forEach((y, i) => {
            sxy += (i - mx) * (y - my)
            syy += (y - my) * (y - my)
        })
        return syy > 0 ? (sxy * sxy) / (sxx * syy) : NaN
    })
    return { G14: rankOf(spOf(14 * bpd)).slice(nW), G7: rankOf(spOf(7 * bpd)).slice(nW), R2: r2.slice(nW) }
}

//quantile7Naive, R type 7(線性內插)
let quantile7Naive = (vals, p) => {
    let s = vals.slice().sort((a, b) => a - b)
    let h = (s.length - 1) * p
    let lo = Math.floor(h)
    let hi = Math.min(s.length - 1, lo + 1)
    return s[lo] + (h - lo) * (s[hi] - s[lo])
}

//memLedger, 記憶體內之帳本(computeProfile 所讀之欄): ents[s] = 升冪之進場棒; keys[s] = 因子名序號之陣列
let memLedger = ({ bpd, closes, modes, ents, tp, sl, keys, key = 'mem1' }) => {
    let n = modes.length
    let nBars = closes.length
    let off = new Uint32Array(n + 1)
    let ent = []
    let keyOff = new Uint32Array(n + 1)
    let keyIdx = []
    for (let s = 0; s < n; s++) {
        off[s] = ent.length
        ent.push(...ents[s])
        keyOff[s] = keyIdx.length
        keyIdx.push(...keys[s])
    }
    off[n] = ent.length
    keyOff[n] = keyIdx.length
    let px = new Float64Array(nBars * 5)
    for (let b = 0; b < nBars; b++) {
        px[b * 5] = closes[b] * 0.999
        px[b * 5 + 1] = closes[b] * 1.01
        px[b * 5 + 2] = closes[b] * 0.98
        px[b * 5 + 3] = closes[b]
        px[b * 5 + 4] = 1000 + b
    }
    return { n, nBars, barsPerDay: bpd, mode: Int8Array.from(modes), tp: Float32Array.from(tp), sl: Float32Array.from(sl), off, ent: Int32Array.from(ent), keyOff, keyIdx: Uint16Array.from(keyIdx), px, meta: { key, time0: '2022-07-01T00:00:00', barHours: 24 / bpd } }
}

//expectCols, 各欄之 oracle(規則 R-EV-60 之文字): 市況取 naiveMarket(暖機 + 帳本之棒 0 ~ endMax − 1)
let expectCols = (L, warm, design, minN) => {
    let endMax = Math.max(design.long.endBar, design.short.endBar)
    let ce = new Float64Array(warm.length + endMax)
    ce.set(warm, 0)
    for (let b = 0; b < endMax; b++) {
        ce[warm.length + b] = L.px[b * 5 + 3]
    }
    let mk = naiveMarket(ce, warm.length, L.barsPerDay)
    let ok = (b) => b >= 0 && [mk.G14[b], mk.G7[b], mk.R2[b]].every(Number.isFinite)
    let sideOf = (s) => (L.mode[s] > 0 ? 'long' : 'short')
    let n = L.n
    let nIn = []
    let tau14 = []
    let tau7 = []
    let tauR2 = []
    for (let s = 0; s < n; s++) {
        let { fromBar: F, endBar: E } = design[sideOf(s)]
        let es = Array.from(L.ent.subarray(L.off[s], L.off[s + 1])).filter((e) => e >= F && e < E && ok(e - 1))
        nIn.push(es.length)
        let mean = (arr) => {
            let t = 0
            for (let e of es) {
                t += arr[e - 1]
            }
            return es.length ? t / es.length : NaN
        }
        tau14.push(mean(mk.G14))
        tau7.push(mean(mk.G7))
        tauR2.push(mean(mk.R2))
    }
    let decile = new Array(n).fill(0)
    let tercile = new Array(n).fill(-1)
    let cuts = {}
    for (let side of ['long', 'short']) {
        let ids = [...Array(n).keys()].filter((s) => sideOf(s) === side)
        for (let s of ids) {
            let less = ids.filter((j) => nIn[j] < nIn[s]).length
            decile[s] = Math.min(9, Math.floor((10 * less) / ids.length))
        }
        let el = ids.filter((s) => nIn[s] >= minN)
        cuts[side] = el.length ? [quantile7Naive(el.map((s) => tau14[s]), 1 / 3), quantile7Naive(el.map((s) => tau14[s]), 2 / 3)] : null
        for (let s of ids) {
            if (cuts[side] && nIn[s] > 0) {
                tercile[s] = tau14[s] <= cuts[side][0] ? 0 : tau14[s] > cuts[side][1] ? 2 : 1
            }
        }
    }
    let tpsl = Array.from({ length: n }, (_, s) => (L.tp[s] > 0 && L.sl[s] > 0 ? L.tp[s] / L.sl[s] : NaN))
    let seen = new Map()
    let facSet = Array.from({ length: n }, (_, s) => {
        let k = [...new Set(L.keyIdx.subarray(L.keyOff[s], L.keyOff[s + 1]))].sort((a, b) => a - b).join(',')
        if (!seen.has(k)) {
            seen.set(k, seen.size)
        }
        return seen.get(k)
    })
    return { mk, nIn, tau14, tau7, tauR2, decile, tercile, cuts, tpsl, facSet, nFacSet: seen.size }
}

describe('策略之側寫與行為群之建置(規則 R-EV-60)', function () {
    this.timeout(180000)
    let t
    before(() => {
        t = makeTmp('profileBuild')
    })
    after(() => {
        t.cleanup()
    })

    it('settings.profile:未給取預設(K 25 / 50 / 100、seed 1000、nSamples 5、sampleSize 3000、minN 20);數字字串收受;不合者拋固定訊息(不帶輸入值)', () => {
        assert.deepEqual(profileSettingsOf(undefined), { K: [25, 50, 100], seed: 1000, nSamples: 5, sampleSize: 3000, minN: 20 })
        assert.deepEqual(profileSettingsOf(null), profileSettingsOf(undefined))
        assert.deepEqual(PROFILE_DEFAULTS.K, [25, 50, 100])
        assert.deepEqual(profileSettingsOf({ K: ['7', 3], seed: '0', minN: 1 }), { K: [7, 3], seed: 0, nSamples: 5, sampleSize: 3000, minN: 1 })
        let bad = [
            [[], 'invalid profile: must be an object'],
            ['x', 'invalid profile: must be an object'],
            [{ k: [3] }, 'invalid profile: must only contain K, seed, nSamples, sampleSize, minN'],
            [{ K: [] }, 'invalid profile.K: must be a non-empty array of distinct integers from 2 to 1000'],
            [{ K: 25 }, 'invalid profile.K: must be a non-empty array of distinct integers from 2 to 1000'],
            [{ K: [25, 25] }, 'invalid profile.K: must be a non-empty array of distinct integers from 2 to 1000'],
            [{ K: [1] }, 'invalid profile.K: must be a non-empty array of distinct integers from 2 to 1000'],
            [{ K: [1001] }, 'invalid profile.K: must be a non-empty array of distinct integers from 2 to 1000'],
            [{ K: [2.5] }, 'invalid profile.K: must be a non-empty array of distinct integers from 2 to 1000'],
            [{ seed: -1 }, 'invalid profile.seed: must be an integer from 0 to 1000000000'],
            [{ seed: 'a1' }, 'invalid profile.seed: must be an integer from 0 to 1000000000'],
            [{ nSamples: 0 }, 'invalid profile.nSamples: must be an integer from 1 to 100'],
            [{ sampleSize: 1 }, 'invalid profile.sampleSize: must be an integer from 2 to 5000'],
            [{ K: [30], sampleSize: 29 }, 'invalid profile.sampleSize: must not be smaller than the largest profile.K'],
            [{ minN: 0 }, 'invalid profile.minN: must be an integer from 1 to 100000'],
        ]
        for (let [v, m] of bad) {
            assert.equal(msgOf(() => profileSettingsOf(v)), m, JSON.stringify(v))
        }
        //K = sampleSize 恰相等可(界線)
        assert.deepEqual(profileSettingsOf({ K: [30], sampleSize: 30 }).sampleSize, 30)
    })

    it('市況(marketOf):G14 / G7 與規則之樸素實作逐值相同、R2 與樸素之決定係數之差 ≤ 1e-12(缺值之位置相同)且 = w-statistic rollingCorr 之平方逐位;起始之缺值長度依窗(均線 14 / 7 日、位階同相位 180 日、R2 7 日)與每日棒數;只用當下以前之收盤', () => {
        let bpd = 2
        let c = closesOf(620, 31)
        let m = marketOf(c, 0, bpd)
        let o = naiveMarket(c, 0, bpd)
        for (let k of ['G14', 'G7']) {
            sameArr(Array.from(m[k]), o[k], k)
        }
        nearArr(Array.from(m.R2), o.R2, 1e-12, 'R2')
        let rc = rollingCorr(Array.from(c, (_, i) => i), Array.from(c, (x) => Math.log(x)), { window: 7 * bpd })
        sameArr(Array.from(m.R2), rc.map((r) => (Number.isFinite(r) ? r * r : NaN)), 'R2 = rollingCorr²')
        //缺值之長度: G14 自 (14·bpd − 1) + 180·bpd、G7 自 (7·bpd − 1) + 180·bpd、R2 自 7·bpd − 1 起有值(每日棒數誤為 1 時分別為 207、193、6)
        let first = (a) => Array.from(a).findIndex(Number.isFinite)
        assert.deepEqual([first(m.G14), first(m.G7), first(m.R2)], [27 + 360, 13 + 360, 13])
        //暖機: 前 nW 根不輸出(與不帶暖機者之後段逐值相同)
        let m2 = marketOf(c, 100, bpd)
        assert.equal(m2.G14.length, 520)
        sameArr(Array.from(m2.G14), Array.from(m.G14).slice(100), 'G14 暖機')
        //只用當下以前: 改第 b0 根以後之收盤(逐根不同之係數)⇒ b0 以前之值不變、其後至少一處改變
        let b0 = 450
        let c2 = Float64Array.from(c, (x, i) => (i > b0 ? x * (1 + 0.003 * ((i % 7) + 1) * (i - b0)) : x))
        let m3 = marketOf(c2, 0, bpd)
        for (let k of ['G14', 'G7', 'R2']) {
            sameArr(Array.from(m3[k]).slice(0, b0 + 1), Array.from(m[k]).slice(0, b0 + 1), `${k} 之前段`)
            assert(Array.from(m3[k]).some((v, i) => i > b0 && !Object.is(v, m[k][i])), `${k}: 後段改變(改動有鑑別力)`)
        }
        //同值: 收盤以日為週期 ⇒ 同相位之前值皆與當下同值 ⇒ 位階 = 0.5(嚴格較小 + 同值之半; 誤為 ≤ 則 1、漏同值則 0);收盤為常數 ⇒ R2 無值
        let per = Float64Array.from({ length: 600 }, (_, i) => (i % bpd ? 101.5 : 100))
        let mp = marketOf(per, 0, bpd)
        assert(first(mp.G14) === 387 && Array.from(mp.G14).slice(387).every((v) => v === 0.5), '日週期之收盤 ⇒ G14 皆 0.5')
        assert(Array.from(mp.G7).slice(373).every((v) => v === 0.5))
        let mc = marketOf(new Float64Array(600).fill(50), 0, bpd)
        assert(Array.from(mc.R2).every((v) => Number.isNaN(v)), '常數收盤 ⇒ R2 無值')
        //ln 收盤為直線 ⇒ R2 = 1
        let mg = marketOf(Float64Array.from({ length: 60 }, (_, i) => 100 * Math.exp(0.01 * i)), 0, bpd)
        assert(Math.abs(mg.R2[30] - 1) < 1e-12)
    })

    it('進場日(dayRowsOf)與距離(w-cluster phiBitset):日 = floor((e − F) ÷ 每日棒數)、F 含 E 不含、同日只記一次、超過 32 日跨字;距離 = 1 − phi(分母為 0 者 phi 記 0)與樸素公式逐值相同', () => {
        let bpd = 2
        let F = 3
        let E = 79 //38 日 ⇒ 2 個字
        let ents = [
            [1, 2, 3, 4, 9, 78, 79, 80], //F 前兩根不計; 3、4 同為第 0 日; 9 ⇒ 第 3 日; 78 ⇒ 第 37 日; 79 = E 不計
            [],
            [5, 6, 40, 41, 42],
        ]
        //各日皆有(n1 = N ⇒ 分母 0)
        ents.push(Array.from({ length: 38 }, (_, d) => F + d * bpd))
        let r = lcg(5)
        for (let s = 0; s < 6; s++) {
            let es = []
            for (let b = 0; b < 90; b++) {
                if (r() < 0.12 + 0.05 * s) {
                    es.push(b)
                }
            }
            ents.push(es)
        }
        let L = { off: new Uint32Array(ents.length + 1), ent: Int32Array.from(ents.flat()) }
        let acc = 0
        ents.forEach((es, s) => {
            L.off[s] = acc
            acc += es.length
        })
        L.off[ents.length] = acc
        let rows = [...ents.keys()]
        let B = dayRowsOf(L, rows, F, E, bpd)
        assert.equal(B.nDays, 38)
        assert(B.rows.every((r) => r instanceof Uint8Array && r.length === 38 && r.every((x) => x === 0 || x === 1)))
        let daysOf = (i) => [...B.rows[i].keys()].filter((d) => B.rows[i][d] === 1)
        assert.deepEqual(daysOf(0), [0, 3, 37])
        assert.deepEqual(daysOf(1), [])
        assert.deepEqual(daysOf(2), [1, 18, 19])
        assert.equal(daysOf(3).length, 38)
        let want = ents.map((es) => [...new Set(es.filter((e) => e >= F && e < E).map((e) => Math.floor((e - F) / bpd)))].sort((a, b) => a - b))
        rows.forEach((i) => {
            assert.deepEqual(daysOf(i), want[i], `列 ${i}`)
        })
        //E 不含: (E − F) 不為每日棒數之倍數時, 終點棒 E 之日仍在 nDays 之內(上例 E 之日 = nDays 而落在列外, 無鑑別力)⇒ 另以 E = 78(75 根、38 日)驗進場於 E 者不記
        let B78 = dayRowsOf(L, [0], F, 78, bpd)
        assert.equal(B78.nDays, 38)
        assert.deepEqual([...B78.rows[0].keys()].filter((d) => B78.rows[0][d] === 1), [0, 3], '進場於 E(第 78 根 ⇒ 第 37 日)不記')
        //列之次序 = rows 之次序(第 i 列 = rows[i] 之策略)
        let Br = dayRowsOf(L, [2, 0], F, E, bpd)
        assert.deepEqual(Br.rows.map((r) => [...r.keys()].filter((d) => r[d] === 1)), [[1, 18, 19], [0, 3, 37]])
        let dist = phiBitset(B.rows).funDistIndex
        let N = B.nDays
        for (let i of rows) {
            for (let j of rows) {
                let a = new Set(want[i])
                let b = new Set(want[j])
                let n11 = [...a].filter((d) => b.has(d)).length
                let n1 = a.size
                let n2 = b.size
                let den = n1 * (N - n1) * n2 * (N - n2)
                let phi = den > 0 ? (N * n11 - n1 * n2) / Math.sqrt(den) : 0
                assert.equal(dist(i, j), 1 - phi, `(${i}, ${j})`)
            }
        }
        assert.equal(dist(1, 4), 1, '無進場者: 距離 1')
        assert.equal(dist(3, 4), 1, '各日皆有者: 距離 1')
        assert.equal(dist(4, 4), 0, '同一隻: 0')
    })

    it('一側之行為群(clusterOf):與 w-cluster claraMedoids(列數, phiBitset(dayRowsOf 之列).funDistIndex, K, { seed, nSamples, sampleSize })逐位相同;列之次序 = rows 之次序;同種子同結果;植入之群被找回(CLARA 本身之正確性由 w-cluster 之測試守)', () => {
        let bpd = 2
        let seg = { fromBar: 4, endBar: 124 } //60 日
        //15 隻、3 群: 各群之 10 個核心日相同(群 g 為第 15g ~ 15g + 9 日)+ 逐隻一個獨有之日(第 45 + s 日); 同日之兩根交錯
        let ents = Array.from({ length: 15 }, (_, s) => {
            let days = []
            for (let d = 0; d < 10; d++) {
                days.push((s % 3) * 15 + d)
            }
            days.push(45 + s)
            return days.map((d) => seg.fromBar + d * bpd + (s % 2)).sort((a, b) => a - b)
        })
        let L = { off: new Uint32Array(16), ent: Int32Array.from(ents.flat()) }
        ents.forEach((es, s) => {
            L.off[s + 1] = L.off[s] + es.length
        })
        let rows = [...Array(15).keys()]
        let opt = { nSamples: 3, sampleSize: 8, seed: 41 }
        let r = clusterOf(L, rows, seg, bpd, 3, opt)
        let want = claraMedoids(15, phiBitset(dayRowsOf(L, rows, seg.fromBar, seg.endBar, bpd).rows).funDistIndex, 3, { seed: 41, nSamples: 3, sampleSize: 8 })
        assert.deepEqual(r, want)
        assert.deepEqual(clusterOf(L, rows, seg, bpd, 3, opt), r, '同種子同結果')
        assert.equal(r.sampleCosts.length, 3)
        for (let i = 0; i < 15; i++) {
            for (let j = 0; j < 15; j++) {
                assert.equal(r.assign[i] === r.assign[j], i % 3 === j % 3, `植入之群: (${i}, ${j})`)
            }
        }
        //列之次序: 子集 [5, 2, 9, 0](中心為列序號)
        let sub = [5, 2, 9, 0]
        let rs = clusterOf(L, sub, seg, bpd, 2, { nSamples: 2, sampleSize: 4, seed: 7 })
        assert.deepEqual(rs, claraMedoids(4, phiBitset(dayRowsOf(L, sub, seg.fromBar, seg.endBar, bpd).rows).funDistIndex, 2, { seed: 7, nSamples: 2, sampleSize: 4 }))
        assert.deepEqual([rs.assign[0] === rs.assign[1], rs.assign[2] === rs.assign[3], rs.assign[1] === rs.assign[3]], [true, true, false], '策略 5、2(群 2)同群,策略 9、0(群 0)同群,兩者不同群')
    })

    it('設計段(designOf):終點 = min(該側之求解窗終點, 訓練期終點)、起點 = 0(或 eval.trainFromStart 時之訓練期起點);與評估器之 ctx.meta.fitEndBar 同一口徑;不在棒格線上者拋評估器之同一訊息', () => {
        let meta = { time0: '2022-07-01T00:00:00', barHours: 4 }
        let base = { periods: { train: { start: '2022-07-01T00:00:00', end: '2023-01-17T00:00:00' }, backtest: { start: '2023-02-01T00:00:00', end: '2023-08-05T00:00:00' } }, eval: {} }
        assert.deepEqual(designOf(base, meta), { long: { fromBar: 0, endBar: 1200 }, short: { fromBar: 0, endBar: 1200 } })
        assert.deepEqual(designOf({ ...base, eval: { fitEnd: null } }, meta), { long: { fromBar: 0, endBar: 1200 }, short: { fromBar: 0, endBar: 1200 } }, '求解窗給 null = 未給')
        let fe = { long: '2022-11-01T00:00:00', short: '2023-02-01T00:00:00' }
        let st = { ...base, eval: { fitEnd: fe } }
        assert.deepEqual(designOf(st, meta), { long: { fromBar: 0, endBar: 738 }, short: { fromBar: 0, endBar: 1200 } }, '做空之求解窗晚於訓練期終點 ⇒ 取訓練期終點')
        let st2 = { ...base, periods: { ...base.periods, train: { start: '2022-08-01T00:00:00', end: '2023-01-17T00:00:00' } }, eval: { fitEnd: fe, trainFromStart: true } }
        assert.deepEqual(designOf(st2, meta), { long: { fromBar: 186, endBar: 738 }, short: { fromBar: 186, endBar: 1200 } })
        //與評估器同一口徑: ctx.meta.fitEndBar(此棒以後之單為策略未見過之期間)= 做多之設計段終點
        let dir = path.join(t.dir, 'fe')
        writeSynthLedger(dir, { n: 12, nBars: 1300, seed: 3 })
        let L = loadLedger(dir)
        let ev = makeTrainEvaluator(L, { warmupDays: 60, cadenceDays: 7, phases: [0], horizons: [7], nullDraws: 0, fitEnd: fe })
        let d = designOf(st, L.meta)
        for (let s = 0; s < L.n; s++) {
            if (L.mode[s] > 0) {
                assert.equal(ev.meta.fitEndBar[s], d.long.endBar)
            }
        }
        assert.equal(msgOf(() => designOf({ ...base, eval: { fitEnd: { long: '2022-11-01T01:00:00' } } }, meta)), 'invalid eval.fitEnd.long: must be a time on the bar grid of the ledger (the open time of a bar, in the same string format as the K lines)')
    })

    describe('各欄(computeProfile)', function () {
        //記憶體內之帳本: 每日 2 根; 暖機 380 根 ⇒ 帳本之第 7 根起市況有值(第 7 根進場之單之前一根無值 ⇒ 不計)
        let bpd = 2
        let nW = 380
        let nBars = 420
        let design = { long: { fromBar: 0, endBar: 300 }, short: { fromBar: 50, endBar: 360 } }
        let all = closesOf(nW + nBars, 77)
        let warm = all.slice(0, nW)
        let closes = all.slice(nW)
        let n = 47
        let modes = Array.from({ length: n }, (_, s) => ((s * 7) % 5 < 3 ? 1 : -1))
        modes[0] = 1
        modes[1] = -1
        modes[2] = 1
        modes[3] = -1
        let r = lcg(29)
        let ents = Array.from({ length: n }, (_, s) => {
            let k = (s * 13) % 23
            let set = new Set()
            while (set.size < k) {
                set.add(Math.floor(r() * nBars))
            }
            return [...set].sort((a, b) => a - b)
        })
        ents[0] = [0, 6, 7, 8, 299, 300, 301] //做多: 0(無前一根)、6 / 7(前一根無市況)不計; 8、299 計; 300(= 終點)、301 不計 ⇒ 2
        ents[1] = [10, 49, 50, 51, 359, 360] //做空: 起點 50 前不計; 50、51、359 計; 360(= 終點)不計 ⇒ 3
        ents[2] = [] //做多無單 ⇒ 0
        ents[3] = [360, 400] //做空之單皆在終點以後 ⇒ 0
        let tp = Array.from({ length: n }, (_, s) => 0.01 * (s + 1))
        let sl = Array.from({ length: n }, (_, s) => 0.004 * ((s % 7) + 1))
        sl[5] = 0
        tp[6] = 0
        let keys = Array.from({ length: n }, (_, s) => [[0, 1], [1, 0], [2], [1, 1, 0], [3, 2], [2, 3, 3], [4]][s % 7])
        let L = memLedger({ bpd, closes, modes, ents, tp, sl, keys })
        let settingsOf = (minN) => ({ K: [2, 3], seed: 77, nSamples: 2, sampleSize: 8, minN })
        //minN: 各側合格之隻數 m 皆 ≡ 1 (mod 3) 且 ≥ 7 ⇒ 1/3、2/3 分位恰為第 (m−1)/3、2(m−1)/3 小之值(線性內插之權為 0)⇒ 分位上之策略可驗等號之歸屬
        let ex0 = expectCols(L, warm, design, 1)
        let minN = [...Array(30).keys()].map((x) => x + 3).find((mn) => ['long', 'short'].every((side) => {
            let m = ex0.nIn.filter((v, s) => (L.mode[s] > 0 ? 'long' : 'short') === side && v >= mn).length
            return m >= 7 && m % 3 === 1
        }))
        let body
        let ex
        before(() => {
            assert(minN !== undefined, '合成資料找不到兩側合格隻數皆 ≡ 1 (mod 3) 之 minN(請換種子)')
            body = computeProfile(L, { warm, warmInfo: { from: 'w0', compared: 9, file: 'ohlc/x.json' }, design, settings: settingsOf(minN) })
            ex = expectCols(L, warm, design, minN)
        })

        it('nIn、tau14 / tau7 / tauR2:設計段(F 含、E 不含)內、進場前一根之市況三者皆有值之單;tau14 / tau7 之平均逐值相同、tauR2 之差 ≤ 1e-12(R2 之捨入, 規則 R-EV-60 ⑩);界線之單逐一核對', () => {
            assert.deepEqual(body.cols.nIn, ex.nIn)
            assert.equal(body.cols.nIn[0], 2)
            assert.equal(body.cols.nIn[1], 3)
            assert.equal(body.cols.nIn[2], 0)
            assert.equal(body.cols.nIn[3], 0)
            sameArr(body.cols.tau14, ex.tau14, 'tau14')
            sameArr(body.cols.tau7, ex.tau7, 'tau7')
            nearArr(body.cols.tauR2, ex.tauR2, 1e-12, 'tauR2')
            assert.equal(body.cols.tau14[0], (ex.mk.G14[7] + ex.mk.G14[298]) / 2)
            assert(Number.isNaN(body.cols.tau14[2]) && Number.isNaN(body.cols.tau14[3]), '無計入單 ⇒ 無值')
            //鑑別前提: 第 6 根之市況無值、第 7 根有值(界線之單之安排成立)
            assert(!Number.isFinite(ex.mk.G14[6]) && Number.isFinite(ex.mk.G14[7]))
            assert(new Set(body.cols.nIn).size >= 10, 'nIn 取到多種值')
        })

        it('進場前一根為帳本第 0 根者照計(暖機足以使該根之市況有值);未給 warmInfo 者之暖機紀錄', () => {
            let c2 = closesOf(400 + 60, 31)
            let w2 = c2.slice(0, 400)
            let L2 = memLedger({ bpd: 2, closes: c2.slice(400), modes: [1], ents: [[1, 5]], tp: [0.02], sl: [0.01], keys: [[0]] })
            let d2 = { long: { fromBar: 0, endBar: 40 }, short: { fromBar: 0, endBar: 40 } }
            let ex2 = expectCols(L2, w2, d2, 100)
            assert(Number.isFinite(ex2.mk.G14[0]) && ex2.mk.G14[0] !== ex2.mk.G14[4], '鑑別前提: 第 0 根之市況有值且與第 4 根不同')
            let b2 = computeProfile(L2, { warm: w2, design: d2, settings: settingsOf(100) })
            assert.deepEqual(b2.cols.nIn, [2])
            assert.equal(b2.cols.tau14[0], (ex2.mk.G14[0] + ex2.mk.G14[4]) / 2)
            assert.deepEqual(b2.warmup, { bars: 400, from: null, compared: 0, file: null })
        })

        it('decile:各側內 min(9, floor(10 × 同側 nIn 嚴格較小之隻數 ÷ 同側隻數))(同值同層);tercile:各側合格者(nIn ≥ minN)之 tau14 之 1/3、2/3 分位(type 7)為界, ≤ q1 ⇒ 0、> q2 ⇒ 2;nIn > 0 而未達 minN 者亦分;nIn 0 ⇒ -1', () => {
            assert.deepEqual(body.cols.decile, ex.decile)
            assert.deepEqual(body.cols.tercile, ex.tercile)
            //鑑別前提: 各側內與全庫混算之十分位不同、同值以 ≤ 計之十分位不同、全庫混算之三分位不同
            let sideOf = (s) => (L.mode[s] > 0 ? 'long' : 'short')
            let globalDec = ex.nIn.map((v) => Math.min(9, Math.floor((10 * ex.nIn.filter((u) => u < v).length) / n)))
            assert(globalDec.some((d, s) => d !== ex.decile[s]), '全庫混算之十分位與各側內者不同')
            let leDec = ex.nIn.map((v, s) => Math.min(9, Math.floor((10 * ex.nIn.filter((u, j) => sideOf(j) === sideOf(s) && u <= v).length) / ex.nIn.filter((u, j) => sideOf(j) === sideOf(s)).length)))
            assert(leDec.some((d, s) => d !== ex.decile[s]), '同值以 ≤ 計者不同(有同值)')
            assert(new Set(ex.decile).size >= 5)
            for (let side of ['long', 'short']) {
                let el = [...Array(n).keys()].filter((s) => sideOf(s) === side && ex.nIn[s] >= minN).sort((a, b) => ex.tau14[a] - ex.tau14[b])
                let m = el.length
                assert(ex.cuts[side][0] < ex.cuts[side][1], `${side}: 鑑別前提 q1 < q2`)
                assert.equal(body.sides[side].tercileCut[0], ex.tau14[el[(m - 1) / 3]], `${side}: q1 = 第 (m−1)/3 小之值`)
                assert.equal(body.sides[side].tercileCut[1], ex.tau14[el[(2 * (m - 1)) / 3]])
                assert.equal(body.cols.tercile[el[(m - 1) / 3]], 0, `${side}: 恰等於 q1 者 ⇒ 0`)
                assert.equal(body.cols.tercile[el[(2 * (m - 1)) / 3]], 1, `${side}: 恰等於 q2 者 ⇒ 1`)
                assert.deepEqual(body.sides[side].tercileCut, ex.cuts[side])
                assert.equal(body.sides[side].nEligible, m)
                assert.deepEqual(body.sides[side].tercileCount, [0, 1, 2].map((k) => el.filter((s) => body.cols.tercile[s] === k).length))
                assert.equal(body.sides[side].nStrategies, modes.filter((x) => (x > 0 ? 'long' : 'short') === side).length)
                assert.equal(body.sides[side].nZero, ex.nIn.filter((v, s) => sideOf(s) === side && v === 0).length)
                assert.deepEqual(body.sides[side].decileCount, [...Array(10).keys()].map((d) => ex.decile.filter((x, s) => sideOf(s) === side && x === d).length))
            }
            let mid = [...Array(n).keys()].filter((s) => ex.nIn[s] > 0 && ex.nIn[s] < minN)
            assert(mid.length > 0 && mid.every((s) => body.cols.tercile[s] >= 0), '未達 minN 而有計入單者亦分三分位')
            assert(body.cols.tercile.every((v, s) => (ex.nIn[s] === 0) === (v === -1)))
            let allEl = [...Array(n).keys()].filter((s) => ex.nIn[s] >= minN).map((s) => ex.tau14[s])
            let gq = [quantile7Naive(allEl, 1 / 3), quantile7Naive(allEl, 2 / 3)]
            let gTer = ex.tau14.map((v, s) => (ex.nIn[s] === 0 ? -1 : v <= gq[0] ? 0 : v > gq[1] ? 2 : 1))
            assert(gTer.some((v, s) => v !== ex.tercile[s]), '全庫混算之三分位與各側內者不同')
        })

        it('tpsl = 止盈 ÷ 停損(任一非正 ⇒ 無值);facSet = 去重排序之因子名集合依策略序首次出現之次序編號', () => {
            sameArr(body.cols.tpsl, ex.tpsl, 'tpsl')
            assert(Number.isNaN(body.cols.tpsl[5]) && Number.isNaN(body.cols.tpsl[6]))
            assert.deepEqual(body.cols.facSet, ex.facSet)
            assert.deepEqual(body.cols.facSet.slice(0, 7), [0, 0, 1, 0, 2, 2, 3], '[0,1]、[1,0]、[1,1,0] 同一集合; [3,2] 與 [2,3,3] 同一集合')
            assert.equal(body.nFacSet, 4)
        })

        it('行為群:對象 = 各側合格者(依策略序);群號 做多 0 ~ K-1、做空 K ~ 2K-1、其餘 -1;各側之種子 = seed + K / seed + 1000 + K;中心為全庫之序號;與 w-cluster claraMedoids(phiBitset(dayRowsOf 之設計段之日))逐位相同', () => {
            let S = settingsOf(minN)
            assert.deepEqual(body.phi.map((p) => p.K), [2, 3])
            for (let p of body.phi) {
                let K = p.K
                let want = new Array(n).fill(-1)
                for (let [side, sg, off] of [['long', 1, 0], ['short', -1, K]]) {
                    let rows = [...Array(n).keys()].filter((s) => (L.mode[s] > 0) === (sg > 0) && ex.nIn[s] >= minN)
                    let seed = S.seed + (sg > 0 ? 0 : 1000) + K
                    let rr = claraMedoids(rows.length, phiBitset(dayRowsOf(L, rows, design[side].fromBar, design[side].endBar, bpd).rows).funDistIndex, Math.min(K, rows.length), { nSamples: S.nSamples, sampleSize: S.sampleSize, seed })
                    rows.forEach((s, i) => {
                        want[s] = off + rr.assign[i]
                    })
                    let rec = p[side]
                    assert.equal(rec.seed, seed)
                    assert.equal(rec.nItems, rows.length)
                    assert.deepEqual(rec.medoids, rr.medoids.map((m) => rows[m]))
                    assert.deepEqual(rec.swapIters, rr.iters)
                    assert.equal(rec.cost, rr.cost)
                    assert.deepEqual(rec.sampleCosts, rr.sampleCosts)
                    assert.equal(rec.sizes.reduce((a, b) => a + b, 0), rows.length)
                    assert(rec.medoids.every((m) => (L.mode[m] > 0) === (sg > 0) && ex.nIn[m] >= minN))
                }
                assert.deepEqual(p.labels, want, `K ${K}`)
                assert(p.labels.some((v) => v >= K) && p.labels.some((v) => v >= 0 && v < K) && p.labels.some((v) => v === -1))
            }
            //其餘欄: 設定、設計段、暖機之紀錄
            assert.deepEqual(body.settings, S)
            assert.deepEqual(body.design, design)
            assert.deepEqual(body.warmup, { bars: nW, from: 'w0', compared: 9, file: 'ohlc/x.json' })
            assert.equal(body.ledgerKey, 'mem1')
            assert.equal(body.format, 1)
        })

        it('行為群找回植入之群(各群之進場日相同 + 逐隻一個獨有之日);一側無合格者 ⇒ 該側三分位全為 -1、界為 null、無群', () => {
            let m = 21
            let modes2 = Array.from({ length: m }, (_, s) => (s < 18 ? 1 : -1))
            let ents2 = Array.from({ length: m }, (_, s) => {
                if (s >= 18) {
                    return [100 + s, 120 + s] //做空: 2 單(未達 minN)
                }
                let g = s % 3
                let days = []
                for (let d = 0; d < 30; d++) {
                    days.push(g * 40 + d)
                }
                days.push(125 + s)
                return days.map((d) => 2 * d + (s % 2)).sort((a, b) => a - b)
            })
            let L2 = memLedger({ bpd, closes, modes: modes2, ents: ents2, tp: new Array(m).fill(0.02), sl: new Array(m).fill(0.01), keys: Array.from({ length: m }, () => [0]) })
            let d2 = { long: { fromBar: 0, endBar: 300 }, short: { fromBar: 0, endBar: 300 } }
            let b2 = computeProfile(L2, { warm, design: d2, settings: { K: [3], seed: 5, nSamples: 3, sampleSize: 18, minN: 10 } })
            let lab = b2.phi[0].labels
            for (let i = 0; i < 18; i++) {
                for (let j = 0; j < 18; j++) {
                    assert.equal(lab[i] === lab[j], i % 3 === j % 3, `(${i}, ${j})`)
                }
            }
            assert(lab.slice(0, 18).every((v) => v >= 0 && v < 3))
            assert(lab.slice(18).every((v) => v === -1))
            assert.deepEqual(b2.cols.tercile.slice(18), [-1, -1, -1])
            assert.deepEqual(b2.cols.nIn.slice(18), [2, 2, 2])
            assert.equal(b2.sides.short.tercileCut, null)
            assert.deepEqual(b2.sides.short.tercileCount, [0, 0, 0])
            assert.deepEqual(b2.phi[0].short, { nItems: 0, K: 0, seed: 5 + 1000 + 3, medoids: [], sizes: [], cost: 0, bestSample: null, sampleCosts: [], swapIters: [] })
            assert.equal(b2.warmup.from, null)
        })

        it('設計段內之收盤須為正之有限數;其後之 K 線不讀(終點以後改為無效值亦不影響)', () => {
            let px = Float64Array.from(L.px)
            for (let b = 360; b < nBars; b++) {
                px[b * 5 + 3] = NaN
            }
            let b3 = computeProfile({ ...L, px }, { warm, design, settings: settingsOf(minN) })
            assert.deepEqual(b3.cols, body.cols)
            let px2 = Float64Array.from(L.px)
            px2[359 * 5 + 3] = 0
            assert.equal(msgOf(() => computeProfile({ ...L, px: px2 }, { warm, design, settings: settingsOf(minN) })), 'invalid ledger: must have finite positive closes in the design window (px.f64)')
        })

        it('計入單須三者皆有值:收盤連續 7 日以上不變之段內 R2 無值(G14、G7 仍有值)⇒ 進場前一根落在該段之單不計(只看 G14 / G7 者會計入)', () => {
            //帳本之第 100 ~ 129 根收盤不變(每日 2 根 ⇒ 15 日): 第 113 ~ 129 根之 7 日窗全在段內 ⇒ R2 無值
            let cl = Float64Array.from(closes)
            for (let b = 100; b < 130; b++) {
                cl[b] = cl[99]
            }
            let Lc = memLedger({ bpd, closes: cl, modes: [1, -1, 1], ents: [[60, 120, 125, 200], [114, 131, 250], [113, 129]], tp: [0.02, 0.03, 0.04], sl: [0.01, 0.01, 0.01], keys: [[0], [1], [0, 1]] })
            let dz = { long: { fromBar: 0, endBar: 300 }, short: { fromBar: 0, endBar: 300 } }
            let exc = expectCols(Lc, warm, dz, 100)
            //鑑別前提: 段內之 R2 無值而 G14、G7 有值(只缺 R2 之棒確實存在)
            for (let b of [112, 119, 124, 128]) {
                assert(!Number.isFinite(exc.mk.R2[b]) && Number.isFinite(exc.mk.G14[b]) && Number.isFinite(exc.mk.G7[b]), `第 ${b} 根`)
            }
            assert(Number.isFinite(exc.mk.R2[130]) && Number.isFinite(exc.mk.R2[111]), '段外之 R2 有值')
            let bc = computeProfile(Lc, { warm, design: dz, settings: settingsOf(100) })
            assert.deepEqual(bc.cols.nIn, exc.nIn)
            assert.deepEqual(bc.cols.nIn, [2, 2, 0], '前一根為第 119、124 根者(策略 0)、第 113 根者(策略 1)、第 112、128 根者(策略 2)不計')
            nearArr(bc.cols.tauR2, exc.tauR2, 1e-12, 'tauR2')
            assert(Number.isFinite(bc.cols.tauR2[0]) && Number.isFinite(bc.cols.tauR2[1]) && Number.isNaN(bc.cols.tauR2[2]))
        })
    })

    describe('暖機(warmupOf)', function () {
        //K 線檔: 帳本起點前之 -30 ~ -25 根、(缺 -24 ~ -21)、-20 ~ -1 根(連續)與帳本之 0 ~ 29 根(與 px 同值)
        let libRoot
        let L
        let rows
        let isoOf = (b) => new Date(Date.parse('2022-07-01T00:00:00Z') + b * 4 * 3600000).toISOString().slice(0, 19)
        before(() => {
            libRoot = path.join(t.dir, 'lib')
            fs.mkdirSync(path.join(libRoot, 'ohlc'), { recursive: true })
            let cl = closesOf(30, 3)
            L = memLedger({ bpd: 6, closes: cl, modes: [1], ents: [[]], tp: [0.1], sl: [0.1], keys: [[0]] })
            L.meta = { key: 'w', time0: '2022-07-01T00:00:00', barHours: 4, libraryRoot: libRoot, keyOhlc: 'K' }
            rows = []
            for (let b = -30; b < 30; b++) {
                if (b >= -24 && b <= -21) {
                    continue
                }
                let c = b < 0 ? 50 + b * 0.5 : L.px[b * 5 + 3]
                rows.push({ time: isoOf(b), Open: b < 0 ? c : L.px[b * 5], High: b < 0 ? c : L.px[b * 5 + 1], Low: b < 0 ? c : L.px[b * 5 + 2], Close: c, Volumn: b < 0 ? 1 : L.px[b * 5 + 4] })
            }
            rows.reverse() //檔內之次序不拘
        })
        let write = (rs) => fs.writeFileSync(path.join(libRoot, 'ohlc', 'K.json'), JSON.stringify(rs), 'utf8')

        it('取帳本起點前連續之列(遇缺口即止)、由舊至新;核對與帳本重疊且棒序 < limitBar 之列與 px.f64 逐值相同', () => {
            write(rows)
            let w = warmupOf(L, 10)
            assert.deepEqual(Array.from(w.close), Array.from({ length: 20 }, (_, i) => 50 + (i - 20) * 0.5))
            assert.equal(w.from, isoOf(-20))
            assert.equal(w.compared, 50)
            assert.equal(w.file, 'ohlc/K.json')
            assert.equal(warmupOf(L, 100).compared, 150, '上界不超過帳本之棒數')
        })

        it('重疊之值不同 ⇒ 拋 invalid K-line file: must match …;但棒序 ≥ limitBar 者不核對、不使用', () => {
            let rs = rows.map((x) => (x.time === isoOf(5) ? { ...x, Close: x.Close + 1e-9 } : x))
            write(rs)
            assert.equal(msgOf(() => warmupOf(L, 10)), 'invalid K-line file: must match the ledger (px.f64) on the overlapping bars (rebuild the ledger or check source.keyOhlc)')
            assert.equal(warmupOf(L, 5).compared, 25)
            write(rows.map((x) => (x.time === isoOf(-3) ? { ...x, Close: 0 } : x)))
            assert.equal(msgOf(() => warmupOf(L, 10)), 'invalid K-line file: must have finite positive closes before the start of the ledger')
            write({ rows })
            assert.equal(msgOf(() => warmupOf(L, 10)), 'invalid K-line file: must be an array of rows')
            //非 JSON(寫到一半等)⇒ 固定訊息(不以 SyntaxError 結束; 不帶檔名與內容)
            fs.writeFileSync(path.join(libRoot, 'ohlc', 'K.json'), JSON.stringify(rows).slice(0, 40), 'utf8')
            assert.equal(msgOf(() => warmupOf(L, 10)), 'invalid K-line file: must be readable JSON')
        })

        it('[紅] K 線檔有任一列之時間不是 YYYY-MM-DDTHH:mm:ss(不存在之日期、帶毫秒、無時間、非物件)⇒ 拋固定訊息(同建帳本之判準; 原: 滾動為另一日或靜默略過該列)', () => {
            let msg = 'invalid K-line file: must have bar times in the format YYYY-MM-DDTHH:mm:ss'
            let base = rows[rows.length - 1]
            for (let bad of [{ ...base, time: '2022-02-30T00:00:00' }, { ...base, time: '2022-01-05' }, { ...base, time: undefined }, { ...base, time: 20220105 }, null, 'x']) {
                write([...rows, bad])
                assert.equal(msgOf(() => warmupOf(L, 10)), msg, JSON.stringify(bad))
            }
            //全檔帶毫秒: 原照收
            write(rows.map((x) => ({ ...x, time: `${x.time}.000` })))
            assert.equal(msgOf(() => warmupOf(L, 10)), msg)
        })

        it('成交量缺值或非數字之列:以 buildLedger 由同一份 K 線檔建出之帳本(px 記缺值 NaN)核對通過;成交量之數值不同仍拒', async () => {
            let lib = path.join(t.dir, 'lib_vol')
            writeSynthLib(lib, { key: 'SYN_1day', barHours: 24, nBars: 200, n: 4 })
            let kf = path.join(lib, 'ohlc', 'SYN_1day.json')
            let bars = JSON.parse(fs.readFileSync(kf, 'utf8'))
            delete bars[10].Volumn
            bars[11].Volumn = 'n/a'
            bars[12].Volumn = ''
            bars[13].Volumn = null
            bars[14].Volumn = String(bars[14].Volumn)
            fs.writeFileSync(kf, JSON.stringify(bars), 'utf8')
            let out = path.join(t.dir, 'led_vol')
            await buildLedger({ libraryRoot: lib, keyOhlc: 'SYN_1day', endTime: bars[180].time, barHours: 24, outDir: out, log: () => {} })
            let Lv = loadLedger(out)
            //鑑別前提(規則 R-EV-63): 帳本把缺值與非數字之成交量記為 NaN, 數字字串轉為其值
            assert.deepEqual([10, 11, 12, 13].map((b) => Lv.px[b * 5 + 4]), [NaN, NaN, NaN, NaN])
            assert.equal(Lv.px[14 * 5 + 4], Number(bars[14].Volumn))
            assert.equal(warmupOf(Lv, 180).compared, 900)
            let mism = 'invalid K-line file: must match the ledger (px.f64) on the overlapping bars (rebuild the ledger or check source.keyOhlc)'
            //缺值與真正之 0 不同: 帳本為缺值而 K 線檔為 0 者拒絕
            fs.writeFileSync(kf, JSON.stringify(bars.map((b, i) => (i === 13 ? { ...b, Volumn: 0 } : b))), 'utf8')
            assert.equal(msgOf(() => warmupOf(Lv, 180)), mism)
            bars[20].Volumn += 1
            fs.writeFileSync(kf, JSON.stringify(bars), 'utf8')
            assert.equal(msgOf(() => warmupOf(Lv, 180)), mism)
        })

        it('無檔、無 libraryRoot / keyOhlc ⇒ 無暖機;帳本無 px.f64 ⇒ 拋 invalid ledger: must have px.f64 …', () => {
            fs.rmSync(path.join(libRoot, 'ohlc', 'K.json'), { force: true })
            assert.deepEqual(warmupOf(L, 10), { close: new Float64Array(0), from: null, compared: 0, file: null })
            assert.equal(warmupOf({ ...L, meta: { ...L.meta, keyOhlc: undefined } }, 10).file, null)
            assert.equal(msgOf(() => warmupOf({ ...L, px: null }, 10)), 'invalid ledger: must have px.f64 to build the strategy profile (rebuild the ledger: node g_build.mjs)')
        })
    })

    describe('寫檔(buildProfile)與讀檔(loadProfile、normProfile、profileKeyOf)', function () {
        let dir
        let L
        let st = {
            periods: { train: { start: '2022-07-01T00:00:00', end: '2023-01-17T00:00:00' }, backtest: { start: '2023-02-01T00:00:00', end: '2023-08-05T00:00:00' } },
            eval: { fitEnd: { long: '2022-11-01T00:00:00', short: '2023-02-01T00:00:00' } },
            profile: { K: [3, 4], nSamples: 2, sampleSize: 16, minN: 3, seed: 8 },
        }
        let raw0
        let res
        before(() => {
            //合成帳本 + 暖機之 K 線檔(帳本起點前 1200 根; 重疊之列與 px 同值)
            dir = path.join(t.dir, 'bl')
            writeSynthLedger(dir, { n: 60, nBars: 2400, seed: 9 })
            let lib = path.join(t.dir, 'bl_lib')
            fs.mkdirSync(path.join(lib, 'ohlc'), { recursive: true })
            let meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'))
            fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ ...meta, libraryRoot: lib, keyOhlc: 'SYN' }), 'utf8')
            L = loadLedger(dir)
            let isoOf = (b) => new Date(Date.parse('2022-07-01T00:00:00Z') + b * 4 * 3600000).toISOString().slice(0, 19)
            let wc = closesOf(1200, 41)
            let rs = []
            for (let b = -1200; b < 2400; b++) {
                rs.push(b < 0 ? { time: isoOf(b), Open: wc[b + 1200], High: wc[b + 1200], Low: wc[b + 1200], Close: wc[b + 1200], Volumn: 1 } : { time: isoOf(b), Open: L.px[b * 5], High: L.px[b * 5 + 1], Low: L.px[b * 5 + 2], Close: L.px[b * 5 + 3], Volumn: L.px[b * 5 + 4] })
            }
            fs.writeFileSync(path.join(lib, 'ohlc', 'SYN.json'), JSON.stringify(rs), 'utf8')
            res = buildProfile({ ledgerDir: dir, settings: st })
            raw0 = JSON.parse(fs.readFileSync(path.join(dir, PROFILE_FILE), 'utf8'))
        })

        it('寫出 <帳本夾>/profile.json:key = 內容之鍵;內容 = computeProfile(暖機 = K 線檔之帳本起點前之列;設計段 = designOf)經 JSON(無值為 null);回傳摘要;重建同 key', () => {
            assert.equal(res.file, path.join(dir, PROFILE_FILE))
            assert.match(res.key, /^[0-9a-f]{16}$/)
            assert.equal(raw0.key, res.key)
            assert.equal(profileKeyOfBody(raw0), raw0.key)
            assert.equal(raw0.ledgerKey, 'synth9')
            assert.equal(raw0.n, 60)
            assert.deepEqual(raw0.design, { long: { fromBar: 0, endBar: 738 }, short: { fromBar: 0, endBar: 1200 } })
            assert.deepEqual(raw0.warmup, { bars: 1200, from: '2021-12-13T00:00:00', compared: 6000, file: 'ohlc/SYN.json' })
            assert.deepEqual(raw0.settings, { K: [3, 4], seed: 8, nSamples: 2, sampleSize: 16, minN: 3 })
            let w = warmupOf(L, 1200)
            let body = computeProfile(L, { warm: w.close, warmInfo: w, design: designOf(st, L.meta), settings: profileSettingsOf(st.profile) })
            assert.deepEqual(raw0.cols, JSON.parse(JSON.stringify(body.cols)))
            assert.deepEqual(raw0.phi, JSON.parse(JSON.stringify(body.phi)))
            assert(raw0.cols.nIn.some((v) => v >= 3) && raw0.phi[0].labels.some((v) => v >= 3) && raw0.phi[0].labels.some((v) => v >= 0 && v < 3), '合成資料: 兩側皆有合格者')
            assert.equal(typeof raw0.builtAt, 'string')
            assert.deepEqual(Object.keys(res), ['file', 'key', 'n', 'warmup', 'sides', 'nFacSet', 'phi', 'buildSec'])
            assert.deepEqual(res.phi.map((p) => p.K), [3, 4])
            let lines = []
            let again = buildProfile({ ledgerDir: dir, settings: st, log: (x) => lines.push(x) })
            assert.equal(again.key, res.key, '決定性: 重建同 key')
            //建置紀錄一行(隻數、兩側之設計段、暖機根數)與回傳摘要之各欄
            assert.deepEqual(lines, ['側寫: 策略 60 隻、設計段 做多 [0, 738) 做空 [0, 1200)、暖機 1200 根'])
            assert.deepEqual([again.n, again.nFacSet, again.warmup, again.sides], [60, raw0.nFacSet, raw0.warmup, JSON.parse(JSON.stringify(raw0.sides))])
            assert.deepEqual(again.phi, raw0.phi.map((p) => ({ K: p.K, long: { nItems: p.long.nItems, cost: p.long.cost }, short: { nItems: p.short.nItems, cost: p.short.cost } })))
            assert.deepEqual(fs.readdirSync(dir).filter((f) => /profile/.test(f)), [PROFILE_FILE], '不留暫存檔')
        })

        it('loadProfile:無檔 ⇒ null;有檔 ⇒ 凍結之側寫物件(isProfile)、各欄為定型陣列(null ⇒ NaN)、K 與 nPhi(= 2K)', () => {
            let p = loadProfile(dir, L)
            assert(isProfile(p) && Object.isFrozen(p) && Object.isFrozen(p.cols))
            assert(!isProfile({ ...p }), '複製之物件不是側寫物件')
            assert.equal(p.key, res.key)
            assert.deepEqual(Array.from(p.cols.nIn), raw0.cols.nIn)
            assert(p.cols.tau14 instanceof Float64Array && p.cols.decile instanceof Int8Array && p.facSet instanceof Int32Array && p.phi[1] instanceof Int32Array)
            sameArr(Array.from(p.cols.tau14), raw0.cols.tau14.map((v) => (v === null ? NaN : v)), 'tau14')
            assert.deepEqual(p.K, [3, 4])
            assert.deepEqual(p.nPhi, [6, 8])
            assert.deepEqual(Array.from(p.phi[1]), raw0.phi[1].labels)
            assert.equal(loadProfile(path.join(t.dir, 'fe'), L), null)
            assert.equal(profileKeyOf(path.join(t.dir, 'fe')), null)
            assert.equal(profileKeyOf(dir), res.key)
        })

        it('拒收(固定訊息):讀不到或非 JSON(read)、形狀或值域不合(shape)、帳本不符 —— 帳本鍵或策略數(stale)、內容與 key 不符(key)', () => {
            let fp = path.join(dir, PROFILE_FILE)
            let text0 = fs.readFileSync(fp, 'utf8')
            let rekey = (o) => ({ ...o, key: profileKeyOfBody(o) })
            let mut = (f) => {
                let o = JSON.parse(text0)
                f(o)
                return o
            }
            try {
                fs.writeFileSync(fp, '{bad', 'utf8')
                assert.equal(msgOf(() => loadProfile(dir, L)), PROFILE_MSG.read)
                assert.equal(msgOf(() => profileKeyOf(dir)), PROFILE_MSG.read)
                fs.writeFileSync(fp, JSON.stringify(mut((o) => {
                    o.key = 7
                })), 'utf8')
                assert.equal(profileKeyOf(dir), 'invalid')
            }
            finally {
                fs.writeFileSync(fp, text0, 'utf8')
            }
            let want = { n: 60, ledgerKey: 'synth9' }
            assert(isProfile(normProfile(JSON.parse(text0), want)))
            assert.equal(msgOf(() => normProfile(JSON.parse(text0), { n: 60, ledgerKey: 'synth8' })), PROFILE_MSG.stale)
            assert.equal(msgOf(() => normProfile(JSON.parse(text0), { n: 59, ledgerKey: 'synth9' })), PROFILE_MSG.stale)
            assert.equal(msgOf(() => loadProfile(dir, { ...L, meta: { ...L.meta, key: 'other' } })), PROFILE_MSG.stale)
            assert.equal(msgOf(() => normProfile(mut((o) => (o.key = 'XYZ')), want)), PROFILE_MSG.shape, 'key 須為 16 字之十六進位')
            let shapes = [
                (o) => (o.format = 2),
                (o) => delete o.cols.tauR2,
                (o) => (o.cols.nIn[3] = -1),
                (o) => (o.cols.nIn[3] = 1.5),
                (o) => (o.cols.decile[0] = 10),
                (o) => (o.cols.tercile[0] = 3),
                (o) => (o.cols.tau14[o.cols.tau14.findIndex((v) => v !== null)] = 1.5),
                (o) => (o.cols.tpsl[0] = 0),
                (o) => (o.cols.nIn[0] = null),
                (o) => (o.cols.facSet[0] = o.nFacSet),
                (o) => o.cols.decile.pop(),
                (o) => (o.phi[0].labels[0] = 2 * o.phi[0].K),
                (o) => (o.phi[0].labels[0] = -2),
                (o) => (o.phi[1].K = o.phi[0].K),
                (o) => (o.phi = {}),
                (o) => (o.sides = null),
                (o) => (o.ledgerKey = 9), //帳本鍵非字串、策略數非整數或為負 ⇒ shape(不是 stale)
                (o) => (o.n = 60.5),
                (o) => (o.n = -1),
                (o) => (o.cols.tercile[0] = -2),
                (o) => o.phi.push(JSON.parse(JSON.stringify(o.phi[0]))), //K 重複(群號皆在範圍內)
                (o) => (o.phi[0] = { K: 0, labels: o.phi[0].labels.map(() => -1) }),
                (o) => (o.phi[0].K += 0.5),
            ]
            shapes.forEach((f, i) => {
                assert.equal(msgOf(() => normProfile(rekey(mut(f)), want)), PROFILE_MSG.shape, `形狀 ${i}`)
            })
            assert.equal(msgOf(() => normProfile(Object.assign(new (class Raw {})(), JSON.parse(text0)), want)), PROFILE_MSG.shape, '類別實例(非一般物件)')
            //策略數 0 之側寫(各欄為空、nFacSet 0)收受
            let empty = mut((o) => {
                o.n = 0
                o.nFacSet = 0
                for (let k of Object.keys(o.cols)) {
                    o.cols[k] = []
                }
                o.phi = o.phi.map((p) => ({ ...p, labels: [] }))
            })
            assert(isProfile(normProfile(rekey(empty), { n: 0, ledgerKey: 'synth9' })))
            //內容被改而 key 未改 ⇒ key; 改 key 以外之欄(builtAt)不影響
            assert.equal(msgOf(() => normProfile(mut((o) => (o.cols.nIn[0] += 1)), want)), PROFILE_MSG.key)
            assert.equal(msgOf(() => normProfile(mut((o) => (o.sides.long.nZero += 1)), want)), PROFILE_MSG.key)
            assert(isProfile(normProfile(mut((o) => (o.builtAt = 'x')), want)))
            //值域之界線: tau 至 1 + 1e-9 收受; tpsl 之 null 收受
            assert(isProfile(normProfile(rekey(mut((o) => (o.cols.tau14[o.cols.tau14.findIndex((v) => v !== null)] = 1 + 1e-10))), want)))
            for (let m of Object.values(PROFILE_MSG)) {
                assert(!/synth9|[A-Za-z]:\\/.test(m), '訊息不帶輸入值')
            }
        })

        it('公開入口之參數檢查:loadProfile(dir, L) 與 buildProfile(arg) 之必給參數未給或無效 ⇒ 固定訊息(不帶輸入值;不回 null、不寫出);非函數之 log 視為未給', () => {
            let fe = path.join(t.dir, 'fe')
            let mDir = 'invalid dir: must be a non-empty string'
            let mNul = 'invalid dir: must be a path without a NUL character'
            let mL = 'invalid L: must be a ledger object (see loadLedger)'
            for (let v of [undefined, null, '', 5, {}, [dir], new String(dir)]) { // eslint-disable-line no-new-wrappers
                assert.equal(msgOf(() => loadProfile(v, L)), mDir, `dir ${typeof v}`)
            }
            assert.equal(msgOf(() => loadProfile(`${dir}\0x`, L)), mNul)
            //L 未給或非物件: 有無側寫檔皆拒(無檔者原回 null, 有檔者原以 TypeError 結束)
            for (let d of [dir, fe]) {
                for (let v of [undefined, null, 0, 'L', []]) {
                    assert.equal(msgOf(() => loadProfile(d, v)), mL, `L ${String(v)}`)
                }
            }
            //帳本無 meta 者: 無檔 ⇒ null(不變); 有檔 ⇒ 帳本不符
            assert.equal(loadProfile(fe, { n: 1 }), null)
            assert.equal(msgOf(() => loadProfile(dir, { n: 60 })), PROFILE_MSG.stale)
            let fp = path.join(dir, PROFILE_FILE)
            let before0 = fs.readFileSync(fp, 'utf8')
            for (let v of [undefined, null, 5, 'x', []]) {
                assert.equal(msgOf(() => buildProfile(v)), 'invalid arg: must be an object', `arg ${String(v)}`)
            }
            for (let v of [undefined, null, '', 5]) {
                assert.equal(msgOf(() => buildProfile({ ledgerDir: v, settings: st })), 'invalid ledgerDir: must be a non-empty string')
            }
            assert.equal(msgOf(() => buildProfile({ ledgerDir: `${dir}\0x`, settings: st })), 'invalid ledgerDir: must be a path without a NUL character')
            for (let v of [undefined, null, 5, 'x', []]) {
                assert.equal(msgOf(() => buildProfile({ ledgerDir: dir, settings: v })), 'invalid settings: must be an object', `settings ${String(v)}`)
            }
            assert.equal(fs.readFileSync(fp, 'utf8'), before0, '無效輸入不寫出')
            assert.equal(buildProfile({ ledgerDir: dir, settings: st, log: 'x' }).key, res.key, '非函數之 log 視為未給')
            let lines = []
            buildProfile({ ledgerDir: dir, settings: st, log: (s) => lines.push(s) })
            assert.equal(lines.length, 1)
        })

        it('不寫出之情形:設定不合、帳本未涵蓋訓練期終點、K 線檔與帳本不合(原檔不動)', () => {
            let fp = path.join(dir, PROFILE_FILE)
            let before0 = fs.readFileSync(fp, 'utf8')
            assert.equal(msgOf(() => buildProfile({ ledgerDir: dir, settings: { ...st, profile: { K: [1] } } })), 'invalid profile.K: must be a non-empty array of distinct integers from 2 to 1000')
            assert.equal(msgOf(() => buildProfile({ ledgerDir: dir, settings: { ...st, eval: { fitEnd: { short: '2022-11-01T03:00:00' } } } })), 'invalid eval.fitEnd.short: must be a time on the bar grid of the ledger (the open time of a bar, in the same string format as the K lines)')
            assert.equal(fs.readFileSync(fp, 'utf8'), before0)
            let short = path.join(t.dir, 'bl_short')
            writeSynthLedger(short, { n: 20, nBars: 2400, seed: 9, cut: 1000 })
            assert.equal(msgOf(() => buildProfile({ ledgerDir: short, settings: st })), 'invalid ledger: must cover the end of the training period (periods.train.end)')
            assert(!fs.existsSync(path.join(short, PROFILE_FILE)))
            let lib = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8')).libraryRoot
            let kf = path.join(lib, 'ohlc', 'SYN.json')
            let k0 = fs.readFileSync(kf, 'utf8')
            try {
                let rs = JSON.parse(k0)
                rs[1200 + 77].Close += 0.5
                fs.writeFileSync(kf, JSON.stringify(rs), 'utf8')
                assert.equal(msgOf(() => buildProfile({ ledgerDir: dir, settings: st })), 'invalid K-line file: must match the ledger (px.f64) on the overlapping bars (rebuild the ledger or check source.keyOhlc)')
                assert.equal(fs.readFileSync(fp, 'utf8'), before0)
            }
            finally {
                fs.writeFileSync(kf, k0, 'utf8')
            }
        })

        it('評估器之指紋(evaluatorFpOf):帳本夾無 profile.json ⇒ 與其無關;有 ⇒ 併入其 key(key 改變 ⇒ 指紋改變、移除 ⇒ 回到原值);非 JSON ⇒ 拋 invalid evaluator fingerprint …', () => {
            let d = path.join(t.dir, 'fp')
            writeSynthLedger(d, { n: 12, nBars: 600, seed: 2 })
            let s = { eval: { ledgerDir: d, seed: 1 }, periods: st.periods }
            let fp0 = FK.evaluatorFpOf(s)
            fs.writeFileSync(path.join(d, 'other.json'), '{}', 'utf8')
            assert.equal(FK.evaluatorFpOf(s), fp0, '夾內之其他檔不影響')
            let fpP = path.join(d, PROFILE_FILE)
            fs.writeFileSync(fpP, JSON.stringify({ key: 'aaaaaaaaaaaaaaaa' }), 'utf8')
            let fpA = FK.evaluatorFpOf(s)
            assert.notEqual(fpA, fp0, '有側寫 ⇒ 指紋改變')
            fs.writeFileSync(fpP, JSON.stringify({ key: 'bbbbbbbbbbbbbbbb', other: 1 }), 'utf8')
            let fpB = FK.evaluatorFpOf(s)
            assert(fpB !== fpA && fpB !== fp0, 'key 改變 ⇒ 指紋改變')
            fs.writeFileSync(fpP, JSON.stringify({ key: 'bbbbbbbbbbbbbbbb', other: 2 }), 'utf8')
            assert.equal(FK.evaluatorFpOf(s), fpB, '只依 key(內容之核對由評估時之 loadProfile 為之)')
            fs.writeFileSync(fpP, JSON.stringify({ key: 5 }), 'utf8')
            assert(![fp0, fpA, fpB].includes(FK.evaluatorFpOf(s)), 'key 非字串 ⇒ 記 invalid(指紋改變)')
            fs.writeFileSync(fpP, 'nope', 'utf8')
            assert.equal(msgOf(() => FK.evaluatorFpOf(s)), 'invalid evaluator fingerprint: must read the key of the strategy profile (profile.json)')
            fs.rmSync(fpP)
            assert.equal(FK.evaluatorFpOf(s), fp0, '移除 ⇒ 回到原值')
        })

        it('評估環境之鍵(envKey;節點 id):無 profile.json ⇒ 帳本鍵|eval<版本>(不變);有 ⇒ 另接 |prof<key>(節點 id 隨之改變);非 JSON ⇒ 組裝專案即拒(固定訊息)', () => {
            let { root, P, st: s } = makeSynthProject(t.dir, 'env', { init: false })
            assert.equal(P.envKey, `synth7|eval${EVAL_VERSION}`)
            let fpP = path.join(root, 'ledger', 'eval', PROFILE_FILE)
            fs.writeFileSync(fpP, JSON.stringify({ key: 'cccccccccccccccc' }), 'utf8')
            let mk = () => makeProject(s, { dispatch: async () => ({ ok: false, error: 'seed' }), gate: null, catalogFile: path.join(root, 'seed_catalog.json') })
            let P2 = mk()
            assert.equal(P2.envKey, `synth7|eval${EVAL_VERSION}|profcccccccccccccccc`)
            let spec = { arms: ['A01_nt'] }
            assert.notEqual(P2.idOf(spec), P.idOf(spec))
            //帳本開啟基礎單位者: 研究用本金在前、側寫之鍵在後
            let fpM = path.join(root, 'ledger', 'eval', 'meta.json')
            let meta0 = fs.readFileSync(fpM, 'utf8')
            fs.writeFileSync(fpM, JSON.stringify({ ...JSON.parse(meta0), unit: { rule: { stepSize: 0.001, minQty: 0.001, minNotional: 20 }, buffer: 0.1, uIni: 10000 } }), 'utf8')
            assert.equal(mk().envKey, `synth7|eval${EVAL_VERSION}|uIni10000|profcccccccccccccccc`)
            fs.writeFileSync(fpM, meta0, 'utf8')
            fs.writeFileSync(fpP, '[', 'utf8')
            assert.equal(msgOf(mk), PROFILE_MSG.read)
            fs.rmSync(fpP)
            assert.equal(mk().idOf(spec), P.idOf(spec), '移除 ⇒ 節點 id 回到原值')
        })
    })
})
