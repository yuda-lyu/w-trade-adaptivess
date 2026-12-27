import fs from 'fs'
import path from 'path'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import iseint from 'wsemi/src/iseint.mjs'
import isPlainObj from 'wsemi/src/isPlainObj.mjs'
import istime from 'wsemi/src/istime.mjs'
import arrMovingAverage from 'w-statistic/src/arrMovingAverage.mjs'
import rollingRank from 'w-statistic/src/rollingRank.mjs'
import rollingCorr from 'w-statistic/src/rollingCorr.mjs'
import arrQuantile7 from 'w-statistic/src/arrQuantile7.mjs'
import gradeQuantile from 'w-statistic/src/gradeQuantile.mjs'
import phiBitset from 'w-cluster/src/phiBitset.mjs'
import claraMedoids from 'w-cluster/src/claraMedoids.mjs'
import { writeFileAtomic } from '../engineProtocol.mjs'
import { objReq, strReq, badInput } from '../arsi/inputs.mjs'
import { loadLedger } from '../eval/ledger.mjs'
import { numBarOf } from '../eval/ledgerBuild.mjs'
import { checkEvalSettings, trainFromBarOf, periodAt } from '../eval/barGrid.mjs'
import { PROFILE_FORMAT, PROFILE_FILE, profileKeyOfBody, normProfile } from '../eval/profile.mjs'


//策略之側寫與行為群之建置(規則 R-EV-60): 只用各策略之設計段之單(與訓練期之 K 線)算出逐策略之側寫, 寫入評估帳本夾之 profile.json
//  本檔不在評估器之匯入鏈上(不入評估器之指紋; 其輸出經 profile.json 之 key 併入指紋與評估環境之鍵); 評估器只經 src/eval/profile.mjs 讀檔
//  設計段(各側): 進場棒 e 滿足 F ≤ e < E —— E = min(該側之求解窗終點棒〔eval.fitEnd〕, 訓練期終點棒), F = 訓練期起點棒(eval.trainFromStart 為 true 時)或 0
//    E 與評估器之 fitEndBar(此棒以後進場之單才是策略未見過之期間)、ntStaticOf(進場棒 < 訓練期終點棒)同一口徑; 不讀 E 以後之任何單與 K 線
//  市況(各棒 b; 只用棒 ≤ b 之收盤): sp14 = 收盤 ÷ 近 14 日之均線 − 1、sp7 = 同 7 日; G14 / G7 = 該值於同相位(每日同一根)之前 180 日之位階(嚴格較小之比例 + 同值之半);
//    R2 = 近 7 日之 ln(收盤) 對時間之直線之決定係數(ln 收盤之變異為 0 者無值); 任一前值缺者無值
//    暖機: 帳本之 K 線檔(<meta.libraryRoot>/ohlc/<meta.keyOhlc>.json)內早於帳本起點(time0)之連續各列之收盤(與帳本重疊之棒須與 px.f64 逐值相同); 無檔者無暖機(warmup.bars = 0)
//  計入單: 設計段內、且進場前一棒(e − 1)之 G14、G7、R2 皆有值之單; nIn = 計入單數; tau14 / tau7 / tauR2 = 計入單之進場前一棒之 G14 / G7 / R2 之平均
//    (收盤皆為正之有限數時, 3 根報酬之同相位位階之暖機短於 G14, 故不另列; 與「G14、G7、R2 與 3 根報酬之位階四者皆有值」等價)
//  decile(各側內; 含 nIn 為 0 者): min(9, floor(10 × 同側 nIn 嚴格較小之隻數 ÷ 同側隻數))(同值同層)
//  tercile(各側內): 以 nIn ≥ minN 者之 tau14 之 1/3、2/3 分位(線性內插, R type 7)為界: tau14 ≤ q1 ⇒ 0、> q2 ⇒ 2、其餘 1; nIn 為 0 者 -1; 該側無 nIn ≥ minN 者全為 -1(界為 null)
//  tpsl = 止盈 ÷ 停損(停損非正或非有限者無值); facSet = 因子名集合(去重之 keyIdx)之序號(依策略序首次出現之次序編號)
//  行為群(各側、各 K): 對象 = 該側 nIn ≥ minN 之策略(依策略序); 位元集 = 設計段內各日(日 = floor((e − F) ÷ 每日棒數))有無進場;
//    距離 = 1 − phi(兩位元集之相關; 分母為 0 者 phi 記 0)、同一隻記 0; CLARA(nSamples 組、各 sampleSize 隻之樣本; 第 2 組起含當下最佳之中心; PAM 之 BUILD + SWAP〔FastPAM1〕; 以全體之總距離挑最佳之一組);
//    種子 = settings.profile.seed + K(做多)、seed + 1000 + K(做空); 群號: 做多 0 ~ K-1、做空 K ~ 2K-1、未分群(nIn < minN)-1
//  計算之來源(函數歸屬之規範: 統計與分群之函數歸其負責之套件, 本檔不另寫一份): 均線 = w-statistic arrMovingAverage(SMA)、位階 = w-statistic rollingRank(同相位)、
//    R2 = w-statistic rollingCorr 之平方、分位 = w-statistic arrQuantile7、依位階分十層 = w-statistic gradeQuantile、phi 距離 = w-cluster phiBitset、CLARA = w-cluster claraMedoids; 本檔只組裝(窗之長度、缺值之遮罩、設計段、群號之編排)

