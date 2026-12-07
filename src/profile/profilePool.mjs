import isenum from 'wsemi/src/isenum.mjs'
import iseint from 'wsemi/src/iseint.mjs'
import wsShrinkMean from 'w-statistic/src/shrinkMean.mjs'
import wsPoolByGroup from 'w-statistic/src/poolByGroup.mjs'
import arrAverage from 'w-statistic/src/arrAverage.mjs'


//群之匯集之輔助(規則 R-EV-61; 純函數): 收縮平均、依群匯集之收縮平均、依因子名匯集之收縮平均
//  供節點與擴充診斷自用(不預設入選; 評估器不呼叫)
//  計算委由 w-statistic(shrinkMean、poolByGroup、arrAverage; 函數歸屬之規範: 統計函數歸 w-statistic, 本套件不另寫一份);
//  本檔只加本套件之輸入口徑與回傳之型別(Float64Array); 輸入之檢測依規範〈輸入參數之檢測機制〉:
//    - 數值之元素(sum、cnt)與整數之元素(labels、keyOff、keyIdx)為有效數字類: 數字字串收下並轉為數值(K7、K4; wsemi isenum / iseint), 非有效者拋錯(w-statistic 對逐元素之缺值回 NaN 佔位, 此處先拒)
//    - K 為必給之正整數(數字字串亦可; 先於 labels 檢, 供群號之範圍)
//    - opt(收縮常數 opt.c; 依 w-statistic 1.0.104 之簽章, 不設帶預設之位置參數〔K2〕)與 labels 之長度只由 w-statistic 檢(原樣轉交; opt 未給或 opt.c 為 undefined、null 取預設 5,
//      opt 給了而非一般物件、opt.c 給了而無效者拋 w-statistic 之固定訊息), 本檔不另寫一份
//    - 訊息一律 'invalid <名稱>: must be <描述>'(一次只點名一個參數, 元素帶索引; V19), 不含傳入之值(V20); 每個元素只讀一次(V11)
//  收縮平均 = 合計 ÷ (單數 + c)(c = opt.c, 預設 5): 單數少者向 0 收縮
//  輸入之 sum / cnt 為逐策略之「某段期間之單之損益合計」與「單數」(由呼叫端自 ctx.stat 等求得); labels 用 ctx.meta.groups.phi[i](群號 0 ~ nPhi[i]-1、未分群 -1)

//fail, 固定訊息之錯誤(只含程式常數)
let fail = (name, desc) => new Error(`invalid ${name}: must be ${desc}`)

//isList, 陣列或定型陣列(不含 DataView)
let isList = (v) => Array.isArray(v) || (ArrayBuffer.isView(v) && !(v instanceof DataView))

//readList, 讀陣列或定型陣列之前 count 個元素(未給 count 者全部; 各元素只讀一次, 其後只用回傳之副本): 非陣列 ⇒ 'an array'; 判型、讀長度或讀元素拋錯 ⇒ 'a readable array' / 'a readable value'; conv(x, i) 轉換並檢測元素
let readList = (v, name, conv, count) => {
    let ok
    try {
        ok = isList(v)
    }
    catch (err) {
        throw fail(name, 'a readable array')
    }
    if (!ok) {
        throw fail(name, 'an array')
    }
    let n
    try {
        n = v.length
    }
    catch (err) {
        throw fail(name, 'a readable array')
    }
    if (!(Number.isSafeInteger(n) && n >= 0)) {
        throw fail(name, 'a readable array')
    }
    let m = count === undefined ? n : Math.min(n, count)
    let out = []
    for (let i = 0; i < m; i++) {
        let x
        try {
            x = v[i]
        }
        catch (err) {
            throw fail(`${name}[${i}]`, 'a readable value')
        }
        out.push(conv(x, i))
    }
    return { n, out }
}

//numOf, 有效數字(數字字串亦可)轉為數值; spec 同 wsemi isenum 之範圍
let numOf = (name, spec, desc) => (x, i) => {
    if (!isenum(x, spec)) {
        throw fail(`${name}[${i}]`, desc)
    }
    return Number(x)
}

