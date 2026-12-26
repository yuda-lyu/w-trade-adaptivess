import blockSumTest from 'w-statistic/src/blockSumTest.mjs'


//成品對隨機組之時間誤差(規則 R-EV-64): 逐日超額(成品 − 單數比 × 隨機組之逐日平均)之標準誤、z、p 與逐週值
//  緣由: 各虛無之 z 與 p 以「各抽之標準差」為誤差, 只含「換一批隨機策略」之起伏, 不含「換一段時間」之起伏; 同側各單之損益隨同一段行情一起動, 持倉與行情於時間上成塊
//    ⇒ 沒有挑選內容之成品亦常勝過全部隨機抽樣(只是這一段時間剛好) —— 勝過全部抽樣不可單獨稱有內容
//  單數調整: 成品與隨機組之單數不同時, 逐日損益之差含「單數差 × 每單之漂移」, 不是挑選內容(漂移不為 0 之期間, 單數多者必較賺或較賠) ⇒ 各側先以整段期間之單數比 r 換算隨機組再相減:
//    r = Σ成品單數 ÷ Σ隨機組單數, x[d] = 成品損益[d] − r × 隨機組損益[d]; 合計 = 兩側調整後之逐日值相加(兩側之單數比各自計)
//    r 為整段期間一個值 ⇒ 「在有利之時段多下單」之差仍留在超額內, 它是下單時機, 不是挑中了誰(合約 §5)
//  檢定: w-statistic 之 blockSumTest(不重疊之時間塊之和; 塊長 7、14、28 日各對全部切點取平均, 取標準誤最大之塊長; 自由度 = 完整塊數 − 1 之 t 分布; 單尾, 檢超額大於 0)
//    —— 本檔只做分側、單數調整、可估與否之門檻、四捨五入與文字; 統計本身不自寫(函數歸屬之規範)
//  不可估(seTime、zTime、pTime、block、df 為 null): 完整之週少於 TIME_MIN_WEEKS、成品有單之週少於 TIME_MIN_WEEKS(只有少數幾週有單者, 各塊之和多為 0, p 失真而偏小)、逐日超額全同或只剩捨入殘差、值非有限
//  限制(合約 §5、帳本 R-EV-64): 相依長於最長之塊、或狀態長短不一者標準誤仍偏小; 整塊層級之大賠者失效; 週數少時 p 大只代表分辨不出 ⇒ 只作初篩, 自多個成品挑出者另以 tools/timeFamily.mjs 校正
//  純函數: 不讀帳本、不經挑選模組與擴充診斷模組; 呼叫端須先比對內建物件(規則 R-EV-35 ②)

//TIME_STAT_VERSION, 時間統計之版本: 本檔之算法、或 w-statistic 之 blockSumTest 之輸出值改變時調高一號(unit-timeStat 之黃金值案轉紅即是) ⇒ 評估器之指紋改變、評估結果所附之 ver 與現行不同, 附算(--mode fill)判為過時而重算;
//  不調高 EVAL_VERSION(那會使全樹之節點 id 改變)
let TIME_STAT_VERSION = 1
//TIME_BLOCKS, 塊長(日); TIME_MIN_WEEKS, 至少須有之完整週數與成品有單之週數(完整週 8 = 最長之塊至少 2 個)
let TIME_BLOCKS = [7, 14, 28]
let TIME_MIN_WEEKS = 8
//DAYS_WEEK, 一週之日數(本統計之週恆為 7 日, 與決策間隔 cadenceDays 無關)
let DAYS_WEEK = 7
//DAY_COLS, 逐日收集(evalCore.mjs 之 simWindows 之 day)之每日欄數: [做多單數, 做多損益, 做空單數, 做空損益]
let DAY_COLS = 4
//ZERO_REL, 視為 0 之相對界線: 理論上為 0 者(成品與隨機組逐日相同)因捨入而得約 1e-16 × 損益之量級 ⇒ 逐日超額與標準誤不逾「損益絕對值之和 × 本值」者視為 0
let ZERO_REL = 1e-12
//RATIO_TOL, 單數比偏離 1 逾此比例者於畫面與節點文件註明
let RATIO_TOL = 0.1

//r6, 四捨五入至 6 位小數(+ 0: 負零取為 0)
let r6 = (v) => Math.round(v * 1e6) / 1e6 + 0
//n6、p6, 非有限數者為 null; p 之下限為 1e-6(不因四捨五入而成 0)
let n6 = (v) => (Number.isFinite(v) ? r6(v) : null)
let p6 = (v) => (Number.isFinite(v) ? Math.max(r6(v), 1e-6) : null)
//pTextOf, p 之顯示(畫面、看板、搜尋地圖、總表、任務書共用): 四捨五入至 4 位小數、小於 0.0001 者 '<0.0001'、無值者 '—'
let pTextOf = (p) => (Number.isFinite(p) ? (p < 0.0001 ? '<0.0001' : String(Number(p.toFixed(4)))) : '—')
let sumOf = (a) => {
    let s = 0
    for (let i = 0; i < a.length; i++) {
        s += a[i]
    }
    return s
}

