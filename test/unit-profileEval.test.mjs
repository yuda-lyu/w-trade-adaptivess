import assert from 'assert/strict'
import path from 'path'
import { loadLedger, memberLedger, subsetLedger } from '../src/eval/ledger.mjs'
import { profileKeyOfBody, normProfile } from '../src/eval/profile.mjs'
import { makeTmp, writeSynthLedger, makeTrainEvaluator as makeEvaluator } from './tools/synthLedger.mjs'


//評估器對策略之側寫之接線: ctx.meta.profile、ctx.meta.groups(規則 R-EV-60)與擴充診斷之 api.replaceNull({ groupBy })(規則 R-EV-62)
//  側寫以合成之內容建出(各欄逐策略相異、含無值與未分群; 經 normProfile 正規化 = loadProfile 之同一路徑); 建置之正確性見 unit-profileBuild.test.mjs
//  未給 L.profile 者: ctx.meta 之鍵與次序、評估之結果皆與給了者以外之部分逐位相同(側寫不改任何正本數字)
const CFG = { warmupDays: 60, cadenceDays: 7, phases: [0, 3], horizons: [3, 7], nullDraws: 16, seed: 11 }
let OLD_META_KEYS = ['n', 'barsPerDay', 'fitEndBar', 'mode', 'tp', 'sl', 'nKeys', 'cls', 'keyOff', 'keyIdx', 'keyNames', 'keySym', 'keyTh', 'keyOr', 'seriesNames', 'ntAll', 'tie']
let PROF_KEYS = ['nIn', 'decile', 'tercile', 'tau14', 'tau7', 'tauR2', 'tpsl']
let GRP_KEYS = ['K', 'nPhi', 'phi', 'facSet', 'nFacSet']
let msgOf = (fn) => {
    try {
        fn()
    }
    catch (err) {
        return err instanceof Error ? err.message : `非 Error: ${String(err)}`
    }
    return null
}
//rawOf, 合成之側寫檔內容(策略數 n 之全庫; 各欄逐策略相異; nIn 為 0 者 tercile -1、tau 無值、未分群)
let rawOf = (mode, ledgerKey, n = mode.length) => {
    let side = (s) => (mode[s] > 0 ? 0 : 1)
    let nIn = Array.from({ length: n }, (_, s) => (s % 11 === 0 ? 0 : 3 * s + 1))
    let cols = {
        nIn,
        decile: Array.from({ length: n }, (_, s) => (s * 7) % 10),
        tercile: nIn.map((v, s) => (v === 0 ? -1 : (s + Math.floor(s / 3)) % 3)), //合成帳本之做空 = 序號為 3 之倍數者 ⇒ 兩側皆取到 0 / 1 / 2
        tau14: nIn.map((v, s) => (v === 0 ? null : ((s * 37) % 100) / 100)),
        tau7: nIn.map((v, s) => (v === 0 ? null : ((s * 41) % 101) / 101)),
        tauR2: nIn.map((v, s) => (v === 0 ? null : ((s * 43) % 103) / 103)),
        tpsl: Array.from({ length: n }, (_, s) => (s % 9 === 4 ? null : 0.5 + s / 7)),
        facSet: Array.from({ length: n }, (_, s) => (s * 3) % 5),
    }
    let phi = [2, 3].map((K) => ({ K, labels: nIn.map((v, s) => (v === 0 ? -1 : side(s) * K + ((s * 7) % K))), long: {}, short: {} }))
    let body = { format: 1, ledgerKey, n, settings: { K: [2, 3], seed: 1, nSamples: 1, sampleSize: 3, minN: 1 }, design: { long: { fromBar: 0, endBar: 1 }, short: { fromBar: 0, endBar: 1 } }, warmup: { bars: 0, from: null, compared: 0, file: null }, sides: { long: {}, short: {} }, cols, nFacSet: 5, phi }
    return { format: 1, key: profileKeyOfBody(body), ...body }
}
let nanOf = (a) => a.map((v) => (v === null ? NaN : v))
//snapOf, ctx.meta 之側寫與群之全部值(NaN 以字串保留)
let snapOf = (mt) => JSON.stringify([
    PROF_KEYS.map((k) => Array.from(mt.profile[k]).map(String)),
    mt.groups.K, mt.groups.nPhi, mt.groups.phi.map((a) => Array.from(a)), Array.from(mt.groups.facSet), mt.groups.nFacSet,
])
//spoil, 改寫每一個定型陣列欄之第 1 格(原值皆非 5)
let spoil = (mt) => {
    for (let a of [...PROF_KEYS.map((k) => mt.profile[k]), ...mt.groups.phi, mt.groups.facSet]) {
        assert(a[1] !== 5, '鑑別前提: 改寫之值與原值不同')
        a[1] = 5
    }
}
let sameArr = (a, b, what) => {
    assert.equal(a.length, b.length, `${what}: 長度`)
    for (let i = 0; i < a.length; i++) {
        assert(Object.is(a[i], b[i]), `${what}[${i}]: ${a[i]} ≠ ${b[i]}`)
    }
}
//pick, 依決策序選前 8 隻(平移)
let pick = (ctx) => [1, 4, 7, 10, 13, 16, 19, 22].map((s) => (s + ctx.k) % ctx.n)
let accept = (sig, book) => book.open < 3

