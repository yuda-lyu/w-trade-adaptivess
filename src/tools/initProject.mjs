import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import getErrorMessage from 'wsemi/src/getErrorMessage.mjs'
import istime from 'wsemi/src/istime.mjs'
import isPlainObj from 'wsemi/src/isPlainObj.mjs'
import fsReadJson from 'wsemi/src/fsReadJson.mjs'
import { normBarHours } from '../eval/barGrid.mjs'
import { evalCfgNumsOf, evalLimitsOf, evalScoreOf, sectOf, subOf } from '../eval/cfgNum.mjs'
import { resourceCfgOf } from '../arsi/rsiNums.mjs'
import { phaseCountOf, phaseText, horizonsOf, periodLenText, dateOf } from '../domain/factsText.mjs'
import { guardEntry } from '../domain/agentEntries.mjs'
import { pkgRootOf } from '../domain/pkgRoot.mjs'
import { settingsKeysCheck } from '../cfgKeys.mjs'
import { cliGuard } from '../cfg.mjs'
import { isMainModule } from '../engineProtocol.mjs'
import { optOf, rdOf, strOpt, boolOpt } from '../arsi/inputs.mjs'
import { writeTextReq } from '../arsi/files.mjs'


//把本套件接到一個專案根: 建立或更新進入檔與參考檔(安裝或升版後執行一次)
//  node node_modules/w-trade-adaptivess/src/tools/initProject.mjs [--root <專案根>] [--dry] [--force]
//  專案根 = --root 所給者; 未給時取環境變數 ARSI_ROOT, 再無則為行程之工作目錄
//  進入檔(內容由套件決定, 專案不手改; 設定 ARSI_ROOT 後載入套件之程式):
//    g_eval.mjs、g_rsi.mjs、g_build.mjs、g_launch.mjs、g_toolbox.mjs、g_backtest.mjs、tools/<名>.mjs(本套件各工具)
//    已存在而不是本工具所產生者(首行無標記)**不覆寫並列出** —— 確認其內容可捨棄後加 --force 才覆寫(由舊配置之專案改用本套件時用)
//  每次皆覆寫(套件之參考檔): examples/pick_example.mjs
//  只在不存在時才寫(之後由專案自行維護): settings.json(參考設定)、arms/base.json(臂目錄之基底)、docs/pick-contract.md(挑選模組之合約; agent 所讀)
//    合約含專案自己之數值(各期間、求解窗、標的)⇒ 由專案維護; 已存在而與套件之參考版不同時不覆寫, 另把參考版寫為 docs/pick-contract.pkg.md 並列出 ——
//    升版後請比對兩者, 把參考版新增或更動之條文併入專案之合約(合併後可刪 .pkg.md)
//  不動: 狀態根(rsi/)、資料(data/)、專案自有之文件與其他檔
//  每根之時長(規則 R-REC-36)= --bar-hours 或專案既有之 settings.json 之 source.barHours(兩者皆給而不同即拒絕;皆無為 4;不合者拒絕, 未寫任何檔)
//    全新專案根之參考設定: 每根 4 小時者原樣複製, 其他者 source.barHours 為該值(其餘逐字不變)⇒ 重複執行同一指令為冪等
//  合約之參考版依每根之時長與專案之設定產出(renderContract): 週期之字句、期間、保留期起點、回測期長度、求解窗、決策間隔、暖機、地平線、虛無抽數、判讀之門檻、硬上限等皆取自設定
//    (專案既有之 settings.json; 全新專案根為本次所寫之參考設定; 既有而讀不到、不是合法之 JSON 物件、或有不認得之鍵者拒絕, 不寫任何檔);每根 4 小時且設定之值與參考版相同 ⇒ 與套件之 contract/pick-contract.md 逐字相同
//  --bar-hours <h>: 每根 K 棒之小時數(須整除 24;例 24 = 日線)
//  --dry: 只列出將寫入之檔, 不寫
//  回傳(initProject 函數): { root, written[], kept[], skipped[], differs[] }
//  套件根: 往上找本套件之 package.json(pkgRootOf; 排程第 477 項 ②: 打包進主入口(dist/*.umd.js)時 import.meta.url 指向 dist 內之打包檔, 依檔案位置推導會得套件根之上一層);
//  找不到(無本套件之 package.json 之配置)⇒ 依檔案位置推導(原作法: 本檔位於 <套件根>/src/tools)
let FD_PKG = ((here) => pkgRootOf(here) || path.resolve(here, '..', '..'))(path.dirname(fileURLToPath(import.meta.url)))
let PKG = 'w-trade-adaptivess'
/**
 * 進入檔首行標記字串; 首行為此標記者視為本工具所產生, 可被覆寫
 *
 * @type {String}
 */
