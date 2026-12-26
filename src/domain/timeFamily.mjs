import isPlainObj from 'wsemi/src/isPlainObj.mjs'
import signFlipMaxZ from 'w-statistic/src/signFlipMaxZ.mjs'
import { adjSideOf, adjBothOf, seriesOf, pTextOf, TIME_BLOCKS, DAYS_WEEK } from '../eval/timeStat.mjs'


//從多個成品挑最好者之校正(規則 R-EV-64; tools/timeFamily.mjs 用; 純函數, 不讀寫檔)
//  緣由: 從多個成品中挑出最好者, 其時間誤差之 p 偏小(6 個皆無內容者, 最小之 p ≤ 0.05 之機會遠高於 5%)
//  作法: 各成品之逐週超額(評估結果檔之 metrics.nullSideAct.byWeek; 隨機組先依整段期間之單數比換算, 兩側調整後相加; 與 time.both 同一口徑)放在各週之第 1 日, 成為逐日序列;
//    交給 w-statistic 之 signFlipMaxZ: 塊長 28 日、塊界每次移 7 日各算一次而取較大之 p(鄰塊可能相依, 不移動塊界者誤判率逾名目值); 同一塊之正負號用於全部成品, 以全部成品之最大統計量為對照
//  捨入殘差先歸 0: signFlipMaxZ 不把理論上為 0 而只剩捨入殘差之塊視為 0 —— 直接用 byWeek.excess(評估器由已歸零之逐日超額每 7 日一加, 界線同逐日者), 不由四欄之逐週值重算(週內互抵者之量級過小, 界線會失準)
//  族內塊數多於 14 而不能窮舉者, 各成品自己之 p(pRaw)亦以同一批抽出之正負號估計
//  限制: 塊與塊之間須獨立(相依短於 28 日)、無內容時各塊之超額對稱; 平時小賺而少數塊大賠者失效(p 偏小)
//FLIP_BLOCK, 塊長(日; 同時間統計之最長者); FLIP_STEP, 塊界之步長(日); FLIP_COUNT, 翻號次數之上限(2^塊數 ≤ 此值者窮舉, 即 14 塊以內之結果與種子無關)
let FLIP_BLOCK = TIME_BLOCKS[TIME_BLOCKS.length - 1]
let FLIP_STEP = DAYS_WEEK
let FLIP_COUNT = 16384

const ITEM_MSG = 'must be { name, byWeek } with byWeek = metrics.nullSideAct.byWeek of a full evaluation'
//weekSideOf, 一側之逐週值(null = 兩者皆無單); 四個陣列等長且為有限數者回原物件, 否則 undefined
let weekSideOf = (v, nW) => {
    if (v === null) {
        return { orders: new Array(nW).fill(0), pnl: new Array(nW).fill(0), nullOrders: new Array(nW).fill(0), nullPnl: new Array(nW).fill(0) }
    }
    let ok = isPlainObj(v) && ['orders', 'pnl', 'nullOrders', 'nullPnl'].every((k) => Array.isArray(v[k]) && v[k].length === nW && v[k].every((x) => Number.isFinite(x)))
    return ok ? v : undefined
}

/**
 * 從多個成品挑最好者之校正:各成品之逐週超額(依單數比調整、兩側相加)以 w-statistic 之 signFlipMaxZ 檢定(塊長 28 日、塊界每次移 7 日),回傳各成品自己之 p 與校正後之 p
 * 全部成品須為同一評估期間(byWeek 之 from 與 days 相同);無單、隨機組無單(無從調整)或超額全為 0 之成品不參與,於該列註明
 *
 * @param {Array<Object>} items 輸入各成品 { name, byWeek }(byWeek 為完整評估之 metrics.nullSideAct.byWeek);應含參與挑選之全部成品,只給最好的幾個者校正不足
 * @returns {Object} 回傳 { from, days, n(參與之成品數), nBlock(參與翻號之塊數), exact(是否窮舉), pMin(可得之最小 p), rows: [{ name, ratio, excess, z, pRaw, p, note }] };不參與者之 z、pRaw、p 為 null 而 note 為理由,參與者 note 為 null
 * @example
 * let r = timeFamilyOf([{ name: 'a', byWeek: mA.nullSideAct.byWeek }, { name: 'b', byWeek: mB.nullSideAct.byWeek }])
 */