//readSumCnt, sum 與 cnt: 等長; sum 之元素為有效數字、cnt 之元素為非負之有效數字
let readSumCnt = (sum, cnt) => {
    let s = readList(sum, 'sum', numOf('sum', undefined, 'a valid number'))
    let k = readList(cnt, 'cnt', numOf('cnt', { min: 0 }, 'a non-negative number'))
    if (k.n !== s.n) {
        throw fail('cnt', 'an array with the same length as sum')
    }
    return { s: s.out, k: k.out }
}

/**
 * 逐策略之收縮平均:sum[i] ÷ (cnt[i] + c)(分母為 0 者 0;計算 = w-statistic 之 shrinkMean)
 * 輸入之檢測(拋固定訊息、不帶輸入值):sum / cnt 須為陣列或定型陣列(`invalid sum: must be an array`)且等長(`invalid cnt: must be an array with the same length as sum`);
 * 元素須為有效數字(數字字串亦可;`invalid sum[i]: must be a valid number`、`invalid cnt[i]: must be a non-negative number`);
 * opt 由 w-statistic 檢:opt 未給(undefined、null)取預設,給了而非一般物件拋 `invalid opt: must be a readable object`(舊之位置寫法 `shrinkMean(sum, cnt, 2)` 即此,不靜默改用預設);
 * opt.c 未給(undefined、null)取預設 5,給了須為非負之有效數字(數字字串亦可;`invalid opt.c: must be a non-negative number`)
 *
 * @param {Array|TypedArray} sum 輸入逐策略之合計
 * @param {Array|TypedArray} cnt 輸入逐策略之單數
 * @param {Object} [opt={}] 輸入設定物件,預設{}
 * @param {Number} [opt.c=5] 輸入收縮常數,預設5
 * @returns {Float64Array} 回傳逐策略之收縮平均
 * @example
 * shrinkMean([10, -3], [5, 1]) // => Float64Array [1, -0.5]
 * shrinkMean([10, -3], [5, 1], { c: 0 }) // => Float64Array [2, -3]
 */
let shrinkMean = (sum, cnt, opt) => {
    let { s, k } = readSumCnt(sum, cnt)
    return Float64Array.from(wsShrinkMean(s, k, opt))
}

/**
 * 依群匯集之收縮平均:群 g 之分數 = 群內各策略之 sum 之合計 ÷ (cnt 之合計 + c),給該群之每個成員;群號為負者(未分群)為 NaN(計算 = w-statistic 之 poolByGroup;群內之合計為補償式加總)
 * 輸入之檢測(拋固定訊息、不帶輸入值):sum / cnt 同 shrinkMean;K 須為正整數(數字字串亦可;`invalid K: must be a positive integer`);
 * labels 須為陣列或定型陣列(`invalid labels: must be an array`),元素為 −1 ~ K − 1 之整數(數字字串亦可;`invalid labels[i]: must be an integer from -1 to K - 1`);
 * labels 之長度(`invalid labels: must be an array with the same length as sum`)與 opt 由 w-statistic 檢(opt 同 shrinkMean)
 *
 * @param {Array|TypedArray} sum 輸入逐策略之合計
 * @param {Array|TypedArray} cnt 輸入逐策略之單數
 * @param {Array|TypedArray} labels 輸入逐策略之群號(-1 = 未分群)
 * @param {Integer} K 輸入群號之個數(群號 0 ~ K-1;用 ctx.meta.groups 者給 nPhi[i])
 * @param {Object} [opt={}] 輸入設定物件,預設{}
 * @param {Number} [opt.c=5] 輸入收縮常數,預設5
 * @returns {Float64Array} 回傳逐策略之所屬群之收縮平均
 * @example
 * poolByGroup([10, 2, -3], [5, 1, 1], [0, 0, -1], 1) // => Float64Array [1.0909…, 1.0909…, NaN]
 */
let poolByGroup = (sum, cnt, labels, K, opt) => {
    let { s, k } = readSumCnt(sum, cnt)
    if (!iseint(K, { min: 1 })) {
        throw fail('K', 'a positive integer')
    }
    let nK = Number(K)
    let g = readList(labels, 'labels', (x, i) => {
        if (!iseint(x, { min: -1, max: nK - 1 })) {
            throw fail(`labels[${i}]`, 'an integer from -1 to K - 1')
        }
        return Number(x)
    })
    return Float64Array.from(wsPoolByGroup(s, k, g.out, nK, opt))
}