//市況之窗(日數; 每日棒數由帳本之 barHours 定)
let SMA_LONG_DAYS = 14
let SMA_SHORT_DAYS = 7
let RANK_DAYS = 180
let R2_DAYS = 7

/**
 * 側寫之設定之預設值(settings.profile 未給之鍵取之)
 *
 * @type {Object}
 */
let PROFILE_DEFAULTS = Object.freeze({ K: Object.freeze([25, 50, 100]), seed: 1000, nSamples: 5, sampleSize: 3000, minN: 20 })
let PROFILE_KEYS = ['K', 'seed', 'nSamples', 'sampleSize', 'minN']

/**
 * 側寫之設定(settings.profile)之檢查與正規化:未給(undefined / null)取 PROFILE_DEFAULTS;各鍵依 wsemi iseint(安全整數之數字或其數字字串,通過者以 Number 轉為數值)
 * 不合者拋固定訊息(不帶輸入值):非物件 ⇒ invalid profile: must be an object;未列之鍵 ⇒ invalid profile: must only contain …;
 * K ⇒ 非空、互異、2 ~ 1000 之整數陣列;seed ⇒ 0 ~ 1000000000 之整數;nSamples ⇒ 1 ~ 100;sampleSize ⇒ 2 ~ 5000 且不小於最大之 K;minN ⇒ 1 ~ 100000
 *
 * @param {*} v 輸入 settings.profile
 * @returns {Object} 回傳 { K(Array), seed, nSamples, sampleSize, minN }
 * @example
 * profileSettingsOf(undefined) // => { K: [25, 50, 100], seed: 1000, nSamples: 5, sampleSize: 3000, minN: 20 }
 */
