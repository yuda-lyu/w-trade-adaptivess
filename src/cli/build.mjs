import fs from 'fs'
import path from 'path'
import istime from 'wsemi/src/istime.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import getErrorMessage from 'wsemi/src/getErrorMessage.mjs'
import { settingsOrExit, argOf, P, cliMsgOf, readJson } from '../cfg.mjs'
import buildLedger from '../eval/ledgerBuild.mjs'
import { buildProfile } from '../profile/profileBuild.mjs'
import { PROFILE_FILE } from '../eval/profile.mjs'
import { guardEntry } from '../domain/agentEntries.mjs'


//建訂單帳本: 讀策略庫專案之 ohlc / param / strategies(唯讀)
//  node g_build.mjs [--limit N]   評估帳本(settings.eval.ledgerDir; 訓練期 + 回測期, K 線於**回測期終點**截斷 —— 不含保留期);
//                                 評估期 = 回測期, 節點與做夢經 g_eval.mjs 使用此帳本
//                                 --limit 只建前 N 隻(試算用, 輸出落 <ledgerDir>_limitN)
//  node g_build.mjs --train       只到訓練期終點之帳本(data/ledger/train; 核對或診斷用, 評估器不使用)
//  node g_build.mjs --profile     只建評估帳本之策略側寫與行為群(<ledgerDir>/profile.json; 規則 R-EV-60; 帳本須已建; 不重建帳本; 設定見 settings.profile)
//  保留期(settings.periods.holdoutFrom 起)與他幣之帳本不由本腳本建立: 該數據保留給監控日後檢定, 須另行授權
//  外部序列(選配; 規則 R-EV-34): settings.source.seriesDir(相對專案根)下之各 <名>.json 一併建入帳本, 供挑選函數以 ctx.series 取用;
//    序列同樣於帳本終點截斷(時間 ≥ 終點之列對不到棒; 訓練期帳本亦然); 未設定或資料夾不存在者不建入
//  基礎單位(選配; 規則 R-EV-43): settings.source.unit = { rule: { stepSize, minQty, minNotional, asOf?, source? }, buffer = 0.1, uIni } 有給者, 帳本另存每根棒之基礎單位名義並記交易規則(入帳本鍵);
//    單一策略之全期最大同時持倉名義只記錄(輸出之 unitStat: 最大者與其策略、超過 uIni 之隻數 nStrategyOverUIni; 有超過者另列一行 WARN, 帳本照寫出、離開碼 0);
//    設定不合者不寫出(離開碼 2); 未給(或 null)⇒ 帳本與未加入本功能時逐位相同
//  每根之時長(規則 R-EV-44): settings.source.barHours 須整除 24 小時(未給為 4); 策略檔帶 settings.intervalSec 者須等於 barHours × 3600;
//    選配之 settings.source.seriesOffGridMax(0 ~ 1)= 外部序列對不到棒之比例上限(超過即不建); 不合者皆不寫出、離開碼 2
//  帳本之起點(選配; 規則 R-EV-45): settings.source.startTime(無時區之時間字串, 含; 與終點對稱)有給者, 帳本之 K 線自該根起(評估帳本與 --train 帳本皆然; time0 = startTime) —— 策略庫之 K 線因因子之暖機而早於求解窗之起點者用之;
//    須為 K 線檔內某一根之開盤時間且早於帳本終點, 不合(非字串、不在 K 線上、不早於終點、其後之 K 線不滿 100 根)者印 ERROR invalid source.startTime…、不寫出、離開碼 2; 未給(或 null)⇒ 自 K 線檔之第一根(輸出與未加入本功能時相同);
//    起點由記錄(ohlc 列)與摘要行之 startTime 欄呈現(起首列與未加入本功能時逐字相同); 起點晚於訓練期起點者(帳本未涵蓋訓練期起點)於建置成功後另印一行 WARN(離開碼仍 0)
//    回測期旗標(g_backtest.mjs)所用之全期帳本須以同一起點建(否則 g_backtest.mjs 離開碼 5)
//  agent(ARSI_AGENT_ROLE = node / dream)不得建帳本 ⇒ 拒跑(離開碼 2; 於讀設定與任何寫入之前; 規則 R-RUN-11)
guardEntry('build')
//命令列之旗標只認 --key value(空白分隔; 排程第 590、547 項): 帶等號之 --key=value、未列之旗標、重複之旗標、帶值旗標無值、多餘之值一律不建(離開碼 2; 於讀設定與任何寫入之前; 訊息固定、不帶輸入值)
//  原: argOf 不識以上各種寫法而視為旗標未給 —— --limit=5 之試算建成全庫之評估帳本、--train=1 之訓練期帳本建成評估帳本(皆寫入正式之帳本夾)
{
    let argMsg = cliMsgOf('build')
    if (argMsg !== null) {
        console.log(argMsg)
        process.exit(2)
    }
}
//--limit N(只建前 N 隻之試算): 給了而不是正整數(0、負數、小數、非數字)⇒ 不建(離開碼 2; 原: 非正數與非數字被當成未給而建成全庫之評估帳本, 寫入正式之帳本夾)
let limitArg = argOf('limit', null)
if (limitArg !== null && !(typeof limitArg === 'number' && Number.isSafeInteger(limitArg) && limitArg >= 1)) {
    console.log('invalid --limit: must be a positive integer')
    process.exit(2)
}
let limit = limitArg === null ? 0 : limitArg
let train = argOf('train', false) === true
//--profile(規則 R-EV-60): 只建評估帳本之策略側寫(<ledgerDir>/profile.json; 帳本須已建), 不重建帳本; 不與 --limit、--train 併用(離開碼 2; 於讀設定之前)
let profileOnly = argOf('profile', false) === true
if (profileOnly && (train || limitArg !== null)) {
    console.log('invalid --profile: must not be used with --limit or --train')
    process.exit(2)
}
//--limit 與 --train 不併用(原: --train 時 --limit 靜默被丟掉而建成完整之訓練期帳本; 同 g_rsi.mjs --dream-only 之處理)
if (train && limitArg !== null) {
    console.log('invalid --limit: must not be used with --train')
    process.exit(2)
}
let st = settingsOrExit()
if (profileOnly) {
    let dir = st.eval.ledgerDir
    if (!fs.existsSync(path.join(dir, 'meta.json'))) {
        console.log('ERROR 評估帳本未建(缺 meta.json);請先 node g_build.mjs')
        process.exit(2)
    }
    console.log(`建側寫: ${path.resolve(dir)}`)
    let r
    try {
        r = buildProfile({ ledgerDir: dir, settings: st, log: (s) => console.log(s) })
    }
    catch (err) {
        //設定(settings.profile、期間之界線、求解窗)、帳本(px.f64、未涵蓋訓練期終點)、K 線檔與帳本不合: 不寫出、離開碼 2(固定訊息, 不帶輸入值)
        if (/^invalid /.test(String(err && err.message))) {
            console.log(`ERROR ${err.message}`)
            process.exit(2)
        }
        throw err
    }
    console.log(JSON.stringify(r))
    process.exit(0)
}
let outDir = train ? path.join(path.dirname(path.resolve(st.eval.ledgerDir)), 'train') : (limit > 0 ? `${st.eval.ledgerDir}_limit${limit}` : st.eval.ledgerDir)
let endTime = train ? st.periods.train.end : st.periods.backtest.end
//保留期之門(R-EV-54 ①; 安全閘): 帳本終點與保留期起點給了而不是時間字串(非字串或不可解析)⇒ 不建(離開碼 2; 於任何寫入之前; 訊息固定、不帶輸入值)
//  原: 無效 ⇒ Date.parse 為 NaN ⇒ `NaN >= x` 恆假 ⇒ 保留期之門失效而照建(把保留期數據建入評估帳本); 未給保留期起點(undefined 或 null)⇒ 無保留期之門(同改前)
//  時間字串 = YYYY-MM-DDTHH:mm:ss(無時區、無毫秒; 真實存在之時刻; wsemi istime, 與 buildLedger 之 endTime、startTime 同一判準; 規則 R-EV-65): 2026-02-30 之類不存在之日期與 T24:00:00 亦拒(Date.parse 會滾動而通過);
//    帶毫秒者(00:00:00.000)以字串比較晚於同一時刻之 K 線 ⇒ 會多收終點那一根, 故不收
{
    let ho = st.periods.holdoutFrom
    let bad = !istime(endTime) ? (train ? 'periods.train.end' : 'periods.backtest.end') : (ho !== undefined && ho !== null && !istime(ho) ? 'periods.holdoutFrom' : null)
    if (bad !== null) {
        console.log(`ERROR invalid ${bad}: must be a time string such as 2024-01-01T00:00:00`)
        process.exit(2)
    }
}
if (st.periods.holdoutFrom !== undefined && st.periods.holdoutFrom !== null && Date.parse(`${endTime}Z`) >= Date.parse(`${st.periods.holdoutFrom}Z`)) {
    //訊息不帶時間(K9; 排程第 611 項 ②; 原: `ERROR 帳本終點 <時間> 已進入保留期(<時間> 起);不建`)
    console.log('ERROR 帳本終點已進入保留期;不建')
    process.exit(2)
}
console.log(`建帳本: ${train ? '訓練期' : '評估(訓練期 + 回測期)'} 終點 ${endTime} → ${path.resolve(outDir)}`)
let unit = st.source.unit === undefined ? null : st.source.unit
//外部序列夾(規則 R-EV-65): 未給(undefined 或 null)⇒ 不建入; 給了而非非空字串 ⇒ 不建帳本(原: 當成未給而建出沒有外部序列之帳本)
let seriesDir = st.source.seriesDir === undefined ? null : st.source.seriesDir
if (seriesDir !== null && !isestr(seriesDir)) {
    console.log('ERROR invalid source.seriesDir: must be a non-empty string')
    process.exit(2)
}
let startTime = st.source.startTime //(起首列之後才讀: 設定缺 source 等壞設定下之失敗時序同 1.0.30; 規則 R-EV-45)
let meta
try {
    meta = await buildLedger({
        libraryRoot: st.source.libraryRoot,
        keyOhlc: st.source.keyOhlc,
        barHours: st.source.barHours,
        endTime,
        ...(startTime !== undefined && startTime !== null ? { startTime } : {}),
        outDir,
        limit: train ? 0 : limit,
        seriesDir: seriesDir === null ? null : P(seriesDir),
        ...(unit !== null ? { unit } : {}),
        ...(st.source.seriesOffGridMax !== undefined && st.source.seriesOffGridMax !== null ? { seriesOffGridMax: st.source.seriesOffGridMax } : {}),
    })
}
catch (err) {
    //每根之時長、策略檔之每根秒數之宣告、外部序列對不到棒之比例(規則 R-EV-44)、帳本之起點(規則 R-EV-45)、策略檔之方向、條件、因子、止盈、止損、費率與門檻(規則 R-EV-63): 不寫出, 離開碼 2(設定之鍵名改為 source.*)
    //  並含策略庫之夾名與 K 線檔名、因子檔、策略檔之內容與外部序列夾(規則 R-EV-65)
    let m = getErrorMessage(err)
    if (/^invalid (barHours|seriesOffGridMax|seriesDir|startTime|keyOhlc|libraryRoot|factor file |series |settings( of |\.(intervalSec|rTakeProfit|rStopLoss|rFee) )|content of |mode of |conds( of |\[))/.test(m)) {
        console.log(`ERROR ${m.replace(/^invalid (barHours|seriesOffGridMax|seriesDir|startTime|keyOhlc|libraryRoot)/, 'invalid source.$1').replace(/ of libraryRoot$/, ' of source.libraryRoot')}`)
        process.exit(2)
    }
    //基礎單位之設定不合(含收盤價不合; 規則 R-EV-43): 不寫出, 離開碼 2; 其他錯誤照舊拋出
    if (unit !== null && /^invalid (unit|close)\b/.test(String(err && err.message))) {
        console.log(`ERROR ${err.message.replace(/^invalid unit/, 'invalid source.unit')}`)
        process.exit(2)
    }
    throw err
}
console.log(JSON.stringify({ key: meta.key, endTime: meta.endTime, ...(meta.startTime !== undefined ? { startTime: meta.startTime } : {}), nBars: meta.nBars, nStrategies: meta.nStrategies, nOrders: meta.nOrders, nUnsettled: meta.nUnsettled, check: meta.check, seriesNames: meta.seriesNames, ...(meta.unit ? { unit: meta.unit, unitStat: meta.unitStat } : {}), buildSec: meta.buildSec }))
//策略之側寫(規則 R-EV-60): 帳本夾內原有之 profile.json 屬於重建前之帳本(其 ledgerKey 與新帳本之鍵不同)⇒ 列一行 WARN(離開碼仍 0; 不刪檔 —— 評估時該側寫被拒〔PROFILE_INVALID〕直至重建)
{
    let fpProf = path.join(outDir, PROFILE_FILE)
    if (fs.existsSync(fpProf)) {
        let pf = readJson(fpProf)
        if (!pf || pf.ledgerKey !== meta.key) {
            console.log('WARN 帳本夾內之策略側寫(profile.json)屬於重建前之帳本;請重建側寫: node g_build.mjs --profile(未重建前評估一律拒跑)')
        }
    }
}
//單一策略之峰值名義(規則 R-EV-43; 只記錄): 有超過研究用本金者列一行醒目之說明(離開碼仍 0)
if (meta.unit && meta.unitStat.nStrategyOverUIni > 0) {
    console.log(`WARN 單一策略之全期最大同時持倉名義超過研究用本金 ${meta.unit.uIni}u 者 ${meta.unitStat.nStrategyOverUIni} 隻(最大者 ${meta.unitStat.strategyPeakFile} ${meta.unitStat.strategyPeakNotional}u);只記錄、帳本已寫出 —— 研究用本金之檢查只施於挑選後之持倉組合(評估器)`)
}
//帳本之起點晚於訓練期起點(規則 R-EV-45; 以時刻比較〔Date.parse(`${x}Z`)〕, 寫法不同而同一時刻者不印): 帳本未涵蓋訓練期起點 ⇒ 暖機與 ctx.meta.ntAll 自帳本起點起算(評估帳本與 --train 帳本皆然); 只提示, 離開碼仍 0
//  訓練期起點不是 YYYY-MM-DDTHH:mm:ss 者(istime; 缺、非字串、帶毫秒、不存在之日期等)不印(設定之檢查另由 g_eval.mjs 等負責)
if (meta.startTime !== undefined && st.periods && st.periods.train && istime(st.periods.train.start)) {
    if (Date.parse(`${meta.startTime}Z`) > Date.parse(`${st.periods.train.start}Z`)) {
        console.log(`WARN 帳本起點 ${meta.startTime} 晚於訓練期起點 ${st.periods.train.start}:帳本未涵蓋訓練期起點,暖機與 ctx.meta.ntAll 自帳本起點起算`)
    }
}
