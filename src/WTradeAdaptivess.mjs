//w-trade-adaptivess 之聚合入口(自有套件慣例 src/W<Name>.mjs: 預設匯出全部 API 之物件, 供打包為 dist/w-trade-adaptivess.umd.js 作 main; ESM 使用者仍可深層匯入 src/**)
//  除 loadLedger 另把相對路徑定案外不另放邏輯; 各模組之函數皆可自其檔以深層路徑取用
//  三組: 評估器(eval; 與迴圈無關, 可單獨使用)、代理式迴圈之通用層(arsi; 不含交易領域之用語)、領域接線(domain; 把兩者接到 w-recursi 之樹與臂目錄)
//  命令列程式(src/cli/*.mjs)與工具(src/tools/*.mjs)是「執行即動作」之指令稿, 不在此匯出: 由專案根之進入檔載入(node src/tools/initProject.mjs 產生)
import { makeEvaluator, lowerBound, mulberry32, ntStaticOf, isCapitalError } from './eval/evalCore.mjs'
import { normUnit, sameUnit } from './eval/unit.mjs'
import fsGetAbsPath from 'wsemi/src/fsGetAbsPath.mjs'
import { loadLedger as loadLedgerOf, loadIds, memberLedger } from './eval/ledger.mjs'
import { buildLedger, LEDGER_VERSION } from './eval/ledgerBuild.mjs'
import { scanPick, scanSnippet, loadPick, stripComments } from './eval/pickLoader.mjs'
import { scoreOf } from './eval/score.mjs'
import { loadProfile } from './eval/profile.mjs'
import { buildProfile } from './profile/profileBuild.mjs'
import { shrinkMean, poolByGroup, familyScore } from './profile/profilePool.mjs'
import { createArsi } from './arsi/arsi.mjs'
import { NODE_SCHEMA, DREAM_SCHEMA, TRUST, ACTIONS, OUTCOMES, IMPROVE_KINDS, TASK_TYPES, EXPAND_DECISIONS, ARM_KINDS, CLAIM_VERDICTS, checkArmProposals, checkNodeAgentPart, checkDreamAgentPart, tallyDream, renderNodeMd, renderDreamMd, createFileRecords, roundName } from './arsi/records.mjs'
import { createToolbox } from './arsi/toolbox.mjs'
import { makeDispatch, checkQuota } from './arsi/dispatchers.mjs'
import { createResourceMonitor } from './arsi/resources.mjs'
import { runRounds, resolveRunConfig, acquireRunLock, peekRunLock, readEvents, trailingFailures } from './arsi/runner.mjs'
import { appendEvent } from './events.mjs'
import { makeProject, outwardNoteOf, OUT_CHECK_MIN } from './domain/domain.mjs'
import { makeTexts } from './domain/texts.mjs'
import { makeVerify, scanTrace, forbiddenPats, setGuardExtra, guardExtraOf, extSurfaceOf, summaryOf, notesOf } from './domain/verify.mjs'
import { buildPickStore, infoOf, FIELD_DEFS, COLUMNS } from './domain/pickStore.mjs'
import { ARM_ID, mkArm, proposalOf, decideArgsOf } from './domain/armCatalog.mjs'
import { makeToolboxRules } from './domain/toolboxRules.mjs'
import { archiveExperience, archiveFeedback } from './domain/archiveDocs.mjs'
import { backtestCfg } from './domain/backtestCfg.mjs'
import { initProject } from './tools/initProject.mjs'
import { FD_ROOT, P, getSettings, argOf, readJson, writeJson } from './cfg.mjs'


/**
 * 載入訂單帳本資料夾(同 eval/ledger.mjs 之 loadLedger),相對路徑以呼叫當下之工作目錄定案
 *
 * 因子欄(fac)與外部序列欄(ser)於第一次用到時才讀檔:以絕對路徑讀取,載入後行程改變工作目錄仍讀同一份帳本。回傳之 dir 與錯誤訊息內之路徑維持所給之字串。
 * 定案放在本入口而不在 eval/ledger.mjs:該檔之內容計入評估器指紋。
 *
 * @param {String} dir 輸入帳本資料夾路徑
 * @returns {Object} 回傳帳本物件
 * @example
 * let L = WTradeAdaptivess.loadLedger('./_demo_adaptivess/ledger')
 * console.log(L.n, L.nBars)
 */
let loadLedger = (dir) => {
    let fd = fsGetAbsPath(dir)
    if (fd === dir) {
        return loadLedgerOf(dir)
    }
    let L
    try {
        L = loadLedgerOf(fd)
    }
    catch (err) {
        loadLedgerOf(dir) //以所給之字串再載一次: 同一錯誤, 訊息內之路徑為所給之形式
        throw err
    }
    L.dir = dir
    return L
}