let profileSettingsOf = (v) => {
    if (v === undefined || v === null) {
        return { K: PROFILE_DEFAULTS.K.slice(), seed: PROFILE_DEFAULTS.seed, nSamples: PROFILE_DEFAULTS.nSamples, sampleSize: PROFILE_DEFAULTS.sampleSize, minN: PROFILE_DEFAULTS.minN }
    }
    if (!isPlainObj(v)) {
        throw new Error('invalid profile: must be an object')
    }
    if (Object.keys(v).some((k) => !PROFILE_KEYS.includes(k))) {
        throw new Error(`invalid profile: must only contain ${PROFILE_KEYS.join(', ')}`)
    }
    //取值以 wsemi getOptReader 之嚴格讀取(規則 R-EV-65; 每個鍵只讀一次)
    let rd = getOptReader('w-trade-adaptivess', v, { name: 'profile' })
    let pick = (k, lo, hi, msg) => rd.strictInt(k, PROFILE_DEFAULTS[k], { min: lo, max: hi }, msg)
    let isK = (a) => Array.isArray(a) && a.length > 0 && a.every((x) => iseint(x, { min: 2, max: 1000 })) && new Set(a.map(Number)).size === a.length
    let K = rd.strict('K', PROFILE_DEFAULTS.K, isK, 'a non-empty array of distinct integers from 2 to 1000').map(Number)
    let seed = pick('seed', 0, 1000000000, 'an integer from 0 to 1000000000')
    let nSamples = pick('nSamples', 1, 100, 'an integer from 1 to 100')
    let sampleSize = pick('sampleSize', 2, 5000, 'an integer from 2 to 5000')
    if (sampleSize < Math.max(...K)) {
        throw new Error('invalid profile.sampleSize: must not be smaller than the largest profile.K')
    }
    let minN = pick('minN', 1, 100000, 'an integer from 1 to 100000')
    return { K, seed, nSamples, sampleSize, minN }
}

//── 市況 ──

//以下三者之輸入與回傳皆為一般陣列(w-statistic 之位置對齊序列; 缺值為 NaN 且保留位置)

//smaRatio, close(e) ÷ 近 w 根之均線(w-statistic arrMovingAverage 之 SMA:含當根之前 w 根)− 1; e < w − 1(窗未滿)為 NaN
let smaRatio = (close, w) => {
    let ma = arrMovingAverage(close, { mode: 'SMA', selectCountHalf: w })
    return close.map((c, e) => (e < w - 1 ? NaN : c / ma[e] - 1))
}

//phaseRank, 同相位(每 step 根同一相位)之前 K 個有限值中嚴格小於當下者之比例 + 同值者之比例之半(w-statistic rollingRank); 當下非有限、或同相位之前之有限值不足 K 個者 NaN
//  (非有限值不入窗;本檔之輸入只有起始之窗未滿段為 NaN〔收盤皆為正之有限數〕, 故等同「前 K 根同相位皆有值」)
let phaseRank = (v, step, K) => {
    let phase = v.map((_, i) => i % step)
    return rollingRank(v, { window: K, phase })
}

//r2LogLin, 棒 e − w + 1 … e 之 ln(收盤)對時間之最小平方直線之決定係數 = 兩者之相關係數之平方(w-statistic rollingCorr); ln 收盤之變異為 0 者 NaN
let r2LogLin = (close, w) => {
    let t = close.map((_, i) => i)
    let lnc = close.map((c) => Math.log(c))
    return rollingCorr(t, lnc, { window: w }).map((r) => (Number.isFinite(r) ? r * r : NaN))
}

/**
 * 各棒之市況(G14、G7、R2;只用該棒以前〔含〕之收盤):收盤序列含暖機(索引 = 棒序 + nW),回傳只含棒 0 起之段(長度 = closeExt.length − nW)
 *
 * @param {Float64Array} closeExt 輸入收盤序列(前 nW 個為暖機;皆須為正之有限數)
 * @param {Integer} nW 輸入暖機之根數
 * @param {Integer} bpd 輸入每日棒數
 * @returns {Object} 回傳 { G14, G7, R2 }(Float64Array;無值為 NaN)
 * @example
 * let m = marketOf(Float64Array.from(closes), 0, 6)
 */
let marketOf = (closeExt, nW, bpd) => {
    let c = Array.from(closeExt)
    let cut = (a) => Float64Array.from(a.slice(nW))
    return {
        G14: cut(phaseRank(smaRatio(c, SMA_LONG_DAYS * bpd), bpd, RANK_DAYS)),
        G7: cut(phaseRank(smaRatio(c, SMA_SHORT_DAYS * bpd), bpd, RANK_DAYS)),
        R2: cut(r2LogLin(c, R2_DAYS * bpd)),
    }
}

//── 行為群 ──