let MARK = '//由 w-trade-adaptivess 之 initProject 產生(升版後重新執行即更新; 請勿手改)'
/**
 * 會為專案產生 g_<名>.mjs 進入檔之本套件命令列名稱清單
 *
 * @type {Array}
 */
let CLIS = ['eval', 'rsi', 'build', 'launch', 'toolbox', 'backtest']
//TOOLS_SKIP, 不為其產生專案進入檔之工具: 本工具自身
let TOOLS_SKIP = new Set(['initProject'])

//shimOf, 進入檔之內容: 把專案根(進入檔往上 up 層)告知套件後載入 spec
/**
 * 產生專案進入檔之內容: 先把專案根(進入檔往上 up 層)設入環境變數 ARSI_ROOT, 再動態載入 spec
 *
 * @param {String} spec 輸入要載入之模組指定字串, 如 w-trade-adaptivess/src/cli/eval.mjs
 * @param {Integer} up 輸入進入檔往上幾層為專案根(0 為進入檔所在資料夾)
 * @returns {String} 回傳進入檔文字內容(首行為 MARK)
 * @example
 * let text = shimOf('w-trade-adaptivess/src/cli/eval.mjs', 0)
 */
let shimOf = (spec, up) => [
    MARK,
    'import path from \'path\'',
    'import { fileURLToPath } from \'url\'',
    '',
    `process.env.ARSI_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url))${up > 0 ? `, ${Array.from({ length: up }, () => '\'..\'').join(', ')}` : ''})`,
    `await import('${spec}')`,
    '',
].join('\n')

