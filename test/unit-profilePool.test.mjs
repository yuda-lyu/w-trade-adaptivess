import assert from 'assert/strict'
import fs from 'fs'
import { fileURLToPath } from 'url'
import wsShrinkMean from 'w-statistic/src/shrinkMean.mjs'
import wsPoolByGroup from 'w-statistic/src/poolByGroup.mjs'
import { shrinkMean, poolByGroup, familyScore } from '../src/profile/profilePool.mjs'
import W from '../src/WTradeAdaptivess.mjs'


//群之匯集之純函數(規則 R-EV-61): shrinkMean、poolByGroup、familyScore —— 值依規則之文字逐一手算; 不合者拋固定訊息(不帶輸入值);
//  計算委由 w-statistic(shrinkMean、poolByGroup、arrAverage; 函數歸屬之規範〈統計函數歸 w-statistic、使用端不另寫一份〉), 本檔只守本套件之輸入口徑與回傳型別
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
        assert(Object.is(a[i], b[i]), `${what}[${i}]: ${a[i]} ≠ ${b[i]}`)
    }
}

describe('群之匯集之純函數(規則 R-EV-61)', function () {
    it('shrinkMean:sum ÷ (cnt + c)(c = opt.c,預設 5;分母為 0 者 0);收陣列與定型陣列;不合者拋固定訊息', () => {
        let sum = [10, -3, 0.5, 7, 0]
        let cnt = [5, 1, 0, 2, 0]
        sameArr(shrinkMean(sum, cnt), Float64Array.from([10 / 10, -3 / 6, 0.5 / 5, 7 / 7, 0]), 'c 預設 5')
        sameArr(shrinkMean(Float64Array.from(sum), Int32Array.from(cnt), { c: 2 }), Float64Array.from([10 / 7, -3 / 3, 0.5 / 2, 7 / 4, 0]), 'c = 2')
        sameArr(shrinkMean([4, 1], [0, 2], { c: 0 }), Float64Array.from([0, 0.5]), 'c = 0、單數 0 ⇒ 0')
        sameArr(shrinkMean(sum, cnt, {}), shrinkMean(sum, cnt), 'opt 為空物件 ⇒ 預設 5')
        assert(shrinkMean([], []) instanceof Float64Array)
        assert.equal(msgOf(() => shrinkMean([1], [1, 2])), 'invalid cnt: must be an array with the same length as sum')
        assert.equal(msgOf(() => shrinkMean('ab', [1, 2])), 'invalid sum: must be an array')
        assert.equal(msgOf(() => shrinkMean([1, 2], 'ab')), 'invalid cnt: must be an array')
        assert.equal(msgOf(() => shrinkMean([1], [-1])), 'invalid cnt[0]: must be a non-negative number')
        assert.equal(msgOf(() => shrinkMean([1, NaN], [1, 1])), 'invalid sum[1]: must be a valid number')
        for (let c of [-1, NaN, Infinity, '-0.5', 'abc', true]) {
            assert.equal(msgOf(() => shrinkMean([1], [1], { c })), 'invalid opt.c: must be a non-negative number')
        }
        //舊之位置寫法(第三個參數給數字等)⇒ 拋錯, 不靜默改用預設(w-statistic 1.0.104 之 opt 須為一般物件)
        for (let opt of [2, 0, '2', true, [3]]) {
            assert.equal(msgOf(() => shrinkMean([1], [1], opt)), 'invalid opt: must be a readable object')
        }
    })

    it('poolByGroup:群 g 之分數 = 群內 sum 之合計 ÷ (cnt 之合計 + c),給該群之每個成員;未分群(-1)⇒ NaN;不合者拋固定訊息', () => {
        let sum = [10, 2, -3, 4, 6, 1]
        let cnt = [5, 1, 1, 3, 2, 4]
        let lab = [0, 0, -1, 2, 2, 1]
        let g0 = 12 / (6 + 5)
        let g1 = 1 / (4 + 5)
        let g2 = 10 / (5 + 5)
        sameArr(poolByGroup(sum, cnt, lab, 3), Float64Array.from([g0, g0, NaN, g2, g2, g1]), 'c 預設 5')
        sameArr(poolByGroup(Int8Array.from(sum), Uint8Array.from(cnt), Int32Array.from(lab), 4, { c: 1 }), Float64Array.from([12 / 7, 12 / 7, NaN, 10 / 6, 10 / 6, 1 / 5]), 'c = 1;K 大於實際之群數亦可')
        //與逐策略之 shrinkMean 不同(群內合計; 鑑別)
        assert.notEqual(poolByGroup(sum, cnt, lab, 3)[0], shrinkMean(sum, cnt)[0])
        assert.equal(msgOf(() => poolByGroup(sum, cnt, lab.slice(1), 3)), 'invalid labels: must be an array with the same length as sum')
        assert.equal(msgOf(() => poolByGroup(sum, cnt.slice(1), lab, 3)), 'invalid cnt: must be an array with the same length as sum')
        assert.equal(msgOf(() => poolByGroup(sum, cnt, 'ab', 3)), 'invalid labels: must be an array')
        for (let K of [0, -1, 1.5, '1.5', null, undefined, true]) {
            assert.equal(msgOf(() => poolByGroup(sum, cnt, lab, K)), 'invalid K: must be a positive integer')
        }
        for (let [bad, i] of [[[0, 0, -2, 2, 2, 1], 2], [[0, 0, -1, 3, 2, 1], 3], [[0, 0.5, -1, 2, 2, 1], 1], [[0, 0, -1, 2, null, 1], 4]]) {
            assert.equal(msgOf(() => poolByGroup(sum, cnt, bad, 3)), `invalid labels[${i}]: must be an integer from -1 to K - 1`)
        }
        assert.equal(msgOf(() => poolByGroup(sum, [5, 1, 1, 3, 2, -4], lab, 3)), 'invalid cnt[5]: must be a non-negative number')
        assert.equal(msgOf(() => poolByGroup(sum, cnt, lab, 3, { c: -0.1 })), 'invalid opt.c: must be a non-negative number')
        assert.equal(msgOf(() => poolByGroup(sum, cnt, lab, 3, 1)), 'invalid opt: must be a readable object', '舊之位置寫法')
    })

    it('familyScore:F_f = 含因子 f 之策略之 sum 合計 ÷ (cnt 合計 + c);策略之分數 = 其去重之因子之 F_f 之平均;無因子 ⇒ NaN;不合者拋固定訊息', () => {
        //策略 0: 因子 {0, 1}; 策略 1: {1}(重複列兩次); 策略 2: 無; 策略 3: {2, 0}
        let sum = [10, 2, 9, -4]
        let cnt = [5, 1, 3, 2]
        let keyOff = [0, 2, 4, 4, 6]
        let keyIdx = [0, 1, 1, 1, 2, 0]
        let F0 = (10 - 4) / (5 + 2 + 5)
        let F1 = (10 + 2) / (5 + 1 + 5)
        let F2 = -4 / (2 + 5)
        sameArr(familyScore(sum, cnt, keyOff, keyIdx), Float64Array.from([(F0 + F1) / 2, F1, NaN, (F2 + F0) / 2]), 'c 預設 5')
        //策略 1 之重複因子只算一次: 若算兩次, F1 之合計為 10 + 2 + 2
        let F1c0 = 12 / 6
        sameArr(familyScore(Float32Array.from(sum), cnt, Uint32Array.from(keyOff), Uint16Array.from(keyIdx), { c: 0 }), Float64Array.from([((6 / 7) + F1c0) / 2, F1c0, NaN, ((-4 / 2) + 6 / 7) / 2]), 'c = 0')
        assert.equal(msgOf(() => familyScore(sum, cnt.slice(1), keyOff, keyIdx)), 'invalid cnt: must be an array with the same length as sum')
        assert.equal(msgOf(() => familyScore(sum, cnt, [0, 2, 4, 4], keyIdx)), 'invalid keyOff: must be an array with a length of sum.length + 1')
        assert.equal(msgOf(() => familyScore(sum, cnt, [0, 2, 4, 4, 6, 6], keyIdx)), 'invalid keyOff: must be an array with a length of sum.length + 1')
        assert.equal(msgOf(() => familyScore(sum, cnt, 'x', keyIdx)), 'invalid keyOff: must be an array')
        assert.equal(msgOf(() => familyScore(sum, cnt, [1, 2, 4, 4, 6], keyIdx)), 'invalid keyOff[0]: must be 0')
        assert.equal(msgOf(() => familyScore(sum, cnt, [0, 2, 1, 4, 6], keyIdx)), 'invalid keyOff[2]: must be an integer not less than keyOff[1]')
        assert.equal(msgOf(() => familyScore(sum, cnt, [0, 2, 2.5, 4, 6], keyIdx)), 'invalid keyOff[2]: must be an integer not less than keyOff[1]')
        assert.equal(msgOf(() => familyScore(sum, cnt, keyOff, keyIdx.slice(0, 5))), 'invalid keyIdx: must be an array with a length of at least keyOff[sum.length]')
        assert.equal(msgOf(() => familyScore(sum, cnt, keyOff, 'x')), 'invalid keyIdx: must be an array')
        assert.equal(msgOf(() => familyScore(sum, cnt, keyOff, [0, 1, 1, -1, 2, 0])), 'invalid keyIdx[3]: must be a non-negative integer')
        assert.equal(msgOf(() => familyScore(sum, cnt, keyOff, keyIdx, { c: NaN })), 'invalid opt.c: must be a non-negative number')
        assert.equal(msgOf(() => familyScore(sum, cnt, keyOff, keyIdx, 0)), 'invalid opt: must be a readable object', '舊之位置寫法')
        //無任何因子之策略(列數 0)亦檢 opt
        assert.equal(msgOf(() => familyScore([1], [1], [0, 0], [], { c: -1 })), 'invalid opt.c: must be a non-negative number')
        //keyIdx 只讀所用之前 keyOff[n] 個元素(其後多餘之元素不讀、不檢)
        sameArr(familyScore(sum, cnt, keyOff, [...keyIdx, -7, 'x']), familyScore(sum, cnt, keyOff, keyIdx), 'keyIdx 末尾多餘之元素不檢')
    })

    it('輸入之口徑(規範〈輸入參數之檢測機制〉):數字字串收下並轉為數值(K7、K4)、opt 與 opt.c 之 undefined / null 取預設 5(與 w-statistic 同)、非有效之元素拋錯(帶索引)、訊息一次只點名一個參數且不帶輸入值、讀不到之輸入為固定訊息、各元素只讀一次', () => {
        let sum = [10, -3, 0.5, 7]
        let cnt = [5, 1, 0, 2]
        let lab = [0, 1, -1, 1]
        let keyOff = [0, 2, 3, 3, 4]
        let keyIdx = [0, 1, 1, 2]
        let msgs = []
        let m = (fn) => {
            let t = msgOf(fn)
            msgs.push(t)
            return t
        }
        //數字字串(含頭尾空白、科學記號)與數值同結果
        let sS = ['10', ' -3 ', '5e-1', '7']
        let cS = ['5', '1', '0', ' 2']
        sameArr(shrinkMean(sS, cS, { c: '2' }), shrinkMean(sum, cnt, { c: 2 }), 'shrinkMean 數字字串')
        sameArr(poolByGroup(sS, cS, ['0', '1', '-1', '1'], '2', { c: '1' }), poolByGroup(sum, cnt, lab, 2, { c: 1 }), 'poolByGroup 數字字串')
        sameArr(familyScore(sS, cS, ['0', '2', '3', '3', '4'], ['0', '1', '1', '2'], { c: '4' }), familyScore(sum, cnt, keyOff, keyIdx, { c: 4 }), 'familyScore 數字字串')
        //opt 之 undefined、null 與 opt.c 之 undefined、null 皆取預設 5(與 w-statistic 同);鑑別:預設與 c = 0 之結果不同
        for (let opt of [undefined, null, { c: null }, { c: undefined }]) {
            let tag = JSON.stringify(opt) ?? 'undefined'
            sameArr(shrinkMean(sum, cnt, opt), shrinkMean(sum, cnt, { c: 5 }), `shrinkMean opt ${tag}`)
            sameArr(poolByGroup(sum, cnt, lab, 2, opt), poolByGroup(sum, cnt, lab, 2, { c: 5 }), `poolByGroup opt ${tag}`)
            sameArr(familyScore(sum, cnt, keyOff, keyIdx, opt), familyScore(sum, cnt, keyOff, keyIdx, { c: 5 }), `familyScore opt ${tag}`)
        }
        sameArr(shrinkMean(sum, cnt, { c: null }), Float64Array.from(wsShrinkMean(sum, cnt, { c: null })), 'shrinkMean opt.c null 同 w-statistic')
        assert.equal(shrinkMean(sum, cnt, { c: null })[0], 10 / 10, 'opt.c null ⇒ 預設 5')
        assert.equal(shrinkMean(sum, cnt, { c: 0 })[0], 10 / 5, 'c = 0(鑑別:與預設不同)')
        //非有效之元素(標記字串、空字串、null、undefined、布林、NaN、Infinity、BigInt、物件、陣列)拋錯,帶索引;訊息不帶值(SECRET 之字樣不出現)
        for (let bad of ['-', 'NP', '', null, undefined, true, NaN, Infinity, 1n, {}, [1], 'SECRET-41']) {
            assert.equal(m(() => shrinkMean([1, bad], [1, 1])), 'invalid sum[1]: must be a valid number')
            assert.equal(m(() => shrinkMean([1, 1], [1, bad])), 'invalid cnt[1]: must be a non-negative number')
            assert.equal(m(() => poolByGroup([1, 1], [1, 1], [0, bad], 1)), 'invalid labels[1]: must be an integer from -1 to K - 1')
            assert.equal(m(() => familyScore([1], [1], [0, bad], [0])), 'invalid keyOff[1]: must be an integer not less than keyOff[0]')
            assert.equal(m(() => familyScore([1], [1], [0, 1], [bad])), 'invalid keyIdx[0]: must be a non-negative integer')
        }
        assert.equal(m(() => poolByGroup([1], [1], [0], 'SECRET-41')), 'invalid K: must be a positive integer')
        assert.equal(m(() => shrinkMean([1], [1], { c: 'SECRET-41' })), 'invalid opt.c: must be a non-negative number')
        assert.equal(m(() => shrinkMean([1], [1], 'SECRET-41')), 'invalid opt: must be a readable object')
        //讀不到之輸入(已撤銷之 Proxy、讀長度或元素拋錯、長度非安全整數)⇒ 固定訊息
        let rv = Proxy.revocable([1], {})
        rv.revoke()
        let thrower = (key) => new Proxy([1, 2], {
            get: (t, p) => {
                if (p === key) {
                    throw new Error('SECRET-41')
                }
                return t[p]
            },
        })
        let hugeLen = new Proxy([1], { get: (t, p) => (p === 'length' ? 2 ** 60 : t[p]) })
        assert.equal(m(() => shrinkMean(rv.proxy, [1])), 'invalid sum: must be a readable array')
        assert.equal(m(() => shrinkMean(thrower('length'), [1, 1])), 'invalid sum: must be a readable array')
        assert.equal(m(() => shrinkMean(hugeLen, [1])), 'invalid sum: must be a readable array')
        assert.equal(m(() => shrinkMean([1, 1], thrower('1'))), 'invalid cnt[1]: must be a readable value')
        //一次只點名一個參數、形如 invalid <名稱>: must be <描述>;不帶值
        assert(msgs.length >= 60, `案數 ${msgs.length}`)
        for (let t of msgs) {
            assert.match(t, /^invalid [A-Za-z]+(\.[A-Za-z]+)?(\[\d+\])?: must be [^/]+$/, t)
            assert(!t.includes('SECRET'), t)
        }
        //各元素只讀一次(V11)
        let reads = 0
        let once = new Proxy([3, 4], {
            get: (t, p) => {
                if (p === '0' || p === '1') {
                    reads++
                }
                return t[p]
            },
        })
        shrinkMean(once, [1, 1])
        assert.equal(reads, 2, '各元素只讀一次')
    })

    it('計算委由 w-statistic(函數歸屬之規範):shrinkMean / poolByGroup 之值與 w-statistic 之同名函數逐位相同(陣列與定型陣列);familyScore = 各(策略, 去重之因子名)列以因子名為群之 w-statistic poolByGroup 再取 arrAverage;本檔不另寫收縮平均之算式;聚合入口匯出三者', async () => {
        let r = (() => {
            let a = 12345
            return () => {
                a = (Math.imul(a, 1664525) + 1013904223) >>> 0
                return a / 4294967296
            }
        })()
        let n = 23
        //合計取整數(群內之合計不論補償式與否皆恰為整數 ⇒ 另寫之 familyScore 可逐位比對)
        let sum = Array.from({ length: n }, () => Math.round((r() - 0.4) * 1000))
        let cnt = Array.from({ length: n }, () => Math.floor(r() * 9))
        let lab = Array.from({ length: n }, (_, s) => (s % 7 === 3 ? -1 : s % 5))
        let keyOff = [0]
        let keyIdx = []
        for (let s = 0; s < n; s++) {
            let k = s % 4
            for (let j = 0; j < k; j++) {
                keyIdx.push((s * 3 + j * 5) % 9)
            }
            keyOff.push(keyIdx.length)
        }
        for (let c of [undefined, 0, 3]) {
            let opt = c === undefined ? undefined : { c }
            sameArr(shrinkMean(sum, cnt, opt), Float64Array.from(wsShrinkMean(sum, cnt, opt)), `shrinkMean c ${c}`)
            sameArr(shrinkMean(Float64Array.from(sum), Int32Array.from(cnt), opt), Float64Array.from(wsShrinkMean(sum, cnt, opt)), `shrinkMean(定型陣列) c ${c}`)
            sameArr(poolByGroup(sum, cnt, lab, 5, opt), Float64Array.from(wsPoolByGroup(sum, cnt, lab, 5, opt)), `poolByGroup c ${c}`)
            sameArr(poolByGroup(Float64Array.from(sum), Uint8Array.from(cnt), Int8Array.from(lab), 7, opt), Float64Array.from(wsPoolByGroup(sum, cnt, lab, 7, opt)), `poolByGroup(定型陣列) c ${c}`)
        }
        //鑑別前提: c 之值確實改變結果(否則上列之比對驗不到 opt 有無轉交)
        assert.notEqual(shrinkMean(sum, cnt, { c: 0 }).join(), shrinkMean(sum, cnt, { c: 3 }).join(), '鑑別前提: c 改變結果')
        //familyScore: 依規則之文字另寫(逐因子名之合計與單數之合計 → 收縮平均; 策略之分數 = 其去重之因子名之 F_f 之平均, 依因子名首次出現之次序相加)
        let famOf = (c) => {
            let sets = Array.from({ length: n }, (_, s) => [...new Set(keyIdx.slice(keyOff[s], keyOff[s + 1]))])
            let byF = new Map()
            sets.forEach((st, s) => st.forEach((f) => {
                let g = byF.get(f) || { s: 0, k: 0 }
                g.s += sum[s]
                g.k += cnt[s]
                byF.set(f, g)
            }))
            let F = new Map([...byF].map(([f, g]) => [f, g.k + c > 0 ? g.s / (g.k + c) : 0]))
            return Float64Array.from(sets, (st) => (st.length ? st.reduce((a, f) => a + F.get(f), 0) / st.length : NaN))
        }
        assert(famOf(4).some((v) => Number.isNaN(v)) && famOf(4).some((v) => Number.isFinite(v) && v !== 0), '鑑別前提: 有無因子者與非 0 之分數')
        sameArr(familyScore(sum, cnt, keyOff, keyIdx, { c: 4 }), famOf(4), 'familyScore c 4')
        sameArr(familyScore(sum, cnt, keyOff, keyIdx), famOf(5), 'familyScore c 預設 5')
        //本檔不另寫收縮平均之算式(只組裝與檢查輸入; 規範〈函數歸屬〉§一.6): 去掉註解後之原始碼不含除式
        let src = fs.readFileSync(fileURLToPath(new URL('../src/profile/profilePool.mjs', import.meta.url)), 'utf8')
        let code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
        assert.equal(/[^/]\/[^/]/.test(code.replace(/'[^'\n]*'/g, 'S')), false, 'profilePool.mjs 不含除式')
        assert.equal(/import \w+ from 'w-statistic\/src\/(shrinkMean|poolByGroup)\.mjs'/.test(src), true, '匯入 w-statistic')
        assert.equal(W.shrinkMean, shrinkMean)
        assert.equal(W.poolByGroup, poolByGroup)
        assert.equal(W.familyScore, familyScore)
    })
})