/**
 * 逐策略之進場日(設計段 [F, E) 內各日有無進場;日 = floor((e − F) ÷ bpd)):每列一個長度 nDays 之 0/1 陣列(供 w-cluster phiBitset)
 *
 * @param {Object} L 輸入帳本(讀 off、ent)
 * @param {Array<Integer>} rows 輸入策略序號(列之次序)
 * @param {Integer} F 輸入設計段之起點棒(含)
 * @param {Integer} E 輸入設計段之終點棒(不含)
 * @param {Integer} bpd 輸入每日棒數
 * @returns {Object} 回傳 { nDays, rows(Array<Uint8Array>;第 i 列 = rows[i] 之策略,第 d 位為 1 ⇔ 該日有進場) }
 * @example
 * let D = dayRowsOf(L, [0, 3, 5], 0, 6072, 6)
 */
let dayRowsOf = (L, rows, F, E, bpd) => {
    let nDays = Math.max(0, Math.ceil((E - F) / bpd))
    let out = rows.map((s) => {
        let r = new Uint8Array(nDays)
        for (let k = L.off[s]; k < L.off[s + 1]; k++) {
            let e = L.ent[k]
            if (e >= E) {
                break //進場棒於策略內升冪
            }
            if (e >= F) {
                r[Math.floor((e - F) / bpd)] = 1
            }
        }
        return r
    })
    return { nDays, rows: out }
}

/**
 * 一側之行為群(CLARA;w-cluster claraMedoids,距離 = w-cluster phiBitset 之 1 − phi):對象之進場日(dayRowsOf)→ 距離 → 分群
 *
 * @param {Object} L 輸入帳本(讀 off、ent)
 * @param {Array<Integer>} rows 輸入對象之策略序號(列之次序)
 * @param {Object} seg 輸入設計段 { fromBar, endBar }
 * @param {Integer} bpd 輸入每日棒數
 * @param {Integer} K 輸入群數(1 ~ rows.length)
 * @param {Object} opt 輸入 { nSamples, sampleSize, seed }
 * @returns {Object} 回傳 claraMedoids 之回傳 { medoids(列序號), assign(群號 0 ~ K-1), cost, bestSample, sampleCosts, iters }
 * @example
 * let r = clusterOf(L, [0, 3, 5, 8], { fromBar: 0, endBar: 6072 }, 6, 2, { nSamples: 5, sampleSize: 3000, seed: 1002 })
 */
let clusterOf = (L, rows, seg, bpd, K, { nSamples, sampleSize, seed }) => {
    let D = dayRowsOf(L, rows, seg.fromBar, seg.endBar, bpd)
    return claraMedoids(rows.length, phiBitset(D.rows).funDistIndex, K, { seed, nSamples, sampleSize })
}

//── 側寫 ──

/**
 * 各側之設計段(進場棒 F ≤ e < E):E = min(該側之求解窗終點棒〔eval.fitEnd;未給者不限〕, 訓練期終點棒), F = 訓練期起點棒(eval.trainFromStart 為 true)或 0
 * 期間之界線與求解窗不合者(不在帳本之棒格線上等)拋與評估器相同之 invalid …(checkEvalSettings)
 *
 * @param {Object} st 輸入設定物件(讀 periods、eval.fitEnd、eval.trainFromStart)
 * @param {Object} meta 輸入帳本之 meta(讀 time0、barHours)
 * @returns {Object} 回傳 { long: { fromBar, endBar }, short: { fromBar, endBar } }
 * @example
 * let design = designOf(st, L.meta)
 */
let designOf = (st, meta) => {
    checkEvalSettings(st, meta)
    let time0Ms = Date.parse(`${meta.time0}Z`)
    let barMs = meta.barHours * 3600000
    let barOf = (t) => Math.round((Date.parse(`${t}Z`) - time0Ms) / barMs)
    let trainEndBar = barOf(periodAt(st, 'train', 'end'))
    let from = trainFromBarOf(st, meta, trainEndBar)
    let fe = st.eval && st.eval.fitEnd && typeof st.eval.fitEnd === 'object' ? st.eval.fitEnd : {}
    let one = (side) => ({ fromBar: from === null ? 0 : from, endBar: Math.max(0, fe[side] ? Math.min(barOf(fe[side]), trainEndBar) : trainEndBar) })
    return { long: one('long'), short: one('short') }
}