let timeFamilyOf = (items) => {
    if (!Array.isArray(items) || items.length === 0) {
        throw new Error('invalid items: must be a non-empty array')
    }
    let first = null
    let rows = items.map((it, i) => {
        let w = isPlainObj(it) ? it.byWeek : null
        if (!isPlainObj(w) || typeof w.from !== 'string' || !Number.isInteger(w.days) || w.days < 1) {
            throw new Error(`invalid items[${i}]: ${ITEM_MSG}`)
        }
        let nW = Math.ceil(w.days / DAYS_WEEK)
        let [l, s] = [weekSideOf(w.long, nW), weekSideOf(w.short, nW)]
        if (l === undefined || s === undefined) {
            throw new Error(`invalid items[${i}]: ${ITEM_MSG}`)
        }
        first = first || w
        if (w.from !== first.from || w.days !== first.days) {
            throw new Error(`invalid items[${i}]: must cover the same evaluation period as items[0]`)
        }
        let a = adjBothOf(adjSideOf(l), adjSideOf(s))
        //excess, 逐週之合計超額(選配; 須為等長之有限數陣列, 兩側皆無單或無從調整者為 null): 評估器由已歸零之逐日超額相加而得 ⇒ 逐日超額全為 0 之成品於此亦全為 0; 未給者由四欄推算
        let ex = w.excess
        let exOk = ex === undefined || (ex === null ? a.kind !== 'ok' : Array.isArray(ex) && ex.length === nW && ex.every((x) => Number.isFinite(x)))
        if (!exOk) {
            throw new Error(`invalid items[${i}]: ${ITEM_MSG}`)
        }
        let row = { name: String(it.name), ratio: a.kind === 'ok' ? a.orders / a.nullOrders : null, excess: null, z: null, pRaw: null, p: null, note: null }
        if (a.kind !== 'ok') {
            return { row: { ...row, note: a.kind === 'none' ? '無單' : '隨機組於某側無單, 無從按單數調整' }, x: null }
        }
        let wk = ex === undefined ? seriesOf(a) : ex
        let x = new Array(w.days).fill(0)
        wk.forEach((v, k) => {
            x[k * DAYS_WEEK] = v
        })
        let zero = x.every((v) => v === 0)
        return { row: { ...row, excess: wk.reduce((p, v) => p + v, 0), note: zero ? '逐週超額全為 0' : null }, x: zero ? null : x }
    })
    let use = rows.filter((r) => r.x !== null)
    let out = { from: first.from, days: first.days, n: use.length, nBlock: 0, exact: null, pMin: null, rows: rows.map((r) => r.row) }
    if (use.length === 0) {
        return out
    }
    let t = signFlipMaxZ(use.map((r) => r.x), FLIP_BLOCK, { step: FLIP_STEP, count: FLIP_COUNT })
    let fin = (v) => (Number.isFinite(v) ? v : null)
    use.forEach((r, j) => {
        Object.assign(r.row, { z: fin(t.z[j]), pRaw: fin(t.pRaw[j]), p: fin(t.p[j]) })
    })
    return { ...out, nBlock: t.nBlock, exact: t.exact, pMin: t.pMin }
}

/**
 * timeFamilyOf 之回傳之文字(tools/timeFamily.mjs 之輸出;開頭兩行為說明,其後每個成品一行,依校正後之 p 由小至大)
 *
 * @param {Object} r 輸入 timeFamilyOf 之回傳
 * @returns {String} 回傳文字
 * @example
 * console.log(timeFamilyTextOf(timeFamilyOf(items)))
 */
let timeFamilyTextOf = (r) => {
    let f = (v, d) => (v === null ? '—' : v.toFixed(d))
    let key = (x) => (x.p === null ? Infinity : x.p)
    let rows = r.rows.slice().sort((a, b) => (key(a) === key(b) ? (b.z ?? -Infinity) - (a.z ?? -Infinity) : key(a) - key(b)))
    return [
        `多個成品之校正(組成對照之逐週超額;${r.from} 起 ${r.days} 日;參與 ${r.n} 個、不參與 ${r.rows.length - r.n} 個;塊長 ${FLIP_BLOCK} 日、塊界每次移 ${FLIP_STEP} 日;參與翻號之塊 ${r.nBlock} 個${r.pMin === null ? '' : `,p 不可能小於 ${pTextOf(r.pMin)}`})`,
        '校正後之 p = 全部成品皆無挑選內容時, 最好者之統計量不小於該成品者之機會; 須給入參與挑選之全部成品。塊數少時 p 大只代表分辨不出(6 個成品宜至少 7 塊); 平時小賺而少數幾塊大賠者 p 偏小, 不可採信',
        ...rows.map((x) => `  ${x.name}: 損益超額 ${f(x.excess, 4)}(單數比 ${f(x.ratio, 2)}) | z ${f(x.z, 2)} | 自己之 p ${pTextOf(x.pRaw)} | 校正後之 p ${pTextOf(x.p)}${x.note === null ? '' : ` | 不參與: ${x.note}`}`),
    ].join('\n')
}


export { timeFamilyOf, timeFamilyTextOf, FLIP_BLOCK, FLIP_STEP, FLIP_COUNT }