//adjSideOf, 一側之單數調整: v = { orders, pnl, nullOrders, nullPnl }(皆為逐期之值、等長; 隨機組者為各抽之平均)
//  回傳 { kind, orders, nullOrders, x, scale }: kind = 'ok'、'none'(兩者皆無單)、'noNull'(成品有單而隨機組無單 ⇒ 無從調整; x 為 null);
//  scale = 損益絕對值之和(判捨入殘差用)
let adjSideOf = (v) => {
    let O = sumOf(v.orders)
    let N = sumOf(v.nullOrders)
    let T = v.pnl.length
    if (!(N > 0)) {
        return { kind: O > 0 ? 'noNull' : 'none', orders: O, nullOrders: N, x: O > 0 ? null : new Float64Array(T), scale: 0 }
    }
    let r = O / N
    let x = new Float64Array(T)
    let scale = 0
    for (let i = 0; i < T; i++) {
        let b = r * v.nullPnl[i]
        x[i] = v.pnl[i] - b
        scale += Math.abs(v.pnl[i]) + Math.abs(b)
    }
    return { kind: 'ok', orders: O, nullOrders: N, x, scale }
}
//adjBothOf, 兩側調整後相加(任一側無從調整者整體亦無從調整)
let adjBothOf = (a, b) => {
    let kind = a.kind === 'noNull' || b.kind === 'noNull' ? 'noNull' : (a.kind === 'none' && b.kind === 'none' ? 'none' : 'ok')
    return { kind, orders: a.orders + b.orders, nullOrders: a.nullOrders + b.nullOrders, x: kind === 'noNull' ? null : a.x.map((u, i) => u + b.x[i]), scale: a.scale + b.scale }
}
//seriesOf, 調整後之逐期超額(捨入殘差歸 0; blockSumTest 與 signFlipMaxZ 共用同一份序列)
let seriesOf = (a) => a.x.map((u) => (Math.abs(u) > ZERO_REL * a.scale ? u : 0))

//statOf, 調整後之逐日超額之時間統計(a = adjSideOf 或 adjBothOf 之結果; nActive = 成品有單之週數; nWhole = 評估期間之整日數); 兩者皆無單、或無從調整者為 null
//  完整之週數以整日數計: 決策間隔不是整日者, 末日只有一部分在評估期間內 —— 該日之單照常計入各和(逐日值之格數為進位後之日數), 但不湊成完整之一週(8 週之門檻)
let statOf = (a, nActive, nWhole) => {
    if (a.kind !== 'ok') {
        return null
    }
    let x = seriesOf(a)
    let nWeeks = Math.floor(nWhole / DAYS_WEEK)
    //值含非有限數者(scale 非有限): 超額亦為 null(不把它當成 0)
    let fin = Number.isFinite(a.scale)
    let out = { excess: fin ? n6(sumOf(x)) : null, ratio: n6(a.orders / a.nullOrders), seTime: null, zTime: null, pTime: null, block: null, df: null, nWeeks, nActive, blocks: [] }
    if (nWeeks < TIME_MIN_WEEKS || nActive < TIME_MIN_WEEKS || !fin) {
        return out
    }
    let t = blockSumTest(x, TIME_BLOCKS)
    let ok = (se) => se > ZERO_REL * a.scale
    out.blocks = t.each.map((e) => (ok(e.se) ? { block: e.len, se: n6(e.se), df: e.df, pTime: p6(e.pHigh) } : { block: e.len, se: null, df: e.df, pTime: null }))
    if (!ok(t.se)) {
        return out
    }
    return { ...out, seTime: n6(t.se), zTime: n6(t.z), pTime: p6(t.pHigh), block: t.len, df: t.df }
}
//activeOf, 有單之週數(自第 0 日起每 7 日一週; 末週不足 7 日亦計): 任一給定之逐日單數於該週有單者即計
let activeOf = (list, T) => {
    let ws = new Set()
    for (let o of list) {
        for (let d = 0; d < T; d++) {
            if (o[d] > 0) {
                ws.add(Math.floor(d / DAYS_WEEK))
            }
        }
    }
    return ws.size
}