//CONTRACT_CYCLE / CONTRACT_FACTS, 合約參考版(contract/pick-contract.md; 每根 4 小時、參考設定之數值之寫法)之錨點與改寫(規則 R-REC-36): [錨點, 恰出現之次數, 改寫函數]
//  CONTRACT_CYCLE: 與每根之時長有關之字句(每根不為 4 小時者改寫); CONTRACT_FACTS: 屬使用端之事實(期間、保留期起點、回測期長度、求解窗、決策間隔、暖機、地平線、虛無抽數、門檻、硬上限、活躍度分層、名次寬度、資源閘之等待),一律以設定之值改寫
//  錨點之次數不合即拋(參考版之文字改動而未同步此表者, 由測試抓到; 不靜默留下另一個策略庫之字句); 設定之值與參考版所寫者相同 ⇒ 改寫後逐字相同
let CONTRACT_CYCLE = [
    ['決策棒序號(4 小時一根)', 1, ({ h }) => `決策棒序號(${h} 小時一根)`],
    ['`Math.floor(棒序號 ÷ 每日棒數)` = 日序號(4 小時棒 ⇒ 每日 6 根;', 1, ({ h, bpd }) => `\`Math.floor(棒序號 ÷ 每日棒數)\` = 日序號(${h} 小時棒 ⇒ 每日 ${bpd} 根;`],
    ['供日內層級之進場時刻結構(進場時段、進場棒在當日之位置)與以進場棒之價為準之計算', 1, ({ bpd, a }) => (bpd > 1 ? a : '供以進場棒之價為準之計算(每日只有 1 根,無日內之進場時刻結構)')],
    ['供出場側之棒層級結構(出場棒之時段、出場棒之價量狀態)', 1, ({ bpd, a }) => (bpd > 1 ? a : '供出場側之棒層級結構(出場棒之價量狀態;每日只有 1 根,無日內之時段)')],
    ['、`barsPerDay`(6)', 1, ({ bpd }) => `、\`barsPerDay\`(${bpd})`],
    ['`lastEntryAgo`(距最近一次進場之 K 棒數;', 1, ({ h }) => `\`lastEntryAgo\`(距最近一次進場之 K 棒數〔每根 ${h} 小時〕;`],
    ['`nBack` 預設 180,超過已有之棒數者只給到數據起點', 2, ({ h }) => `\`nBack\` 預設 180〔根;每根 ${h} 小時 ⇒ 約 ${Math.round(180 * h / 24 * 100) / 100} 日〕,超過已有之棒數者只給到數據起點`],
    ['成本(每次決策;以約 900 個因子、33 萬個條件之策略庫為例)', 1, () => '成本(每次決策;以每根 4 小時、約 900 個因子、33 萬個條件之策略庫為例;成本約與 K 棒數成正比)'],
    ['`nBack` 預設 180,取整', 1, ({ h }) => `\`nBack\` 預設 180〔根;每根 ${h} 小時〕,取整`],
]
//sideText, 求解窗之寫法(只給一側者只寫該側; 皆未給者回 null)
let fitSidesOf = (f) => (f.l && f.s ? `做多策略之求解窗止於 ${f.l},做空止於 ${f.s}` : (f.l ? `做多策略之求解窗止於 ${f.l}` : (f.s ? `做空策略之求解窗止於 ${f.s}` : null)))
let CONTRACT_FACTS = [
    //相位數(eval.phases 之長度; 規則 R-REC-36): 先於其他錨點改寫(其後之錨點之文字不含「七相位」之字樣), 三種寫法皆為參考版所寫(七個起始相位、七個相位、七相位 × 6 處); 「既有七欄」不是相位, 不在其內
    ['七個起始相位', 1, (v) => v.ph('個起始相位')],
    ['七個相位', 1, (v) => v.ph('個相位')],
    ['七相位', 6, (v) => v.ph('相位')],
    ['- 每 7 日決策一次;', 1, (v) => `- 每 ${v.cad} 日決策一次;`],
    ['(日)各跑一遍取平均。第一個決策日在數據起點後 180 日(暖機)。', 1, (v) => `(日)各跑一遍取平均。第一個決策日在數據起點後 ${v.warm} 日(暖機)。`],
    ['回傳之策略於其後 7 日內的每個進場訊號', 1, (v) => `回傳之策略於其後 ${v.cad} 日內的每個進場訊號`],
    ['訓練期(2022-07-01 ~ 2025-10-06)= 策略庫之求解期', 1, (v) => `訓練期(${v.trS} ~ ${v.trE})= 策略庫之求解期`],
    ['(做多策略之求解窗止於 2025-04-08,做空止於 2025-10-06)', 1, (v) => (fitSidesOf(v.fit) ? `(${fitSidesOf(v.fit)})` : '')],
    ['**回測期(2025-10-06 ~ 2026-07-31)= 評估期**', 1, (v) => `**回測期(${v.btS} ~ ${v.btE})= 評估期**`],
    ['2026-08-01 以後之資料不提供', 1, (v) => (v.ho ? `${v.ho} 以後之資料不提供` : '回測期以後之資料不提供')],
    ['回測期只有約 10 個月', 1, (v) => `回測期只有${v.btLen}`],
    ['做多 = 2025-04-08、做空 = 2025-10-06 所對應之棒序號', 1, (v) => (v.fit.l && v.fit.s ? `做多 = ${v.fit.l}、做空 = ${v.fit.s} 所對應之棒序號` : (v.fit.l || v.fit.s ? `${v.fit.l ? `做多 = ${v.fit.l}` : `做空 = ${v.fit.s}`} 所對應之棒序號(另一側為 -1)` : '設定 `eval.fitEnd` 所對應之棒序號(未設定者為 -1)'))],
    ['硬限制:**月均單 ≤ 400、最大同時持倉 ≤ 50**', 1, (v) => `硬限制:**月均單 ≤ ${v.lim.monthlyOrders}、最大同時持倉 ≤ ${v.lim.peakHold}**`],
    ['相位 0 與 3、7 日地平線、不算虛無', 1, (v) => `相位 0 與 3、${v.cad} 日地平線、不算虛無`],
    ['1/3/7/14/30 日新鮮度、同劑量虛無 64 抽', 1, (v) => `${v.hz.join('/')} 日新鮮度、同劑量虛無 ${v.draws} 抽`],
    ['選集於其後 1 / 3 / 7 / 14 / 30 日內之等效年化', 1, (v) => `選集於其後 ${v.hz.join(' / ')} 日內之等效年化`],
    ['重複 64 次', 1, (v) => `重複 ${v.draws} 次`],
    ['1 = `S ≥ 15` 且各虛無(同劑量;有算時另含同訊號量、同活躍度、同側同活躍度)之 `p ≤ 0.05`;2 = 各地平線之新鮮度皆 ≥ 10 且最差相位 ≥ 5;3 = 月均單 ≤ 300 且最大同時持倉 ≤ 30。', 1, (v) => `1 = \`S ≥ ${v.sc.S}\` 且各虛無(同劑量;有算時另含同訊號量、同活躍度、同側同活躍度)之 \`p ≤ 0.05\`${v.sc.timeP === undefined ? '' : `,且組成對照之時間誤差之 \`pTime\` ≤ ${v.sc.timeP}`};2 = 各地平線之新鮮度皆 ≥ ${v.sc.freshMin} 且最差相位 ≥ ${v.sc.worstPhaseMin};3 = 月均單 ≤ ${v.sc.monthlyOrders} 且最大同時持倉 ≤ ${v.sc.peakHold}。`],
    //虛無之 p 之門檻(上一列改寫後之 5 處; 同一值)
    ['p ≤ 0.05', 5, (v) => `p ≤ ${v.sc.nullP}`],
    ['分為 10 層', 1, (v) => `分為 ${v.bins} 層`],
    //活躍度分層之另一處(同活躍度虛無之說明)
    ['只分 10 層', 1, (v) => `只分 ${v.bins} 層`],
    ['名次 ±50 名內', 1, (v) => `名次 ±${v.half} 名內`],
    ['每個決策視窗(7 日)之訊號數', 1, (v) => `每個決策視窗(${v.cad} 日)之訊號數`],
    ['至多約 90 秒', 1, (v) => `至多約 ${v.wait} 秒`],
    //時間字串之格式例(以訓練期起點之日期為例)
    ['(如 `2022-07-01T00:00:00`;', 1, (v) => `(如 \`${v.trS}T00:00:00\`;`],
]

