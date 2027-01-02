import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import genKLinesTpSl from 'w-trade-backtest/src/genKLinesTpSl.mjs'
import settleOrderPnl from 'w-trade-backtest/src/settleOrderPnl.mjs'
import isenum from 'wsemi/src/isenum.mjs'
import iseint from 'wsemi/src/iseint.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import istime from 'wsemi/src/istime.mjs'
import fsReadJson from 'wsemi/src/fsReadJson.mjs'
import fsGetAbsPath from 'wsemi/src/fsGetAbsPath.mjs'
import fsCreateFolder from 'wsemi/src/fsCreateFolder.mjs'
import fsDeleteFileSafe from 'wsemi/src/fsDeleteFileSafe.mjs'
import fsWriteTextAtomic from 'wsemi/src/fsWriteTextAtomic.mjs'
import fsWriteBufferAtomic from 'wsemi/src/fsWriteBufferAtomic.mjs'
import chkFsResult from 'wsemi/src/chkFsResult.mjs'
import getErrorMessage from 'wsemi/src/getErrorMessage.mjs'
import isPlainObj from 'wsemi/src/isPlainObj.mjs'
import strTruncate from 'wsemi/src/strTruncate.mjs'
import { normUnit, unitKeyOf } from './unit.mjs'
import { normBarHours } from './barGrid.mjs'
import { sectOf } from './cfgNum.mjs'


//訂單帳本之建置: 把策略庫之每隻策略於 [數據起點, endTime) 之逐張訂單(進場棒、出場棒、每單位損益)一次算出並存成緊湊二進位
//  觸發與結算語義 = w-trade-backtest 之 buildStrategyFastSession / runStrategy(每根 K 棒全部條件成立即以 Close 進場一單;
//    出場為其後先觸之止盈或止損線, 同根同觸先判止損; 期末仍未觸者為未結: ext = -1, pnl = 0)
//  K 線於 endTime 截斷(不含)⇒ 帳本不含 endTime 之後之任何資訊(訓練期帳本即不含回測期 / 保留期)
//  每單位損益 = settleOrderPnl(mode, 1, 進場價, 出場價, rFee)(含進出兩次手續費)
//  靜態欄只收結構屬性(方向、tp、sl、因子數、因子、各條件之比較方向與門檻、求解時之成交數與其級距);不收樣本內績效欄(年化、勝率等)以免訓練期評估被樣本內擬合值污染
//  帳本鍵(meta.key)只由訂單內容決定: 加靜態欄 / 因子序列欄 / 外部序列欄不改鍵(既有之評估結果仍對得上)
//  外部序列(選配; 規則 R-EV-34): 策略庫以外之標的自身序列, 由使用端備成與因子檔同格式之檔(<名>.json = [{ time, value }])置於 seriesDir, 建帳本時對位到 K 棒;
//    time = 棒之開盤時間(與 K 線之 time 同一字串約定), 該值視為「於該棒收盤時已得知」⇒ 決策棒 b 只見棒序 < b(見 ctx.series); 量在該棒收盤後才得知者, 使用端須自行標在其後之棒
//  基礎單位(選配; 規則 R-EV-43; 見 ./unit.mjs、./unitNotional.mjs〔給了 unit 才動態匯入〕): 給 unit = { rule, buffer, uIni } 時另存每根棒之基礎單位名義(unit.f64; = calcBaseUnitQuantity(該棒收盤價, rule, { buffer }).notional),
//    meta.unit 記交易規則、緩衝與研究用本金, 交易規則與緩衝入帳本鍵(規則改變 ⇒ 鍵改變); 每單位損益(pnl)照存、不變(每單之損益(u) = pnl × 進場棒之名義, 由評估器計算)
//    單一策略之峰值名義(只記錄, 不設門檻、不中止): 每隻策略於帳本全期之最大同時持倉名義(其單於 [進場棒, 出場棒) 持倉; 未結者持倉至期末);
//      meta.unitStat 記其最大者與其策略、超過 uIni 之隻數(恰等於者不算)與峰值最高之至多 10 隻之檔名; 記錄列一行最大者與隻數(超過者 0 亦列)—— 研究用本金之「超過即中止」只施於挑選後之持倉組合(評估器; 見 ./evalCore.mjs)
//    未給 ⇒ 帳本之各檔與鍵與未加入本功能時逐位相同(重建於同一資料夾時移除舊之 unit.f64)
//  每根之時長(規則 R-EV-44): barHours 須整除 24 小時(每日棒數為整數; 例 1、2、4、6、12、24), 不合者於讀任何檔之前拋錯; 數字字串通過即轉為數值;
//    策略檔帶 settings.intervalSec(每根秒數之宣告)者須等於 barHours × 3600, 不合者拋錯(不寫出; 防混入另一週期之策略); 未帶者不檢
//    外部序列對不到棒之比例上限 seriesOffGridMax(選配; 0 ~ 1): 給者, 任一序列之「時間落在帳本範圍內而對不到棒之開盤時間」之列占比超過即拋錯(不寫出); 未給 ⇒ 只記錄(行為不變)
//  範圍之參數(規則 R-EV-65): endTime 與 startTime 須為 YYYY-MM-DDTHH:mm:ss(K 線檔各列之 time 亦須為此格式: 取捨以字串比較, 格式不同者會多收或少收 K 線); limit 給了而非非負整數、
//    seriesDir 給了而非非空字串者拋錯, 不當成未給(未給 = 全庫、不建入外部序列); endTime、startTime、limit、seriesDir 於讀任何檔之前檢查
//  帳本之起點 startTime(選配; 規則 R-EV-45; 與 endTime 對稱, 含): K 線取 startTime ≤ time < endTime, time0 = startTime —— 策略庫之 K 線因因子之暖機而早於求解窗(訓練期)之起點者, 帳本得自求解窗起點起算
//    (不給 ⇒ 自 K 線檔之第一根起, 帳本與未加入本功能時逐位相同); 須為 K 線檔內某一根之開盤時間(與 K 線同一字串格式)且早於 endTime, 不合者於寫出之前拋錯; 起點之後之 K 線不滿 100 根者拋 invalid startTime: must leave at least 100 bars before endTime;
//    給了起點之帳本 ≡ 未給者「只留進場棒 ≥ 起點所對應之棒、棒序平移」: 進場棒、出場棒(未結者仍為 -1)、損益逐單相同, 逐棒之欄(因子、外部序列、K 線、基礎單位名義)為原欄之切片(first-touch 只依該棒之後之 K 線, 名義只依該棒之收盤價);
//    帳本鍵之雜湊輸入含 time0 與棒數與逐單之進場棒 ⇒ 起點不同之帳本其鍵必不同, 不須另加輸入(未給者之雜湊輸入不變); meta.startTime 只在給了起點時才有
//  一致性核對(meta.check): 策略檔之 numTrade(頂層之數字為先; 頂層未帶者取 summary.numTrade 之數字為後備; 兩者皆無者不核對)為求解窗 [summary.timeOhlcStart, summary.timeOhlcEnd] 內之進場數 ⇒ 帳本只計同窗(起點棒 ≤ 進場棒 ≤ 終點棒)者與之比; 未帶起點欄者自第 0 根;
//    起點不在本帳本之棒上(早於帳本起點, 即帳本未涵蓋完整之求解窗; 或不在棒之開盤時間; 含空字串與非字串)者不納入核對(不計入 compared; 隻數記於 meta.check.skipped 並於記錄註明
//    〔附第一個被略過者之檔名與其起點欄; 全數略過者以 WARN 起首〕; 無此情形時 meta.check 不含該鍵, 讀者以「缺 = 0」處理)
//  缺值(規則 R-EV-63; 與回測套件同一口徑): K 線各欄與因子值為 null、空字串或其他不能轉為有限數者(數字字串不是缺值)一律為 NaN, 不當成 0 ——
//    因子: 「有此時間點而值為缺值」⇒ 只有用到它之條件不成立, 同組 or 之其他條件為真者仍進場; 「無此時間點」(含未對到者)⇒ 該棒對用到該因子之策略整棒略過;
//    收盤為缺值之棒不進場(給 unit 者, 該棒之基礎單位名義存 NaN: 該棒沒有單; 有收盤而非正者仍拋錯); 高價或低價為缺值之棒, 用到該值之止盈或止損視為未觸發, 另一側照常; 開盤與成交量只影響 K 線欄(px.f64);
//    資料有缺值者, 帳本鍵另含缺值之位置(K 線各欄、各因子各在哪幾根棒; 位置不同即內容不同 ⇒ 不得同鍵); 沒有缺值者各檔與鍵不變
//  策略檔之數值(規則 R-EV-63 ⑧; 與回測套件同一口徑): 門檻 conds[].th 未給或 null 為 0; 費率 settings.rFee 未給或 null 為 0.0005; 止盈 settings.rTakeProfit 與止損 settings.rStopLoss 未給或 null 為不設(該線永不觸及);
//    皆收數字字串(轉為數值後才使用), 其餘無效者(費率另含負數; 止盈與止損另含 0 與負數)於寫出之前拋錯, 不改用預設
//    比較方向 conds[].sym 未給為 '>'、組合 conds[].opr 未給或 null 為 'and'; 給了而不是 '>' 或 '<'(sym 含 null)、不是 'and' 或 'or' 者拋錯(規則 R-EV-65; 原: 其他之 sym 一律當 '<'、其他之 opr 一律當 'and')
//    入帳本鍵者(鍵之其餘輸入不含這些值): 有效費率不等於 0.0005 之各策略之費率(數值; 損益依之); 止盈或止損以數字字串給或不設之各策略之兩值(字串原以字串相加算出場價, 內容改變 ⇒ 不得同鍵); 沒有這兩類者鍵不變
/**
 * 帳本格式版本號, 併入帳本鍵(meta.key)之雜湊與 meta.version
 *
 * @type {Number}
 */
