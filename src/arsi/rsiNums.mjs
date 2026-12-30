import getOptReader from 'wsemi/src/getOptReader.mjs'
import isPlainObj from 'wsemi/src/isPlainObj.mjs'


//settings.rsi / settings.agents 之數值鍵之取值(排程第 595 項; 跨套件規格〈輸入參數之檢測機制〉K3、K4、K7): 檢測之值即使用之值
//  這些鍵屬「執行面與讀數面之選填設定」(每輪節點數、併行數、額度門檻、文件整理上限、側別讀數門檻、逾時): 不決定評估或回測之數字(那些在 settings.eval / settings.backtest: 給了而無效即拒絕, R-EV-44 ④之二、R-EV-50),
//  依 K3 之分類: 給了而無效 ⇒ 視為未給、改用預設(不拋錯、不當 0); 數字字串(去頭尾空白之十進位寫法, wsemi isenum)轉為數值後才使用(K7; 原: 多數處以 Number.isInteger / typeof number 判定而數字字串被靜默當成未給,
//  或以 `||`、原值比較而字串與 0 被當成不同之值)
//  同一物件內一致: settings.rsi.memberCheck、exposure(R-REC-48、R-REC-51)早已用同一口徑(無效即用預設、數字字串轉數值)
//  只匯入 wsemi 之判斷函數

//RSI_NUM_KINDS, 數值之種類: [說明, 值域(wsemi iseint / isenum 之範圍), 是否為整數]
let RSI_NUM_KINDS = {
    posInt: ['a positive integer', { min: 1 }, true],
    nonNegInt: ['a non-negative integer', { min: 0 }, true],
    //任意正負之整數(maxConsecutiveFailures 之 ≤ 0 = 關閉; reverifyParallel 取值後夾於 1 ~ 8)
    int: ['an integer', {}, true],
    int2: ['an integer of at least 2', { min: 2 }, true],
    posNum: ['a positive number', { gt: 0 }, false],
    nonNegNum: ['a non-negative number', { min: 0 }, false],
    num: ['a finite number', {}, false],
    unit: ['a number from 0 to 1', { min: 0, max: 1 }, false],
    //逾時之分鐘數: 正數, 且不超過 35791(換成毫秒不超過 Node 計時器之上限 2147483647; 超過者計時器溢位而立即觸發)
    //  分與秒之上限取訊息所寫之整數(規則 R-EV-65): 2147483647 / 60000 換回毫秒因浮點誤差為 2147483647.0000002, 仍超過上限
    timerMin: ['a positive number of minutes that is at most 35791', { gt: 0, max: 35791 }, false],
    //逾時之毫秒數(src/domain/proc.mjs 之 runNodeProc): 正數, 且不超過 2147483647(Node 計時器之上限)
    timerMs: ['a positive number of milliseconds that is at most 2147483647', { gt: 0, max: 2147483647 }, false],
    //等待之間隔之秒數(tools/waitEvent.mjs 之 --poll-sec): 正數, 且不超過 2147483(同上之理由)
    timerSec: ['a positive number of seconds that is at most 2147483', { gt: 0, max: 2147483 }, false],
    //最長等待之秒數 / 分鐘數(settings.resources.evalMaxWaitSec、maxWaitMin; 資源閘之等待上限): 非負數(0 = 不等待: 最近之取樣在門檻之外或無可用之近期取樣者立即放行, 不為取樣而等; 規則 R-RUN-21 ②), 且不超過 2147483 秒 / 35791 分(同上之理由; 跨套件規格 §3.7)
    waitSec: ['a non-negative number of seconds that is at most 2147483', { min: 0, max: 2147483 }, false],
    waitMin: ['a non-negative number of minutes that is at most 35791', { min: 0, max: 35791 }, false],
}