/**
 * 暖機之收盤:帳本之 K 線檔(<meta.libraryRoot>/ohlc/<meta.keyOhlc>.json)內早於帳本起點、且連續至帳本起點前一根之各列;並核對檔內與帳本重疊、棒序 < limitBar 之列與帳本之 px.f64 逐值相同
 * 無 libraryRoot / keyOhlc 或無此檔者無暖機(bars 0);帳本無 px.f64 者拋 invalid ledger: must have px.f64 …;檔讀不到或非 JSON 者拋 invalid K-line file: must be readable JSON、非陣列者拋 invalid K-line file: must be an array of rows、任一列之 time 不是 YYYY-MM-DDTHH:mm:ss 者(與建帳本時同一判準)拋 invalid K-line file: must have bar times in the format YYYY-MM-DDTHH:mm:ss;重疊之值不同者拋 invalid K-line file: must match …;暖機之收盤非正之有限數者拋 invalid K-line file: must have …
 *
 * @param {Object} L 輸入帳本(讀 meta.time0、meta.barHours、meta.libraryRoot、meta.keyOhlc、px)
 * @param {Integer} limitBar 輸入核對之上界(不含;設計段之最大終點 —— 其後之列不比對、不使用)
 * @returns {Object} 回傳 { close(Float64Array;暖機之收盤,由舊至新), from(暖機第一列之時間或 null), compared(比對之值數), file(相對 libraryRoot 之路徑或 null) }
 * @example
 * let w = warmupOf(L, 7158)
 */
let warmupOf = (L, limitBar) => {
    if (!L.px) {
        throw new Error('invalid ledger: must have px.f64 to build the strategy profile (rebuild the ledger: node g_build.mjs)')
    }
    let m = L.meta
    let none = { close: new Float64Array(0), from: null, compared: 0, file: null }
    if (typeof m.libraryRoot !== 'string' || typeof m.keyOhlc !== 'string') {
        return none
    }
    let rel = path.join('ohlc', `${m.keyOhlc}.json`)
    let fp = path.join(m.libraryRoot, rel)
    if (!fs.existsSync(fp)) {
        return none
    }
    //讀不到或非 JSON ⇒ 固定訊息(不帶檔名與內容; 命令列印 ERROR、離開碼 2, 不以 SyntaxError 結束)
    let rows
    try {
        rows = JSON.parse(fs.readFileSync(fp, 'utf8'))
    }
    catch (err) {
        throw new Error('invalid K-line file: must be readable JSON')
    }
    if (!Array.isArray(rows)) {
        throw new Error('invalid K-line file: must be an array of rows')
    }
    let time0Ms = Date.parse(`${m.time0}Z`)
    let barMs = m.barHours * 3600000
    let pre = [] //[棒序, 收盤, 時間](棒序 < 0)
    let compared = 0
    for (let r of rows) {
        if (!r || !istime(r.time)) {
            throw new Error('invalid K-line file: must have bar times in the format YYYY-MM-DDTHH:mm:ss')
        }
        let b = (Date.parse(`${r.time}Z`) - time0Ms) / barMs
        if (!Number.isInteger(b)) {
            continue
        }
        //與 px.f64 之寫法為同一個函數(建帳本者; 規則 R-EV-63): 缺值為 NaN, 不當成 0
        let g = numBarOf(r)
        if (b < 0) {
            pre.push([b, g.Close, r.time])
        }
        else if (b < limitBar && b < L.nBars) {
            let v = [g.Open, g.High, g.Low, g.Close, g.Volumn]
            for (let c = 0; c < 5; c++) {
                let x = v[c]
                let y = L.px[b * 5 + c]
                compared++
                if (!(x === y || (Number.isNaN(x) && Number.isNaN(y)))) {
                    throw new Error('invalid K-line file: must match the ledger (px.f64) on the overlapping bars (rebuild the ledger or check source.keyOhlc)')
                }
            }
        }
    }
    pre.sort((a, b) => a[0] - b[0])
    //自帳本起點前一根往前取連續之列(遇缺口即止)
    let k = pre.length - 1
    let want = -1
    while (k >= 0 && pre[k][0] === want) {
        k--
        want--
    }
    let tail = pre.slice(k + 1)
    if (tail.some((x) => !(Number.isFinite(x[1]) && x[1] > 0))) {
        throw new Error('invalid K-line file: must have finite positive closes before the start of the ledger')
    }
    return { close: Float64Array.from(tail.map((x) => x[1])), from: tail.length ? tail[0][2] : null, compared, file: tail.length ? rel.replace(/\\/g, '/') : null }
}

