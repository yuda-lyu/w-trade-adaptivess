import fs from 'fs'
import path from 'path'
import chkFsResult from 'wsemi/src/chkFsResult.mjs'
import fsGetAbsPath from 'wsemi/src/fsGetAbsPath.mjs'
import fsReadJson from 'wsemi/src/fsReadJson.mjs'
import fsRenameFileSafe from 'wsemi/src/fsRenameFileSafe.mjs'
import iseint from 'wsemi/src/iseint.mjs'
import isPidAlive from 'wsemi/src/isPidAlive.mjs'
import isPlainObj from 'wsemi/src/isPlainObj.mjs'
import mdTable from 'wsemi/src/mdTable.mjs'
import strOneline from 'wsemi/src/strOneline.mjs'
import getErrorMessage from 'wsemi/src/getErrorMessage.mjs'
import { createRsi, nodeIdOf, specHash, makeNode, peekRound, makePaths, effectiveCatalogOf } from '../engineApi.mjs'
import { writeFileAtomic, sha } from '../engineProtocol.mjs'
import { getSettings, absSettingsOf, readJson, writeJson, FD_ROOT, inputMsgOf } from '../cfg.mjs'
import { settingsKeysCheck } from '../cfgKeys.mjs'
import { scoreOf, timePOf, timePassOf, timeMaxOf, timeMarkOf } from '../eval/score.mjs'
import { pTextOf, TIME_STAT_VERSION } from '../eval/timeStat.mjs'
import { normUnit } from '../eval/unit.mjs'
import { profileKeyOf, PROFILE_MSG } from '../eval/profile.mjs'
import { checkEvalSettings, configMsgOf } from '../eval/barGrid.mjs'
import { evalRunNumOf, cfgNumOf, evalScoreOf } from '../eval/cfgNum.mjs'
import { createFileRecords, roundName, IMPROVE_KINDS, IMPROVE_LABELS, DIR_VERDICTS, DIR_LABELS, TASK_TYPES, EXPAND_DECISIONS, EXPAND_LABELS, OVERVIEW_LABELS, ARM_KINDS, ARM_LABELS, CLAIM_VERDICTS, FORMS, formLabelOf, armKeyOf } from '../arsi/records.mjs'
import { proposalOf } from './armCatalog.mjs'
import { buildPickStore } from './pickStore.mjs'
import { RECENT_DIAG, recentDiagOf, neutralDeltaOf } from './diagRead.mjs'
import { planFill, postfitRowOf, postfitLineOf, fillDocOf, fillLinesOf, postfitOfFill, memberOfFill, memberLineOf, memberKeyOf, fillBacklogSecOf, autoFillOf, fillSigSrcOf, FILL_DIR, POSTFIT_HEAD, MEMBER_HEAD, FILL_NO_RETRY_KINDS } from './fillPlan.mjs'
import { pickHashOf, evaluatorFpOf, diagsOf, readFill, fillFileOf, postfitFileOf } from './fillKeys.mjs'
import { EVAL_VERSION } from './evalVersion.mjs'
import { createArsi, claimNumOf } from '../arsi/arsi.mjs'
import { createToolbox } from '../arsi/toolbox.mjs'
import { agentsCheck } from '../arsi/inputs.mjs'
import { writeTextReq, tryWriteText, readJsonState, readDocOrNull } from '../arsi/files.mjs'
import { todayTW } from '../arsi/dayTW.mjs'
import { makeDispatch, wdaMsgOf } from '../arsi/dispatchers.mjs'
import { createResourceMonitor } from '../arsi/resources.mjs'
import { resolveRunConfig, stopFileOf, stopFileExists, pauseFileOf, pauseFileExists } from '../arsi/runner.mjs'
import { maxArmsOf, refCountsOf, reverifyParOf, docLimitsOf, preflightOf, resourceCfgOf } from '../arsi/rsiNums.mjs'
import { makeTexts, GUIDE, guideText, OUT_SATURATED_NOTE } from './texts.mjs'
import { nullDrawsOf, nullFloorText, phaseCountOf, phaseText, phaseCountOfMetrics, phaseCountOfAll } from './factsText.mjs'
import { makeVerify, summaryOf, notesOf, TIME_HEAD, timeNoteOf, SIDE_ACT_HEAD, sideActNoteOf, isHalfOf, scanTrace, UNTRACED_HEAD, shortShareOf, sideFlowIssueOfSt, sideFlowCfgOf, extSurfaceOf, extFlagIssue, extBoardMeansOf, runNodeProc, setGuardExtra, guardExtraOf, EXT_FLAG_HEAD, dirWorkIdsOf, dirNodeIdsOf, allowWorkOf } from './verify.mjs'
import { PEAK_HEAD, TWIN_HEAD, isEvalHint as isTwoHint, evalHintBody, evalHintsOfDocs } from './verifyEvalHints.mjs'
import { exposureCfgOf, exposureOf, isExposureHint, exposureHintOf } from './verifyExposure.mjs'
import { memberCfgOfSt, memberRecentCapableOf, memberSigOf, memberTagsOf, memberEligibleOf, memberRowOf, isMemberHint, memberHintOf, memberRowOfTree } from './verifyMember.mjs'
import { sideReadCfgOf, sideReadOf, sideReadTextOf } from './sideRead.mjs'
import { makeToolboxRules, TB_BASELINE } from './toolboxRules.mjs'
import { archiveExperience, archiveFeedback, noSectionNoteOf } from './archiveDocs.mjs'
import { activeTrial, assignTrial, variantFallback } from './briefTrials.mjs'
import { makeBacktest, FULL_LEDGER_MSG } from './backtest.mjs'
import { backtestCfg } from './backtestCfg.mjs'
import { gradeLabel } from './backtestGrade.mjs'
import { cutText } from '../arsi/cutText.mjs'


//本專案之領域接線: 把「代理式節點(寫挑選模組)+ 代理式做夢(審計與彙整)」接到 w-recursi 之樹、臂目錄、策略與輪次
//  節點規格 spec = { arms: [臂 id…(已排序)], base: 起點節點 id 或 null }
//  評估器(同程序模式; 多節點併行): evaluate(spec) = 派節點 agent → 迴圈重跑其成品取得正本數字 → 寫節點文件 → raw
//  算子: 每個可選臂一個 add:<臂>(於父節點之成品上加該臂)與 refine(同臂再改進); 載體: 各可選臂之單臂根節點(依層輪替排序)
//  做夢: 輪末鉤子 afterRound = 派做夢 agent 審計本輪節點 → 寫回可信度 / 重做 / 刪除 → 方向入前緣(下一輪優先取用)→ 專案回調(更新看板、查 sgud)
let LAYER_ORDER = 'ABCDEFG'
//isEvalHint, 本檔所替換之迴圈檢查之機械提示: 兩條提示(單峰交付、選集與他節點相同; verifyEvalHints.mjs)、側別曝險之一條(規則 R-REC-48; verifyExposure.mjs)與成員依賴之一條(規則 R-REC-51; verifyMember.mjs)—— 同一組產生之時點與替換
let isEvalHint = (s) => isTwoHint(s) || isExposureHint(s) || isMemberHint(s)
//OUT_CHECK_MIN, 「每輪至少 1 條向外」之例外所需之最少種數: 做夢該輪已預先核對而皆無內容之向外候選(規則 R-REC-26; 任務書之文字見 texts.mjs 之配比)
/**
 * 「每輪至少 1 條向外」之例外所需之最少預先核對種數
 *
 * @type {Number}
 */
let OUT_CHECK_MIN = 3
//outwardNoteOf, 輪末摘要「配比」一列之附註(純函數): nOut = 向外之方向數, nDirs = 方向總數, nUntried = 未試之可選臂數, nChecked = 做夢自報已預先核對而皆無內容之向外候選種數
//  saturated = 做夢本輪於 synthesis.overview.outwardSaturated 宣告(或續存)「現行資訊範圍內已無可試之向外方向」(規則 R-REC-29)
//  有向外或無方向 ⇒ 空字串; 尚有未試之臂 ⇒ 標示; 可選之臂皆已試過而 nChecked ≥ OUT_CHECK_MIN ⇒ 另列(不記為違反);
//  可選之臂皆已試過而已宣告(saturated === true)⇒ 另列「向外 0(已宣告向外飽和)」(OUT_SATURATED_NOTE; 不記為違反); 其餘 ⇒ 標示
//  nUntried 由呼叫端(afterRound)以套用做夢之審計後之樹求得(同例外之一); 做夢任務書之例外之二則以派做夢前之樹判定是否列出 —— 兩者只在做夢判刪除某臂之唯一已試節點時不同, 任務書之該句寫明此情形
/**
 * 產生輪末摘要「配比」一列之附註(純函數)
 *
 * 有向外或無方向回傳空字串;尚有未試之臂或預先核對種數不足(且未宣告向外已飽和)時回傳標示文字;可選之臂皆已試過且 nChecked 達 OUT_CHECK_MIN 時另列「向外 0(預先核對皆不成立)」;可選之臂皆已試過且 saturated 為 true 時另列「向外 0(已宣告向外飽和)」。
 *
 * @param {Object} opt 輸入設定物件
 * @param {Number} opt.nOut 輸入向外之方向數
 * @param {Number} opt.nDirs 輸入方向總數
 * @param {Number} opt.nUntried 輸入未試之可選臂數
 * @param {Number} opt.nChecked 輸入做夢自報已預先核對而皆無內容之向外候選種數
 * @param {Boolean} [opt.saturated=false] 輸入做夢本輪是否宣告(或續存)「現行資訊範圍內已無可試之向外方向」,只認 true
 * @returns {String} 回傳附註字串,無須附註時為空字串
 * @example
 * let s = outwardNoteOf({ nOut: 0, nDirs: 3, nUntried: 2, nChecked: 0 })
 */
let outwardNoteOf = ({ nOut, nDirs, nUntried, nChecked, saturated }) => {
    if (nOut > 0 || nDirs === 0) {
        return ''
    }
    if (nUntried > 0) {
        return `;**無向外之方向**(未試之可選臂尚有 ${nUntried} 個)`
    }
    if (nChecked >= OUT_CHECK_MIN) {
        return `;向外 0(預先核對皆不成立;${nChecked} 種)`
    }
    if (saturated === true) {
        return OUT_SATURATED_NOTE
    }
    return `;**無向外之方向**(可選之臂皆已試過;預先核對而皆無內容之向外候選 ${nChecked} 種,未達 ${OUT_CHECK_MIN} 種)`
}

//saturatedLineOf, 輪末摘要「向外飽和」一行(純函數; 規則 R-REC-46): 做夢本輪於 synthesis.overview.outwardSaturated 宣告(或續存)「現行資訊範圍內已無可試之向外方向」者列一行, 未宣告者回空字串(摘要與改前逐字相同)
//  配比一列之附註(outwardNoteOf)於預先核對達 OUT_CHECK_MIN 種時優先記「預先核對皆不成立」、於方向 0 條時為空字串 ⇒ 兩種情形皆看不出做夢已宣告, 故另列一行(既有之附註不改)
//  只陳述宣告與現況(下一輪之方向數、未試之可選臂數), 不判定宣告是否適用(適用與否仍由配比一列之附註表示)
/**
 * 產生輪末摘要「向外飽和」一行(純函數)
 *
 * 做夢本輪宣告(或續存)「現行資訊範圍內已無可試之向外方向」時回傳一行文字(以「向外飽和」起首),未宣告時回傳空字串。
 *
 * @param {Object} opt 輸入設定物件
 * @param {Boolean} [opt.saturated=false] 輸入做夢本輪是否宣告(或續存)向外飽和,只認 true
 * @param {Number} opt.nExplore 輸入下一輪方向中探索類之條數
 * @param {Number} opt.nVerify 輸入下一輪方向中驗證類之條數
 * @param {Number} opt.nUntried 輸入未試之可選臂數
 * @returns {String} 回傳該行文字,未宣告時為空字串
 * @example
 * let s = saturatedLineOf({ saturated: true, nExplore: 0, nVerify: 1, nUntried: 0 })
 */
let saturatedLineOf = ({ saturated, nExplore, nVerify, nUntried }) => {
    if (saturated !== true) {
        return ''
    }
    return `向外飽和:**做夢已宣告**現行資訊範圍內已無可試之向外方向(下一輪之方向 探索 ${nExplore}、驗證 ${nVerify};未試之可選臂 ${nUntried} 個);其後之出路(新資訊源、新臂、結束搜尋)待主控裁示`
}

//SIGN_WORD, 保留期 / 其他標的之正負號之字樣(規則 R-REC-32; 輪末摘要之機械提示用): 保留期、他標(「其他標的」亦含此二字)、他幣(「其他幣種」亦含此二字)、
//  holdout(不分大小寫), 或「號」字 —— 但排除與正負號無關之常見複合詞:
//    前字(編號、代號、序號、符號、記號、括號、字號、型號、帳號 / 賬號、口號、問號、逗號、句號、頓號、冒號、引號、分號、番號、掛號、年號、
//      訊號、信號、頭號、條號、版號、單號、行號、列號)與後字(號碼、號稱)
//  與正負號有關者照列(正負號、正號、負號、同號、異號、反號、翻號、加號、之號、內容號 …); 「標號」不排除(「兩標號皆正」可作「兩個標的之號」解)
let SIGN_WORD = /保留期|他標|他幣|holdout|(?<![編代序符記括字型帳賬口問逗句頓冒引分番掛年訊信頭條版單行列])號(?![碼稱])/i
//signSentenceHit, 一句(以句末之標點切: 全形之句號、分號、驚嘆號、問號, 半形之分號、驚嘆號、問號, 與換行; 逗號、頓號不切)是否照列(規則 R-REC-39): 只排除「組成對照 / 重放 / 同分次序之結果同號 / 異號」之固定說法 ——
//  同句提到組成對照 / 重放 / 同分次序, 且句中之字樣皆為前字為「同」或「異」之「號」⇒ 不列; 其餘照列(寧可多列; 保留期 / 他標 / 他幣 / holdout 與其他之「號」皆不是 ⇒ 同句有之即照列)
let SIGN_ALL = new RegExp(SIGN_WORD.source, 'gi')
let SIGN_SUBJ = /組成對照|重放|同分次序/
let signSentenceHit = (s) => {
    let ms = [...s.matchAll(SIGN_ALL)]
    if (!ms.length) {
        return false
    }
    if (!SIGN_SUBJ.test(s)) {
        return true
    }
    return ms.some((m) => !(m[0] === '號' && (s[m.index - 1] === '同' || s[m.index - 1] === '異')))
}
//signsMentionOf, 做夢文件中「方向之理由」與「整體研判之調整與三項判定之依據」是否出現保留期 / 他標 / 他幣 / 號之字樣(純函數; 規則 R-REC-32)
//  掃描: guidance.directions[k].rationale(列為「方向 k+1 之理由」)、synthesis.overview.adjust(「整體研判之調整」)、
//    synthesis.overview.coverage / progress / localOptimum 之 why(「集中度 / 進度 / 局部最佳點之風險之依據」); 只看字串, 其他型別略過
//  不掃描: 機制家族之歸類(families; 家族層級之讀號只寫於該處之附記, 為任務書所許)與其他欄
//  回傳所在之欄之標籤陣列(依上列之序; 無則 [])—— 輪末摘要據以列「待核對」一行(只提示、不否決; 不讀文意)
//  欄內之字樣只出現在「組成對照 / 重放 / 同分次序之同號 / 異號」之句者不列(signSentenceHit; 規則 R-REC-39)
/**
 * 做夢文件中方向之理由、整體研判之調整與三項判定之依據是否出現保留期 / 他標 / 他幣 / 號之字樣(純函數)
 *
 * @param {Object} doc 輸入做夢文件(agent 部分;可為 null)
 * @returns {Array<String>} 回傳出現字樣之欄之標籤陣列,無則空陣列
 * @example
 * let a = signsMentionOf({ guidance: { directions: [{ rationale: '供保留期之號之判讀' }] } })
 * // => ['方向 1 之理由']
 */
let signsMentionOf = (doc) => {
    let out = []
    //欄內至少一句照列(signSentenceHit)才列該欄; 未觸及排除條件者與改前逐字相同
    let hit = (v) => typeof v === 'string' && SIGN_WORD.test(v) && v.split(/(?<=[。；;！!？?\n])/).some(signSentenceHit)
    let dirs = doc && doc.guidance && Array.isArray(doc.guidance.directions) ? doc.guidance.directions : []
    dirs.forEach((x, k) => {
        if (x && hit(x.rationale)) {
            out.push(`方向 ${k + 1} 之理由`)
        }
    })
    let ov = doc && doc.synthesis && doc.synthesis.overview && typeof doc.synthesis.overview === 'object' ? doc.synthesis.overview : null
    if (ov) {
        if (hit(ov.adjust)) {
            out.push('整體研判之調整')
        }
        for (let [k, lab] of [['coverage', '集中度之依據'], ['progress', '進度之依據'], ['localOptimum', '局部最佳點之風險之依據']]) {
            if (ov[k] && typeof ov[k] === 'object' && hit(ov[k].why)) {
                out.push(lab)
            }
        }
    }
    return out
}
//SIGNS_HINT, 輪末摘要之「待核對」一行之說明(任務書之同一句之要旨; 只提示、不否決)
let SIGNS_HINT = '任務書:號之取得與號之正負不作派方向、定先後、選入樹版本之理由,亦不入整體研判之依據;家族層級之讀號只寫於歸類之附記。只提示、不否決'

//unproposedNoteOf, 輪末摘要「方向未入前緣」之各行(純函數; Gitea #154): proposals = 做夢文件 harness.applied.proposals(與 guidance.directions 逐條對齊; 每條 { arms, base, ok, note, ... })
//  回傳字串陣列: 全數入前緣 ⇒ []; 否則首行為筆數與說明, 其後每條未入者一行(序號自 1 起、臂、起點、原因; 起點為空者寫「起點 無」)
//  —— 做夢文件內仍有該方向, 不列則只能由「入前緣」之筆數看出下一輪少了節點; 一條一行, 免得一頁摘要(roundDigest 每行截 400 字)截掉後面之條目
//  此處不承諾「由前緣內既有之提案執行」: 既有項之狀態與方向之內容是否相同, 由主控核對(原因欄已註明既有項非待執行者)
let unproposedNoteOf = (proposals) => {
    let miss = (Array.isArray(proposals) ? proposals : []).map((x, k) => ({ x, k })).filter((o) => o.x && !o.x.ok)
    if (!miss.length) {
        return []
    }
    let one = ({ x, k }) => `方向未入前緣:方向 ${k + 1}(${(Array.isArray(x.arms) ? x.arms : []).join(' + ')};${x.base ? `起點 ${String(x.base).slice(0, 8)}` : '起點 無'}):${cutText(String(x.note || ''), 160)}`
    return [`**方向未入前緣 ${miss.length} 條**(各條不會另成節點;原因見下列各行,待主控核對)`, ...miss.map(one)]
}

//rebasedNoteOf, 輪末摘要「方向之起點為別名而改掛正本」之各行(純函數; 規則 R-REC-45): proposals = 做夢文件 harness.applied.proposals(與 guidance.directions 逐條對齊);
//  帶 baseUsed(實用之起點)者即改掛者; 無則 [](摘要與改前逐字相同); 否則首行為條數與說明, 其後每條一行(序號、臂、做夢所寫之起點 → 實用之起點、入前緣與否)
let rebasedNoteOf = (proposals) => {
    let hit = (Array.isArray(proposals) ? proposals : []).map((x, k) => ({ x, k })).filter((o) => o.x && typeof o.x.baseUsed === 'string' && o.x.baseUsed)
    if (!hit.length) {
        return []
    }
    let one = ({ x, k }) => `方向之起點改掛:方向 ${k + 1}(${(Array.isArray(x.arms) ? x.arms : []).join(' + ')};起點 ${String(x.base).slice(0, 8)} → ${x.baseUsed.slice(0, 8)};${x.ok ? '已入前緣' : '未入前緣'})`
    return [`**方向之起點為別名 ${hit.length} 條**(選集與較早之節點逐位相同;迴圈已改以其正本為起點;做夢文件之迴圈註記同記)`, ...hit.map(one)]
}

//prevDirectionOf, 做夢任務書「前次方向之回顧」之一條(純函數): r = 做夢之輪次, x = 方向(做夢文件之方向, 或節點之來源方向), ck = 該方向入前緣時所帶之鍵(無則 null)
//  帶鍵之方向(規則 R-REC-24 之主張鍵; 探索類之區分用之鍵 —— Gitea #154)另以鍵區分: 驗證類附主張之開頭, 探索類附依據之開頭(依方向之類型, 不依有無 claim 欄:
//  探索類之方向可能殘留多餘之 claim 欄), 供做夢辨認同臂同起點之數條方向
let prevDirectionOf = (r, x, ck = null) => {
    let head = (v) => cutText(String(v || '').trim(), 120)
    return { round: r, arms: x.arms, base: x.base || null, ...(ck ? { claimKey: ck, ...(x.type === 'verify' ? { claim: head(x.claim) } : { rationale: head(x.rationale) }) } : {}) }
}

//recentDiagOf(近期活躍度版之組成對照之 side; 規則 R-REC-38; 取值之唯一來源)於 diagRead.mjs 定義(領域、迴圈之驗證與共同儲存區共用; 不各自內嵌)
//recentSideOf, 「有內容」之判定所用: 另須 p 亦為有限數值(缺 p 或非有限者回 null; 「有內容」之判定與改前逐位相同)
let recentSideOf = (m) => {
    let s = recentDiagOf(m)
    return s && Number.isFinite(s.p) ? s : null
}
//recentExcessOf, 量尺之「挑選內容」(contentOf)與看板之「正本與重放之均」(avgOf)所用: 只用超額(不要求 p); 與 recentSideOf 同一個取值(recentDiagOf), 無值者回 null
let recentExcessOf = (m) => {
    let s = recentDiagOf(m)
    return s ? s.excess : null
}
//compSplitOf, 組成對照之兩版之判定(規則 R-REC-14、R-REC-38; 純函數): m = 節點之正本 metrics, pMax = 階梯 1 之虛無 p
//  builtin = 內建之組成對照(nullSideAct)之現行條件(超額 > 0、p ≤ pMax、組成可重現之比例 < 0.8)是否成立; recent = recentSideOf(m);
//  recentOk = 近期版之條件(超額 > 0、p ≤ 同一個 pMax)是否成立(無值者 null); split = 有近期版之值且兩版一過一不過
//  只比較上列原有之條件; 時間誤差之 p 不在此(hasContentOf 另看; 缺其值或未過者另行標示, 不算「活躍度定義不一致」; 規則 R-EV-64)
let compSplitOf = (m, pMax) => {
    let c = m && m.nullSideAct
    let builtin = !!c && typeof c.excess === 'number' && c.excess > 0 && typeof c.p === 'number' && c.p <= pMax && !(typeof c.share === 'number' && c.share >= 0.8)
    let recent = recentSideOf(m)
    let recentOk = recent ? recent.excess > 0 && recent.p <= pMax : null
    return { builtin, recent, recentOk, split: recent !== null && builtin !== recentOk }
}
//hasContentOf, 「有內容」(規則 R-REC-14、R-REC-38; 純函數; 單一定義 —— 搜尋地圖之量尺與各處之「有內容」、看板與輪末摘要之並列、選配之主鍵 rsi.rankBy 與補位之底共用; 規則 R-REC-49 ⑤):
//  內建之組成對照之現行條件成立、未自述 notContent, 且有近期活躍度版之值者其條件亦成立(無其值者不看此項); pMax = 階梯 1 之虛無 p
//  timeP(選配; 規則 R-EV-64; = settings.score.ladder1.timeP): 給了者, 內建版與(有其值之)近期活躍度版各另須其時間誤差之 p(time.both.pTime)≤ timeP(無其值者不成立; 取值與 scoreOf 共用 timePassOf); 未給者不看(判定逐位不變)
let hasContentOf = (n, pMax, timeP) => {
    let m = n && n.raw && n.raw.metrics
    let s = compSplitOf(m, pMax)
    return s.builtin && s.recentOk !== false && extSurfaceOf(m).notContent.length === 0 && timePassOf(m && m.nullSideAct, timeP) && (s.recent === null || timePassOf(s.recent, timeP))
}
//timeMarksOf, 「有內容」之原有條件成立者之時間誤差之標示(規則 R-EV-64; 純函數; 看板、搜尋地圖、做夢任務書共用; 只標示、不改判定):
//  內建版: p 大於門檻(timeMaxOf: timeP, 未給者 nullP)⇒ '時間誤差未過(<p>)'、無其值 ⇒ '無時間誤差之值'(timeMarkOf);
//  近期活躍度版(只在給了 timeP 者, 未給者該值不入任何判定): 無其值 ⇒ '近期版未算時間誤差,須補算'、大於 timeP ⇒ '近期版之時間誤差未過(<p>)'; 原有條件不成立者回空陣列
let timeMarksOf = (n, pMax, timeP, timeMax) => {
    if (!hasContentOf(n, pMax)) {
        return []
    }
    let m = n.raw.metrics
    let r = timeP === undefined ? null : recentSideOf(m)
    let rp = r === null ? null : timePOf(r)
    return [timeMarkOf(m.nullSideAct, timeMax), r === null || (rp !== null && rp <= timeP) ? '' : (rp === null ? '近期版未算時間誤差,須補算' : `近期版之時間誤差未過(${pTextOf(rp)})`)].filter(Boolean)
}
//neutralDeltaOf(排序鍵所讀之「成品 − 中性執行」之差; 規則 R-REC-40; 取值之唯一來源)於 diagRead.mjs 定義(排序鍵、重放之紀錄與重放另載入 neutralExec 與否之判定共用; 不各自內嵌)
//rankKeyOf, 排序鍵(規則 R-REC-40; 純函數; 看板與搜尋地圖之「最佳 / 最高」、節點任務書之參考節點、補位之底共用此單一定義): n = 樹上之節點(讀 score.S、raw.replays、raw.metrics)
//  = 各抽(正本與各次重放)之值之均; 一抽之值 = 該抽之 S, 正本有中性執行之差者先減去該抽之差(該次重放未帶其值者用正本之差)⇒ 有其值者 = 中性執行之 S 之多抽之均
//  正本之 S 非有限數值者回 null; S 非有限數值之重放不計入; 無重放且無中性執行之差者 = 正本之 S(逐位相同)
//  只用於排序與選取: 不改 S、階梯、否決、可信度與任何評估
let rankKeyOf = (n) => {
    let S = n && n.score ? n.score.S : null
    if (!Number.isFinite(S)) {
        return null
    }
    let raw = n.raw && typeof n.raw === 'object' ? n.raw : {}
    let d0 = neutralDeltaOf(raw.metrics)
    let vs = [d0 === null ? S : S - d0]
    for (let x of Array.isArray(raw.replays) ? raw.replays : []) {
        if (x && Number.isFinite(x.S)) {
            let dx = d0 === null ? null : neutralDeltaOf(x)
            let d = dx === null ? d0 : dx
            vs.push(d === null ? x.S : x.S - d)
        }
    }
    //各抽之值全相同者(含只有正本一抽)取該值本身: 以和除以抽數會有 1 ULP 之尾差(例: 三個 3.3 之均為 3.2999999999999994), 使與同 S 之他節點之同分改由尾差決定(改前依 id 或輸入序)
    return vs.every((v) => v === vs[0]) ? vs[0] : vs.reduce((a, b) => a + b, 0) / vs.length
}
//contentOf, 挑選內容之超額(量尺之「挑選內容」; 純函數; 搜尋地圖之量尺、看板與輪末摘要之並列〔規則 R-REC-49〕、選配之主鍵 rsi.rankBy 共用此單一定義):
//  選集之每隻訊號數為全體隨機之 2 倍以上者用近期活躍度版之組成對照(擴充診斷 nullRecentAct), 其餘用內建之組成對照;
//  取正本與各次重放之平均(無重放者即正本); 擴充診斷自述 notContent 者無其值(規則 R-REC-22); 回 { v, kind, n } 或 null
let contentOf = (n) => {
    let m = n && n.raw && n.raw.metrics
    if (!m || extSurfaceOf(m).notContent.length) {
        return null
    }
    let rp = Array.isArray(n.raw.replays) ? n.raw.replays : []
    let active = !!(m.sel && m.null && typeof m.sel.sigPerPick === 'number' && typeof m.null.sigPerPick === 'number' && m.null.sigPerPick > 0 && m.sel.sigPerPick >= 2 * m.null.sigPerPick)
    let r0 = recentExcessOf(m)
    let useRecent = active && typeof r0 === 'number'
    let xs = [useRecent ? r0 : (m.nullSideAct ? m.nullSideAct.excess : null), ...rp.map((x) => (useRecent ? x.recent : x.comp))].filter((v) => typeof v === 'number')
    return xs.length ? { v: xs.reduce((a, b) => a + b, 0) / xs.length, kind: useRecent ? '近期活躍度版' : '內建組成對照', n: xs.length } : null
}
//formOf, 成品之形式(規則 R-REC-53; 純函數; 單一定義 —— 只計〔機制〕〔規則 R-REC-54〕之補位之底、方向之起點與前置閘門、量尺、參考節點與看板、搜尋地圖之形式之註記共用):
//  樹上之 evidence.form 在值域內('mechanism' / 'clue')者回其值, 其餘(未給、null、不在值域)回 null(= 未歸類, 不計為〔機制〕)
//  evidence.form 之來源: 做夢之審計採納時所定(audits[].form)與主控之補記(tools/formSet.mjs); 不讀節點之自標(conclusion.form; 形式須經審計)
/**
 * 成品之形式(樹上之 evidence.form;值域內者回其值,其餘回 null = 未歸類)
 *
 * @param {Object} n 輸入樹上之節點
 * @returns {String|null} 回傳 'mechanism'、'clue' 或 null
 * @example
 * formOf({ evidence: { form: 'clue' } }) // => 'clue'
 */
let formOf = (n) => (n && n.evidence && FORMS.includes(n.evidence.form) ? n.evidence.form : null)

//makeProject(st, inject): inject.dispatch 可換掉派工器(測試以假 agent 走完整流程; 他專案可接自己的派工方式)
/**
 * 組裝專案領域(臂目錄、節點任務、驗證、做夢、看板、回測期旗標與引擎),回傳專案物件
 *
 * 組裝時讀取臂目錄之基底與評估帳本之 meta.json(settings.eval.ledgerDir;缺即拋錯,帳本之資料檔要到評估時才讀);後續之方法會派發 agent、起子行程與寫檔,不宜於文件範例中實跑。
 *
 * @param {Object} [st=getSettings()] 輸入設定物件,預設取 getSettings() 之結果;其內之相對路徑以組裝當下之工作目錄定案,回傳之 records、arsi、toolbox 之路徑為絕對路徑,回傳之 st 為所給之物件
 * @param {Object} [inject={}] 輸入注入設定物件,預設{}
 * @param {Function} [inject.dispatch] 輸入派工器,測試可換為假 agent;未給則用 makeDispatch 依 st.agents 組成
 * @param {String} [inject.catalogFile] 輸入供 agent 閱讀之生效目錄之寫出位置,預設 arms/catalog.json
 * @param {Object} [inject.run] 輸入執行規模覆寫,與 st.rsi 合併後由 resolveRunConfig 解析
 * @param {Function} [inject.runEval] 輸入輪末附算所用之「執行一次評估」之函數 async ({ nodeId, kind, args }) → { code, timeout }(規則 R-REC-34),測試可換為替身;未給則以 g_eval.mjs 之子行程
 * @param {Function} [inject.clock] 輸入輪末附算一併處理待補算之總時長之計時函數(回傳毫秒;規則 R-REC-41),測試可換為假時鐘;未給則用 Date.now
 * @param {Boolean} [inject.backfill] 輸入是否排補位,只認 false(不排補位之載體;只做夢輪次由 g_rsi.mjs 注入,規則 R-RUN-9 ④);未給則依 settings.rsi.backfill
 * @param {Function} [inject.evalHints] 輸入迴圈檢查之兩條機械提示之判定函數 (docs, workRoot) → Map(節點 id → 提示字串陣列)(規則 R-REC-43、R-REC-44),測試可換為替身(例:拋錯之情形);未給則用 verifyEvalHints.mjs 之 evalHintsOfDocs
 * @returns {Object} 回傳專案物件,主要鍵:st、rsi、arsi、records、toolbox、run、monitor、catalog、selectable、idOf、taskFor(節點任務內容)、typeOf、setDirectionTypes、writeBoard(臂看板)、isBoardFailed(最近一次之看板寫入是否失敗)、isStoreFailed(最近一次之全樹重跑之末步是否未能重產共同儲存區)、writeCatalogFile、writeSearchMap、validatePending(補算回測期旗標)、reverifyAll、extFill、fill(附算與補算;R-REC-34)、fillPlanOf(只求計畫)、fillParOf(併行數)、rescanTraces、refreshEvalHints(重產所指節點之兩條提示;R-REC-43、R-REC-44)、rescanSideFlow、pendingDream、redream、requestDreamOnly(登記主控要求之只做夢輪次)、pendingReauditIds(待重審之節點 id)、claimedNodeIds(認領中之節點 id)、inactiveArmsOf、offDefArmsOf、migrateDocs、annotateDream、closeFrontier、rearmFrontier、proposeDirection、exposureOf(側別曝險之判定;R-REC-48)、exposureOn(其是否開啟)、memberCheck(成員穩健性之設定之解讀;關閉者 null;R-REC-51)、hasContent(「有內容」之單一定義;R-REC-49)、rankBy(選配之主鍵;R-REC-49)、gaugeDualOf(量尺之並列;rsi.formGate 開啟者只計〔機制〕)、gaugeClueOf(〔線索〕與未歸類者之並列;R-REC-54)、formOf(成品之形式;R-REC-53)、formGate(只計〔機制〕是否開啟;R-REC-54)、backfill(是否排補位;R-RUN-13)、sideReadOfTree(側別讀數;R-REC-50)、pickStore()、setStatus、getState、setState、log、envKey、layerOfSpec、domain
 * @example
 * let project = makeProject(st)
 * let project2 = makeProject(st, { dispatch: myDispatch })
 */
let makeProject = (st = getSettings(), inject = {}) => {

    //設定各節之鍵名(規則 R-EV-65): 不認得之鍵即拒絕(與 getSettings 同一函數與訊息; 直接給設定物件者亦受同一檢查); 先於其他工作
    settingsKeysCheck(st, 'settings.')

    //專案另加之禁區字樣(策略庫所在之專案夾名、settings.guard.forbidden): 操作掃描、共用工具區之逐檔檢查皆用同一組(見 verify.mjs 之 forbiddenPats)
    setGuardExtra(guardExtraOf(st))

    //設定內之相對路徑以組裝當下之工作目錄定案(規則 R-PKG-18): 一輪可歷時數小時, 其間行程改變工作目錄不影響狀態根、文件與帳本之位置; 回傳之 st 仍為使用端所給之物件(stGiven)
    let stGiven = st
    st = absSettingsOf(st)

    let rel = (p) => path.relative(FD_ROOT, p).replace(/\\/g, '/')
    //nPhOf, 一組節點(已執行者)之相位數 = 各節點之評估結果實際所算者(raw.metrics 之 phases 或 op.eqYr.byPhase 之長度; 皆同者); 各節點不同或皆無此欄者取設定之 eval.phases 之長度(未給 = 評估器之預設 7)
    //phT, 相位數之寫法(排程第 547 項: 原寫死「七相位」): 帶節點(ns)者 = 說明該組節點之結果 ⇒ nPhOf(取實算); 不帶者 = 說明正本評估之設定(做夢任務書之填寫指引)⇒ 設定之長度; 等於預設者與寫死時逐字相同
    let nPhOf = (ns) => phaseCountOfAll(ns.map((n) => phaseCountOfMetrics(n.raw && n.raw.metrics)), st.eval)
    let phT = (tail, ns) => phaseText(ns ? nPhOf(ns) : phaseCountOf(st.eval), tail)
    //臂目錄(規則 R-ARM-2): 生效之目錄 = 基底(arms/base.json; node tools/buildCatalog.mjs 產生)+ 狀態根之擴充(<狀態根>/governance/extensions.json; 引擎之治理 ——
    //  節點與做夢提、主控以 tools/armDecide.mjs 審); 算子與載體由目錄推導 ⇒ 於組裝領域之前取得(引擎組裝時以同一份基底 + 擴充合成 rsi.arms); 擴充檔損壞即拋錯
    //  inject.catalogFile: 供 agent 閱讀之生效目錄之寫出位置(預設 arms/catalog.json; 假輪次改寫到其狀態根旁, 不動正式之檔)
    let baseCatalog = readJson(path.join(FD_ROOT, 'arms', 'base.json'))
    if (!baseCatalog) {
        throw new Error('缺 arms/base.json(請先 node tools/buildCatalog.mjs)')
    }
    let catalog = effectiveCatalogOf(makePaths(st.rsi.root), baseCatalog)
    let fpCatalogOut = fsGetAbsPath(inject.catalogFile) || path.join(FD_ROOT, 'arms', 'catalog.json')
    let armById = new Map(catalog.arms.map((a) => [a.id, a]))
    let selectable = catalog.arms.filter((a) => a.selectable === true)
    let ledgerMeta = readJson(path.join(st.eval.ledgerDir, 'meta.json'))
    if (!ledgerMeta) {
        throw new Error(`缺訂單帳本 ${stGiven.eval.ledgerDir}(請先 node g_build.mjs)`)
    }
    //設定之預檢(規則 R-EV-44): 評估時必被拒絕之設定(期間之界線與 eval.fitEnd 不在帳本之棒格線上、eval.trainFromStart 不合)於組裝時即拒絕 —— 免得整輪之派工皆因設定而失敗
    checkEvalSettings(st, ledgerMeta)
    //EVAL_VERSION 之單一定義在 ./evalVersion.mjs(附算 / 補算之評估器之指紋與共同儲存區之 current 標示共用; 規則 R-REC-34)
    //envKey, 評估環境之鍵(帳本鍵 + 評估器版本): 基礎單位開啟者(帳本帶 meta.unit; 規則 R-EV-43)另併入研究用本金 —— 其不入帳本鍵(不改每單之名義),
    //  但改變研究用本金之檢查之結果 ⇒ 改了須重算; 未開啟者逐位不變
    //  研究用本金取 normUnit 之轉換值(與評估器載入帳本時之 L.unit 同一規則: 數字字串通過即轉為數值, 檢查之值即使用之值); meta.unit 不合者不併入(載入帳本時評估器會拒絕並指明)
    let uIniOfMeta = null
    if (ledgerMeta.unit !== undefined && ledgerMeta.unit !== null) {
        try {
            uIniOfMeta = normUnit(ledgerMeta.unit, 'meta.unit').uIni
        }
        catch (err) {
            uIniOfMeta = null
        }
    }
    //策略之側寫(規則 R-EV-60): 評估帳本夾有 profile.json 者另併入其 key(ctx.meta.profile / groups 改變 ⇒ 用到它之成品之結果可能改變 ⇒ 不同之評估環境); 無檔者逐位不變
    //  有檔而讀不到或非 JSON 者拋 invalid profile.json: must be readable JSON …(組裝即停; 不靜默當成無側寫)
    let profKeyOfLedger = profileKeyOf(st.eval.ledgerDir)
    let envKey = `${ledgerMeta.key}|eval${EVAL_VERSION}${uIniOfMeta === null ? '' : `|uIni${uIniOfMeta}`}${profKeyOfLedger === null ? '' : `|prof${profKeyOfLedger}`}`
    let idOf = (spec) => nodeIdOf(spec, envKey)
    let normArms = (arr) => [...new Set(arr)].sort()
    let maxArms = maxArmsOf(st.rsi)
    //層之順序(節點所屬之層 = 其各臂中最後面之層): 基底之 A ~ G, 其後接擴充之新層(有可選臂者; 依代號; 規則 R-ARM-2)
    let layerOrder = LAYER_ORDER + [...new Set(selectable.map((a) => a.layer))].filter((l) => !LAYER_ORDER.includes(l)).sort().join('')
    let layerOfSpec = (spec) => {
        let ls = (spec.arms || []).map((a) => (armById.get(a) || {}).layer || '?')
        return ls.sort((a, b) => layerOrder.indexOf(b) - layerOrder.indexOf(a))[0] || '?'
    }

    let validateSpec = (spec) => {
        if (!spec || !Array.isArray(spec.arms) || spec.arms.length === 0) {
            throw new Error('spec.arms 須為非空陣列')
        }
        if (spec.arms.length > maxArms) {
            throw new Error(`spec.arms 至多 ${maxArms} 臂`)
        }
        let sorted = normArms(spec.arms)
        if (sorted.length !== spec.arms.length || sorted.some((a, i) => a !== spec.arms[i])) {
            throw new Error('spec.arms 須去重並排序')
        }
        for (let a of spec.arms) {
            let arm = armById.get(a)
            if (!arm) {
                throw new Error(`臂 ${a} 不在目錄`)
            }
            if (arm.selectable !== true) {
                throw new Error(`臂 ${a} 不可選`)
            }
        }
        if (!(spec.base === null || (typeof spec.base === 'string' && spec.base.length > 0))) {
            throw new Error('spec.base 須為節點 id 或 null')
        }
        //claim(選配; 規則 R-REC-24): 驗證類方向之主張鍵 —— 同臂同起點而主張不同之驗證各為一個節點; 探索類僅在與既有節點同臂同起點時另帶區分用之鍵(exploreKeyOf), 其餘無此鍵
        if (spec.claim !== undefined && !(typeof spec.claim === 'string' && /^[0-9a-f]{8}$/.test(spec.claim))) {
            throw new Error('spec.claim 須為 8 個十六進位字(主張鍵)')
        }
    }
    //claimKeyOf, 做夢方向之主張鍵: 驗證類而有主張者 = 主張文字(去頭尾空白)之雜湊前 8 字; 其餘 null
    let claimKeyOf = (x) => (x && x.type === 'verify' && typeof x.claim === 'string' && x.claim.trim() ? sha(x.claim.trim(), 8) : null)
    //exploreKeyOf, 探索類方向之區分用之鍵(Gitea #154): 探索類(type 非 verify; 未標類型者視同探索)而有依據文字者 = 依據文字(去頭尾空白)之雜湊前 8 字(加前綴 explore| 以不與主張鍵相撞); 其餘 null
    //  只在方向與既有節點同臂同起點時才取用(proposeDirection); 未相撞者規格不帶鍵
    let exploreKeyOf = (x) => (x && x.type !== 'verify' && typeof x.rationale === 'string' && x.rationale.trim() ? sha(`explore|${x.rationale.trim()}`, 8) : null)

    //storedIdOf, 規格於樹上之節點 id(算子之子規格之起點用; 規則 R-REC-33): 節點 id = 規格與評估環境之鍵之雜湊, 評估環境之鍵改變後(帳本重建而鍵變)舊節點保留其 id ⇒ 與現行之 idOf(spec) 不同
    //  取法: ①樹上有 idOf(spec) 之節點且為已執行者 ⇒ 即之(評估環境之鍵未變者之常態; 與未加本函數時相同)
    //        ②否則取樹上同規格(specHash 相同)之節點: 已執行者優先, 同級依 id —— 現行之 idOf(spec) 之節點存在而非已執行者(例: 鍵改變後同規格又入樹而被閘門拒絕之存根)時, 只取同規格之已執行者(閘門只放行已執行之起點), 無則仍為該節點
    //        ③樹上無同規格之節點(假設之規格, 例: 多臂組合之中間規格)⇒ idOf(spec)
    //  對照表(specHash → { id, executed })於第一次用到時建一次(讀樹上全部節點): 本程序之後新增之節點皆為現行之 idOf(走 ①)⇒ 不會漏列;
    //    表內所選之 id 已不在樹上(節點於本程序存續中被刪除、失效)者重建一次再取(不沿用已刪除者)
    let oldIdBySpec = null
    let buildOldIdBySpec = () => {
        let m = new Map()
        let rank = (n) => (n.status === 'executed' ? 0 : 1)
        let ns = rsi.store.loadNodes().filter((n) => n && n.spec).sort((a, b) => rank(a) - rank(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        for (let n of ns) {
            let h = n.specHash || specHash(n.spec)
            if (!m.has(h)) {
                m.set(h, { id: n.id, executed: n.status === 'executed' })
            }
        }
        return m
    }
    let storedIdOf = (s) => {
        let id = idOf(s)
        if (!rsi) {
            return id
        }
        let cur = rsi.store.getNode(id)
        if (cur && cur.status === 'executed') {
            return id
        }
        if (!oldIdBySpec) {
            oldIdBySpec = buildOldIdBySpec()
        }
        let h = specHash(s)
        let hit = oldIdBySpec.get(h)
        if (hit && !rsi.store.hasNode(hit.id)) {
            oldIdBySpec = buildOldIdBySpec()
            hit = oldIdBySpec.get(h)
        }
        if (!hit) {
            return id
        }
        return cur && !hit.executed ? id : hit.id
    }
    //目錄之落成名列有 add:<臂> 而不可選者(引擎之治理所停用之臂: 留在目錄、落成名不變)亦登錄而永不適用
    //  (w-recursi 1.0.9 組裝時會以「算子不在登錄表」拋錯; 1.0.10 起引擎已把停用之臂視為 lenient(issue #144), 此登錄已非必要 —— 行為相同, 保留作雙重保險)
    let opArms = catalog.arms.filter((a) => a.selectable === true || (Array.isArray(a.realize) && a.realize.some((r) => r && r.kind === 'operator' && r.op === `add:${a.id}`)))
    let operators = [
        ...opArms.map((a) => ({
            name: `add:${a.id}`,
            family: a.layer,
            applies: (s) => a.selectable === true && Array.isArray(s.arms) && !s.arms.includes(a.id) && s.arms.length < maxArms,
            children: (s) => {
                let b = storedIdOf(s); return [{ spec: { arms: normArms([...s.arms, a.id]), base: b }, params: { arm: a.id }, reason: `於 ${b.slice(0, 8)} 之成品上加入臂 ${a.id}` }]
            },
        })),
        {
            name: 'refine',
            family: 'R',
            applies: () => true,
            children: (s) => {
                let b = storedIdOf(s); return [{ spec: { arms: s.arms, base: b }, params: {}, reason: `改進 ${b.slice(0, 8)}(同臂)` }]
            },
        },
    ]

    //載體: 各可選臂之單臂根節點; 依層輪替排序(A、B、C … 各取一個再回頭), 使冷啟動之各輪跨層取樣
    //  **取法層與執行層(D、E)之臂以現有之最佳成品為底**(規則 R-REC-19): 這兩層之臂只改「排序後怎麼取」「哪些訊號真的下單」,
    //    在中性(隨機)之底上與同劑量之隨機無從分辨(E37、E38 於中性底之組成對照 +0.6 / +1.6; D28 之節點須自行偏離中性預設、另找有內容之排序才可識別)
    //    ⇒ 尚未試過之 D / E 臂, 其載體 = { arms: 底之臂 + 該臂, base: 底 }; 底 = carrierBase(): 樹上已審為可信、未被否決、臂數未滿者中排序鍵(rankKeyOf; 規則 R-REC-40)最高之成品
    //      (同鍵者依 id; 無重放且無中性執行之差之樹 = S 最高者, 與改前相同); 樹上無此成品(冷啟動)⇒ 照舊為單臂根節點
    //      底不取別名(規則 R-REC-45): 別名(選集與較早之節點相同者)交給閘門時一律被拒(閘門之視圖不含別名), 取到即該等臂永遠補不上; 排除別名後取其次, 底即其正本(正本符合上列條件者)
    //    (底會隨樹之最佳者改變; 因下述「已試過之臂不再出載體」, 同一臂不會因換底而被重派; 其後之延伸由做夢之方向決定)
    //  組合層(G)同理:「多個規則怎麼合成」須有一個有內容之規則當成分, 在中性底上只能合成兩份隨機
    let BASED_LAYERS = ['D', 'E', 'G']
    let executedNodes = () => rsi.store.listIndex().filter((r) => r.status === 'executed').map((r) => rsi.store.getNode(r.id)).filter(Boolean)
    //作用中之臂(規則 R-REC-20): 節點之 spec.arms 是「指派之臂」; 其中經實測後於交付版關閉(或交付版未實現)者為「未作用之臂」
    //  來源: 做夢之審計所定者(evidence.inactiveArms; 主控亦可經 tools/armInactive.mjs 補記)優先; 審計未表示意見者取節點自報(節點文件 code.inactiveArms); 只認屬於該節點之臂
    //  用途: 看板之各臂最佳 S、搜尋地圖之各層最高 S、補位載體之臂組合只計作用中之臂; 「已試之臂」照舊含未作用者(試過而關閉也是試過)
    //  不影響計分: 節點之層(layerOfSpec)、S、階梯、選集指紋皆不因此改變
    let inactiveArmsOf = (n) => {
        let own = n && n.spec && Array.isArray(n.spec.arms) ? n.spec.arms : []
        let src = n && n.evidence && Array.isArray(n.evidence.inactiveArms) ? n.evidence.inactiveArms : null
        if (!src) {
            let d = n ? records.getNodeDoc(n.id) : null
            src = d && d.code && Array.isArray(d.code.inactiveArms) ? d.code.inactiveArms : []
        }
        return own.filter((a) => src.includes(a))
    }
    let activeArmsOf = (n) => {
        let off = inactiveArmsOf(n)
        return n.spec.arms.filter((a) => !off.includes(a))
    }
    //offDefArmsOf, 指派之臂中「依修訂後之定義不屬該臂」者(主控審定臂之修訂後以 tools/armInactive.mjs --offdef 補記; 必同時為未作用; 規則 R-REC-20):
    //  與「試過後關閉」不同 —— 依現行定義, 該臂並未被此節點試過 ⇒ 計算「已試之臂」時不計(補位載體、看板之未試清單、搜尋地圖、向外之判定)
    let offDefArmsOf = (n) => {
        let own = n && n.spec && Array.isArray(n.spec.arms) ? n.spec.arms : []
        let src = n && n.evidence && Array.isArray(n.evidence.offDefArms) ? n.evidence.offDefArms : []
        return own.filter((a) => src.includes(a))
    }
    let triedArmsOf = (n) => {
        let off = offDefArmsOf(n)
        return (n && n.spec && Array.isArray(n.spec.arms) ? n.spec.arms : []).filter((a) => !off.includes(a))
    }
    //untriedOf, 樹上已執行之節點所試過之臂(tried)與未試之可選臂數(nUntried)—— 輪末摘要之配比與做夢任務書之例外之二共用同一算法(規則 R-REC-26、R-REC-29)
    //  呼叫時點不同: 任務書於派做夢前、輪末摘要於套用做夢之審計後各算一次; 其間只有審計之刪除(remove → 節點不再為已執行)會減少已試之臂
    //  (採納之 inactiveArms 不影響「已試」; 重做沿用同一 spec; 新方向只入前緣) ⇒ 摘要以套用後之樹為準(同例外之一之既有寫法)
    let untriedOf = () => {
        let tried = new Set(rsi.store.listIndex().filter((r) => r.status === 'executed').flatMap((r) => {
            let n = rsi.store.getNode(r.id); return n && n.spec ? triedArmsOf(n) : []
        }))
        return { tried, nUntried: selectable.filter((a) => !tried.has(a.id)).length }
    }
    //armsLabel, 節點之臂之顯示文字(未作用者加註)
    let armsLabel = (n, sep = ' + ') => {
        let off = inactiveArmsOf(n)
        let od = offDefArmsOf(n)
        return n.spec.arms.map((a) => (od.includes(a) ? `${a}(未作用;依修訂後之定義不屬此臂)` : (off.includes(a) ? `${a}(未作用)` : a))).join(sep)
    }
    //側別曝險(規則 R-REC-48; 判定在 verifyExposure.mjs): settings.rsi.exposure(false = 關閉; 不合之鍵用預設)於組裝時解讀一次; exposureOfNode(n) → { hit, released, blocked, why, … }
    //  blocked(命中且未放行)者: 補位之底不取、方向之起點與前置閘門拒絕; 看板、搜尋地圖、迴圈檢查標示(皆不改 S、階梯、否決、可信度、排序鍵)
    let expCfg = exposureCfgOf(st.rsi ? st.rsi.exposure : undefined)
    let exposureOfNode = (n) => exposureOf(n, expCfg, st.score && st.score.sideFlow)
    let exposureWhyOf = (id, e) => `起點 ${String(id).slice(0, 8)} 為側別曝險之成品(${e.why});不作為起點(主控可經 tools/exposure.mjs 逐案放行)`
    //成員穩健性(規則 R-REC-51; 判定在 verifyMember.mjs): settings.rsi.memberCheck(false 或 salts 為空陣列 = 關閉; 不合之鍵用預設)於組裝時解讀一次
    //  memberHintOfNode(n): 樹上之現行之讀數(raw.member 所記之選集指紋 = 正本)命中者回「提示(成員依賴)」, 其餘 null
    let mcfg = memberCfgOfSt(st)
    let memberHintOfNode = (n) => memberHintOf(memberRowOfTree(n), mcfg)
    //選配之主鍵(規則 R-REC-49): settings.rsi.rankBy === 'content' ⇒ 看板與搜尋地圖之「最高」與補位之底改以挑選內容(contentOf)為主鍵、排序鍵為次鍵; 未給或 'key' = 排序鍵(行為與改前逐位相同; 其餘之值拒絕, 見下)
    //  byContent(kv)(a, b): 有挑選內容之值者在前、其值高者在前; 同值或皆無其值者依 kv 由高至低; 仍同者回 0(由呼叫端續判)
    //  contentValOf(n): 主鍵與並列所用之值 = 「有內容」(hasContentNode; 搜尋地圖之量尺之同一定義)者之挑選內容, 不符「有內容」者視同無其值(規則 R-REC-49 ⑤)
    //  rankBy 決定「最高」與補位之底(結果之口徑; R-EV-54 ②): 給了而不是 'content' 或 'key' ⇒ 拋 invalid rsi.rankBy: must be one of content, key(組裝時; 不帶輸入值; 原: 其餘之值靜默視為排序鍵 —— `'Content'`、`'contents'` 使主鍵不是使用者所要者而不報錯); 未給(undefined 或 null)= 排序鍵
    let rankByRaw = st.rsi ? st.rsi.rankBy : undefined
    if (rankByRaw !== undefined && rankByRaw !== null && rankByRaw !== 'content' && rankByRaw !== 'key') {
        throw new Error('invalid rsi.rankBy: must be one of content, key')
    }
    let rankBy = rankByRaw === 'content' ? 'content' : 'key'
    //只計〔機制〕(規則 R-REC-54; 選配): settings.rsi.formGate === true ⇒ 補位之底、方向之起點與前置閘門、量尺與其子集、節點任務書之參考節點只計形式為〔機制〕之成品(formOf);
    //  〔線索〕與未歸類者另列為「〔線索〕之最高(供趨勢參考)」; 其餘之「最高」與純列表次序不變、加註形式; 未給(undefined 或 null)或 false = 關閉(行為與改前逐位相同)
    //  給了而不是布林 ⇒ 拋 invalid rsi.formGate: must be boolean(組裝時; 不帶輸入值; 同 rsi.rankBy 之寫法, 入口以 inputMsgOf 辨識)
    let formGateRaw = st.rsi ? st.rsi.formGate : undefined
    if (formGateRaw !== undefined && formGateRaw !== null && typeof formGateRaw !== 'boolean') {
        throw new Error('invalid rsi.formGate: must be boolean')
    }
    let formGate = formGateRaw === true
    let isMech = (n) => formOf(n) === 'mechanism'
    //formWhyOf, 起點之形式不是〔機制〕之理由(方向之提出與前置閘門共用; 規則 R-REC-54)
    let formWhyOf = (id, n) => `起點 ${String(id).slice(0, 8)} 之形式為${formLabelOf(formOf(n))},不是〔機制〕;只計〔機制〕(設定 rsi.formGate)者不以之為起點 —— 要沿用其線索者,改為無起點之方向並指派其臂`
    //補位(規則 R-RUN-9 ④、R-RUN-13): settings.rsi.backfill(布林; 未給〔undefined 或 null〕或 true = 現行; false = 一般輪次亦不排補位 ⇒ 每輪之節點數 = 前緣之方向數)
    //  inject.backfill === false(只做夢輪次; g_rsi.mjs 於組裝時注入 ⇒ 起跑前之乾跑與正式起輪同一個專案物件, 兩者之計畫皆不含補位)
    //  給了而不是布林 ⇒ 拋 invalid rsi.backfill: must be boolean(同上)
    let backfillRaw = st.rsi ? st.rsi.backfill : undefined
    if (backfillRaw !== undefined && backfillRaw !== null && typeof backfillRaw !== 'boolean') {
        throw new Error('invalid rsi.backfill: must be boolean')
    }
    let backfill = backfillRaw !== false && inject.backfill !== false
    let contentValOf = (n) => {
        let c = contentOf(n); return c && hasContentNode(n) ? c.v : null
    }
    //noValueWhy, 主鍵視同無其值之理由(看板與搜尋地圖於 rankBy = content 時之註記): 無挑選內容之值 / 有其值而不符「有內容」
    let noValueWhy = (n) => (contentOf(n) ? '不符「有內容」' : '無其值')
    let byContent = (kv) => (a, b) => {
        let ca = contentValOf(a)
        let cb = contentValOf(b)
        if ((ca === null) !== (cb === null)) {
            return ca === null ? 1 : -1
        }
        return (ca === null ? 0 : cb - ca) || (kv(b) - kv(a))
    }
    //aliasIdMap, 別名表(Map: 別名 id → 正本 id; 引擎之 rsi.aliasMap(); 規則 R-REC-45): 別名 = 選集指紋與較早之節點相同之節點
    //  引擎交給策略與前置閘門之視圖(view.nodes)不含別名 ⇒ 別名不得為起點(閘門一律拒絕); 補位之底(carrierBase)與方向之起點(proposeDirection)據此避開
    //  取不到(引擎無此函數、或拋錯)⇒ 空表(當作無別名; 不使出計畫、做夢之套用中斷)
    let aliasIdMap = () => {
        try {
            let m = rsi && typeof rsi.aliasMap === 'function' ? rsi.aliasMap() : null
            return m instanceof Map ? m : new Map()
        }
        catch (err) {
            return new Map()
        }
    }
    //carrierBase, 補位之底: 可信、未被否決、臂數未滿者中排序鍵最高者(同鍵依 id); 別名不取(規則 R-REC-45; 別名表只在有候選時才求, 冷啟動不讀樹)
    //  側別曝險且未放行者不取, 取其次(規則 R-REC-48; 皆是 ⇒ 無底); rsi.rankBy = content 者依挑選內容、次依排序鍵(規則 R-REC-49)
    //  rsi.formGate 開啟者另須形式為〔機制〕(規則 R-REC-54; 排序鍵較高之〔線索〕與未歸類者不取; 皆非 ⇒ 無底)
    let carrierBase = (nodes = executedNodes()) => {
        let cands = nodes
            .filter((n) => n.score && Number.isFinite(n.score.S) && !(n.score.flags && n.score.flags.vetoed) && n.evidence && n.evidence.trust === 'trusted' && n.spec && Array.isArray(n.spec.arms) && activeArmsOf(n).length < maxArms && (!formGate || isMech(n)))
            .sort((a, b) => rankKeyOf(b) - rankKeyOf(a) || (a.id < b.id ? -1 : 1))
        if (!cands.length) {
            return null
        }
        let alias = aliasIdMap()
        if (rankBy === 'content') {
            cands.sort((a, b) => byContent(rankKeyOf)(a, b) || (a.id < b.id ? -1 : 1))
        }
        cands = cands.filter((n) => !exposureOfNode(n).blocked)
        return cands.find((n) => !alias.has(n.id)) || null
    }
    //gaugeDualOf, 量尺之並列(規則 R-REC-49; 看板之表前一段與輪末摘要之一列共用): 候選 = 可信(trusted)、未被否決、S 為有限數值之成品
    //  key = 排序鍵最高者(rankKeyOf, 無其值者用 S; 同值依 id); content = 「有內容」且有挑選內容之值者之中其值最高者(contentValOf; 同值依排序鍵、再依 id; 無則 null; 規則 R-REC-49 ⑤)
    //  show = 兩者皆有而不同、或排序鍵最高者為側別曝險(規則 R-REC-48)⇒ 列出; 其餘不列(看板與輪末摘要逐字不變); 不受 rsi.rankBy 影響
    //  rsi.formGate 開啟者(規則 R-REC-54): 專案物件之 gaugeDualOf 只計〔機制〕(gaugeMainOf); 〔線索〕與未歸類者另以 gaugeClueOf 求(看板一段與輪末摘要一列恆列兩者)
    let gaugeDualOf = (nodes) => {
        let kv = (n) => (rankKeyOf(n) === null ? n.score.S : rankKeyOf(n))
        let idCmp = (a, b) => (a.id < b.id ? -1 : (a.id > b.id ? 1 : 0))
        let cands = nodes.filter((n) => n.score && Number.isFinite(n.score.S) && !(n.score.flags && n.score.flags.vetoed) && n.evidence && n.evidence.trust === 'trusted')
        let key = cands.slice().sort((a, b) => (kv(b) - kv(a)) || idCmp(a, b))[0] || null
        let content = cands.filter((n) => contentValOf(n) !== null).sort((a, b) => byContent(kv)(a, b) || idCmp(a, b))[0] || null
        let keyEx = key ? exposureOfNode(key) : null
        //anyValue: 候選中有挑選內容之值者(不論是否「有內容」; 無「有內容」之候選時並列句之註記據以區分兩種情形)
        return { key, content, keyEx, anyValue: !content && cands.some((n) => contentOf(n) !== null), show: !!key && ((!!content && content.id !== key.id) || keyEx.hit) }
    }
    let gaugeDualText = (gd) => {
        let f1 = (x) => x.toFixed(1)
        let ct = gd.content ? contentOf(gd.content) : null
        let c = ct ? `挑選內容最高且可信者 \`${gd.content.id.slice(0, 8)}\`(挑選內容 ${f1(ct.v)},${ct.kind},${ct.n} 抽之均;S ${f1(gd.content.score.S)})` : (gd.anyValue ? '挑選內容最高且可信者 —(可信者之挑選內容皆不符「有內容」)' : '挑選內容最高且可信者 —(可信者皆無挑選內容之值)')
        let kv = rankKeyOf(gd.key)
        let x = gd.keyEx.hit ? `;**後者為側別曝險**(${gd.keyEx.why}${gd.keyEx.released ? ';主控已放行' : ''})` : ''
        return `${c} / 排序鍵最高且可信者 \`${gd.key.id.slice(0, 8)}\`(S ${f1(gd.key.score.S)}${kv === null ? '' : `;排序鍵 ${f1(kv)}`})${x}`
    }
    //gaugeMainOf / gaugeClueOf / gaugeFormText(規則 R-REC-54; rsi.formGate 開啟者才用): 量尺只計〔機制〕; 〔線索〕與未歸類者另列(供趨勢參考)
    //  主欄無〔機制〕之可信成品 ⇒「—(尚無〔機制〕之可信成品)」; 〔線索〕無者 ⇒「—」; 不拋錯
    let gaugeMainOf = (nodes) => gaugeDualOf(nodes.filter(isMech))
    let gaugeClueOf = (nodes) => gaugeDualOf(nodes.filter((n) => !isMech(n)))
    let gaugeFormText = (nodes) => {
        let gm = gaugeMainOf(nodes)
        let gc = gaugeClueOf(nodes)
        return { main: gm.key ? gaugeDualText(gm) : '—(尚無〔機制〕之可信成品)', clue: gc.key ? gaugeDualText(gc) : '—' }
    }
    //sideReadOfTree, 全樹之側別讀數(規則 R-REC-50; 搜尋地圖 §4 與輪末摘要共用): settings.rsi.sideRead(false = 關閉; 不合之鍵用預設)
    //  對象 = 已執行、未被否決、S 為有限數值、非別名之成品(依 id 排列; 選集指紋相同者只計一次); 不足下限者不讀別名表(冷啟動之讀樹次數不變)
    let srCfg = sideReadCfgOf(st.rsi ? st.rsi.sideRead : undefined)
    let sideReadOfTree = (nodes) => {
        let ok = srCfg ? nodes.filter((n) => n.score && Number.isFinite(n.score.S) && !(n.score.flags && n.score.flags.vetoed) && n.raw && n.raw.metrics) : []
        if (ok.length < (srCfg ? srCfg.minNodes : 1)) {
            return null
        }
        let alias = aliasIdMap()
        let rows = ok.filter((n) => !alias.has(n.id)).sort((a, b) => (a.id < b.id ? -1 : (a.id > b.id ? 1 : 0))).map((n) => {
            let m = n.raw.metrics
            return { id: n.id, sel: n.raw.selHash, longRatio: m.sel ? m.sel.longRatio : null, mean: m.op && m.op.eqYr ? m.op.eqYr.mean : null, key: rankKeyOf(n) }
        })
        return sideReadOf(rows, srCfg)
    }
    let carriers = () => {
        let byLayer = {}
        for (let a of selectable) {
            (byLayer[a.layer] = byLayer[a.layer] || []).push(a)
        }
        //**只為尚未試過之臂出載體**(樹上任一已執行之節點含此臂 = 已試): 載體之用途是補位去碰沒碰過之臂;
        //  已在組合中試過之臂其「單臂根節點」多半沒有意義(例: 回看窗長、分帳、跨層移植單獨成立不了), 不排除則方向不足額之輪次會被這類節點填滿
        //  ⇒ 未試之臂用完後迴圈不再補位(該輪之節點數 = 做夢所給之方向數), 向外之空間改由臂目錄之提案補充(規則 R-ARM-1)
        //  每次出計畫求值一次(讀樹)
        //  「已試」不計依修訂後之定義不屬該臂之節點(offDefArmsOf): 修訂使唯一之節點不屬該臂者, 該臂依現行定義未試, 仍由載體補位
        //  前緣內尚未執行之做夢方向已含之臂不另出載體: 否則同一輪內同一個未試之臂由方向與載體各試一次(例: 方向已指派新臂, 載體又出其單臂根節點)
        //  不排補位者(規則 R-RUN-9 ④、R-RUN-13: settings.rsi.backfill = false, 或只做夢輪次之注入)回空物件(不讀樹) ⇒ 計畫只含前緣之方向
        //  (不可以預算歸零代替: 引擎之策略檔把 arms: 0 當成未給之預設 8, 會改出算子之子節點)
        if (!backfill) {
            return {}
        }
        let nodes = rsi ? executedNodes() : []
        let tried = new Set(nodes.flatMap((n) => triedArmsOf(n)))
        let pend = new Set(rsi ? rsi.store.listFrontier().filter((f) => f && f.status === 'proposed' && f.origin && f.origin.topic === 'dream' && f.spec && Array.isArray(f.spec.arms)).flatMap((f) => f.spec.arms) : [])
        let bn = carrierBase(nodes)
        let out = {}
        for (let i = 0; i < selectable.length; i++) {
            for (let L of Object.keys(byLayer).sort()) {
                let a = byLayer[L][i]
                if (!a || tried.has(a.id) || pend.has(a.id)) {
                    continue
                }
                //rsi.formGate 開啟而無〔機制〕之底(規則 R-REC-54): 須有底之層(D / E / G)之未試臂不出載體(關閉者照舊退為單臂根節點); 其餘層照出
                if (formGate && !bn && BASED_LAYERS.includes(a.layer)) {
                    continue
                }
                //底之臂只帶作用中者(未作用之臂不帶進下一個節點; 規則 R-REC-20)
                let cSpec = BASED_LAYERS.includes(a.layer) && bn ? { arms: normArms([...activeArmsOf(bn), a.id]), base: bn.id } : { arms: [a.id], base: null }
                //同規格之節點已存在者不出(依修訂後之定義不屬該臂之節點, 當初即以同一個底、同一組臂執行 ⇒ 規格相同; 待底換了才會再出)
                let exN = rsi ? rsi.store.getNode(idOf(cSpec)) : null
                if (exN && ['executed', 'planned', 'running', 'rejectedByGate'].includes(exN.status)) {
                    continue
                }
                out[a.id] = cSpec
            }
        }
        return out
    }

    let records = createFileRecords({ nodeDir: st.records.nodeDir, dreamDir: st.records.dreamDir, trashDir: st.records.trashDir, log: (s) => log(s) })
    let fpStatus = path.join(st.rsi.root, 'STATUS.json')
    let fpState = path.join(st.rsi.root, 'arsi_state.json')
    let fpLog = path.join(st.rsi.root, 'logs', 'arsi.log')
    let log = (s) => {
        let line = `[${new Date().toISOString()}] ${s}`
        console.log(line)
        try {
            fs.mkdirSync(path.dirname(fpLog), { recursive: true })
            fs.appendFileSync(fpLog, line + '\n')
        }
        catch (err) {}
    }
    //tryShow, 僅供顯示之檔(STATUS.json、ARMS_BOARD.md)之寫入: 失敗只記錄, 不得中斷整輪(規則 R-PKG-16)
    let tryShow = (fp, text) => tryWriteText(fp, text, (code) => log(`${path.basename(fp)} 寫入失敗,已略過${code ? `(${code})` : ''}`))
    let setStatus = (o) => {
        tryShow(fpStatus, JSON.stringify({ ...(readJson(fpStatus, {}) || {}), ...o, pid: process.pid, at: new Date().toISOString() }, null, 2))
    }
    //getState, 迴圈之狀態(待重審名單等): 無檔為預設; 檔在而讀不成者拋錯, 不得當成空名單(其後之 setState 會覆寫原檔而遺失名單)
    let getState = () => {
        let r = readJsonState(fpState)
        if (r.state === 'missing' || (r.state === 'ok' && r.value === null)) {
            return { pendingReaudit: [] }
        }
        if (r.state !== 'ok' || !isPlainObj(r.value)) {
            throw new Error('invalid arsi_state.json: must be a readable JSON object')
        }
        return r.value
    }
    let setState = (s) => writeJson(fpState, s)
    //pendingReauditIds, 待重審之節點(上一輪判「重做」後之新交付; 下一次輪末鉤子併入審計範圍; 只計樹上已執行者): 輪末鉤子與起跑前之計畫判斷(規則 R-RUN-9)共用此單一來源
    let pendingReauditIds = () => (getState().pendingReaudit || []).filter((id) => {
        let n = rsi.store.getNode(id); return !!n && n.status === 'executed'
    })
    //claimedNodeIds, 認領中之節點(planned / running; 只讀索引): 起跑前之計畫判斷(規則 R-RUN-9)用 ——
    //  乾跑之計畫視之為已占用, 而正式之探索於開始時先回收遺留(認領者行程已死)之認領; 有認領中者須照起(由正式之探索回收), 不得以乾跑之計畫為空而不起
    let claimedNodeIds = () => rsi.store.listIndex().filter((r) => r.status === 'planned' || r.status === 'running').map((r) => r.id)

    //只做夢輪次(規則 R-RUN-9): 主控明示要求時, 計畫 0 個節點之輪次仍派做夢(審計 0; 彙整、預先核對、擴建、方向照常)
    //  requestDreamOnly({ why }): 登記一次要求(只在本行程之記憶體內; 下一次輪末鉤子取用後即清除, 不論做夢是否交付); why = 主控之要求(原文列於做夢任務書)
    //  未登記者, 0 個節點之輪次照舊略過做夢; why 須為非空字串(前後空白去除; 全為空白視同空), 否則拋 invalid opt.why(不登記)
    let dreamOnlyReq = null
    let requestDreamOnly = (o) => {
        let why = o && typeof o.why === 'string' ? o.why.trim() : ''
        if (!why) {
            throw new Error('invalid opt.why: must be a non-empty string')
        }
        dreamOnlyReq = { why }
        return { why }
    }

    //執行規模(每輪幾個節點、同時幾個、一次跑幾輪)與資源上限: 由使用端依自身設備給定(settings.rsi / settings.resources; 命令列可覆寫, 見 g_rsi.mjs)
    let run = resolveRunConfig(st.rsi || {}, inject.run || {})
    //資源上限(settings.resources)之取值(排程第 606 項; R-EV-55): 經 resourceCfgOf(數字字串轉為數值、無效 ⇒ 視為未給〔K3〕; 與評估器之進入檔 src/cli/eval.mjs 之資源閘與合約之參考版同一函數 ⇒ 同一鍵單一解讀; 原: 只收 number, 迴圈與評估層各自判定)
    let monitor = createResourceMonitor({ ...resourceCfgOf(st.resources).loopGate, log })

    let texts = makeTexts({ st, FD_ROOT })

    //共用工具區(由做夢 agent 統籌擴建; 迴圈只做機械檢查, 不代寫): 位置 settings.records.toolboxDir(未給 = 狀態根下之 toolbox)
    //  snippets/  可貼入挑選模組之純函數片段(挑選模組不得 import ⇒ 節點複製使用; 須過與挑選模組相同之字樣限制)
    //  templates/ 完整之挑選模組樣板(須過挑選模組之靜態檢查)
    //  diag/      診斷腳本: 只讀評估結果檔與 .evals.log; 只可匯入 node 內建模組(不得匯入 lib/、不得起子行程 ⇒ 無從自行計算績效或接觸帳本)
    //  各檔另查: 語法(node --check)、禁區字樣(與操作掃描同一組)
    //  規則(逐檔之內容檢查、索引之初始內容)在 src/domain/toolboxRules.mjs, 與自檢入口 g_toolbox.mjs 共用
    let toolboxDir = st.records.toolboxDir || path.join(st.rsi.root, 'toolbox')
    let tbRules = makeToolboxRules({ privateRoot: backtestCfg(st).privateRoot })
    let toolbox = createToolbox({ dir: toolboxDir, indexSeed: tbRules.indexSeed, checkFile: tbRules.checkFile, checkIndex: tbRules.checkIndex, codeOf: tbRules.codeOf, baselineFile: path.join(st.rsi.root, TB_BASELINE) })
    //toolboxInfo, 任務書用之共用工具區摘要(路徑相對專案根; nTools 不含索引)
    let toolboxInfo = () => {
        toolbox.ensure()
        return { dir: rel(toolboxDir), index: rel(path.join(toolboxDir, toolbox.indexFile)), indexName: toolbox.indexFile, nTools: toolbox.list().filter((f) => f.rel !== toolbox.indexFile).length }
    }

    //dirWorkIds: 來源方向之全文內提到之工作夾(例如做夢之診斷模組所在之 rsi/work/dream_rNNN): 任務書已把該方向交給節點, 其所指之檔可讀
    //  求法在 verify.mjs 之 dirWorkIdsOf / dirNodeIdsOf / allowWorkOf(迴圈驗證、重掃與 tools/scanCheck.mjs 共用; 規則 R-BT-9)
    let workRelOf = () => path.relative(FD_ROOT, st.records.workDir).replace(/\\/g, '/')
    let dirWorkIds = (direction) => dirWorkIdsOf(direction, workRelOf())
    //dirNodeIds: 來源方向之全文(主張、依據、預期)內指名之節點(以完整 id 或其前 8 碼以上書寫, 且在樹上唯一對應一個已執行之節點)
    //  方向常寫「以某節點之 pick 為底 / 為對照」而不寫路徑: 迴圈把這些成品預先複製進節點之工作夾(ref_<id 前 8 碼>.mjs), 其工作夾亦列為可讀(規則 R-REC-13)
    let executedIds = () => rsi.store.listIndex().filter((r) => r.status === 'executed').map((r) => r.id)
    let dirNodeIds = (direction) => (!direction || !rsi ? [] : dirNodeIdsOf(direction, executedIds()))
    //refsOf: 任務書列為參考之節點(其工作夾可讀)與來源方向內提到之工作夾、指名之節點; 於驗證時呼叫(同輪內與派工時之參考相同; nodeId = 驗證之節點之 id, 同派工時之 taskFor)
    let verify = makeVerify({
        st,
        FD_ROOT,
        layerOfSpec,
        refsOf: (spec, nodeId = null) => {
            //輪內續跑(2026-12-11): 節點階段(該節點仍為 planned)之驗證排除同輪已入樹之節點(與派工時之參考相同; 改前同輪之節點於節點階段本不在樹上 ⇒ 逐字同改前)
            let stub = rsi.store.getNode(nodeId || idOf(spec))
            let t = taskFor(spec, null, { nodeId, excludeRound: stub && stub.status === 'planned' && Number.isInteger(stub.round) ? stub.round : null }); return [...t.refs.filter((r) => r.nodeId).map((r) => r.nodeId), ...dirWorkIds(t.direction), ...dirNodeIds(t.direction)]
        }
    })
    //maxPercent: 訂閱之用量守門之門檻, 與起跑前之額度檢查同一個設定(settings.rsi.preflight.quotaMaxPercent; 未設取 95; 規則 R-RUN-8); 各角色另可設 agents.<role>.quotaMaxPercent(優先)
    //settings.agents 未給(undefined、null)⇒ 視為無任何角色(`{}`; 派工時回「settings.agents.<role> 未設定」之失敗結果, 唯讀之工具與模式照常; makeDispatch 之 opt.agents 為必給件, 見 R-EV-54); 給了而不合者已於 getSettings 拒絕
    if (typeof inject.dispatch !== 'function' && st.agents !== undefined && st.agents !== null) {
        agentsCheck(st.agents, 'settings.agents')
    }
    let dispatch = typeof inject.dispatch === 'function' ? inject.dispatch : makeDispatch({ agents: st.agents || {}, skillsRoot: st.dispatch.skillsRoot, envFile: st.dispatch.envFile, cwd: FD_ROOT, maxPercent: preflightOf(st.rsi).quotaMaxPercent })
    let rsi = null

    let domain = {
        name: st.name,
        evaluatorVersion: EVAL_VERSION,
        validateSpec,
        summarize: (spec) => `${spec.arms.join('+')}${spec.base ? ` ←${String(spec.base).slice(0, 6)}` : ''}`,
        carrierOf: (spec) => layerOfSpec(spec),
        envHash: () => envKey,
        operators,
        familyRank: { R: 0, A: 1, B: 1, E: 1, C: 2, D: 2, F: 3, G: 3 },
        carriers,
        //證據 = 樹上之 evidence(審計之可信度等)+ 成品之回測期旗標(raw.validation; 有算才有)
        score: (raw, node) => {
            let ev = { ...((node && node.evidence) || {}) }
            if (raw && raw.validation && raw.validation.flag) {
                ev.backtest = raw.validation.flag
            }
            return scoreOf(raw && raw.metrics, { limits: st.eval.limits, score: st.score, layer: node && node.spec ? layerOfSpec(node.spec) : null, evidence: ev, nPh: phaseCountOf(st.eval) })
        },
        fingerprint: (raw) => (raw && raw.selHash ? raw.selHash : null),
        gates: {
            //起點須為已執行之節點
            pre: (spec, { view }) => {
                if (!spec.base) {
                    return { ok: true }
                }
                let b = (view.nodes || []).find((n) => n.id === spec.base)
                if (!(b && b.status === 'executed')) {
                    //起點為別名者(節點存在且已執行, 但閘門之視圖不含別名; 規則 R-REC-45): 仍拒, 訊息明示其正本; 起點確實不存在或未執行者之訊息逐字不變
                    let canon = aliasIdMap().get(spec.base)
                    if (typeof canon === 'string' && canon && canon !== spec.base) {
                        return { ok: false, why: `起點 ${String(spec.base).slice(0, 8)} 為 ${canon.slice(0, 8)} 之別名(選集相同);請以 ${canon.slice(0, 8)} 為起點` }
                    }
                    return { ok: false, why: `起點 ${String(spec.base).slice(0, 8)} 不存在或未執行` }
                }
                //起點不得為被否決者(含回測期旗標 fail)
                let full = rsi ? rsi.store.getNode(spec.base) : null
                if (full && full.score && full.score.flags && full.score.flags.vetoed) {
                    return { ok: false, why: `起點 ${String(spec.base).slice(0, 8)} 已被否決` }
                }
                //起點不得為側別曝險且未放行者(規則 R-REC-48; 方向之提出時已拒, 此處攔升版前已入前緣等殘留者); 其餘之 why 逐字不變
                let ex = full ? exposureOfNode(full) : null
                if (ex && ex.blocked) {
                    return { ok: false, why: exposureWhyOf(spec.base, ex) }
                }
                //起點之形式須為〔機制〕(規則 R-REC-54; rsi.formGate 開啟者; 方向之提出時已拒, 此處攔已在前緣之殘留者); 判定次序在既有各項之後; 關閉者逐字不變
                if (formGate && full && !isMech(full)) {
                    return { ok: false, why: formWhyOf(spec.base, full) }
                }
                return { ok: true }
            },
        },
        reportColumns: [
            { header: '臂', of: (n) => (n.spec && n.spec.arms ? n.spec.arms.join('+') : '') },
            { header: '月均單', of: (n) => (n.raw && n.raw.metrics ? n.raw.metrics.op.monthlyOrders.mean.toFixed(0) : '') },
            { header: '最大持倉', of: (n) => (n.raw && n.raw.metrics ? String(n.raw.metrics.op.peakHold.max) : '') },
            { header: '虛無 p', of: (n) => (n.raw && n.raw.metrics && n.raw.metrics.null ? String(n.raw.metrics.null.p) : '') },
            { header: '可信度', of: (n) => (n.evidence && n.evidence.trust) || '' },
        ],
        evaluator: {
            mode: 'inProcess',
            createContext: async () => ({}),
            evaluate: async (spec, ctx, protocol) => {
                let nodeId = idOf(spec)
                //節點文件讀不成者於此拋錯(暫時性錯誤: 提案留在前緣): 任務之準備(taskFor)會先複製檔案至工作夾、並依節點文件取隨機對照之組別
                records.getNodeDoc(nodeId, { strict: true })
                let round = protocol && protocol.round ? protocol.round : peekRound(rsi.paths) - 1
                //混用之序號(agents.node.mix 設了才帶; 見 slotFor): 本節點於該輪之計畫內之位置
                let slot = slotFor(nodeId, round)
                let { raw } = await arsi.runNode({ nodeId, spec, round, task: taskFor(spec, round, { prepare: true, excludeRound: round, ...(protocol && protocol.add && typeof protocol.add.brief === 'string' && protocol.add.brief ? { addBrief: protocol.add.brief } : {}) }), ...(slot !== null ? { slot } : {}) })
                return raw
            },
        },
        hooks: {},
    }

    //taskFor, 節點任務(迴圈指派): 指定之臂、起點、參考(由專案指定: 起點、最佳節點、最近之做夢文件、臂看板)
    //directionOf, 節點規格所出自之做夢方向(臂之集合與起點皆相同者; 取最近一份做夢文件): { round, arms, base, doc, rationale, expect } 或 null
    //  臂之「集合」之鍵 armKeyOf(去重、排序; 單一實作在 src/arsi/records.mjs, 做夢範本之前次方向回顧同用): 方向之 arms 含重複者, 入前緣以去重後之臂(normArms), 節點之規格 arms 為集合 ⇒ 此處同樣去重才對得上(排程第 481 項之核實; R-EV-57: 原不去重 ⇒ 含重複臂之方向對不到來源方向, 驗證類被當作探索; 排程第 614 項 ③ X2: 範本之回顧列原另用不去重之鍵)
    //  主張鍵(規則 R-REC-24): 驗證類方向入前緣時所帶之鍵記於該文件之 harness.applied.proposals(與 guidance.directions 逐條對齊)之 claimKey;
    //  對應 = 臂之集合、起點、主張鍵三者皆相同(規格無 claim ⇔ 該方向入前緣時無鍵: 探索類、與本規則之前之文件)⇒ 同臂同起點而主張不同之驗證各對到自己之方向
    //  回傳另含 index(該方向於文件內之位置)與 claimKey(無則 null)
    let claimKeyAt = (d, k) => {
        let ap = d && d.harness && d.harness.applied && Array.isArray(d.harness.applied.proposals) ? d.harness.applied.proposals : []; return ap[k] && typeof ap[k].claimKey === 'string' ? ap[k].claimKey : null
    }
    //  baseUsedAt(規則 R-REC-45): 方向之起點為別名者, 迴圈改以其正本為起點入前緣, 實用之起點記於該文件之 harness.applied.proposals(與 guidance.directions 逐條對齊)之 baseUsed ⇒
    //    節點之規格之起點 = baseUsed 者與方向對應(方向自身之 base 照舊為做夢所寫之別名); 無此記錄者(未改掛)只依方向自身之 base, 與改前相同
    let baseUsedAt = (d, k) => {
        let ap = d && d.harness && d.harness.applied && Array.isArray(d.harness.applied.proposals) ? d.harness.applied.proposals : []; return ap[k] && typeof ap[k].baseUsed === 'string' && ap[k].baseUsed ? ap[k].baseUsed : null
    }
    //  envChanged(有才帶): 該文件套用時所記之評估環境之鍵與現行不同(方向內之數字為口徑變更前之值); 未記鍵之文件(本功能之前)無從判定, 不帶
    let directionOf = (spec) => {
        for (let d of records.listDreamDocs().slice().reverse()) {
            let dirs = (d.guidance && d.guidance.directions) || []
            let i = dirs.findIndex((x, k) => x && armKeyOf(x.arms) === armKeyOf(spec.arms) && ((x.base || null) === (spec.base || null) || (spec.base && baseUsedAt(d, k) === spec.base)) && claimKeyAt(d, k) === (spec.claim || null))
            if (i >= 0) {
                let hit = dirs[i]
                let ek = d.harness && d.harness.applied ? d.harness.applied.envKey : null
                //type: 任務類型(做夢於方向上指定; 省略或不在值域 = explore); claim: 驗證類之待驗主張
                return { round: d.round, arms: hit.arms, base: hit.base || null, doc: rel(records.paths.dreamMd(d.round)), rationale: String(hit.rationale || ''), expect: String(hit.expect || ''), type: TASK_TYPES.includes(hit.type) ? hit.type : 'explore', claim: typeof hit.claim === 'string' && hit.claim.trim() ? hit.claim.trim() : null, newFamily: hit.newFamily === true, index: i, claimKey: claimKeyAt(d, i), ...(typeof ek === 'string' && ek !== envKey ? { envChanged: true } : {}) }
            }
        }
        return null
    }

    //trialFor, 本節點於任務書條款之隨機對照(src/domain/briefTrials.mjs)內之組別: { id, variant } 或 null(該輪無試驗)
    //  重做者沿用其節點文件所記之組別; 首次派工者依該輪之計畫(rounds/rNNN/plan.json 之 items)分層交替指派; 讀不到計畫時依雜湊之奇偶
    //  nodeId: 呼叫端給之節點 id(重做: 樹上之 id —— 評估環境之鍵改變後與 idOf(spec) 不同); 未給 = idOf(spec)(首次派工)
    let trialFor = (spec, round, nodeId = null) => {
        let id = nodeId || idOf(spec)
        let old = records.getNodeDoc(id)
        if (old && old.task && old.task.trial && old.task.trial.id) {
            return old.task.trial
        }
        let tr = activeTrial(round)
        if (!tr) {
            return null
        }
        let variant = null
        try {
            let plan = readJson(path.join(st.rsi.root, 'rounds', roundName(round), 'plan.json'), null)
            let items = ((plan && plan.items) || []).filter((x) => x && x.id && x.spec).map((x) => {
                let d = directionOf(x.spec); return { id: x.id, type: d ? d.type : 'explore' }
            })
            if (items.some((x) => x.id === id)) {
                variant = assignTrial(tr.id, round, items).get(id) || null
            }
        }
        catch (err) {}
        return { id: tr.id, variant: variant || variantFallback(tr.id, id) }
    }

    //slotFor, 節點之混用之序號(agents.node.mix 設了才取; 未設 ⇒ null = 不給 runNode, 派工與節點文件與既有相同; README〈節點之混用〉)
    //  首次派工(rework 為 false): 本節點於該輪之計畫(rounds/rNNN/plan.json 之 items; 引擎於派工之前寫成, 其次序即派工之佇列之次序)內之位置 i(自 0 起)——
    //    與並行之完成先後無關(同 trialFor 之取法); 讀不到計畫或計畫不含本節點 ⇒ null(改用主條目; 記一列日誌)
    //  重做(rework 為 true): 沿用節點文件所記之 agent.slot(同一節點之重派用同一個序號); 未記者 ⇒ null
    let mixOn = !!(st.agents && st.agents.node && Array.isArray(st.agents.node.mix) && st.agents.node.mix.length > 0)
    let slotFor = (id, round, rework = false) => {
        if (!mixOn) {
            return null
        }
        if (rework) {
            let old = records.getNodeDoc(id)
            return old && old.agent && Number.isSafeInteger(old.agent.slot) && old.agent.slot >= 0 ? old.agent.slot : null
        }
        let plan = readJson(path.join(st.rsi.root, 'rounds', roundName(round), 'plan.json'), null)
        let ids = (plan && Array.isArray(plan.items) ? plan.items : []).filter((x) => x && typeof x.id === 'string' && x.id).map((x) => x.id)
        let i = ids.indexOf(id)
        if (i < 0) {
            log(`節點 ${String(id).slice(0, 8)} 之混用序號取不到(${roundName(round)} 之計畫讀不到或不含此節點);改用主條目`)
            return null
        }
        return i
    }

    //taskFor(spec, round, { prepare, nodeId }): 節點任務之內容; prepare = true(派工 / 重做時)另把參考節點之成品複製進節點之工作夾
    //  nodeId: 本節點之 id(工作夾、參考清單之「不含自己」、隨機對照之組別皆依之); 重做與驗證時由呼叫端給樹上之 id(評估環境之鍵改變後與 idOf(spec) 不同); 未給 = idOf(spec)(首次派工)
    //  excludeRound(2026-12-11; 輪內續跑): 較佳節點之參考不含該輪之節點(節點一完成即入樹 ⇒ 節點階段中同輪先完成者不作參考, 與改前「同輪之節點於節點階段不在樹上」相同); addBrief: 主控加派之額外提示文字(列於任務書)
    let taskFor = (spec, round = null, { prepare = false, nodeId = null, excludeRound = null, addBrief = null } = {}) => {
        let selfId = nodeId || idOf(spec)
        //格點: 修訂移除格點者為空物件(引擎之修訂不能刪鍵)⇒ 視同無
        let arms = spec.arms.map((id) => {
            let a = armById.get(id)
            return { id, layer: a.layer, layerName: `${a.layer} ${catalog.layers[a.layer] || ''}`, title: a.title, desc: a.desc || '', grid: a.grid && Object.keys(a.grid).length ? a.grid : null }
        })
        let refs = []
        let base = null
        //copies: 本任務複製進節點工作夾之檔 [來源, 目的](起點與參考成品之複本); 重做時由通用層於封存後經 task.prepare 補回
        let copies = []
        if (spec.base) {
            let bn = rsi.store.getNode(spec.base)
            let fpBasePick = path.join(st.records.workDir, spec.base, 'pick.mjs')
            let wd = path.join(st.records.workDir, selfId)
            fs.mkdirSync(wd, { recursive: true })
            if (fs.existsSync(fpBasePick)) {
                fs.copyFileSync(fpBasePick, path.join(wd, 'base_pick.mjs'))
                copies.push([fpBasePick, path.join(wd, 'base_pick.mjs')])
            }
            //arms: 起點成品之臂(任務書據以分出「本節點新加之臂」: 新加者皆屬取法 / 執行層時, 對照與判讀另有規定; 規則 R-REC-19)
            //inactiveArms: 起點之指派臂中交付版未作用者(任務書註明; 規則 R-REC-20)
            base = { nodeId: spec.base, arms: bn && bn.spec && Array.isArray(bn.spec.arms) ? bn.spec.arms.slice() : [], inactiveArms: bn && bn.spec && Array.isArray(bn.spec.arms) ? inactiveArmsOf(bn) : [], S: bn && bn.score ? bn.score.S : null, ladder: bn && bn.score ? bn.score.ladder : null, backtest: (bn && bn.score && bn.score.flags && bn.score.flags.backtest) || null, doc: rel(records.paths.nodeMd(spec.base)) }
            refs.push({ kind: 'node', nodeId: spec.base, path: rel(records.paths.nodeMd(spec.base)), why: '起點節點之節點文件(含審計意見)' })
        }
        let refCounts = refCountsOf(st.rsi) //refDreams(預設 2)、refTopNodes(預設 3): 正整數, 數字字串轉為數值(K4、K7)
        let dreams = records.listDreamDocs().slice(-refCounts.refDreams)
        for (let d of dreams.reverse()) {
            refs.push({ kind: 'dream', dream: d.round, path: rel(records.paths.dreamMd(d.round)), why: `做夢文件 ${roundName(d.round)}(審計、彙整與方向;**先讀開頭之「迴圈註記」(若有;與正文牴觸時以註記為準),再讀「整體研判」(若有)、「給下一輪之方向」與「避免」**)` })
        }
        //較佳節點: 不含自己(重做時)與起點; 不含被否決與不可信者; 已審(可信 / 部分可信)者優先於未審者, 同級依 S
        let rows = rsi.store.listIndex().filter((r) => r.status === 'executed' && r.id !== spec.base && r.id !== selfId && !(excludeRound !== null && r.round === excludeRound))
        //排序: 已審(可信 / 部分可信)→ 回測期之 S(評估期 = 回測期)
        let audited = (n) => (n.evidence && (n.evidence.trust === 'trusted' || n.evidence.trust === 'partial') ? 1 : 0)
        let excessOf = (n) => (n.raw && n.raw.metrics && n.raw.metrics.null ? n.raw.metrics.null.excess : -1e9)
        let worstOf = (n) => (n.raw && n.raw.metrics && n.raw.metrics.op ? n.raw.metrics.op.eqYr.min : null)
        //  同級內之次序依排序鍵(rankKeyOf; 規則 R-REC-40): 依鍵所選(含次序)與依 S 所選相同者, 參考之清單與其文字與改前逐字相同; 不同者改列依鍵所選, 文字註明排序鍵
        //  rsi.formGate 開啟者(規則 R-REC-54): 只取形式為〔機制〕者(無則不列參考節點, 同既有之「無可參考者」); 文字註明〔機制〕
        let cands = rows.map((r) => rsi.store.getNode(r.id)).filter((n) => n && n.score && !(n.score.flags && n.score.flags.vetoed) && !(n.evidence && n.evidence.trust === 'untrusted') && (!formGate || isMech(n)))
        let kvOf = (n) => (rankKeyOf(n) === null ? n.score.S : rankKeyOf(n))
        let topS = cands.slice().sort((a, b) => (audited(b) - audited(a)) || (b.score.S - a.score.S)).slice(0, refCounts.refTopNodes)
        let topK = cands.slice().sort((a, b) => (audited(b) - audited(a)) || (kvOf(b) - kvOf(a))).slice(0, refCounts.refTopNodes)
        let refByKey = topK.some((n, i) => n !== topS[i])
        let top = refByKey ? topK : topS
        //參考節點之成品: 派工時複製為節點工作夾內之 ref_<id 前 8 碼>.mjs(與起點之 base_pick.mjs 同作法), 任務書指向複本 —— 節點不必進他節點之工作夾找檔
        //  (例: 照方向複製指名之 pick 之節點曾被列「存取其他節點之工作夾」)
        let wdSelf = path.join(st.records.workDir, selfId)
        let refPickOf = (id) => {
            let src = path.join(st.records.workDir, id, 'pick.mjs')
            let dst = path.join(wdSelf, `ref_${id.slice(0, 8)}.mjs`)
            if (!fs.existsSync(src)) {
                return null
            }
            if (prepare) {
                try {
                    fs.mkdirSync(wdSelf, { recursive: true })
                    fs.copyFileSync(src, dst)
                    if (!copies.some((c) => c[1] === dst)) {
                        copies.push([src, dst])
                    }
                }
                catch (err) {
                    return null
                }
            }
            return fs.existsSync(dst) ? rel(dst) : null
        }
        let pickNote = (id) => {
            let p = refPickOf(id)
            return p ? `其挑選模組已複製到 \`${p}\`` : `其挑選模組在 ${rel(path.join(st.records.workDir, id, 'pick.mjs'))}`
        }
        for (let n of top) {
            let tr = n.evidence && n.evidence.trust ? (n.evidence.trust === 'trusted' ? '審計:可信' : '審計:部分可信') : '尚未審計, 僅供參考'
            let kNote = refByKey ? `、排序鍵 ${kvOf(n).toFixed(2)}(正本與各次重放之 S 之均${neutralDeltaOf(n.raw && n.raw.metrics) === null ? '' : ',以中性執行之 S 計'})` : ''
            //側別曝險者照列為參考並註明(規則 R-REC-48; 參考不是起點); 未命中者逐字不變
            let ex = exposureOfNode(n)
            let xNote = ex.hit ? (ex.released ? ';側別曝險(已放行)' : ';側別曝險(不作為起點)') : ''
            let mk = formGate ? '〔機制〕' : ''
            refs.push({ kind: 'node', nodeId: n.id, path: rel(records.paths.nodeMd(n.id)), why: `${refByKey ? `目前排序鍵較高之${mk}節點(依排序鍵選取,不依單抽之 S;` : `目前回測期 S 較高之${mk}節點(`}臂 ${n.spec.arms.join('+')};**回測期 S ${n.score.S}**${kNote}、最差相位 ${worstOf(n) === null ? '—' : worstOf(n).toFixed(1)}、對隨機挑之超額 ${excessOf(n) > -1e8 ? excessOf(n).toFixed(1) : '—'};${tr}${xNote};${pickNote(n.id)})` })
        }
        if (fs.existsSync(path.join(st.rsi.root, 'ARMS_BOARD.md'))) {
            refs.push({ kind: 'file', path: rel(path.join(st.rsi.root, 'ARMS_BOARD.md')), why: '臂看板(各臂已有之節點與最佳 S)' })
        }
        //來源方向: 本節點若出自做夢之方向(臂之集合與起點皆相同; 取最近一份), 把該方向之依據與預期全文交給節點 —— 方向內常有具體之實作要求與判定方式, 只給做夢文件之路徑時易被略過
        let direction = directionOf(spec)
        //來源方向指名之節點(不含起點、自己與已列為參考者): 列入參考並複製其成品
        for (let id of dirNodeIds(direction)) {
            if (id === spec.base || id === selfId || refs.some((r) => r.nodeId === id)) {
                continue
            }
            let dn = rsi.store.getNode(id)
            refs.push({ kind: 'node', nodeId: id, path: rel(records.paths.nodeMd(id)), why: `來源方向指名之節點(臂 ${dn && dn.spec ? dn.spec.arms.join('+') : '—'};回測期 S ${dn && dn.score ? dn.score.S : '—'};${pickNote(id)})` })
        }
        //任務類型: 出自做夢方向者依該方向之 type; 其餘(載體、算子所生)為探索
        let type = direction ? direction.type : 'explore'
        let claim = type === 'verify' && direction ? direction.claim : null
        let t = { goal: `${type === 'verify' ? '〔驗證〕' : '〔探索〕'}以臂 ${spec.arms.join(' + ')} 為主軸${spec.base ? `, 於起點節點 ${String(spec.base).slice(0, 8)} 之成品上` : ', 從零'}寫出自適應挑選策略之挑選模組, 驗證並交付`, type, claim, arms, base, refs, direction, toolbox: toolboxInfo(), trial: trialFor(spec, round, selfId), ...(typeof addBrief === 'string' && addBrief ? { addBrief } : {}) }
        //重做時通用層會先把工作夾內之檔移入 attempt{n} 夾、之後才寫任務書 ⇒ 給 prepare()(不可列舉, 不入紀錄), 由通用層於封存後呼叫, 把起點與參考成品之複本補回
        if (prepare && copies.length) {
            Object.defineProperty(t, 'prepare', {
                enumerable: false,
                value: () => {
                    for (let [src, dst] of copies) {
                        if (fs.existsSync(src)) {
                            fs.mkdirSync(path.dirname(dst), { recursive: true })
                            fs.copyFileSync(src, dst)
                        }
                    }
                },
            })
        }
        return t
    }

    //writeCatalogFile, 供 agent 閱讀之生效目錄(arms/catalog.json; 任務書與共用工具皆指向它): 隨看板重產; 主控審定後(tools/armDecide.mjs)以審定後之目錄另寫一次
    //  cat 預設為本程序組裝時之生效目錄; 去掉出處(origin; 在提案帳)與空之格點, 各臂之鍵序同基底(引擎新增之臂另有鍵序); 內容不變則不寫 ⇒ 回 { written, nArms, nExt, nSelectable, file }
    let ARM_HEAD = ['id', 'n', 'layer', 'title', 'desc', 'status', 'selectable']
    let writeCatalogFile = (cat = catalog) => {
        let ext = rsi.governance.extensions()
        let nExt = ext.layers.length + ext.arms.length
        let arms = cat.arms.map((x) => {
            let a = {}
            for (let k of [...ARM_HEAD.filter((k) => k in x), ...Object.keys(x).filter((k) => !ARM_HEAD.includes(k) && k !== 'origin')]) {
                a[k] = x[k]
            }
            if (a.grid && !Object.keys(a.grid).length) {
                delete a.grid
            }
            return a
        })
        let out = { ...cat, note: `${baseCatalog.note || ''}${nExt ? `;另有擴充 ${nExt} 筆(本專案之 rsi 所提、主控審定; 見 ${rel(rsi.paths.govProposalsMd)})` : ''}`, layers: cat.layers, arms }
        let text = JSON.stringify(out, null, 1)
        let old = null
        try {
            old = fs.readFileSync(fpCatalogOut, 'utf8')
        }
        catch (err) {}
        if (old !== text) {
            fs.mkdirSync(path.dirname(fpCatalogOut), { recursive: true })
            writeFileAtomic(fpCatalogOut, text)
        }
        return { written: old !== text, nArms: arms.length, nExt, nSelectable: arms.filter((a) => a.selectable === true).length, file: rel(fpCatalogOut) }
    }

    //contentPMax, 「有內容」之 p 之門檻 = 階梯 1 之虛無 p(未給為 0.05; 搜尋地圖之「有內容」與看板之「活躍度定義不一致」同一個值)
    //  取值經 evalScoreOf(與評估器之 scoreOf、設定之預檢、任務書同一函數; 排程第 606 項: 數字字串轉為數值; 組裝時之預檢已確認其有效);
    //  nullP 為 0 者取 0(排程第 612 項 ①; R-EV-57: 同一個鍵於 scoreOf 與此處之解讀相同; 原: `|| 0.05` 使 0 取 0.05, 搜尋地圖標「有內容」者較 scoreOf 之階梯 1 寬)
    let contentPMax = () => evalScoreOf(st.score, 'score').ladder1.nullP
    //contentTimeP, 時間誤差之 p 之上限(settings.score.ladder1.timeP; 選配; 未給 = undefined ⇒ 不納入判定, 只標示; 與 scoreOf 同一個值; 規則 R-EV-64)
    let contentTimeP = () => evalScoreOf(st.score, 'score').ladder1.timeP
    //timeClause, 說明文字用: 給了 timeP 者多一句, 未給者為空字串
    let timeClause = () => (contentTimeP() === undefined ? '' : `、時間誤差之 p ≤ ${contentTimeP()}`)
    //timeMarksNode, 時間誤差之標示(模組層之 timeMarksOf); timeCellOf, 組成對照之時間誤差之 p(無其值者 —)
    let timeMarksNode = (n) => timeMarksOf(n, contentPMax(), contentTimeP(), timeMaxOf(st.score))
    let timeCellOf = (c) => pTextOf(timePOf(c))
    //hasContentNode, 「有內容」(模組層之 hasContentOf; 搜尋地圖、並列、主鍵、補位之底共用; 規則 R-REC-49 ⑤)
    let hasContentNode = (n) => hasContentOf(n, contentPMax(), contentTimeP())
    //actSplitOf, 「活躍度定義不一致」(規則 R-REC-38): 有近期活躍度版之值、且其條件與內建之組成對照之現行條件一過一不過者回 compSplitOf 之結果, 否則 null;
    //  擴充診斷自述 notContent 者不標(其組成對照本即不計為挑選內容; 規則 R-REC-22)
    let actSplitOf = (n) => {
        let m = n.raw && n.raw.metrics
        let s = compSplitOf(m, contentPMax())
        return s.split && extSurfaceOf(m).notContent.length === 0 ? s : null
    }

    //writeBoard, 臂看板(rsi/ARMS_BOARD.md): 各可選臂之節點數、最佳 S、階梯、可信度; 未試之臂; 另重寫供 agent 閱讀之生效目錄(arms/catalog.json)
    //  回 { nNodes, untried }; 看板寫不成者只記錄、不拋, 回傳另帶 boardFailed: true(以重產看板為工作之入口據此以離開碼 1 結束)
    //  boardFailed, 最近一次之看板寫入是否失敗(isBoardFailed; 供於工作之內重產看板而不回傳其結果之入口 —— 補算旗標、重跑 —— 於結果寫入並印出後設離開碼)
    let boardFailed = false
    //storeFailed, 最近一次之全樹重跑(reverifyAll)末步之共同儲存區是否重產失敗(isStoreFailed; 其回傳為各節點之結果, 不帶此事)
    let storeFailed = false
    let writeBoard = () => {
        let nodes = rsi.store.listIndex().filter((r) => r.status === 'executed').map((r) => rsi.store.getNode(r.id)).filter(Boolean)
        let L = []
        L.push('# 臂看板(自動產生;每輪末更新)')
        L.push('')
        L.push(`樹上已執行節點 ${nodes.length} 個;階梯分佈 ${JSON.stringify(nodes.reduce((o, n) => {
            let k = n.score ? n.score.ladder : '?'; o[k] = (o[k] || 0) + 1; return o
        }, {}))}。臂之機制說明見 \`arms/catalog.json\`。`)
        L.push('')
        let vetoedOf = (n) => !!(n.score && n.score.flags && n.score.flags.vetoed)
        //排序鍵(規則 R-REC-40; rankKeyOf): 節點一覽之次序與各可選臂之「回測期最佳 S」之選取 —— 依鍵之結果與依 S 之結果相同者(含樹上無重放之值且無中性執行之差者)該處與改前逐字相同;
        //  不同者改用依鍵之結果、S 照列並註明排序鍵, 表前另列「排序鍵」一段(keyNoteAt 處)
        let kvOf = (n) => (rankKeyOf(n) === null ? (n.score ? n.score.S : -1e9) : rankKeyOf(n))
        let rank = (n) => [vetoedOf(n) ? 1 : 0, -(n.score ? n.score.S : -1e9)]
        //rsi.rankBy = content(規則 R-REC-49): 節點一覽之次序與各可選臂之「回測期最佳 S」之選取改以挑選內容為主鍵(無其值者在後)、排序鍵為次鍵; 未設定者與改前逐字相同
        let byC = rankBy === 'content'
        let rankK = byC ? (n) => [vetoedOf(n) ? 1 : 0, contentValOf(n) === null ? 1 : 0, -(contentValOf(n) === null ? 0 : contentValOf(n)), -kvOf(n)] : (n) => [vetoedOf(n) ? 1 : 0, -kvOf(n)]
        let sortBy = (rk) => nodes.slice().sort((a, b) => {
            let ra = rk(a); let rb = rk(b); return ra.reduce((d, x, i) => d || (x - rb[i]), 0)
        })
        let sortedS = sortBy(rank)
        let sortedK = sortBy(rankK)
        let byKey = sortedK.some((n, i) => n !== sortedS[i])
        let armHit = false
        let keyNoteOf = (n) => (byKey && n.score && rankKeyOf(n) !== null && Math.round(rankKeyOf(n) * 100) !== Math.round(n.score.S * 100) ? `(排序鍵 ${rankKeyOf(n).toFixed(2)})` : '')
        if (byC) {
            keyNoteOf = (n) => (byKey && contentValOf(n) !== null ? `(內容 ${contentValOf(n).toFixed(1)})` : '')
        }
        let descOf = (n) => {
            let h = readJson(path.join(st.records.workDir, n.id, 'harness_full.json'))
            return h && h.pickMeta && h.pickMeta.desc ? strOneline(String(h.pickMeta.desc), 160) : ''
        }
        let pBt = `${st.periods.backtest.start.slice(0, 10)} ~ ${st.periods.backtest.end.slice(0, 10)}`
        L.push(byKey ? (byC ? '## 節點一覽(未被否決者在前;其內依挑選內容由高至低 —— 見表前之「主鍵」一段)' : '## 節點一覽(未被否決者在前;其內依排序鍵由高至低 —— 見表前之「排序鍵」一段)') : '## 節點一覽(未被否決者在前;其內依回測期之 S 由高至低)')
        L.push('')
        L.push(`**全部數字皆為回測期(${pBt})之評估結果**(策略庫沒見過之期間;每個決策只憑決策棒以前之資訊)。目標:S 更高且各相位皆為正。S = 0.7 × 等效年化之${phT('相位', nodes)}平均 + 0.3 × 最差相位;階梯 0 ~ 3 見任務書之判準。`)
        L.push('')
        L.push('不同選集大小與持倉上限之 S 不能直接比(虛無均隨之變動);判斷挑法有沒有內容請看**超額**(等效年化之' + phT('相位', nodes) + '平均 − 同劑量虛無均 = 比同樣條件之隨機挑好多少)與 z。虛無 p 於 ' + `${nullDrawsOf(st.eval)} 抽之下限為 ${nullFloorText(nullDrawsOf(st.eval))}。`)
        L.push('')
        //全體隨機之基準(規則 R-REC-36): 取判讀所用之同一份設定(settings.score.sideFlow 與內建值之合併), 不寫死某一策略庫之實測值
        let sfBase = sideFlowCfgOf(st.score && st.score.sideFlow).baseShort
        L.push('「同訊號量超額」= 與訊號量相當之隨機選集比;「同活躍度超額」= 與活躍度分層相同之隨機選集比(兩者皆於選集之每隻訊號數偏離全體隨機逾 10% 時才有,「—」表示訊號量與全體隨機相當)。「下單之做空比例」= 做空單 ÷ 全部下單(訓練期之診斷 / 回測期;全體隨機約 ' + `${sfBase.train} / ${sfBase.backtest}` + '):席次之做多比例正常而兩期皆遠高(或遠低)於隨機者,下單流量偏在一側 —— 是兩側活躍度不對稱所致之組成,不是挑選內容。「換種子與同分次序之 S」= 迴圈同時換亂數種子與同分次序(ctx.meta.tie、同一進場棒之訊號先後)重放之 S:含隨機抽取或主鍵大量同分之成品其結果隨之波動,與主分數相差很大者主分數不可靠;「—」= 第一次重放之選集與 S 皆與主分數相同,不依賴兩者。其右一欄 = 正本與各次重放之平均(S;組成對照之超額 / 近期活躍度之組成對照之超額):**判定量會隨抽取而變之成品,以這個平均判內容,不以單抽**。')
        L.push('')
        L.push('**「組成對照」= 同側同活躍度虛無**:把選集之每一隻換成同方向、活躍度名次相鄰之隨機一隻。「可重現」= 該隨機替換之等效年化 ÷ 成品之等效年化:接近 100% 表示成品之績效來自「方向 × 活躍度」之組成,不是挑中了哪幾隻(0% = 組成是逆風)。**「幾何對照」**再匹配該側內之止盈 / 止損三等分(只供判讀、不入階梯)。**有無挑選內容,先以這兩欄之超額與 p 初判**;p 只含「換一批隨機策略」之起伏,不含「換一段期間」之起伏,故另看**「時間誤差之 p」**(定義見合約 §5):' + `前者已過而後者 > ${timeMaxOf(st.score)} 者標「時間誤差未過」(尚未排除期間運氣;週數少時只代表分辨不出)、無其值者標「無時間誤差之值」(升版前之評估,或週數不足而無從估計)。` + '標「*」者其每隻訊號數與做多比例皆與全體隨機相近(組成對照不入階梯 1)。')
        L.push('')
        //擴充診斷自帶之看板值(規則 R-REC-21): 各診斷於回傳物件帶 board / boardLabel 者列於「擴充診斷之看板值」一欄(「診斷名 值」; 多個以分號相隔); 欄名之意義列於表前
        let extCellsOf = (n) => extSurfaceOf(n.raw && n.raw.metrics).cells
        let extLabels = new Map()
        for (let n of nodes) {
            for (let c of extCellsOf(n)) {
                extLabels.set(c.name, c.label)
            }
        }
        if (extLabels.size) {
            L.push(`「擴充診斷之看板值」= 共用工具區之擴充診斷(\`metrics/\`)自帶之摘要值,格式「診斷名 值」:${Array.from(extLabels.entries()).map(([k, v]) => `\`${k}\` = ${v}`).join(';')}。「—」= 該節點之完整評估早於該診斷(或該診斷未帶看板值);判讀方式見各診斷之檔頭。`)
            L.push('')
        }
        //擴充診斷自述「組成對照不是挑選內容之量」者(規則 R-REC-22): 組成對照一欄標「※」, 理由列於表前
        let ncOf = (n) => extSurfaceOf(n.raw && n.raw.metrics).notContent
        let ncRows = nodes.filter((n) => ncOf(n).length)
        if (ncRows.length) {
            L.push(`組成對照一欄標「※」者:擴充診斷自述其**組成對照不是挑選內容之量**(搜尋地圖不計入「有內容」與量尺之「挑選內容」;該診斷之數值見「擴充診斷之看板值」)—— ${ncRows.map((n) => `\`${n.id.slice(0, 8)}\`(${ncOf(n).map((x) => `${x.name}: ${x.text}`).join(';')})`).join(';')}。`)
            L.push('')
        }
        //內建之組成對照與近期活躍度版一過一不過者(規則 R-REC-38): 組成對照一欄標「活躍度定義不一致」, 兩版之判定列於表前; 無此類節點者不列(樹上皆無該診斷之值者看板逐字不變)
        let spRows = nodes.filter((n) => actSplitOf(n))
        if (spRows.length) {
            L.push(`組成對照一欄標「活躍度定義不一致」者:內建之組成對照(累計活躍度)與近期活躍度版(擴充診斷 \`nullRecentAct\` 之 \`side\`;門檻同為超額 > 0、p ≤ ${contentPMax()})**一過一不過**(搜尋地圖不計入「有內容」與量尺)—— ${spRows.map((n) => {
                let s = actSplitOf(n); return `\`${n.id.slice(0, 8)}\`(內建版${s.builtin ? '過' : '不過'}、近期活躍度版${s.recentOk ? '過' : '不過'}:近期版之超額 ${s.recent.excess.toFixed(1)} / p ${s.recent.p})`
            }).join(';')}。`)
            L.push('')
        }
        //各擴充診斷之看板值之多抽之均(規則 R-REC-42): 重放帶其值之節點, 於「正本與重放之均」一欄之末並列; 樹上無此類節點者看板逐字不變(表前不列說明、表頭不變)
        let xmOf = (n) => extBoardMeansOf(n.raw && n.raw.metrics, n.raw && n.raw.replays)
        let anyXm = nodes.some((n) => xmOf(n).length > 0)
        if (anyXm) {
            L.push('「正本與重放之均」一欄之末另列**各擴充診斷之看板值之多抽之均**(迴圈之重放一併載入擴充診斷者;格式「診斷名 值」,依看板值之數字逐位取均;未標抽數者 = 正本與各次重放皆有其值,標「(n 抽)」者只 n 抽有值;各次之值見 `harness_seed*.json` 與節點文件之迴圈判讀):**判定量會隨抽取而變之診斷,以這個均判讀,不以單抽**。')
            L.push('')
        }
        //迴圈檢查之兩條機械提示(規則 R-REC-43、R-REC-44; 樹之 raw.issues 與節點文件之迴圈檢查同一份): 「S」一欄標「單峰交付」、「臂」一欄標「選集與他節點相同」, 表前各列一段(節點與提示之內容); 樹上皆無者看板逐字不變
        //  看板是節點讀得到之檔 ⇒ 段落只定性描述, 不列門檻之值(規則 R-REC-43 ⑥)
        let hintOf = (n, head) => (n.raw && Array.isArray(n.raw.issues) ? n.raw.issues : []).find((s) => String(s).startsWith(head)) || null
        let peakRows = nodes.filter((n) => hintOf(n, PEAK_HEAD))
        if (peakRows.length) {
            L.push(`「S」一欄標「單峰交付」者:迴圈檢查列「提示(單峰交付)」之節點 —— 交付版之 S 為多次完整評估中之孤立高點(只提示、不否決;以鄰點與多抽之重放判其是否偶然):${peakRows.map((n) => `\`${n.id.slice(0, 8)}\`(${evalHintBody(hintOf(n, PEAK_HEAD))})`).join(';')}。`)
            L.push('')
        }
        let twinRows = nodes.filter((n) => hintOf(n, TWIN_HEAD))
        if (twinRows.length) {
            L.push(`「臂」一欄標「選集與他節點相同」者:迴圈檢查列「提示(選集與他節點相同)」之節點 —— 交付版之選集與他節點之某次完整評估逐位相同(臂組合不同者:多出之臂於評估期間未作用;臂組合相同者:兩者為同一成品,不作互相獨立之佐證;只提示、不否決,「含此臂之節點」與「回測期最佳 S」之計法不變):${twinRows.map((n) => `\`${n.id.slice(0, 8)}\`(${evalHintBody(hintOf(n, TWIN_HEAD))})`).join(';')}。`)
            L.push('')
        }
        //側別曝險(規則 R-REC-48): 「S」一欄標「曝險」(主控已放行者「曝險(已放行)」), 表前列一段(節點與定性之理由; 看板是節點讀得到之檔 ⇒ 不列門檻之值); 樹上皆無者看板逐字不變
        let expoRows = nodes.filter((n) => exposureOfNode(n).hit)
        let expoMark = (n) => {
            let e = exposureOfNode(n); return e.hit ? (e.released ? ' 曝險(已放行)' : ' 曝險') : ''
        }
        if (expoRows.length) {
            L.push(`「S」一欄標「曝險」者:**側別曝險**之成品 —— 交付版之優勢可能來自側別之曝險(評估期之行情方向經由選集之側別寫進模組),不是挑選內容;迴圈不以之為補位之底與方向之起點(標「曝險(已放行)」者主控已逐案放行;只標示、不否決,S 與階梯照列):${expoRows.map((n) => `\`${n.id.slice(0, 8)}\`(${exposureOfNode(n).why}${exposureOfNode(n).released ? ';已放行' : ''})`).join(';')}。`)
            L.push('')
        }
        //量尺之並列(規則 R-REC-49): 挑選內容最高且可信者與排序鍵最高且可信者不同、或後者為側別曝險時才列(否則看板逐字不變)
        //  rsi.formGate 開啟者(規則 R-REC-54): 恆列 —— 量尺只計〔機制〕, 〔線索〕與未歸類者另列其最高(供趨勢參考); 並說明「形式」一欄
        let gd = gaugeDualOf(nodes)
        if (formGate) {
            let gf = gaugeFormText(nodes)
            L.push(`**量尺(並列;只計〔機制〕)**:${gf.main};**〔線索〕之最高(供趨勢參考;〔線索〕與未歸類者)**:${gf.clue} —— 判進度只看〔機制〕(設定 \`rsi.formGate\`);〔線索〕之高低只看出趨勢,不是進度。「形式」一欄 = 做夢之審計所定(或主控補記)之成品之形式:〔機制〕= 逐策略之入選條件,〔線索〕= 依名次、分位、席數或庫比例入選,未歸類 = 尚未判定(不計為〔機制〕)。`)
            L.push('')
        }
        else if (gd.show) {
            L.push(`**量尺(並列)**:${gaugeDualText(gd)} —— 兩者不同時,排序鍵之高低可能只是組成之水準或側別之曝險;判進度以挑選內容為準(同搜尋地圖之量尺)。`)
            L.push('')
        }
        //成員穩健性(規則 R-REC-51): 樹上有任一現行之讀數(raw.member 所記之選集指紋 = 正本)者才加一欄與表前一段(看板是節點讀得到之檔 ⇒ 不列門檻之值); 無者表頭與各列逐字不變
        let anyMember = nodes.some((n) => memberRowOfTree(n) !== null)
        let memberCellOf = (n) => {
            let r = memberRowOfTree(n)
            let f2 = (x) => (typeof x === 'number' ? x.toFixed(2) : '—')
            return r ? `${r.applicable ? `${f2(r.retention.median)} / ${f2(r.retention.min)}` : '不適用'};${r.nNeg} / ${r.K}` : '—'
        }
        if (anyMember) {
            L.push('「成員穩健性」一欄 = 迴圈以隨機半庫(數種切法 × 兩半;評估器之 `--member`)重跑合格之成品之讀數(佐證,不入 S、階梯與排序):**內容保持率**之中位 / 最小(各半庫之挑選內容 ÷ 全庫之挑選內容;選集極活躍者用近期活躍度版,同搜尋地圖;「不適用」= 全庫之挑選內容 ≤ 0 或無值),其後為相位平均為負之半庫數 / 半庫數;命中者迴圈檢查列「提示(成員依賴)」(只提示、不否決);「—」= 尚無現行之讀數(不合格、未算,或正本重算後尚未重算)。各半之值見節點文件之迴圈判讀與共同儲存區之 `member` 欄。')
            L.push('')
        }
        let keyNoteAt = L.length
        //各表經 mdTable 逐格轉換(成品之自述、擴充診斷之看板值、臂之名稱等為外來文字, 可含豎線與換行; 規則 R-REC-56); 選用之欄以 [] 或 [值] 併入, 欄名與各列同一個條件
        let heads = [
            '節點', '臂', '起點', 'S', '最差相位', `${phT('相位', nodes)}平均`, '階梯', '否決', '虛無均', '超額', 'z', '虛無 p',
            '同訊號量超額 / p', '同活躍度超額 / p', '組成對照之超額 / p / 時間誤差之 p / 可重現', '幾何對照之超額 / p', '換種子與同分次序之 S',
            `正本與重放之 S 之均;超額之均(組成對照 / 近期活躍度版)${anyXm ? ';擴充診斷之看板值之均' : ''}`, '擴充診斷之看板值',
            ...(anyMember ? ['成員穩健性(保持率 中位 / 最小;負之半庫 / 半庫數)'] : []),
            '每隻訊號數', '做多比例', '下單之做空比例(訓練期 / 回測期)', '月均單', '最大持倉', '選集大小', '可信度',
            ...(formGate ? ['形式'] : []),
            '輪', '成品之機制(自述)',
        ]
        //正本與各次重放之平均(規則 R-EV-24): S、組成對照之超額、近期活躍度之組成對照之超額; 無重放(結果不依賴種子與同分次序)者即正本
        let avgOf = (n) => {
            let m = n.raw && n.raw.metrics
            let rp = n.raw && Array.isArray(n.raw.replays) ? n.raw.replays : []
            if (!m || !n.score || rp.length === 0) {
                return '—'
            }
            let mean = (xs) => {
                let v = xs.filter((x) => typeof x === 'number'); return v.length ? (v.reduce((a, b) => a + b, 0) / v.length).toFixed(1) : '—'
            }
            //各擴充診斷之看板值之多抽之均(規則 R-REC-42; 重放帶其值者才有)
            let xm = xmOf(n).map((x) => `${x.name} ${x.value}${x.n < 1 + rp.length ? `(${x.n} 抽)` : ''}`).join('、')
            let r0 = recentExcessOf(m)
            return `${mean([n.score.S, ...rp.map((x) => x.S)])};${mean([m.nullSideAct ? m.nullSideAct.excess : null, ...rp.map((x) => x.comp)])} / ${mean([r0, ...rp.map((x) => x.recent)])}${xm ? `;${xm}` : ''}`
        }
        let sorted = byKey ? sortedK : sortedS
        let f1 = (x) => (typeof x === 'number' ? x.toFixed(1) : '')
        L.push(mdTable(heads, sorted.map((n) => {
            let m = n.raw && n.raw.metrics
            let nu = m && m.null
            let sd = n.raw && Array.isArray(n.raw.seedS) && n.raw.seedS.length ? n.raw.seedS.map((v) => f1(v)).join(' / ') : '—'
            return [
                `\`${n.id}\``,
                `${armsLabel(n)}${hintOf(n, TWIN_HEAD) ? ' 選集與他節點相同' : ''}`,
                n.spec.base ? String(n.spec.base).slice(0, 8) : '無',
                `**${n.score ? n.score.S : ''}**${keyNoteOf(n)}${hintOf(n, PEAK_HEAD) ? ' 單峰交付' : ''}${expoMark(n)}`,
                m ? f1(m.op.eqYr.min) : '',
                m ? f1(m.op.eqYr.mean) : '',
                n.score ? n.score.ladder : '',
                vetoedOf(n) ? '是' : '否',
                nu ? f1(nu.mean) : '',
                nu ? f1(nu.excess) : '',
                nu ? f1(nu.z) : '',
                nu ? nu.p : '',
                m && m.nullVol ? `${f1(m.nullVol.excess)} / ${m.nullVol.p}` : '—',
                m && m.nullAct ? `${f1(m.nullAct.excess)} / ${m.nullAct.p}` : '—',
                `${m && m.nullSideAct ? `${f1(m.nullSideAct.excess)} / ${m.nullSideAct.p} / ${timeCellOf(m.nullSideAct)} / ${typeof m.nullSideAct.share === 'number' ? `${Math.round(m.nullSideAct.share * 100)}%` : '—'}${m.nullSideAct.triggered === false ? ' *' : ''}${ncOf(n).length ? ' ※' : ''}` : '—'}${actSplitOf(n) ? ' 活躍度定義不一致' : ''}${timeMarksNode(n).map((s) => ` ${s}`).join('')}`,
                m && m.nullSideGeo ? `${f1(m.nullSideGeo.excess)} / ${m.nullSideGeo.p}` : '—',
                sd,
                avgOf(n),
                extCellsOf(n).map((c) => `${c.name} ${c.value}`).join(';') || '—',
                ...(anyMember ? [memberCellOf(n)] : []),
                m && m.sel && typeof m.sel.sigPerPick === 'number' ? m.sel.sigPerPick.toFixed(2) : '',
                m && m.sel && typeof m.sel.longRatio === 'number' ? m.sel.longRatio.toFixed(2) : '',
                n.raw && n.raw.train && typeof n.raw.train.shortShare === 'number' && shortShareOf(m) !== null ? `${n.raw.train.shortShare.toFixed(2)} / ${shortShareOf(m).toFixed(2)}` : '—',
                m ? m.op.monthlyOrders.mean.toFixed(0) : '',
                m ? m.op.peakHold.max : '',
                m && m.sel ? f1(m.sel.sizeMean) : '',
                (n.evidence && n.evidence.trust) || '未審',
                ...(formGate ? [formLabelOf(formOf(n))] : []),
                roundName(n.round),
                descOf(n),
            ]
        })))
        L.push('')
        L.push('## 各可選臂')
        L.push('')
        //「含此臂之節點」= 指派到此臂者(已試); 「其中交付版未作用」= 試過後於交付版關閉或未實現者; **最佳 S / 最佳超額只計此臂於交付版作用中之節點**(規則 R-REC-20):
        //  未作用之節點其分數是其餘各臂之成績, 不是此臂之成績
        let armNoteAt = L.length
        L.push('「含此臂之節點」= 指派到此臂之節點(已試);「其中交付版未作用」= 試過後於交付版關閉、或交付版未實現此臂者(節點一覽之「臂」欄標「未作用」)。**最佳 S 與最佳超額只計此臂於交付版作用中之節點** —— 未作用者之分數是其餘各臂之成績。臂之定義經修訂後,原節點依新定義不屬該臂者(節點一覽標「依修訂後之定義不屬此臂」)不算試過:該臂若無其他節點,列於表末之「未試之可選臂」。')
        L.push('')
        let untried = []
        L.push(mdTable(['臂', '層', '名稱', '含此臂之節點', '其中交付版未作用', '回測期最佳 S', '回測期最佳超額'], selectable.map((a) => {
            let ns = nodes.filter((n) => n.spec.arms.includes(a.id))
            if (!ns.some((n) => triedArmsOf(n).includes(a.id))) {
                untried.push(a.id)
            }
            let act = ns.filter((n) => !inactiveArmsOf(n).includes(a.id))
            let ex = act.map((n) => (n.raw && n.raw.metrics && n.raw.metrics.null ? n.raw.metrics.null.excess : null)).filter((v) => typeof v === 'number')
            let ss = act.filter((n) => n.score && !vetoedOf(n)).map((n) => n.score.S)
            //最佳 = 排序鍵最高者(規則 R-REC-40; 同鍵者取先者): 其 S 與 S 之最大值相同者照列最大值(與改前逐字相同), 不同者列其 S 並註明排序鍵
            let kb = act.filter((n) => n.score && !vetoedOf(n)).reduce((b, n) => (b === null || kvOf(n) > kvOf(b) ? n : b), null)
            if (byC) {
                kb = act.filter((n) => n.score && !vetoedOf(n)).reduce((b, n) => (b === null || byContent(kvOf)(n, b) < 0 ? n : b), null)
            }
            let kbHit = !!kb && ss.length > 0 && kb.score.S !== Math.max(...ss)
            armHit = armHit || kbHit
            let kbNote = (n) => (byC ? `(依挑選內容;${contentValOf(n) === null ? `${noValueWhy(n)},排序鍵 ${kvOf(n).toFixed(1)}` : `內容 ${contentValOf(n).toFixed(1)}`})` : `(依排序鍵;排序鍵 ${kvOf(n).toFixed(1)})`)
            //rsi.formGate 開啟者(規則 R-REC-54): 次序不變, 於最佳 S 之後註明該成品之形式(kb: 依鍵之最佳; 未因鍵改選者其 S 即最大值)
            let kbForm = formGate && ss.length && kb ? ` ${formLabelOf(formOf(kb))}` : ''
            return [
                a.id,
                a.layer,
                a.title,
                ns.length,
                ns.length - act.length || '—',
                `${ss.length ? (kbHit ? `${kb.score.S.toFixed(1)}${kbNote(kb)}` : Math.max(...ss).toFixed(1)) : '—'}${kbForm}`,
                ex.length ? Math.max(...ex).toFixed(1) : '—',
            ]
        })))
        L.push('')
        L.push(`未試之可選臂(${untried.length}):${untried.join('、') || '無'}`)
        L.push('')
        //排序鍵之說明(規則 R-REC-40): 只在節點一覽之次序或某臂之「回測期最佳 S」因排序鍵而改變時列出(否則看板與改前逐字相同)
        if (armHit) {
            L[armNoteAt] += byC ? '「回測期最佳 S」標「依挑選內容」者:此臂之 S 最高者與主鍵(挑選內容,次依排序鍵)最高者不同,列後者之 S 與其挑選內容(見節點一覽之表前之「主鍵」一段)。' : '「回測期最佳 S」標「依排序鍵」者:此臂之 S 最高者與排序鍵最高者不同,列排序鍵最高者之 S 與其排序鍵(見節點一覽之表前之「排序鍵」一段)。'
        }
        //rsi.rankBy = content(規則 R-REC-49): 「主鍵」一段取代「排序鍵」一段(同一個出現條件)
        if (byC && (byKey || armHit)) {
            L.splice(keyNoteAt, 0, `**主鍵 = 挑選內容**(設定 \`rsi.rankBy\` = \`content\`;${byKey ? '節點一覽之次序' : ''}${byKey && armHit ? '、' : ''}${armHit ? '各可選臂之「回測期最佳 S」' : ''}依此;搜尋地圖之「最高」與補位之底同一個鍵)= 搜尋地圖之「挑選內容」(超額之均:選集之每隻訊號數為全體隨機之 2 倍以上者用近期活躍度版之組成對照,其餘用內建者,取正本與各次重放之平均;擴充診斷自述組成對照不是挑選內容之量者無其值),只計搜尋地圖之「有內容」者(不符者視同無其值);無其值者排在有其值者之後;同值與無其值者之間依排序鍵(正本與各次重放之 S 之均,成品有擴充診斷 \`neutralExec\` 之值者先減去其 \`delta\`)。S 照列(不改 S、階梯與否決)${byKey ? ';有挑選內容之值者於 S 之後註「(內容 …)」' : ''}。`, '')
        }
        else if (byKey || armHit) {
            L.splice(keyNoteAt, 0, `**排序鍵**(${byKey ? '節點一覽之次序' : ''}${byKey && armHit ? '、' : ''}${armHit ? '各可選臂之「回測期最佳 S」' : ''}依此;搜尋地圖之量尺與「最高」、節點任務書之參考節點、補位之底同一個鍵)= 正本與各次重放之 S 之均(無重放者即正本之 S);成品有擴充診斷 \`neutralExec\` 之值者(其 \`delta\` = 成品之 S − 中性執行之 S),各抽之 S 先減去該抽之 \`delta\`(重放未帶其值者用正本之值)= 中性執行之 S 之均 —— 單抽之擺動與執行層之旋鈕(持倉上限等經等效年化之分母抬高 S)不決定次序。S 照列(不改 S、階梯與否決)${byKey ? ';排序鍵與 S 不同者於 S 之後註「(排序鍵 …)」' : ''}。`, '')
        }
        let isBoardOk = tryShow(path.join(st.rsi.root, 'ARMS_BOARD.md'), L.join('\n'))
        try {
            writeCatalogFile()
        }
        catch (err) {
            log(`${rel(fpCatalogOut)} 產生失敗: ${cutText(getErrorMessage(err), 200)}`)
        }
        try {
            writeSearchMap()
        }
        catch (err) {
            log(`搜尋地圖產生失敗: ${cutText(getErrorMessage(err), 200)}`)
        }
        boardFailed = !isBoardOk
        return { nNodes: nodes.length, untried: untried.length, ...(isBoardOk ? {} : { boardFailed: true }) }
    }

    //writeSearchMap, 搜尋地圖(rsi/SEARCH_MAP.md; 自動產生, 隨看板於做夢前與輪末更新; 規則 R-REC-14):
    //  讓做夢(與監控)一眼看出「整體搜尋」之形狀 —— 逐輪之趨勢、各層之覆蓋、譜系(起點鏈)、集中度之機械指標; 供做夢之整體研判(synthesis.overview)作依據
    //  「有挑選內容」之機械判準: 組成對照(同側同活躍度虛無)之超額 > 0、p ≤ 階梯 1 之門檻, 且組成可重現之比例 < 0.8(做夢任務書「審組成」之判準);
    //    成品另有近期活躍度版之組成對照之值者(擴充診斷 nullRecentAct; 規則 R-REC-38), 另須其超額 > 0、p ≤ 同一個門檻 —— 兩版一過一不過者標「活躍度定義不一致」、不計入
    //    (內建版以累計活躍度匹配, 不扣除「近期才變活躍 / 變安靜」之組成; 近期版不匹配依靜態累計活躍度挑選者之挑選變數 ⇒ 單看任一版皆可能誤判); 無其值者之判定與改前逐位相同
    //  機制家族之歸類(哪些成品押同一種結構)無法機械判定, 由做夢為之
    let writeSearchMap = () => {
        let nodes = rsi.store.listIndex().filter((r) => r.status === 'executed').map((r) => rsi.store.getNode(r.id)).filter(Boolean)
        let pMax = contentPMax()
        let compOf = (n) => (n.raw && n.raw.metrics && n.raw.metrics.nullSideAct) || null
        //ncOf, 擴充診斷自述「此成品之組成對照不是挑選內容之量」者(規則 R-REC-22): 不計入「有內容」與量尺之「挑選內容」, 譜系另註理由
        //  (例: 執行規則非中性且本身帶來大增益之成品, 其組成對照共用該規則 ⇒ 超額含執行層之增益; 判準由診斷自述, 迴圈不寫死哪一個診斷)
        let ncOf = (n) => extSurfaceOf(n.raw && n.raw.metrics).notContent
        //hasContent, 「有內容」(規則 R-REC-14、R-REC-38): 內建之組成對照之現行條件成立、未自述 notContent, 且有近期活躍度版之值者其條件亦成立(無其值者不看此項)
        //  定義在模組層之 hasContentOf(並列、主鍵與補位之底共用同一定義; 規則 R-REC-49 ⑤)
        let hasContent = (n) => hasContentOf(n, pMax, contentTimeP())
        let trustOf = (n) => (n.evidence && n.evidence.trust) || null
        let vetoedOf = (n) => !!(n.score && n.score.flags && n.score.flags.vetoed)
        let sOf = (n) => (n.score && typeof n.score.S === 'number' ? n.score.S : null)
        let f1 = (x) => (typeof x === 'number' ? x.toFixed(1) : '—')
        let pct = (a, b) => (b > 0 ? `${Math.round((a / b) * 100)}%` : '—')
        let layersOf = (n) => [...new Set(n.spec.arms.map((a) => (armById.get(a) || {}).layer || '?'))]
        //activeLayersOf, 節點於交付版作用中之臂所屬之層(規則 R-REC-20): 各層「有內容者」與其最高 S 只計此層有作用中之臂者
        let activeLayersOf = (n) => [...new Set(activeArmsOf(n).map((a) => (armById.get(a) || {}).layer || '?'))]
        let typeOfNode = (n) => {
            let d = records.getNodeDoc(n.id); return (d && d.task && d.task.type) || 'explore'
        }
        let rounds = [...new Set(nodes.map((n) => n.round))].filter((r) => Number.isInteger(r)).sort((a, b) => a - b)
        let byId = new Map(nodes.map((n) => [n.id, n]))
        let dreams = new Map(records.listDreamDocs().map((d) => [d.round, d]))
        //「最高 / 最佳」之選取依排序鍵(rankKeyOf; 規則 R-REC-40): best = 依鍵, bestS = 依 S(改前); 兩者為同一節點者該處與改前逐字相同,
        //  不同者列依鍵所選者之 S 並於其後註「〔依排序鍵 …〕」(tagOf、量尺、子集), 並於 §1 之說明末加一句(keyHits; 否則逐字不變)
        let kvOf = (n) => (rankKeyOf(n) === null ? sOf(n) : rankKeyOf(n))
        let bestS = (xs) => xs.filter((n) => sOf(n) !== null).sort((a, b) => sOf(b) - sOf(a))[0] || null
        //rsi.rankBy = content(規則 R-REC-49): 「最高」以挑選內容為主鍵(無其值者在後)、排序鍵為次鍵; 標記改為「〔依挑選內容 …〕」; 未設定者與改前逐字相同
        let byC = rankBy === 'content'
        let best = (xs) => xs.filter((n) => sOf(n) !== null).sort((a, b) => kvOf(b) - kvOf(a))[0] || null
        if (byC) {
            best = (xs) => xs.filter((n) => sOf(n) !== null).sort(byContent(kvOf))[0] || null
        }
        let keyHits = 0
        let keyHitOf = (n, nS) => {
            let hit = !!n && n !== nS
            keyHits += hit ? 1 : 0
            return hit
        }
        let byKeyOf = (n, xs) => keyHitOf(n, bestS(xs))
        let keyMark = (n) => `〔依排序鍵 ${f1(kvOf(n))}〕`
        if (byC) {
            keyMark = (n) => (contentValOf(n) === null ? `〔依挑選內容:${noValueWhy(n)},排序鍵 ${f1(kvOf(n))}〕` : `〔依挑選內容 ${f1(contentValOf(n))}〕`)
        }
        //側別曝險之註記(規則 R-REC-48): 量尺之格與譜系之列; 未命中者無註記
        let xMark = (n) => {
            let e = exposureOfNode(n); return e.hit ? (e.released ? '(側別曝險;已放行)' : '(側別曝險)') : ''
        }
        //成員穩健性之註記(規則 R-REC-51): 該節點有現行之讀數者才加(量尺之格: 中位; 譜系之列: 中位 / 最小與負之半庫數); 無者無註記(搜尋地圖逐字不變)
        let memberMark = (n, full) => {
            let r = memberRowOfTree(n)
            let f2 = (x) => (typeof x === 'number' ? x.toFixed(2) : '—')
            if (!r) {
                return ''
            }
            let v = r.applicable ? (full ? `中位 ${f2(r.retention.median)} / 最小 ${f2(r.retention.min)}` : `中位 ${f2(r.retention.median)}`) : '不適用'
            return `;成員保持率 ${v}${full ? `(負 ${r.nNeg} / ${r.K})` : ''}`
        }
        //rsi.formGate 開啟者(規則 R-REC-54): 量尺以外之「最高」(本輪最高 S、「有內容」之最高 S、各層有內容者之最高 S)次序不變, 於節點之後註明形式(fTag); 關閉者無註記
        let fTag = (n) => (formGate ? ` ${formLabelOf(formOf(n))}` : '')
        let tag = (n) => (n ? `${f1(sOf(n))}(\`${n.id.slice(0, 8)}\`${fTag(n)})` : '—')
        let tagTopOf = (n, nS) => (keyHitOf(n, nS) ? `${f1(sOf(n))}${keyMark(n)}(\`${n.id.slice(0, 8)}\`${fTag(n)})` : tag(n))
        let tagOf = (xs) => tagTopOf(best(xs), bestS(xs))
        //makeTops, 逐一加入節點而隨時可取其內之最高者(規則 R-REC-57): best、bestS 與上兩者同義、topC = 挑選內容最高者({ n, c }); 同值者取樹上次序(i)在先者 = 對全部候選作穩定排序之首
        //  逐輪趨勢之「截至該輪」以此累積: 各輪只加入該輪新增之節點, 不自全部節點重選
        let makeTops = () => {
            let tops = { best: null, bestS: null, topC: null }
            let put = (key, x, cmp) => {
                let d = tops[key] === null ? -1 : cmp(x, tops[key])
                if (d < 0 || (d === 0 && x.i < tops[key].i)) {
                    tops[key] = x
                }
            }
            let add = (n, i, withC) => {
                if (sOf(n) !== null) {
                    put('best', { n, i }, (a, b) => (byC ? byContent(kvOf)(a.n, b.n) : kvOf(b.n) - kvOf(a.n)))
                    put('bestS', { n, i }, (a, b) => sOf(b.n) - sOf(a.n))
                }
                let c = withC ? contentOf(n) : null
                if (c) {
                    put('topC', { n, i, c }, (a, b) => b.c.v - a.c.v)
                }
            }
            return { add, best: () => tops.best && tops.best.n, bestS: () => tops.bestS && tops.bestS.n, topC: () => tops.topC }
        }
        //contentOf(挑選內容之超額)為模組層之單一定義(看板與輪末摘要之並列、選配之主鍵共用; 規則 R-REC-49)
        let L = []
        L.push('# 搜尋地圖(自動產生;隨看板更新)')
        L.push('')
        L.push(`樹上已執行節點 ${nodes.length} 個、${rounds.length} 輪。本檔只列**可機械計算**之量,供判斷整體搜尋是否過於集中或發散、進度是否停滯、是否卡在局部最佳點;「哪些成品押同一種結構」(機制家族)須由做夢歸類。`)
        L.push('')
        //近期活躍度版之組成對照(規則 R-REC-38): 樹上至少一個節點有其值時, 「有內容」之說明多一句(無則逐字不變)
        let nRecent = nodes.filter((n) => recentSideOf(n.raw && n.raw.metrics)).length
        let recentClause = nRecent ? `成品另有近期活躍度版之組成對照(擴充診斷 \`nullRecentAct\` 之 \`side\`;樹上 ${nRecent} 個節點有其值)者,另須其超額 > 0、p ≤ ${pMax}${timeClause()}:內建版以決策日以前之累計活躍度匹配,不扣除「近期才變活躍 / 變安靜」之組成;近期版以近窗之活躍度匹配,又不匹配依靜態累計活躍度挑選者之挑選變數 —— 單看任一版皆可能誤判,故兩版皆過才計;一過一不過者(${nodes.filter((n) => actSplitOf(n)).length} 個)於譜系標「活躍度定義不一致」,不計入「有內容」與量尺。` : ''
        L.push(`**「有內容」**= 組成對照(同側同活躍度虛無)之超額 > 0、p ≤ ${pMax}${timeClause()},且組成可重現之比例 < 80%(扣掉「方向 × 活躍度」後仍贏過隨機);未被否決。擴充診斷自述「組成對照不是挑選內容之量」之成品(例:執行規則非中性且本身帶來大增益者,其組成對照共用該規則)不計入,譜系於其組成對照後註明理由。${recentClause}**此為機械判準,不等於已證實有挑選內容**:p 不含「換一段期間」之起伏,譜系並列時間誤差之 p(定義見合約 §5),其餘條件成立而該 p > ${timeMaxOf(st.score)} 者標「時間誤差未過(p 值)」、無其值者標「無時間誤差之值」(${contentTimeP() === undefined ? '只標示,不改判定' : '設定 `score.ladder1.timeP` 已納入判定:兩者皆不計入;有近期活躍度版之值而未算時間誤差者標「近期版未算時間誤差,須補算」'})。**「可信」**= 做夢審計為 trusted。`)
        L.push('')
        L.push('## 1. 逐輪趨勢')
        L.push('')
        let keyNoteAt = L.length
        L.push('**進度之量尺 = 「有內容且可信」者之最高者**,列其 S / 最差相位 / ' + phT('相位', nodes) + '平均 / 對組成對照之超額 / 組成之水準(組成對照之均;S ≈ 組成之水準 + 挑選內容,判進度以超額為主)。**「挑選內容」= 超額之均**:選集之每隻訊號數為全體隨機之 2 倍以上者用近期活躍度版之組成對照,其餘用內建者,取正本與各次重放之平均;挑選內容最高者不等於 S 最高者時兩者並列。最高者是從多個成品挑出,其 p 與時間誤差之 p 皆偏小,校正作法見合約 §5。「本輪最高 S」含組成,不作量尺。' + (formGate ? '**量尺只計〔機制〕**(設定 `rsi.formGate`;形式 = 做夢之審計所定或主控補記):量尺與「量尺之子集」只取形式為〔機制〕之成品,〔線索〕與未歸類者之最高另列於末欄,只看出趨勢、不是進度;其餘之「最高」次序不變,於節點之後註明形式。' : ''))
        L.push('')
        let headsRound = [
            '輪', '節點(探索 / 驗證)', '新試之臂', '本輪最高 S(含組成)',
            `量尺:截至該輪「有內容且可信」之最高者(S / 最差相位 / ${phT('相位', nodes)}平均 / 超額 / 組成之水準)`,
            '截至該輪「有內容」之最高 S(含部分可信與未審)', '做夢之方向(向內 / 向外;探索中押新家族者)', '前次方向之回顧(成立 / 不成立 / 其他)', '整體研判(集中度 / 進度 / 局部最佳點之風險)',
            ...(formGate ? ['〔線索〕之最高(供趨勢參考;「有內容且可信」之〔線索〕與未歸類者)'] : []),
        ]
        let seenArms = new Set()
        //依輪次之索引: byRound = 各輪之節點(樹上次序); queue = 全部節點依輪次升冪, 逐輪取出「截至該輪」新增者加入三個累積器(「有內容」、量尺之候選、〔線索〕之候選)
        let byRound = new Map(rounds.map((r) => [r, []]))
        for (let n of nodes) {
            if (byRound.has(n.round)) {
                byRound.get(n.round).push(n)
            }
        }
        let queue = nodes.map((n, i) => ({ n, i, r: Number(n.round) })).filter((x) => !Number.isNaN(x.r)).sort((a, b) => a.r - b.r)
        let iq = 0
        let topsContent = makeTops()
        let topsCand = makeTops()
        let topsClue = makeTops()
        let addUpTo = (r) => {
            for (; iq < queue.length && queue[iq].r <= r; iq++) {
                let { n, i } = queue[iq]
                if (vetoedOf(n) || trustOf(n) === 'untrusted' || !hasContent(n)) {
                    continue
                }
                topsContent.add(n, i, false)
                if (trustOf(n) === 'trusted') {
                    let isCand = !formGate || isMech(n)
                    let tops = isCand ? topsCand : topsClue
                    tops.add(n, i, true)
                }
            }
        }
        L.push(mdTable(headsRound, rounds.map((r) => {
            let ns = byRound.get(r)
            addUpTo(r)
            let nV = ns.filter((n) => typeOfNode(n) === 'verify').length
            let newArms = [...new Set(ns.flatMap((n) => n.spec.arms))].filter((a) => !seenArms.has(a))
            for (let a of ns.flatMap((n) => n.spec.arms)) {
                seenArms.add(a)
            }
            let d = dreams.get(r)
            let dirs = ((d && d.guidance && d.guidance.directions) || []).filter((x) => x && Array.isArray(x.arms))
            let nOut = dirs.filter((x) => x.type !== 'verify' && !x.base && (x.newFamily === true || x.arms.some((a) => !seenArms.has(a)))).length
            let pd = d && d.harness && d.harness.tally && d.harness.tally.prevDirections
            let ov = d && d.harness && d.harness.tally && d.harness.tally.overview
            let lab = (v) => OVERVIEW_LABELS[v] || '—'
            //gaugeCellOf, 量尺之格(一組候選之最高者; tops = 其累積器; 規則 R-REC-14、R-REC-40、R-REC-49): rsi.formGate 開啟者以之求〔機制〕之量尺與〔線索〕之最高兩格(規則 R-REC-54)
            let gaugeCellOf = (tops, none) => {
                let top = tops.best()
                let gauge = none
                if (top) {
                    let m = top.raw.metrics
                    let c = compOf(top)
                    let ct = contentOf(top)
                    gauge = `\`${top.id.slice(0, 8)}\`${xMark(top)}:${f1(sOf(top))}${keyHitOf(top, tops.bestS()) ? keyMark(top) : ''} / ${f1(m.op.eqYr.min)} / ${f1(m.op.eqYr.mean)} / ${f1(c.excess)} / ${f1(c.mean)}${ct ? `;挑選內容 ${f1(ct.v)}(${ct.kind};${ct.n} 抽之均)` : ''}${memberMark(top, false)}`
                    //挑選內容(超額之均)最高者不等於 S 最高者時並列(S 之升幅可能只是組成之水準)
                    let topC = tops.topC()
                    if (topC && topC.n.id !== top.id) {
                        gauge += `;**挑選內容最高** \`${topC.n.id.slice(0, 8)}\`${xMark(topC.n)}:${f1(topC.c.v)}(${topC.c.kind};${topC.c.n} 抽之均;S ${f1(sOf(topC.n))})`
                    }
                }
                return gauge
            }
            let gauge = gaugeCellOf(topsCand, formGate ? '—(尚無〔機制〕之成品)' : '—')
            let clueCell = formGate ? [gaugeCellOf(topsClue, '—')] : []
            let exps = dirs.filter((x) => x.type !== 'verify')
            let hasFam = dirs.some((x) => typeof x.newFamily === 'boolean')
            return [
                roundName(r),
                `${ns.length}(${ns.length - nV} / ${nV})`,
                newArms.length,
                tagOf(ns),
                gauge,
                tagTopOf(topsContent.best(), topsContent.bestS()),
                d ? `${dirs.length - nOut} / ${nOut};${hasFam ? `${exps.filter((x) => x.newFamily === true).length} / ${exps.length}` : '未標'}` : '—',
                pd && pd.total ? `${pd.confirmed || 0} / ${pd.refuted || 0} / ${pd.total - (pd.confirmed || 0) - (pd.refuted || 0)}` : '—',
                ov ? `${lab(ov.coverage)} / ${lab(ov.progress)} / ${lab(ov.localOptimum)}` : '—',
                ...clueCell,
            ]
        })))
        //量尺之子集(規則 R-REC-27): 擴充診斷自述 subset(子集之名稱)之成品, 依子集另列其內「有內容且可信」之最高者 —— 與上表之量尺並列、不取代
        //  子集之定義(例: 時效 ≥ 15)由診斷自述, 迴圈不寫死哪一個診斷; 另列該診斷之覆蓋(幾個候選有此診斷之值), 無值者不屬任何子集
        {
            //rsi.formGate 開啟者(規則 R-REC-54): 子集為量尺之一部分 ⇒ 只計〔機制〕
            let cand = nodes.filter((n) => !vetoedOf(n) && hasContent(n) && trustOf(n) === 'trusted' && (!formGate || isMech(n)))
            let groups = new Map()
            for (let n of cand) {
                for (let s of extSurfaceOf(n.raw && n.raw.metrics).subsets) {
                    let k = `${s.name}\u0000${s.label}`
                    if (!groups.has(k)) {
                        groups.set(k, { name: s.name, label: s.label, ns: [] })
                    }
                    groups.get(k).ns.push(n)
                }
            }
            if (groups.size) {
                L.push('')
                L.push(`**量尺之子集**(擴充診斷自述;與上表之量尺**並列、不取代**):「有內容且可信」${formGate ? '且為〔機制〕' : ''}之 ${cand.length} 個節點中,屬於各子集者之最高者 ——`)
                L.push('')
                for (let g of [...groups.values()].sort((a, b) => a.name.localeCompare(b.name) || a.label.localeCompare(b.label))) {
                    let nHas = cand.filter((n) => {
                        let e = n.raw && n.raw.metrics && n.raw.metrics.ext && n.raw.metrics.ext[g.name]; return !!e && typeof e === 'object' && !e.error
                    }).length
                    let top = best(g.ns)
                    let topC = g.ns.map((n) => ({ n, c: contentOf(n) })).filter((x) => x.c).sort((a, b) => b.c.v - a.c.v)[0]
                    let ct = top ? contentOf(top) : null
                    let kHit = byKeyOf(top, g.ns)
                    L.push(`- 「${g.label}」(擴充診斷 \`${g.name}\`;${nHas} 個有此診斷之值、其中 ${g.ns.length} 個屬此子集):${byC && kHit ? '主鍵最高' : (kHit ? '排序鍵最高' : 'S 最高')} ${top ? `\`${top.id.slice(0, 8)}\` ${f1(sOf(top))}${kHit ? keyMark(top) : ''}(最差相位 ${f1(top.raw.metrics.op.eqYr.min)}${ct ? `;挑選內容 ${f1(ct.v)}` : ''})` : '—'}${topC && top && topC.n.id !== top.id ? `;挑選內容最高 \`${topC.n.id.slice(0, 8)}\` ${f1(topC.c.v)}(S ${f1(sOf(topC.n))})` : ''}`)
                }
            }
        }
        L.push('')
        L.push('## 2. 各層之覆蓋')
        L.push('')
        L.push('「已試之臂」「含此層之節點」依指派之臂計(試過後於交付版關閉者也算試過);**「其中有內容者」與其最高 S 只計此層之臂於交付版作用中之節點**(未作用之臂見看板之節點一覽)。')
        L.push('')
        let last2 = rounds.slice(-2)
        let tried = new Set(nodes.flatMap((n) => triedArmsOf(n)))
        let layerIds = [...new Set(selectable.map((a) => a.layer))].sort()
        L.push(mdTable(['層', '可選臂', '已試之臂', '含此層之節點', '其中最近 2 輪', '其中有內容者', '有內容者之最高 S', '未試之臂'], layerIds.map((ly) => {
            let arms = selectable.filter((a) => a.layer === ly)
            let ns = nodes.filter((n) => layersOf(n).includes(ly))
            let cs = ns.filter((n) => activeLayersOf(n).includes(ly) && hasContent(n) && !vetoedOf(n) && trustOf(n) !== 'untrusted')
            let un = arms.filter((a) => !tried.has(a.id)).map((a) => a.id)
            return [`${ly} ${catalog.layers[ly] || ''}`, arms.length, arms.length - un.length, ns.length, ns.filter((n) => last2.includes(n.round)).length, cs.length, tagOf(cs), un.join('、') || '—']
        })))
        L.push('')
        L.push('## 3. 譜系(起點鏈;縮排 = 以上一層為起點)')
        L.push('')
        //機制家族: 取最近一份有歸類之做夢文件(synthesis.overview.families); 節點 id 以完整或前綴比對
        let famDoc = records.listDreamDocs().filter((d) => d.synthesis && d.synthesis.overview && Array.isArray(d.synthesis.overview.families) && d.synthesis.overview.families.length).sort((a, b) => b.round - a.round)[0] || null
        //  家族名為做夢 agent 所寫: 於讀入處併為一行並限長(與共同儲存區同為 160 字; 規則 R-REC-56), 其後之比對與輸出皆用此值
        let fams = famDoc ? famDoc.synthesis.overview.families.map((f) => ({ ...f, name: strOneline(String(f.name), 160) })) : []
        let famOf = (n) => {
            let f = fams.find((x) => (x.nodes || []).some((id) => typeof id === 'string' && id.length >= 8 && n.id.startsWith(id))); return f ? f.name : null
        }
        //成品用到之 ctx 介面(靜態掃描 pick.mjs; 略去通用者): 資訊源之機械線索, 供家族歸類
        let generic = new Set(['n', 'bar', 'k', 'day', 'state', 'meta.n', 'meta.tie', 'meta.barsPerDay'])
        let ctxUse = (n) => {
            try {
                let src = fs.readFileSync(path.join(st.records.workDir, n.id, 'pick.mjs'), 'utf8')
                return [...new Set([...src.matchAll(/\bctx\.(meta\.)?([A-Za-z_][A-Za-z0-9_]*)/g)].map((m) => `${m[1] || ''}${m[2]}`))].filter((x) => !generic.has(x) && x !== 'meta').sort().slice(0, 10)
            }
            catch (err) {
                return []
            }
        }
        let descOf = (n) => {
            let h = readJson(path.join(st.records.workDir, n.id, 'harness_full.json'))
            return h && h.pickMeta && h.pickMeta.desc ? strOneline(String(h.pickMeta.desc), 90) : ''
        }
        L.push(`各列:臂(輪;類型;S;組成對照之超額 / p;可信度)〔機制家族${famDoc ? `:做夢 ${roundName(famDoc.round)} 之歸類` : ':尚未歸類'}〕;有起點者另列**相對起點之差**(ΔS、Δ超額);「用到」= 成品所用之 \`ctx\` 介面(資訊源之線索);末為成品之自述。**譜系不等於機制家族**:不同譜系可押同一種結構。`)
        L.push('')
        let kids = new Map()
        let roots = []
        for (let n of nodes) {
            if (n.spec.base && byId.has(n.spec.base)) {
                kids.set(n.spec.base, [...(kids.get(n.spec.base) || []), n])
            }
            else {
                roots.push(n)
            }
        }
        let sizeOf = (n) => 1 + (kids.get(n.id) || []).reduce((s, k) => s + sizeOf(k), 0)
        let depthOf = (n) => 1 + Math.max(0, ...(kids.get(n.id) || []).map(depthOf))
        let rootOf = (n) => (n.spec.base && byId.has(n.spec.base) ? rootOf(byId.get(n.spec.base)) : n)
        let line = (n, lv) => {
            let c = compOf(n)
            let par = n.spec.base && byId.has(n.spec.base) ? byId.get(n.spec.base) : null
            let cp = par ? compOf(par) : null
            let sg = (x) => (typeof x === 'number' ? `${x >= 0 ? '+' : ''}${x.toFixed(1)}` : '—')
            let delta = par ? `;相對起點 ΔS ${sg(sOf(n) !== null && sOf(par) !== null ? sOf(n) - sOf(par) : null)}、Δ超額 ${sg(c && cp && typeof c.excess === 'number' && typeof cp.excess === 'number' ? c.excess - cp.excess : null)}` : ''
            let use = ctxUse(n)
            let ds = descOf(n)
            //擴充診斷自帶之看板值(規則 R-REC-21; 欄名之意義見看板之節點一覽)
            let xs = extSurfaceOf(n.raw && n.raw.metrics).cells.map((x) => `${x.name} ${x.value}`).join('、')
            //兩版一過一不過(規則 R-REC-38): 於組成對照之後標「活躍度定義不一致」與兩版之判定(notContent 者不標; 兩者不並存)
            let sp = actSplitOf(n)
            L.push(`${'  '.repeat(lv)}- \`${n.id.slice(0, 8)}\` ${armsLabel(n)}(${roundName(n.round)};${typeOfNode(n) === 'verify' ? '驗證' : '探索'};S ${f1(sOf(n))};組成對照 ${c ? `${f1(c.excess)} / p ${c.p} / 時間誤差之 p ${timeCellOf(c)}` : '—'}${ncOf(n).length ? `(不計為挑選內容 —— ${ncOf(n).map((x) => `${x.name}: ${x.text}`).join(';')})` : ''}${sp ? `(活躍度定義不一致 —— 內建版${sp.builtin ? '過' : '不過'}、近期活躍度版${sp.recentOk ? '過' : '不過'}:近期版之超額 ${f1(sp.recent.excess)} / p ${sp.recent.p})` : ''};${trustOf(n) || '未審'}${formGate ? `;${formLabelOf(formOf(n))}` : ''}${vetoedOf(n) ? ';否決' : ''}${xMark(n) ? `;**${xMark(n).slice(1, -1)}**` : ''}${hasContent(n) ? ';**有內容**' : ''}${timeMarksNode(n).map((s) => `;${s}`).join('')}${delta}${xs ? `;擴充診斷 ${xs}` : ''}${memberMark(n, true)})〔${famOf(n) || '未歸類'}〕${use.length ? `;用到 ${use.join('、')}` : ''}${ds ? `;${ds}` : ''}`)
            for (let k of (kids.get(n.id) || []).slice().sort((a, b) => a.round - b.round)) {
                line(k, lv + 1)
            }
        }
        for (let r of roots.slice().sort((a, b) => (sizeOf(b) - sizeOf(a)) || (a.round - b.round))) {
            line(r, 0)
        }
        L.push('')
        L.push('## 4. 集中度之機械指標')
        L.push('')
        let recent = nodes.filter((n) => last2.includes(n.round))
        let biggest = roots.slice().sort((a, b) => sizeOf(b) - sizeOf(a))[0] || null
        let contentNodes = nodes.filter((n) => hasContent(n) && !vetoedOf(n) && trustOf(n) !== 'untrusted')
        let contentRoots = [...new Set(contentNodes.map((n) => rootOf(n).id))]
        L.push(`- 最近 2 輪(${last2.map(roundName).join('、') || '—'})之 ${recent.length} 個節點,含各層者之比例:${layerIds.map((ly) => `${ly} ${pct(recent.filter((n) => layersOf(n).includes(ly)).length, recent.length)}`).join('、')};其中有起點者 ${pct(recent.filter((n) => n.spec.base).length, recent.length)}。`)
        if (fams.length) {
            let rows = fams.map((f) => {
                let ms = nodes.filter((n) => famOf(n) === f.name); return `${f.name} ${ms.length} 個(有內容 ${ms.filter((n) => contentNodes.includes(n)).length})`
            })
            let none = nodes.filter((n) => !famOf(n))
            L.push(`- **機制家族**(做夢 ${roundName(famDoc.round)} 之歸類):${rows.join(';')}${none.length ? `;未歸類 ${none.length} 個(${none.map((n) => `\`${n.id.slice(0, 8)}\``).join('、')})` : ''}。有內容之 ${contentNodes.length} 個節點分屬 ${new Set(contentNodes.map((n) => famOf(n) || `未歸類:${n.id}`)).size} 個家族。`)
        }
        else {
            L.push('- **機制家族**:尚未歸類(由做夢於整體研判之 `families` 歸類後,本檔自動標示)。')
        }
        L.push(`- 譜系(不等於機制家族):根 ${roots.length} 個;最大之譜系(根 \`${biggest ? biggest.id.slice(0, 8) : '—'}\`)含 ${biggest ? sizeOf(biggest) : 0} 個節點(占全部之 ${pct(biggest ? sizeOf(biggest) : 0, nodes.length)})、最深 ${biggest ? Math.max(...roots.map(depthOf)) : 0} 層。`)
        L.push(`- 有內容之節點 ${contentNodes.length} 個${formGate ? `(其中〔機制〕 ${contentNodes.filter(isMech).length} 個)` : ''},分屬 ${contentRoots.length} 個譜系(根:${contentRoots.map((id) => `\`${id.slice(0, 8)}\``).join('、') || '—'});含之層:${[...new Set(contentNodes.flatMap(layersOf))].sort().join('、') || '—'}。`)
        L.push(`- 已試之可選臂 ${selectable.filter((a) => tried.has(a.id)).length} / ${selectable.length};完全未試之層:${layerIds.filter((ly) => selectable.filter((a) => a.layer === ly).every((a) => !tried.has(a.id))).join('、') || '無'}。`)
        let props = rsi.store.listFrontier().filter((f) => f && f.status === 'proposed' && f.spec && Array.isArray(f.spec.arms))
        if (props.length) {
            let newFam = (n) => {
                let d = directionOf(n.spec); return !!d && d.type !== 'verify' && d.newFamily === true
            }
            let out = props.filter((n) => !n.spec.base && (n.spec.arms.some((a) => !tried.has(a)) || newFam(n)))
            L.push(`- 前緣(尚未執行之提案)${props.length} 條:向內 ${props.length - out.length}、向外 ${out.length}(${props.map((n) => `${n.spec.arms.join('+')}${n.spec.base ? `←${String(n.spec.base).slice(0, 8)}` : ''}`).join(';')})。`)
        }
        //側別讀數(規則 R-REC-50): 相異之成品達下限才列讀數一列, 命中警示者另列一列(否則逐字不變)
        let srT = sideReadTextOf(sideReadOfTree(nodes), nPhOf(nodes))
        if (srT.line) {
            L.push(srT.line)
        }
        if (srT.warn) {
            L.push(`- ${srT.warn}`)
        }
        L.push('')
        //排序鍵之說明(規則 R-REC-40): 只在至少一處之「最高 / 最佳」因排序鍵而改選時加一句(否則逐字不變); rsi.rankBy = content 者改為主鍵之說明(規則 R-REC-49)
        if (keyHits) {
            L[keyNoteAt] += byC ? '標「〔依挑選內容 …〕」者:該處之「最高」以**主鍵 = 挑選內容**選取(設定 `rsi.rankBy` = `content`;同上之「挑選內容」,只計「有內容」者 —— 不符者視同無其值;無其值者排在有其值者之後,同值與無其值者之間依排序鍵;看板與補位之底同一個鍵),與 S 最高者不同,列其 S 與挑選內容。' : '標「〔依排序鍵 …〕」者:該處之「最高」以**排序鍵**選取(正本與各次重放之 S 之均;成品有擴充診斷 `neutralExec` 之值者,各抽之 S 先減去其 `delta` = 成品之 S − 中性執行之 S;看板、節點任務書之參考節點與補位之底同一個鍵),與 S 最高者不同,列其 S 與排序鍵 —— 單抽之擺動與執行層之旋鈕不決定誰是最高者。'
        }
        writeTextReq(path.join(st.rsi.root, 'SEARCH_MAP.md'), L.join('\n'), 'can not write SEARCH_MAP.md')
        return { nNodes: nodes.length, nContent: contentNodes.length, nRoots: roots.length }
    }

    //臂目錄之提案帳(規則 R-ARM-1; 引擎之治理 rsi.governance): 節點與做夢之提案於輪末記入(propose), 由主控審定(tools/armDecide.mjs → decide);
    //  做夢每輪讀引擎所渲染之 <狀態根>/governance/PROPOSALS.md(每次寫入提案帳時重產), 已在帳上者不重提
    let validProposals = (xs) => (Array.isArray(xs) ? xs : []).filter((p) => p && typeof p === 'object' && ARM_KINDS.includes(p.kind) && typeof p.mechanism === 'string' && p.mechanism.trim())

    //專案回調(事件): 做夢後之專案文件檢查、看板更新; 第三方專案可換成自己的回調
    let sgudFiles = ['sgud/state/state.md', 'sgud/exp/experience.md']
    let mtimes = () => Object.fromEntries(sgudFiles.map((f) => {
        try {
            return [f, fs.statSync(path.join(FD_ROOT, f)).mtimeMs]
        }
        catch (err) {
            return [f, 0]
        }
    }))
    let dreamExtra = [
        '2. **更新專案之指引文件**(本專案之累積經驗;只改下列檔,並把改了什麼列入 `dream.json` 之 `docsUpdated`):',
        '   - `sgud/state/state.md`:只改 **§2「rsi 現況」**(覆寫該節,不追加流水帳;其餘各節由迴圈維護者更新):已跑輪數、樹上節點數與階梯分佈、' + (formGate ? '**目前〔機制〕之成品中「挑選內容(組成對照之超額)最高且可信」者與「回測期 S 最高且可信」者(並列;同一個者寫一次並註明;只計〔機制〕 —— 尚無者寫明,〔線索〕與未歸類者之最高另述為趨勢,不是進度)**' : '**目前「挑選內容(組成對照之超額)最高且可信」之成品與「回測期 S 最高且可信」之成品(並列;同一個者寫一次並註明)**') + '(各列 id、臂、S、' + phT('相位') + '平均、最差相位、為正之相位數、對隨機挑之超額與 p、換亂數種子與同分次序之 S、可信度;為側別曝險者註明)、**整體研判之結論**(搜尋之集中度、進度、卡在局部最佳點之風險與依據;同 `synthesis.overview`)、各線之現況、已試與未試之臂、前緣、共用工具區之內容、已知問題。',
        '   - `sgud/exp/experience.md`:新增本輪之**經驗**條目(條號續編;每條一個可重複使用之教訓:對節點 agent 寫挑選模組 / 做實驗 / 填文件之建議、對審計之建議、對評估器之觀察;附依據之節點 id 與數字)。對個別機制或臂之提示也寫在這裡;**每條開頭以〔〕標明適用範圍**(臂 id、層,或〔通用〕),日後之節點才找得到與自己之臂相關者。',
        '   - `sgud/proc/guide_dream.md`、`sgud/proc/guide_node.md`:**寫法守則**(由你維護;規則見 §3 之改進項一段)—— 有要增、改、刪之守則時直接改這兩個檔,並在 `docsUpdated` 註明改了什麼;沒有就不動。',
        '   - `sgud/feedback/feedback.md`:`dream.json` 之**每一筆改進項**(`guidance.improvements`)各新增一列(日期、類別、對象、內容、依據);類別欄寫該筆之類別名 —— 迴圈架構(`loop`)/ 做夢原則(`dream`)/ 節點原則(`node`)/ 共用工具(`tool`)/ 績效判準(`score`)/ 量尺(`validation`)/ 自有套件、全域技能、全域設定(`external`)。主代理依類別處置並另記處置列。**不是改進項者不入回饋檔**(本輪之審計內容寫在做夢文件;對個別節點或臂之提示寫入經驗)。',
    ].join('\n')

    let arsi = createArsi({
        records,
        dispatch,
        verify,
        texts,
        workDir: st.records.workDir,
        artifactFiles: ['pick.mjs'],
        gate: inject.gate === null ? null : (typeof inject.gate === 'function' ? inject.gate : (x) => monitor.wait(`${x.role} ${String(x.id).slice(0, 8)}`)),
        toolbox,
        log,
        //派工進行中之標記夾(2026-12-11; 狀態根之 running/ —— 不在工作夾之根, agent 所見不變): 行程被殺而留下者, 下次派同一節點時其工作夾之殘留移入 interrupted_{k}
        runningDir: path.join(st.rsi.root, 'running'),
        hooks: {
            onNodeDone: (doc) => setStatus({ lastNode: { nodeId: doc.nodeId, status: doc.status, S: doc.harness && doc.harness.score ? doc.harness.score.S : null } }),
        },
    })

    //afterRound, 輪末: 代理式做夢(審計 → 寫回 → 重做 / 刪除 → 方向入前緣)→ 專案回調
    domain.hooks.afterRound = async ({ round, nodes }) => {
        //只做夢輪次(規則 R-RUN-9): 主控之要求於進入鉤子時即取用並清除(只對本次鉤子有效; 其後任何步驟拋錯亦不殘留至下一次鉤子; 做夢未交付者須由主控重新要求)
        let req = dreamOnlyReq
        dreamOnlyReq = null
        let lines = []
        let state = getState()
        let executed = (nodes || []).filter((n) => n.status === 'executed')
        let failed = (nodes || []).filter((n) => n.status !== 'executed').map((n) => ({ nodeId: n.id, arms: n.spec.arms, error: cutText(String((n.notes && (n.notes.error || n.notes.why)) || '').split('\n')[0], 160) }))
        let reaudit = pendingReauditIds().filter((id) => !executed.some((e) => e.id === id))
        let nodeIds = [...executed.map((n) => n.id), ...reaudit]
        //  request.dreamOnly: 本輪確為 0 個可審計之節點(有節點時要求之文字仍列於任務書, 但不是只做夢輪次)
        let request = req ? { why: req.why, dreamOnly: nodeIds.length === 0 } : null
        if (nodeIds.length === 0 && !request) {
            lines.push('代理式做夢:本輪無可審計之節點,略過')
            writeBoard()
            return { lines, dream: null }
        }
        if (request) {
            lines.push(`${request.dreamOnly ? '只做夢輪次(主控要求;本輪無節點、審計 0)' : '主控對本輪做夢之要求'}:${cutText(request.why.split(/\r?\n/)[0], 160)}`)
        }
        //附算之派做夢之前之一次(規則 R-REC-51; R-REC-34 ④ 之時點): 本輪之節點與待重審者之求解窗後段與成員穩健性(合格者)—— 做夢只審本輪之節點, 做夢之後才算者其值到不了該節點之審計
        //  擴充診斷之補算、重做者、待重試者與一併處理待補算仍在做夢之後(做夢可能改寫共用工具區之診斷); 計畫無待算者不執行(摘要、狀態檔皆不變); settings.rsi.autoFill === false 關閉
        //  於兩條提示之重產之前 ⇒ 成員依賴之提示(判定讀樹上之 raw.member)與求解窗後段之列即入做夢之審計範圍與節點文件; 失敗不影響輪次(做夢之後之附算照常, 其範圍含這些節點)
        let preFill = null
        if (autoFillOf(st.rsi) && nodeIds.length) {
            try {
                if (fillPlanOf({ targets: nodeIds, postfit: true, ext: false, member: true }).tasks.length) {
                    setStatus({ round, stage: 'fill-pre' })
                    preFill = await fill({ targets: nodeIds, postfit: true, ext: false, member: true, storeAfter: false, source: 'round', stage: 'preDream', ...(typeof inject.runEval === 'function' ? { runEval: inject.runEval } : {}) })
                    lines.push(...preFill.lines)
                }
            }
            catch (err) {
                log(`附算(派做夢之前)未能執行(不影響輪次;做夢之後之附算照常): ${cutText(getErrorMessage(err), 200)}`)
                lines.push(`附算(派做夢之前;求解窗後段與成員穩健性):**未能執行**(${cutText(getErrorMessage(err).split('\n')[0], 200)});做夢之後之附算照常`)
                preFill = { error: cutText((getErrorMessage(err) || 'Error').split('\n')[0], 200) }
            }
        }
        //memberSumOf, 成員穩健性之作為之摘要(鉤子之回傳與 round-done 事件之 fill.member; 派做夢之前與之後兩次合計; 有作為或有待補算者才帶): { n, failed, hint, backlog }
        let memberSumOf = (runs, last) => {
            let rs = runs.filter((r) => r && Array.isArray(r.results)).flatMap((r) => r.results).filter((x) => x.member === 'ok' || x.member === 'failed')
            let nBl = last && last.backlog && Array.isArray(last.backlog.member) ? last.backlog.member.length : 0
            return rs.length || nBl ? { n: rs.length, failed: rs.filter((x) => x.member === 'failed').length, hint: rs.filter((x) => x.member === 'ok' && x.memberHit === true).length, backlog: nBl } : null
        }
        //preSum, 派做夢之前之一次之回傳之摘要(鉤子之回傳與 round-done 事件之 fill.preDream; 有作為者才帶)
        let preSum = !preFill ? null : (preFill.error ? { error: preFill.error } : { n: preFill.results.length, failed: preFill.results.filter((x) => x.postfit === 'failed' || x.member === 'failed').length, sec: Math.round(preFill.sec), ...(preFill.stateError ? { stateError: preFill.stateError } : {}) })
        //迴圈檢查之兩條機械提示(規則 R-REC-43、R-REC-44): 本輪之節點皆已交付(同輪他節點之評估紀錄已完整)⇒ 於派做夢之前以全部節點之評估紀錄重產本輪節點與待重審者之提示(做夢之審計範圍與看板即帶之); 失敗不影響輪次
        try {
            refreshEvalHints(nodeIds)
        }
        catch (err) {
            log(`迴圈檢查之提示(單峰交付 / 選集與他節點相同)未能產生(派做夢之前;不影響輪次): ${cutText(getErrorMessage(err), 200)}`)
        }
        setStatus({ round, stage: 'dream', dreamNodes: nodeIds })
        let before = mtimes()
        let ctxNodes = nodeIds.map((id) => {
            let n = rsi.store.getNode(id)
            let d = records.getNodeDoc(id)
            return {
                nodeId: id,
                arms: n.spec.arms,
                base: n.spec.base,
                S: n.score ? n.score.S : null,
                ladder: n.score ? (n.score.flags && typeof n.score.flags.trainLadder === 'number' ? n.score.flags.trainLadder : n.score.ladder) : null,
                excess: n.raw && n.raw.metrics && n.raw.metrics.null ? n.raw.metrics.null.excess : null,
                vetoed: !!(n.score && n.score.flags && n.score.flags.vetoed),
                worst: n.raw && n.raw.metrics && n.raw.metrics.op ? n.raw.metrics.op.eqYr.min : null,
                //組成對照(同側同活躍度虛無; 選集之方向或活躍度偏離全體隨機時才有): 超額、p、時間誤差之 p(timeP; 無其值者 null)與其標示(marks; 規則 R-EV-64)、組成可重現之比例
                comp: n.raw && n.raw.metrics && n.raw.metrics.nullSideAct ? { excess: n.raw.metrics.nullSideAct.excess, p: n.raw.metrics.nullSideAct.p, timeP: timePOf(n.raw.metrics.nullSideAct), marks: timeMarksNode(n), share: n.raw.metrics.nullSideAct.share, triggered: n.raw.metrics.nullSideAct.triggered !== false } : null,
                //幾何對照(同側 × 止盈 / 止損三等分 × 活躍度): 只供判讀
                geo: n.raw && n.raw.metrics && n.raw.metrics.nullSideGeo ? { excess: n.raw.metrics.nullSideGeo.excess, p: n.raw.metrics.nullSideGeo.p } : null,
                nEvals: d && d.harness && d.harness.checks && typeof d.harness.checks.nEvals === 'number' ? d.harness.checks.nEvals : null,
                nFull: d && d.harness && d.harness.checks && typeof d.harness.checks.nFull === 'number' ? d.harness.checks.nFull : null,
                nFullSel: d && d.harness && d.harness.checks && typeof d.harness.checks.nFullSel === 'number' ? d.harness.checks.nFullSel : null,
                claimedS: d && d.results && d.results.claimed ? claimNumOf(d.results.claimed.S) : null,
                //成品每次完整評估之挑選耗時(秒; 迴圈重跑所量): 節點之評估次數與一輪之時長受其限制; 偏高者多出自共用片段之計算量, 由做夢於擴建時改寫
                pickSec: n.raw && n.raw.metrics && n.raw.metrics.ms && typeof n.raw.metrics.ms.pick === 'number' ? Math.round(n.raw.metrics.ms.pick / 1000) : null,
                issues: (d && d.harness && d.harness.checks && d.harness.checks.issues) || [],
                from: directionOf(n.spec),
                type: (d && d.task && d.task.type) || 'explore',
                trial: (d && d.task && d.task.trial) || null,
                shareable: (d && d.code && Array.isArray(d.code.shareable) ? d.code.shareable : []).filter((s) => s && typeof s.file === 'string' && typeof s.what === 'string' && !/^\(/.test(s.file)),
                armProposals: validProposals(d && d.conclusion && d.conclusion.armProposals),
                //節點自報之「指派而交付版未作用之臂」(做夢範本之 audits[].inactiveArms 據以預填, 由做夢核對後定案; 規則 R-REC-20)
                inactiveArms: (d && d.code && Array.isArray(d.code.inactiveArms) ? d.code.inactiveArms : []).filter((a) => n.spec.arms.includes(a)),
                //節點自判之主張判定(選配; 做夢範本之 prevDirections 據以預填)
                claimVerdict: d && d.conclusion && CLAIM_VERDICTS.includes(d.conclusion.claimVerdict) ? d.conclusion.claimVerdict : null,
                claimNote: d && d.conclusion && typeof d.conclusion.claimNote === 'string' ? cutText(d.conclusion.claimNote.trim(), 300) : null,
                //節點自標之成品之形式(conclusion.form; 做夢範本之 audits[].form 據以預填, 由做夢覆核; 無自標或不在值域 ⇒ null; 規則 R-REC-53)
                form: d && d.conclusion && FORMS.includes(d.conclusion.form) ? d.conclusion.form : null,
                docMd: rel(records.paths.nodeMd(id)),
                workDir: rel(path.join(st.records.workDir, id)),
            }
        })
        writeBoard()
        let prevDocs = records.listDreamDocs().filter((d) => d.round < round)
        let prevDreams = prevDocs.slice(-2).reverse().map((d) => ({ path: rel(records.paths.dreamMd(d.round)), why: `前次做夢文件 ${roundName(d.round)}(其方向是否被本輪驗證或否定,請在 \`synthesis.prevDirections\` 逐條回顧)` }))
        //前次方向之回顧範圍: 最近一份做夢文件之全部方向 + 本輪節點所出自之(更早之)方向; 預填於範本, 由做夢逐條給判定(做夢品質之量測)
        let prevDirections = []
        {
            let seen = new Set()
            //帶主張鍵之方向(規則 R-REC-24)另以鍵區分, 並附主張之開頭供做夢辨認: 同臂同起點之數條驗證各自回顧
            //  探索類之區分用之鍵(Gitea #154)無主張, 改附依據之開頭(同臂同起點之探索與既有節點之方向各自回顧)
            let add = (r, x, ck = null) => {
                let k = `${r}|${armKeyOf(x.arms)}|${x.base || ''}|${ck || ''}`
                if (!seen.has(k)) {
                    seen.add(k)
                    prevDirections.push(prevDirectionOf(r, x, ck))
                }
            }
            let last = prevDocs.slice(-1)[0]
            for (let [k, x] of ((last && last.guidance && last.guidance.directions) || []).entries()) {
                if (x && Array.isArray(x.arms)) {
                    add(last.round, x, claimKeyAt(last, k))
                }
            }
            for (let n of ctxNodes) {
                if (n.from) {
                    add(n.from.round, n.from, n.from.claimKey)
                }
            }
        }
        //共用工具區之摘要與本輪節點自報之可共用輔助(交給做夢統籌擴建)
        let tbInfo = { ...toolboxInfo(), shareable: ctxNodes.flatMap((n) => n.shareable.map((s) => ({ nodeId: n.nodeId, file: s.file, what: s.what }))) }
        //臂目錄之提案: 本輪節點所提者列於做夢任務書(由做夢彙整); 提案帳之渲染檔(引擎產生; 尚無提案帳者無此檔, 任務書不列)供做夢讀: 已在帳上者不重提
        let nodeProposals = ctxNodes.flatMap((n) => n.armProposals.map((p) => ({ ...p, nodeId: n.nodeId })))
        let ledgerMd = fs.existsSync(rsi.paths.govProposalsMd) ? rel(rsi.paths.govProposalsMd) : null
        //outward.nUntried: 派做夢當下之未試之可選臂數(任務書之配比之例外之二只在 0 時列出; 規則 R-REC-29)
        let dr = await arsi.runDream({ round, nodeIds, reworkedIds: reaudit, context: { nodes: ctxNodes, failed, refs: prevDreams, prevDirections, maxDirections: run.nodesPerRound + 2, extra: dreamExtra, toolbox: tbInfo, armProposals: { ledger: ledgerMd, fromNodes: nodeProposals }, outward: { nUntried: untriedOf().nUntried }, ...(request ? { request } : {}) } })
        if (!dr.ok) {
            lines.push(`代理式做夢:**未交付做夢文件**(${dr.doc.agent && dr.doc.agent.error ? dr.doc.agent.error : dr.issues.join(';')});本輪節點維持未審`)
            setStatus({ stage: 'dream-failed' })
            //派做夢之前之附算已執行者(規則 R-REC-51): 其結果已寫入(補做夢時現行者不重算), 回傳帶 fill(只有 preDream 與 member)
            //  其失敗未記入待重試(派做夢之前之一次不更新待重試之紀錄; 做夢之後之一次未執行 ⇒ 無併入之一次): 失敗者於補做夢時依計畫重算(不計入待重試之次數上限)⇒ 摘要列之重試時機字樣改為與處置相符者(不改處置)
            if (preFill && Array.isArray(preFill.results) && Array.isArray(preFill.lines)) {
                let nPre = fillLinesOf(preFill, { stage: 'preDream' }).length
                let iPre = nPre ? lines.indexOf(preFill.lines[0]) : -1
                if (iPre >= 0) {
                    lines.splice(iPre, nPre, ...fillLinesOf(preFill, { stage: 'preDream', retryAt: '做夢未交付,未記入待重試;補做夢時重算' }))
                }
            }
            let msF = memberSumOf([preFill], null)
            return { lines, dream: null, failed: true, errors: dr.issues, ...(preSum ? { fill: { preDream: preSum, ...(msF ? { member: msF } : {}) } } : {}) }
        }
        setStatus({ stage: 'apply' })
        let pending = []
        let actions = {
            accept: async (nodeId, audit) => {
                //inactiveArms: 審計有表示意見(給了陣列, 含空陣列)才記入樹; 未給者沿用節點自報(inactiveArmsOf; 規則 R-REC-20)
                let an = rsi.store.getNode(nodeId)
                let off = Array.isArray(audit.inactiveArms) ? audit.inactiveArms.filter((a) => an && an.spec && Array.isArray(an.spec.arms) && an.spec.arms.includes(a)) : null
                //form(規則 R-REC-53): 採納而做夢有給(值域內)者寫入樹之 evidence.form; 未給者不寫(不以節點自標代替; 既有之值不動)
                let fm = audit.action === 'accept' && FORMS.includes(audit.form) ? { form: audit.form } : {}
                rsi.setEvidence(nodeId, { trust: audit.trust, auditRound: audit.round, auditAction: audit.action, ...(off ? { inactiveArms: off } : {}), ...fm }, { ref: rel(records.paths.dreamJson(round)), note: cutText((audit.issues || []).join(';'), 300) })
            },
            remove: async (nodeId, audit) => {
                rsi.invalidate([nodeId], `做夢 ${roundName(round)} 判刪除:${audit.deleteWhy}`)
                let moved = records.removeNodeDoc(nodeId, `做夢 ${roundName(round)} 判刪除:${audit.deleteWhy}`)
                let wd = path.join(st.records.workDir, nodeId)
                if (fs.existsSync(wd)) {
                    fs.renameSync(wd, `${wd}_deleted_${Date.now()}`)
                }
                log(`節點 ${nodeId.slice(0, 8)} 已刪除(做夢判定):${audit.deleteWhy}`)
                return { ok: true, moved: moved.length }
            },
            rework: async (nodeId, audit) => {
                let old = rsi.store.getNode(nodeId)
                setStatus({ stage: 'rework', reworking: nodeId })
                try {
                    //節點文件讀不成者不重做(同首次派工之核對; 先於任務之準備)
                    records.getNodeDoc(nodeId, { strict: true })
                    //混用之序號: 重做沿用節點文件所記者(同一節點之重派用同一個序號; 見 slotFor)
                    let slot = slotFor(nodeId, old.round, true)
                    let { raw } = await arsi.runNode({ nodeId, spec: old.spec, round: old.round, task: taskFor(old.spec, null, { prepare: true, nodeId }), rework: audit.reworkBrief, ...(slot !== null ? { slot } : {}) })
                    //成品已換 ⇒ 舊之形式(evidence.form; 規則 R-REC-53)與可信度一併失效(形式須經審計; 下一輪之做夢重審時再定); 無此鍵者 evidence 與改前逐位相同
                    let ev0 = { ...(old.evidence || {}) }
                    delete ev0.form
                    let node = makeNode({ id: nodeId, spec: old.spec, parent: old.parent, round: old.round, origin: old.origin, raw, envHash: envKey, evidence: { ...ev0, trust: null, reworkOf: round, reworkedAt: new Date().toISOString() }, notes: old.notes, children: old.children, createdAt: old.createdAt }, domain)
                    rsi.store.putNode(node)
                    pending.push(nodeId)
                    return { ok: true, S: node.score.S, ladder: node.score.ladder }
                }
                catch (err) {
                    return { ok: false, note: cutText(getErrorMessage(err) || 'Error', 300) }
                }
                finally {
                    setStatus({ reworking: null })
                }
            },
            propose: async (d) => proposeDirection(d, round),
        }
        //appliedExtra: 記下方向寫定時之評估環境之鍵(其後鍵改變者, 節點任務書於來源方向加一句口徑提示; 見 directionOf)
        let ap = await arsi.applyDream({ doc: dr.doc, actions, appliedExtra: { envKey } })
        setState({ ...state, pendingReaudit: pending })
        //迴圈檢查之兩條機械提示(規則 R-REC-43、R-REC-44): 重做者之新交付(與其評估紀錄)於此之後才有 ⇒ 本輪之節點、待重審者與重做者再重產一次(看板與共同儲存區之前); 失敗不影響輪次
        try {
            refreshEvalHints([...nodeIds, ...pending])
        }
        catch (err) {
            log(`迴圈檢查之提示(單峰交付 / 選集與他節點相同)未能產生(做夢之處置之後;不影響輪次): ${cutText(getErrorMessage(err), 200)}`)
        }
        //做夢 agent 之操作稽核(與節點同一套禁區掃描): 結果記入做夢文件之 harness.trace; 觸及禁區者另列於輪次摘要供主代理處置
        //  做夢 agent 所寫之程式檔內含禁區字樣者只列為待核對(fileNotes): 其自寫之稽核腳本以禁區字樣為搜尋目標(此類為常見之誤報), 工具呼叫之輸入仍照常列為問題
        let dtr = scanTrace({ workDir: arsi.dreamWorkDir(round), logFile: path.join(arsi.dreamWorkDir(round), 'agent.log'), privateRoot: backtestCfg(st).privateRoot, root: FD_ROOT, writeRoots: [arsi.dreamWorkDir(round), path.join(FD_ROOT, 'sgud'), toolboxDir], fileHits: 'note' })
        {
            let dd = records.getDreamDoc(round, { strict: true })
            dd.harness = { ...(dd.harness || {}), trace: { issues: dtr.issues, note: dtr.note, fileNotes: dtr.fileNotes, ...(dtr.inlineNotes.length ? { inlineNotes: dtr.inlineNotes } : {}) } }
            records.putDreamDoc(dd)
        }
        //「操作稽核未涵蓋」(UNTRACED_HEAD)不計為觸及禁區(另列於輪次摘要; 見下): 此處之日誌只計其餘者
        if (dtr.issues.some((s) => !String(s).startsWith(UNTRACED_HEAD))) {
            let hit = dtr.issues.filter((s) => !String(s).startsWith(UNTRACED_HEAD))
            log(`做夢 ${roundName(round)} 之操作觸及禁區 ${hit.length} 項: ${cutText(hit.join(';'), 400)}`)
        }
        //附算(規則 R-REC-34): 本輪審計之節點(含重做者)與前次附算失敗而待重試者之求解窗後段之值、所缺或已過時之擴充診斷(做夢於本輪新增或改寫 metrics/ 者亦在其內)、合格者之成員穩健性(規則 R-REC-51)
        //  本輪之節點之求解窗後段與成員穩健性已於派做夢之前執行(上方之 preFill; 此處不再執行同一項, 重做者除外)
        //  其後接著處理樹上其餘之成品之待補算(規則 R-REC-41; 同一套計畫與執行; 依成品之先後; 總時長之上限 settings.rsi.fillBacklogSec〔預設 1800 秒; 0 = 不處理, 待補算只列於一頁摘要, 同改前〕;
        //  尚餘者列於摘要, 下一次輪末續算; 前次失敗而不重試、原因未變者不取〔狀態檔之 blocked〕; 全樹之補齊亦可走 node g_rsi.mjs --mode fill); 失敗不影響輪次(記於摘要與 round-done 事件之 fill, 下一次輪末重試)
        //  於看板與共同儲存區重產之前(兩者即帶本次之值)、下一輪之計畫之前(輪末鉤子返回後才起下一輪)⇒ 下一輪之任務書、補位與量尺讀得到新補之值; settings.rsi.autoFill === false 關閉
        let fillSum = null
        if (autoFillOf(st.rsi)) {
            setStatus({ stage: 'fill' })
            try {
                //待重試: 只取來源為輪末、且連續失敗未達上限者(命令列之補算所留者只列於待補算, 再執行補算工具時才重試; 輪末之時長才可預期)
                let retry = readFillState().retry.filter((x) => x.source === 'round' && x.n < FILL_RETRY_MAX).map((x) => x.id)
                //成員穩健性(規則 R-REC-51): 範圍內之合格者(重做者於此補); skip = 派做夢之前已執行過之項目(重做者除外: 成品已換)—— 每一項每輪至多執行一次, 其失敗由下一次輪末重試
                let preDone = (isPf) => (preFill && Array.isArray(preFill.results) ? preFill.results.filter((x) => (isPf ? x.postfit !== null : x.member !== undefined)).map((x) => x.nodeId).filter((id) => !pending.includes(id)) : [])
                let skip = preFill && Array.isArray(preFill.results) && preFill.results.length ? { postfit: preDone(true), member: preDone(false) } : null
                let fr = await fill({ targets: [...new Set([...nodeIds, ...pending, ...retry])], storeAfter: false, source: 'round', backlogSec: fillBacklogSecOf(st.rsi), member: true, ...(skip ? { skip, prior: preFill } : {}), ...(typeof inject.runEval === 'function' ? { runEval: inject.runEval } : {}) })
                lines.push(...fr.lines)
                let nBad = fr.results.filter((x) => x.postfit === 'failed' || x.ext.failed.length > 0).length
                //無任何作為(無待算、無待重試、無摘要之列)⇒ 不帶 fill(摘要與 round-done 事件與未加入本功能時相同); 派做夢之前之一次有作為者另帶 preDream、成員穩健性有作為者另帶 member
                let active = fr.results.length > 0 || fr.retry.length > 0 || fr.lines.length > 0
                let ms = memberSumOf([preFill, fr], fr)
                fillSum = active || preSum ? { n: fr.results.length, failed: nBad, retry: fr.retry.length, backlog: { postfit: fr.backlog.postfit.length, ext: Object.values(fr.backlog.ext).reduce((s, v) => s + v.length, 0) }, sec: Math.round(fr.sec), ...(fr.stateError ? { stateError: fr.stateError } : {}), ...(preSum ? { preDream: preSum } : {}), ...(ms ? { member: ms } : {}) } : null
            }
            catch (err) {
                log(`附算未能執行(不影響輪次): ${cutText(getErrorMessage(err), 200)}`)
                lines.push(`附算(求解窗後段與擴充診斷):**未能執行**(${cutText(getErrorMessage(err).split('\n')[0], 200)});下一次輪末重試`)
                fillSum = { error: cutText((getErrorMessage(err) || 'Error').split('\n')[0], 200), ...(preSum ? { preDream: preSum } : {}) }
            }
        }
        let board = writeBoard()
        //量尺之並列與側別讀數之警示(規則 R-REC-49、R-REC-50): 看板重產之後各一列(出現之條件同看板之並列一段與搜尋地圖之警示; 不成立者不列 ⇒ 摘要逐字不變); 失敗不影響輪次
        try {
            let ns = executedNodes()
            let gd = gaugeDualOf(ns)
            //rsi.formGate 開啟者(規則 R-REC-54): 恆列一列 —— 量尺只計〔機制〕, 〔線索〕與未歸類者之最高另述(一頁摘要之「一眼看完」以「量尺(並列」起首取之)
            if (formGate) {
                let gf = gaugeFormText(ns)
                lines.push(`量尺(並列;樹上可信者;只計〔機制〕):${gf.main};〔線索〕之最高(供趨勢參考):${gf.clue}`)
            }
            else if (gd.show) {
                lines.push(`量尺(並列;樹上可信者):${gaugeDualText(gd)}`)
            }
            let srT = sideReadTextOf(sideReadOfTree(ns), nPhOf(ns))
            if (srT.warn) {
                lines.push(srT.warn)
            }
        }
        catch (err) {
            log(`量尺之並列 / 側別讀數未能產生(不影響輪次): ${cutText(getErrorMessage(err), 200)}`)
        }
        //共同儲存「自適應挑選策略」區(規則 R-REC-25): 輪末重產 —— 本輪節點之成品(逐位複本)與迴圈重跑之回測期數字、審計結果入區, 供下一輪之節點與做夢查閱;
        //  同輪之節點看不到彼此(輪末才產生); 保留期之正負號由主控之檢定另行補入(_holdout.json; 本模組只讀); 產生失敗不中斷輪次
        try {
            let ps = await buildPickStore(st)
            lines.push(`共同儲存區:${ps.n} 個策略(本輪新增或更新 ${ps.copied} 個;尚無保留期正負號者 ${ps.n - ps.holdoutSigned} 個)→ ${rel(ps.dir)}/INDEX.md`)
        }
        catch (err) {
            log(`共同儲存區產生失敗: ${cutText(getErrorMessage(err), 200)}`)
        }
        let after = mtimes()
        let sgud = Object.fromEntries(sgudFiles.map((f) => [f, after[f] > before[f]]))
        let a = ap.applied
        lines.push(`代理式做夢(${dr.doc.agent.model};${dr.doc.agent.durationSec}s):審計 ${nodeIds.length} 節點 ⇒ 採納 ${a.accepted.length}、重做 ${a.rework.length}(成功 ${a.rework.filter((x) => x.ok).length})、刪除 ${a.deleted.length};方向 ${a.proposals.length} 條(入前緣 ${a.proposals.filter((x) => x.ok).length});做夢文件 ${rel(records.paths.dreamMd(round))}`)
        lines.push(...unproposedNoteOf(a.proposals))
        lines.push(...rebasedNoteOf(a.proposals))
        lines.push(`專案文件更新:${sgudFiles.map((f) => `${f} ${sgud[f] ? '已更新' : '**未更新**'}`).join(';')}${dr.issues.length ? `;做夢文件之格式問題 ${dr.issues.length} 項:${dr.issues.slice(0, 3).join(';')}` : ''}`)
        //專案指引文件之自動整理(規則 R-REC-17): 經驗檔、回饋檔逾上限即把較舊者原文搬到同夾之 <名>_<年月日>.md, 主檔留索引(只搬不刪; 於更新時間之核對之後才做)
        //  上限取 settings.rsi.docLimits = { maxBytes, keepBytes, keepRows }(預設 30000 / 18000 / 14); settings.rsi.docLimits === false 關閉
        if (st.rsi.docLimits !== false) {
            let lim = docLimitsOf(st.rsi) //maxBytes、keepBytes、keepRows: 數字字串轉為數值、無效者為 undefined ⇒ 用整理函數之預設(K3、K4、K7; 與 tools/archiveDocs.mjs 同一取值)
            try {
                let fpExp = path.join(FD_ROOT, 'sgud', 'exp', 'experience.md')
                let a1 = archiveExperience({ fp: fpExp, maxBytes: lim.maxBytes, keepBytes: lim.keepBytes })
                let noSec = a1 ? '' : noSectionNoteOf({ fp: fpExp, maxBytes: lim.maxBytes })
                if (noSec) {
                    lines.push(`專案文件整理:${noSec}`)
                }
                let a2 = archiveFeedback({ fp: path.join(FD_ROOT, 'sgud', 'feedback', 'feedback.md'), maxBytes: lim.maxBytes, keepRows: lim.keepRows })
                let kb = (b) => (b / 1024).toFixed(1)
                if (a1 || a2) {
                    lines.push(`專案文件整理(逾上限者把較舊之內容原文搬出,主檔留索引):${[a1 ? `經驗檔 ${kb(a1.before)} → ${kb(a1.after)} KB(第 ${a1.from} ~ ${a1.to} 條 → sgud/exp/${a1.file})` : null, a2 ? `回饋檔 ${kb(a2.before)} → ${kb(a2.after)} KB(${a2.moved} 列 → sgud/feedback/${a2.file})` : null].filter(Boolean).join(';')}`)
                }
            }
            catch (err) {
                log(`專案文件整理失敗(不影響輪次): ${cutText(getErrorMessage(err), 200)}`)
            }
        }
        //寫法守則(做夢自己維護; 規則 R-MON-3): 列兩檔之條目位元組數; 逾上限者標示(任務書只附上限以內之部分)
        if (st.rsi.guides !== false) {
            let gb = (g) => {
                let all = Buffer.byteLength(guideText(FD_ROOT, { ...g, cap: 1e9 }), 'utf8'); return `${all} 位元組${all > g.cap ? `(**逾上限 ${g.cap},超出者未附入任務書**)` : ''}`
            }
            lines.push(`寫法守則(做夢維護;原文附於下一輪之任務書):做夢 ${gb(GUIDE.dream)}、節點 ${gb(GUIDE.node)}`)
        }
        //操作稽核未涵蓋之段(做夢由 codex / antigravity 執行者; scanTrace 之 UNTRACED_HEAD)另列, 不計入觸及禁區; 無此類者本列與既有相同
        let dtrHit = dtr.issues.filter((s) => !String(s).startsWith(UNTRACED_HEAD))
        let dtrUn = dtr.issues.filter((s) => String(s).startsWith(UNTRACED_HEAD))
        lines.push(`做夢之操作稽核:${dtrHit.length ? `**觸及禁區 ${dtrHit.length} 項**(${cutText(dtrHit.join(';'), 300)})` : `未觸及禁區${dtr.note ? `(${dtr.note})` : ''}`}${dtrUn.length ? `;**${UNTRACED_HEAD} ${dtrUn.length} 段**(${cutText(dtrUn.join(';'), 300)})` : ''}${dtr.fileNotes && dtr.fileNotes.length ? `;所寫之程式檔內含禁區字樣 ${dtr.fileNotes.length} 處(待主代理核對是否只是搜尋目標):${cutText(dtr.fileNotes.join('、'), 200)}` : ''}${dtr.inlineNotes.length ? `;內嵌腳本之比對式、比對函數之引數或註解內含禁區字樣 ${dtr.inlineNotes.length} 處(待核對,不計為觸及禁區):${cutText(dtr.inlineNotes.join('、'), 300)}` : ''}`)
        //改進項之分類筆數與前次方向之回顧(逐輪比較用: 各類筆數下降 = 該層趨於穩定; 方向之判定 = 做夢品質之量測)
        let tally = dr.tally || { improvements: { total: 0 }, prevDirections: { total: 0 } }
        {
            let im = tally.improvements
            let pd = tally.prevDirections
            let missed = prevDirections.length - pd.total
            lines.push(`改進項 ${im.total} 筆:${IMPROVE_KINDS.filter((k) => im[k]).map((k) => `${IMPROVE_LABELS[k]} ${im[k]}`).join('、') || '無'}${im.unclassified ? `、未分類 ${im.unclassified}` : ''};前次方向之回顧 ${pd.total} / ${prevDirections.length} 條${pd.total ? `(${DIR_VERDICTS.filter((k) => pd[k]).map((k) => `${DIR_LABELS[k]} ${pd[k]}`).join('、')})` : ''}${missed > 0 ? `;**${missed} 條未回顧**` : ''}`)
        }
        //擴建(共用工具; 由做夢統籌): 做夢之處置筆數與迴圈之機械檢查結果; 本輪之節點類型與下一輪方向之類型
        {
            let ex = tally.expansion || { total: 0 }
            let tb = dr.toolbox
            lines.push(`擴建(共用工具;做夢統籌)${ex.total} 項:${EXPAND_DECISIONS.filter((k) => ex[k]).map((k) => `${EXPAND_LABELS[k]} ${ex[k]}`).join('、') || '無'};節點自報可共用 ${tbInfo.shareable.length} 筆;共用工具區${tb ? ` 新增 ${tb.changed.added.length} 檔、修改 ${tb.changed.changed.length} 檔${tb.reverted.length ? `、**還原 ${tb.reverted.length} 檔**(${cutText(tb.reverted.map((r) => `${r.rel}:${r.why}`).join(';'), 300)})` : ''}${tb.issues.length ? `;**問題 ${tb.issues.length} 項**(${cutText(tb.issues.join(';'), 300)})` : ';機械檢查通過'}` : '未檢查'}`)
            let nV = ctxNodes.filter((n) => n.type === 'verify').length
            let dirs = ((dr.doc.guidance && dr.doc.guidance.directions) || []).filter((x) => x && Array.isArray(x.arms))
            //配比(向外探勘 / 向內深掘): 向外 = 探索類、無起點, 且「含至少一個未試之臂(樹上尚無已執行之節點含此臂)」或「做夢自標押新家族(newFamily: true)」; 其餘為向內
            //  後者之用意: 可選臂全數試過後(新臂一通過即由改掛之方向試), 只以未試之臂定義之向外恆為 0, 押新資訊源之從零探索不被計入
            let { tried, nUntried } = untriedOf()
            let isOut = (x) => x.type !== 'verify' && !x.base && (x.newFamily === true || x.arms.some((a) => armById.has(a) && armById.get(a).selectable === true && !tried.has(a)))
            let nOut = dirs.filter(isOut).length
            //無向外之方向(規則 R-REC-26): 「每輪至少 1 條向外」之例外 —— 可選之臂皆已試過, 且做夢該輪以完整評估預先核對之向外候選
            //  (synthesis.overview.outwardChecked.kinds)達 OUT_CHECK_MIN 種而皆無內容 ⇒ 另列為「向外 0(預先核對皆不成立; n 種)」, 不記為違反; 其餘之「向外 0」照舊標示
            let nChecked = tally.overview && Number.isInteger(tally.overview.outwardChecked) ? tally.overview.outwardChecked : 0
            //已宣告向外飽和(synthesis.overview.outwardSaturated; 規則 R-REC-29)⇒ 可選之臂皆已試過時記為「向外 0(已宣告向外飽和)」(nUntried 為套用審計後之樹; 見 untriedOf)
            let outNote = outwardNoteOf({ nOut, nDirs: dirs.length, nUntried, nChecked, saturated: !!(tally.overview && tally.overview.outwardSaturated === true) })
            lines.push(`任務類型:本輪節點 探索 ${ctxNodes.length - nV}、驗證 ${nV};下一輪方向 探索 ${dirs.filter((x) => x.type !== 'verify').length}、驗證 ${dirs.filter((x) => x.type === 'verify').length};配比 向外 ${nOut}、向內 ${dirs.length - nOut}${outNote}`)
            //向外飽和之宣告(規則 R-REC-46): 做夢本輪已宣告者另列一行(配比之附註於預先核對達門檻或方向 0 條時看不出已宣告); 未宣告者不列(摘要與改前逐字相同)
            let satLine = saturatedLineOf({ saturated: !!(tally.overview && tally.overview.outwardSaturated === true), nExplore: dirs.filter((x) => x.type !== 'verify').length, nVerify: dirs.filter((x) => x.type === 'verify').length, nUntried })
            if (satLine) {
                lines.push(satLine)
            }
            //整體研判(synthesis.overview; 規則 R-REC-14): 三個判定列入輪末摘要(逐輪比較); 未交者標示; 判定與配比之機械核對 ——
            //  「過於集中」或「局部最佳點之風險高」而探索類之方向中押新家族者(newFamily: true)不到一半者標示(驗證類不計入; 不否決; 由主控看做夢是否言行一致)
            //  以臂 / 層定義之「向外」擋不住「換一個臂、仍是同一家族」, 故此處以做夢自標之 newFamily 核對
            let ov = tally.overview
            if (tally.hasPlain !== true) {
                lines.push('白話摘要:**未交**(`synthesis.plain`;給使用者之白話結論)')
            }
            if (!ov) {
                lines.push('整體研判:**未交**(`synthesis.overview`;機制家族之歸類、搜尋之集中度、進度、局部最佳點之風險)')
            }
            else {
                let lab = (v) => OVERVIEW_LABELS[v] || '(不在值域)'
                let exps = dirs.filter((x) => x.type !== 'verify')
                let nNew = exps.filter((x) => x.newFamily === true).length
                let need = (ov.coverage === 'concentrated' || ov.localOptimum === 'high') && exps.length > 0 && nNew * 2 < exps.length
                lines.push(`整體研判:機制家族 ${ov.nFamilies === null || ov.nFamilies === undefined ? '未歸類' : `${ov.nFamilies} 個`};搜尋之集中度 ${lab(ov.coverage)}、進度 ${lab(ov.progress)}、卡在局部最佳點之風險 ${lab(ov.localOptimum)};探索類方向 ${exps.length} 條中押新家族者 ${nNew} 條${need ? ';**研判與配比不一致**(判為過於集中或風險高,而押新家族之探索方向不到一半)' : ''}`)
            }
            //號之用法之機械提示(規則 R-REC-32): 方向之理由、整體研判之調整與三項判定之依據出現保留期 / 他標 / 他幣 / 號之字樣 ⇒ 列「待核對」一行
            //  (只提示、不否決, 方向照常入前緣; 不讀文意; 由主控核對); 無則不列(摘要與改前逐字相同)
            let signHit = signsMentionOf(dr.doc)
            if (signHit.length) {
                lines.push(`待核對:${signHit.join('、')}出現保留期 / 他標 / 他幣 / 號之字樣(${SIGNS_HINT})`)
            }
        }
        //臂目錄之提案(規則 R-ARM-1): 做夢所提者記入提案帳(rsi.governance.propose); 節點所提而做夢未彙整者(做夢之提案其 sources 未含該節點)亦記入, 以免漏掉 —— 皆待主控審定
        //  與帳上待審者同鍵者(類別 + 臂 + 層 + 名稱; 修訂另含修訂內容)由引擎補記「再提」; 形不合者(如新臂無名稱)引擎不收, 列於摘要
        //  提案帳損壞 ⇒ 引擎拋錯(不以新帳覆寫): 本輪之其餘結果照留, 摘要標出(提案仍在做夢文件與節點文件)
        try {
            let g = rsi.governance
            let fromDream = validProposals(dr.doc.guidance && dr.doc.guidance.armProposals)
            let covered = new Set(fromDream.flatMap((p) => (Array.isArray(p.sources) ? p.sources : [])).map((s) => String(s).slice(0, 8)))
            let r1 = g.propose({ round, from: 'dream', items: fromDream.map(proposalOf) })
            let nUnmerged = 0
            let invalid = r1.invalid.map((x) => `做夢[${x.index}] ${x.why}`)
            for (let n of ctxNodes) {
                if (n.armProposals.length && !covered.has(String(n.nodeId).slice(0, 8))) {
                    let r2 = g.propose({ round, from: n.nodeId, items: n.armProposals.map((p) => proposalOf({ ...p, sources: [n.nodeId] })) })
                    nUnmerged += r2.added.length
                    invalid.push(...r2.invalid.map((x) => `節點 ${String(n.nodeId).slice(0, 8)}[${x.index}] ${x.why}`))
                }
            }
            let nPend = g.pending().length
            if (fromDream.length || nodeProposals.length || nPend) {
                let ap = tally.armProposals || { total: 0 }
                lines.push(`臂目錄之提案:做夢 ${fromDream.length} 筆${fromDream.length ? `(${ARM_KINDS.filter((k) => ap[k]).map((k) => `${ARM_LABELS[k]} ${ap[k]}`).join('、')}${r1.repeated.length ? `;其中 ${r1.repeated.length} 筆為帳上已有者之再提` : ''})` : ''}、節點 ${nodeProposals.length} 筆${nUnmerged ? `(做夢未彙整而另記 ${nUnmerged} 筆)` : ''};**待主控審 ${nPend} 筆**(${rel(rsi.paths.govProposalsMd)};通過者下一輪加入目錄)${invalid.length ? `;**形不合而未入帳 ${invalid.length} 筆**(${cutText(invalid.join(';'), 300)})` : ''}`)
            }
        }
        catch (err) {
            log(`臂目錄之提案未能入帳: ${cutText(getErrorMessage(err), 300)}`)
            lines.push(`臂目錄之提案:**未能入帳**(${cutText(getErrorMessage(err).split('\n')[0], 200)});提案仍在本輪之做夢文件與節點文件`)
        }
        await arsi.roundEnd({ round, applied: a, sgud, board })
        setStatus({ stage: 'round-end', sgud, applied: { accepted: a.accepted.length, rework: a.rework.length, deleted: a.deleted.length, proposals: a.proposals.filter((x) => x.ok).length } })
        let bad = sgudFiles.filter((f) => !sgud[f])
        return { lines, dream: { round, applied: a, sgud, docIssues: dr.issues, tally, nPrevDirections: prevDirections.length, ...(request && request.dreamOnly ? { dreamOnly: true } : {}) }, ...(fillSum ? { fill: fillSum } : {}), ...(bad.length ? { failed: true, errors: [`做夢未更新 ${bad.join('、')}`] } : {}) }
    }

    rsi = createRsi({
        root: st.rsi.root,
        domain,
        budget: { ...(st.rsi.budget || {}), arms: run.nodesPerRound, novelty: run.nodesPerRound, workers: run.parallelNodes, maxGlobalWorkers: run.parallelNodes },
        dream: { everyRound: st.rsi.mechanicalDream === true, targetLadder: 2 },
        turning: { enabled: false },
        //基底; 引擎組裝時套上狀態根之擴充(與上方之 catalog 同一份生效目錄); cfg.governance 未設 = 起跑不因待審之提案而擋(主控逐輪審定)
        arms: { catalog: baseCatalog },
        strictDomain: true,
        //輪內續跑(2026-12-11; 引擎 w-recursi 之 cfg.resume; 相依為 ^1.0.56 ⇒ 一律開啟, 不留舊引擎之分支): 每個節點一完成即入樹並寫完成紀錄; 暫停(PAUSE)或行程中斷後再起 ⇒ 接續同一輪(同輪號、已完成之節點不再派)
        resume: true,
    })

    //migrateDocs, 把舊版(arsi.node/1)之節點文件轉為 /2: 補 harness.summary / notes / fingerprint / raw 與 code.artifact(數字取自原文件, 不重算)
    let migrateDocs = () => {
        let k = 0
        for (let d of records.listNodeDocs()) {
            let h = d.harness
            if (!h || (Array.isArray(h.summary) && h.summary.length)) {
                continue
            }
            let m = (h.raw && h.raw.metrics) || h.metrics
            if (!m || !m.op) {
                continue
            }
            let train = scoreOf(m, { limits: st.eval.limits, score: st.score, layer: layerOfSpec(d.spec), nPh: phaseCountOf(st.eval) })
            h.summary = summaryOf(m, train)
            h.notes = notesOf(m)
            h.fingerprint = h.fingerprint || h.selHash || m.selHash
            h.raw = h.raw || { metrics: m, selHash: m.selHash }
            delete h.metrics
            delete h.selHash
            if (d.code && d.code.artifact === undefined && d.code.pick !== undefined) {
                d.code.artifact = d.code.pick
                delete d.code.pick
            }
            records.putNodeDoc(d)
            k++
        }
        return k
    }

    //validatePending, 對樹上「訓練期階梯已達門檻、尚無回測期旗標」之節點補算旗標(啟用回測期旗標前已入樹者、或先前重放失敗者), 並重算分數、更新節點文件與看板
    //  force: 已有旗標者亦重算(換全期帳本後用)
    let validatePending = async ({ force = false } = {}) => {
        let bt = makeBacktest({ st, FD_ROOT })
        let out = []
        if (!bt.ready()) {
            return { ok: false, why: bt.cfg.enabled ? FULL_LEDGER_MSG : '回測期旗標未啟用', done: out }
        }
        for (let r of rsi.store.listIndex().filter((x) => x.status === 'executed')) {
            let n = rsi.store.getNode(r.id)
            if (!n || !n.raw || !n.raw.metrics) {
                continue
            }
            let has = !!(n.raw.validation && n.raw.validation.flag)
            let train = scoreOf(n.raw.metrics, { limits: st.eval.limits, score: st.score, layer: layerOfSpec(n.spec), evidence: { trust: n.evidence ? n.evidence.trust : null }, nPh: phaseCountOf(st.eval) })
            if ((has && !force) || train.ladder < bt.cfg.minLadder || train.flags.vetoed) {
                continue
            }
            let b = await bt.run({ nodeId: n.id, attempt: n.raw.attempt || 1, workDir: path.join(st.records.workDir, n.id) })
            if (!b.flag) {
                out.push({ nodeId: n.id, flag: null, error: b.error })
                log(`補算回測期旗標 ${n.id.slice(0, 8)} 失敗: ${b.error}`)
                continue
            }
            rsi.store.updateNode(n.id, (x) => {
                x.raw.validation = { name: 'backtest', flag: b.flag }
                x.score = domain.score(x.raw, x)
            })
            let d = records.getNodeDoc(n.id)
            if (d && d.harness) {
                d.harness.validation = { name: 'backtest', flag: b.flag, label: gradeLabel(b.flag), at: b.at, error: null }
                d.harness.score = rsi.store.getNode(n.id).score
                records.putNodeDoc(d)
            }
            out.push({ nodeId: n.id, flag: b.flag })
            log(`補算回測期旗標 ${n.id.slice(0, 8)}(${n.spec.arms.join('+')}): ${b.flag}`)
        }
        //前緣內以「已被否決之節點」為起點之提案 ⇒ 結案(免得下一輪佔名額後才被前置閘擋下)
        let isVetoed = (id) => {
            let b = rsi.store.getNode(id)
            return !!(b && b.score && b.score.flags && b.score.flags.vetoed)
        }
        let dead = rsi.store.listFrontier().filter((f) => f.status === 'proposed' && f.spec && f.spec.base && isVetoed(f.spec.base))
        if (dead.length) {
            rsi.store.markFrontier(dead.map((f) => f.specHash), 'rejectedByGate')
            log(`前緣結案 ${dead.length} 條(起點已被否決): ${dead.map((f) => `${f.spec.arms.join('+')}←${String(f.spec.base).slice(0, 8)}`).join('、')}`)
        }
        writeBoard()
        return { ok: true, done: out, frontierClosed: dead.length }
    }

    //reverifyAll, 評估器改版(數字會變而節點規格不變)後, 以現行評估器重跑樹上每個已執行節點之成品, 更新其數字、分數、回測期旗標與節點文件
    //  agent 當時之自報與迴圈檢查照留(自報之數字是舊評估器所得, 與新數字不同屬預期); 於節點文件之補充列註明重跑之原因
    //  keepFlags: true 時不重放回測期, 沿用各節點既有之旗標(評估器只改訓練期之輸出、回測期重放之結果不變時用; 無旗標之節點照常重放)
    //  併行(settings.rsi.reverifyParallel; 預設 4、上限 8): 各節點之重跑互不相干(各自之工作夾; 評估為各自之子行程), 樹與紀錄之更新在單一行程內依序寫入;
    //    全樹重放若逐一進行, 節點多時耗時甚久, 其間佔住單一執行之鎖 ⇒ 下一輪起不來
    //  only(選配): 節點 id 或其前綴之陣列 —— 只重跑指名者(只增輸出之改動後, 補算少數節點之新欄用; 數字會變之改版仍須全樹重算, 不混用新舊數字); 給了而不合者拒絕(onlyArrOf)
    //  末步重產看板與共同儲存區(同 fill; 失敗只記錄, 由 isBoardFailed、isStoreFailed 得知): 共同儲存區帶各節點之數字, 不重產則至下一輪末仍為舊數字
    //onlyArrOf, 範圍之清單(only)之取值(規則 R-EV-65; reverifyAll 與 extFill 共用): 未給(undefined 或 null)⇒ null(全部); 陣列而各元素為 6 字以上之字串 ⇒ 去頭尾空白之各元素(空陣列 = 無節點);
    //  其餘拋錯(原: 不是陣列者靜默擴為全樹; 不足 6 字者靜默略去)
    let onlyArrOf = (only) => {
        if (only === undefined || only === null) {
            return null
        }
        let xs = Array.isArray(only) ? [...only].map((s) => (typeof s === 'string' ? s.trim() : '')) : ['']
        if (xs.some((s) => s.length < 6)) {
            throw new Error('invalid opt.only: must be an array of node ids or id prefixes (at least 6 characters each)')
        }
        return xs
    }
    let reverifyAll = async ({ why, keepFlags = false, only = null }) => {
        let out = []
        let pre = onlyArrOf(only)
        let rows = rsi.store.listIndex().filter((x) => x.status === 'executed' && (!pre || pre.some((p) => x.id.startsWith(p))))
        let one = async (r, order) => {
            let n = rsi.store.getNode(r.id)
            let wd = path.join(st.records.workDir, r.id)
            if (!n || !n.raw || !fs.existsSync(path.join(wd, 'pick.mjs'))) {
                return
            }
            let keep = null
            let d0 = records.getNodeDoc(n.id)
            if (keepFlags && n.raw.validation && typeof n.raw.validation.flag === 'string') {
                keep = { flag: n.raw.validation.flag, at: (d0 && d0.harness && d0.harness.validation && d0.harness.validation.at) || null }
            }
            //評估紀錄只計至節點之 agent 結束之時刻: 其後寫入節點工作夾 .evals.log 之列是做夢或主控之評估
            let evalsUntil = d0 && d0.agent && typeof d0.agent.endedAt === 'string' ? d0.agent.endedAt : null
            let v = await verify({ nodeId: n.id, spec: n.spec, workDir: wd, attempt: n.raw.attempt || 1, keepValidation: keep, evalsUntil })
            if (!v.ok) {
                out.push({ order, nodeId: n.id, ok: false, error: v.error })
                log(`重跑 ${n.id.slice(0, 8)} 失敗: ${cutText(String(v.error), 200)}`)
                return
            }
            let before = n.score ? n.score.S : null
            rsi.store.updateNode(n.id, (x) => {
                x.raw = { ...x.raw, ...v.raw, validation: v.validation ? { name: v.validation.name, flag: v.validation.flag } : null }
                x.score = domain.score(x.raw, x)
            })
            let d = records.getNodeDoc(n.id)
            if (d && d.harness) {
                let note = `(${todayTW()} 以改版後之評估器重跑:${why};下列數字為重跑所得,agent 當時之自報為舊評估器之數字)`
                d.harness = { ...d.harness, summary: v.summary, notes: [note, ...v.notes], fingerprint: v.fingerprint, raw: v.raw, validation: v.validation, score: rsi.store.getNode(n.id).score, evalJson: v.evalJson }
                //重跑時新增之機械檢查項(交付當時尚無此檢查者)補入迴圈檢查; 其餘檢查項(操作掃描、自報比對)照留
                let isExtFlag = (s) => String(s).startsWith(EXT_FLAG_HEAD)
                let add = (v.issues || []).filter((s) => /^(固定側別|有 \d+ 個檔寫在工作夾之外|分數不穩|下單流量偏一側)/.test(String(s)) || isExtFlag(s))
                if (d.harness.checks) {
                    //「分數不穩」「下單流量偏一側」與擴充診斷之提示(規則 R-REC-21)隨每次重放之數字而變: 舊列先移除再補入本次所得者
                    let old = (d.harness.checks.issues || []).filter((s) => !/^(分數不穩|下單流量偏一側)/.test(String(s)) && !isExtFlag(s))
                    d.harness.checks = { ...d.harness.checks, issues: [...old, ...add.filter((s) => !old.includes(s))] }
                }
                records.putNodeDoc(d)
            }
            let sc = rsi.store.getNode(n.id).score
            let before2 = n.score ? n.score.ladder : null
            out.push({ order, nodeId: n.id, ok: true, S: sc.S, before, ladder: sc.ladder, ladderBefore: before2, flag: v.validation ? v.validation.flag : null })
            log(`重跑 ${n.id.slice(0, 8)}(${n.spec.arms.join('+')}): S ${before} → ${sc.S};階梯 ${before2} → ${sc.ladder}${v.validation ? `;檢定旗標 ${v.validation.flag}` : ''}`)
        }
        //  第 2 個以後之工作者每取一個節點前先過資源閘(與迴圈同一個: 全機 CPU / 記憶體逾起始門檻即等); 第 1 個工作者不等 ⇒ 機器忙時退回逐一進行、有餘裕時才併行
        //  (多個重放併行時, 全機 CPU 讀數可能逼近上限; 讀數含本機其他工作之負載)
        let par = reverifyParOf(st.rsi)
        let next = 0
        await Promise.all(Array.from({ length: Math.min(par, rows.length) }, async (_, w) => {
            while (next < rows.length) {
                if (w > 0) {
                    try {
                        await monitor.wait(`reverify 併行 #${w + 1}`)
                    }
                    catch (err) {}
                    if (next >= rows.length) {
                        break
                    }
                }
                let i = next++
                await one(rows[i], i)
            }
        }))
        out.sort((a, b) => a.order - b.order)
        //迴圈檢查之兩條機械提示(規則 R-REC-43、R-REC-44)依重跑後之正本之選集指紋重產(評估器改版後指紋可能已變; 迴圈檢查之其餘項照留)
        //  失敗(拋錯)只記錄: 重跑之結果已寫入, 其後之看板照常重產(同輪末之寫法)
        try {
            refreshEvalHints(rows.map((r) => r.id))
        }
        catch (err) {
            log(`迴圈檢查之提示(單峰交付 / 選集與他節點相同)未能產生(reverify 之後;重跑之結果已寫入,看板照常重產): ${cutText(getErrorMessage(err), 200)}`)
        }
        writeBoard()
        storeFailed = false
        try {
            await buildPickStore(st)
        }
        catch (err) {
            storeFailed = true
            log(`重跑後之共同儲存區產生失敗: ${cutText(getErrorMessage(err), 200)}`)
        }
        return out.map(({ order, ...x }) => x)
    }

    //附算與補算(規則 R-REC-34; R-REC-27 之延伸): 求解窗後段之值(postfit; 評估器之 --period postfit)與擴充診斷之補算(ext)
    //  計畫(待算清單、快取之鍵、寫入之內容)由 fillPlan.mjs 之純函數求得; 本段只收集樹與工作夾之現況、執行評估(runEval; 可以參數注入)、寫入
    //  寫入: 狀態根之 fill/<節點 id>.json(補算檔; 累積; 不改正本之 harness_full.json)與 fill/<節點 id>.postfit.json(求解窗後段之完整結果)—— 皆在 agent 不可寫之處, 節點工作夾內之同名檔一律不讀、擴充診斷之值併入樹與節點文件(原 extFill 之併法)、
    //        求解窗後段之值寫入節點文件(harness.postfit 與摘要一列)、狀態根之 fill_state.json(診斷之登錄、待重試之節點)
    //  皆為佐證: 不改 S、階梯、旗標、選集指紋與正本之結果檔; 擴充診斷之重放須與正本之選集指紋相同才併入(不同者 = 評估器或成品已變, 屬 reverify)
    let fpFillState = path.join(st.rsi.root, 'fill_state.json')
    //FILL_RETRY_MAX, 待重試之上限: 連續失敗達此次數者只列、不再於輪末自動重試(命令列 --mode fill 之範圍內者照算)
    let FILL_RETRY_MAX = 3
    //retryOf, 狀態檔之待重試 → [{ id, n, last, source, [force] }](n = 連續失敗之次數、last = 最後之錯誤、source = 最近一次失敗來自輪末之附算 'round' 或命令列之補算 'cli';
    //  輪末只自動重試來源為輪末者, 輪末之時長才可預期; 舊格式之字串陣列視為 n 1; 無來源者視為命令列;
    //  force = 強制重算(--force)而失敗之項目 { postfit?: true, ext?: [診斷名], time?: true }: 其後之重試(輪末或命令列)對這些項目續為強制重算, 直到成功(不判為「已現行」而移出待重試); 無者不帶此鍵)
    //  時間誤差(規則 R-EV-64)與成員穩健性(規則 R-REC-51)之強制重算而失敗者另帶 time: true、member: true(有者才帶; 其餘之形不變)
    let forceOf = (v) => {
        if (!isObjF(v)) {
            return null
        }
        let ext = Array.isArray(v.ext) ? [...new Set(v.ext.filter((s) => typeof s === 'string' && s.length > 0))].sort() : []
        let out = { ...(v.postfit === true ? { postfit: true } : {}), ...(ext.length ? { ext } : {}), ...(v.time === true ? { time: true } : {}), ...(v.member === true ? { member: true } : {}) }
        return Object.keys(out).length ? out : null
    }
    let retryOf = (arr) => (Array.isArray(arr) ? arr : []).map((x) => (typeof x === 'string' ? { id: x, n: 1, last: null, source: 'cli' } : (x && typeof x === 'object' && typeof x.id === 'string' ? { id: x.id, n: Number.isInteger(x.n) && x.n > 0 ? x.n : 1, last: typeof x.last === 'string' ? x.last : null, source: x.source === 'round' ? 'round' : 'cli', ...(forceOf(x.force) ? { force: forceOf(x.force) } : {}) } : null))).filter(Boolean)
    //fillParOf, 附算之併行數(跨套件規格 K3、K4、K7): 本次之 par(命令列 --par)→ settings.rsi.fillParallel → 3; 各值依 wsemi iseint 判定(安全整數之數字或其數字字串; 通過者轉為數值, 其後只用轉換值), 須 ≥ 1;
    //  無效者視為未給、改用下一順位(不拋錯); 上限 8(超過取 8); 檢測之值即使用之值(CLI 之 --dry 與 fill 共用此函數)
    let fillParOf = (par = null) => {
        let pick = (v) => (iseint(v) && Number(v) >= 1 ? Number(v) : null)
        let n = pick(par)
        if (n === null) {
            n = pick(st.rsi.fillParallel)
        }
        return Math.min(8, n === null ? 3 : n)
    }
    //blockedOf, 狀態檔之不重試之失敗之紀錄 → [{ id, kind, sig }](規則 R-REC-41; 選配之欄: 舊檔無此欄者為空; 形狀不合之項略去)
    //  sig = 該次失敗之項目之待算之鍵之指紋(fillSigOf); 輪末之一併處理待補算以之判定「原因未變」而不取
    let blockedOf = (arr) => (Array.isArray(arr) ? arr : []).filter((x) => isObjF(x) && typeof x.id === 'string' && x.id && FILL_NO_RETRY_KINDS.includes(x.kind) && typeof x.sig === 'string' && x.sig).map((x) => ({ id: x.id, kind: x.kind, sig: x.sig }))
    //fillSigOf, 一個任務之待算之鍵之穩定指紋(fillSigSrcOf 之正規字串之雜湊; only 同 fillSigSrcOf)
    let fillSigOf = (task, only = null) => sha(fillSigSrcOf(task, only), 16)
    //readFillState, 狀態檔之讀取: 檔不在且補算夾無補算檔 ⇒ 第一次建立(registry null: 既有之正本值皆視為現行);
    //  檔在而解析失敗或形狀不合(損毀)、或檔不在而補算夾已有補算檔(遺失)⇒ 不當作第一次建立: registry {}(全部診斷之 since = 此刻 ⇒ 正本之值皆視為過時而重補; 寧可多算)、待重試為空, note 列於摘要
    //  blocked(不重試之失敗之紀錄)於重建時亦為空(寧可多算: 其後之輪末一併處理待補算照常取一次)
    let readFillState = () => {
        let exists = fs.existsSync(fpFillState)
        let o = exists ? readJson(fpFillState, undefined) : undefined
        if (exists && isObjF(o) && (o.registry === null || o.registry === undefined || isObjF(o.registry)) && (o.retry === undefined || Array.isArray(o.retry))) {
            return { registry: isObjF(o.registry) ? o.registry : null, retry: retryOf(o.retry), blocked: blockedOf(o.blocked), note: null }
        }
        let hasFills = false
        try {
            hasFills = fs.readdirSync(path.join(st.rsi.root, FILL_DIR)).some((f) => /\.json$/.test(f) && !f.includes('.tmp-'))
        }
        catch (err) {}
        if (!exists && !hasFills) {
            return { registry: null, retry: [], blocked: [], note: null }
        }
        return { registry: {}, retry: [], blocked: [], note: `附算之狀態檔${exists ? '損毀(無法解析)' : '遺失(補算夾已有補算檔)'}:已以保守方式重建 —— 全部擴充診斷之正本值視為過時而重補;待重試之紀錄遺失` }
    }
    let isObjF = isPlainObj
    //fillEnv, 附算之子行程之環境: 迴圈之重放(ARSI_HARNESS=1); 不帶改帳本或改評估起點之環境變數(附算一律以專案之評估帳本)
    let fillEnv = () => {
        let e = { ...process.env, ARSI_HARNESS: '1' }
        delete e.ARSI_LEDGER_DIR
        delete e.ARSI_EVAL_FROM
        return e
    }
    //runEvalDefault, 執行一次評估(g_eval.mjs 之子行程); 回 { code, timeout }
    //  逾時秒數: 與迴圈之重跑同一個取值函數(evalRunNumOf; 規則 R-EV-44 ④之二): 未給 = 900、數字字串轉為數值、給了而無效 ⇒ 拋 invalid eval.timeoutSec(組裝時之預檢已先拒絕; 原 `|| 900`: falsy 取預設、非數字者約 1 毫秒即逾時)
    let runEvalDefault = async ({ args }) => runNodeProc([path.join(FD_ROOT, 'g_eval.mjs'), ...args], { cwd: FD_ROOT, timeoutMs: evalRunNumOf(st.eval, 'timeoutSec', 'eval') * 1000, env: fillEnv() })
    //writeJsonAtomic, 原子寫入(暫存檔〔帶行程代號〕+ 改名): 寫到一半中止者不留半份之正式檔
    //  寫檔與改名經 io(預設 fs; 可以 inject.io = { writeFileSync, renameSync } 注入, 測試以之觀察「先寫暫存再改名」)
    let io = inject.io && typeof inject.io.writeFileSync === 'function' && typeof inject.io.renameSync === 'function' ? inject.io : fs
    //clockOf, 輪末之附算一併處理待補算之總時長之計時(毫秒; 規則 R-REC-41): 預設 Date.now; 可以 inject.clock 注入(測試以假時鐘驗「達上限即不再取新者」, 不以延時)
    let clockOf = typeof inject.clock === 'function' ? inject.clock : () => Date.now()
    let writeJsonAtomic = (fp, obj) => {
        fs.mkdirSync(path.dirname(fp), { recursive: true })
        let tmp = `${fp}.tmp-${process.pid}`
        try {
            io.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8')
            io.renameSync(tmp, fp)
        }
        catch (err) {
            rmQuiet(tmp)
            throw err
        }
    }
    let rmQuiet = (fp) => {
        try {
            fs.rmSync(fp, { force: true })
        }
        catch (err) {}
    }
    //cleanFillTmp, 清除中斷留下之暫存檔: 檔名所帶之行程代號已不存在者(本行程與仍存活之行程之暫存檔不動); 只動補算夾與狀態根之 fill_state.json.tmp-*
    //  代號不是有效之行程代號(0 或逾 2147483647)者不動(規則 R-PKG-16 ④): isPidAlive 對無效之代號亦回 false, 不能據以認定建立者已結束
    let cleanFillTmp = () => {
        let tmps = (dir, re) => (fs.existsSync(dir) ? fs.readdirSync(dir) : []).map((f) => [dir, f, re.exec(f)]).filter((x) => x[2])
        for (let [dir, f, m] of [...tmps(path.join(st.rsi.root, FILL_DIR), /\.tmp-(\d+)(?:\.json)?$/), ...tmps(st.rsi.root, /^fill_state\.json\.tmp-(\d+)$/)]) {
            let pid = Number(m[1])
            if (iseint(pid, { use: 'int32', min: 1 }) && pid !== process.pid && !isPidAlive(pid)) {
                rmQuiet(path.join(dir, f))
            }
        }
    }
    //freshSince, 結果檔是否為本次之輸出: 其修改時刻不早於本次評估之起算(容許 1 秒之檔案系統時間粒度); 讀不到即否
    let freshSince = (fp, t0) => {
        try {
            return fs.statSync(fp).mtimeMs >= t0 - 1000
        }
        catch (err) {
            return false
        }
    }
    //failKindOf, 評估失敗之分類(依評估入口之離開碼與結果檔之 code): 重跑結果相同者不入待重試 ——
    //  持倉超過研究用本金(離開碼 3 + EVAL_UNIT_CAPITAL; 規則 R-EV-43)⇒ 'capital'、內建物件被改(離開碼 3 + EVAL_INTEGRITY; 規則 R-EV-35)⇒ 'integrity'、參數 / 設定(離開碼 2)⇒ 'config';
    //  其餘(逾時、被中止、起不來、挑選函數之執行錯誤 PICK_RUN)⇒ 'transient'
    let failKindOf = (rr, o) => {
        if (!rr || rr.timeout) {
            return 'transient'
        }
        if (rr.code === 3 && o && o.code === 'EVAL_UNIT_CAPITAL') {
            return 'capital'
        }
        if (rr.code === 3 && o && o.code === 'EVAL_INTEGRITY') {
            return 'integrity'
        }
        return rr.code === 2 ? 'config' : 'transient'
    }
    //timeStateOf, 正本之組成對照是否帶現行之時間誤差(規則 R-EV-64; planFill 之 nodes[].time): 無組成對照者 null(不適用); 有現行版本之值 true; 無其值(評估於加入本欄之前)或版本不同(w-statistic 之輸出改變後)false
    let timeStateOf = (m) => (isObjF(m.nullSideAct) ? isObjF(m.nullSideAct.time) && m.nullSideAct.time.ver === TIME_STAT_VERSION : null)
    //fillNodesOf, 樹與工作夾之現況(planFill 之 nodes); 無成品檔或無正本之數字者略過並列出
    let fillNodesOf = () => {
        let nodes = []
        let skipped = []
        for (let r of rsi.store.listIndex().filter((x) => x.status === 'executed')) {
            let n = rsi.store.getNode(r.id)
            let wd = path.join(st.records.workDir, r.id)
            let fpPick = path.join(wd, 'pick.mjs')
            if (!n || !n.raw || !isObjF(n.raw.metrics) || !fs.existsSync(fpPick)) {
                skipped.push(`${r.id.slice(0, 8)}(${!fs.existsSync(fpPick) ? '工作夾無 pick.mjs' : '無正本之數字'})`)
                continue
            }
            let hf = readJson(path.join(wd, 'harness_full.json'), null)
            let ext = isObjF(n.raw.metrics.ext) ? n.raw.metrics.ext : {}
            nodes.push({ id: r.id, pickHash: pickHashOf(fs.readFileSync(fpPick)), evaluatedAt: hf && typeof hf.at === 'string' ? hf.at : null, extNames: Object.keys(ext).filter((k) => isObjF(ext[k])), fill: readFill(st.rsi.root, r.id), selHash: typeof n.raw.metrics.selHash === 'string' ? n.raw.metrics.selHash : null, time: timeStateOf(n.raw.metrics) })
        }
        return { nodes, skipped }
    }
    //memberPlanOf, 成員穩健性之計畫(planFill 之 member; 規則 R-REC-51): 關閉者 null; 否則 { sig, eligible, recent }
    //  eligible = 附算之節點之列(有成品檔、有正本之數字)中合格者(未被否決、評估期之階梯達下限; verifyMember.mjs 之 memberEligibleOf)
    //  recent = eligible 中讀數依近期活躍度版之診斷(nullRecentAct)者(verifyMember.mjs 之 memberRecentCapableOf: 選集之每隻訊號數為全體隨機之 2 倍以上): 其快取之鍵另帶該診斷之內容雜湊(診斷改寫 ⇒ 重算)
    let memberPlanOf = (nodes) => {
        if (!mcfg) {
            return null
        }
        let eligible = nodes.map((x) => x.id).filter((id) => memberEligibleOf(rsi.store.getNode(id), mcfg))
        return { sig: memberSigOf(mcfg), eligible, recent: eligible.filter((id) => memberRecentCapableOf(rsi.store.getNode(id))), diagName: RECENT_DIAG }
    }
    //mergeMember, 成員穩健性之值寫入節點文件與樹(規則 R-REC-51): 節點文件之 harness.member = { key, at, row, canon } 與迴圈判讀(harness.notes)之一列(MEMBER_HEAD 起首; 同前綴之舊列取代)、
    //  樹之 raw.member = { at, row, selHash(附算時之正本之選集指紋)}; 迴圈檢查(節點文件與樹之 raw.issues)之「提示(成員依賴)」去舊、命中者補於末尾(所記之選集指紋與現況之正本不同者不補);
    //  不動其他數字; 寫入之序同 mergeExt(先節點文件、後樹)
    let mergeMember = (nodeId, mb) => {
        let tn = rsi.store.getNode(nodeId)
        let selAt = isObjF(mb.canon) && typeof mb.canon.selHash === 'string' ? mb.canon.selHash : null
        let selNow = tn && tn.raw && isObjF(tn.raw.metrics) && typeof tn.raw.metrics.selHash === 'string' ? tn.raw.metrics.selHash : null
        let hint = selAt !== null && selAt === selNow ? memberHintOf(mb.row, mcfg) : null
        let withM = (xs) => [...xs.filter((s) => !isMemberHint(s)), ...(hint ? [hint] : [])]
        let d = records.getNodeDoc(nodeId)
        if (d && d.harness) {
            let notes = (Array.isArray(d.harness.notes) ? d.harness.notes : []).filter((s) => !String(s).startsWith(MEMBER_HEAD))
            d.harness = { ...d.harness, notes: [...notes, memberLineOf(mb.row)], member: mb }
            if (d.harness.checks && Array.isArray(d.harness.checks.issues)) {
                d.harness.checks = { ...d.harness.checks, issues: withM(d.harness.checks.issues) }
            }
            records.putNodeDoc(d)
        }
        rsi.store.updateNode(nodeId, (x) => {
            x.raw = { ...x.raw, member: { at: mb.at, row: mb.row, selHash: selAt }, ...(Array.isArray(x.raw.issues) ? { issues: withM(x.raw.issues) } : (hint ? { issues: [hint] } : {})) }
        })
    }
    //mergeExt, 補算所得之擴充診斷之值併入樹與節點文件(原 extFill 之併法; 新補之診斷所帶之提示列入迴圈檢查, 同名之舊提示先移除)
    let mergeExt = (nodeId, got) => {
        let filled = Object.keys(got)
        let merge = (m) => ({ ...m, ext: { ...(isObjF(m.ext) ? m.ext : {}), ...got } })
        let surf = extSurfaceOf({ ext: got })
        let addFlags = surf.flags.map(extFlagIssue)
        let dropOld = (s) => !filled.some((nm) => String(s).startsWith(`${EXT_FLAG_HEAD}${nm})`))
        //寫入之序: 先節點文件、後樹 —— 計畫以樹上之值判定現行; 寫到一半失敗時樹仍為舊值 ⇒ 下一次照算(節點文件由重算取代), 不致樹為新值而節點文件永留舊值
        //  節點文件讀不成者同樣於此拋錯(strict; 該成品記為失敗並入待重試), 不得當成無文件而只更新樹: 其後之計畫即判為現行, 節點文件不再補
        let d = records.getNodeDoc(nodeId, { strict: true })
        if (d && d.harness) {
            let lineOf = (nm) => {
                let e = got[nm]; return `擴充診斷 ${nm}: ${e.error ? `未算(${e.error})` : (typeof e.text === 'string' ? cutText(e.text, 600) : cutText(JSON.stringify(e), 300))}`
            }
            let sum0 = Array.isArray(d.harness.summary) ? d.harness.summary.filter((s) => !filled.some((nm) => String(s).startsWith(`擴充診斷 ${nm}:`))) : null
            d.harness = {
                ...d.harness,
                ...(sum0 ? { summary: [...sum0, ...filled.map(lineOf)] } : {}),
                ...(isObjF(d.harness.raw) && isObjF(d.harness.raw.metrics) ? { raw: { ...d.harness.raw, metrics: merge(d.harness.raw.metrics) } } : {}),
                //註記: 同前綴之舊列(前次之補算)以本次者取代, 不無界成長
                notes: [...(Array.isArray(d.harness.notes) ? d.harness.notes : []).filter((s) => !/^\(\d{4}-\d{2}-\d{2} 補算擴充診斷:/.test(String(s))), `(${todayTW()} 補算擴充診斷:${filled.join('、')};選集指紋與正本相同,其餘數字未動;補算之值另存於狀態根之 ${FILL_DIR}/<節點 id>.json)`],
            }
            if (d.harness.checks && Array.isArray(d.harness.checks.issues)) {
                d.harness.checks = { ...d.harness.checks, issues: [...d.harness.checks.issues.filter(dropOld), ...addFlags] }
            }
            records.putNodeDoc(d)
        }
        rsi.store.updateNode(nodeId, (x) => {
            x.raw = { ...x.raw, metrics: merge(x.raw.metrics), ...(Array.isArray(x.raw.issues) ? { issues: [...x.raw.issues.filter(dropOld), ...addFlags] } : (addFlags.length ? { issues: addFlags } : {})) }
        })
        return surf
    }
    //TIME_SAME, 補入時間誤差之前核對之欄: 重放所得之組成對照與正本之各值須逐一相同(選集指紋只涵蓋選集與下單序列, 不涵蓋帳本之損益、虛無之抽數與評估期間)
    let TIME_SAME = ['draws', 'half', 'mean', 'sd', 'p', 'z', 'excess', 'sigPerPick']
    //timeMissOf, 重放之結果可否補入: 可者 null, 否則理由; m0 = 正本之 metrics, m1 = 重放之 metrics
    let timeMissOf = (m0, m1) => {
        if (!isObjF(m1.nullSideAct) || !isObjF(m1.nullSideAct.time)) {
            return '重放之輸出無時間誤差之值'
        }
        return TIME_SAME.every((k) => Object.is(m0.nullSideAct[k], m1.nullSideAct[k])) ? null : '組成對照之值與正本不同(帳本、設定或評估器已變),未併入'
    }
    //GEO_SAME, 補入幾何對照之時間誤差之前另核對之欄: 同上, 另含兩個等分數(settings.eval.geoTp、geoSl 可於其後改變, 而選集指紋與組成對照之值不隨之變); TIME_GEO_NOTE, 不同者之註明
    let GEO_SAME = [...TIME_SAME, 'nTp', 'nSl']
    let TIME_GEO_NOTE = '幾何對照之設定或值已變,未補其時間誤差'
    //mergeTime, 補算所得之時間誤差併入樹與節點文件(規則 R-EV-64): 只補 nullSideAct.time 與 nullSideGeo.time, 其餘數字、分數、階梯不動(逐週值 byWeek 不入樹與節點文件);
    //  幾何對照之各值或等分數與正本不同者不補其時間誤差(該對照不動), 組成對照者照補; 回傳註明之文字(正本無幾何對照、或兩者相同者 null)
    //  節點文件之補充說明之該列換成本次之值(無此列者緊接組成對照一列之後), 組成對照一列換成現行之語句(值仍為正本者; sideActNoteOf 為唯一之產生處); 寫入之序同 mergeExt(先節點文件、後樹)
    let mergeTime = (nodeId, m1) => {
        let m0 = rsi.store.getNode(nodeId).raw.metrics
        let geoOk = isObjF(m0.nullSideGeo) && isObjF(m1.nullSideGeo) && isObjF(m1.nullSideGeo.time) && GEO_SAME.every((k) => Object.is(m0.nullSideGeo[k], m1.nullSideGeo[k]))
        let geoNote = isObjF(m0.nullSideGeo) && !geoOk ? TIME_GEO_NOTE : null
        let merge = (m) => ({ ...m, nullSideAct: { ...m.nullSideAct, time: m1.nullSideAct.time }, ...(geoOk && isObjF(m.nullSideGeo) ? { nullSideGeo: { ...m.nullSideGeo, time: m1.nullSideGeo.time } } : {}) })
        let d = records.getNodeDoc(nodeId, { strict: true })
        if (d && d.harness) {
            let isMemo = (s) => /^\(\d{4}-\d{2}-\d{2} 補入組成對照之時間誤差:/.test(String(s))
            let notes = (Array.isArray(d.harness.notes) ? d.harness.notes : []).filter((s) => !String(s).startsWith(TIME_HEAD) && !isMemo(s))
            let i = notes.findIndex((s) => String(s).startsWith(SIDE_ACT_HEAD))
            if (i >= 0) {
                notes[i] = sideActNoteOf(m0)
            }
            notes.splice(i >= 0 ? i + 1 : notes.length, 0, timeNoteOf(m1.nullSideAct.time, timeMaxOf(st.score)))
            notes.push(`(${todayTW()} 補入組成對照之時間誤差:選集指紋與組成對照之各值與正本相同,其餘數字未動${geoNote ? `;${geoNote}` : ''})`)
            d.harness = { ...d.harness, notes, ...(isObjF(d.harness.raw) && isObjF(d.harness.raw.metrics) && isObjF(d.harness.raw.metrics.nullSideAct) ? { raw: { ...d.harness.raw, metrics: merge(d.harness.raw.metrics) } } : {}) }
            records.putNodeDoc(d)
        }
        rsi.store.updateNode(nodeId, (x) => {
            x.raw = { ...x.raw, metrics: merge(x.raw.metrics) }
        })
        return geoNote
    }
    //mergePostfit, 求解窗後段之值寫入節點文件: harness.postfit = { at, key, row }、摘要之該列(以 POSTFIT_HEAD 開頭者)換成本次之值; 不動樹與其他數字
    let mergePostfit = (nodeId, pf) => {
        let d = records.getNodeDoc(nodeId)
        if (!d || !d.harness) {
            return
        }
        let sum = Array.isArray(d.harness.summary) ? d.harness.summary.filter((s) => !String(s).startsWith(POSTFIT_HEAD)) : []
        d.harness = { ...d.harness, summary: [...sum, postfitLineOf(pf.row)], postfit: pf }
        records.putNodeDoc(d)
    }
    //fillPlanOf, 只求計畫(不評估、不寫任何檔; 命令列 --mode fill --dry): planFill 之結果另帶 skipped
    //forcedOfRetry, 待重試之 force 欄 → planFill 之 forced { <節點 id>: { postfit?, ext?, time?, member? } }(強制重算而失敗者續為強制重算)
    let forcedOfRetry = (retry) => Object.fromEntries(retry.filter((x) => x.force).map((x) => [x.id, x.force]))
    //  member(選配; 規則 R-REC-51): true 且成員穩健性開啟(settings.rsi.memberCheck)者另計畫合格之成品之成員穩健性; 未給或 false 者計畫與未加入本項時相同
    //fillDrawsOf, 補算之虛無抽數(nullDraws; fill、extFill、fillPlanOf 共用; 排程第 547 項): 未給(undefined 或 null)= null(沿用設定之值); 正整數(數字或其數字字串; 轉為數值後才使用)原樣;
    //  給了而不是正整數(0、負數、小數、非數字、布林、物件)⇒ 拋 invalid opt.nullDraws: must be a positive integer(不帶輸入值; 原: 不合者被靜默當成未給而依設定評估 —— 與使用者所要之縮減不同, 且不報錯)
    let fillDrawsOf = (v) => cfgNumOf(v, null, 'opt.nullDraws', 'posInt')
    //  time(選配; 規則 R-EV-64; 預設 false = 計畫與未加入本項時相同): true 者另計畫正本之組成對照無現行之時間誤差者(--mode fill 給 true; 輪末之附算與 extFill 不給)
    let fillPlanOf = ({ targets = null, postfit = true, ext = true, force = false, nullDraws = null, member = false, time = false } = {}) => {
        nullDraws = fillDrawsOf(nullDraws)
        let { nodes, skipped } = fillNodesOf()
        let fst = readFillState()
        let p = planFill({ nodes, diags: diagsOf(toolboxDir), registry: fst.registry, evaluator: evaluatorFpOf(st), now: new Date().toISOString(), targets, postfit, ext, force, forced: forcedOfRetry(fst.retry), nullDraws, member: member === true ? memberPlanOf(nodes) : null, time: time === true })
        return { ...p, skipped }
    }
    //fill, 附算與補算之執行
    //  targets(選配; 節點 id 之陣列)= 本次要執行者(null = 全部; 輪末 = 本輪審計之節點 + 待重試者); 其餘之須算者列為待補算(backlog; 不執行)
    //  postfit / ext(布林或診斷名之陣列)/ force: 同 planFill; nullDraws: 只作用於擴充診斷之補算(同 extFill; 用到虛無之診斷不得縮減)
    //  par: 併行數(預設 settings.rsi.fillParallel, 否則 3; 上限 8; 第 2 個以後之工作者先過資源閘); runEval(選配): 執行一次評估之函數 async ({ nodeId, kind, args }) → { code, timeout }(kind = 'postfit' | 'ext' | 'member'; 測試以之替換評估之執行本身)
    //  每個成品算完即寫入 ⇒ 可中斷續跑(已算者之鍵與現況相同, 下一次不重算); 個別之失敗不拋錯: 記入回傳之 results 與待重試(fill_state.json 之 retry)
    //  storeAfter: 結束後重產共同儲存區與看板(失敗不影響補算; 回傳之 store 帶共同儲存區之結果或錯誤, 看板寫不成者另帶 boardFailed: true)
    //  回 { evaluator, plan: { nTasks, nCurrent }, results, backlog, skipped, retry, lines, sec, store, [stateError] }(stateError: 狀態檔未寫成之原因; 已算之結果照常回傳, 命令列之離開碼依「有失敗」)
    //  onEach(選配): 每完成一個成品(成功或失敗)即呼叫之函數(命令列以之更新鎖之心跳); 其拋錯不影響附算
    //  source: 本次之來源('round' = 輪末之附算; 其餘 = 命令列之補算), 記於待重試之各筆(輪末只自動重試來源為輪末者)
    //  backlogSec(選配; 規則 R-REC-41; 輪末之附算給 fillBacklogSecOf 之值): > 0 且給了 targets 者, 本次之待算處理完後接著處理 targets 以外之待補算 ——
    //    同一套計畫(planFill; 以待補算之成品為 targets、同一組 postfit / ext)與同一個執行(oneBody; 失敗之分類、待重試、寫入之序皆同), 依成品之先後(樹之索引之序);
    //    待重試之紀錄中之成品除外(來源為命令列或已達上限者照現行不於輪末重試); 自本次之起算(clockOf)達 backlogSec 秒後不再取新的待補算(已開始者照常完成),
    //    未取者留為待補算(回傳之 backlog 只列尚餘者; backlogRun = { n, rest, capSec, [skipped], [failed] });
    //    不重試之失敗之紀錄(狀態檔之 blocked)中之成品, 其現行之待算之指紋與紀錄相同者(原因未變: 同一成品、評估器、診斷版本、待算項目)不取, 計入 skipped、仍列於待補算;
    //    未給、0 或無待補算者行為與改前相同(--mode fill / extfill 不給 ⇒ 不略過)
    //  不重試之失敗之紀錄(規則 R-REC-41): 每次(輪末或命令列)執行後更新 —— 本次得不重試之失敗者以該次失敗之項目之指紋記入(取代舊者);
    //    已不需計算(完整選項之計畫中為現行)或已不在樹上者移除; 其餘沿用。無紀錄者狀態檔不帶此欄(與改前逐位相同)
    //  member(選配; 規則 R-REC-51; 預設 false = 與未加入本項時相同): true 且成員穩健性開啟者另計畫合格之成品之成員穩健性(targets 內者執行: 每個成品依序 K 次半庫之完整評估, 全部成功才算成功;
    //    targets 以外者入待補算之 member, 一併處理待補算不取); 待重試與不重試之失敗之紀錄之重算計畫(完整選項)於本次計畫此項者另含之
    //  time(選配; 規則 R-EV-64; 預設 false): true 者另補入正本之組成對照所缺之時間誤差(評估於加入本欄之前、或統計之版本較舊之節點): 與擴充診斷之補算共用同一次完整評估(無待補之診斷者另跑一次, 不載入診斷),
    //    核對選集指紋與組成對照之各值與正本相同後才併入(幾何對照另行核對, 不同者只補組成對照並註明: 結果之 timeNote); 以樹為準(不記補算檔與不重試之失敗之紀錄: 未補入者下一次 --mode fill 照樣列入計畫)
    //    暫時性之失敗(含節點文件已寫而樹未寫成)同其他項目入待重試; 強制重算而失敗者記 force.time, 其後之 --mode fill 續為強制重算直到成功(樹上仍有舊值者不因「已現行」而略過);
    //    未計畫本項之執行(輪末之附算、extFill)不重算本項: 帶 force.time 者照留待重試, 未強制者不為本項而留(樹上無現行之值, 下一次 --mode fill 自會列入計畫)
    //  skip(選配; 輪末之做夢之後之一次所用)= { postfit: [id], member: [id] }: 計畫中所列成品之該項目不執行(同一輪之派做夢之前已執行過者; 失敗者照舊於待重試, 下一次輪末重試)
    //  stage(選配)= 'preDream': 輪末之派做夢之前之一次(摘要之列之寫法見 fillLinesOf; 不更新待重試與不重試之失敗之紀錄, 回傳另帶 tasks; 待重試已達上限之列由做夢之後之一次列出)
    //  prior(選配; 輪末之做夢之後之一次所用)= 同一輪之派做夢之前之一次之回傳(results、tasks): 併入本次之結果以記待重試與不重試之失敗(每輪記一次)
    //  停止檔(排程第 545 項; source 'cli' 者): 工作者於取下一個成品之前檢查狀態根之停止檔 STOP(runner.mjs 之 stopFileExists; 與 g_rsi.mjs 之輪次同一個檔); 存在 ⇒ 不再取新成品、已取者做完、正常結束,
    //    回傳帶 stopped = { file(相對專案根)、done(已取而完成之成品數)、rest(未取之成品數) } 並於 lines 寫「因停止檔提前結束」; 未因停止檔而結束者不帶此鍵(與改前相同)
    let fill = async ({ targets = null, postfit = true, ext = true, force = false, nullDraws = null, par = null, runEval = runEvalDefault, storeAfter = true, onEach = null, source = 'cli', backlogSec = 0, member = false, time = false, skip = null, stage = null, prior = null } = {}) => {
        nullDraws = fillDrawsOf(nullDraws)
        let t0 = Date.now()
        let tCap0 = clockOf()
        let now = new Date().toISOString()
        let src = source === 'round' ? 'round' : 'cli'
        cleanFillTmp()
        let fsr = readFillState()
        let prevReg = fsr.registry
        let evaluator = evaluatorFpOf(st)
        let { nodes, skipped } = fillNodesOf()
        //forced: 前次強制重算而失敗者(待重試之 force 欄)續為強制重算, 直到成功
        let plan = planFill({ nodes, diags: diagsOf(toolboxDir), registry: prevReg, evaluator, now, targets, postfit, ext, force, forced: forcedOfRetry(fsr.retry), nullDraws, member: member === true ? memberPlanOf(nodes) : null, time: time === true })
        //skip(輪末之做夢之後之一次): 同一輪之派做夢之前已執行過之項目不再執行(每一項每輪至多一次; 未給者計畫不變)
        let skipPf = isObjF(skip) && Array.isArray(skip.postfit) ? new Set(skip.postfit) : null
        let skipM = isObjF(skip) && Array.isArray(skip.member) ? new Set(skip.member) : null
        if (skipPf || skipM) {
            plan = {
                ...plan,
                tasks: plan.tasks.map((t) => {
                    let pf = t.postfit && !(skipPf && skipPf.has(t.nodeId))
                    let mb = !!t.member && !(skipM && skipM.has(t.nodeId))
                    let fo = t.forced ? { postfit: t.forced.postfit === true && pf, ext: t.forced.ext, ...(t.forced.time === true ? { time: true } : {}), ...(t.forced.member === true && mb ? { member: true } : {}) } : null
                    return { nodeId: t.nodeId, postfit: pf, ext: t.ext, keys: { postfit: pf ? t.keys.postfit : null, ext: t.keys.ext, ...(mb ? { member: t.keys.member } : {}) }, ...(t.time ? { time: true } : {}), ...(mb ? { member: true } : {}), ...(fo && (fo.postfit || fo.ext.length || fo.time || fo.member) ? { forced: fo } : {}) }
                }).filter((t) => t.postfit || t.ext.length > 0 || t.time === true || t.member === true),
            }
        }
        //待補算之一併處理(規則 R-REC-41): 待補算之成品(plan.backlog)依樹之索引之序, 以同一套計畫求其待算(force 不及於此)
        //  待重試之紀錄中之成品不在此列: 來源為輪末而未達上限者已在 targets 內; 來源為命令列或已達上限者照現行只列(輪末不自動重試; 輪末之時長才可預期)
        //  不重試之失敗之紀錄中之成品: 現行之待算之指紋與紀錄相同者不取(重跑結果相同; 計入 nSkipBl), 不同者(診斷修訂、評估器更新、待算項目改變)照常取
        let blTasks = []
        let nSkipBl = 0
        if (Number.isFinite(backlogSec) && backlogSec > 0 && Array.isArray(targets)) {
            let inRetry = new Set(fsr.retry.map((x) => x.id))
            let blIds = new Set([...plan.backlog.postfit, ...Object.values(plan.backlog.ext).flat()].filter((id) => !inRetry.has(id)))
            if (blIds.size) {
                let order = nodes.map((n) => n.id).filter((id) => blIds.has(id))
                let pb = planFill({ nodes, diags: diagsOf(toolboxDir), registry: prevReg, evaluator, now, targets: order, postfit, ext, force: false, forced: null, nullDraws })
                let byId = new Map(pb.tasks.map((x) => [x.nodeId, x]))
                let blRec = new Map(fsr.blocked.map((x) => [x.id, x.sig]))
                for (let tk of order.map((id) => byId.get(id)).filter(Boolean)) {
                    if (blRec.has(tk.nodeId) && blRec.get(tk.nodeId) === fillSigOf(tk)) {
                        nSkipBl++
                        continue
                    }
                    blTasks.push(tk)
                }
            }
        }
        let canonSel = new Map(nodes.map((n) => [n.id, (rsi.store.getNode(n.id).raw.metrics || {}).selHash]))
        //evalAt, 正本之評估時刻(求解窗後段之值另記正本之選集指紋與時刻)
        let evalAt = new Map(nodes.map((n) => [n.id, n.evaluatedAt]))
        let results = []
        //oneBody, 一個成品之執行(errs: 錯誤之文字; kinds: 失敗之分類 'transient' | 'config' | 'capital' | 'integrity' | 'reverify')
        let oneBody = async (task, res, errs, kinds) => {
            let id = task.nodeId
            //補算夾(狀態根之 fill/; 評估之暫存結果檔亦寫於此)
            fs.mkdirSync(path.join(st.rsi.root, FILL_DIR), { recursive: true })
            let wd = path.join(st.records.workDir, id)
            let fpPick = path.join(wd, 'pick.mjs')
            let row = null
            if (task.postfit) {
                //評估之結果檔先寫暫存檔(狀態根之 fill/; 檔名帶行程代號); 成功才改名為 fill/<節點 id>.postfit.json(求解窗後段之完整結果; 與 harness_full.json 同形, 診斷工具可直接讀)—— 失敗時前次之檔照留
                let fpOut = path.join(st.rsi.root, FILL_DIR, `${id}.postfit.tmp-${process.pid}.json`)
                rmQuiet(fpOut)
                let rr = null
                let tRun = Date.now()
                try {
                    rr = await runEval({ nodeId: id, kind: 'postfit', args: ['--pick', fpPick, '--mode', 'full', '--period', 'postfit', '--out', fpOut, '--no-log'] })
                }
                catch (err) {
                    rr = { code: null, timeout: false, error: getErrorMessage(err) || 'Error' }
                }
                let o = readJson(fpOut, null)
                //採信之條件: 未逾時、離開碼 0、結果檔為本次之輸出(修改時刻不早於本次之起算)、形狀相符(postfitRowOf)
                let why = null
                try {
                    if (rr && rr.timeout) {
                        why = '逾時'
                        throw new Error(why)
                    }
                    if (!rr || rr.code !== 0) {
                        why = String((o && o.error) || (rr && rr.error) || `離開碼 ${rr ? rr.code : '—'}`)
                        throw new Error(why)
                    }
                    if (!freshSince(fpOut, tRun)) {
                        why = '結果檔不是本次之輸出(未寫出或早於本次之起算)'
                        throw new Error(why)
                    }
                    row = postfitRowOf(o)
                    //目標被他行程短暫占用者重試至多 3 次(共約 0.3 秒); 仍不成者原檔不變, 記為暫時性失敗(訊息固定、不帶路徑)
                    chkFsResult(fsRenameFileSafe(fpOut, postfitFileOf(st.rsi.root, id), { overwrite: true }), 'can not write postfit result file')
                    res.postfit = 'ok'
                }
                catch (err) {
                    row = null
                    rmQuiet(fpOut)
                    res.postfit = 'failed'
                    kinds.push(failKindOf(rr, o))
                    errs.push(`求解窗後段:${cutText(String(why || (o && o.error) || (rr && rr.error) || getErrorMessage(err) || `離開碼 ${rr ? rr.code : '—'}`).split('\n')[0], 200)}`)
                }
            }
            let got = {}
            //擴充診斷與時間誤差共用同一次完整評估(時間誤差之補入: 規則 R-EV-64); 只補時間誤差者不載入任何診斷(--ext-only none)
            let gotTime = null
            let head = task.ext.length ? '擴充診斷' : '時間誤差'
            if (task.ext.length || task.time) {
                let fpOut = path.join(st.rsi.root, FILL_DIR, `${id}.extfill.tmp-${process.pid}.json`)
                rmQuiet(fpOut)
                let rr = null
                let tRun = Date.now()
                try {
                    rr = await runEval({ nodeId: id, kind: task.ext.length ? 'ext' : 'time', args: ['--pick', fpPick, '--mode', 'full', ...(nullDraws !== null ? ['--null', String(nullDraws)] : []), '--ext-only', task.ext.length ? task.ext.join(',') : 'none', '--out', fpOut, '--no-log'] })
                }
                catch (err) {
                    rr = { code: null, timeout: false, error: getErrorMessage(err) || 'Error' }
                }
                let o = readJson(fpOut, null)
                //採信之條件: 未逾時、離開碼 0、結果檔為本次之輸出
                let fresh = freshSince(fpOut, tRun)
                rmQuiet(fpOut)
                if ((rr && rr.timeout) || !rr || rr.code !== 0 || !fresh || !o || o.ok !== true || !isObjF(o.metrics)) {
                    kinds.push(failKindOf(rr, o))
                    errs.push(`${head}:${rr && rr.timeout ? '逾時' : cutText(String((o && o.error) || (rr && rr.error) || (rr && rr.code !== 0 ? `離開碼 ${rr.code}` : (!fresh ? '結果檔不是本次之輸出(未寫出或早於本次之起算)' : `離開碼 ${rr ? rr.code : '—'}`))).split('\n')[0], 200)}`)
                }
                else if (o.metrics.selHash !== canonSel.get(id)) {
                    kinds.push('reverify')
                    errs.push(`${head}:選集指紋與正本不同(${o.metrics.selHash} vs ${canonSel.get(id)}):評估器或成品已變,未併入`)
                }
                else {
                    //診斷之輸出為 { error } 者(診斷本身拋錯; 評估器以 { error } 記之)記為該診斷之失敗、不補入、不快取
                    let errNames = []
                    //missNames: 輸出內無此診斷之值(不是物件)者 —— 部分缺值亦記為失敗(暫時性; 入待重試), 不只是全部缺值之情形(獨立複審所見: 原只處理全部缺值, 部分缺值之成品無失敗分類而不入待重試)
                    let missNames = []
                    for (let nm of task.ext) {
                        let v = isObjF(o.metrics.ext) ? o.metrics.ext[nm] : undefined
                        if (isObjF(v) && v.error === undefined) {
                            got[nm] = v
                        }
                        else if (isObjF(v)) {
                            errNames.push(`${nm}(${cutText(String(v.error).split('\n')[0], 80)})`)
                        }
                        else {
                            missNames.push(nm)
                        }
                    }
                    if (errNames.length) {
                        kinds.push('transient')
                        errs.push(`擴充診斷:重放之輸出為錯誤:${errNames.join('、')}`)
                    }
                    if (missNames.length) {
                        kinds.push('transient')
                        errs.push(`擴充診斷:重放之輸出無所指之診斷(${missNames.join('、')})`)
                    }
                    if (task.time) {
                        let why = timeMissOf(rsi.store.getNode(id).raw.metrics, o.metrics)
                        if (why === null) {
                            gotTime = o.metrics
                        }
                        else {
                            kinds.push('reverify')
                            errs.push(`時間誤差:${why}`)
                        }
                    }
                }
                if (task.time) {
                    res.time = gotTime ? 'ok' : 'failed'
                }
                res.ext = { ok: task.ext.filter((nm) => got[nm]), failed: task.ext.filter((nm) => !got[nm]) }
            }
            //成員穩健性(規則 R-REC-51): 各半庫依序一次完整評估(評估器之 --member <鹽>:<半>; 帶等號之寫法會被拒 ⇒ 以空白分隔); 任一次失敗即止、整項失敗(失敗之分類同上)
            //  採信之條件: 未逾時、離開碼 0、結果檔為本次之輸出、ok 且 member.tag 與所給者相同; 讀數 = verifyMember.mjs 之 memberRowOf(正本之 metrics 為全庫之內容之來源)
            let mrow = null
            //讀數依近期活躍度版之診斷者(鍵帶 diag; fillPlan.mjs 之 memberKeyOf)且同任務補該診斷(task.ext 含)者: 全庫之值須取本次補得之診斷之值(其併入樹在本任務之後段; 樹上仍為舊版),
            //  各半取現行之診斷 —— 兩者同版才有意義; 該診斷於本次未補入(失敗)者不算讀數(整項失敗; 與該診斷之失敗同入待重試, 下一次一併重算)
            let memberDep = !!(task.member && isObjF(task.keys) && isObjF(task.keys.member) && task.keys.member.diag !== undefined)
            let diagNew = memberDep && task.ext.includes(RECENT_DIAG) ? got[RECENT_DIAG] : undefined
            if (memberDep && task.ext.includes(RECENT_DIAG) && !diagNew) {
                res.member = 'failed'
                kinds.push('transient')
                errs.push(`成員穩健性:同任務之擴充診斷 ${RECENT_DIAG} 未補入,讀數待其補入後再算`)
            }
            else if (task.member) {
                let tags = memberTagsOf(mcfg)
                let halves = []
                for (let tag of tags) {
                    let fpOut = path.join(st.rsi.root, FILL_DIR, `${id}.member.tmp-${process.pid}.json`)
                    rmQuiet(fpOut)
                    let rr = null
                    let tRun = Date.now()
                    try {
                        rr = await runEval({ nodeId: id, kind: 'member', args: ['--pick', fpPick, '--mode', 'full', '--null', String(mcfg.nullDraws), '--ext-only', RECENT_DIAG, '--member', tag, '--out', fpOut, '--no-log'] })
                    }
                    catch (err) {
                        rr = { code: null, timeout: false, error: getErrorMessage(err) || 'Error' }
                    }
                    let o = readJson(fpOut, null)
                    let fresh = freshSince(fpOut, tRun)
                    rmQuiet(fpOut)
                    let why = null
                    if (rr && rr.timeout) {
                        why = '逾時'
                    }
                    else if (!rr || rr.code !== 0) {
                        why = String((o && o.error) || (rr && rr.error) || `離開碼 ${rr ? rr.code : '—'}`)
                    }
                    else if (!fresh) {
                        why = '結果檔不是本次之輸出(未寫出或早於本次之起算)'
                    }
                    else if (!o || o.ok !== true || !isObjF(o.metrics) || !isObjF(o.member) || o.member.tag !== tag) {
                        why = '結果檔不是該半庫之評估(member 之標記不符)'
                    }
                    if (why) {
                        kinds.push(failKindOf(rr, o))
                        errs.push(`成員穩健性(${tag}):${cutText(why.split('\n')[0], 200)}`)
                        break
                    }
                    halves.push({ tag, n: o.member.n, metrics: o.metrics })
                }
                if (halves.length === tags.length) {
                    let cn = rsi.store.getNode(id)
                    let cm = cn && cn.raw && isObjF(cn.raw.metrics) ? cn.raw.metrics : {}
                    mrow = memberRowOf(diagNew ? { ...cm, ext: { ...(isObjF(cm.ext) ? cm.ext : {}), [RECENT_DIAG]: diagNew } } : cm, halves, mcfg)
                    res.member = 'ok'
                    res.memberHit = memberHintOf(mrow, mcfg) !== null
                }
                else {
                    res.member = 'failed'
                }
            }
            let gotNames = Object.keys(got)
            if (gotTime) {
                let geoNote = mergeTime(id, gotTime)
                if (geoNote) {
                    res.timeNote = geoNote
                }
            }
            if (row || gotNames.length || mrow) {
                let at = new Date().toISOString()
                let doc = fillDocOf(readFill(st.rsi.root, id), { nodeId: id, at, ...(row ? { postfit: { key: task.keys.postfit, row, canon: { selHash: typeof canonSel.get(id) === 'string' ? canonSel.get(id) : null, at: evalAt.get(id) || null } } } : {}), ...(gotNames.length ? { ext: Object.fromEntries(gotNames.map((nm) => [nm, { key: task.keys.ext[nm], value: got[nm] }])) } : {}), ...(mrow ? { member: { key: task.keys.member, row: mrow, canon: { selHash: typeof canonSel.get(id) === 'string' ? canonSel.get(id) : null, at: evalAt.get(id) || null } } } : {}) })
                //寫入之序: 先併入樹與節點文件、最後才寫補算檔 —— 計畫見補算檔有同鍵之值即判現行, 補算檔先寫而併入失敗者, 樹上之舊值就不再修正;
                //  反向之失敗(已併入而補算檔未寫成)⇒ 下一次重算一次, 結果相同
                if (gotNames.length) {
                    let surf = mergeExt(id, got)
                    res.board = surf.cells.map((c) => `${c.name} ${c.value}`).join('、')
                }
                if (row) {
                    mergePostfit(id, doc.postfit)
                }
                if (mrow) {
                    mergeMember(id, doc.member)
                }
                writeJsonAtomic(fillFileOf(st.rsi.root, id), doc)
            }
        }
        //one, 一個成品之執行之包裝: 整段攔截 —— 寫檔失敗(檔被占用、磁碟滿)等拋錯一律轉為該成品之失敗(入待重試), 不拋出; 工作者因而皆跑完才返回
        let one = async (task, order) => {
            let id = task.nodeId
            //member: 只在任務有成員穩健性之項目時才帶此鍵(其餘之結果之形與未加入本項時相同)
            let res = { order, nodeId: id, postfit: null, ext: { ok: [], failed: [] }, error: null, ...(task.time ? { time: null } : {}), ...(task.member ? { member: null } : {}) }
            let errs = []
            let kinds = []
            try {
                await oneBody(task, res, errs, kinds)
            }
            catch (err) {
                errs.push(`執行中斷:${cutText(getErrorMessage(err).split('\n')[0], 200)}`)
                kinds.push('transient')
                //中斷之處可能在寫入補算檔之前 ⇒ 該成品之各項一律記為失敗(保守; 已寫入而仍現行者, 待重試之重算計畫會將之移除)
                if (task.postfit) {
                    res.postfit = 'failed'
                }
                res.ext = { ok: [], failed: task.ext.slice() }
                if (task.time) {
                    res.time = 'failed'
                }
                if (task.member) {
                    res.member = 'failed'
                    delete res.memberHit
                }
            }
            res.error = errs.length ? errs.join(';') : null
            //kind: 有暫時性之失敗者 'transient'(入待重試); 只有重跑結果相同之失敗或須重驗者為其類(不入待重試); 無失敗為 null
            res.kind = kinds.includes('transient') ? 'transient' : (FILL_NO_RETRY_KINDS.find((k) => kinds.includes(k)) || null)
            log(`附算 ${id.slice(0, 8)}: ${[task.postfit ? `求解窗後段 ${res.postfit === 'ok' ? '成功' : '失敗'}` : null, task.ext.length ? `擴充診斷 補入 ${res.ext.ok.join('、') || '無'}${res.ext.failed.length ? `、失敗 ${res.ext.failed.join('、')}` : ''}` : null, task.time ? `時間誤差 ${res.time === 'ok' ? `補入${res.timeNote ? `(${res.timeNote})` : ''}` : '失敗'}` : null, task.member ? `成員穩健性 ${res.member === 'ok' ? `成功${res.memberHit ? '(命中成員依賴之提示)' : ''}` : '失敗'}` : null].filter(Boolean).join(';')}${res.error ? `(${cutText(res.error, 200)})` : ''}`)
            results.push(res)
        }
        //併行數: 依 fillParOf(跨套件規格 K3、K4、K7: 無效用預設、數字字串轉型、上限 8)
        let nPar = fillParOf(par)
        let next = 0
        //本次之待算在前、待補算在後(規則 R-REC-41); 待補算之一項只在自本次之起算未達 backlogSec 秒時才取(已開始者照常完成)
        let nMain = plan.tasks.length
        let tasks = blTasks.length ? [...plan.tasks, ...blTasks] : plan.tasks
        let capped0 = () => next >= nMain && clockOf() - tCap0 >= backlogSec * 1000
        //停止檔(排程第 545 項; R-RUN-12): 命令列之補算(source 'cli'; g_rsi.mjs --mode fill)之工作者於取下一個成品之前檢查狀態根之停止檔 STOP(與 g_rsi.mjs 之輪次同一個檔、同一個檢查函數 stopFileExists);
        //  存在 ⇒ 不再取新成品(已取者做完; 每個成品算完即寫入, 未取者留為待補算, 下次補算再取)、正常結束(回傳 stopped = { done, rest }, 摘要寫明);
        //  輪末之附算(source 'round')不檢: 停止檔之語意是「跑完本輪後停下」, 輪末之附算屬該輪(下一輪開始前才檢查)
        let stopCheck = src === 'cli'
        let stopHit = false
        //暫停檔(2026-12-11; PAUSE = 停在下一個安全點): 命令列之補算同停止檔之時點檢查(取下一個成品之前); 回傳之 stopped 指暫停檔、摘要寫「因暫停檔提前結束」
        let pauseHit = false
        await Promise.all(Array.from({ length: Math.min(nPar, tasks.length) }, async (_, w) => {
            while (next < tasks.length && !capped0()) {
                //資源閘之等待之前先檢查(停止檔已存在者不必再等閘)
                if (stopCheck && stopFileExists(st.rsi.root)) {
                    stopHit = true
                    break
                }
                if (stopCheck && pauseFileExists(st.rsi.root)) {
                    pauseHit = true
                    break
                }
                if (w > 0) {
                    try {
                        await monitor.wait(`附算 併行 #${w + 1}`)
                    }
                    catch (err) {}
                    if (next >= tasks.length || capped0()) {
                        break
                    }
                }
                //取下一個成品之前再檢查(資源閘之等待之後、取用之前: 等待期間才建立之停止檔亦擋得住)
                if (stopCheck && stopFileExists(st.rsi.root)) {
                    stopHit = true
                    break
                }
                if (stopCheck && pauseFileExists(st.rsi.root)) {
                    pauseHit = true
                    break
                }
                let i = next++
                await one(tasks[i], i)
                if (typeof onEach === 'function') {
                    try {
                        onEach()
                    }
                    catch (err) {}
                }
            }
        }))
        results.sort((a, b) => a.order - b.order)
        //節點文件之求解窗後段之列之補回: 重驗(reverify)以新之摘要重寫節點文件而未帶此列 ⇒ 補算檔有現行之值(鍵與現況相同)而節點文件之 harness.postfit 不同或摘要無此列者,
        //  只重寫節點文件(不評估、不動補算檔與樹); 全部已執行之節點皆核(不限本次之範圍); 失敗不影響附算
        let docFixed = []
        let nsFix = []
        try {
            nsFix = fillNodesOf().nodes
            for (let n of nsFix) {
                let pf = postfitOfFill(n.fill, { pick: n.pickHash, evaluator }, n.selHash)
                let d = pf ? records.getNodeDoc(n.id) : null
                if (!pf || !d || !d.harness) {
                    continue
                }
                let has = isObjF(d.harness.postfit) && d.harness.postfit.at === pf.at && Array.isArray(d.harness.summary) && d.harness.summary.some((s) => String(s).startsWith(POSTFIT_HEAD))
                if (!has) {
                    mergePostfit(n.id, n.fill.postfit)
                    docFixed.push(n.id)
                }
            }
        }
        catch (err) {
            log(`附算之節點文件之補回失敗(不影響附算): ${cutText(getErrorMessage(err), 200)}`)
        }
        //成員穩健性之值之補回(規則 R-REC-51; 同上): 補算檔有現行之值(鍵與現況相同、所記之正本之選集指紋相容)而節點文件之 harness.member 不同或迴圈判讀無其列、或樹之 raw.member 不同者 ⇒ 只重寫(不評估、不動補算檔);
        //  重驗(reverify)以新之迴圈判讀重寫節點文件而未帶此列、重做之成品與前次逐位相同而樹為新節點者皆由此補回; 成員穩健性關閉者不核; 失敗不影響附算
        let memberFixed = []
        if (mcfg) {
            try {
                let sig = memberSigOf(mcfg)
                //鍵與計畫同一來源(memberKeyOf): 讀數依近期活躍度版之診斷者另帶該診斷之內容雜湊(診斷檔不存在者 null)
                let dgHash = (diagsOf(toolboxDir).find((x) => x.name === RECENT_DIAG) || {}).hash
                for (let n of nsFix) {
                    let fm = memberOfFill(n.fill, memberKeyOf({ pick: n.pickHash, evaluator, sig, dep: memberRecentCapableOf(rsi.store.getNode(n.id)), diag: dgHash === undefined ? null : dgHash }), n.selHash)
                    if (!fm) {
                        continue
                    }
                    let d = records.getNodeDoc(n.id)
                    let tn = rsi.store.getNode(n.id)
                    let okDoc = !d || !d.harness || (isObjF(d.harness.member) && d.harness.member.at === fm.at && Array.isArray(d.harness.notes) && d.harness.notes.some((s) => String(s).startsWith(MEMBER_HEAD)))
                    let okTree = !!(tn && tn.raw && isObjF(tn.raw.member) && tn.raw.member.at === fm.at && tn.raw.member.selHash === n.selHash)
                    if (!okDoc || !okTree) {
                        mergeMember(n.id, n.fill.member)
                        memberFixed.push(n.id)
                    }
                }
            }
            catch (err) {
                log(`附算之成員穩健性之補回失敗(不影響附算): ${cutText(getErrorMessage(err), 200)}`)
            }
        }
        //同一輪之兩次(規則 R-REC-51): 派做夢之前之一次(stage 'preDream')不更新待重試與不重試之失敗之紀錄(其結果不計入 ⇒ 紀錄只依前次);
        //  做夢之後之一次以 prior(派做夢之前之一次之 results 與 tasks)併入本次之結果再記 —— 同一成品之兩次之項目合為一筆(各項取執行了該項之一次之結果; 分類: 任一為暫時性者為暫時性),
        //  每輪記一次(同改前之一次附算: 連續失敗之次數每輪至多 +1、不重試之失敗之指紋涵蓋兩次之失敗之項目); 未給 prior 者(命令列、extFill)與改前相同
        let preRun = stage === 'preDream'
        //  併入之範圍: 只併 skip 所列者(派做夢之前之結果仍屬現行之成品)且仍在附算之節點之列者 —— 做夢判重做者(成品已換; 不在 skip)與做夢刪除者之舊結果與現行之成品無關,
        //  不併(否則舊成品之失敗入回傳之 blocked 與摘要之「附算之失敗而不重試」之列); 未給 skip 者(直接呼叫)全併
        let carriedIds = skipPf || skipM ? new Set([...(skipPf || []), ...(skipM || [])]) : null
        let liveIds = new Set(nodes.map((n) => n.id))
        let keepPr = (x) => liveIds.has(x.nodeId) && (carriedIds === null || carriedIds.has(x.nodeId))
        let pr0 = !preRun && isObjF(prior) && Array.isArray(prior.results) && Array.isArray(prior.tasks) ? prior : null
        let pr = pr0 ? { ...pr0, results: pr0.results.filter(keepPr), tasks: pr0.tasks.filter(keepPr) } : null
        let mergeRes = (cur, prev) => {
            let byP = new Map(prev.map((x) => [x.nodeId, x]))
            let seen = new Set(cur.map((x) => x.nodeId))
            let out = cur.map((x) => {
                let p = byP.get(x.nodeId)
                if (!p) {
                    return x
                }
                let ks = [p.kind, x.kind].filter(Boolean)
                return { ...x, postfit: x.postfit !== null ? x.postfit : p.postfit, ...(x.time !== undefined || p.time !== undefined ? { time: x.time !== undefined ? x.time : p.time } : {}), ...(x.member !== undefined || p.member !== undefined ? { member: x.member !== undefined ? x.member : p.member } : {}), error: [p.error, x.error].filter(Boolean).join(';') || null, kind: ks.includes('transient') ? 'transient' : (ks[0] || null) }
            })
            return [...out, ...prev.filter((p) => !seen.has(p.nodeId))]
        }
        let mergeTasks = (cur, prev) => {
            let byP = new Map(prev.map((t) => [t.nodeId, t]))
            let seen = new Set(cur.map((t) => t.nodeId))
            let out = cur.map((t) => {
                let p = byP.get(t.nodeId)
                if (!p) {
                    return t
                }
                let km = t.keys.member || p.keys.member
                let fo = { postfit: !!((t.forced && t.forced.postfit) || (p.forced && p.forced.postfit)), ext: t.forced ? t.forced.ext : [], ...((t.forced && t.forced.time) || (p.forced && p.forced.time) ? { time: true } : {}), ...((t.forced && t.forced.member) || (p.forced && p.forced.member) ? { member: true } : {}) }
                return { nodeId: t.nodeId, postfit: t.postfit || p.postfit, ext: t.ext, keys: { postfit: t.keys.postfit || p.keys.postfit, ext: t.keys.ext, ...(km ? { member: km } : {}) }, ...(t.time || p.time ? { time: true } : {}), ...(t.member || p.member ? { member: true } : {}), ...(fo.postfit || fo.ext.length || fo.time || fo.member ? { forced: fo } : {}) }
            })
            return [...out, ...prev.filter((p) => !seen.has(p.nodeId))]
        }
        let resB = preRun ? [] : (pr ? mergeRes(results, pr.results) : results)
        let tasksB = preRun ? [] : (pr ? mergeTasks(tasks, pr.tasks) : tasks)
        //待重試: 候選 = 前次之待重試 ∪ 本次有暫時性失敗者(重跑結果相同之失敗與須重驗者不入, 另列 blocked); 以完整選項(求解窗後段 + 全部診斷)對候選重算一次計畫, 仍有待算者才留
        //  本次失敗者之次數 +1、記最後之錯誤與本次之來源; 前次之待重試而本次未失敗者沿用其次數與來源(只做部分項目而其他項仍待算者照留, 已不需計算者移除)
        let alive = new Set(nodes.map((n) => n.id))
        let prevRetry = new Map(fsr.retry.map((x) => [x.id, x]))
        let failT = new Map(resB.filter((x) => x.kind === 'transient').map((x) => [x.nodeId, x]))
        let blocked = resB.filter((x) => FILL_NO_RETRY_KINDS.includes(x.kind)).map((x) => ({ id: x.nodeId, kind: x.kind, error: x.error }))
        let blockedIds = new Set(blocked.map((x) => x.id))
        let cand = [...new Set([...prevRetry.keys(), ...failT.keys()])].filter((id) => alive.has(id) && !blockedIds.has(id))
        //待重試之 force 欄(強制重算而失敗者續為強制重算, 直到成功): 以前次所記者為底; 本次已執行之項目以本次之結果取代 ——
        //  因強制(--force 或前次之 force 欄)而計畫、且本次失敗者記入, 成功者移除; 本次未執行之項目(不在本次之範圍、或本次之選項未含)沿用
        //  不採「寫回節點文件原內容」: 寫回本身可能於同一故障下再失敗, 且不收斂(樹與節點文件仍須再算一次)
        let forceNext = new Map()
        for (let [id, p0] of prevRetry) {
            if (p0.force) {
                forceNext.set(id, { postfit: p0.force.postfit === true, ext: new Set(p0.force.ext || []), time: p0.force.time === true, member: p0.force.member === true })
            }
        }
        {
            let resById = new Map(resB.map((x) => [x.nodeId, x]))
            for (let tk of tasksB) {
                let x = resById.get(tk.nodeId)
                if (!x) {
                    continue
                }
                let cur = forceNext.get(tk.nodeId) || { postfit: false, ext: new Set(), time: false, member: false }
                let fo = tk.forced || { postfit: false, ext: [] }
                if (tk.postfit) {
                    cur.postfit = fo.postfit === true && x.postfit === 'failed'
                }
                if (tk.time) {
                    cur.time = fo.time === true && x.time === 'failed'
                }
                if (tk.member) {
                    cur.member = fo.member === true && x.member === 'failed'
                }
                for (let nm of tk.ext) {
                    if (fo.ext.includes(nm) && x.ext.failed.includes(nm)) {
                        cur.ext.add(nm)
                    }
                    else {
                        cur.ext.delete(nm)
                    }
                }
                forceNext.set(tk.nodeId, cur)
            }
        }
        let forceOfId = (id) => {
            let c = forceNext.get(id)
            return c ? forceOf({ postfit: c.postfit, ext: [...c.ext], time: c.time, member: c.member }) : null
        }
        let pendingIds = null
        try {
            let forced2 = Object.fromEntries(cand.map((id) => [id, forceOfId(id)]).filter((x) => x[1]))
            //完整選項: 本次計畫成員穩健性者(member: true 且開啟)另含之(規則 R-REC-51); 未計畫者(--mode fill --no-member、extFill 與直接呼叫 fill 而未給 member 者)只看強制重算而失敗者(force.member; memberDue)
            //  (原: 未計畫者一律不含 ⇒ 待重試中只有 force.member 者被移出, 其後不再強制重算, 沿用強制重算前之舊值; 規則 R-REC-34 之「直到成功」)
            let isMemberForced = (id) => !!(forced2[id] && forced2[id].member)
            let ns2 = fillNodesOf().nodes
            let p2 = planFill({ nodes: ns2, diags: diagsOf(toolboxDir), registry: plan.registry, evaluator, now, targets: cand, postfit: true, ext: true, force: false, forced: forced2, member: member === true || cand.some(isMemberForced) ? memberPlanOf(ns2) : null, time: true })
            let memberDue = (x) => x.member === true && (member === true || isMemberForced(x.nodeId))
            //時間誤差(規則 R-EV-64): 本次計畫此項者、或強制重算而失敗者(force.time)才以之留在待重試; 其餘(輪末之附算: 樹上無現行之值者)不因此項而留
            let timeDue = (x) => x.time === true && (time === true || !!(forced2[x.nodeId] && forced2[x.nodeId].time))
            //設定關閉成員穩健性者(mcfg 為 null)無從計畫此項: 強制重算而失敗者(force.member)照留, 與 --no-member 同一處置(原: 移出, 重新開啟後不再強制重算)
            let memberOff = mcfg ? [] : cand.filter(isMemberForced)
            pendingIds = new Set([...p2.tasks.filter((x) => x.postfit || x.ext.length > 0 || memberDue(x) || timeDue(x)).map((x) => x.nodeId), ...memberOff])
        }
        catch (err) {
            log(`附算之待重試之重算失敗(照留候選): ${cutText(getErrorMessage(err), 200)}`)
        }
        let retryInfo = cand.filter((id) => pendingIds === null || pendingIds.has(id)).sort().map((id) => {
            let f = failT.get(id)
            let p0 = prevRetry.get(id)
            let fc = forceOfId(id)
            return { ...(f ? { id, n: (p0 ? p0.n : 0) + 1, last: f.error, source: src } : { id, n: p0.n, last: p0.last, source: p0.source }), ...(fc ? { force: fc } : {}) }
        })
        let retry = retryInfo.map((x) => x.id)
        let capped = retryInfo.filter((x) => x.n >= FILL_RETRY_MAX).map((x) => x.id)
        //不重試之失敗之紀錄(規則 R-REC-41): 前次之紀錄為底; 本次得不重試之失敗者以該次失敗之項目之指紋記入(取代舊者);
        //  其後以完整選項(求解窗後段 + 全部診斷)對紀錄中之成品重算一次計畫(本次寫入後之現況): 已不需計算(現行)或已不在附算之節點之列(樹上無、或無成品檔)者不在其 tasks ⇒ 移除, 其餘沿用(重算失敗者照留)
        let blMap = new Map(fsr.blocked.map((x) => [x.id, x]))
        {
            let taskById = new Map(tasksB.map((x) => [x.nodeId, x]))
            for (let x of resB.filter((r) => FILL_NO_RETRY_KINDS.includes(r.kind))) {
                let tk = taskById.get(x.nodeId)
                //只有時間誤差之項目失敗者不記(輪末不計畫此項, 無從以指紋比對; 下一次 --mode fill 依樹之現況再列入)
                if (tk && (x.postfit === 'failed' || x.ext.failed.length > 0 || x.member === 'failed')) {
                    blMap.set(x.nodeId, { id: x.nodeId, kind: x.kind, sig: fillSigOf(tk, { postfit: x.postfit === 'failed', ext: x.ext.failed, member: x.member === 'failed' }) })
                }
            }
        }
        if (blMap.size) {
            try {
                let ns3 = fillNodesOf().nodes
                let p3 = planFill({ nodes: ns3, diags: diagsOf(toolboxDir), registry: plan.registry, evaluator, now, targets: [...blMap.keys()], postfit: true, ext: true, force: false, forced: null, member: member === true ? memberPlanOf(ns3) : null })
                let still = new Set(p3.tasks.map((x) => x.nodeId))
                for (let id of [...blMap.keys()]) {
                    if (!still.has(id)) {
                        blMap.delete(id)
                    }
                }
            }
            catch (err) {
                log(`附算之不重試之失敗之紀錄之重算失敗(照留): ${cutText(getErrorMessage(err), 200)}`)
            }
        }
        let blockedInfo = [...blMap.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        //狀態檔: 原子寫入
        //  內容(去更新時刻)與前次相同、且前次之檔可讀者不改寫(無待算時狀態檔不每輪改寫)
        //  不重試之失敗之紀錄(blocked)為選配之欄: 無紀錄者不寫此欄; 比較時前次無此欄者視為空(⇒ 無此類失敗且舊檔無此欄者不改寫)
        //  寫入失敗不拋出(全部評估已完成; 已算之結果照常回傳、共同儲存區照常重產), 記於回傳之 stateError 與摘要
        let stOld = fsr.note ? null : readJson(fpFillState, null)
        let stSame = isObjF(stOld) && JSON.stringify([stOld.schema, stOld.evaluator, stOld.registry, stOld.retry, stOld.blocked === undefined ? [] : stOld.blocked]) === JSON.stringify(['arsi.fillState/1', evaluator, plan.registry, retryInfo, blockedInfo])
        let stateError = null
        if (!stSame) {
            try {
                writeJsonAtomic(fpFillState, { schema: 'arsi.fillState/1', updatedAt: new Date().toISOString(), evaluator, registry: plan.registry, retry: retryInfo, ...(blockedInfo.length ? { blocked: blockedInfo } : {}) })
            }
            catch (err) {
                stateError = cutText((getErrorMessage(err) || 'Error').split('\n')[0], 200)
                log(`附算之狀態檔未寫成: ${stateError}`)
            }
        }
        let sec = (Date.now() - t0) / 1000
        //待補算之一併處理之結果(規則 R-REC-41): 已取之待補算之成品移出 backlog(成功者已現行; 失敗者依其分類入待重試或另列); 未取者照列 —— 無待補算之一併處理者 backlog 與改前相同
        let blDone = new Set(tasks.slice(nMain, Math.max(nMain, Math.min(next, tasks.length))).map((x) => x.nodeId))
        //取用之待補算中失敗者之個數(求解窗後段或任一診斷失敗者; 不分暫時性或重跑結果相同; 本次之範圍內之成品之失敗不計): 摘要於其不為 0 時不寫「已補齊」、改註此數(規則 R-REC-41 ⑦; fillLinesOf)
        let nFailBl = results.filter((x) => blDone.has(x.nodeId) && (x.postfit === 'failed' || (x.ext && x.ext.failed.length > 0))).length
        //  成員穩健性之待補算(規則 R-REC-51; 有者才帶)一併處理不取 ⇒ 照列
        let backlog = blDone.size ? { postfit: plan.backlog.postfit.filter((id) => !blDone.has(id)), ext: Object.fromEntries(Object.entries(plan.backlog.ext).map(([nm, ids]) => [nm, ids.filter((id) => !blDone.has(id))])), ...(plan.backlog.member ? { member: plan.backlog.member } : {}) } : plan.backlog
        let out = { evaluator, source: src, par: nPar, plan: { nTasks: nMain + blDone.size, nCurrent: plan.nCurrent }, results: results.map(({ order, ...x }) => x), ...(preRun ? { tasks } : {}), backlog, skipped, retry, retryInfo, capped, blocked, ...(fsr.note ? { stateNote: fsr.note } : {}), ...(stateError ? { stateError } : {}), ...(stopHit ? { stopped: { file: rel(stopFileOf(st.rsi.root)), done: next, rest: tasks.length - next } } : {}), ...(pauseHit && !stopHit ? { stopped: { file: rel(pauseFileOf(st.rsi.root)), done: next, rest: tasks.length - next, pause: true } } : {}), sec, ...(blTasks.length || nSkipBl ? { backlogRun: { n: blDone.size, rest: blTasks.length - blDone.size, capSec: backlogSec, ...(nSkipBl ? { skipped: nSkipBl } : {}), ...(nFailBl ? { failed: nFailBl } : {}) } } : {}) }
        out.lines = fillLinesOf(out, stage === 'preDream' ? { stage } : {})
        //因停止檔提前結束(排程第 545 項): 摘要寫明停止檔之位置與已完成 / 未完成之成品數(未完成者留為待補算; 刪除停止檔後重跑 --mode fill 即續)
        if (stopHit) {
            out.lines.push(stopLineOf(out.stopped))
        }
        else if (pauseHit) {
            out.lines.push(stopLineOf(out.stopped))
        }
        //其餘之摘要: 待重試已達上限者(只列、不再於輪末自動重試; 派做夢之前之一次不列 —— 由同一輪做夢之後之一次列出)、不入待重試之失敗、狀態檔之重建與未寫成
        if (capped.length && stage !== 'preDream') {
            out.lines.push(`附算之待重試已達上限(連續失敗 ${FILL_RETRY_MAX} 次;只列、不再於輪末自動重試,以 \`node g_rsi.mjs --mode fill --only <id>\` 個別處理):${capped.map((id) => id.slice(0, 8)).join('、')}`)
        }
        if (blocked.length) {
            let whyOf = { reverify: '須重驗:選集指紋或組成對照之值與正本不同', capital: '持倉超過研究用本金', integrity: '內建物件被改(完整性檢查未過)', config: '參數或設定不合' }
            out.lines.push(`附算之失敗而不重試:${blocked.map((x) => `${x.id.slice(0, 8)}(${whyOf[x.kind]})`).join('、')}`)
        }
        if (fsr.note) {
            out.lines.push(fsr.note)
        }
        if (stateError) {
            out.lines.push(`**附算之狀態檔未寫成**(${stateError}):本次已算 ${results.length} 個成品,成功者之補算檔與節點文件已寫入;診斷之登錄與待重試未更新(本次之失敗者未記入待重試)`)
        }
        if (docFixed.length) {
            out.docFixed = docFixed
            out.lines.push(`附算:補回節點文件之求解窗後段之列 ${docFixed.length} 個(節點文件未帶而補算檔有現行之值;未評估):${docFixed.map((id) => id.slice(0, 8)).join('、')}`)
        }
        if (memberFixed.length) {
            out.memberFixed = memberFixed
            out.lines.push(`附算:補回成員穩健性之值 ${memberFixed.length} 個(節點文件或樹未帶而補算檔有現行之值;未評估):${memberFixed.map((id) => id.slice(0, 8)).join('、')}`)
        }
        if (storeAfter) {
            //補算檔與狀態檔已寫 ⇒ 兩者之失敗皆不使附算拋出: 看板寫不成者記 store.boardFailed(共同儲存區照常重產), 共同儲存區產生失敗者記 store.error
            try {
                let b = writeBoard()
                let ps = await buildPickStore(st)
                out.store = { ok: true, n: ps.n, ...(b.boardFailed ? { boardFailed: true } : {}) }
            }
            catch (err) {
                out.store = { ok: false, error: cutText((getErrorMessage(err) || 'Error').split('\n')[0], 200) }
                log(`附算後之共同儲存區產生失敗: ${out.store.error}`)
            }
        }
        return out
    }

    //extFill, 擴充診斷之補算(規則 R-REC-27): 共用工具區新增(或改寫)擴充診斷後, 既有節點要到下一次完整評估才有其值 ——
    //  對樹上已執行、而 raw.metrics.ext 缺所指診斷(或其值已過時: 該診斷於正本之評估之後被改寫; 規則 R-REC-34 之診斷之登錄)之節點, 以現行評估器重放其成品(完整評估; 只載入所缺之診斷), 核對選集指紋與正本相同後,
    //  **只把該診斷之輸出併入** raw.metrics.ext 與節點文件(看板值、提示、子集隨之生效); 不動數字、分數、階梯、旗標與其餘迴圈檢查
    //  指紋不同者(評估器或成品已變)不併入並列出 —— 那是 reverify 之事
    //  補算之值另存於狀態根之 fill/<節點 id>.json(規則 R-REC-34); 補算後重產看板與共同儲存區(兩處即同步)
    //  names(選配)= 要補之診斷名之非空陣列(未給 = 共用工具區 metrics/ 之全部檔; 給了而不合者拒絕, 不擴為全部; 規則 R-EV-65); only(選配)= 節點 id 或其前綴之陣列(onlyArrOf); force = 已有者亦重算(診斷改寫後用)
    //  nullDraws(選配; 正整數)= 重放時之虛無抽數(預設 = 設定值): 所補之診斷不使用虛無(只用 simulate)時, 主控可給 1 以省時間 —— 用到虛無之診斷不得縮減(其值會不同)
    //  回 { names, nNodes, results: [{ nodeId, ok, filled, board } | { nodeId, ok: false, error }], store, [stateError] }(results 只列有待補者; 同 fill 之執行)
    let extFill = async ({ names = null, only = null, force = false, nullDraws = null, runEval = runEvalDefault } = {}) => {
        nullDraws = fillDrawsOf(nullDraws)
        let all = diagsOf(toolboxDir).map((x) => x.name)
        let want = all
        if (names !== undefined && names !== null) {
            want = Array.isArray(names) ? [...names].map((s) => (typeof s === 'string' ? s.trim() : '')) : []
            if (!want.length || want.includes('')) {
                throw new Error('invalid opt.names: must be a non-empty array of non-empty strings')
            }
        }
        let unknown = want.filter((s) => !all.includes(s))
        if (unknown.length) {
            throw new Error(`共用工具區之 metrics/ 無此擴充診斷: ${unknown.join('、')}(現有: ${all.join('、') || '無'})`)
        }
        let pre = onlyArrOf(only)
        let rows = rsi.store.listIndex().filter((x) => x.status === 'executed' && (!pre || pre.some((p) => x.id.startsWith(p))))
        if (!want.length) {
            return { names: want, nNodes: rows.length, results: [] }
        }
        let r = await fill({ targets: rows.map((x) => x.id), postfit: false, ext: want, force, nullDraws, runEval })
        return {
            names: want,
            nNodes: rows.length,
            results: r.results.map((x) => (x.ext.ok.length ? { nodeId: x.nodeId, ok: true, filled: x.ext.ok, board: x.board || '', ...(x.ext.failed.length ? { failed: x.ext.failed, error: x.error } : {}) } : { nodeId: x.nodeId, ok: false, error: x.error || '未補入' })),
            store: r.store,
            ...(r.stateError ? { stateError: r.stateError } : {}),
            //因停止檔提前結束(排程第 545 項; 經 fill 執行之 extFill 同承停止檔): 帶 fill 之 stopped 與摘要句(命令列印於輸出之末); 未因停止檔而結束者不帶此二鍵
            ...(r.stopped ? { stopped: r.stopped, lines: [stopLineOf(r.stopped)] } : {}),
        }
    }

    //迴圈檢查之兩條機械提示(規則 R-REC-43 單峰交付、R-REC-44 選集與他節點相同; 判定在 verifyEvalHints.mjs 之 evalHintsOfDocs): 全部節點文件與其工作夾之評估紀錄(各計至該節點之 agent 結束之時刻)
    //  withHints: 去掉舊之兩條提示、把本次所得補於末尾(無提示且原本無者與原陣列逐項相同 ⇒ 不寫檔)
    let withHints = (issues, hs) => [...(issues || []).filter((s) => !isEvalHint(s)), ...(hs || [])]
    //evalHintsAll: 判定之入口(預設 = evalHintsOfDocs); inject.evalHints 可換掉(測試注入拋錯之情形, 驗各呼叫點之失敗只記錄而主流程照常)
    let evalHintsAll = typeof inject.evalHints === 'function' ? inject.evalHints : evalHintsOfDocs
    //側別曝險之提示(規則 R-REC-48): 與兩條提示同一組產生之時點(派做夢之前、處置之後、reverify 之後、--mode validate 之重掃)與替換(本檔之 isEvalHint 含其標頭; 置於兩條提示之後)
    //  ⇒ 判定之入口之結果另併各節點(樹上已執行者)之一條(命中且未放行者); 入口拋錯者照舊拋出(各呼叫點只記錄); 樹上無命中者與改前逐項相同
    //  成員依賴之提示(規則 R-REC-51)同一組時點與替換: 樹上之現行之讀數(raw.member 所記之選集指紋 = 正本)命中者另併一條(置於側別曝險之後); 無讀數或未命中者不併 ⇒ 樹上皆無讀數者與改前逐項相同
    let evalHintsTwo = evalHintsAll
    evalHintsAll = (docs, workRoot) => {
        let out = new Map(evalHintsTwo(docs, workRoot))
        for (let d of docs) {
            let n = d && d.nodeId ? rsi.store.getNode(d.nodeId) : null
            let xh = n && n.status === 'executed' ? exposureHintOf(exposureOfNode(n)) : null
            if (xh) {
                out.set(d.nodeId, [...(out.get(d.nodeId) || []), xh])
            }
            let mh = n && n.status === 'executed' ? memberHintOfNode(n) : null
            if (mh) {
                out.set(d.nodeId, [...(out.get(d.nodeId) || []), mh])
            }
        }
        return out
    }
    //refreshEvalHints(ids), 以現行之評估紀錄重產所指節點之兩條提示, 更新節點文件之迴圈檢查與樹之 raw.issues(有變動者才寫); 回有變動之節點數
    //  呼叫處: 輪末鉤子之派做夢之前(本輪之節點與待重審者; 同輪之節點皆已交付, 其評估紀錄已完整)、做夢之處置之後(另含重做者)、reverify 之後(選集指紋可能已變);
    //  --mode validate 之重掃(rescanTraces)另對全樹為之; 其餘節點(較早入樹者)之文件不在輪末主動重寫
    let refreshEvalHints = (ids) => {
        let want = [...new Set(Array.isArray(ids) ? ids : [])]
        if (!want.length) {
            return 0
        }
        let hm = evalHintsAll(records.listNodeDocs(), st.records.workDir)
        let k = 0
        for (let id of want) {
            let d = records.getNodeDoc(id)
            if (!d || !d.harness || !d.harness.checks) {
                continue
            }
            let old = d.harness.checks.issues || []
            let next = withHints(old, hm.get(id))
            //節點文件與樹之 raw.issues 各自比對、各自有變動才寫: 先寫文件、樹之更新拋錯者, 下次呼叫時樹補上(兩者須為同一份; 看板與共同儲存區之 status.issues 讀樹)
            let tn = rsi.store.getNode(id)
            let treeOld = tn && tn.raw ? (tn.raw.issues || []) : null
            let docChanged = JSON.stringify(old) !== JSON.stringify(next)
            let treeChanged = treeOld !== null && JSON.stringify(treeOld) !== JSON.stringify(withHints(treeOld, hm.get(id)))
            if (!docChanged && !treeChanged) {
                continue
            }
            if (docChanged) {
                d.harness.checks = { ...d.harness.checks, issues: next }
                records.putNodeDoc(d)
            }
            if (treeChanged) {
                rsi.store.updateNode(id, (x) => {
                    if (!x.raw) {
                        return false
                    }
                    x.raw.issues = withHints(x.raw.issues, hm.get(id))
                })
            }
            k++
        }
        return k
    }

    //rescanTraces, 操作掃描之規則改版後, 重掃各節點最近一次交付之操作紀錄, 以新結果取代節點文件與樹上之舊掃描項(其餘檢查項不動)
    //  迴圈檢查之兩條機械提示(規則 R-REC-43、R-REC-44)一併以現行之評估紀錄重產(同 refreshEvalHints; 置於末尾)
    //    其判定失敗(拋錯)只記錄: 操作掃描照常重掃, 各節點文件與樹內既有之兩條提示照留(仍置於末尾)
    let rescanTraces = () => {
        let isScan = (s) => /^(觸及禁區|寫到工作夾外|存取其他節點之工作夾|規劃於評估後才寫|操作稽核未涵蓋)/.test(String(s))
        let k = 0
        //可讀之他節點工作夾: 與 tools/scanCheck.mjs 同一求法(allowWorkOf; 規則 R-BT-9); 已執行之節點之 id 於迴圈外取一次
        let workRel = workRelOf()
        let ids = executedIds()
        let hm = null
        try {
            hm = evalHintsAll(records.listNodeDocs(), st.records.workDir)
        }
        catch (err) {
            log(`迴圈檢查之提示(單峰交付 / 選集與他節點相同)未能產生(重掃;既有之兩條提示照留,操作掃描照常): ${cutText(getErrorMessage(err), 200)}`)
        }
        for (let d of records.listNodeDocs()) {
            let wd = path.join(st.records.workDir, d.nodeId)
            if (!d.harness || !d.harness.checks || !fs.existsSync(wd)) {
                continue
            }
            let allowWork = allowWorkOf(d, { workRel, ids })
            //「規劃於評估後才寫」只適用於任務書已有此要求之節點(任務書之「交付版先定再跑」「先寫規劃再評估」要求; 更早之節點無此要求, 重掃時不追溯)
            let planRule = false
            try {
                planRule = /交付版先定再跑|先寫規劃再評估/.test(fs.readFileSync(path.join(wd, 'brief.md'), 'utf8'))
            }
            catch (err) {}
            let tr = scanTrace({ workDir: wd, attempt: d.attempt || 1, privateRoot: backtestCfg(st).privateRoot, root: FD_ROOT, writeRoots: [wd], workRoot: st.records.workDir, allowWork, nodeRules: true, planRule, stateRoot: st.rsi.root })
            let old = d.harness.checks.issues || []
            let hs = hm ? (hm.get(d.nodeId) || []) : old.filter(isEvalHint)
            let next = [...old.filter((s) => !isScan(s) && !isEvalHint(s)), ...tr.issues, ...hs]
            if (JSON.stringify(old) === JSON.stringify(next)) {
                continue
            }
            d.harness.checks.issues = next
            records.putNodeDoc(d)
            rsi.store.updateNode(d.nodeId, (x) => {
                if (!x.raw) {
                    return false
                }
                x.raw.issues = [...(x.raw.issues || []).filter((s) => !isScan(s) && !isEvalHint(s)), ...tr.issues, ...(hm ? hs : (x.raw.issues || []).filter(isEvalHint))]
            })
            k++
        }
        //做夢文件之操作稽核亦重掃
        for (let d of records.listDreamDocs()) {
            let wd = arsi.dreamWorkDir(d.round)
            if (!fs.existsSync(wd)) {
                continue
            }
            let tr = scanTrace({ workDir: wd, logFile: path.join(wd, 'agent.log'), privateRoot: backtestCfg(st).privateRoot, root: FD_ROOT, writeRoots: [wd, path.join(FD_ROOT, 'sgud'), toolboxDir], fileHits: 'note' })
            let next = { issues: tr.issues, note: tr.note, fileNotes: tr.fileNotes, ...(tr.inlineNotes.length ? { inlineNotes: tr.inlineNotes } : {}) }
            if (JSON.stringify((d.harness && d.harness.trace) || null) === JSON.stringify(next)) {
                continue
            }
            d.harness = { ...(d.harness || {}), trace: next }
            records.putDreamDoc(d)
            k++
        }
        return k
    }

    //addNode, 對開著之輪加派一個節點(2026-12-11; 引擎之 rsi.addToRound; 引擎之錯誤碼見 addFailOf):
    //  req = { arms(臂 id 陣列), base(起點節點 id; 省略 = 從零), reason, brief(額外之任務提示文字; 列於該節點之任務書), by } ⇒ 規格 = { arms(去重排序), base }(同方向入前緣之規格)
    //  閘門(規格之驗證、起點須已執行且未否決等)由引擎以領域之 validateSpec / gates.pre 判; 執行中之輪次於節點之間受理, 暫停中者於接續時受理; 回 { round, file, id }
    //  arms 不合 ⇒ 拋 code RSI_ADD_REJECTED、reason badRequest(與引擎之請求不合同一結果碼; 訊息為固定字樣)
    //  round 未給(undefined、null)= 末輪; 給了者原樣轉交引擎, 非正整數由引擎拒收(code RSI_BAD_ARG ⇒ addFailOf 離開碼 2; 主控裁示 2026-12-12; 原: 視為未給而改投末輪)
    //  第 2 引數為 null 者同未給
    let addNode = (req, opt) => {
        let { round = null } = opt === null || opt === undefined ? {} : opt
        let arms = req && Array.isArray(req.arms) && req.arms.length && req.arms.every((a) => typeof a === 'string' && a) ? normArms(req.arms) : null
        if (!arms) {
            throw Object.assign(new Error('invalid arms: must be a non-empty array of arm ids'), { code: 'RSI_ADD_REJECTED', reason: 'badRequest' })
        }
        let base = typeof req.base === 'string' && req.base ? req.base : null
        let str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
        return rsi.addToRound({ spec: { arms, base }, parentId: base || 'root', reason: str(req.reason) || '主控加派', ...(str(req.brief) ? { brief: str(req.brief) } : {}), by: str(req.by) || 'main' }, { round })
    }

    //pendingDream / redream, 補做夢(規則 R-RUN-6): 某輪之節點已入樹而做夢未交付(額度用盡、派工失敗、行程中斷)者, 該輪之節點維持未審、下一輪也無新方向;
    //  起跑時先以同一個輪末鉤子對該輪補做, 補成才起新的一輪(g_rsi.mjs 之 round 模式)
    //  pendingDream() → null | { round, nodeIds }: 樹上最新一輪(有已執行之節點者)無做夢文件, 或其做夢文件無任何審計(未交付 dream.json); 做夢文件在而讀不成者拋 can not read dream document
    //    只看最新一輪(更早之輪次若缺做夢, 其後已有做夢文件接續, 不回頭補); 做夢已交付而套用中斷者不在此列(未涵蓋)
    //  redream(round) → 輪末鉤子之回傳({ lines, dream, failed, errors }); 做夢文件以同一輪次覆寫, 前一次之 dream.json 由 runDream 改名保留
    let pendingDream = () => {
        if (st.rsi.mechanicalDream === true) {
            return null
        }
        let nodes = rsi.store.listIndex().filter((r) => r.status === 'executed').map((r) => rsi.store.getNode(r.id)).filter(Boolean)
        let last = nodes.reduce((m, n) => Math.max(m, Number.isInteger(n.round) ? n.round : 0), 0)
        if (last <= 0) {
            return null
        }
        //文件在而讀不成 ⇒ 拋固定訊息(呼叫端記為失敗): 不當成未做夢而補做(補做以同一輪次覆寫該文件)
        let dd = records.getDreamDoc(last, { strict: true })
        if (dd && Array.isArray(dd.audits) && dd.audits.length > 0) {
            return null
        }
        //該輪仍開著(2026-12-11; 引擎之輪內續跑: 節點階段暫停或中斷 ⇒ 部分節點已入樹而輪未結束)⇒ 不是補做夢, 由起輪接續該輪之節點(節點齊後照常做夢)
        //  開著 = 輪之開 / 結檔(openRoundOf; 2026-12-12), 不以「可接手」判: 持有者判為存活而不可接手者亦開著(原: 只在可接手時跳過 ⇒ 對未完成之輪補做夢並隨即開新輪)
        //  plan.json 讀不到或損毀 ⇒ 拋 code RSI_ROUND_UNREADABLE(呼叫端記為失敗; 不當作已結束而補做夢)
        if (openRoundOf(last)) {
            return null
        }
        return { round: last, nodeIds: nodes.filter((n) => n.round === last).map((n) => n.id) }
    }
    //openRoundOf, 該輪是否仍開著(2026-12-12; 引擎 w-recursi 之輪內續跑之開輪檔): 輪夾有 plan.json(帶 resumable v1 與 items)而無 summary.json ⇒ { round }; 否則 null
    //  與引擎之開輪判定(loop/resume.mjs 之 openRoundOf; 未匯出)同一條件 ⇒ 引擎接手與結案之對象即此; 未以 cfg.resume 開之舊輪(plan.json 無 resumable)不算開著(其補做夢照 R-RUN-6)
    //  嚴格讀(讀不到不等於無; wsemi fsReadJson 之 state): plan.json 不存在 ⇒ null; 讀不到(非不存在)或非 JSON ⇒ 拋 code RSI_ROUND_UNREADABLE(訊息只帶輪夾與檔名, 同引擎之口徑); 檔首之 BOM 略過(同引擎)
    //  round 非正整數 ⇒ null(尚無輪次)
    let openRoundOf = (round) => {
        if (!Number.isSafeInteger(round) || round <= 0) {
            return null
        }
        let fd = path.join(rsi.paths.rounds, roundName(round))
        if (fs.existsSync(path.join(fd, 'summary.json'))) {
            return null
        }
        let where = `${roundName(round)}/plan.json`
        let r = fsReadJson(path.join(fd, 'plan.json'))
        if (r.state === 'missing') {
            return null
        }
        if (r.error) {
            let why = r.state === 'corrupt' ? `${where} 非 JSON(檔已損毀;不當作已結束)` : `讀不到 ${where}(${r.error.code || 'error'})`
            throw Object.assign(new Error(`輪之開結判定:${why}`), { code: 'RSI_ROUND_UNREADABLE' })
        }
        let pj = r.success
        let ok = pj && typeof pj === 'object' && pj.resumable && typeof pj.resumable === 'object' && pj.resumable.v === 1 && Array.isArray(pj.items)
        return ok ? { round } : null
    }
    let redream = async (round) => {
        let nodes = rsi.store.listIndex().map((r) => rsi.store.getNode(r.id)).filter((n) => n && n.round === round)
        return domain.hooks.afterRound({ round, nodes })
    }

    //rescanSideFlow, 「下單流量偏一側」之檢查(規則 R-REC-15)新增或改版後, 以各節點工作夾內既有之重放結果檔(harness_full.json / harness_train.json)補算, 不重新評估:
    //  更新樹與節點文件之 raw.train.shortShare、迴圈檢查之該項、節點文件之補充列(以現行 notesOf 重產; 首列若為重跑註記則保留); 回有變動之節點數
    //  補充列與迴圈之驗證(makeVerify)所產者一致: 基準取 settings.score.sideFlow、是否為半庫版取工作夾內 harness_full.json 之 pickMeta(isHalfOf; 迴圈所判之同一份資料); 無 pickMeta 者為非半庫版
    let rescanSideFlow = () => {
        let k = 0
        for (let r of rsi.store.listIndex().filter((x) => x.status === 'executed')) {
            let n = rsi.store.getNode(r.id)
            let wd = path.join(st.records.workDir, r.id)
            let hf = readJson(path.join(wd, 'harness_full.json'))
            let ht = readJson(path.join(wd, 'harness_train.json'))
            if (!n || !n.raw || !n.raw.metrics || !hf || !hf.metrics || !ht || !ht.metrics) {
                continue
            }
            let bt = shortShareOf(hf.metrics)
            let tr = shortShareOf(ht.metrics)
            if (bt === null || tr === null) {
                continue
            }
            //側別曝險之判定關閉者(規則 R-REC-55 ③)不列為問題(與迴圈之驗證同一個判定 sideFlowIssueOfSt; 既有之該條移除), 讀數照補
            let issue = sideFlowIssueOfSt(bt, tr, st)
            let train = { ...(n.raw.train || { longRatio: ht.metrics.sel ? ht.metrics.sel.longRatio : null, tags: ((ht.metrics.sel && ht.metrics.sel.tags) || []).slice(0, 4) }), shortShare: tr }
            let isFlow = (s) => /^下單流量偏一側/.test(String(s))
            let d = records.getNodeDoc(r.id)
            let old = (d && d.harness && d.harness.checks && d.harness.checks.issues) || []
            let next = [...old.filter((s) => !isFlow(s)), ...(issue ? [issue] : [])]
            let same = JSON.stringify(old) === JSON.stringify(next) && n.raw.train && n.raw.train.shortShare === tr
            if (same) {
                continue
            }
            rsi.store.updateNode(r.id, (x) => {
                x.raw = { ...x.raw, train, issues: [...(x.raw.issues || []).filter((s) => !isFlow(s)), ...(issue ? [issue] : [])] }
            })
            if (d && d.harness) {
                let head = Array.isArray(d.harness.notes) && /以改版後之評估器重跑/.test(String(d.harness.notes[0] || '')) ? [d.harness.notes[0]] : []
                d.harness = { ...d.harness, raw: { ...(d.harness.raw || {}), train }, notes: [...head, ...notesOf(n.raw.metrics, n.raw.seedS, train, n.raw.replays, isHalfOf(hf.pickMeta), st.score && st.score.sideFlow, timeMaxOf(st.score))], ...(d.harness.checks ? { checks: { ...d.harness.checks, issues: next } } : {}) }
                records.putNodeDoc(d)
            }
            k++
        }
        writeBoard()
        return k
    }

    //proposeDirection, 做夢之一條方向入前緣(輪末由做夢之套用呼叫): 回 { ok, note, nodeId?, claimKey? }
    //  驗證類方向之規格另帶主張鍵(規則 R-REC-24): 同一候選之不同主張之驗證(半庫、鄰格、換定義重複)可同臂同起點而各為一個節點;
    //  主張相同者仍為同規格而略過; 探索類維持「臂 + 起點」。鍵隨回傳值記入做夢文件(harness.applied.proposals[].claimKey), 節點之來源方向依此對應
    //  探索類而與既有節點同臂同起點者(Gitea #154; 寬臂之下之另一種機制 —— 做夢排方向時無從得知樹上已有同規格之節點): 規格另帶「區分用之鍵」
    //    (exploreKeyOf = 依據文字之雜湊; 沿用主張鍵之欄位 spec.claim 與上述之回傳 / 對應機制)後照常入前緣, 不再靜默略過 —— 否則該方向只留在做夢文件, 下一輪少一個節點;
    //    依據文字相同者(同一探索之重提)鍵相同, 仍為同規格而略過; 既有節點本身即出自同一依據(其節點文件所記之來源方向)者亦略過(已執行之探索逐字重提不得再跑一次);
    //    無依據文字者無從取鍵, 照舊略過。未與既有節點相撞者規格不變(既有節點之 id 不受影響); 驗證類不走此路。
    //    樹上尚無同規格之節點而前緣內已有同臂同起點之待執行提案者(同一輪內之兩條探索、或上一輪之提案尚未跑)維持略過(不改帶鍵: 同一方向重寫依據文字不得變成兩個節點),
    //    由輪末摘要之「方向未入前緣」列出; 已相撞而帶鍵者, 依據文字不同即為另一個規格(單憑文字無從分辨「改寫」與「另一種機制」, 取後者以免靜默漏掉機制)
    //  起點為別名者(選集與較早之節點相同; 規則 R-REC-45): 別名與正本之選集逐位相同, 自別名出發與自正本出發為同一件事, 而閘門之視圖不含別名 ⇒ 改以其正本為起點後照常處理
    //    (規格之 id、同規格之判定、主張鍵、區分用之鍵皆依改掛後之起點 ⇒ 同一方向以別名或正本各寫一次為同一個規格, 不會成為兩個節點); 回傳之 note 註明改掛、另帶 baseUsed(實用之起點;
    //    節點之來源方向依此對應 —— directionOf 之 baseUsedAt); 並於該做夢文件加一則迴圈註記(下一輪之做夢與節點先讀文件開頭之註記); 起點不是別名者與改前逐字相同
    let proposeOne = (d, round, track) => {
        let ck = claimKeyOf(d)
        let keyed = ck ? { claimKey: ck } : {}
        try {
            let spec = { arms: normArms(d.arms), base: d.base || null, ...(ck ? { claim: ck } : {}) }
            validateSpec(spec)
            if (spec.base) {
                let b = rsi.store.getNode(spec.base)
                if (!b || b.status !== 'executed') {
                    return { ok: false, note: `起點 ${String(spec.base).slice(0, 8)} 不存在或未執行`, ...keyed }
                }
                let canon = aliasIdMap().get(spec.base)
                let cn = typeof canon === 'string' && canon && canon !== spec.base ? rsi.store.getNode(canon) : null
                if (cn && cn.status === 'executed') {
                    track.rebased = { from: spec.base, to: canon }
                    spec = { ...spec, base: canon }
                    b = cn
                }
                if (b.score && b.score.flags && b.score.flags.vetoed) {
                    return { ok: false, note: `起點 ${String(spec.base).slice(0, 8)} 已被否決(${(b.score.flags.why || []).slice(-1)[0] || ''}), 不得作為起點`, ...keyed }
                }
                //起點(改掛別名之後)為側別曝險且未放行者(規則 R-REC-48): 不入前緣(不留存根; 放行後同一方向可再提), 由輪末摘要之「方向未入前緣」逐條列出
                let ex = exposureOfNode(b)
                if (ex.blocked) {
                    return { ok: false, note: exposureWhyOf(spec.base, ex), ...keyed }
                }
                //起點(改掛別名之後)之形式不是〔機制〕者(規則 R-REC-54; rsi.formGate 開啟者): 不入前緣(不留存根), 由輪末摘要之「方向未入前緣」逐條列出; 次序在既有各項之後
                if (formGate && !isMech(b)) {
                    return { ok: false, note: formWhyOf(spec.base, b), ...keyed }
                }
            }
            let id = idOf(spec)
            let ex = rsi.store.getNode(id)
            let taken = (n) => !!n && ['executed', 'planned', 'running', 'rejectedByGate'].includes(n.status)
            let viaKey = ''
            //探索類(有依據文字者): 同一依據之探索若已以帶鍵之規格排入或執行(先前相撞而帶鍵、或帶鍵之方向改掛後)⇒ 同一探索之重提, 略過(不論不帶鍵之規格是否被占用)
            let mk = exploreKeyOf(d)
            if (mk) {
                let kspec = { ...spec, claim: mk }
                validateSpec(kspec)
                let kex = rsi.store.getNode(idOf(kspec))
                if (taken(kex)) {
                    return { ok: false, note: `同規格之節點已存在(${idOf(kspec).slice(0, 8)} ${kex.status};依據相同之探索)`, nodeId: idOf(kspec), claimKey: mk }
                }
            }
            if (taken(ex)) {
                if (!mk) {
                    return { ok: false, note: `同規格之節點已存在(${id.slice(0, 8)} ${ex.status})`, nodeId: id, ...keyed }
                }
                //既有節點(不帶鍵之規格)即出自同一依據(其節點文件所記之來源方向之依據, 去頭尾空白後相同)⇒ 同一探索之重提, 照舊略過; 出自他處(載體、算子、其他依據)者才改帶鍵
                let od = records.getNodeDoc(id)
                let oldR = od && od.task && od.task.direction && typeof od.task.direction.rationale === 'string' ? od.task.direction.rationale.trim() : ''
                if (oldR && oldR === d.rationale.trim()) {
                    return { ok: false, note: `同規格之節點已存在(${id.slice(0, 8)} ${ex.status};依據相同之探索)`, nodeId: id, ...keyed }
                }
                //探索類: 改帶區分用之鍵(該鍵之規格已有節點者於上方已略過)
                let id0 = id
                spec = { ...spec, claim: mk }
                validateSpec(spec)
                keyed = { claimKey: mk }
                id = idOf(spec)
                viaKey = `(與既有節點 ${id0.slice(0, 8)} 同臂同起點,規格另帶區分用之鍵)`
            }
            let added = rsi.store.pushFrontier([{ spec, specHash: specHash(spec), kind: 'arm', reason: `做夢 ${roundName(round)}:${cutText(String(d.rationale || ''), 240)}`, origin: { topic: 'dream', operator: 'dream', round }, priority: 1 }])
            //前緣內已有同規格而該條已結案(blocked: 改掛後之舊項、主控結案、重試用盡)且樹上無此節點 ⇒ 重開, 不當成重複:
            //  做夢常把新機制暫掛於同一組寬臂(例: B15_newKey + C23_recent365), 上一輪改掛後留下之已結案項會使下一輪之同規格方向永遠入不了前緣
            let dup = '前緣已有同規格'
            if (!(added > 0)) {
                let h = specHash(spec)
                let old = rsi.store.listFrontier().find((f) => f.specHash === h)
                if (old && old.status === 'blocked') {
                    rsi.store.markFrontier([h], 'proposed')
                    return { ok: true, note: `已入前緣(重開先前已結案之同規格提案)${viaKey}`, nodeId: id, ...keyed }
                }
                //前緣內之同規格已非待執行(例: 規格不過閘而標 rejectedByGate)⇒ 該項不會執行, 註明其狀態(待執行者維持原字樣)
                if (old && old.status !== 'proposed') {
                    dup = `前緣已有同規格(該項狀態 ${old.status},不會執行)`
                }
            }
            return { ok: added > 0, note: added > 0 ? `已入前緣${viaKey}` : dup, nodeId: id, ...keyed }
        }
        catch (err) {
            return { ok: false, note: cutText(getErrorMessage(err) || 'Error', 200), ...keyed }
        }
    }
    let proposeDirection = (d, round) => {
        let track = { rebased: null }
        let r = proposeOne(d, round, track)
        if (!track.rebased) {
            return r
        }
        let from = track.rebased.from.slice(0, 8)
        let to = track.rebased.to.slice(0, 8)
        //迴圈註記: 方向入前緣者(r.ok)且該文件已存在才加(同一句已有者不重複); 註記之文字陳述「已改以 X 為起點入前緣」, 未入前緣者(正本被否決、同規格已存在、例外等)不加 ——
        //  其改掛由 note 之後綴、baseUsed 與輪末摘要(rebasedNoteOf: 列「未入前緣」)表達; 失敗不影響方向之處置
        try {
            let dd = records.getDreamDoc(round)
            let text = `方向(臂 ${(Array.isArray(d.arms) ? d.arms : []).join(' + ')})之起點 ${from} 為 ${to} 之別名(選集與較早之節點逐位相同);迴圈已改以 ${to} 為起點入前緣,方向之內容不變,節點之來源方向照常對應。`
            if (r.ok === true && dd && !((dd.harness && dd.harness.addendum) || []).some((a) => a && a.text === text)) {
                dd.harness = { ...(dd.harness || {}), addendum: [...((dd.harness && dd.harness.addendum) || []), { at: new Date().toISOString(), text }] }
                records.putDreamDoc(dd)
            }
        }
        catch (err) {}
        return { ...r, note: `${r.note}(起點 ${from} 為 ${to} 之別名(選集相同),已改以 ${to} 為起點)`, baseUsed: track.rebased.to }
    }

    //proposedOf, 前緣內「同臂(臂之集合相同; key = normArms 之串)、尚未執行(proposed)」之提案, 依 claim 篩選(closeFrontier 與 rearmFrontier 共用之單一實作; 原兩處各寫一份相同之篩選); claim 省略 = 不限
    let proposedOf = (key, claim) => rsi.store.listFrontier().filter((f) => f.status === 'proposed' && f.spec && Array.isArray(f.spec.arms) && normArms(f.spec.arms).join('+') === key && (claim === undefined || (f.spec.claim || null) === (claim || null)))
    //baseResolveOf, --base 之解析(--close 與 --rearm 共用; 排程第 614 項 ②): cands = proposedOf 之結果
    //  base 非字串(undefined = 不限、null = 只無起點者)或空字串 ⇒ 原值; 與 cands 內某起點完全相同(完整之節點 id)⇒ 原值(完整 id 優先於前綴, 行為不變);
    //  否則於 cands 之起點(去重; 只計同臂之待執行提案: 已結案者、他臂者之起點不入候選)中取以 base 為前綴者: 恰 1 個 ⇒ 該起點之完整 id; 0 個 ⇒ 原值(其後之比對不中: 結案 0 條 / 無尚未執行之提案); 多個 ⇒ ambiguous(候選之陣列)
    //  列示(--mode frontier)只印起點之前 8 碼, 故照列示抄之 8 碼為唯一之前綴者可直接用(複審所見: 原須完整 id, 抄 8 碼者只得「結案 0 條」)
    let baseResolveOf = (cands, base) => {
        if (typeof base !== 'string' || base === '') {
            return { base, ambiguous: null }
        }
        let ids = [...new Set(cands.map((f) => f.spec.base).filter((b) => typeof b === 'string' && b !== ''))]
        if (ids.includes(base)) {
            return { base, ambiguous: null }
        }
        let hit = ids.filter((b) => b.startsWith(base))
        return hit.length > 1 ? { base, ambiguous: hit } : { base: hit.length === 1 ? hit[0] : base, ambiguous: null }
    }
    //baseAmbiguousMsg, 前綴符合多個起點之訊息(列候選之完整 id; 候選多者列前 10 個與總數)
    let baseAmbiguousMsg = (hit) => `前緣內有 ${hit.length} 個起點符合 --base 之前綴(${hit.slice(0, 10).join('、')}${hit.length > 10 ? `…等共 ${hit.length} 個` : ''});請給更長之前綴或完整之起點節點 id`

    //closeFrontier, 主代理把前緣內尚未執行之提案結案(例: 提案之依據已被其後之回測期旗標推翻); arms 為臂 id 陣列(須完全相同), base 省略 = 不限(給字串 = 完整之起點節點 id 或其唯一之前綴; null = 只無起點者), claim(主張鍵)省略 = 不限
    //  base 為前綴而符合多個起點 ⇒ 拋錯(code: 'BASE_AMBIGUOUS'; 訊息列候選; 全部不動; 排程第 614 項 ②); 回傳結案之條數
    //  dry: true ⇒ 只解析與計數、不寫(命令列於 --close 與 --rearm 並用時先預檢兩者, 任一不合即兩者皆不執行; 複審 G-1); 模糊時照拋
    let closeFrontier = ({ arms, base, claim, why, dry = false }) => {
        let key = normArms(arms).join('+')
        let cands = proposedOf(key, claim)
        let rb = baseResolveOf(cands, base)
        if (rb.ambiguous) {
            throw Object.assign(new Error(baseAmbiguousMsg(rb.ambiguous)), { code: 'BASE_AMBIGUOUS' })
        }
        base = rb.base
        let hit = cands.filter((f) => base === undefined || (f.spec.base || null) === (base || null))
        if (dry) {
            return hit.length
        }
        if (hit.length) {
            rsi.store.markFrontier(hit.map((f) => f.specHash), 'blocked')
            log(`前緣結案(主代理)${hit.length} 條: ${key}${base ? `←${String(base).slice(0, 8)}` : ''}: ${cutText(String(why || ''), 200)}`)
        }
        return hit.length
    }

    //rearmFrontier, 主控通過新臂(或修訂)後, 把前緣內尚未執行、「暫掛於既有臂」之方向改掛(規則 R-ARM-4):
    //  做夢於同一輪既提新臂、又排了試該機制之方向時, 新臂尚未通過 ⇒ 方向只能先掛在既有之臂上; 通過後若不改掛, 該節點會記在暫掛之臂下,
    //  新臂在看板仍為「未試」而由補位載體再試一次, 暫掛之臂則多一個其實不屬於它的節點
    //  作法: 舊提案結案、以新之臂推入同理由同優先序之提案(前緣內已有同規格而已結案〔blocked〕者重開之, 沿用該條原有之理由與優先序; 排程第 481 項之核實、R-EV-57); 來源做夢文件之該條方向之 arms 改為新之臂(原臂記於 rearmedFrom, 另加迴圈註記) —— 任務書之來源方向依臂之集合比對
    //  只改臂之歸屬, 不改方向之內容(依據、預期、類型、主張); 起點不變; 輪次進行中不得執行(由呼叫端把關)
    //  claim(選配): 主張鍵(規則 R-REC-24); 同臂同起點有數條驗證時用以指明; 新規格承接原規格之主張鍵
    //  dry: true ⇒ 做完所有會拒絕之檢查(模糊之前綴、候選數、臂目錄、同規格之節點 / 提案 / 他種狀態之項)而不寫任何檔、回 { ok, why }(ok 時另帶 dry: true; 命令列於並用時先預檢; 複審 G-1)
    let rearmFrontier = ({ arms, base, claim, to, why, dry = false }) => {
        let key = normArms(arms).join('+')
        let cands = proposedOf(key, claim)
        //base 同 closeFrontier: 完整之起點節點 id 或其唯一之前綴; 前綴符合多個起點 ⇒ 不改掛、列候選(排程第 614 項 ②)
        let rb = baseResolveOf(cands, base)
        if (rb.ambiguous) {
            return { ok: false, why: baseAmbiguousMsg(rb.ambiguous) }
        }
        base = rb.base
        let hit = cands.filter((f) => base === undefined || (f.spec.base || null) === (base || null))
        if (hit.length !== 1) {
            let cks = hit.map((f) => f.spec.claim).filter(Boolean)
            return { ok: false, why: hit.length ? `前緣內有 ${hit.length} 條同臂之提案,請另給 base${cks.length ? ` 或 claim(主張鍵: ${cks.join('、')})` : ''} 指明` : `前緣內無尚未執行之提案 ${key}` }
        }
        let f = hit[0]
        let spec = { arms: normArms(to), base: f.spec.base || null, ...(f.spec.claim ? { claim: f.spec.claim } : {}) }
        try {
            validateSpec(spec)
        }
        catch (err) {
            return { ok: false, why: getErrorMessage(err) || 'Error' }
        }
        if (spec.arms.join('+') === key) {
            return { ok: false, why: '新舊之臂相同' }
        }
        let id = idOf(spec)
        let ex = rsi.store.getNode(id)
        if (ex && ['executed', 'planned', 'running', 'rejectedByGate'].includes(ex.status)) {
            return { ok: false, why: `同規格之節點已存在(${id.slice(0, 8)} ${ex.status})` }
        }
        if (rsi.store.listFrontier().some((x) => x.status === 'proposed' && x.specHash === specHash(spec))) {
            return { ok: false, why: '前緣已有同規格之提案' }
        }
        if (dry) {
            //預檢(不寫任何檔): 推入前緣之結果 —— 同規格之項不存在 ⇒ 可推入、為 blocked ⇒ 可重開、其他狀態(proposed 者已於上方拒)⇒ 拒並註明狀態(同下方之實際推入)
            let old0 = rsi.store.listFrontier().find((x) => x.specHash === specHash(spec))
            return old0 && old0.status !== 'blocked' ? { ok: false, why: `前緣已有同規格之項(該項狀態 ${old0.status},不會執行)` } : { ok: true, dry: true, nodeId: id, arms: spec.arms, round: null }
        }
        //來源方向(最近一份含此臂集合、起點與主張鍵之做夢文件)
        let src = directionOf(f.spec)
        let dd = src ? records.getDreamDoc(src.round) : null
        let dir = dd && dd.guidance && Array.isArray(dd.guidance.directions) ? dd.guidance.directions[src.index] || null : null
        let added = rsi.store.pushFrontier([{ spec, specHash: specHash(spec), kind: f.kind || 'arm', reason: f.reason, origin: f.origin, priority: f.priority }])
        if (!(added > 0)) {
            //前緣內已有同規格而該條已結案(blocked: 曾提出而被結案〔--close〕、先前改掛後之舊項、重試用盡)且樹上無此節點(上方已查)⇒ 重開(同提案 proposeOne 之作法), 不使改掛無從進行(排程第 481 項之核實; R-EV-57; 原: 一律回「新提案未能入前緣」);
            //  其他非待執行之狀態(例: 規格不過閘而標 rejectedByGate)⇒ 該項不會執行, 拒並註明其狀態(待執行者於上方已回「前緣已有同規格之提案」); 重開者沿用該條原有之理由與優先序
            let old = rsi.store.listFrontier().find((x) => x.specHash === specHash(spec))
            if (old && old.status === 'blocked') {
                rsi.store.markFrontier([old.specHash], 'proposed')
            }
            else {
                return { ok: false, why: old ? `前緣已有同規格之項(該項狀態 ${old.status},不會執行)` : '新提案未能入前緣' }
            }
        }
        rsi.store.markFrontier([f.specHash], 'blocked')
        //unread, 讀不成之做夢文件之檔名: 來源方向可能在其中, 不得記為無來源方向
        let unread = []
        if (!dir && src) {
            unread.push(path.basename(records.paths.dreamJson(src.round)))
        }
        else if (!dir) {
            for (let x of fs.readdirSync(st.records.dreamDir).filter((x) => /^r\d+\.json$/.test(x))) {
                readDocOrNull(path.join(st.records.dreamDir, x), (name) => unread.push(name))
            }
        }
        if (dir) {
            dir.rearmedFrom = Array.isArray(dir.rearmedFrom) ? dir.rearmedFrom : dir.arms.slice()
            dir.arms = spec.arms.slice()
            dd.harness = { ...(dd.harness || {}), addendum: [...((dd.harness && dd.harness.addendum) || []), { at: new Date().toISOString(), text: `主控改掛方向之臂:${key} → ${spec.arms.join('+')}(${cutText(String(why || ''), 300)});方向之內容不變。` }] }
            records.putDreamDoc(dd)
        }
        log(`前緣改掛(主控): ${key}${spec.base ? `←${String(spec.base).slice(0, 8)}` : ''} → ${spec.arms.join('+')}: ${cutText(String(why || ''), 200)}${dir ? `;已更新做夢 ${roundName(dd.round)} 之方向` : (unread.length ? `;來源方向未更新(做夢文件讀不成: ${unread.join('、')})` : ';無來源方向(非做夢所提)')}`)
        return { ok: true, nodeId: id, arms: spec.arms, round: dd && dir ? dd.round : null }
    }

    //annotateDream, 於做夢文件加「迴圈註記」(做夢完成後才發生、會影響其結論效力之事; 文件正文不改)
    let annotateDream = (round, text) => {
        let d = records.getDreamDoc(round)
        if (!d) {
            return false
        }
        d.harness = { ...(d.harness || {}), addendum: [...((d.harness && d.harness.addendum) || []), { at: new Date().toISOString(), text: String(text) }] }
        records.putDreamDoc(d)
        return true
    }

    //typeOf, 節點規格之任務類型(出自做夢方向者依該方向; 其餘為探索); 唯讀, 供乾跑與報表使用
    let typeOf = (spec) => {
        let d = directionOf(spec)
        return d ? d.type : 'explore'
    }

    //setDirectionTypes, 主代理補記某輪做夢文件之方向之任務類型(/3 以前之做夢文件無此欄; 補記者標 typeBy: 'loop', 並加一則迴圈註記)
    //  items: [{ index(自 1 起), type('explore' | 'verify'), claim(verify 時必填) }]; 不是非空陣列、或任一筆不合即全部不寫, 回 { ok: false, why }(why 指明第幾筆; 規則 R-EV-65)
    let setDirectionTypes = (round, items) => {
        let d = records.getDreamDoc(round)
        let ds = d && d.guidance && Array.isArray(d.guidance.directions) ? d.guidance.directions : null
        if (!ds) {
            return { ok: false, why: `${roundName(round)} 無做夢文件或無方向` }
        }
        if (!(Array.isArray(items) && items.length > 0)) {
            return { ok: false, why: '須為非空陣列 [{ index, type, claim }]' }
        }
        for (let [i, it] of items.entries()) {
            if (!isPlainObj(it)) {
                return { ok: false, why: `第 ${i + 1} 筆須為物件 { index, type, claim }` }
            }
            if (!Number.isInteger(it.index)) {
                return { ok: false, why: `第 ${i + 1} 筆之 index 須為整數(自 1 起)` }
            }
            if (!ds[it.index - 1]) {
                return { ok: false, why: `無第 ${it.index} 條方向` }
            }
            if (!TASK_TYPES.includes(it.type)) {
                return { ok: false, why: `第 ${it.index} 條之 type 須為 ${TASK_TYPES.join(' / ')}` }
            }
            if (it.type === 'verify' && !(typeof it.claim === 'string' && it.claim.trim())) {
                return { ok: false, why: `第 ${it.index} 條為 verify, 須附 claim` }
            }
        }
        for (let it of items) {
            let x = { ...ds[it.index - 1], type: it.type, typeBy: 'loop' }
            if (it.type === 'verify') {
                x.claim = it.claim.trim()
            }
            else {
                delete x.claim
            }
            ds[it.index - 1] = x
        }
        d.harness = { ...(d.harness || {}), addendum: [...((d.harness && d.harness.addendum) || []), { at: new Date().toISOString(), text: `任務類型由迴圈之維護者補記(本文件完成時尚無此欄):${items.map((it) => `方向 ${it.index} = ${it.type === 'verify' ? `驗證(待驗之主張:${it.claim.trim()})` : '探索'}`).join(';')}。驗證類之節點不做變體搜尋,只做方向所定之版本與對照。` }] }
        records.putDreamDoc(d)
        return { ok: true }
    }

    return { st: stGiven, rsi, arsi, records, toolbox, typeOf, setDirectionTypes, domain, catalog, selectable, run, monitor, idOf, taskFor, writeBoard, isBoardFailed: () => boardFailed, isStoreFailed: () => storeFailed, writeCatalogFile, writeSearchMap, validatePending, reverifyAll, extFill, fill, fillPlanOf, fillParOf, rescanTraces, refreshEvalHints, rescanSideFlow, pendingDream, redream, addNode, openRoundOf, requestDreamOnly, pendingReauditIds, claimedNodeIds, inactiveArmsOf, offDefArmsOf, migrateDocs, annotateDream, closeFrontier, rearmFrontier, proposeDirection, exposureOf: exposureOfNode, exposureOn: expCfg !== null, memberCheck: mcfg, hasContent: hasContentNode, rankBy, gaugeDualOf: formGate ? gaugeMainOf : gaugeDualOf, gaugeClueOf, formOf, formGate, backfill, sideReadOfTree, pickStore: () => buildPickStore(st), setStatus, getState, setState, log, envKey, layerOfSpec }
}


//stopLineOf, 補算因停止檔提前結束之摘要句(fill 與經 fill 執行之 extFill 共用; 排程第 545 項): stp = fill 回傳之 stopped { file, done(已取之成品數: 皆已做完, 含失敗者), rest(未取之成品數) }
//  暫停檔(stp.pause 為 true; 2026-12-11)者以「暫停檔」稱之; 停止檔者逐字不變
let stopLineOf = (stp) => (stp.pause === true ? `因暫停檔提前結束(暫停檔 ${stp.file} 存在): 本次待算 ${stp.done + stp.rest} 個成品, 已完成 ${stp.done} 個(已取者皆做完, 含失敗者)、未完成 ${stp.rest} 個(未完成者留為待補算; 刪除暫停檔後重跑即續)` : `因停止檔提前結束(停止檔 ${stp.file} 存在): 本次待算 ${stp.done + stp.rest} 個成品, 已完成 ${stp.done} 個(已取者皆做完, 含失敗者)、未完成 ${stp.rest} 個(未完成者留為待補算; 刪除停止檔後重跑即續)`)

//ADD_REASON_TEXT, 加派被拒之結果碼(引擎 w-recursi 之 ADD_CODES; loop/resume.mjs 匯出、未自引擎之進入檔匯出, 2026-12-12 時為 12 個)之固定說明(2026-12-12; dspec〈輸入參數之檢測機制〉V20: 不回顯輸入之值 ⇒ 不印引擎之 why —— 領域之 validateSpec 訊息含臂 id)
let ADD_REASON_TEXT = Object.freeze({
    badRequest: '請求不合(arms 須為臂 id 之非空陣列)',
    invalidSpec: '規格不合(臂不存在、不可選,或臂之組合不合)',
    preGate: '起點之閘門不過(起點須為已執行且未否決之節點)',
    armsRestricted: '不在本輪所選之臂之內',
    armsUnavailable: '本輪之臂限制無法重建(臂目錄於開輪後已變)',
    childBlock: '展開之限制擋下(由起點展開之子不受理)',
    occupied: '樹上已有同規格之節點',
    inPlan: '已在本輪之計畫內',
    excludeArm: '生成端排除此臂',
    admitError: '受理時出錯',
    roundClosed: '本輪之節點階段已結束',
    roundAbandoned: '本輪已結案',
})

/**
 * 加派(g_rsi.mjs --mode add)之失敗之處置:依錯誤碼回固定說明與離開碼;不認得者回 null(由呼叫端經遮罩印出原訊息、離開碼 1)
 *
 * RSI_ADD_REJECTED(reason 為 ADD_REASON_TEXT 之鍵)⇒ 離開碼 2、`不受理(<reason>):<說明>`(不含引擎之 why);RSI_BAD_ARG ⇒ 2;RSI_ROUND_CLOSED(無開著之輪、非末輪、輪已結束)⇒ 3;其餘(含 RSI_ROUND_UNREADABLE 輪之狀態檔讀不到或損毀)⇒ null。
 *
 * @param {*} err 輸入 addNode 所拋之錯誤
 * @returns {Object|null} 回傳 { exit, text } 或 null
 * @example
 * addFailOf(Object.assign(new Error('x'), { code: 'RSI_ROUND_CLOSED' })).exit
 * // => 3
 */
let addFailOf = (err) => {
    let code = err && typeof err === 'object' ? err.code : null
    if (code === 'RSI_ADD_REJECTED' && typeof err.reason === 'string' && Object.prototype.hasOwnProperty.call(ADD_REASON_TEXT, err.reason)) {
        return { exit: 2, text: `不受理(${err.reason}):${ADD_REASON_TEXT[err.reason]}` }
    }
    if (code === 'RSI_BAD_ARG') {
        return { exit: 2, text: '--round 須為正整數(省略 = 末輪)' }
    }
    if (code === 'RSI_ROUND_CLOSED') {
        return { exit: 3, text: '無開著之輪(節點階段已結束,或 --round 所指不是末輪);下一輪請改以前緣之提案' }
    }
    return null
}

//makeProjectOrExit, 命令列與工具之入口用(g_rsi.mjs 與 tools/ 之 searchMap、briefPreview、armInactive、armDecide、fakeRound; 規則 R-EV-44):
//  組裝時之設定預檢不合(invalid eval.… / invalid periods.…)、帳本夾之策略側寫檔非 JSON(PROFILE_MSG.read; R-EV-60)
//  與派工套件舊於所需之版本(wdaMsgOf; R-RUN-18; 組裝時建派工器即拋)⇒ 印 ERROR <訊息>、離開碼 2(不印堆疊; 同 g_eval.mjs); 其他錯誤照舊拋出
let makeProjectOrExit = (st, inject = {}) => {
    try {
        return makeProject(st, inject)
    }
    catch (err) {
        //configMsgOf: 評估與期間之設定(評估器之檔); inputMsgOf: 禁區字樣之來源(guard.forbidden、source.libraryRoot)與 rsi.rankBy、rsi.formGate、rsi.backfill 與設定檔之節(R-EV-54、R-REC-54、R-RUN-13)
        let msg = configMsgOf(err) || inputMsgOf(err) || wdaMsgOf(err) || (err && err.message === PROFILE_MSG.read ? PROFILE_MSG.read : null)
        if (msg !== null) {
            console.log(`ERROR ${msg}`)
            process.exit(2)
        }
        throw err
    }
}

export { makeProject, makeProjectOrExit, ADD_REASON_TEXT, addFailOf, outwardNoteOf, saturatedLineOf, unproposedNoteOf, rebasedNoteOf, prevDirectionOf, signsMentionOf, rankKeyOf, contentOf, formOf, OUT_CHECK_MIN }
export default makeProject