let LEDGER_VERSION = 1

//帳本終點不合之訊息(規則 R-EV-65; 不帶輸入值)
let END_TIME_MSG = 'invalid endTime: must be a time string YYYY-MM-DDTHH:mm:ss (no milliseconds and no time zone)'
//K 線檔不合之訊息(規則 R-EV-65): 讀不到、不是 JSON、不是陣列(前者)與時間格式(後者)
let OHLC_FILE_MSG = 'invalid keyOhlc: must be the name of a readable JSON file (an array of bars) in the ohlc folder of libraryRoot'
let OHLC_TIME_MSG = 'invalid keyOhlc: must be the name of a K-line file whose bar times are all in the format YYYY-MM-DDTHH:mm:ss'
//帳本起點不合之訊息(規則 R-EV-45; 型別不合與「不是 K 線之棒」「不早於 endTime」共用; 不帶輸入值)
let START_TIME_MSG = 'invalid startTime: must be the open time of a bar of the K lines (a time string in the same format as the K lines) and earlier than endTime'
//起點之後(至 endTime 之前)之 K 線不滿 100 根之訊息(只於給了起點時用; 未給者沿用 K 線過少之原訊息; 不帶輸入值)
let START_FEW_MSG = 'invalid startTime: must leave at least 100 bars before endTime'

//dataNum, 策略庫之資料內單一欄位之數值, 缺值為 NaN(規則 R-EV-63)
//  不可直接存入 Float64Array 或以 Number() 轉換: null、空字串、空陣列會成為 0, true 會成為 1, 而被當成有效值
let dataNum = (v) => (isenum(v) ? Number(v) : NaN)

//FEE_DEF, 費率之預設(有效費率等於此值者不入帳本鍵)
let FEE_DEF = 0.0005
//LINE_NONE, 不設止盈或止損之值: 存於 tp.f32、sl.f32 亦為 Infinity(排序時居該側之末; 比較恆為「較寬」)
let LINE_NONE = Infinity

//setNumOf, 策略檔之一個數值設定(規則 R-EV-63 ⑧): 未給(undefined 或 null)取 def; 數字原樣(含 -0)、數字字串轉為數值; 其餘(含不合 opt 之範圍者)拋錯(訊息不帶輸入值)
let setNumOf = (rd, key, def, desc, opt) => Number(rd.strict(key, def, (v) => isenum(v, opt), desc))

//readJsonReq, 讀取一個必要之 JSON 檔: 讀不到或不是 JSON ⇒ 拋固定訊息(不帶路徑; 錯誤帶原系統錯誤碼)
let readJsonReq = (fp, msg) => chkFsResult(fsReadJson(fp), msg)

//listJson, 資料夾內之 .json 檔名(依字典序); 讀不到 ⇒ 拋固定訊息(不帶路徑)
let listJson = (fd, msg) => {
    let fns
    try {
        fns = fs.readdirSync(fd)
    }
    catch (err) {
        throw Object.assign(new Error(msg), { code: err.code })
    }
    return fns.filter((f) => f.endsWith('.json')).sort()
}

//strategyOf, 一隻策略檔之設定(檢查並轉換; 未給者取預設): { md, rtp, rsl, fee, bLineNum, conds: [{ key, gt, th, isOr }] }
//  不合者拋 invalid <欄> of strategy <檔名>: must be …(不帶輸入值; 檔名於 catch 補上 —— 讀取器之名稱有字數上限, 不能含檔名)
//  condKeyOk(key) 為因子名是否在因子夾; barSec 為每根秒數
let strategyOf = (s, file, barSec, condKeyOk) => {
    try {
        let rs = sectOf(s === undefined || s === null ? NaN : s, 'content')
        let md = rs.read('mode')
        if (md !== 'long' && md !== 'short') {
            throw new Error('invalid mode: must be long or short')
        }
        let st = sectOf(rs.read('settings'), 'settings')
        //每根秒數之宣告(規則 R-EV-44): 有帶者須等於 barHours × 3600(數字或數字字串); 未帶者不檢
        let isec = st.read('intervalSec')
        if (isec !== undefined && isec !== null && !(isenum(isec) && Number(isec) === barSec)) {
            throw new Error('invalid settings.intervalSec: must equal barHours * 3600')
        }
        let rtp = setNumOf(st, 'rTakeProfit', LINE_NONE, 'a positive number', { gt: 0 })
        let rsl = setNumOf(st, 'rStopLoss', LINE_NONE, 'a positive number', { gt: 0 })
        let fee = setNumOf(st, 'rFee', FEE_DEF, 'a non-negative number', { min: 0 })
        let bLineNum = typeof st.read('rTakeProfit') === 'number' && typeof st.read('rStopLoss') === 'number'
        let conds = rs.read('conds')
        if (!Array.isArray(conds) || conds.length === 0) {
            throw new Error('invalid conds: must be a non-empty array')
        }
        //條件數存於 nkeys.u8(一個位元組): 更多者會被存成除以 256 之餘數(規則 R-EV-66 ③)
        if (conds.length > 255) {
            throw new Error('invalid conds: must have at most 255 items')
        }
        conds = conds.map((c, i) => {
            let rc = sectOf(c === undefined || c === null ? NaN : c, `conds[${i}]`)
            let key = rc.read('key')
            if (!condKeyOk(key)) {
                throw new Error(`invalid conds[${i}].key: must be a factor in the param folder`)
            }
            //比較方向: 未給(undefined)為 '>'; null 不是未給(舊資料之 null 曾被當成 '<', 改當 '>' 會使方向靜默反轉; 與回測套件同一口徑)
            if (rc.read('sym') === null) {
                throw new Error(`invalid conds[${i}].sym: must be one of '>', '<'`)
            }
            let sym = rc.strictEnum('sym', '>', ['>', '<'])
            let opr = rc.strictEnum('opr', 'and', ['and', 'or'])
            return { key, gt: sym === '>', th: setNumOf(rc, 'th', 0, 'a finite number'), isOr: opr === 'or' }
        })
        return { md, rtp, rsl, fee, bLineNum, conds }
    }
    catch (err) {
        let m = /^invalid ([^:]+): (.*)$/.exec(getErrorMessage(err))
        if (m === null) {
            throw err
        }
        throw new Error(`invalid ${m[1]} of strategy ${file}: ${m[2]}`)
    }
}