/**
 * 自適應挑選策略之探尋框架之聚合物件(除 loadLedger 另把相對路徑定案外,與各模組之匯出為同一實體)
 *
 * 總組裝：makeProject(st, inject)(別名createAdaptivess)；評估器：buildLedger、loadLedger、memberLedger(成員重抽之半庫帳本)、ntStaticOf、makeEvaluator、loadPick、scoreOf；
 * 策略之側寫：buildProfile(建 profile.json)、loadProfile(讀入並核對;掛到交給 makeEvaluator 之帳本之 L.profile 即提供 ctx.meta.profile / groups;memberLedger 之半庫帳本須於衍生之後才掛)、shrinkMean、poolByGroup、familyScore(群之匯集之純函數)；
 * 代理式迴圈之通用層：createArsi、createFileRecords、createToolbox、makeDispatch、checkQuota、createResourceMonitor、runRounds、acquireRunLock、appendEvent等；
 * 領域接線：makeTexts、makeVerify、scanTrace、buildPickStore、mkArm、decideArgsOf、makeToolboxRules等；專案接入：initProject、getSettings
 *
 * @type {Object}
 * @example
 * need test in nodejs.
 *
 * import WTradeAdaptivess from 'w-trade-adaptivess/src/WTradeAdaptivess.mjs'
 *
 * //評估器單獨使用: 由策略庫建訂單帳本後, 評估一個挑選函數
 * let st = WTradeAdaptivess.getSettings()
 * let L = WTradeAdaptivess.loadLedger(st.eval.ledgerDir)
 * //訓練期之界線須明給(ctx.meta.ntAll 只計訓練期之進場數): 評估帳本涵蓋訓練期與回測期, 界線為訓練期之終點棒序(依帳本之 time0 與每棒小時數自設定之訓練期終點換算; 帳本全為訓練期者才給 L.nBars)
 * let trainEndBar = Math.round((Date.parse(`${st.periods.train.end}Z`) - Date.parse(`${L.meta.time0}Z`)) / (L.meta.barHours * 3600000))
 * L.ntStatic = WTradeAdaptivess.ntStaticOf(L, trainEndBar)
 * let ev = WTradeAdaptivess.makeEvaluator(L, { warmupDays: 180, cadenceDays: 7 })
 * let m = ev.evalPolicy((ctx) => [0, 1, 2], { accept: (sig, book) => book.open < 30, nullDraws: 16 })
 * console.log(m.op.eqYr.mean, m.selHash)
 *
 * //成員重抽: 同一個挑選函數只拿到策略庫之一半(重新編號之半庫帳本; 界線照常明給)
 * let La = WTradeAdaptivess.memberLedger(L, 0x5bd1e995, 0)
 * La.ntStatic = WTradeAdaptivess.ntStaticOf(La, trainEndBar)
 * let evA = WTradeAdaptivess.makeEvaluator(La, { warmupDays: 180, cadenceDays: 7 })
 * console.log(La.n, La.member.half)
 */
let WTradeAdaptivess = {

    //總組裝(專案根由環境變數 ARSI_ROOT 或工作目錄決定; 見 cfg.mjs)
    makeProject,
    createAdaptivess: makeProject,
    initProject,

    //設定與路徑
    getSettings,
    FD_ROOT,
    P,
    argOf,
    readJson,
    writeJson,

    //評估器
    buildLedger,
    LEDGER_VERSION,
    loadLedger,
    loadIds,
    memberLedger,
    makeEvaluator,
    ntStaticOf,
    isCapitalError,
    normUnit,
    sameUnit,
    lowerBound,
    mulberry32,
    loadPick,
    scanPick,
    scanSnippet,
    stripComments,
    scoreOf,

    //策略之側寫與行為群(規則 R-EV-60)、群之匯集之輔助(規則 R-EV-61; 純函數; 匯入 w-statistic, 不能原樣複製進挑選模組)
    buildProfile,
    loadProfile,
    shrinkMean,
    poolByGroup,
    familyScore,

    //代理式迴圈之通用層
    createArsi,
    createFileRecords,
    createToolbox,
    makeDispatch,
    checkQuota,
    createResourceMonitor,
    runRounds,
    resolveRunConfig,
    acquireRunLock,
    peekRunLock,
    appendEvent,
    readEvents,
    trailingFailures,
    NODE_SCHEMA,
    DREAM_SCHEMA,
    TRUST,
    ACTIONS,
    OUTCOMES,
    IMPROVE_KINDS,
    TASK_TYPES,
    EXPAND_DECISIONS,
    ARM_KINDS,
    CLAIM_VERDICTS,
    checkArmProposals,
    checkNodeAgentPart,
    checkDreamAgentPart,
    tallyDream,
    renderNodeMd,
    renderDreamMd,
    roundName,

    //領域接線
    makeTexts,
    makeVerify,
    scanTrace,
    forbiddenPats,
    setGuardExtra,
    guardExtraOf,
    extSurfaceOf,
    summaryOf,
    notesOf,
    buildPickStore,
    infoOf,
    FIELD_DEFS,
    COLUMNS,
    ARM_ID,
    mkArm,
    proposalOf,
    decideArgsOf,
    makeToolboxRules,
    archiveExperience,
    archiveFeedback,
    backtestCfg,
    outwardNoteOf,
    OUT_CHECK_MIN,

}


export default WTradeAdaptivess