//factsOf, 合約所寫之使用端之事實(取自設定): 決策間隔、暖機、地平線、虛無抽數、活躍度分層、名次寬度、資源閘之等待未給者 = 評估器之預設(即參考版所寫之值);
//  期間、判讀之門檻、硬上限為必要之設定(建帳本、評估與判讀皆讀), 缺者照參考版所寫; 求解窗與保留期之起點為選配, 未給者不寫日期
//  數值之取值與其使用處同一規則: eval、score 之各值依評估器之 cfgNumOf / evalScoreOf(數字字串轉為數值; 判讀與硬上限以數值比較); resources 之等待依資源閘之 resourceCfgOf(數字字串轉為數值、無效 = 90; 排程第 606 項)
//  期間、求解窗、保留期之起點給了而不是時間字串 ⇒ 拋 invalid periods.… / invalid eval.fitEnd.…(不寫出任何檔; 規則 R-EV-65; 原: 靜默改寫參考版之日期或略去日期, 合約與設定不符)
let TIME_DESC = 'a time string YYYY-MM-DDTHH:mm:ss (no milliseconds and no time zone)'
let factsOf = (st) => {
    let s = st && typeof st === 'object' ? st : {}
    let timeOf = (rd, k, def = null) => rd.strict(k, def, istime, TIME_DESC)
    let pe = sectOf(s.periods, 'periods')
    let tr = subOf(pe, 'periods', 'train')
    let bt = subOf(pe, 'periods', 'backtest')
    let ev = s.eval && typeof s.eval === 'object' ? s.eval : {}
    //影響評估之數字(暖機日數、決策間隔、虛無抽數、活躍度分層數、名次寬度): 與評估器同一函數(evalCfgNumsOf); 未給 = 預設; 給了而無效 ⇒ 拋 invalid eval.<鍵>(不寫出任何檔)
    let en = evalCfgNumsOf(ev, 'eval')
    //判讀之門檻(階梯 1 ~ 3): 與評估器(scoreOf)、設定之預檢、任務書同一函數(evalScoreOf; 排程第 606 項; R-EV-44 ④之二、R-EV-55): 未給 = 參考版所寫之值、數字字串轉為數值、給了而無效 ⇒ 拋 invalid score.<鍵>(不寫出任何檔; 原: 無效者靜默改用參考版所寫之值)
    let sc = evalScoreOf(s.score, 'score')
    let fe = sectOf(ev.fitEnd, 'eval.fitEnd', ['long', 'short'])
    //硬上限(月均單、最大同時持倉): 與評估器(scoreOf)、任務書(texts.mjs)同一個取值函數與同一預設 400 / 50(evalLimitsOf; 規則 R-EV-44 ④之二); 給了而無效 ⇒ 拋 invalid eval.limits.<鍵>(不寫出任何檔)
    let lim = evalLimitsOf(ev, 'eval')
    let rs = s.resources && typeof s.resources === 'object' ? s.resources : {}
    let btS = timeOf(bt, 'start', '2025-10-06T00:00:00')
    let btE = timeOf(bt, 'end', '2026-07-31T00:00:00')
    return {
        cad: en.cadenceDays,
        ph: (tail) => phaseText(phaseCountOf(ev), tail),
        warm: en.warmupDays,
        trS: dateOf(timeOf(tr, 'start')) || '2022-07-01',
        trE: dateOf(timeOf(tr, 'end')) || '2025-10-06',
        btS: dateOf(btS),
        btE: dateOf(btE),
        btLen: periodLenText(btS, btE),
        //保留期之起點為選配之設定(同共同儲存區之說明): 未給者不寫日期
        ho: dateOf(timeOf(pe, 'holdoutFrom')),
        //求解窗為選配之設定: 未給者不寫日期(合約改為「設定 eval.fitEnd 所對應…」之通稱)
        fit: { l: dateOf(timeOf(fe, 'long')), s: dateOf(timeOf(fe, 'short')) },
        lim,
        hz: horizonsOf(ev),
        draws: en.nullDraws,
        sc: {
            S: sc.ladder1.S,
            nullP: sc.ladder1.nullP,
            timeP: sc.ladder1.timeP,
            freshMin: sc.ladder2.freshMin,
            worstPhaseMin: sc.ladder2.worstPhaseMin,
            monthlyOrders: sc.ladder3.monthlyOrders,
            peakHold: sc.ladder3.peakHold,
        },
        bins: en.actBins,
        half: en.sideActHalf,
        //評估層之資源閘之最長等待(秒): 與評估器之資源閘(src/cli/eval.mjs)同一函數(resourceCfgOf; 排程第 606 項; 同一鍵單一解讀): 數字字串轉為數值、未給或無效 = 90
        wait: resourceCfgOf(rs).evalGate.maxWaitSec,
    }
}