//RSI_NUMS, 各鍵之種類(單一定義): 設定之路徑 → 種類; 無效或未給 ⇒ 預設(呼叫端所給); unit-rsiNums 以原始碼之盤點核對「各鍵之讀取皆經 rsiNumOf」
let RSI_NUMS = {
    'rsi.nodesPerRound': 'posInt',
    'rsi.parallelNodes': 'posInt',
    'rsi.roundsPerRun': 'posInt',
    'rsi.maxArmsPerNode': 'posInt',
    'rsi.refDreams': 'posInt',
    'rsi.refTopNodes': 'posInt',
    'rsi.reverifyParallel': 'int',
    'rsi.docLimits.maxBytes': 'posInt',
    'rsi.docLimits.keepBytes': 'nonNegInt',
    'rsi.docLimits.keepRows': 'nonNegInt',
    'rsi.preflight.lockStaleHours': 'posNum',
    'rsi.preflight.quotaMaxPercent': 'num',
    'rsi.preflight.maxConsecutiveFailures': 'int',
    'rsi.sideRead.minNodes': 'int2',
    'rsi.sideRead.top': 'int2',
    'rsi.sideRead.corrAbs': 'unit',
    'rsi.sideRead.lo': 'unit',
    'rsi.sideRead.hi': 'unit',
    'agents.<role>.timeoutMin': 'timerMin',
    'agents.<role>.quotaMaxPercent': 'num',
}

/**
 * 設定之數值之取值(K3): 數字與數字字串(wsemi isenum; 去頭尾空白之十進位寫法之有限數)轉為數值後須合種類(RSI_NUM_KINDS); 其餘(未給、null、布林、陣列、物件、非數字字串、NaN、±Infinity、BigInt)與超出值域者回 null(呼叫端用預設)
 * 數字原樣回傳(-0 為 0); 數字字串轉為數值(例: '4' → 4); 以 wsemi getOptReader 之 rd.int / rd.num 讀取(規則 R-EV-65)
 *
 * @param {*} v 輸入設定之值
 * @param {String} kind 輸入種類(RSI_NUM_KINDS 之鍵)
 * @returns {Number|null} 回傳數值, 無效或未給回傳 null
 * @example
 * rsiNumOf('4', 'posInt')
 * // => 4
 * rsiNumOf('abc', 'posInt')
 * // => null
 */
let rsiNumOf = (v, kind) => {
    let k = RSI_NUM_KINDS[kind]
    if (!k) {
        throw new Error(`invalid kind: must be one of ${Object.keys(RSI_NUM_KINDS).join(', ')}`)
    }
    let rd = getOptReader('w-trade-adaptivess', { v })
    return k[2] ? rd.int('v', null, k[1]) : rd.num('v', null, k[1])
}

//orOf, 取值或預設(有效取轉換值, 無效或未給取 def)
let orOf = (v, kind, def) => {
    let x = rsiNumOf(v, kind)
    return x === null ? def : x
}

//objOf, 非一般物件(含陣列、null)視為空物件
let objOf = (v) => (isPlainObj(v) ? v : {})

/**
 * 每個節點至多幾個臂(settings.rsi.maxArmsPerNode; 正整數, 預設 4): 領域之閘門與任務書之說明共用此函數(檢測之值即使用之值)
 *
 * @param {Object|null} rsiCfg 輸入設定之 rsi 物件
 * @returns {Number} 回傳至多幾個臂
 * @example
 * maxArmsOf({ maxArmsPerNode: '3' }) // => 3
 */
let maxArmsOf = (rsiCfg) => orOf(objOf(rsiCfg).maxArmsPerNode, 'posInt', 4)

/**
 * 做夢任務書之參考(settings.rsi.refDreams: 近幾份做夢文件, 預設 2; refTopNodes: 前幾名之節點, 預設 3; 皆正整數)
 *
 * @param {Object|null} rsiCfg 輸入設定之 rsi 物件
 * @returns {Object} 回傳 { refDreams, refTopNodes }
 * @example
 * refCountsOf({ refDreams: '4' }) // => { refDreams: 4, refTopNodes: 3 }
 */