//notionalRangeOf, 各棒之基礎單位名義之最小與最大(略過收盤缺值之棒之 NaN); 一根也沒有者皆為 null
let notionalRangeOf = (uN) => {
    let vs = uN.filter((v) => !Number.isNaN(v))
    return vs.length ? [vs.reduce((a, v) => Math.min(a, v)), vs.reduce((a, v) => Math.max(a, v))] : [null, null]
}

//numBarOf, 一根 K 線各欄之數值(缺值 NaN); 建帳本與策略之側寫(src/profile/profileBuild.mjs)核對 K 線檔時共用, 兩邊須為同一口徑
/**
 * 一根 K 線之時間與開高低收量之數值; 缺值(null、undefined、空字串、布林、物件與其他不能轉為有限數者)為 NaN, 數字字串轉為數字
 *
 * @param {Object} r 輸入 K 線物件 { time, Open, High, Low, Close, Volumn }
 * @returns {Object} 回傳同鍵之物件, 各欄為數字或 NaN
 * @example
 * let b = numBarOf({ time: '2024-01-01T00:00:00', Open: '1.5', High: 2, Low: null, Close: 1.8, Volumn: 0 })
 * // => { time: '2024-01-01T00:00:00', Open: 1.5, High: 2, Low: NaN, Close: 1.8, Volumn: 0 }
 */
let numBarOf = (r) => ({
    time: r.time,
    Open: dataNum(r.Open),
    High: dataNum(r.High),
    Low: dataNum(r.Low),
    Close: dataNum(r.Close),
    Volumn: dataNum(r.Volumn) + 0, //加 0: -0 存為 0
})

let clsOf = (k) => k.indexOf('index_') === 0 ? 1 : (k.indexOf('_vbs_') >= 0 ? 2 : 0) //0 一般類、1 指數類、2 成交量類

let grow = (Ctor, cap) => {
    let a = new Ctor(cap)
    let n = 0
    return {
        push: (v) => {
            if (n >= a.length) {
                let b = new Ctor(a.length * 2)
                b.set(a)
                a = b
            }
            a[n++] = v
        },
        size: () => n,
        done: () => a.subarray(0, n),
    }
}

//rmFile, 移除帳本夾內之一個舊檔(不存在者不動; 失敗 ⇒ 拋固定訊息, 只帶檔名)
let rmFile = (fp) => chkFsResult(fsDeleteFileSafe(fp), `failed to remove the old ledger file ${path.basename(fp)}`)

//writeBin, 寫出一個定型陣列(同夾暫存檔再改名; 失敗 ⇒ 拋固定訊息, 只帶欄之檔名)
let writeBin = (fp, ta) => chkFsResult(fsWriteBufferAtomic(fp, new Uint8Array(ta.buffer, ta.byteOffset, ta.byteLength)), `failed to write the ledger file ${path.basename(fp)}`)

//外部序列之名稱: 英文字母起首, 其後英數或底線, 至多 32 字(作為 ctx.series 之引數與檔名; 底線起首者為略過之檔, 故不在其內)
let RE_SERIES_NAME = /^[A-Za-z][A-Za-z0-9_]{0,31}$/

//alignSeries, 把一條外部序列對位到 K 棒(純函數; 規則 R-EV-34)
/**
 * 把一條外部序列 [{ time, value }] 對位到 K 棒: time 為棒之開盤時間(與 K 線之 time 同一字串約定), 對不到棒之列略過; 值須為有限數(數字或非空白之數字字串), 其餘一律略過; 未被填入之棒為 NaN
 * 同一時間有多筆有效值且相異者(互相矛盾): 該棒取缺值 NaN(收嚴; 結果與列之順序無關), 值相同者無影響; 無效之列視為未列; K 線已於 endTime 截斷者, 時間 ≥ endTime 之列自然對不到棒 ⇒ 帳本內之序列不含「時間標記在 endTime 以後」之列所帶之值
 * 選配之 stat 物件(輸入 endTime、time0 為字串者才分類)於呼叫後填入計數, 供建帳本時提示: rows(列數)、matched(對到棒之列)、invalid(非物件之列與值無效之列)、afterEnd(對不到棒且時間 ≥ endTime)、beforeStart(對不到棒且時間 < time0)、offGrid(其餘對不到棒者; 多為時間字串格式與 K 線不同或不在棒之開盤時間)、offGridSample(第一個 offGrid 之時間)、conflict(多筆相異值而取缺值之棒數)、conflictSample(第一個之時間)
 *
 * @param {Array} arr 輸入序列陣列, 各元素為 { time, value }; 非陣列者視為空序列
 * @param {Map} kpTimeInd 輸入「棒之時間字串 → 棒序號」之對照
 * @param {Integer} n 輸入 K 棒數
 * @param {Object} [stat=null] 輸入計數物件(選配; 可帶 endTime、time0 字串; 呼叫後填入各計數),預設null
 * @returns {Float64Array} 回傳長度 n 之序列(缺值 NaN)
 * @example
 * let a = alignSeries([{ time: '2024-01-01T00:00:00', value: 1.5 }], new Map([['2024-01-01T00:00:00', 0]]), 1)
 */
let alignSeries = (arr, kpTimeInd, n, stat = null) => {
    let a = new Float64Array(n).fill(NaN)
    let st = stat && typeof stat === 'object' ? stat : null
    if (st) {
        Object.assign(st, { rows: 0, matched: 0, invalid: 0, afterEnd: 0, beforeStart: 0, offGrid: 0, offGridSample: null, conflict: 0, conflictSample: null })
    }
    let conf = null //有多筆相異值之棒(1); 一旦矛盾即維持缺值, 後續同棒之列不得再填入 ⇒ 結果與列之順序無關
    for (let v of (Array.isArray(arr) ? arr : [])) {
        if (st) {
            st.rows++
        }
        if (!v || typeof v !== 'object') {
            if (st) {
                st.invalid++
            }
            continue
        }
        let ind = kpTimeInd.get(v.time)
        if (ind === undefined) {
            if (st) {
                let isStr = typeof v.time === 'string'
                if (isStr && typeof st.endTime === 'string' && v.time >= st.endTime) {
                    st.afterEnd++
                }
                else if (isStr && typeof st.time0 === 'string' && v.time < st.time0) {
                    st.beforeStart++
                }
                else {
                    st.offGrid++
                    if (st.offGridSample === null) {
                        st.offGridSample = String(v.time)
                    }
                }
            }
            continue
        }
        if (st) {
            st.matched++
        }
        //只收數字與十進位之數字字串(同因子與 K 線, 見 dataNum; 十六進位等寫法為無效列; 規則 R-EV-66 ②)
        let x = dataNum(v.value)
        if (Number.isFinite(x)) {
            if (conf !== null && conf[ind] === 1) {
                continue
            }
            if (!Number.isNaN(a[ind]) && a[ind] !== x) {
                //同一時間之兩個有效值相異(互相矛盾): 取缺值(原則: 遇衝突取最嚴之解讀, 不靜默擇一)
                if (conf === null) {
                    conf = new Uint8Array(n)
                }
                conf[ind] = 1
                a[ind] = NaN
                if (st) {
                    st.conflict++
                    if (st.conflictSample === null) {
                        st.conflictSample = String(v.time)
                    }
                }
            }
            else {
                a[ind] = x === 0 ? 0 : x //-0 一律存為 0(位元組亦與列之順序無關)
            }
        }
        else if (st) {
            st.invalid++
        }
    }
    return a
}