/**
 * 依每根 K 棒之時長與專案之設定產出合約之參考版(規則 R-REC-36):套件之參考版為每根 4 小時、參考設定之數值之寫法;
 * barHours 不為 4 者改寫與週期有關之字句(每根時長、每日棒數、ctx.meta.barsPerDay、nBack 之換算、lastEntryAgo 之單位;每日 1 根者另改日內時刻結構之用途);
 * 屬使用端之事實(期間、保留期起點、回測期長度、求解窗、決策間隔、暖機、地平線、虛無抽數、判讀之門檻、硬上限、活躍度分層、名次寬度、資源閘之等待)一律以 settings 之值改寫(未給之項為參考版所寫之值);
 * 每根 4 小時且設定之值與參考版所寫者相同(或未給 settings)者與參考版逐字相同;錨點之出現次數與預期不合者拋錯(參考版改動而未同步)
 *
 * @param {String} ref 輸入合約之參考版全文(contract/pick-contract.md)
 * @param {Object} [opt={}] 輸入設定物件,預設{}
 * @param {Number} [opt.barHours=4] 輸入每根 K 棒之小時數(須整除 24),預設4
 * @param {Object} [opt.settings=null] 輸入專案之設定(settings.json 之內容;讀 periods、eval、score、resources),預設null(只依 barHours 改寫)
 * @returns {String} 回傳合約之全文
 * @example
 * let text = renderContract(ref, { barHours: 24 })
 */
let renderContract = (ref, { barHours = 4, settings = null } = {}) => {
    let h = normBarHours(barHours, 'barHours')
    let bpd = Math.round(24 / h)
    let out = ref
    let apply = (rules, v) => {
        for (let [a, cnt, f] of rules) {
            let parts = out.split(a)
            if (parts.length - 1 !== cnt) {
                throw new Error(`renderContract: the reference contract must contain the anchor ${JSON.stringify(a.slice(0, 24))} exactly ${cnt} time(s)`)
            }
            out = parts.join(f({ ...v, a }))
        }
    }
    if (h !== 4) {
        apply(CONTRACT_CYCLE, { h, bpd })
    }
    if (settings) {
        apply(CONTRACT_FACTS, factsOf(settings))
    }
    return out
}