let refCountsOf = (rsiCfg) => {
    let o = objOf(rsiCfg)
    return { refDreams: orOf(o.refDreams, 'posInt', 2), refTopNodes: orOf(o.refTopNodes, 'posInt', 3) }
}

/**
 * 重算之併行數(settings.rsi.reverifyParallel; 整數取值後夾於 1 ~ 8, 預設 4)
 *
 * @param {Object|null} rsiCfg 輸入設定之 rsi 物件
 * @returns {Number} 回傳併行數
 * @example
 * reverifyParOf({ reverifyParallel: '3' }) // => 3
 */
let reverifyParOf = (rsiCfg) => Math.max(1, Math.min(8, orOf(objOf(rsiCfg).reverifyParallel, 'int', 4)))

/**
 * 專案指引文件之自動整理之上限(settings.rsi.docLimits 之 maxBytes、keepBytes、keepRows; 無效或未給者為 undefined ⇒ archiveExperience / archiveFeedback 用其預設)
 * 領域之輪末與 tools/archiveDocs.mjs 共用(同一鍵單一解讀)
 *
 * @param {Object|null} rsiCfg 輸入設定之 rsi 物件(docLimits 為 false 者由呼叫端另判)
 * @returns {Object} 回傳 { maxBytes, keepBytes, keepRows }
 * @example
 * docLimitsOf({ docLimits: { maxBytes: '20000' } }) // => { maxBytes: 20000, keepBytes: undefined, keepRows: undefined }
 */
let docLimitsOf = (rsiCfg) => {
    let d = objOf(objOf(rsiCfg).docLimits)
    let at = (v, kind) => {
        let x = rsiNumOf(v, kind)
        return x === null ? undefined : x
    }
    return { maxBytes: at(d.maxBytes, 'posInt'), keepBytes: at(d.keepBytes, 'nonNegInt'), keepRows: at(d.keepRows, 'nonNegInt') }
}

/**
 * 起跑前自檢之數值(settings.rsi.preflight 之 lockStaleHours〔正數, 預設 6〕、quotaMaxPercent〔有限數, 預設 95〕、maxConsecutiveFailures〔整數, 預設 2; ≤ 0 = 不以連續失敗擋〕)
 * g_rsi.mjs、tools/quota.mjs 與領域共用
 *
 * @param {Object|null} rsiCfg 輸入設定之 rsi 物件
 * @returns {Object} 回傳 { lockStaleHours, quotaMaxPercent, maxConsecutiveFailures }
 * @example
 * preflightOf({ preflight: { quotaMaxPercent: '90' } }) // => { lockStaleHours: 6, quotaMaxPercent: 90, maxConsecutiveFailures: 2 }
 */
let preflightOf = (rsiCfg) => {
    let p = objOf(objOf(rsiCfg).preflight)
    return { lockStaleHours: orOf(p.lockStaleHours, 'posNum', 6), quotaMaxPercent: orOf(p.quotaMaxPercent, 'num', 95), maxConsecutiveFailures: orOf(p.maxConsecutiveFailures, 'int', 2) }
}

//RESOURCE_NUMS, settings.resources 之各鍵之種類(單一定義; 排程第 606 項; R-EV-55): 資源上限屬執行面之設定(不決定評估或回測之數字)⇒ K3(給了而無效 ⇒ 視為未給、改用預設; 數字字串轉為數值: K7、K4);
//  計時值(sampleSec、pollSec、evalMaxWaitSec、maxWaitMin)依 §3.7(正數 / 非負數, 且不超過 2147483 秒 / 35791 分); 門檻與上限(cpuMax、ramUsedMaxGB、cpuStart、ramStartGB、evalCpuStart)為有限數(同改前: 數字原樣、不另設值域)
//  讀取者三處皆經 resourceCfgOf(同一鍵單一解讀): 迴圈(domain.mjs; loopGate)、評估器之資源閘(src/cli/eval.mjs; evalGate)、合約之參考版(tools/initProject.mjs; evalMaxWaitSec)
let RESOURCE_NUMS = { cpuMax: 'num', ramUsedMaxGB: 'num', cpuStart: 'num', ramStartGB: 'num', sampleSec: 'timerSec', pollSec: 'timerSec', maxWaitMin: 'waitMin', evalCpuStart: 'num', evalMaxWaitSec: 'waitSec' }