/**
 * 建置訂單帳本: 把策略庫每隻策略於 [數據起點, endTime) 之逐張訂單一次算出並存成緊湊二進位
 * K 線於 endTime 截斷(不含); 語義與輸出欄見檔頭說明
 * K 線各欄與因子值之缺值(null、空字串與其他不能轉為有限數者; 數字字串不是缺值)不當成 0: 因子為缺值者用到它之條件不成立, 收盤為缺值之棒不進場, 高低價為缺值者用到該值之止盈或止損視為未觸發; 有缺值者於記錄提示, 帳本鍵另含其位置
 * 策略檔之 conds[].th 未給或 null 為 0、settings.rFee 未給或 null 為 0.0005、settings.rTakeProfit 與 settings.rStopLoss 未給或 null 為不設; 皆收數字字串, 其餘無效者(rFee 另含負數; 止盈與止損另含 0 與負數)拋 invalid conds[<i>].th of strategy <檔名>… 或 invalid settings.<欄> of strategy <檔名>…(不寫出)
 * 有效費率不等於 0.0005 者, 其費率入帳本鍵
 *
 * @param {Object} opt 輸入設定物件
 * @param {String} opt.libraryRoot 輸入策略庫根資料夾路徑(其下需有 ohlc、param、strategies 子資料夾)
 * @param {String} opt.keyOhlc 輸入K線檔鍵名(讀取 libraryRoot/ohlc/<keyOhlc>.json)
 * @param {String} opt.endTime 輸入截止時間字串(YYYY-MM-DDTHH:mm:ss, 無時區、無毫秒, 不含; 不合者於讀任何檔之前拋 invalid endTime…; K 線檔各列之 time 亦須為此格式, 不合者拋 invalid keyOhlc…)
 * @param {String} [opt.startTime=null] 輸入帳本起點時間字串(無時區, 含; 選配; 規則 R-EV-45): 給者, K 線取 startTime ≤ time < endTime、帳本之 time0 = startTime; 須為 K 線檔內某一根之開盤時間(與 K 線同一字串格式)且早於 endTime, 不合者於寫出之前拋 invalid startTime…(起點之後之 K 線不滿 100 根者亦然); 型別不合(非字串或無法解析)者於讀任何檔之前拋出,預設null(自 K 線檔之第一根起; 帳本與未加入本功能時逐位相同)
 * @param {String} opt.outDir 輸入帳本輸出資料夾路徑
 * @param {Number} [opt.barHours=4] 輸入每根K棒小時數(須整除 24 小時; 數字或數字字串; 不合者於讀任何檔之前拋 invalid barHours…),預設4
 * @param {Integer} [opt.limit=0] 輸入只取前幾隻策略(0為全部; 整數或整數字串; 給了而非非負整數者於讀任何檔之前拋 invalid limit…),預設0
 * @param {String} [opt.seriesDir=null] 輸入外部序列資料夾路徑(選配; 其下每個 <名>.json 為一條序列 [{ time, value }], time 為K棒之開盤時間, 檔名以底線起首者略過; 名稱須英文字母起首、其後英數或底線、至多32字),預設null(不建入; 資料夾不存在者亦不建入並於記錄註明; 給了而非非空字串者於讀任何檔之前拋 invalid seriesDir…)
 * @param {Object} [opt.unit=null] 輸入基礎單位之設定(選配; 規則 R-EV-43){ rule: { stepSize, minQty, minNotional, asOf?, source? }, buffer = 0.1, uIni }: 給者另存每根棒之基礎單位名義(unit.f64; 收盤為缺值之棒為 NaN)、meta.unit 與 meta.unitStat, 交易規則與緩衝入帳本鍵; 單一策略之全期最大同時持倉名義只記錄(最大者與超過 uIni 之隻數; 不拋錯、照寫出); 不合者拋 invalid unit…之錯誤,預設null(不啟用; 帳本與未加入本功能時逐位相同)
 * @param {Number} [opt.seriesOffGridMax=null] 輸入外部序列對不到棒之比例上限(0 ~ 1; 數字或數字字串; 選配; 規則 R-EV-44): 給者, 任一序列之時間落在帳本範圍內而對不到棒之列之占比超過即拋 invalid series…(不寫出); 不合者於讀任何檔之前拋 invalid seriesOffGridMax…,預設null(只記錄; 行為不變)
 * @param {Function} [opt.log=console.log] 輸入記錄函數,預設console.log
 * @returns {Promise<Object>} 回傳Promise,resolve為帳本 meta 物件(含 version、key、endTime、time0、nBars、nStrategies、nOrders、nUnsettled、check、keyNames、seriesNames 等; 給 startTime 者另含 startTime; 給 unit 者另含 unit、unitStat; check 於有策略因求解窗起點不在帳本之棒上而未納入核對時另含 skipped)
 * @example
 * let meta = await buildLedger({ libraryRoot: './data/library', keyOhlc: 'BTCUSDT_4h', endTime: '2024-01-01T00:00:00', outDir: './data/ledger/eval' })
 * let meta2 = await buildLedger({ libraryRoot: './data/library', keyOhlc: 'BTCUSDT_4h', startTime: '2022-07-01T00:00:00', endTime: '2024-01-01T00:00:00', outDir: './data/ledger/eval' })
 */