//refSettingsOf, 寫入全新專案根之參考設定(只在不存在時; 套件之 settings.json): 每根 4 小時者原樣(逐位相同), 其他者只改 source.barHours 之值(其餘逐字不變)
let refSettingsOf = (text, h) => {
    if (h === 4) {
        return text
    }
    let re = /("barHours"\s*:\s*)4(?=\s*[,}\r\n])/g
    let n = (text.match(re) || []).length
    if (n !== 1) {
        throw new Error('initProject: the reference settings.json must contain "barHours": 4 exactly once')
    }
    let out = text.replace(re, `$1${h}`)
    if (JSON.parse(out).source.barHours !== h) {
        throw new Error('initProject: the reference settings.json must have source.barHours')
    }
    return out
}

//projStOf, 專案根既有之 settings.json 之內容: 無檔者 null; 檔在而讀不到、不是合法之 JSON 或不是物件 ⇒ 拋錯(規則 R-EV-65; 訊息固定、只指名檔名、不帶路徑與內容)
//  原: 讀不到即當成沒有設定 ⇒ 以每根 4 小時產出合約與進入檔, 與設定檔原意不符而無任何提示
let SETTINGS_MSG = 'invalid settings.json: must be a readable JSON file with an object (fix or remove settings.json in the project root)'
let projStOf = (fp) => {
    if (!fs.existsSync(fp)) {
        return null
    }
    let r = fsReadJson(fp)
    if (r.error && r.error.code === 'ENOENT') {
        return null
    }
    if (r.error || !isPlainObj(r.success)) {
        throw new Error(SETTINGS_MSG)
    }
    //鍵名之檢查與讀設定同一函數(getSettings 於其後之每一道指令皆拒絕者, 於此先拒)
    settingsKeysCheck(r.success, 'settings.')
    return r.success
}

//lfOf, 換行統一為 LF(比較既有之檔與將寫入之內容前; 只有換行格式不同者, 如版控檢出為 CRLF, 視為相同而不改寫)
let lfOf = (s) => s.replace(/\r\n/g, '\n')

//hasFile, 檔是否已存在: 0 位元組之檔視為沒有該檔(例: 前一次寫到一半而中止), 重新產生(規則 R-PKG-17); settings.json 除外(空檔照規則 R-EV-65 拒收, 見 projStOf)
let hasFile = (fp) => {
    if (!fs.existsSync(fp)) {
        return false
    }
    let s = fs.statSync(fp)
    return !(s.isFile() && s.size === 0)
}

/**
 * 把本套件接到一個專案根: 建立或更新進入檔與參考檔(安裝或升版後執行一次)
 * 各檔之覆寫規則見檔頭說明; 專案根不可為套件夾本身, 否則拋錯
 * 每根之時長 = opt.barHours > 專案既有之 settings.json 之 source.barHours > 4;兩處皆給而不同、或不合者拋錯(未寫任何檔)
 * 全新專案根(無 settings.json)之參考設定之 source.barHours = 每根之時長(4 小時者原樣複製);合約之參考版依每根之時長與專案之設定(既有者,否則為所寫之參考設定)產出(renderContract)
 *
 * 輸入之檢測:opt 非一般物件、root 給了而非非空字串、dry 或 force 給了而非 true / false(字串 'false'、數字皆非布林)皆同步拋 invalid opt.<鍵>: must be …(固定訊息、不帶輸入值;未寫任何檔)
 * 既有之設定檔:settings.json 在而讀不到、不是合法之 JSON 或不是物件者拋 invalid settings.json: must be …,有不認得之鍵者拋 invalid settings.<節>: must only have keys …(皆未寫任何檔)
 * 既有之檔與將寫入之內容只有換行格式不同者視為相同(列入 kept、不改寫)
 *
 * @param {Object} [opt={}] 輸入設定物件,預設{}
 * @param {String} [opt.root] 輸入專案根路徑(非空字串),未給時取環境變數 ARSI_ROOT,再無則取行程工作目錄
 * @param {Boolean} [opt.dry=false] 輸入是否只列出將寫入之檔而不實際寫入(只收 true / false),預設false
 * @param {Boolean} [opt.force=false] 輸入是否覆寫已存在而非本工具所產生之進入檔(只收 true / false),預設false
 * @param {Number|String} [opt.barHours] 輸入每根 K 棒之小時數(須整除 24),預設未給(取專案既有之設定,再無為 4)
 * @returns {Object} 回傳 { root(專案根絕對路徑), written(已寫入或將寫入之相對路徑陣列), kept(未變之相對路徑陣列), skipped(因非本工具所產生而未覆寫者), differs(合約與參考版不同者) }
 * @example
 * let r = initProject({ root: './myproj', dry: true })
 */