/**
 * 一組逐日單數與損益對另一組之時間統計:先以整段期間之單數比(ratio = Σobs.orders ÷ Σref.orders)換算 ref 之損益再逐日相減,以 w-statistic 之 blockSumTest(塊長 7、14、28 日)估總和之標準誤
 * excess 為調整後之逐日超額之總和(單位同輸入之損益,不是等效年化);pTime 為單尾(檢 excess 大於 0);blocks 為三種塊長各自之結果,seTime 等取標準誤最大之塊長者
 * 完整之週或 obs 有單之週少於 8、逐日超額全同或只剩捨入殘差者:seTime、zTime、pTime、block、df 為 null(無從估計;不視為顯著);兩組皆無單、或 obs 有單而 ref 無單(無從調整)者回 null
 *
 * @param {Object} obs 輸入成品 { orders, pnl }(皆為一日一個有限數之陣列或定型陣列、等長;無單之日為 0;依時間先後)
 * @param {Object} ref 輸入對照組 { orders, pnl }(同上,與 obs 等長;多抽者為各抽之平均)
 * @param {Integer} [nWhole=obs.pnl.length] 輸入評估期間之整日數(計完整之週用;末日只有一部分在評估期間內者給陣列長度減 1),預設為陣列長度
 * @returns {Object|null} 回傳 { excess, ratio, seTime, zTime, pTime, block, df, nWeeks, nActive, blocks: [{ block, se, df, pTime }] }(值四捨五入至 6 位小數;pTime 不小於 0.000001)或 null
 * @example
 * let obs = { orders: Array.from({ length: 84 }, () => 1), pnl: Array.from({ length: 84 }, (_, d) => (d % 7 === 0 ? 1 + Math.floor(d / 7) % 4 : 0)) }
 * let ref = { orders: Array.from({ length: 84 }, () => 1), pnl: Array.from({ length: 84 }, () => 0) }
 * let t = timeStatOf(obs, ref)
 * // => t.excess 30, t.ratio 1, t.seTime 3.904044, t.zTime 7.68434, t.pTime 0.000005, t.block 7, t.df 11, t.nWeeks 12, t.nActive 12
 */
let timeStatOf = (obs, ref, nWhole = obs.pnl.length) => statOf(adjSideOf({ orders: obs.orders, pnl: obs.pnl, nullOrders: ref.orders, nullPnl: ref.pnl }), activeOf([obs.orders], obs.pnl.length), nWhole)

/**
 * 成品對隨機組之分側時間統計與逐週值:輸入為逐日收集之累計(各相位依日曆日對齊後相加;一日 4 欄 [做多單數, 做多損益, 做空單數, 做空損益]),除以相位數(隨機組另除以抽數)後逐側以單數比調整,再逐日相減;合計為兩側調整後相加
 * 某側成品與隨機組皆無單者,該側為 null;某側成品有單而隨機組無單者(無從調整),該側與合計皆為 null
 *
 * @param {Float64Array} obs 輸入成品之逐日累計(長度 nDays × 4)
 * @param {Array<Float64Array>} draws 輸入各抽之逐日累計(各抽一個陣列,長度同 obs;至少一抽)
 * @param {Integer} nPhase 輸入相位數
 * @param {Integer} [nWhole=nDays] 輸入評估期間之整日數(計完整之週用;末日只有一部分在評估期間內者為 nDays - 1),預設為 nDays
 * @returns {Object} 回傳 { time: { both, long, short, ver }, week: { days, long, short, excess } };time 之各側同 timeStatOf 之回傳(both 之 ratio 為兩側合計之單數比)、ver 為 TIME_STAT_VERSION;week 之各側為 { orders, pnl, nullOrders, nullPnl }(未調整之逐週值;每週 7 日,自第 0 日起切;末週可不足 7 日;未四捨五入)或 null(兩者皆無單),excess 為調整後之逐週合計超額(由已歸零之逐日超額每 7 日一加;逐日皆為 0 者亦皆為 0;兩側皆無單或無從調整者為 null)
 * @example
 * let { time, week } = sideTimeOf(obs, draws, 7)
 */