describe('評估器之策略之側寫:ctx.meta.profile / ctx.meta.groups(規則 R-EV-60)與 api.replaceNull({ groupBy })(規則 R-EV-62)', function () {
    this.timeout(180000)
    let t
    let L
    let raw
    let prof
    before(() => {
        t = makeTmp('profileEval')
        writeSynthLedger(path.join(t.dir, 's'), { n: 60, nBars: 2400, seed: 5 })
        L = loadLedger(path.join(t.dir, 's'))
        raw = rawOf(L.mode, L.meta.key)
        prof = normProfile(JSON.parse(JSON.stringify(raw)), { n: L.n, ledgerKey: L.meta.key })
    })
    after(() => {
        t.cleanup()
    })
    let withProf = (Lx, p = prof) => {
        Lx.profile = p
        return Lx
    }
    let fresh = () => loadLedger(path.join(t.dir, 's'))

    it('有側寫:ctx.meta 末尾多 profile、groups 兩鍵(鍵與次序 = ev.meta);各欄之值 = 側寫檔之值(無值為 NaN)、型別為定型陣列;凍結;每次 runPick(各相位)一份複本(改了不影響其後之相位與 ev.meta);擴充診斷之 api.meta 亦同', () => {
        let ev = makeEvaluator(withProf(fresh()), CFG)
        let seen = []
        let metas = new Set() //每次 runPick(各相位)一份 ctx.meta(同一相位之各決策共用該份)
        let m = ev.evalPolicy((ctx) => {
            let mt = ctx.meta
            let isNew = !metas.has(mt)
            if (isNew) {
                metas.add(mt)
                seen.push({ keys: Object.keys(mt), snap: snapOf(mt), frozen: Object.isFrozen(mt.profile) && Object.isFrozen(mt.groups) && Object.isFrozen(mt.groups.phi) && Object.isFrozen(mt.groups.K) && Object.isFrozen(mt.groups.nPhi) })
            }
            if (isNew && metas.size === 1) {
                assert.deepEqual(Object.keys(mt.profile), PROF_KEYS)
                assert.deepEqual(Object.keys(mt.groups), GRP_KEYS)
                assert.deepEqual(Array.from(mt.profile.nIn), raw.cols.nIn)
                assert.deepEqual(Array.from(mt.profile.decile), raw.cols.decile)
                assert.deepEqual(Array.from(mt.profile.tercile), raw.cols.tercile)
                for (let k of ['tau14', 'tau7', 'tauR2', 'tpsl']) {
                    sameArr(Array.from(mt.profile[k]), nanOf(raw.cols[k]), k)
                }
                assert(mt.profile.nIn instanceof Int32Array && mt.profile.decile instanceof Int8Array && mt.profile.tercile instanceof Int8Array && mt.profile.tau14 instanceof Float64Array && mt.profile.tpsl instanceof Float64Array)
                assert.deepEqual(mt.groups.K, [2, 3])
                assert.deepEqual(mt.groups.nPhi, [4, 6])
                assert.equal(mt.groups.phi.length, 2)
                assert.deepEqual(Array.from(mt.groups.phi[0]), raw.phi[0].labels)
                assert.deepEqual(Array.from(mt.groups.phi[1]), raw.phi[1].labels)
                assert(mt.groups.phi[1] instanceof Int32Array && mt.groups.facSet instanceof Int32Array)
                assert.deepEqual(Array.from(mt.groups.facSet), raw.cols.facSet)
                assert.equal(mt.groups.nFacSet, 5)
                //改複本之每一欄(下一個相位與 ev.meta 不受影響)
                spoil(mt)
                assert.throws(() => {
                    mt.profile.extra = 1
                }, TypeError, '凍結: 不得加鍵(模組為嚴格模式)')
                assert.throws(() => {
                    mt.groups.phi.push(new Int32Array(1))
                }, TypeError)
            }
            return pick(ctx)
        }, { accept })
        assert.equal(seen.length, CFG.phases.length, '各相位一份')
        assert.deepEqual(seen[0].keys, [...OLD_META_KEYS, 'profile', 'groups'])
        assert.deepEqual(Object.keys(ev.meta), seen[0].keys, 'ctx.meta 之鍵與次序 = ev.meta')
        assert(seen.every((x) => x.frozen))
        assert(seen.slice(1).every((x) => x.snap === seen[0].snap), '前一相位之改動不影響其後之相位')
        assert.equal(snapOf(ev.meta), seen[0].snap, 'ev.meta 不受影響')
        assert.equal(typeof m, 'object')
        //擴充診斷之 api.meta: 每個診斷一份(前一個診斷之改動不影響其後之診斷與 ev.meta)
        let first = (api) => {
            assert.deepEqual(Object.keys(api.meta), [...OLD_META_KEYS, 'profile', 'groups'])
            assert.equal(snapOf(api.meta), seen[0].snap)
            spoil(api.meta)
            return { text: 'ok' }
        }
        let second = (api) => {
            assert.equal(snapOf(api.meta), seen[0].snap)
            return { text: 'ok' }
        }
        let mx = ev.evalPolicy(pick, { accept, ext: [{ name: 'd1', fn: first }, { name: 'd2', fn: second }] })
        assert.equal(mx.ext.d1.error, undefined, mx.ext.d1.error)
        assert.equal(mx.ext.d2.error, undefined, mx.ext.d2.error)
        assert.equal(snapOf(ev.meta), seen[0].snap, 'ev.meta 不受影響')
    })

    it('無側寫(L.profile 未給或 null):ctx.meta 之鍵與次序不變(無兩鍵);評估之結果與有側寫者逐位相同(側寫不改任何數字)', () => {
        let evA = makeEvaluator(fresh(), CFG)
        let Ln = fresh()
        Ln.profile = null
        let evN = makeEvaluator(Ln, CFG)
        let evP = makeEvaluator(withProf(fresh()), CFG)
        let keys = null
        let ma = evA.evalPolicy((ctx) => {
            keys = keys || Object.keys(ctx.meta)
            return pick(ctx)
        }, { accept })
        assert.deepEqual(keys, OLD_META_KEYS)
        assert.deepEqual(Object.keys(evA.meta), OLD_META_KEYS)
        assert.deepEqual(Object.keys(evN.meta), OLD_META_KEYS)
        let mn = evN.evalPolicy(pick, { accept })
        let mp = evP.evalPolicy(pick, { accept })
        //ms(各段之耗時毫秒)隨執行而變, 不比; 其餘逐位相同
        let noMs = (x) => {
            let o = { ...x }
            assert(o.ms && typeof o.ms.total === 'number')
            delete o.ms
            return o
        }
        assert.deepEqual(noMs(mn), noMs(ma))
        assert.deepEqual(noMs(mp), noMs(ma), '有側寫而成品不讀它 ⇒ 結果逐位相同')
        assert(ma.null && ma.null.draws === 16, '含虛無(鑑別範圍涵蓋虛無之抽樣)')
    })

    it('半庫 / 子庫帳本:ctx.meta.profile 與 groups 依 srcIdx 取全庫側寫之值', () => {
        let Lm = memberLedger(fresh(), 0x5bd1e995, 1)
        let sel = new Uint8Array(L.n)
        for (let s = 0; s < L.n; s++) {
            sel[s] = s % 4 === 1 || s === 59 ? 1 : 0
        }
        let Ls = subsetLedger(fresh(), sel, 'test')
        for (let Lx of [Lm, Ls]) {
            assert(Lx.n < L.n && Lx.n > 5)
            let ev = makeEvaluator(withProf(Lx), CFG)
            let src = Array.from(Lx.srcIdx)
            assert(src.some((v, i) => v !== i), '鑑別前提: srcIdx 不是恆等')
            assert.deepEqual(Array.from(ev.meta.profile.nIn), src.map((s) => raw.cols.nIn[s]))
            sameArr(Array.from(ev.meta.profile.tau7), src.map((s) => nanOf(raw.cols.tau7)[s]), 'tau7')
            assert.deepEqual(Array.from(ev.meta.groups.phi[1]), src.map((s) => raw.phi[1].labels[s]))
            assert.deepEqual(Array.from(ev.meta.groups.facSet), src.map((s) => raw.cols.facSet[s]))
            let got = null
            ev.evalPolicy((ctx) => {
                got = got || Array.from(ctx.meta.profile.decile)
                return [0, 1, 2]
            }, { accept })
            assert.deepEqual(got, src.map((s) => raw.cols.decile[s]))
        }
    })

    it('L.profile 不是 loadProfile 建出之物件、或策略數對不上(全庫 n ≠ L.n;半庫之 srcIdx 超出其 n)⇒ 拒絕建評估器(固定訊息)', () => {
        let MSG = 'invalid L.profile: must be a strategy profile from loadProfile built for the full library of this ledger (its n = L.n, or above every L.srcIdx)'
        assert.equal(msgOf(() => makeEvaluator(withProf(fresh(), { ...prof }), CFG)), MSG)
        assert.equal(msgOf(() => makeEvaluator(withProf(fresh(), JSON.parse(JSON.stringify(raw))), CFG)), MSG)
        let raw59 = rawOf(Array.from(L.mode).slice(0, 59), L.meta.key)
        let p59 = normProfile(raw59, { n: 59, ledgerKey: L.meta.key })
        assert.equal(msgOf(() => makeEvaluator(withProf(fresh(), p59), CFG)), MSG)
        //半庫: srcIdx 皆 < 59 者可用(只取其值), 含 59 者拒
        let sel = new Uint8Array(L.n)
        sel[3] = 1
        sel[10] = 1
        let ok = subsetLedger(fresh(), sel, 'a')
        assert.doesNotThrow(() => makeEvaluator(withProf(ok, p59), CFG))
        sel[59] = 1
        assert.equal(msgOf(() => makeEvaluator(withProf(subsetLedger(fresh(), sel, 'b'), p59), CFG)), MSG)
    })

    it('L.profile 只讀一次(檢查之值即使用之值):以存取子逐次回不同值者,建評估器只取第一次之值', () => {
        let Lx = fresh()
        let reads = 0
        Object.defineProperty(Lx, 'profile', {
            enumerable: true,
            get: () => {
                reads++
                return reads === 1 ? prof : 'x'
            },
        })
        let ev = makeEvaluator(Lx, CFG)
        assert.equal(reads, 1)
        assert.deepEqual(Array.from(ev.meta.profile.nIn), raw.cols.nIn)
    })

    describe('擴充診斷之 api.replaceNull({ groupBy })(規則 R-EV-62)', function () {
        //expectGrp, 依側寫之分組: sideType = 側 × 4 + 型別(三分位; 無型別 3)、sideDecileType = (側 × 10 + 十分位) × 4 + 型別
        let expectGrp = (Lx, kind) => {
            let out = new Int32Array(Lx.n)
            for (let s = 0; s < Lx.n; s++) {
                let side = Lx.mode[s] > 0 ? 0 : 1
                let tt = raw.cols.tercile[s] >= 0 ? raw.cols.tercile[s] : 3
                out[s] = kind === 'sideType' ? side * 4 + tt : (side * 10 + raw.cols.decile[s]) * 4 + tt
            }
            return out
        }
        let runExt = (ev, fn) => {
            let m = ev.evalPolicy(pick, { accept, ext: [{ name: 'd', fn }] })
            assert.equal(m.ext.d.error, undefined, `擴充診斷拋錯: ${m.ext.d.error}`)
            return m
        }

        it('groupBy sideType / sideDecileType ⇒ 與以同一分組明給 grp / nGroups(8 / 80)者逐位相同(含 actDays);side、null、未給 ⇒ 與未給逐位相同;sideDecileType 與預設確有不同(鑑別前提)', () => {
            let ev = makeEvaluator(withProf(fresh()), CFG)
            runExt(ev, (api) => {
                let base = api.replaceNull({ draws: 8 })
                for (let [kind, nG] of [['sideType', 8], ['sideDecileType', 80]]) {
                    let g = expectGrp(L, kind)
                    assert(new Set(g).size >= (kind === 'sideType' ? 7 : 25), `${kind}: 組之種類`)
                    let a = api.replaceNull({ draws: 8, groupBy: kind })
                    let b = api.replaceNull({ draws: 8, grp: g, nGroups: nG })
                    assert.deepEqual(a, b, kind)
                    assert.deepEqual(api.replaceNull({ draws: 8, groupBy: kind, actDays: 30 }), api.replaceNull({ draws: 8, grp: Array.from(g), nGroups: nG, actDays: 30 }), `${kind} + actDays`)
                }
                assert.notDeepEqual(api.replaceNull({ draws: 8, groupBy: 'sideDecileType' }), base, '依側寫分組之結果與預設(依側)不同')
                assert.deepEqual(api.replaceNull({ draws: 8, groupBy: 'side' }), base)
                assert.deepEqual(api.replaceNull({ draws: 8, groupBy: null }), base)
                assert.deepEqual(api.replaceNull({ draws: 8, groupBy: undefined }), base)
                //side 與 grp 併用 = 只給 grp
                let g2 = expectGrp(L, 'sideType')
                assert.deepEqual(api.replaceNull({ draws: 8, groupBy: 'side', grp: g2, nGroups: 8 }), api.replaceNull({ draws: 8, grp: g2, nGroups: 8 }))
                return { text: 'ok' }
            })
        })

        it('半庫帳本:分組依 srcIdx 取全庫側寫之值', () => {
            let Lm = memberLedger(fresh(), 0x5bd1e995, 0)
            let src = Array.from(Lm.srcIdx)
            let ev = makeEvaluator(withProf(Lm), CFG)
            runExt(ev, (api) => {
                let g = Int32Array.from(src, (s, i) => {
                    let side = Lm.mode[i] > 0 ? 0 : 1
                    let tt = raw.cols.tercile[s] >= 0 ? raw.cols.tercile[s] : 3
                    return (side * 10 + raw.cols.decile[s]) * 4 + tt
                })
                assert.deepEqual(api.replaceNull({ draws: 8, groupBy: 'sideDecileType' }), api.replaceNull({ draws: 8, grp: g, nGroups: 80 }))
                return { text: 'ok' }
            })
        })

        it('不合者拒(固定訊息、不帶輸入值):值不在三者、非 side 而另給 grp、非 side 而無側寫;無側寫者 side 照常', () => {
            let ev = makeEvaluator(withProf(fresh()), CFG)
            let evN = makeEvaluator(fresh(), CFG)
            runExt(ev, (api) => {
                for (let v of ['x', 'SideType', 3, {}, ['sideType']]) {
                    assert.equal(msgOf(() => api.replaceNull({ draws: 8, groupBy: v })), 'invalid opt.groupBy: must be one of side, sideType, sideDecileType', JSON.stringify(v))
                }
                let g = new Array(api.n).fill(0)
                assert.equal(msgOf(() => api.replaceNull({ draws: 8, groupBy: 'sideType', grp: g, nGroups: 1 })), 'invalid opt.groupBy: must not be given together with opt.grp')
                return { text: 'ok' }
            })
            runExt(evN, (api) => {
                assert.equal(msgOf(() => api.replaceNull({ draws: 8, groupBy: 'sideDecileType' })), 'invalid opt.groupBy: requires the strategy profile (profile.json beside the ledger; node g_build.mjs --profile)')
                assert.deepEqual(api.replaceNull({ draws: 8, groupBy: 'side' }), api.replaceNull({ draws: 8 }))
                return { text: 'ok' }
            })
        })
    })
})