let initProject = (opt = {}) => {
    //輸入之檢測(跨套件規格 V4、K5、§5.1; R-EV-54 ①; 同步且有副作用者 ⇒ 先於任何寫入拋固定訊息): opt 須為一般物件(null、undefined 視為未給);
    //  root(寫入之專案根)給了而不是非空字串、dry(只列出不寫入)與 force(覆寫非本工具所產生之檔)給了而不是 true / false ⇒ 拋 invalid opt.<鍵>: must be …(安全相關: 不改用預設)
    //  原: `dry: 'false'` ⇒ 為真 ⇒ 不寫(與意圖相反)、`force: 'false'` ⇒ 為真 ⇒ 覆寫非本工具之檔、`root: ''` 或 0 ⇒ 靜默取環境變數或工作目錄; opt 為 null ⇒ 原生 TypeError; 未給(undefined 或 null)取預設
    let o = optOf(opt)
    let rd = rdOf(o)
    let root = strOpt(rd, 'root', null)
    let dry = boolOpt(rd, 'dry', false)
    let force = boolOpt(rd, 'force', false)
    let barHours = rd.read('barHours')
    let fdRoot = path.resolve(root || process.env.ARSI_ROOT || process.cwd())
    if (path.resolve(fdRoot) === FD_PKG) {
        throw new Error('專案根不可為套件夾本身(套件夾已自帶進入檔與參考檔)')
    }
    //合約之參考版與參考設定(規則 R-REC-36): 先於寫任何檔決定每根之時長(不合者拋錯, 未寫任何檔)
    let fpSt = path.join(fdRoot, 'settings.json')
    let projSt = projStOf(fpSt)
    let stSrc = projSt && isPlainObj(projSt.source) ? projSt.source : {}
    let hOpt = barHours === undefined || barHours === null ? null : normBarHours(barHours, 'barHours')
    let hSt = stSrc.barHours === undefined || stSrc.barHours === null ? null : normBarHours(stSrc.barHours, 'source.barHours')
    if (hOpt !== null && hSt !== null && hOpt !== hSt) {
        throw new Error('invalid barHours: must equal source.barHours of settings.json')
    }
    let h = hOpt !== null ? hOpt : (hSt !== null ? hSt : 4)
    let refSettingsText = refSettingsOf(fs.readFileSync(path.join(FD_PKG, 'settings.json'), 'utf8'), h)
    //合約所依之設定: 專案既有者; 全新專案根為本次所寫之參考設定
    let stForContract = projSt || JSON.parse(refSettingsText)
    let refContract = renderContract(fs.readFileSync(path.join(FD_PKG, 'contract', 'pick-contract.md'), 'utf8'), { barHours: h, settings: stForContract })
    let written = []
    let kept = []
    let skipped = []
    let put = (rel, text, { onlyIfAbsent = false, needMark = false } = {}) => {
        let fp = path.join(fdRoot, rel)
        if (hasFile(fp)) {
            if (onlyIfAbsent) {
                kept.push(rel)
                return
            }
            let cur = fs.readFileSync(fp, 'utf8')
            if (needMark && !cur.startsWith(MARK)) {
                skipped.push(rel)
                return
            }
            if (lfOf(cur) === lfOf(text)) {
                kept.push(rel)
                return
            }
        }
        if (!dry) {
            writeTextReq(fp, text, `can not write ${rel}`)
        }
        written.push(rel)
    }
    for (let c of CLIS) {
        put(`g_${c}.mjs`, shimOf(`${PKG}/src/cli/${c}.mjs`, 0), { needMark: !force })
    }
    let tools = fs.readdirSync(path.join(FD_PKG, 'src', 'tools')).filter((f) => /\.mjs$/.test(f)).map((f) => f.replace(/\.mjs$/, '')).filter((t) => !TOOLS_SKIP.has(t)).sort()
    for (let t of tools) {
        put(`tools/${t}.mjs`, shimOf(`${PKG}/src/tools/${t}.mjs`, 1), { needMark: !force })
    }
    let copy = (from, to, opt) => put(to, fs.readFileSync(path.join(FD_PKG, from), 'utf8'), opt)
    //合約: 專案維護; 不存在才寫, 與參考版不同者另寫參考版供比對(先統一換行再比: 只有換行格式不同者, 如版控檢出為 CRLF, 視為相同)
    let differs = []
    {
        let ref = refContract
        let fpC = path.join(fdRoot, 'docs', 'pick-contract.md')
        let fpSide = path.join(fdRoot, 'docs', 'pick-contract.pkg.md')
        if (!hasFile(fpC)) {
            put('docs/pick-contract.md', ref)
        }
        else if (lfOf(fs.readFileSync(fpC, 'utf8')) === lfOf(ref)) {
            kept.push('docs/pick-contract.md')
            if (fs.existsSync(fpSide) && !dry) {
                fs.rmSync(fpSide, { force: true })
            }
        }
        else {
            differs.push('docs/pick-contract.md')
            put('docs/pick-contract.pkg.md', ref)
        }
    }
    copy('examples/pick_example.mjs', 'examples/pick_example.mjs')
    copy('arms/base.json', 'arms/base.json', { onlyIfAbsent: true })
    //參考設定(只在不存在時): 每根 4 小時者原樣, 其他者 source.barHours 為本次之每根時長(規則 R-REC-36)
    put('settings.json', refSettingsText, { onlyIfAbsent: true })
    return { root: fdRoot, written, kept, skipped, differs }
}