let sideTimeOf = (obs, draws, nPhase, nWhole = Math.floor(obs.length / DAY_COLS)) => {
    let T = Math.floor(obs.length / DAY_COLS)
    let nD = draws.length
    //nul, 隨機組之逐日累計(各抽之和)
    let nul = new Float64Array(obs.length)
    for (let a of draws) {
        for (let i = 0; i < nul.length; i++) {
            nul[i] += a[i]
        }
    }
    //colOf, 一欄之逐日值(k = 除數)
    let colOf = (a, c, k) => Float64Array.from({ length: T }, (_, d) => a[d * DAY_COLS + c] / k)
    let sideOf = (c) => ({ orders: colOf(obs, c, nPhase), pnl: colOf(obs, c + 1, nPhase), nullOrders: colOf(nul, c, nPhase * nD), nullPnl: colOf(nul, c + 1, nPhase * nD) })
    //weekOf, 逐日值依第 0 日起每 7 日一加(不四捨五入: 捨入至固定位數者, 乘回單數比後之差會被 timeFamilyOf 當成超額, 損益量級小者則整段成為 0)
    let nW = Math.ceil(T / DAYS_WEEK)
    let weekOf = (v) => {
        let w = new Array(nW).fill(0)
        for (let d = 0; d < T; d++) {
            w[Math.floor(d / DAYS_WEEK)] += v[d]
        }
        return w
    }
    let [l, s] = [sideOf(0), sideOf(2)]
    let [al, as] = [adjSideOf(l), adjSideOf(s)]
    let ab = adjBothOf(al, as)
    let weekSide = (a, v) => (a.kind === 'none' ? null : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, weekOf(x)])))
    //excess, 逐週之合計超額: 取自已歸零之逐日超額, 相加後再以逐日之界線(ZERO_REL × 逐日之 scale)歸零一次
    //  —— 週內大賺大賠互抵者, 逐週損益自己之量級可遠小於逐日者; 由逐週值自行推算超額與界線, 會把理論上為 0 者之捨入殘差當成超額
    let excess = ab.kind === 'ok' ? seriesOf({ x: weekOf(seriesOf(ab)), scale: ab.scale }) : null
    return {
        time: { both: statOf(ab, activeOf([l.orders, s.orders], T), nWhole), long: statOf(al, activeOf([l.orders], T), nWhole), short: statOf(as, activeOf([s.orders], T), nWhole), ver: TIME_STAT_VERSION },
        week: { days: T, long: weekSide(al, l), short: weekSide(as, s), excess },
    }
}

/**
 * 分側時間統計之一行說明(命令列與節點文件共用同一寫法):各項為超額、單數比(偏離 1 逾 10% 者註明)、標準誤、z、p、塊長與三種塊長各自之 p;無從估計者註明原因,依門檻判定之結論隨塊長改變者註明
 *
 * @param {Object} t 輸入 sideTimeOf 之 time(即 metrics.nullSideAct.time)
 * @param {Number} [pMax=0.05] 輸入判定用之 p 之門檻(settings.score.ladder1.timeP,未給者 nullP),預設0.05
 * @returns {String} 回傳文字;t 非物件者回空字串
 * @example
 * let s = timeTextOf(m.nullSideAct.time, 0.05)
 */
let timeTextOf = (t, pMax = 0.05) => {
    if (!t || typeof t !== 'object') {
        return ''
    }
    let one = (nm, x) => {
        if (!x) {
            //合計有值 ⇒ 該側確為無單; 合計亦無值 ⇒ 至少一側成品有單而隨機組無單, 或整體無單
            return `${nm} ${t.both ? '無單' : '無單,或隨機組無單而無從按單數調整'}`
        }
        let head = `${nm} 損益超額 ${x.excess}(單數比 ${x.ratio.toFixed(2)}${r6(Math.abs(x.ratio - 1)) > RATIO_TOL ? ',與隨機組相差逾 10%、已按單數調整' : ''})`
        if (x.pTime === null) {
            let why = x.nWeeks < TIME_MIN_WEEKS ? `完整之週只有 ${x.nWeeks} 週,少於 ${TIME_MIN_WEEKS} 週` : (x.nActive < TIME_MIN_WEEKS ? `有單之週太少(${x.nActive} 週,少於 ${TIME_MIN_WEEKS} 週)` : '超額無起伏')
            return `${head}、無從估計:${why}`
        }
        let ps = x.blocks.filter((b) => b.pTime !== null)
        let split = ps.some((b) => b.pTime <= pMax) && ps.some((b) => b.pTime > pMax)
        return `${head}、時間標準誤 ${x.seTime}、z ${x.zTime.toFixed(2)}、p ${pTextOf(x.pTime)}(塊長 ${x.block} 日、自由度 ${x.df}、共 ${x.nWeeks} 週、有單 ${x.nActive} 週;各塊長之 p:${x.blocks.map((b) => `${b.block} 日 ${pTextOf(b.pTime)}`).join('、')}${split ? `;以 ${pMax} 判定之結論隨塊長改變` : ''})`
    }
    return [one('合計', t.both), one('做多', t.long), one('做空', t.short)].join(' | ')
}


export { timeStatOf, sideTimeOf, timeTextOf, pTextOf, adjSideOf, adjBothOf, seriesOf, activeOf, TIME_STAT_VERSION, TIME_BLOCKS, TIME_MIN_WEEKS, DAYS_WEEK, DAY_COLS, ZERO_REL }
export default timeStatOf