/**
 * 由帳本(記憶體內)算側寫之內容(純計算;不讀寫檔):各欄、各側之統計、各 K 之行為群;回傳之物件可直接寫成 profile.json(另加 key 等)
 *
 * @param {Object} L 輸入帳本(讀 n、nBars、barsPerDay、mode、tp、sl、off、ent、keyOff、keyIdx、px、meta.key)
 * @param {Object} opt 輸入 { warm: Float64Array(暖機之收盤), warmInfo: { from, compared, file }(只記錄), design: designOf 之回傳, settings: profileSettingsOf 之回傳 }
 * @returns {Object} 回傳側寫之內容 { format, ledgerKey, n, settings, design, warmup, sides, cols, nFacSet, phi }(cols 與 phi 之 labels 為一般陣列;無值為 NaN,寫成 JSON 為 null)
 * @example
 * let body = computeProfile(L, { warm, warmInfo, design, settings })
 */
let computeProfile = (L, { warm, warmInfo = {}, design, settings }) => {
    let n = L.n
    let bpd = L.barsPerDay
    let sides = [['long', 1], ['short', -1]]
    let sideOf = (s) => (L.mode[s] > 0 ? 'long' : 'short')
    let endMax = Math.max(design.long.endBar, design.short.endBar)
    //收盤(暖機 + 帳本之棒 0 ~ endMax − 1; 帳本之其後之棒不讀)
    let nW = warm.length
    let closeExt = new Float64Array(nW + endMax)
    closeExt.set(warm, 0)
    for (let b = 0; b < endMax; b++) {
        let c = L.px[b * 5 + 3]
        if (!(Number.isFinite(c) && c > 0)) {
            throw new Error('invalid ledger: must have finite positive closes in the design window (px.f64)')
        }
        closeExt[nW + b] = c
    }
    let mk = marketOf(closeExt, nW, bpd)
    let ok = (b) => b >= 0 && Number.isFinite(mk.G14[b]) && Number.isFinite(mk.G7[b]) && Number.isFinite(mk.R2[b])
    let nIn = new Int32Array(n)
    let tau14 = new Float64Array(n).fill(NaN)
    let tau7 = new Float64Array(n).fill(NaN)
    let tauR2 = new Float64Array(n).fill(NaN)
    let tpsl = new Float64Array(n).fill(NaN)
    let decile = new Int8Array(n)
    let tercile = new Int8Array(n).fill(-1)
    let facSet = new Int32Array(n)
    let facIds = new Map()
    for (let s = 0; s < n; s++) {
        let { fromBar: F, endBar: E } = design[sideOf(s)]
        let c = 0
        let t14 = 0
        let t7 = 0
        let tr = 0
        for (let k = L.off[s]; k < L.off[s + 1]; k++) {
            let e = L.ent[k]
            if (e >= E) {
                break //進場棒於策略內升冪
            }
            if (e < F || !ok(e - 1)) {
                continue
            }
            c++
            t14 += mk.G14[e - 1]
            t7 += mk.G7[e - 1]
            tr += mk.R2[e - 1]
        }
        nIn[s] = c
        if (c > 0) {
            tau14[s] = t14 / c
            tau7[s] = t7 / c
            tauR2[s] = tr / c
        }
        let tp = L.tp[s]
        let sl = L.sl[s]
        tpsl[s] = Number.isFinite(tp) && Number.isFinite(sl) && sl > 0 && tp > 0 ? tp / sl : NaN
        let ks = [...new Set(Array.from(L.keyIdx.subarray(L.keyOff[s], L.keyOff[s + 1])))].sort((a, b) => a - b).join(',')
        if (!facIds.has(ks)) {
            facIds.set(ks, facIds.size)
        }
        facSet[s] = facIds.get(ks)
    }
    //各側之十分位與三分位
    let sideStat = {}
    let rowsOf = {}
    for (let [nm] of sides) {
        let ids = []
        for (let s = 0; s < n; s++) {
            if (sideOf(s) === nm) {
                ids.push(s)
            }
        }
        let el = ids.filter((s) => nIn[s] >= settings.minN)
        rowsOf[nm] = el
        let cut = null
        if (el.length > 0) {
            let te = el.map((s) => tau14[s])
            cut = [arrQuantile7(te, 1 / 3), arrQuantile7(te, 2 / 3)]
            for (let s of ids) {
                if (nIn[s] > 0) {
                    let t = tau14[s]
                    tercile[s] = t <= cut[0] ? 0 : t > cut[1] ? 2 : 1
                }
            }
        }
        let sorted = Int32Array.from(ids.map((s) => nIn[s])).sort()
        let N = ids.length
        let lessCount = (v) => {
            let lo = 0
            let hi = N
            while (lo < hi) {
                let mid = (lo + hi) >> 1
                if (sorted[mid] < v) {
                    lo = mid + 1
                }
                else {
                    hi = mid
                }
            }
            return lo
        }
        //分層 = w-statistic gradeQuantile(位階 = 同側嚴格較小之比例)
        let grades = gradeQuantile(ids.map((s) => lessCount(nIn[s]) / N), 10)
        let decCnt = new Array(10).fill(0)
        ids.forEach((s, i) => {
            decile[s] = grades[i]
            decCnt[grades[i]]++
        })
        sideStat[nm] = {
            nStrategies: N,
            nEligible: el.length,
            nZero: ids.filter((s) => nIn[s] === 0).length,
            tercileCut: cut,
            tercileCount: [0, 1, 2].map((t) => el.filter((s) => tercile[s] === t).length),
            decileCount: decCnt,
        }
    }
    //行為群
    let phi = []
    for (let K of settings.K) {
        let labels = new Array(n).fill(-1)
        let rec = { K, labels }
        for (let [nm, sg] of sides) {
            let rows = rowsOf[nm]
            let seed = settings.seed + (sg > 0 ? 0 : 1000) + K
            if (rows.length === 0) {
                rec[nm] = { nItems: 0, K: 0, seed, medoids: [], sizes: [], cost: 0, bestSample: null, sampleCosts: [], swapIters: [] }
                continue
            }
            let Ke = Math.min(K, rows.length)
            let r = clusterOf(L, rows, design[nm], bpd, Ke, { nSamples: settings.nSamples, sampleSize: settings.sampleSize, seed })
            let sizes = new Array(Ke).fill(0)
            for (let i = 0; i < rows.length; i++) {
                labels[rows[i]] = (sg > 0 ? 0 : K) + r.assign[i]
                sizes[r.assign[i]]++
            }
            rec[nm] = { nItems: rows.length, K: Ke, seed, medoids: r.medoids.map((m) => rows[m]), sizes, cost: r.cost, bestSample: r.bestSample, sampleCosts: r.sampleCosts, swapIters: r.iters }
        }
        phi.push(rec)
    }
    let arr = (a) => Array.from(a)
    return {
        format: PROFILE_FORMAT,
        ledgerKey: L.meta.key,
        n,
        settings: { K: settings.K.slice(), seed: settings.seed, nSamples: settings.nSamples, sampleSize: settings.sampleSize, minN: settings.minN },
        design: { long: { ...design.long }, short: { ...design.short } },
        warmup: { bars: nW, from: warmInfo.from === undefined ? null : warmInfo.from, compared: warmInfo.compared || 0, file: warmInfo.file === undefined ? null : warmInfo.file },
        sides: sideStat,
        cols: { nIn: arr(nIn), decile: arr(decile), tercile: arr(tercile), tau14: arr(tau14), tau7: arr(tau7), tauR2: arr(tauR2), tpsl: arr(tpsl), facSet: arr(facSet) },
        nFacSet: facIds.size,
        phi,
    }
}