let buildLedger = async ({ libraryRoot, keyOhlc, endTime, startTime = null, outDir, barHours = 4, limit = 0, seriesDir = null, unit = null, seriesOffGridMax = null, log = console.log }) => {

    let t0 = Date.now()
    //每根之時長與外部序列之門檻(規則 R-EV-44): 先於讀任何檔檢查; barHours 通過即轉為數值(其後一律用轉換值)
    barHours = normBarHours(barHours, 'barHours')
    let barSec = Math.round(barHours * 3600)
    let offGridMax = null
    if (seriesOffGridMax !== undefined && seriesOffGridMax !== null) {
        offGridMax = isenum(seriesOffGridMax, { min: 0, max: 1 }) ? Number(seriesOffGridMax) : NaN
        if (!(offGridMax >= 0 && offGridMax <= 1)) {
            throw new Error('invalid seriesOffGridMax: must be a number from 0 to 1')
        }
    }
    //範圍之參數(規則 R-EV-65): 先於讀任何檔檢查; 給了而無效即拒絕(endTime 之毫秒會使以字串比較之截斷多收一根; limit、seriesDir 之無效值原當成未給 = 全庫、不建入外部序列)
    if (!istime(endTime)) {
        throw new Error(END_TIME_MSG)
    }
    limit = limit === undefined || limit === null ? 0 : (iseint(limit, { min: 0 }) ? Number(limit) : NaN)
    if (!(limit >= 0)) {
        throw new Error('invalid limit: must be a non-negative integer (0 for all strategies)')
    }
    if (seriesDir !== undefined && seriesDir !== null && !isestr(seriesDir)) {
        throw new Error('invalid seriesDir: must be a non-empty string')
    }
    //帳本之起點(規則 R-EV-45; 選配): 型別於讀任何檔之前檢查(格式同 endTime); 「是 K 線檔內某一根之開盤時間且早於 endTime」須讀 K 線檔才能判定, 於其後、任何寫出之前檢查; 訊息不帶輸入值
    let hasStart = startTime !== undefined && startTime !== null
    if (hasStart && !istime(startTime)) {
        throw new Error(START_TIME_MSG)
    }
    //基礎單位之設定(規則 R-EV-43): 先於讀任何檔檢查(不合者不耗時)
    let nu = normUnit(unit, 'unit')
    //相對路徑以呼叫當下之工作目錄定案(規則 R-PKG-18): 其後之動態匯入須等待, 其間行程改變工作目錄不影響讀寫之位置; 帳本之 meta.libraryRoot 與各記錄維持所給之原字串(given)
    let given = { libraryRoot, outDir, seriesDir }
    libraryRoot = fsGetAbsPath(libraryRoot)
    outDir = fsGetAbsPath(outDir)
    seriesDir = fsGetAbsPath(seriesDir)
    //每根棒之名義之函數(回測套件之 calcBaseUnitQuantity): 給了 unit 才動態匯入 ⇒ 未給者不依賴之; 相依之回測套件不含此函數(或其所匯入之相依缺漏)者拋 invalid unit…(不留載入失敗之堆疊; 原錯誤保留於 err.cause)
    let unitNotionalOf = null
    if (nu) {
        try {
            unitNotionalOf = (await import('./unitNotional.mjs')).unitNotionalOf
        }
        catch (err) {
            if (err && err.code === 'ERR_MODULE_NOT_FOUND') {
                throw new Error('invalid unit: must be used with a w-trade-backtest that provides calcBaseUnitQuantity and its dependencies (upgrade or reinstall w-trade-backtest)', { cause: err })
            }
            throw err
        }
    }

    //ohlc(於 endTime 截斷)
    let arrAll = readJsonReq(path.join(libraryRoot, 'ohlc', `${keyOhlc}.json`), OHLC_FILE_MSG)
    if (!Array.isArray(arrAll)) {
        throw new Error(OHLC_FILE_MSG)
    }
    if (!arrAll.every((r) => r && istime(r.time))) {
        throw new Error(OHLC_TIME_MSG)
    }
    //起點(規則 R-EV-45): 須為 K 線檔內某一根之開盤時間且早於 endTime(與 endTime 同樣以字串比較); 不合者於任何寫出之前拋錯
    if (hasStart && !(startTime < endTime && arrAll.some((r) => r.time === startTime))) {
        throw new Error(START_TIME_MSG)
    }
    //  各欄於此轉為數值(缺值 NaN; 規則 R-EV-63), 其後之 first-touch、進場價與 K 線欄皆用轉換後之值
    let arrOhlc = arrAll.filter((r) => (hasStart ? r.time >= startTime : true) && r.time < endTime).map(numBarOf)
    let n = arrOhlc.length
    if (n < 100) {
        if (hasStart) {
            throw new Error(START_FEW_MSG)
        }
        throw new Error(`K 線過少(${n}); endTime ${endTime}`)
    }
    let barMs = barHours * 3600000
    let time0 = arrOhlc[0].time
    for (let i = 1; i < n; i++) {
        if (Date.parse(`${arrOhlc[i].time}Z`) - Date.parse(`${arrOhlc[i - 1].time}Z`) !== barMs) {
            throw new Error(`K 線不連續: ${arrOhlc[i - 1].time} → ${arrOhlc[i].time}`)
        }
    }
    let C = new Float64Array(n)
    let kpTimeInd = new Map()
    for (let i = 0; i < n; i++) {
        C[i] = arrOhlc[i].Close
        kpTimeInd.set(arrOhlc[i].time, i)
    }
    log(`ohlc ${keyOhlc}: ${n} 根, ${time0} ~ ${arrOhlc[n - 1].time}(${hasStart ? `startTime ${startTime} 含; ` : ''}endTime ${endTime} 不含)`)
    //每根棒之基礎單位名義(規則 R-EV-43; 給 unit 者): 進場價 = 進場棒之收盤價 ⇒ 每單之名義 = uN[進場棒]
    let uN = nu ? unitNotionalOf(C, nu, arrOhlc.map((r) => r.time)) : null
    let [uMin, uMax] = nu ? notionalRangeOf(uN) : [null, null]
    //dN, 逐策略之持倉名義之差分(單一策略之峰值名義之記錄; 每隻策略算完即歸零重用)
    let dN = nu ? new Float64Array(n + 1) : null
    let uPeak = 0
    let uPeakFile = null
    let uOver = 0
    //uOverTop, 超過 uIni 者之峰值最高之至多 10 隻 [峰值, 策略序號](供核查; 峰值降冪、同值依策略序)
    let uOverTop = []
    if (nu) {
        log(`基礎單位: 交易規則 ${unitKeyOf(nu)}(步長|最小數量|最小名義價值|緩衝), 每根棒之名義 ${uMin === null ? '無(收盤皆為缺值)' : `${uMin} ~ ${uMax}u`}, 研究用本金 ${nu.uIni}u`)
    }

    //因子序列對位(缺值 NaN)
    let fdParam = path.join(libraryRoot, 'param')
    let keyNames = listJson(fdParam, 'invalid libraryRoot: must have a readable param folder').map((f) => f.slice(0, -5)).sort()
    let keyIdxOf = new Map(keyNames.map((k, i) => [k, i]))
    let aligned = new Array(keyNames.length)
    //missAt, 各因子「有此時間點而值為缺值」之棒(1; 沒有者為 null): 與「無此時間點」皆存為 NaN, 而進場之判定不同(規則 R-EV-63)
    let missAt = new Array(keyNames.length).fill(null)
    for (let i = 0; i < keyNames.length; i++) {
        let arr = readJsonReq(path.join(fdParam, `${keyNames[i]}.json`), `invalid factor file ${keyNames[i]}.json: must be a readable JSON file`)
        if (!Array.isArray(arr) || !arr.every((v) => isPlainObj(v))) {
            throw new Error(`invalid factor file ${keyNames[i]}.json: must be an array of { time, param } objects`)
        }
        let a = new Float64Array(n).fill(NaN)
        for (let v of arr) {
            let ind = kpTimeInd.get(v.time)
            if (ind !== undefined) {
                let y = dataNum(v.param)
                a[ind] = y
                if (Number.isNaN(y)) {
                    if (missAt[i] === null) {
                        missAt[i] = new Uint8Array(n)
                    }
                    missAt[i][ind] = 1
                }
                else if (missAt[i] !== null) {
                    missAt[i][ind] = 0 //同一時間點重複給值者以後者為準
                }
            }
        }
        aligned[i] = a
    }
    log(`因子序列 ${keyNames.length} 個已對位(${((Date.now() - t0) / 1000).toFixed(1)}s)`)
    //缺值之位置(規則 R-EV-63): 供記錄與帳本鍵; 有缺值之各欄(K 線)與各因子各一項 { name, at(各棒之 0 / 1), n(筆數) }
    let missOf = (list) => list.filter((x) => x.at !== null).map((x) => ({ ...x, n: x.at.reduce((a, v) => a + v, 0) })).filter((x) => x.n > 0)
    let missBar = missOf(['Open', 'High', 'Low', 'Close', 'Volumn'].map((k) => ({ name: k, at: Uint8Array.from(arrOhlc, (r) => (Number.isNaN(r[k]) ? 1 : 0)) })))
    let missFac = missOf(keyNames.map((k, i) => ({ name: k, at: missAt[i] })))
    if (missBar.length + missFac.length > 0) {
        log(`注意: 資料有缺值(不能轉為有限數者; 不當成 0): K 線${missBar.length ? ` ${missBar.map((x) => `${x.name} ${x.n} 根`).join('、')}` : '無'}; 因子${missFac.length ? ` ${missFac.length} 個共 ${missFac.reduce((a, x) => a + x.n, 0)} 筆` : '無'}`)
    }

    //外部序列對位(選配; 規則 R-EV-34; 供挑選函數以 ctx.series 取決策棒以前之值): seriesDir 下每個 <名>.json 為一條序列(格式同因子檔: [{ time, value }]),
    //  名稱 = 檔名(依字典序); 檔名以底線起首者(報表等)略過。K 線已於 endTime 截斷 ⇒ 時間 ≥ endTime 之列對不到棒 ⇒ 帳本內之序列不含時間標記在 endTime 以後之列所帶之值
    //  (endTime 與 K 線之 time 以字串比較: 須同一字串格式且落在棒界, 為既有之約定)
    //  先於任何寫出完成(名稱或內容不合者拋錯時不留下半份帳本)
    let seriesNames = []
    let alignedSer = []
    let stats = []
    if (seriesDir !== undefined && seriesDir !== null) {
        if (!fs.existsSync(seriesDir)) {
            log(`注意: 外部序列夾不存在, 不建入外部序列: ${given.seriesDir}`)
        }
        else {
            seriesNames = listJson(seriesDir, 'invalid seriesDir: must be a readable folder').filter((f) => !f.startsWith('_')).map((f) => f.slice(0, -5)).sort()
            for (let nm of seriesNames) {
                if (!RE_SERIES_NAME.test(nm)) {
                    throw new Error(`外部序列之名稱不合(英文字母起首, 其後英數或底線, 至多 32 字): ${nm}`)
                }
                let arr = readJsonReq(path.join(seriesDir, `${nm}.json`), `外部序列檔 ${nm}.json 讀取或解析失敗`)
                if (!Array.isArray(arr)) {
                    throw new Error(`外部序列檔 ${nm}.json 須為 [{ time, value }] 陣列`)
                }
                let stat = { endTime, time0 }
                alignedSer.push(alignSeries(arr, kpTimeInd, n, stat))
                stats.push(stat)
            }
            let nValid = alignedSer.map((a) => a.reduce((c, v) => c + (Number.isFinite(v) ? 1 : 0), 0))
            log(`外部序列 ${seriesNames.length} 個已對位${seriesNames.length ? `: ${seriesNames.map((nm, i) => `${nm}(列 ${stats[i].rows}、有值 ${nValid[i]} / ${n})`).join('、')}` : ''}`)
            //提示(不拋錯): 時間不在棒之開盤時間(多為字串格式與 K 線不同)、值無效而略過、一個值也對不到
            for (let i = 0; i < seriesNames.length; i++) {
                let s = stats[i]
                let notes = []
                if (s.offGrid > 0) {
                    notes.push(`${s.offGrid} 列之時間對不到棒(例 ${s.offGridSample}; time 須為棒之開盤時間且與 K 線同一字串格式, 例 ${arrOhlc[0].time})`)
                }
                if (s.invalid > 0) {
                    notes.push(`${s.invalid} 列之值無效而略過(須為有限數字或數字字串)`)
                }
                if (s.conflict > 0) {
                    notes.push(`${s.conflict} 根棒有同一時間之多筆相異值而取缺值(例 ${s.conflictSample})`)
                }
                if (nValid[i] === 0) {
                    notes.push('無任何值對到棒(整條序列皆為缺值)')
                }
                if (notes.length) {
                    log(`注意: 外部序列 ${seriesNames[i]}: ${notes.join('; ')}`)
                }
            }
            //對不到棒之比例上限(規則 R-EV-44; 給了 seriesOffGridMax 者): 占比 = offGrid ÷(matched + offGrid)—— 只計時間落在帳本範圍內之列(終點以後、起點以前者不計)
            //  於寫出之前拋錯(不留半份帳本); 例: 每根 4 小時之序列餵給每根 1 日之帳本, 每日只對到 1 列(占比約 5/6)
            //  時間落在帳本範圍內之列為 0 者(分母 0; 整條序列皆在帳本之外或為空)亦拒絕 —— 給了門檻即要求序列確實對位到本帳本
            //  (覆蓋率不在本檢查: 較粗之序列餵給較細之帳本〔例: 每日之序列給每根 4 小時之帳本〕其列皆對得到棒, 占比為 0, 而多數棒為缺值)
            if (offGridMax !== null) {
                for (let i = 0; i < seriesNames.length; i++) {
                    let s = stats[i]
                    let den = s.matched + s.offGrid
                    if (den === 0) {
                        throw new Error(`invalid series ${seriesNames[i]}: must have rows within the ledger (required by seriesOffGridMax)`)
                    }
                    if (s.offGrid / den > offGridMax) {
                        throw new Error(`invalid series ${seriesNames[i]}: off-grid rows exceed seriesOffGridMax (${s.offGrid} of ${den} rows within the ledger; time must be the bar open time in the same string format as the K lines)`)
                    }
                }
            }
        }
    }

    //first-touch 表(每 方向 × tp × sl 一份)
    let kpFt = new Map()
    let ftOf = (mode, tp, sl) => {
        let k = `${mode}_${tp}_${sl}`
        let ft = kpFt.get(k)
        if (!ft) {
            //不設者以最大之有限數代之(genKLinesTpSl 只收正之有限數): 做多之止盈線為 Infinity、止損線為負, 做空相反 ⇒ 任一有限之價皆不觸及;
            //  只有進場棒之收盤小於約 1e-300 者該線成為有限之價而可能被觸及: 取用處以「不設之側視為未觸及」處理(其後同一單之另一側若亦會觸及則看不到, 該單仍記未結; 不是實際會有之價格)
            ft = genKLinesTpSl(arrOhlc, { tp: Math.min(tp, Number.MAX_VALUE), sl: Math.min(sl, Number.MAX_VALUE), mode })
            kpFt.set(k, ft)
        }
        return ft
    }

    //策略
    let fdSt = path.join(libraryRoot, 'strategies')
    let files = listJson(fdSt, 'invalid libraryRoot: must have a readable strategies folder')
    if (limit > 0) {
        files = files.slice(0, limit)
    }
    let ns = files.length
    let off = new Uint32Array(ns + 1)
    let ent = grow(Int32Array, 1 << 22)
    let ext = grow(Int32Array, 1 << 22)
    let pnl = grow(Float32Array, 1 << 22)
    let mode = new Int8Array(ns)
    let tp = new Float32Array(ns)
    let sl = new Float32Array(ns)
    let nKeys = new Uint8Array(ns)
    let lv = new Int32Array(ns)
    let fitNt = new Int32Array(ns)
    let cls = new Uint8Array(ns * 3)
    let keyOff = new Uint32Array(ns + 1)
    let keyIdx = grow(Uint16Array, 1 << 19)
    //進場規則之各條件(與 keyIdx 逐格對齊; 規則 R-EV-29): 比較方向(+1 = '>'、-1 = '<')、門檻(原值, 不降精度)、是否為 or 條件
    let keySym = grow(Int8Array, 1 << 19)
    let keyTh = grow(Float64Array, 1 << 19)
    let keyOr = grow(Uint8Array, 1 << 19)
    let rule = { nConds: 0, nGt: 0, nLt: 0, nOr: 0, nSymOther: 0 } //nSymOther: 比較符號非 '>' / '<' 者; 此類策略檔一律拒收(規則 R-EV-65)⇒ 恆為 0, 只為 meta 之形不變而保留
    let feeKey = [] //有效費率不等於預設之各策略「策略序號:費率」(入帳本鍵)
    let lineKey = [] //止盈或止損以數字字串給或不設之各策略「策略序號:止盈:止損」(入帳本鍵)
    let nUnsettled = 0
    let chk = { n: 0, same: 0, diffs: [], skipped: 0, skippedFirst: null } //skippedFirst: 第一個被略過者之檔名與其起點欄(只供記錄, 不入 meta);與策略檔所存求解窗成交數之一致性(求解窗終點於帳本範圍內者); skipped: 求解窗起點不在本帳本之棒上而未納入核對之隻數(規則 R-EV-45)
    for (let si = 0; si < ns; si++) {
        let s = readJsonReq(path.join(fdSt, files[si]), `invalid content of strategy ${files[si]}: must be a readable JSON file`)
        let { md, rtp, rsl, fee, bLineNum, conds } = strategyOf(s, files[si], barSec, (k) => keyIdxOf.has(k))
        if (fee !== FEE_DEF) {
            feeKey.push(`${si}:${fee}`)
        }
        if (!bLineNum) {
            lineKey.push(`${si}:${rtp}:${rsl}`)
        }
        let cs = conds.map((c) => {
            let ki = keyIdxOf.get(c.key)
            return { ki, arr: aligned[ki], mis: missAt[ki], gt: c.gt, th: c.th, isOr: c.isOr }
        })
        let ft = ftOf(md, rtp, rsl)
        let win = ft.win
        let hold = ft.hold
        off[si] = ent.size()
        for (let i = 0; i < n; i++) {
            let bSkip = false
            let okAnd = true
            let hasOr = false
            let okOr = false
            for (let c of cs) {
                let y = c.arr[i]
                //無此時間點者整棒略過; 值為缺值者只有本條件不成立(NaN 之大小比較皆為假; 規則 R-EV-63)
                if (Number.isNaN(y) && (c.mis === null || c.mis[i] === 0)) {
                    bSkip = true
                    break
                }
                let b = c.gt ? y > c.th : y < c.th
                if (c.isOr) {
                    hasOr = true
                    okOr = okOr || b
                }
                else {
                    okAnd = okAnd && b
                }
            }
            if (bSkip || !okAnd || (hasOr && !okOr)) {
                continue
            }
            let c0 = C[i]
            if (Number.isNaN(c0)) {
                continue //收盤為缺值之棒沒有進場價, 不進場(規則 R-EV-63)
            }
            //不設之側不得採為觸及(見 ftOf 之說明; 採用者之出場價為 Infinity)
            let w = (win[i] === 1 && rtp === LINE_NONE) || (win[i] === 0 && rsl === LINE_NONE) ? -1 : win[i]
            ent.push(i)
            if (w >= 0) {
                let priceEnd
                if (w === 1) {
                    priceEnd = md === 'long' ? (1 + rtp) * c0 : (1 - rtp) * c0
                }
                else {
                    priceEnd = md === 'long' ? (1 - rsl) * c0 : (1 + rsl) * c0
                }
                ext.push(i + hold[i])
                pnl.push(settleOrderPnl(md, 1, c0, priceEnd, fee))
            }
            else {
                ext.push(-1)
                pnl.push(0)
                nUnsettled++
            }
        }
        //單一策略之峰值名義(規則 R-EV-43; 給 unit 者; 只記錄): 本策略於帳本全期之最大同時持倉名義 —— 其各單於 [進場棒, 出場棒) 持倉(與評估器之持倉計法相同), 未結者持倉至期末
        //  持倉只在進場棒增加 ⇒ 峰值落在某一進場棒; 掃描至最後一個進場棒或出場棒(其間之差分全部歸零, 供下一隻重用)
        if (nu) {
            let E0 = ent.done()
            let X0 = ext.done()
            let a = off[si]
            let z = E0.length
            if (z > a) {
                let lo = E0[a]
                let hi = E0[z - 1]
                for (let j = a; j < z; j++) {
                    let w = uN[E0[j]]
                    dN[E0[j]] += w
                    if (X0[j] >= 0) {
                        dN[X0[j]] -= w
                        if (X0[j] > hi) {
                            hi = X0[j]
                        }
                    }
                }
                let cur = 0
                let pk = 0
                for (let i = lo; i <= hi; i++) {
                    cur += dN[i]
                    if (cur > pk) {
                        pk = cur
                    }
                    dN[i] = 0
                }
                if (pk > uPeak) {
                    uPeak = pk
                    uPeakFile = files[si]
                }
                if (pk > nu.uIni) {
                    uOver++
                    uOverTop.push([pk, si])
                    uOverTop.sort((a, b) => b[0] - a[0] || a[1] - b[1])
                    if (uOverTop.length > 10) {
                        uOverTop.pop()
                    }
                }
            }
        }
        mode[si] = md === 'long' ? 1 : -1
        tp[si] = rtp
        sl[si] = rsl
        nKeys[si] = cs.length
        lv[si] = Number(s.levelNumTrade) || 0
        fitNt[si] = Number(s.numTrade) || 0
        keyOff[si] = keyIdx.size()
        for (let c of cs) {
            keyIdx.push(c.ki)
            keySym.push(c.gt ? 1 : -1)
            keyTh.push(c.th)
            keyOr.push(c.isOr ? 1 : 0)
            rule.nConds++
            rule[c.gt ? 'nGt' : 'nLt']++
            rule.nOr += c.isOr ? 1 : 0
            cls[si * 3 + clsOf(keyNames[c.ki])]++
        }
        //一致性: 策略檔之 summary.numTrade 為求解窗 [timeOhlcStart, timeOhlcEnd] 內之進場數; 帳本同窗之進場數應相同
        //  下界(規則 R-EV-45): 起點棒 = timeOhlcStart 於本帳本之棒序; 未帶起點欄(undefined / null)者自第 0 根; 起點不在本帳本之棒上(早於帳本起點 ⇒ 帳本未涵蓋完整之求解窗; 或不在棒之開盤時間)
        //  者不納入核對(不計入 chk.n)、只計隻數(chk.skipped)—— 起點 = 帳本起點時結果與只計終點者逐位相同
        //  「未帶」= undefined 或 null; 其餘(含空字串、0、false 等非字串)而不在本帳本之棒上者一律不納入核對; 起點晚於終點者照核對(計數為 0, 與 numTrade 不同即計為不符)
        //  進場數之來源(排程第 564 項; Gitea #194 §6 第 2 點): 頂層之 numTrade(數字)為先; 頂層未帶(undefined 或 null)者以 summary.numTrade(數字)為後備(策略檔之形有兩種: 頂層、summary 內);
        //  兩者皆無(或頂層已帶而不是數字)者不納入核對(同改前; 不計入 compared、不計入 skipped); 後備使 meta.check.compared 增加(原: 無頂層 numTrade 者整隻不核對)
        let tEnd = s.summary && s.summary.timeOhlcEnd
        let iEnd = tEnd ? kpTimeInd.get(tEnd) : undefined
        let ntFile = s.numTrade === undefined || s.numTrade === null ? (s.summary && typeof s.summary.numTrade === 'number' ? s.summary.numTrade : undefined) : (typeof s.numTrade === 'number' ? s.numTrade : undefined)
        if (iEnd !== undefined && ntFile !== undefined) {
            let tStart = s.summary.timeOhlcStart
            let iStart = tStart === undefined || tStart === null ? 0 : kpTimeInd.get(tStart)
            if (iStart === undefined) {
                chk.skipped++
                if (chk.skippedFirst === null) {
                    chk.skippedFirst = { f: files[si], t: tStart }
                }
            }
            else {
                let e = ent.done()
                let cnt = 0
                for (let j = off[si]; j < e.length; j++) {
                    if (e[j] >= iStart && e[j] <= iEnd) {
                        cnt++
                    }
                }
                chk.n++
                if (cnt === ntFile) {
                    chk.same++
                }
                else if (chk.diffs.length < 10) {
                    chk.diffs.push({ f: files[si], ledger: cnt, file: ntFile })
                }
            }
        }
        if ((si + 1) % 10000 === 0) {
            log(`  策略 ${si + 1}/${ns}, 訂單 ${ent.size()}(${((Date.now() - t0) / 1000).toFixed(0)}s)`)
        }
    }
    off[ns] = ent.size()
    keyOff[ns] = keyIdx.size()
    //單一策略之峰值名義(規則 R-EV-43): 只記錄 —— 不設門檻、不中止(研究用本金之「超過即中止」只施於挑選後之持倉組合, 由評估器檢)
    if (nu) {
        log(`單一策略之全期最大同時持倉名義: 最大者 ${uPeakFile} ${uPeak}u;超過研究用本金 ${nu.uIni}u 者 ${uOver} 隻(只記錄、不中止;研究用本金之檢查只施於挑選後之持倉組合,由評估器檢)`)
    }

    //寫出
    chkFsResult(fsCreateFolder(outDir), 'failed to create the ledger folder')
    //重建於已有帳本之資料夾時, 先移除舊之 meta.json(最後才寫新者): 寫出中途失敗或中止者, 留下之半份帳本因無 meta 而載入即失敗,
    //  不致以舊 meta 配上新欄(新舊欄長度相同時, 無從由長度察覺; 例如序列欄)
    rmFile(path.join(outDir, 'meta.json'))
    let E = ent.done()
    let X = ext.done()
    let Pn = pnl.done()
    writeBin(path.join(outDir, 'off.u32'), off)
    writeBin(path.join(outDir, 'ent.i32'), E)
    writeBin(path.join(outDir, 'ext.i32'), X)
    writeBin(path.join(outDir, 'pnl.f32'), Pn)
    writeBin(path.join(outDir, 'mode.i8'), mode)
    writeBin(path.join(outDir, 'tp.f32'), tp)
    writeBin(path.join(outDir, 'sl.f32'), sl)
    writeBin(path.join(outDir, 'nKeys.u8'), nKeys)
    writeBin(path.join(outDir, 'lv.i32'), lv)
    writeBin(path.join(outDir, 'fitNt.i32'), fitNt)
    writeBin(path.join(outDir, 'cls.u8'), cls)
    writeBin(path.join(outDir, 'keyOff.u32'), keyOff)
    writeBin(path.join(outDir, 'keyIdx.u16'), keyIdx.done())
    writeBin(path.join(outDir, 'keySym.i8'), keySym.done())
    writeBin(path.join(outDir, 'keyTh.f64'), keyTh.done())
    writeBin(path.join(outDir, 'keyOr.u8'), keyOr.done())
    //因子序列欄(規則 R-EV-29; 供挑選函數以 ctx.factor 取決策棒以前之值): 列 = 因子(序同 keyNames)、行 = K 棒, fac[ki * nBars + i]; 缺值 NaN
    //  即觸發進場所用之同一份序列(已於 endTime 截斷), 原值不降精度 ⇒ 以三個條件欄與本欄重算之進場 = 帳本之進場
    //  例外(規則 R-EV-63): 本欄不分「無此時間點」與「值為缺值」(皆為 NaN)⇒ 含 or 條件之策略於因子值為缺值之棒, 與收盤為缺值之棒, 不能只由本欄重算
    let fac = new Float64Array(keyNames.length * n)
    for (let i = 0; i < keyNames.length; i++) {
        fac.set(aligned[i], i * n)
    }
    writeBin(path.join(outDir, 'fac.f64'), fac)
    //外部序列欄(規則 R-EV-34; 供挑選函數以 ctx.series 取決策棒以前之值): 列 = 序列(序同 meta.seriesNames)、行 = K 棒, ser[si * nBars + i]; 缺值 NaN
    //  未建入者不留檔: 重建於同一資料夾時移除舊檔(免得 meta.seriesNames 與欄不符)
    if (seriesNames.length) {
        let ser = new Float64Array(seriesNames.length * n)
        for (let i = 0; i < seriesNames.length; i++) {
            ser.set(alignedSer[i], i * n)
        }
        writeBin(path.join(outDir, 'ser.f64'), ser)
    }
    else {
        rmFile(path.join(outDir, 'ser.f64'))
    }
    //每根棒之基礎單位名義(規則 R-EV-43; 給 unit 者): unit.f64 = Float64Array(nBars); 未給者不留檔(重建於同一資料夾時移除舊檔)
    if (nu) {
        writeBin(path.join(outDir, 'unit.f64'), uN)
    }
    else {
        rmFile(path.join(outDir, 'unit.f64'))
    }
    //標的之 K 線欄(開高低收量; 供挑選函數以 ctx.market 取決策棒以前之市況); 缺值 NaN
    let px = new Float64Array(n * 5)
    for (let i = 0; i < n; i++) {
        let r = arrOhlc[i]
        px[i * 5] = r.Open
        px[i * 5 + 1] = r.High
        px[i * 5 + 2] = r.Low
        px[i * 5 + 3] = r.Close
        px[i * 5 + 4] = r.Volumn
    }
    writeBin(path.join(outDir, 'px.f64'), px)
    chkFsResult(fsWriteTextAtomic(path.join(outDir, 'ids.json'), JSON.stringify(files)), 'failed to write the ledger file ids.json')
    let h = crypto.createHash('sha1')
    h.update(`${LEDGER_VERSION}|${endTime}|${time0}|${n}|${ns}|${E.length}|`)
    h.update(files.join(','))
    h.update(Buffer.from(E.buffer, E.byteOffset, E.byteLength))
    //基礎單位(給 unit 者): 交易規則與緩衝入鍵(規則改變 ⇒ 鍵改變); 未給者不加 ⇒ 鍵與未加入本功能時相同
    if (nu) {
        h.update(`|unit|${unitKeyOf(nu)}`)
    }
    //缺值(規則 R-EV-63): 有缺值者其位置入鍵(出場、損益與因子、K 線欄之改變不反映於上列之輸入 ⇒ 只加個數或不加, 則位置不同、或把缺值當成 0 者同鍵而內容不同); 沒有缺值者不加 ⇒ 鍵不變
    for (let [kind, list] of [['bar', missBar], ['factor', missFac]]) {
        for (let x of list) {
            h.update(`|missing|${kind}|${JSON.stringify(x.name)}|`)
            h.update(x.at)
        }
    }
    //費率(規則 R-EV-63 ⑧): 有效費率不等於預設之各策略之費率入鍵(損益依費率, 而上列之輸入不含損益 ⇒ 只改費率而不入鍵者同鍵而內容不同); 皆用預設者不加 ⇒ 鍵不變
    if (feeKey.length) {
        h.update(`|fee|${feeKey.join(',')}`)
    }
    //止盈與止損(規則 R-EV-63 ⑧): 以數字字串給或不設者之兩值入鍵; 皆以數字給者不加 ⇒ 鍵不變
    if (lineKey.length) {
        h.update(`|line|${lineKey.join(',')}`)
    }
    let key = h.digest('hex').slice(0, 16)
    let meta = {
        version: LEDGER_VERSION,
        key,
        builtAt: new Date().toISOString(),
        libraryRoot: given.libraryRoot,
        keyOhlc,
        endTime,
        ...(hasStart ? { startTime } : {}),
        time0,
        barHours,
        nBars: n,
        nStrategies: ns,
        nOrders: E.length,
        nUnsettled,
        nFirstTouch: kpFt.size,
        check: { compared: chk.n, same: chk.same, diffs: chk.diffs, ...(chk.skipped > 0 ? { skipped: chk.skipped } : {}) },
        rule,
        keyNames,
        seriesNames,
        //基礎單位(給 unit 者才有此二欄): unit = 交易規則、緩衝與研究用本金(其他標的之帳本自帶其交易規則; 評估器依此欄與 unit.f64);
        //  unitStat = 每根棒之名義之範圍(不計收盤缺值之棒)、單一策略之全期最大同時持倉名義之最大者與其策略、其超過研究用本金之隻數(nStrategyOverUIni; 恰等於者不算)與峰值最高之至多 10 隻之檔名(strategyOverFiles)
        //    只記錄於摘要(不另存逐策略之欄); 以帳本全期算得 ⇒ 不交給挑選函數與擴充診斷(loadLedger 之 L.meta 雖帶之, 評估器之 ctx.meta / api.meta 不含)
        ...(nu
            ? {
                unit: { rule: { ...nu.rule }, buffer: nu.buffer, uIni: nu.uIni },
                unitStat: { notionalMin: uMin, notionalMax: uMax, strategyPeakNotional: uPeak, strategyPeakFile: uPeakFile, nStrategyOverUIni: uOver, strategyOverFiles: uOverTop.map(([, si]) => files[si]) },
            }
            : {}),
        buildSec: Number(((Date.now() - t0) / 1000).toFixed(1)),
    }
    chkFsResult(fsWriteTextAtomic(path.join(outDir, 'meta.json'), JSON.stringify(meta, null, 1)), 'failed to write the ledger file meta.json')
    if (chk.skipped > 0) {
        //記錄(只供閱讀, 不入 meta): 附第一個被略過者之檔名與其起點欄(JSON 字串化後截至 40 字; 字串格式與 K 線不同者即由此看出); 全數略過(一隻也未受核對)者以 WARN 起首
        let tfs = strTruncate(String(JSON.stringify(chk.skippedFirst.t)), 40, { ellipsis: '' })
        log(`${chk.n === 0 ? 'WARN' : '注意:'} ${chk.skipped} 隻策略之求解窗起點(summary.timeOhlcStart)不在本帳本之棒上(帳本起點 ${time0}; 早於帳本起點者即帳本未涵蓋完整之求解窗, 或不在棒之開盤時間), 未納入一致性核對${chk.n === 0 ? '(全數略過 ⇒ 無一隻受核對)' : ''}; 第一個: ${chk.skippedFirst.f} 之 summary.timeOhlcStart = ${tfs}`)
    }
    log(`帳本完成: 策略 ${ns}, 訂單 ${E.length}(未結 ${nUnsettled}), first-touch 表 ${kpFt.size}, 一致性 ${chk.same}/${chk.n}, 鍵 ${key}, ${meta.buildSec}s → ${given.outDir}`)
    return meta
}


export { buildLedger, alignSeries, numBarOf, LEDGER_VERSION }
export default buildLedger