//直接執行時(非被匯入): 依命令列執行並列出結果
if (isMainModule(import.meta.url)) {
    //agent(ARSI_AGENT_ROLE = node / dream)⇒ 拒跑(離開碼 2; 於任何寫入之前; 規則 R-RUN-11); 被匯入時(initProject 函數)不受影響
    guardEntry('initProject')
    //命令列之旗標只認 --root <專案根>、--bar-hours <h>、--dry、--force(TOOL_FLAGS.initProject; 空白分隔): 等號、未列、重複、多餘之值與 --root 無值一律拒收(離開碼 2; 於任何寫入之前; 訊息固定、不帶輸入值;
    //  原: 靜默忽略 —— --root=<目錄> 把檔案寫入工作目錄、--dryrun 實際寫入、--root 無值寫入工作目錄); --bar-hours 之無值與值不合沿用 initProject 之 invalid barHours(own)
    cliGuard('initProject')
    let i = process.argv.indexOf('--root')
    //--bar-hours <h>: 其後無值(或為另一個旗標)者視為無效之值(拋 invalid barHours, 未寫任何檔), 不當成未給
    let ib = process.argv.indexOf('--bar-hours')
    let bv = ib > 0 ? process.argv[ib + 1] : undefined
    let r
    try {
        r = initProject({ root: i > 0 ? process.argv[i + 1] : null, dry: process.argv.includes('--dry'), force: process.argv.includes('--force'), ...(ib > 0 ? { barHours: bv === undefined || bv.startsWith('--') ? '' : bv } : {}) })
    }
    catch (err) {
        console.log(`未執行: ${getErrorMessage(err)}`)
        process.exit(2)
    }
    console.log(`專案根 ${r.root}:${process.argv.includes('--dry') ? '將寫入' : '已寫入'} ${r.written.length} 檔${r.written.length ? `(${r.written.join('、')})` : ''};未變 ${r.kept.length} 檔${r.skipped.length ? `;**未覆寫 ${r.skipped.length} 檔**(同名而非本工具所產生;確認可捨棄後加 --force: ${r.skipped.join('、')})` : ''}${r.differs.length ? `;**合約與套件之參考版不同**(未覆寫;參考版已寫為 docs/pick-contract.pkg.md,請比對後併入)` : ''}`)
}


export { initProject, renderContract, shimOf, MARK, CLIS }
export default initProject