/**
 * 建評估帳本之側寫檔(<ledgerDir>/profile.json;規則 R-EV-60):讀帳本與暖機之 K 線,只用各策略之設計段之單計算(computeProfile),寫出前以 normProfile 自驗,再以同夾之暫存名改名寫出
 * 參數不合(arg 或 settings 非一般物件、ledgerDir 非非空字串或含 NUL 字元)、設定不合(settings.profile、期間之界線、求解窗)、帳本無 px.f64、K 線檔與帳本不合者拋 invalid …(固定訊息,不帶輸入值;不寫出)
 *
 * @param {Object} arg 輸入 { ledgerDir: 帳本夾(必給), settings: 設定物件(必給;讀 periods、eval.fitEnd、eval.trainFromStart、profile), log: 進度之輸出函數(選配;非函數者視為未給) }
 * @returns {Object} 回傳 { file, key, n, warmup, sides, nFacSet, phi: [{ K, long: { nItems, cost }, short: { nItems, cost } }], buildSec }
 * @example
 * let r = buildProfile({ ledgerDir: st.eval.ledgerDir, settings: st })
 */
let buildProfile = (arg) => {
    let t0 = Date.now()
    let { ledgerDir, settings: st, log } = objReq(arg, 'arg')
    if (strReq(ledgerDir, 'ledgerDir').includes('\0')) {
        throw badInput('ledgerDir', 'a path without a NUL character')
    }
    objReq(st, 'settings')
    log = typeof log === 'function' ? log : () => {}
    let ps = profileSettingsOf(st.profile)
    let L = loadLedger(ledgerDir)
    let design = designOf(st, L.meta)
    let endMax = Math.max(design.long.endBar, design.short.endBar)
    if (endMax > L.nBars) {
        throw new Error('invalid ledger: must cover the end of the training period (periods.train.end)')
    }
    let w = warmupOf(L, endMax)
    log(`側寫: 策略 ${L.n} 隻、設計段 做多 [${design.long.fromBar}, ${design.long.endBar}) 做空 [${design.short.fromBar}, ${design.short.endBar})、暖機 ${w.close.length} 根`)
    let body = computeProfile(L, { warm: w.close, warmInfo: w, design, settings: ps })
    let key = profileKeyOfBody(JSON.parse(JSON.stringify(body)))
    let buildSec = Math.round((Date.now() - t0) / 100) / 10
    let text = JSON.stringify({ format: body.format, key, ...body, builtAt: new Date().toISOString(), buildSec })
    //自驗: 寫出之內容須可被評估器讀入(同一個 normProfile)
    normProfile(JSON.parse(text), { n: L.n, ledgerKey: L.meta.key })
    //同夾之暫存名改名寫出(本套件之原子寫檔: 改名遇佔用有界重試、失敗時清暫存檔)
    let fp = path.join(ledgerDir, PROFILE_FILE)
    writeFileAtomic(fp, text)
    return { file: fp, key, n: L.n, warmup: body.warmup, sides: body.sides, nFacSet: body.nFacSet, phi: body.phi.map((p) => ({ K: p.K, long: { nItems: p.long.nItems, cost: p.long.cost }, short: { nItems: p.short.nItems, cost: p.short.cost } })), buildSec }
}

export { PROFILE_DEFAULTS, profileSettingsOf, marketOf, dayRowsOf, clusterOf, designOf, warmupOf, computeProfile, buildProfile }
