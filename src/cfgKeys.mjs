import { keysCheck, EVAL_KEY_TREES } from './eval/cfgNum.mjs'


//設定檔(settings.json)各節認得之鍵(單一定義; 規則 R-EV-65): 節內有不認得之鍵(多為拼錯)⇒ 讀設定與組裝專案時即拋錯 —— 原: 靜默略過, 該設定以預設值執行而看不出來
//  鍵 → null(純值、陣列, 或其內容另由取用處檢查)或下一層之鍵表; 值不是一般物件者不往下檢查(如 rsi.exposure: false; 型別由各取用處檢查)
//  不檢查者: 設定檔之最外層(使用端可放自己之說明欄, 如 name)、agents(各角色之設定由派工套件定義, 見 src/arsi/inputs.mjs 之 agentsCheck)、rsi.budget(寫進做夢之派工檔供參考, 本套件不取其值)、
//    profile(由 src/profile/profileBuild.mjs 之 profileCfgOf 檢查)
//  新增設定鍵須同時加於本表(評估、期間、判讀三節之鍵表在 src/eval/cfgNum.mjs)

//BACKTEST_KEYS, settings.backtest 之鍵表(src/domain/backtestCfg.mjs 取值時亦以此檢查)
let BACKTEST_KEYS = {
    enabled: null,
    privateRoot: null,
    ledgerDir: null,
    resultDir: null,
    minLadder: null,
    rule: { meanMin: null, worstPhaseMin: null },
    replicas: null,
    nullDraws: null,
    grade: { enabled: null, pAbove: null, pBelow: null, pStrong: null, splits: null, matchSides: null },
    timeoutSec: null,
}

//SETTINGS_KEYS, 各節之鍵表
let SETTINGS_KEYS = {
    source: {
        libraryRoot: null,
        keyOhlc: null,
        barHours: null,
        seriesDir: null,
        seriesOffGridMax: null,
        startTime: null,
        unit: { rule: { stepSize: null, minQty: null, minNotional: null, asOf: null, source: null }, buffer: null, uIni: null },
    },
    ...EVAL_KEY_TREES,
    backtest: BACKTEST_KEYS,
    rsi: {
        root: null,
        nodesPerRound: null,
        parallelNodes: null,
        roundsPerRun: null,
        maxArmsPerNode: null,
        mechanicalDream: null,
        refDreams: null,
        refTopNodes: null,
        reverifyParallel: null,
        docLimits: { maxBytes: null, keepBytes: null, keepRows: null },
        preflight: { lockStaleHours: null, quotaMaxPercent: null, maxConsecutiveFailures: null, quota: null },
        sideRead: { minNodes: null, top: null, corrAbs: null, lo: null, hi: null },
        exposure: { flags: null, minShift: null },
        memberCheck: { salts: null, nullDraws: null, minLadder: null, minRetention: null, maxNegHalves: null },
        backfill: null,
        formGate: null,
        rankBy: null,
        autoFill: null,
        fillBacklogSec: null,
        fillParallel: null,
        replicaExt: null,
        guides: null,
        budget: null,
    },
    records: { nodeDir: null, dreamDir: null, trashDir: null, workDir: null, toolboxDir: null },
    dispatch: { skillsRoot: null, envFile: null },
    resources: {
        cpuMax: null,
        ramUsedMaxGB: null,
        cpuStart: null,
        ramStartGB: null,
        sampleSec: null,
        pollSec: null,
        maxWaitMin: null,
        evalCpuStart: null,
        evalMaxWaitSec: null,
    },
    guard: { forbidden: null },
}

/**
 * 設定物件各節之鍵名之檢查:source、eval、periods、score、backtest、rsi、records、dispatch、resources、guard 及其下各層有不認得之鍵者拋 invalid <節>: must only have keys …(列出認得之鍵名,末尾另指出第一個不認得之鍵〔限 32 字元以內之識別字〕,不列其值);
 * 節不是一般物件者不在此處理(由各取用處檢查);最外層之鍵、agents、rsi.budget 與 profile 不在此檢查
 *
 * @param {Object} st 輸入設定物件
 * @param {String} [pre=''] 輸入節名之前綴(如 'settings.'),預設''
 * @returns {undefined} 無回傳值;有不認得之鍵者拋錯
 * @example
 * settingsKeysCheck({ eval: { cadenceDays: 7 } }, 'settings.')
 */
let settingsKeysCheck = (st, pre = '') => {
    for (let [k, tree] of Object.entries(SETTINGS_KEYS)) {
        keysCheck(st[k], `${pre}${k}`, tree)
    }
}


export { SETTINGS_KEYS, BACKTEST_KEYS, settingsKeysCheck }