/**
 * 依因子名匯集之收縮平均(因子家族):對每個因子名 f,F_f = 含 f 之策略之 sum 之合計 ÷ (cnt 之合計 + c);策略之分數 = 其各因子名(去重)之 F_f 之平均;無因子者為 NaN
 * 策略 s 之因子名 = keyIdx[keyOff[s]] … keyIdx[keyOff[s + 1] − 1](即 ctx.meta.keyOff、ctx.meta.keyIdx)
 * 計算:各(策略, 去重之因子名)為一列、因子名為群號,F_f = w-statistic 之 poolByGroup;策略之平均 = w-statistic 之 arrAverage(依因子名於 keyIdx 首次出現之次序)
 * 輸入之檢測(拋固定訊息、不帶輸入值):sum / cnt 同 shrinkMean;keyOff 須為長度 = 策略數 + 1 之陣列或定型陣列(`invalid keyOff: must be an array with a length of sum.length + 1`),
 * 首元素為 0(`invalid keyOff[0]: must be 0`)、其後為不遞減之整數(`invalid keyOff[i]: must be an integer not less than keyOff[i - 1]`);
 * keyIdx 須為長度至少 keyOff 之末值之陣列或定型陣列(`invalid keyIdx: must be an array with a length of at least keyOff[sum.length]`),所用之元素(前 keyOff 之末值個)為非負整數(`invalid keyIdx[i]: must be a non-negative integer`);
 * 整數之元素收數字字串;opt 同 shrinkMean(由 w-statistic 檢)
 *
 * @param {Array|TypedArray} sum 輸入逐策略之合計
 * @param {Array|TypedArray} cnt 輸入逐策略之單數
 * @param {Array|TypedArray} keyOff 輸入逐策略之因子之起訖(長度 n + 1)
 * @param {Array|TypedArray} keyIdx 輸入因子名之序號
 * @param {Object} [opt={}] 輸入設定物件,預設{}
 * @param {Number} [opt.c=5] 輸入收縮常數,預設5
 * @returns {Float64Array} 回傳逐策略之因子家族之分數
 * @example
 * familyScore([10, 2], [5, 1], [0, 2, 3], [0, 1, 1]) // => Float64Array [(10/10 + 12/11) / 2, 12/11]
 */
let familyScore = (sum, cnt, keyOff, keyIdx, opt) => {
    let { s, k } = readSumCnt(sum, cnt)
    let n = s.length
    let prev = 0
    let ko = readList(keyOff, 'keyOff', (x, i) => {
        if (i === 0) {
            if (!iseint(x, { min: 0, max: 0 })) {
                throw fail('keyOff[0]', '0')
            }
        }
        else if (!iseint(x, { min: prev })) {
            throw fail(`keyOff[${i}]`, `an integer not less than keyOff[${i - 1}]`)
        }
        prev = Number(x)
        return prev
    }, n + 1)
    if (ko.n !== n + 1) {
        throw fail('keyOff', 'an array with a length of sum.length + 1')
    }
    let off = ko.out
    let ki = readList(keyIdx, 'keyIdx', (x, q) => {
        if (!iseint(x, { min: 0 })) {
            throw fail(`keyIdx[${q}]`, 'a non-negative integer')
        }
        return Number(x)
    }, off[n])
    if (ki.n < off[n]) {
        throw fail('keyIdx', 'an array with a length of at least keyOff[sum.length]')
    }
    let idx = ki.out
    //各(策略, 去重之因子名)為一列: 列之合計與單數 = 該策略之 sum / cnt、群號 = 因子名
    let pSum = []
    let pCnt = []
    let pLab = []
    let pOff = new Int32Array(n + 1)
    let K = 1
    for (let i = 0; i < n; i++) {
        let set = new Set()
        for (let q = off[i]; q < off[i + 1]; q++) {
            set.add(idx[q])
        }
        for (let f of set) {
            pSum.push(s[i])
            pCnt.push(k[i])
            pLab.push(f)
            K = Math.max(K, f + 1)
        }
        pOff[i + 1] = pLab.length
    }
    let F = wsPoolByGroup(pSum, pCnt, pLab, K, opt)
    let out = new Float64Array(n)
    for (let i = 0; i < n; i++) {
        out[i] = pOff[i + 1] > pOff[i] ? arrAverage(F.slice(pOff[i], pOff[i + 1])) : NaN
    }
    return out
}

export { shrinkMean, poolByGroup, familyScore }