//EVAL_GATE_WAIT_SEC, 評估層之資源閘之最長等待(秒)之預設(evalMaxWaitSec 未給或無效時); EVAL_GATE_CPU_MARGIN, evalCpuStart 未給時之預設 = cpuMax − 此值(最低 1)
let EVAL_GATE_WAIT_SEC = 90
let EVAL_GATE_CPU_MARGIN = 5

/**
 * 資源上限之設定(settings.resources)之取值(K3): 各鍵依 RESOURCE_NUMS 以 rsiNumOf 取值(數字與數字字串轉為數值; 其餘、無效與超出值域者為 null = 未給 ⇒ 由資源閘用其預設); 每個鍵只讀一次
 * 迴圈、評估層之資源閘與合約之參考版共用此函數(同一鍵單一解讀); 回傳 { 各鍵(數值或 null), loopGate, evalGate }:
 * loopGate = createResourceMonitor 給迴圈用之選項(maxWaitMin 換成秒); evalGate = 評估層之資源閘之選項(cpuStart 取 evalCpuStart, 未給 = cpuMax − 5〔最低 1〕; maxWaitSec 取 evalMaxWaitSec, 未給 = 90; 無 sampleSec 與 pollSec〔評估層固定 pollSec 5〕)
 *
 * @param {Object|null} rs 輸入設定之 resources 物件(非物件視為未給)
 * @returns {Object} 回傳 { cpuMax, ramUsedMaxGB, cpuStart, ramStartGB, sampleSec, pollSec, maxWaitMin, evalCpuStart, evalMaxWaitSec, loopGate, evalGate }
 * @example
 * resourceCfgOf({ cpuMax: '70', evalMaxWaitSec: 'abc' }).evalGate
 * // => { cpuMax: 70, ramUsedMaxGB: null, cpuStart: 65, ramStartGB: null, maxWaitSec: 90 }
 */
let resourceCfgOf = (rs) => {
    let o = objOf(rs)
    let out = {}
    for (let [k, kind] of Object.entries(RESOURCE_NUMS)) {
        out[k] = rsiNumOf(o[k], kind)
    }
    out.loopGate = { cpuMax: out.cpuMax, ramUsedMaxGB: out.ramUsedMaxGB, cpuStart: out.cpuStart, ramStartGB: out.ramStartGB, sampleSec: out.sampleSec, pollSec: out.pollSec, maxWaitSec: out.maxWaitMin === null ? null : out.maxWaitMin * 60 }
    out.evalGate = {
        cpuMax: out.cpuMax,
        ramUsedMaxGB: out.ramUsedMaxGB,
        cpuStart: out.evalCpuStart !== null ? out.evalCpuStart : (out.cpuMax !== null ? Math.max(1, out.cpuMax - EVAL_GATE_CPU_MARGIN) : null),
        ramStartGB: out.ramStartGB,
        maxWaitSec: out.evalMaxWaitSec !== null ? out.evalMaxWaitSec : EVAL_GATE_WAIT_SEC,
    }
    return out
}

export { RSI_NUM_KINDS, RSI_NUMS, RESOURCE_NUMS, rsiNumOf, maxArmsOf, refCountsOf, reverifyParOf, docLimitsOf, preflightOf, resourceCfgOf, EVAL_GATE_WAIT_SEC }
