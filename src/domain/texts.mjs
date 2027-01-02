import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import fsGetAbsPath from 'wsemi/src/fsGetAbsPath.mjs'
import mdQuote from 'wsemi/src/mdQuote.mjs'
import mdTable from 'wsemi/src/mdTable.mjs'
import strOneline from 'wsemi/src/strOneline.mjs'
import { readJson, absSettingsOf } from '../cfg.mjs'
import { roundName, armProposalLine, FORMS, armKeyOf } from '../arsi/records.mjs'
import { TRIALS } from './briefTrials.mjs'
import { libSizeText, periodLenText, cadenceOf, nullDrawsOf, phaseCountOf, phaseText, horizonsOf, dateOf } from './factsText.mjs'
import { POSTFIT_HEAD, fillBacklogSecOf, autoFillOf } from './fillPlan.mjs'
import { memberCfgOfSt } from './verifyMember.mjs'
import { exposureCfgOf } from './verifyExposure.mjs'
import { evalLimitsOf, evalScoreOf } from '../eval/cfgNum.mjs'
import { pTextOf } from '../eval/timeStat.mjs'
import { maxArmsOf } from '../arsi/rsiNums.mjs'
import { pkgRootOf } from './pkgRoot.mjs'


//OUT_SATURATED_NOTE, 輪末摘要「配比」一列之附註: 可選之臂皆已試過、向外 0 條, 而做夢本輪宣告(或續存)「現行資訊範圍內已無可試之向外方向」(規則 R-REC-29)
//  domain.mjs 之 outwardNoteOf 回傳此字串; 做夢任務書之配比之例外之二引其去掉開頭分號之文字(兩處同一來源, 不會各說各話)
/**
 * 已宣告「現行資訊範圍內已無可試之向外方向」而向外 0 時之輪末摘要附註
 *
 * @type {String}
 */
let OUT_SATURATED_NOTE = ';向外 0(已宣告向外飽和)'
//ENV_CHANGED_HINT, 節點任務書之口徑提示(來源方向寫定之後評估環境之鍵已改變時, 列於方向全文之前; 固定文字, 不帶任何數字或方向)
let ENV_CHANGED_HINT = '> **口徑提示**:本方向寫定之後,評估環境已改變(帳本或評估器之口徑變更)。方向內所引之數字為變更前之值,一律以樹上之現值與本次評估之結果為準。'
//FILL_BACKLOG_OFF / FILL_BACKLOG_ON, 做夢任務書之擴建一節「既有節點之值怎麼來」之一句(規則 R-REC-41): 輪末之附算不處理待補算者(settings.rsi.fillBacklogSec = 0 或 autoFill = false)為改前之原文;
//  處理者改為「由本輪之輪末附算一併補入, 不必為此提改進項」(該句原要求做夢以改進項請主控補算; 機制改為迴圈自動處理後, 原句即不實)
/**
 * 做夢任務書之「既有節點之擴充診斷之值」一句:輪末之附算不處理待補算時之原文(R-REC-41)
 *
 * @type {String}
 */
let FILL_BACKLOG_OFF = '要讓既有節點也有其值,於改進項(迴圈架構)寫「請主控補算 <診斷名>」(主控以現行評估器重放各成品、只併入該診斷之輸出,不動數字),並註明該診斷是否用到虛無。'
/**
 * 做夢任務書之「既有節點之擴充診斷之值」一句:輪末之附算一併處理待補算時(R-REC-41)
 *
 * @type {String}
 */
let FILL_BACKLOG_ON = '樹上既有節點之值由迴圈於本輪之輪末附算一併補入(以現行評估器重放各成品、只併入該診斷之輸出,不動數字;依成品之先後、總時長有上限,未補完者於其後之輪末續補 —— 重放失敗而重跑結果相同者〔如持倉超過研究用本金、選集指紋與正本不同〕不續補,待成品、評估器或該診斷改版才再取一次;輪末摘要之「待補算之成品」列出尚餘者),下一輪之任務書、補位與看板即讀得到 —— 不必為此提改進項;要在輪次之間另行補齊者,於改進項(迴圈架構)寫「請主控補算 <診斷名>」,並註明該診斷是否用到虛無。'
//SIGNS_CLAUSE, 做夢任務書之「號之用法」一句(規則 R-REC-32; 共同儲存區之說明內, 有總表時才列): 保留期與其他標的之正負號只作佐證 ——
//  號之取得與號之正負不作派方向、定先後、選入樹版本之理由, 亦不入整體研判之依據; 家族層級之讀號只寫於機制家族之歸類之附記
//  取代原「整體研判之『卡在局部最佳點之風險』請把它列為依據之一」(與本句牴觸); 輪末摘要之機械提示(domain.mjs 之 signsMentionOf 與 SIGNS_HINT)引同一句之要旨
/**
 * 做夢任務書之「保留期與其他標的之正負號之用法」一句(共同儲存區之說明內;有總表時才列)
 *
 * @type {String}
 */
let SIGNS_CLAUSE = '**號之取得與號之正負不作派方向、定先後、選入樹版本之理由,亦不入整體研判之依據**(整體研判之三項判定與 `adjust` 只依回測期與迴圈內可觀察之證據);家族層級之讀號只寫於機制家族之歸類(`families`)之附記。'
//satOkOf, 做夢任務書之配比之例外之二是否適用: 派做夢當下可選之臂皆已試過(context.outward.nUntried 恰為數字 0); 未給或其他值 ⇒ 不適用(任務書與範本逐字不變)
let satOkOf = (x) => !!(x && typeof x === 'object' && x.outward && typeof x.outward === 'object' && x.outward.nUntried === 0)

//任務書內之策略庫規模、決策間隔、新鮮度地平線、求解窗、回測期長度(規則 R-REC-36): 一律由設定與評估帳本產生, 不寫死任何策略庫之事實(寫法在 ./factsText.mjs, 與合約之參考版共用)
//nStrategiesOf, 策略隻數: 給了正整數者用之, 否則讀評估帳本之 meta.json(settings.eval.ledgerDir)之 nStrategies; 皆無 ⇒ null
let nStrategiesOf = (given, st) => {
    if (Number.isInteger(given) && given > 0) {
        return given
    }
    try {
        let m = readJson(path.join(st.eval.ledgerDir, 'meta.json'))
        return Number.isInteger(m.nStrategies) && m.nStrategies > 0 ? m.nStrategies : null
    }
    catch (err) {
        return null
    }
}

//寫法守則(規則 R-MON-3; 目標: 主控不必再為此改任務書):「方向該怎麼寫、判定該怎麼定、節點實驗之通則」由做夢自己維護兩個檔,
//  其條目(以「- 」開頭之列與其續行)原文附於做夢 / 節點任務書之末; 逾上限之部分截掉; 與任務書本文牴觸者無效(本文在前、並明寫以本文為準)
//  此類改進項多為「做夢提、改一兩句任務書」—— 交還做夢後主控不必經手
//  settings.rsi.guides === false 關閉(不讀檔、任務書不提)
let GUIDE = {
    dream: { rel: 'sgud/proc/guide_dream.md', cap: 4000 },
    node: { rel: 'sgud/proc/guide_node.md', cap: 2000 },
}
//guideText, 讀守則檔之條目(略去標題列與以「>」開頭之說明列), 依列截到 cap 位元組; 無檔或無條目回空字串
let guideText = (FD_ROOT, g) => {
    let text = ''
    try {
        text = fs.readFileSync(path.join(FD_ROOT, g.rel), 'utf8')
    }
    catch (err) {
        return ''
    }
    let out = []
    let n = 0
    for (let l of text.split('\n')) {
        if (/^\s*(#|>)/.test(l) || (out.length === 0 && l.trim() === '')) {
            continue
        }
        let b = Buffer.byteLength(l, 'utf8') + 1
        if (n + b > g.cap) {
            break
        }
        out.push(l)
        n += b
    }
    return out.join('\n').trim()
}

//本專案之任務書文字(節點 / 做夢): 由專案提供給通用流程件 src/arsi/arsi.mjs
//  路徑一律寫成相對專案根(agent 之工作目錄 = 專案根)
/**
 * 建立本專案之任務書文字產生器(節點與做夢),供通用流程件 src/arsi/arsi.mjs 使用;文內路徑皆為相對專案根
 *
 * @param {Object} opt 輸入設定物件
 * @param {Object} opt.st 輸入設定物件(getSettings 之結果),讀取 st.rsi、st.eval、st.score、st.periods 等;其內之相對路徑與 FD_ROOT 以建立當下之工作目錄定案
 * @param {String} opt.FD_ROOT 輸入專案根路徑
 * @param {Integer} [opt.nStrategies] 輸入策略庫之隻數(任務書之規模之寫法),預設未給(讀評估帳本之 meta.json 之 nStrategies;皆無則任務書略去隻數)
 * @returns {Object} 回傳 { nodeBrief, nodePrompt, nodeTemplate, dreamBrief, dreamPrompt, dreamTemplate, ladderText }:節點任務書文字、節點提示句、節點文件範本、做夢任務書文字、做夢提示句、做夢文件範本、階梯說明文字
 * @example
 * let texts = makeTexts({ st, FD_ROOT })
 */
let makeTexts = ({ st, FD_ROOT, nStrategies }) => {
    //相對路徑以建立當下之工作目錄定案(規則 R-PKG-18): 任務書於其後逐次產生, 共同儲存區之有無與文內之相對路徑皆以此為準
    st = absSettingsOf(st)
    FD_ROOT = fsGetAbsPath(FD_ROOT)
    let rel = (p) => path.relative(FD_ROOT, p).replace(/\\/g, '/')
    //codeRel, 迴圈驗證之程式所在之資料夾(相對專案根; 本檔所在之夾): 安裝於專案後為 node_modules/w-trade-adaptivess/src/domain, 於套件夾內為 src/domain
    //  任務書據以寫明節點不得讀取之原始碼位置(與 verify.mjs 之禁區字樣相應)
    //  程式夾由套件根定位(往上找本套件之 package.json; pkgRootOf; 排程第 477 項 ②): 原始檔位於 <套件根>/src/domain; 本檔打包進主入口(dist/*.umd.js)時 import.meta.url 指向 dist 內之打包檔,
    //  依檔案位置推導會得 dist ⇒ 任務書所指之程式夾錯; 找不到套件根(無本套件之 package.json 之配置)者依檔案位置推導(原作法)
    let here = path.dirname(fileURLToPath(import.meta.url))
    let pkgRoot = pkgRootOf(here)
    let codeRel = rel(pkgRoot ? path.join(pkgRoot, 'src', 'domain') : here)
    //codeRootRel, 本套件之程式夾(相對專案根; 套件根下之 src): 安裝於專案後為 node_modules/w-trade-adaptivess/src, 於套件夾內為 src
    //  任務書之「不得改」據以寫明(不寫死舊配置之夾名)
    let codeRootRel = rel(pkgRoot ? path.join(pkgRoot, 'src') : path.resolve(here, '..'))
    //共同儲存「自適應挑選策略」區(規則 R-REC-25; src/domain/pickStore.mjs): 已產生(有總表)時才寫進任務書
    let storeRel = rel(path.join(st.rsi.root, 'picks'))
    let hasStore = () => fs.existsSync(path.join(st.rsi.root, 'picks', 'INDEX.md'))
    //其他標的之正負號(規則 R-REC-30; 選配): 共同儲存區有 _cross.json 時才寫進任務書(只說明欄之意義與讀法; 任務書只依檔之有無、不讀該檔之內容, 不出現任何號或數字);
    //  只在 hasStore() 之段內使用(尚無總表者不提)
    let hasCross = () => fs.existsSync(path.join(st.rsi.root, 'picks', '_cross.json'))
    //硬上限: 與評估器(scoreOf)、合約之參考版(initProject.mjs)同一個取值函數與同一預設(evalLimitsOf; 規則 R-EV-44 ④之二): 數字字串轉為數值、未給 = 400 / 50、給了而無效 ⇒ 拋 invalid eval.limits.<鍵>
    let lim = evalLimitsOf(st.eval, 'eval')
    //判讀之門檻: 與評估器(scoreOf)、設定之預檢、合約之參考版(initProject.mjs)同一個取值函數與同一預設(evalScoreOf; 排程第 606 項; R-EV-44 ④之二): 數字字串轉為數值、未給 = 預設、給了而無效 ⇒ 拋 invalid score.<鍵>
    let sc = evalScoreOf(st.score, 'score')
    let guidesOn = !(st.rsi && st.rsi.guides === false)
    //輪末之附算一併處理待補算(規則 R-REC-41): 開啟者(上限 > 0 且未關閉附算)做夢任務書之擴建一節改寫「既有節點之值由輪末之附算一併補入」; 關閉者為改前之原文
    let autoFillOn = autoFillOf(st.rsi)
    let backlogOn = fillBacklogSecOf(st.rsi) > 0 && autoFillOn
    //成員穩健性(規則 R-REC-51): 於該輪執行者(settings.rsi.memberCheck 未關閉〔false、salts 為空陣列〕且附算開啟〔autoFill 非 false〕; 判定與領域層同一來源 memberCfgOfSt、autoFillOf)才於「可疑方向」第 5 項寫「迴圈之讀數」一句;
    //  不執行者略去整句(含「無迴圈之讀數者以 --member 自行核對」之後半)⇒ 其做夢任務書與未加入本項時(1.0.43)全文逐位相同; 開啟而尚無合格之成品者照寫(所述為機制, 非本輪已有讀數)
    let memberOn = autoFillOn && memberCfgOfSt(st) !== null
    //側別曝險之判定是否開啟(規則 R-REC-55 ③; 與領域層同一來源 exposureCfgOf: settings.rsi.exposure === false ⇒ 關閉): 關閉者不輸出以側別曝險為據之句(做夢任務書審計規程第 8 點之末句、
    //  量尺句之後半、「可疑方向」第 1 項與第 4 項; 節點任務書 §6 第 7 條之「兩側席次固定」之對照版), 「可疑方向」改列單押之界定一句; 開啟者(含未給)逐字不變
    let exposureOn = exposureCfgOf(st.rsi ? st.rsi.exposure : undefined) !== null
    //只計〔機制〕(規則 R-REC-54): settings.rsi.formGate === true ⇒ 做夢任務書之量尺句(synthesis 之並列、progress)與補位一句改述; 其餘之值 ⇒ 逐字不變(不合之值由領域層組裝時拒絕)
    let formGateOn = !!(st.rsi && st.rsi.formGate === true)
    //補位(規則 R-RUN-13): settings.rsi.backfill === false ⇒ 做夢任務書之「補位與提案之關係」改述為不補位; 其餘之值 ⇒ 逐字不變
    let backfillOn = !(st.rsi && st.rsi.backfill === false)

    //期間: 訓練期 = 策略庫之求解期(其資訊已濃縮在策略庫內); **回測期 = 挑選方法之評估期**(節點可直接回測、看完整數字);
    //  回測外(保留期)與其他標的之數字只供監控日後檢定, 任務書不提其數字與用法; 兩者之正負號只在「共同儲存區」之說明內提及(規則 R-BT-4、R-REC-30; 不寫其他標的之名稱)
    let pTrain = `${st.periods.train.start.slice(0, 10)} ~ ${st.periods.train.end.slice(0, 10)}`
    let pBt = `${st.periods.backtest.start.slice(0, 10)} ~ ${st.periods.backtest.end.slice(0, 10)}`
    //規模、節奏與期間之寫法(規則 R-REC-36): 決策間隔 = eval.cadenceDays、新鮮度地平線 = eval.horizons(皆未給時同評估器之預設 7 與 1 / 3 / 7 / 14 / 30)、
    //  求解窗 = eval.fitEnd(各側有給者才寫)、回測期長度 = periods.backtest 之日數換成月(四捨五入)、策略隻數 = opt.nStrategies 或評估帳本之 meta.nStrategies(皆無者略去)
    let ev0 = st.eval || {}
    let cadDays = cadenceOf(ev0)
    //相位數(eval.phases 之長度; 未給 = 7)與虛無抽數(eval.nullDraws; 未給 = 64)之寫法(規則 R-REC-36): 等於評估器之預設者文字與寫死時逐字相同
    let ph = (tail) => phaseText(phaseCountOf(ev0), tail)
    let nDraws = nullDrawsOf(ev0)
    let hzText = horizonsOf(ev0).join(' / ')
    let fitText = (() => {
        let fe = ev0.fitEnd && typeof ev0.fitEnd === 'object' ? ev0.fitEnd : {}
        let l = dateOf(fe.long)
        let s = dateOf(fe.short)
        return l && s ? `(做多策略之求解窗止於 ${l},做空策略止於 ${s})` : (l ? `(做多策略之求解窗止於 ${l})` : (s ? `(做空策略之求解窗止於 ${s})` : ''))
    })()
    let btLenText = periodLenText(st.periods.backtest.start, st.periods.backtest.end)
    let libText = () => libSizeText(nStrategiesOf(nStrategies, st))
    //timeText, 階梯 1 之時間誤差之條件(settings.score.ladder1.timeP; 選配; 規則 R-EV-64): 未給者為空字串(階梯之敘述逐字不變)
    //  timeShort, 同一條件於節點任務書之短句(為守 15,000 位元組; 該值之位置見評估輸出之「組成對照之時間誤差」一列)
    let timeShort = sc.ladder1.timeP === undefined ? '' : `、時間誤差 p ≤ ${sc.ladder1.timeP}`
    let timeText = sc.ladder1.timeP === undefined ? '' : `,且組成對照之時間誤差之 p(\`metrics.nullSideAct.time.both.pTime\`)≤ ${sc.ladder1.timeP}`
    let ladderText = () => [
        `- **S** = 0.7 × 等效年化之${ph('相位')}平均 + 0.3 × 最差相位(**回測期** ${pBt};以最大同時持倉正規化)。**目標:使回測期之等效年化更佳 —— 穩定之正績效(各相位皆為正)優先於單一相位之高報酬。**`,
        `- 階梯 1(真偽): S ≥ ${sc.ladder1.S} 且同劑量虛無 p ≤ ${sc.ladder1.nullP};選集之每隻訊號數偏離全體隨機逾 10% 時,評估器另算「同訊號量虛無」(與訊號量相當之隨機選集比)與「同活躍度虛無」(隨機選集之活躍度分層與成品相同),兩者之 p 亦須 ≤ ${sc.ladder1.nullP};選集之每隻訊號數或做多比例偏離全體隨機逾 10% 時,另算「同側同活躍度虛無」(組成對照:把選集之每一隻換成同方向、活躍度名次相鄰之隨機一隻),其 p 亦須 ≤ ${sc.ladder1.nullP}${timeText}`,
        `- 階梯 2(平原): ${hzText} 日新鮮度之${ph('相位')}平均皆 ≥ ${sc.ladder2.freshMin} 且最差相位 ≥ ${sc.ladder2.worstPhaseMin}`,
        `- 階梯 3(可行): 月均單 ≤ ${sc.ladder3.monthlyOrders} 且最大同時持倉 ≤ ${sc.ladder3.peakHold}`,
        `- 硬限制(超過即否決): 月均單 ≤ ${lim.monthlyOrders}、最大同時持倉 ≤ ${lim.peakHold}`,
    ].join('\n')

    //background, 期間與目標之說明(節點與做夢共用; 只陳述策略庫與評估之結構性事實)
    let background = () => [
        '**務必先讀懂這四點**:',
        '',
        `1. **訓練期之資訊已濃縮在策略庫內**:策略庫之每隻策略都是以訓練期(${pTrain})之資料求得${fitText}。在訓練期內任何挑法、包括隨機挑都賺錢 —— 那是策略庫最佳化之結果,不是挑法之功勞。**訓練期之績效不是目標,也不是證據。**`,
        `2. **目標是回測期之績效**:回測期(${pBt})是策略庫沒見過之期間;同一批策略在回測期隨機挑之等效年化為負。本專案要找的「自適應挑選策略」= 每次決策只憑決策日以前之資訊挑一組策略,**使回測期之等效年化更佳,且為穩定之正值**。評估器預設就評估回測期,你可以反覆回測、看完整數字。`,
        '3. **挑選函數在回測期內仍只看得到過去**:每個決策只取得決策棒以前之資訊(含訓練期之全部歷史與回測期內已發生者);訓練期之歷史是用來找結構與特徵之材料(哪些策略之條件還在運作、進出場之時間結構、因子與時框之組成、與行情之關係),不是用來挑「訓練期賺最多者」—— 那在回測期不成立。',
        `4. **回測期只有${btLenText},試得越多越容易挑到偶然**:同一機制換亂數種子、鄰近之參數、${ph('個相位')}都同向,才算有內容;只有單一參數點或單一相位特別高者多半是運氣。提出機制時請自問:**它抓到的是什麼市場結構或數據特徵?為什麼換一段期間、換一種幣仍可望成立?** 答不出來者,即使回測期分數高也不可靠。`,
    ].join('\n')

    //nodeCriteria, 節點任務書之判準(只列判讀要點; 定義在合約 §2 / §5, 不在任務書重述 —— 任務書越長, 節點之遵循率越低)
    //  isVerify: 「機制要說得出…」一句只在驗證類(探索類之第 6 節第 1 點已要求 plan.hypotheses 之第一條寫該機制之理由與跨期成立,不重述; R-REC-52)
    let nodeCriteria = (isVerify) => [
        `- **S** = 0.7 × 等效年化之${ph('相位')}平均 + 0.3 × 最差相位。**你的目標是使 S 更高且各相位皆為正**。階梯:1 = S ≥ ${sc.ladder1.S} 且各虛無之 p ≤ ${sc.ladder1.nullP}${timeShort};2 = 各新鮮度地平線 ≥ ${sc.ladder2.freshMin} 且最差相位 ≥ ${sc.ladder2.worstPhaseMin};3 = 月均單 ≤ ${sc.ladder3.monthlyOrders} 且最大同時持倉 ≤ ${sc.ladder3.peakHold}。硬限制(超過即否決):月均單 ≤ ${lim.monthlyOrders}、最大同時持倉 ≤ ${lim.peakHold}。`,
        `- **訓練期之績效不是目標**:策略庫之每隻策略都以訓練期(${pTrain})求得,任何挑法在訓練期都賺;同一批策略到回測期隨機挑為負。訓練期之歷史是找結構與特徵之材料,不是績效之依據,**也不計入判讀**;\`--period train\` 只供診斷。`,
        '- **與隨機挑比**:「同劑量虛無」(同決策時點、同選集大小、同執行規則之隨機挑)之超額與 p 供初判。**有無挑選內容,看「同側同活躍度虛無」(組成對照)與「幾何對照」之超額與 p,及前者之時間誤差之 p(大者未排除期間運氣)**(定義見合約 §5,含損益歸因與三等分;完整評估一律算出,不必另跑替換版):「組成可重現之比例」接近 100% 者,績效來自方向與活躍度之組成,不是挑中了誰。不同持倉上限或選集大小之 S 不能直接比,看超額與 p。',
        `- **防偶然**:回測期只有${btLenText}。參數看平原(鄰近格點同向)不看單點最高;${ph('個相位')}同向比平均高更重要;含隨機抽取、或主鍵大量同分(入選者實際由同分次序 \`ctx.meta.tie\` 決定)者,其結果隨亂數種子 / 同分次序波動(迴圈會同時換兩者重放)。${isVerify ? '機制要說得出它抓到什麼結構、為何換一段期間仍可望成立。' : ''}`,
    ].join('\n')

    let nodeBrief = (c) => {
        let wd = rel(c.workDir)
        let t = c.task
        let L = []
        L.push(`# 節點任務書 —— ${roundName(c.round)} / 節點 ${c.nodeId}(第 ${c.attempt} 次)`)
        L.push('')
        let lib = libText()
        L.push(`你是本專案 rsi 迴圈之「節點 agent」。本專案要從一個${lib ? `${lib}策略之` : ''}策略庫裡,找出「自適應挑選策略」:${cadDays === 7 ? '每週' : `每 ${cadDays} 日`}只憑過去之資訊挑一組策略。**目標:使回測期(${pBt})之等效年化報酬更佳 —— 穩定之正績效。**`)
        L.push('你的任務:以下列**指定之臂**為主軸,寫出一個挑選模組(JavaScript),用評估器在回測期上回測、依結果迭代,最後交付挑選模組與節點文件。你的交付物會由迴圈重跑核對,並由「做夢 agent」審計;數字對不上、偷看未來、硬編答案都會被判不可信。')
        L.push('')
        L.push('## 1. 指定之臂(本節點之主軸)')
        L.push('')
        //臂之層名、名稱、機制說明取自臂目錄(可經審定而擴充 ⇒ 外來文字): 層名與名稱併為一行; 說明為該項之內之引用(規則 R-REC-56)
        for (let a of t.arms) {
            let desc = mdQuote(a.desc)
            L.push(`- **${a.id}**(${strOneline(String(a.layerName))})${strOneline(String(a.title))}:${desc ? `\n${desc.split('\n').map((l) => `  ${l}`).join('\n')}` : ''}${a.grid ? `\n  - 建議格點(可自行增減): ${JSON.stringify(a.grid)}` : ''}`)
        }
        L.push('')
        //任務類型(由做夢於方向上指定; 省略 = 探索): 驗證類之設計由方向定死, 不做變體搜尋
        let isVerify = t.type === 'verify'
        L.push(isVerify
            ? '**任務類型:驗證** —— 檢驗一項既有之主張(見下「待驗之主張」),**不是**找分數更高之新機制。設計由來源方向定死;你的工作是如實實現、對照、回報。'
            : '**任務類型:探索** —— 以指定之臂寫出新機制(或在起點上加臂、改進)。')
        L.push('')
        //中性預設(規則 R-REC-55 ①): 執行規則只看該側之在倉數(各側上限一份)、入選由各策略自身之量是否達門檻決定(兩側各一條件; 入選數與多空組成是結果)、成品之形式自填(規則 R-REC-53)
        //  節點任務書有 15,000 位元組之守門(R-REC-52): 「必須偏離時說明理由」併入首句、「本節點之成績看回測期之 S 與最差相位」由 §5 承擔(整併; 不刪規則)
        L.push('「以臂為主軸」:挑選模組之關鍵決策必須來自這些臂之機制;臂以外之環節一律用**中性預設**(固定,不是調參對象;必須偏離時說明理由),並在 `code.notes` 寫明哪些是指定臂、哪些是中性預設:')
        L.push('')
        L.push('- 執行規則 `accept` 依 `sig.mode` 只看該側之在倉數(做多 `book.openLong < 25`、做空 `book.openShort < 25`),不設每日上限(要改執行層須指定之臂含 E 層)。')
        L.push('- 入選:各策略依自身之量是否達門檻;兩側各一條件(無把握之側寫「該側尚無條件」而不入選,不以值域外之門檻代替);入選數與多空組成是結果(可為零),不取名次、分位、前 K、固定席數或庫比例。')
        L.push('- 指定之臂不含 A / B 層時,不以績效或活躍度當入選條件;入選之中性預設 =「全體」或「`ctx.rand()` 逐策略獨立隨機(機率固定)」。')
        L.push('- 須定先後時以 `ctx.meta.tie[s]`,不用序號(合約 §6)。')
        L.push('')
        L.push('**臂之貢獻以「有臂 vs 去臂(換回中性預設)」之差衡量**。交付須為〔機制〕之形式(`conclusion.form` 填 `mechanism`);做不到者如實填 `clue` 並說明(見合約 §5)。')
        L.push('')
        if (t.direction && (t.direction.rationale || t.direction.expect)) {
            L.push(`### 本節點之來源方向(做夢 ${roundName(t.direction.round)};全文)`)
            L.push('')
            if (t.direction.envChanged === true) {
                L.push(ENV_CHANGED_HINT)
                L.push('')
            }
            L.push(`本節點出自 \`${t.direction.doc}\` 之「給下一輪之方向」,下列為其全文;其中之**實作要求、對照、格點與判定方式都是本節點之任務內容**(與上列中性預設牴觸時以方向為準,並於 \`code.notes\` 註明);做不到或不同意之處,於 \`conclusion.limitations\` 逐項寫明,不要默默略過。`)
            L.push('')
            //值為做夢 agent 所寫: 併為一行再放入清單項(其內之換行、標題、圍欄不得成為任務書之結構; 規則 R-REC-56)
            if (t.claim) {
                L.push(`- **待驗之主張**:${strOneline(String(t.claim))}`)
            }
            if (t.direction.rationale) {
                L.push(`- **依據**:${strOneline(String(t.direction.rationale))}`)
            }
            if (t.direction.expect) {
                L.push(`- **預期與判定方式**:${strOneline(String(t.direction.expect))}`)
            }
            L.push('')
        }
        //主控之加派說明(2026-12-11; 本節點為主控於本輪臨時加派且附說明者才有; 其餘逐字不變)
        if (typeof t.addBrief === 'string' && t.addBrief) {
            L.push('### 主控之加派說明(本節點為主控於本輪臨時加派)')
            L.push('')
            L.push('下列為主控之原文,**為本節點之任務內容**(與上列中性預設牴觸時以此為準,並於 `code.notes` 註明);做不到或不同意之處,於 `conclusion.limitations` 逐項寫明。')
            L.push('')
            L.push(mdQuote(t.addBrief))
            L.push('')
        }
        L.push('## 2. 起點')
        L.push('')
        if (t.base) {
            L.push(`- 起點節點 \`${t.base.nodeId}\`(迴圈重跑之回測期 S ${t.base.S}、階梯 ${t.base.ladder}):其挑選模組已複製到 \`${wd}/base_pick.mjs\`,節點文件 \`${t.base.doc}\`。${Array.isArray(t.base.inactiveArms) && t.base.inactiveArms.length ? `起點所指派之臂中 ${t.base.inactiveArms.map((a) => strOneline(String(a))).join('、')} 於其交付版未作用(試過後關閉),起點之成績不含該臂。` : ''}`)
            L.push('- 你要在它之上加入(或改進)指定之臂;交付之 `pick.mjs` 須是完整模組(不是差異檔)。並以起點為比較對象說明是進步、持平或退步(回測期之 S、最差相位、對隨機挑之超額)。')
        }
        else if (isVerify) {
            L.push(`- 無指定之起點:以來源方向所指之成品為底(迴圈已把方向指名之節點成品複製到你的工作夾:\`${wd}/ref_<節點 id 前 8 碼>.mjs\`,見 §3);比較對象是方向所指之對照。`)
        }
        else {
            L.push('- 無起點:從零寫。比較對象是同劑量虛無(回測期之隨機挑)。')
        }
        L.push('')
        L.push('## 3. 參考資料(請先讀)')
        L.push('')
        L.push('- `docs/pick-contract.md`:挑選模組合約(**必讀**:`ctx` 提供什麼、`accept` 怎麼寫、限制與常見錯誤)。')
        L.push('- `examples/pick_example.mjs`:可執行之最小範例。')
        if (t.toolbox) {
            L.push(`- \`${t.toolbox.index}\`:**共用工具索引**(函式片段、樣板、診斷腳本、擴充診斷;現有 ${t.toolbox.nTools} 個)。**先讀其「依情境找工具」一節**(遇到什麼情況 → 用哪個檔);有合用者先用它,不要重寫;挑選模組不得 \`import\`,片段請**複製**進自己的檔。用了哪些寫入 \`code.reused\`。`)
        }
        for (let r of t.refs || []) {
            L.push(`- \`${strOneline(String(r.path))}\`:${strOneline(String(r.why))}`)
        }
        L.push('')
        L.push('## 4. 工具')
        L.push('')
        L.push('```bash')
        let ex = isVerify ? 'pick' : 'try_a'
        L.push(`node g_eval.mjs --pick ${wd}/${ex}.mjs --mode quick                              # 迭代用(回測期;相位 0、3;約 10 秒)`)
        L.push(`node g_eval.mjs --pick ${wd}/${ex}.mjs --mode full --out ${wd}/${isVerify ? 'result_full' : 'full_a'}.json   # 完整評估(回測期;${ph('相位')} + 虛無;約 30 ~ 60 秒)`)
        //重疊率以 quick --ref 量、可一次給多個參考(試驗 T1 之條款; 觀察後已採納, 見 src/domain/briefTrials.mjs)
        L.push(`node g_eval.mjs --pick ${wd}/${ex}.mjs --mode quick --ref ${wd}/control.mjs${t.base ? `,${wd}/base_pick.mjs` : ''}   # 與參考模組之選集重疊率`)
        L.push('```')
        L.push('')
        //(整併; R-REC-55 ⑤: 括號內原列 ctx 之行為〔每個決策只看得到決策棒以前之資訊、挑選函數自帳本起點連續執行而只計回測期之決策〕, 與合約 §2 重複 —— 改指向合約 §2)
        L.push('- **評估器預設評估回測期**(`ctx` 之行為見合約 §2)。`--period train` 可看同一模組在訓練期之表現,**只供診斷**(見 §5)。')
        L.push('- 實驗用之其他版本(檔名見 §6 第 3 點)同樣以 `g_eval.mjs` 評估;不要自己寫程式讀策略庫或帳本檔計算績效。')
        L.push('- `--ref <模組>`:輸出本模組與參考模組(對照版、' + (t.base ? '起點之複本 `base_pick.mjs`、' : '') + '§3 所列參考節點成品之複本 `ref_<節點 id 前 8 碼>.mjs`;皆已在你的工作夾內)每次決策之選集重疊率。**要報「名單換掉多少」「與某成品之重疊率」時用它**,不必自己在 `tag` 內算。**重疊率以 `--mode quick` 量即可,不要為它多跑一次完整評估。**')
        L.push('- `--member <鹽>:<0|1>`:**成員重抽** —— 以策略庫之一半重跑同一個模組(模組不必改寫),檢驗內容是否依賴特定成員;結果不是正本,交付之 `result_full.json` 不帶此選項;每次評估照常記入評估紀錄(`--mode full` 者計入完整評估次數;細節見合約 §5)—— 方向指明、或要自檢「換一批策略是否仍成立」時才用。')
        L.push('')
        L.push('## 5. 判準(定義見 `docs/pick-contract.md` §2 與 §5;此處只列判讀要點)')
        L.push('')
        L.push(nodeCriteria(isVerify))
        L.push('')
        L.push('## 6. 做法要求')
        L.push('')
        //一實驗一檔與最終版(試驗 T1 之條款已採納: 同一內容不重跑完整評估)
        //  驗證類: 設計由方向定死 ⇒ 交付版一開始就寫成 pick.mjs; 探索類: 依回測期之結果迭代 ⇒ 每個版本一個檔, 最後把選定者與其結果檔複製成 pick.mjs / result_full.json(不重跑)
        //  探索類之第 2 點已寫「迴圈會記錄評估次數與相異選集數」⇒ 此處只在驗證類(第 2 點只寫評估次數)重述
        let tailFile = '**同一內容不要完整評估兩次**(只加 `tag`、只加 `--ref` 或換檔名重跑都不是新版本' + (isVerify ? ';迴圈會記錄完整評估之次數與相異選集數' : '') + ')。一次只執行一個評估指令(不用 shell 迴圈或 `&&` 串接)。要寫進 `findings` 之比較以 `full` 為準(`quick` 只跑相位 0、3,排序可能相反)。'
        let oneFile = isVerify
            ? '3. **一實驗一檔**:**交付版一開始就寫成 `pick.mjs`**(設計由方向定死),對照與其他檔另存檔名,完整評估都加 `--out`(交付版 `' + wd + '/result_full.json`、其他 `' + wd + '/full_<名>.json`);**評估過之檔不再改寫**(含 `pick.mjs`、`control.mjs`)。' + tailFile
            : '3. **一實驗一檔**:每個版本另存 `try_<版本名>.mjs`,完整評估都加 `--out ' + wd + '/full_<版本名>.json`;**評估過之檔不再改寫**(要改就另存新檔名;含 `control.mjs`)。' + tailFile
        let finalStep = isVerify
            ? '5. `pick.mjs` 之完整評估結果即交付用之 `' + wd + '/result_full.json`(不帶 `--ref`;**已跑過就不必再跑**),把其中之數字**原樣**抄入 `results.claimed`。'
            : '5. **最終版**:把選定之實驗檔**複製**成 `pick.mjs`,並把它的完整評估結果檔複製成 `' + wd + '/result_full.json`(**內容相同就不必重跑**;須為不帶 `--ref` 之完整評估),把其中之數字**原樣**抄入 `results.claimed`。'
        if (isVerify) {
            L.push('1. **先寫規劃再評估**:第一次完整評估之前,先把 `node.json` 之 `plan` 寫好 —— `plan.hypotheses` 之第一條**原樣寫出待驗之主張與其判定方式**(§1 之來源方向),`plan.approach` 寫方向所定之設計(交付版與對照版各是什麼)。(迴圈會檢查 `node.json` 之首次寫入是否早於第一次完整評估。)')
            L.push('2. **只做方向指明之版本與對照**:不另試變體、不調參數、不換交付版;完整評估以方向所列之次數為限(未列者至多 4 次;迴圈會記錄評估次數)。方向之設計做不到或有誤時,**不要自行改設計**:照能如實做到之部分交付,於 `conclusion.limitations` 逐項寫明。每次評估記入 `results.experiments`;沒跑過者不得列數字。')
            L.push(oneFile)
            L.push('4. **對照**:依方向所指(多半是把被檢驗之成品**原樣複製**為 `' + wd + '/control.mjs`)交 `control.mjs` 與其 `full_control.json`;重疊率以 `--mode quick --ref ' + wd + '/control.mjs` 量一次(方向另指名其他成品者,以逗號一併列入;另存 `quick_ref.json`),不必為它另跑完整評估。於 `conclusion.summary` 寫出兩者之 S、超額之差、**選集重疊率**與**選集組成**(每隻訊號數、做多比例)。')
            L.push(finalStep)
            L.push('6. 寫結論(`conclusion`):`summary` 之首句依序寫 ①設計是否如實實現 ②作用量(名單換掉多少、組成差多少)③回測期之結果依方向所寫之判定方式,主張是否成立;**填 `claimVerdict`** = `confirmed`(方向所寫之判定各項皆達成)或 `refuted`(任一項未達),並在 `claimNote` 用一句話寫哪一項未過、差多少。驗證類之結論就是主張之判定:**不填 `outcome`**(交付版之 S 相對對照之高低不是結論 —— 例:半庫之 S 本來就低於全庫)。不要為了讓主張成立(或不成立)而調整設計;負面結果同樣有價值。')
        }
        else {
            L.push('1. **先寫規劃再評估**:第一次完整評估之前,先把 `node.json` 之 `plan` 寫好 —— 怎麼實現指定之臂、要試哪些變體與格點、各自之機制理由;`plan.hypotheses` 之第一條寫「此機制抓到什麼市場結構或數據特徵,為何可望使回測期之績效更佳、且換一段期間仍成立」。(迴圈會檢查 `node.json` 之首次寫入是否早於第一次完整評估。)')
            L.push('2. **依回測期之結果迭代,但每一步都要有理由**(完整評估 3 ~ 12 次;迴圈會記錄評估次數與相異選集數):可以依結果改進並交付最佳者,但**交付版須是「平原上的一點」而非單點最高**(見 §5「防偶然」;另須對照之差明顯;只靠某一個參數值或某一個相位者不要交)。每次都記入 `results.experiments`(做了什麼、關鍵數字;標明是 S 還是等效年化、選集大小 / 持倉上限),沒跑過者不得列數字;交付版在第幾次、為何選它,寫入 `conclusion.summary`。**依狀態切換之機制**:「狀態 → 動作」之映射須在看回測期之分狀態損益以前依假說寫入規劃;用探針讀出映射者須於節點文件註明,探針之格數計入嘗試,且其安慰劑之勝出不作為內容之證據。')
            L.push(oneFile)
            //有起點而方向未指定對照者: 去臂 = 起點本身(規則 R-REC-19); 新加之臂皆屬取法 / 執行層(D、E)者另註判讀方式
            let newArms = t.base && Array.isArray(t.base.arms) ? t.arms.filter((a) => !t.base.arms.includes(a.id)) : []
            let ruleOnly = newArms.length > 0 && newArms.every((a) => a.layer === 'D' || a.layer === 'E')
            let baseCtl = t.base
                ? '未指定而**有起點**者(本節點即是),`control.mjs` = **起點成品之逐位複本**(於工作夾內把 `base_pick.mjs` 原樣複製為 `control.mjs`):本節點新加之臂之貢獻 = 交付版與起點之配對差。' + (ruleOnly ? '**新加之臂屬取法 / 執行層(' + newArms.map((a) => a.id).join('、') + '):判讀以「同一份排序或選集、只換取法 / 執行規則」之配對差、每單平均損益與組成對照為準** —— 持倉上限、下單閘之類會改變同時持倉之峰值(等效年化之分母),不同規則之間不直接比 S。' : '')
                : '未指定時,另交「同執行規則、同選集大小,只把指定臂換成中性預設」之 `' + wd + '/control.mjs`。'
            L.push('4. **去臂對照**:**來源方向已指定對照版者,`control.mjs` 即該對照**(多為同種子配對:`ctx.rand` 之消耗與交付版相同);' + baseCtl + '對照版之完整評估存成 `full_control.json`,並於 `conclusion.summary` 寫出兩者之 S、超額之差與**選集組成**(評估輸出之「選集組成」列:每隻訊號數、做多比例;分數受這兩者影響很大,見合約 §5)—— 臂若只改變這兩者,差值就不是臂之內容。選集很大而下單率低時,另把「下單集中度」列寫進 `findings`。')
            L.push(finalStep)
            L.push('6. 寫結論(`conclusion`):相對比較對象之判定(`outcome`,擇一值見範本)、發現、限制、後續想法。沒達標如實寫;負面結果同樣有價值。來源方向寫有判定方式(「預期」一欄列出達標條件)者,另填 `claimVerdict` = `confirmed`(各項皆達成)/ `refuted`(任一項未達)與 `claimNote`(一句話:哪一項未過、差多少);方向未寫判定方式者省略這兩鍵。')
        }
        //資訊來源之自報(規則 R-REC-47): 成品用到庫彙總量(第 3 級)者自報一句; 探索類另交一個兩側席次固定之對照版(可即 control.mjs); 不新增結構化欄位; 名詞定義在合約 §5「判讀名詞」
        //  節點任務書有大小之守門(逾 15,000 位元組即整併; unit-texts、unit-briefTrials) ⇒ 此條務求精簡, 定義不重述(見合約)
        //  側別曝險之判定關閉者(settings.rsi.exposure = false; 規則 R-REC-55 ③): 不要求「兩側席次固定」之對照版 ⇒ 只留自報一句(探索與驗證同)
        L.push('7. **資訊來源**:成品用到庫彙總量(第 3 級,見合約 §5)者,於 `conclusion.summary` 自報「資訊來源:第 3 級(用到之彙總量是什麼)」' + (!exposureOn ? '。' : ';' + (isVerify ? '驗證類不另交對照版。' : '探索類另交一個「兩側席次固定」之對照版(可即 `control.mjs`,或另存一檔並完整評估一次,計入評估次數),並寫出兩者之組成對照之超額。')))
        L.push('')
        L.push('## 7. 交付(全部放在 `' + wd + '/`)')
        L.push('')
        L.push('- `pick.mjs`:最終挑選模組(含 `export const meta = { arms: [' + t.arms.map((a) => `'${a.id}'`).join(', ') + '], params: {…}, desc }`)。')
        L.push('- `result_full.json`:最終版之完整評估結果(見 §6 第 5 點;不要手改)。')
        L.push('- `control.mjs` 與 `full_control.json`:去臂對照版與其完整評估結果(見 §6 第 4 點)。')
        L.push('- `node.json`:節點文件之 agent 部分。**照 `' + wd + '/node.template.json` 之鍵填寫**,必須是合法 JSON(UTF-8、雙引號、無註解、無結尾逗號)。`results.claimed` 各欄之來源:`S` ← `score.S`、`ladder` ← `score.ladder`、`eqYrMean` ← `metrics.op.eqYr.mean`、`eqYrMin` ← `metrics.op.eqYr.min`、`monthlyOrders` ← `metrics.op.monthlyOrders.mean`、`peakHold` ← `metrics.op.peakHold.max`、`nullP` ← `metrics.null.p`、`selHash` ← `metrics.selHash`。' + (t.toolbox ? '`code.shareable`:你本次所寫、**其他節點也可能用到**之輔助各列一筆 `{ file, what }`,沒有則空陣列 —— 做夢會把值得共用者整併進共用工具區。' : ''))
        //未作用之臂(規則 R-REC-20): 指派之臂經實測後於交付版關閉者須如實列出, 看板之各臂成績與補位載體之臂組合才不會把載體之分數算在該臂上
        L.push('- `code.inactiveArms`:指派之臂中,**交付版未作用者**之 id;沒有則空陣列。試過而關閉是正常結果,如實填寫即可(`meta.arms` 照列指派之全部臂,不必刪)—— 各臂之成績只計作用中之臂。')
        //臂目錄之提案(規則 R-ARM-1): 節點亦可提新臂 / 新層 / 修訂 / 停用; 由做夢彙整、主控審查
        L.push('- `conclusion.armProposals`(選配;沒有就留空陣列):**臂目錄不是封閉的**。你做出來之機制若不屬於任何現有之臂,或你發現某個臂之定義有問題(過寬而涵蓋多種不相干之機制、與他臂重疊、說明有誤、依合約做不到),各列一筆 `{ kind, arm, layer, title, mechanism, boundary, evidence }`:`kind` = `new`(新臂)/ `layer`(新的一層,即新的臂之種類)/ `revise`(修訂既有臂之定義或範圍)/ `retire`(停用或併入他臂);`arm` = 既有臂之 id(`revise` / `retire` 必填);`title` = 名稱(`new` / `layer` 必填);`mechanism` = 機制之中性描述(做什麼、用到什麼資訊;不寫結論與數字。`revise` 寫修訂後之定義、`retire` 寫理由);`boundary` = 與既有臂之界線;`evidence` = 依據。提案由做夢彙整、主控審查;**提案不影響本節點之任務**(仍以指定之臂交付,不因想提案而多做實驗)。')
        L.push('')
        L.push('## 8. 禁止(迴圈會掃描你執行過之指令與所寫之檔;觸及者記入節點文件,由審計處置)')
        L.push('')
        L.push('- **只能寫自己的工作夾** `' + wd + '/`(含 `--out`、輸出重導向、測試用之暫存檔);不得改 `' + codeRootRel + '/`、`g_*.mjs`、`settings.json`、`arms/`' + (t.toolbox ? '、共用工具區' : '') + ' 與其他任何檔。')
        L.push('- **可讀**:`docs/`、`examples/`、`rsi/records/`(節點文件 `' + rel(st.records.nodeDir) + '/` 與做夢文件)、`rsi/ARMS_BOARD.md`' + (t.toolbox ? '、共用工具區 `' + t.toolbox.dir + '/`' : '') + (hasStore() ? '、共同儲存區 `' + storeRel + '/`(全部已執行節點之挑選策略;見下條)' : '') + ',以及本任務書 §1 ~ §3 明列之起點、參考節點之成品與做夢之診斷模組。**不得讀取或列出其他節點之工作夾,也不得列出 `' + rel(st.records.workDir) + '/` 本身**(同輪之節點正在併行,互看會使結果不獨立)。')
        if (hasStore()) {
            L.push('- **動手前先看共同儲存區之總表** `INDEX.md`:已有哪些機制、各自之回測期挑選內容與**保留期之正負號**(保留期 = 回測期之後、未用於搜尋之期間;只有正負號,數字不提供;用法與限制見其 README)' + (hasCross() ? '、**其他標的之正負號**(同一挑選模組原樣不改、於另一標的之策略庫上評估;回測期與保留期各一;只有正負號,數字不提供;讀法同保留期)' : '') + '。不重做已有之設計;要參考其他節點之成品者,讀該區內之程式碼複本(不讀其工作夾)。')
        }
        L.push('- **不得**:讀取 `data/`、`tmp/` 或專案夾以外之任何路徑(含策略庫專案、私有資料與舊制之備份);執行 `g_backtest.mjs`;讀取迴圈驗證之原始碼(`g_backtest.mjs`、`' + codeRel + '/backtest*.mjs`、`' + codeRel + '/verify*.mjs` —— 評估時 `ctx` 之行為已寫在合約 §2);以 `--no-log` 或 `--seed` 執行評估(只供迴圈使用);硬編策略序號清單或日期清單;使用決策日之後之資訊(回測期之結果只能經由「依結果改機制」影響你的挑法,不得把回測期之答案寫進模組)。')
        L.push('- 只評估自己工作夾內之模組(要跑範例或他人之成品,先複製進來)。讀過評估器或迴圈之其他原始碼(`g_eval.mjs`、`' + codeRootRel + '/eval/`、`' + codeRootRel + '/arsi/`)者,於 `conclusion.limitations` 寫明讀了哪些檔與原因;覺得評估器或合約有缺陷或沒寫清楚,也寫在那裡。')
        if (c.rework) {
            L.push('')
            L.push('## 9. 本次為重做(做夢 agent 之審計要求)')
            L.push('')
            //整段引用: 要求為做夢 agent 所寫, 其內之標題或沒有關閉之圍欄不得改變任務書之結構(其後之章節照常可讀; 規則 R-REC-56)
            L.push(mdQuote(c.rework))
            L.push('')
            L.push(`前一次之交付物在 \`${wd}/attempt${(c.prevDoc && c.prevDoc.attempt) || 1}/\`(\`pick.mjs\` 另留一份在 \`${wd}/pick.mjs\` 供你修改);前一次之節點文件(含審計意見)在 \`${rel(path.join(st.records.nodeDir, `${c.nodeId}.md`))}\`。請針對上述要求修正,並在 \`conclusion.summary\` 說明改了什麼。`)
        }
        //寫法守則(做夢維護; 規則 R-MON-3): 原文附於末(有條目才列)
        let gNode = guidesOn ? guideText(FD_ROOT, GUIDE.node) : ''
        if (gNode) {
            L.push('')
            L.push('## 補充守則(做夢依各輪之教訓維護;與上文牴觸時以上文為準)')
            L.push('')
            L.push(gNode)
        }
        L.push('')
        L.push('完成後,回覆之**最後一行**只寫:`DONE ' + wd + '/node.json`;無法完成則寫 `FAILED <原因>`。不要輸出其他收尾段落。')
        L.push('')
        return L.join('\n')
    }

    let nodePrompt = (c) => `請閱讀 ${rel(c.workDir)}/brief.md(節點任務書)並完成其全部要求;過程中自行使用工具讀檔、寫檔、執行指令,不要向我提問。完成後最後一行只輸出 DONE ${rel(c.workDir)}/node.json;無法完成則輸出 FAILED <原因>。`

    let nodeTemplate = (c) => ({
        plan: { target: '(本節點要達成什麼)', approach: '(打算怎麼實現指定之臂、試哪些格點或變體)', hypotheses: ['(預期會看到什麼;可多條)'] },
        code: { artifact: `${rel(c.workDir)}/pick.mjs`, files: ['(其他實驗檔之路徑;無則空陣列)'], reused: ['g_eval.mjs', '(用到之 ctx 介面, 如 ctx.stat(90);用到之共用工具)'], notes: '(哪些環節是指定臂、哪些是中性預設;關鍵參數)', inactiveArms: [], ...(c.task && c.task.toolbox ? { shareable: [{ file: '(檔名)', what: '(做什麼;為何其他節點也用得到。沒有可共用者把此陣列清空)' }] } : {}) },
        results: {
            claimed: { S: 0, ladder: 0, eqYrMean: 0, eqYrMin: 0, monthlyOrders: 0, peakHold: 0, nullP: 0, selHash: '' },
            experiments: [{ what: '(做了什麼: 參數 / 變體)', outcome: '(結果: 關鍵數字與判讀)' }],
        },
        //form: 成品之形式之自填(規則 R-REC-53; 預填 null = 未歸類; 填法見任務書 §1 之末句: mechanism = 〔機制〕、clue = 〔線索〕)
        conclusion: { ...(c.task && c.task.type === 'verify' ? {} : { outcome: 'improved | neutral | worse | failed(擇一)' }), summary: '(一段話: 相對比較對象之結果與原因)', findings: ['(發現)'], limitations: ['(限制 / 評估器或合約之不足)'], nextIdeas: ['(後續值得試之方向)'], armProposals: [], ...(c.task && c.task.type === 'verify' ? { claimVerdict: 'confirmed | refuted(擇一: 主張依方向所寫之判定方式是否成立)', claimNote: '(一句話: 哪一項未過、差多少;皆達成則寫各項之數字)' } : {}), form: null },
    })

    let dreamBrief = (c) => {
        let wd = rel(c.workDir)
        let x = c.context
        //req: 主控對本輪做夢之要求(規則 R-RUN-9; 無或為空白者為 null ⇒ 任務書與改前逐字相同)
        let req = x.request && typeof x.request.why === 'string' && x.request.why.trim() ? x.request : null
        let L = []
        L.push(`# 做夢任務書 —— ${roundName(c.round)}`)
        L.push('')
        L.push('你是本專案 rsi 迴圈之「做夢 agent」。每輪節點 agent 各自以指定之臂寫出挑選模組並交付節點文件;你的工作是**審計**這些交付、**彙整**本輪學到的事、給下一輪**方向**' + (x.toolbox ? '、**擴建**共用工具(把節點各自寫之可共用輔助整併成共用工具;§4)' : '') + ',並更新專案之指引文件。你的做夢文件是未來節點 agent 的主要參考,品質直接決定下一輪之探索品質。')
        L.push('')
        L.push(`**你與節點共同之目標:找出自適應挑選策略,使回測期(${pBt})之等效年化報酬更佳 —— 穩定之正績效。** 你給之方向、彙整與取捨,都以「能否使回測期之績效更佳、且不是偶然」為準。`)
        L.push('')
        let lib = libText()
        L.push(`背景:${lib ? `策略庫${lib}策略;` : ''}挑選模組每 ${cadDays} 日只憑過去資訊挑一組,評估器以其後實際訂單算等效年化(**評估期 = 回測期 ${pBt}**;${ph('相位')};挑選函數自帳本起點連續執行,只有落在回測期之決策計入績效)。節點與你都可以直接跑回測期之回測、看完整數字。合約見 \`docs/pick-contract.md\`(**先讀**)。判準:`)
        L.push('')
        L.push(ladderText())
        L.push('')
        L.push(background())
        L.push('')
        //主控對本輪做夢之要求(規則 R-RUN-9; context.request = { why, dreamOnly }): 原文列於任務書之最前; 只做夢輪次另說明本輪之範圍
        //  未帶要求(或要求為空白)者此節不出現, 任務書與改前逐字相同
        if (req) {
            L.push(`## 0. 主控之要求${req.dreamOnly ? '(本輪為「只做夢」輪次)' : ''}`)
            L.push('')
            if (req.dreamOnly) {
                L.push('**本輪沒有可審計之節點**:主控(迴圈之維護者)要求你在沒有新節點之情形下做一次夢。審計範圍為空(`audits` 給空陣列;§2 之規程本輪不適用),其餘照常 —— 彙整(§3;範圍為**整棵樹與前次做夢文件**,不限本輪)、預先核對、' + (x.toolbox ? '擴建(§4)、' : '') + '給下一輪之方向、更新專案之指引文件。`synthesis.summary` 寫明本輪未執行節點與本次重審之依據;前次方向之回顧照範本逐條填(未執行者 `not-run`)。重審後仍無可派之方向時,`guidance.directions` 給空陣列並在 `synthesis.overview.adjust` 寫明理由,不必湊數(本輪此例外優先於 §3 對「向外之方向」之要求)。')
                L.push('')
            }
            L.push('主控之要求(原文):')
            L.push('')
            L.push(mdQuote(req.why.trim()))
            L.push('')
        }
        L.push('## 1. 本輪審計範圍')
        L.push('')
        //經 mdTable 逐格轉換: 迴圈檢查之文字引用 agent 所下之指令, 可含豎線與換行(原直接放入: 其後各欄被擠掉或表格斷列; 規則 R-REC-56)
        L.push(mdTable(
            ['節點', '臂', '起點', '類型', '來源方向', '回測期 S / 最差相位 / 對隨機之超額 / 階梯', '組成對照之超額 / p / 時間誤差之 p / 可重現;幾何對照之超額 / p', '否決', 'agent 自報 S', '評估次數', '迴圈檢查', '節點文件', '工作夾'],
            x.nodes.map((n) => [
                `\`${n.nodeId}\``,
                n.arms.join(' + '),
                n.base ? n.base.slice(0, 8) : '無',
                n.type === 'verify' ? '驗證' : '探索',
                n.from ? `做夢 ${roundName(n.from.round)}` : '—',
                `**${n.S}** / ${typeof n.worst === 'number' ? n.worst.toFixed(1) : '—'} / ${typeof n.excess === 'number' ? n.excess.toFixed(1) : '—'} / ${n.ladder}`,
                n.comp ? `${typeof n.comp.excess === 'number' ? n.comp.excess.toFixed(1) : '—'} / ${n.comp.p} / ${pTextOf(n.comp.timeP)} / ${typeof n.comp.share === 'number' ? `${Math.round(n.comp.share * 100)}%` : '—'}${n.comp.triggered === false ? '(組成與隨機相近)' : ''}${Array.isArray(n.comp.marks) && n.comp.marks.length ? `(${n.comp.marks.join('、')})` : ''}${n.geo ? `;${typeof n.geo.excess === 'number' ? n.geo.excess.toFixed(1) : '—'} / ${n.geo.p}` : ''}` : '—',
                n.vetoed ? '是' : '否',
                n.claimedS === null ? '未報' : n.claimedS,
                `${n.nEvals === null || n.nEvals === undefined ? '—' : `${n.nEvals}${typeof n.nFull === 'number' && typeof n.nFullSel === 'number' ? `(完整 ${n.nFull}、相異選集 ${n.nFullSel})` : ''}`}${typeof n.pickSec === 'number' ? `;成品每次完整評估之挑選耗時 ${n.pickSec} 秒` : ''}`,
                n.issues.length ? n.issues.join(';') : '無異常',
                `\`${n.docMd}\``,
                `\`${n.workDir}/\``,
            ]),
        ))
        if (req && !x.nodes.length) {
            L.push('')
            L.push('本輪無可審計之節點。')
        }
        //任務書條款之隨機對照(src/domain/briefTrials.mjs): 讓做夢知道同一輪之節點任務書有兩種版本, 審計依各自之任務書
        {
            let tv = x.nodes.filter((n) => n.trial && n.trial.id)
            let tid = tv.length ? tv[0].trial.id : null
            let tr = tid ? TRIALS.find((q) => q.id === tid) : null
            if (tr) {
                let grp = (v) => tv.filter((n) => n.trial.id === tid && n.trial.variant === v).map((n) => `\`${n.nodeId.slice(0, 8)}\``).join('、') || '無'
                L.push('')
                L.push(`**任務書條款之試驗 ${tr.id}**(迴圈維護者之隨機對照;同一輪之節點任務書有兩種版本):B 組(${grp('B')})之任務書改為「${tr.title}」,A 組(${grp('A')})為現行條款。**審計依各節點自己的任務書(其工作夾之 \`brief.md\`)判斷**;組別本身不是問題,也不必評論試驗之成敗(由迴圈維護者依事先定之指標判定)。`)
            }
        }
        if (c.reworkedIds.length) {
            L.push('')
            L.push(`其中 ${c.reworkedIds.map((i) => `\`${i.slice(0, 8)}\``).join('、')} 為上一輪判「重做」後之新交付(節點文件之「歷史」列有前次之審計意見;請確認是否已改正)。`)
        }
        if (x.failed && x.failed.length) {
            L.push('')
            L.push(`本輪另有 ${x.failed.length} 個節點未交付可評估之成品(不在審計範圍;下輪可能重派):${x.failed.map((f) => `\`${f.nodeId.slice(0, 8)}\`(${f.arms.map((a) => strOneline(String(a))).join('+')}:${strOneline(String(f.error))})`).join(';')}。彙整時可提及原因。`)
        }
        L.push('')
        L.push('每個工作夾內有:`brief.md`(該節點之任務書)、`pick.mjs`(最終挑選模組)、`node.json`(agent 所填)、`result_full.json`(agent 自跑之完整評估)、`harness_full.json`(**迴圈重跑之完整評估 = 正本**)、`control.mjs` 與 `full_control.json`(去臂對照版;任務書要求交付)、`agent_a*.log`(agent 輸出紀錄;`node tools/logEvals.mjs <該檔>` 可列出其每次評估之結果)、其餘為 agent 之實驗檔。')
        L.push('')
        L.push('## 2. 審計規程(逐節點)')
        L.push('')
        L.push('1. **讀成品**:讀 `pick.mjs`。是否真的以指定之臂為主軸?是否守中性預設(`accept` 依 `sig.mode` 只看該側之在倉數 —— 做多 `book.openLong < 25`、做空 `book.openShort < 25`,無日上限;入選由各策略自身之量是否達門檻決定、兩側各一條件、入選數與多空組成是結果,不取名次、分位、前 K、固定席數或庫比例;非指定之層不以績效 / 活躍度當入選條件;須定先後者以 `ctx.meta.tie`;偏離者有無說明)?**判定成品之形式**:〔機制〕(逐策略之入選條件)之 `form` 填 `mechanism`,〔線索〕(依名次、分位、前 K、固定席數、庫比例或庫彙總量入選)填 `clue`(範本已預填節點之自標;與節點自標不一致時以你為準,理由記於 `evidence`;名詞見合約 §5)。「去臂對照」(`control.mjs`)是否只差在指定臂、其差值是否支持結論?有無偷看未來(只能用 `ctx` 給的走勢前向資訊)、硬編策略序號、依賴執行順序或模組層狀態(`accept` 須為純函數)、其他取巧?**驗證類之節點**(上表「類型」)另查:交付版是否即方向所定之設計(未另試變體、未換交付版;看評估次數與實驗檔)、對照是否為方向所指者 —— 設計被改動者,其結果不能用來判定該主張(`prevDirections` 記 `inconclusive`)。')
        L.push('2. **核數字**:`node.json` 之自報 vs `harness_full.json`(正本);`result_full.json` 之 `metrics.selHash` 是否等於正本(不等 = 交付後又改了成品,或結果不可重現)。有疑問就自己重跑:`node g_eval.mjs --pick <工作夾>/pick.mjs --mode full --out ' + wd + '/recheck_<節點前 8 碼>.json`(你可以跑 `g_eval.mjs`,輸出只能寫在 `' + wd + '/`;**一次執行一個評估指令**,不要併行多個——本機有 CPU 上限,節點之重跑與你的診斷共用)。')
        L.push('3. **核過程與結論**:`results.experiments` 所述之實驗,在工作夾或 `agent_a*.log` 裡找得到對應之檔或輸出嗎?結論是否由數據支持(例如宣稱「加了 X 有改善」卻沒有對照)?判定(improved 等)是否與正本相符?')
        L.push('4. **判可信度** `trust`:')
        L.push('   - `trusted`:成品合規、數字可重現、過程有據、結論成立。')
        L.push('   - `partial`:成品可用,但文件 / 過程 / 結論有落差(例如自報不符、實驗無據、臂之實現偏離但仍相關、結論過度推論)。')
        L.push('   - `untrusted`:成品有前視 / 硬編 / 取巧,或結論與數據矛盾,或根本沒做指定之臂。')
        L.push('5. **定處置** `action`:')
        L.push('   - `accept`:採納(可信或部分可信而問題已如實記於 `issues`,不值得重做)。')
        L.push('   - `rework`:要該節點 agent 重做;須附 `reworkBrief`(具體、可執行:要改哪裡、要補什麼對照、要更正哪段文件)。迴圈會立即重派,下一輪由做夢再審。')
        L.push('   - `delete`:偏差太大、修正等於重做 ⇒ 刪除此節點(自樹與紀錄移除,避免污染歷史);須附 `deleteWhy`。')
        L.push('   每個節點都要給 `evidence`(你查了什麼、看到什麼;附檔名或數字)與 `issues`(問題;無則空陣列)。')
        L.push('   **定未作用之臂** `inactiveArms`:該節點指派之臂中,**交付版未作用者**之 id(試過後於交付版關閉,或交付版所做的不屬該臂之定義);範本已預填節點自報者,你讀成品後核對、增刪,沒有則空陣列。看板之各臂最佳 S、搜尋地圖之各層最高 S 與補位載體之臂組合只計作用中之臂(「已試之臂」照舊含未作用者)。')
        L.push('6. **可信度與績效分開判**:可信度(`trust`)只評成品與文件是否如實、可重現、合規,與績效高低無關 —— 回測期績效差之節點若如實,仍為 `trusted` 並 `accept`(一筆有價值之負面結果);重做只用於成品或文件本身之問題。')
        L.push(`7. **審偶然**(回測期只有${btLenText},節點可反覆回測):` + '看節點試了幾個相異版本(上表之「相異選集」)、交付版是單點最高還是平原上的一點(鄰近參數之結果是否同向)、' + ph('個相位') + '是否同向(節點文件之最差相位與各相位)、含隨機抽取或主鍵大量同分者,換亂數種子與同分次序後是否仍成立(迴圈之重放同時換兩者,列於節點文件之迴圈判讀與看板;由正轉負者迴圈檢查會列「分數不穩」)、對隨機挑之超額與 p、組成對照之時間誤差之 p。**靠多次嘗試挑出單點高分者,在 `issues` 註明「疑為偶然」**,彙整時不列為有效;必要時自己以鄰近參數或另一相位組重跑確認。把回測期之答案寫進模組(硬編日期、依回測期內之結果反推之常數清單)= `untrusted`。')
        L.push('8. **審組成**(回測期之分數受選集之方向與活躍度之影響很大):上表之「組成對照」= 評估器之同側同活躍度虛無(把選集之每一隻換成同方向、活躍度名次相鄰之隨機一隻),「幾何對照」再匹配該側內之止盈 / 止損三等分;兩者於完整評估一律算出,節點文件並列其各三等分段之均(不必自己另跑替換版;要換一種活躍度或分組之定義時才用共用工具區之樣板)。**組成對照之「可重現」≥ 80% 或其 p > ' + sc.ladder1.nullP + ' 者,彙整時把其優勢歸為組成(方向 × 活躍度),不列為該臂之挑選內容**,並於 `evidence` 記該列之數字;**p 過而時間誤差之 p 大者(標「時間誤差未過」),於 `evidence` 並列兩個 p 並註明「未排除期間運氣」**;超額只集中於某一個三等分段者註明。節點文件另有損益依多空之歸因、訓練期與回測期之做多比例(迴圈檢查列「固定側別」者 = 兩期皆只挑一側),一併核對節點之詮釋是否與之相符。**側別或活躍度本身即由當下狀態決定之成品**(其內容在組成之選擇),組成對照對它不適用:改看它是否勝過**同比例、隨機時機之安慰劑**(保留成品之狀態比例、只打亂時機,至少 2 抽;共用工具區有樣板),並以固定組成之條件探針看各狀態下之損益;**把判定依據換成落後窗之安慰劑會同時改變狀態比例,只在其比例與成品相差 < 10% 時才可用來判時機**。' + (exposureOn ? ' **迴圈檢查列「下單流量偏一側」、或擴充診斷之提示指出成品等同某一個固定狀態(例:`fixedState`)、同比例隨機時機之安慰劑(`placeboTiming`)無內容者,其優勢歸為側別曝險:彙整時不列 `worked`、不作為方向之起點;要保留其側內之機制者,於方向內指明以兩側席次固定之版本重做**(見 §3「可疑方向」)。' : ''))
        L.push('')
        L.push('## 3. 彙整與方向')
        L.push('')
        //量尺句(規則 R-REC-47 ②、R-REC-49 ②): 只計〔機制〕者(rsi.formGate; 規則 R-REC-54)改述為〔機制〕之成品中之並列、〔線索〕另述為趨勢; 側別曝險之判定關閉者(規則 R-REC-55 ③)不寫「後者是否命中可疑方向第 1 項」
        let expTail = exposureOn ? '、後者是否命中下述「可疑方向」第 1 項(命中者只是側別曝險,不是進度)' : ''
        let gaugeSentence = formGateOn
            ? `每輪在 \`summary\` **並列**寫明**目前樹上〔機制〕之成品中「內容(組成對照之超額)最高且可信」者與「回測期 S 最高且可信」者各是哪一個、S 與最差相位各多少**(進度之量尺**只計〔機制〕**;尚無〔機制〕之成品者寫明),並寫明兩者是否為同一個${expTail};〔線索〕與未歸類者之最高另述為趨勢(不是進度)。`
            : `每輪在 \`summary\` **並列**寫明**目前樹上「內容(組成對照之超額)最高且可信」之成品與「回測期 S 最高且可信」之成品各是哪一個、S 與最差相位各多少**(進度之量尺),並寫明兩者是否為同一個${expTail}。`
        L.push('- `synthesis`:本輪學到什麼(只根據本專案之節點與數據,不引用外部之既有結論):哪些機制有效 / 無效、為什麼(由數據看得出之原因)、跨節點之型態。**以回測期之績效為準**:`worked` 列回測期 S 明顯高於隨機挑(超額為正且 p 小)、各相位同向、且經你審過不屬偶然者,並寫明它距「各相位皆為正」還差多少;只在部分相位或部分亂數種子成立者列入 `patterns`,並推論它為何不穩(只在某種市況成立?靠隨機抽取?);與隨機挑無異或更差者列入 `failed`,並歸納原因。顯著比隨機差之機制也是資訊:其反向未必更好,但值得想為什麼。' + gaugeSentence)
        L.push('- `synthesis.plain`:**給使用者之白話摘要**(400 字以內;不用節點 id、臂代號、英文縮寫與程式名詞;依序四件事:本輪做了什麼與結果、目前最好的成品與其可信程度、整體搜尋之現況、下一輪要做什麼)。使用者只讀這一段就要知道現況 —— 它會放在輪末摘要 `rsi/rounds/rNNN/DIGEST.md` 與做夢文件之最前面。')
        L.push('- `synthesis.overview`:**整體研判**(跨輪;不只看本輪 —— 你每輪只審 5 個節點,整棵樹往哪裡走、有沒有走偏,只有你看得到)。先讀 `rsi/SEARCH_MAP.md`(迴圈每輪產生之搜尋地圖:逐輪趨勢、各層之覆蓋、譜系、集中度之機械指標)與前次做夢文件之「整體研判」,回答下列各項,各附依據(節點、數字):')
        L.push('  - `families`:**機制家族之歸類** `[{ name, nodes: [節點 id…], basis }]` —— 哪些成品其實押同一種結構。粒度:**同一資訊源(已實現損益 / 進出場之時間行為 / 策略之靜態屬性 / 市況…)× 同一方向(延續或反轉)× 相近之時間尺度**算同一家族;層、臂、譜系不同而結構相同者仍是同一家族。搜尋地圖已標前次之歸類與各成品用到之 `ctx` 介面,沿用、增補或推翻皆可(推翻者在 `prevReview` 說明)。')
        L.push('  - `coverage`:依家族(不是依層或臂)看,搜尋是否過於**集中**(有內容之成品與近兩輪之方向擠在同一家族)或過於**發散**(到處淺試,無一條線被驗證到可下結論);核心集中而外圍只在隨機底上各試一次者判集中,並在 `why` 分述。`verdict` = `concentrated` / `balanced` / `scattered`。')
        L.push('  - `progress`:進度之量尺逐輪是否仍在前進 —— ' + (formGateOn ? '**以「有內容且可信」之〔機制〕成品對組成對照之超額為主**(只計〔機制〕;〔線索〕與未歸類者之升降只作趨勢,不計為進度;' : '**以「有內容且可信」者對組成對照之超額為主**(') + 'S 含組成之水準,不宜單看;選集極活躍者用近期活躍度版),輔以最差相位;並寫明量尺之最高點是否已通過預先登錄之驗證(未驗者只是候選;最高者是從多個成品挑出,其 p 偏小,校正作法見合約 §5)。`verdict` = `advancing` / `flat` / `regressing`。')
        L.push('  - `localOptimum`:是否卡在**局部最佳點** —— ①譜系內之改進是否遞減(搜尋地圖列子比父之差)②若主要家族被推翻,樹上有無第二條已證有內容之線 ③候選是否同押回測期之同一種行情性質:**只列支持與反對之可觀察證據**(例:三等分、跨鍵之同峰),無可觀察量即寫「迴圈內無法判定」,不要推論成結論。`risk` = `low` / `medium` / `high`。')
        L.push('  - `blindSpots`:尚未觸及、或只淺試一次即放棄之區域(層、資訊源、假說),**至多 6 項**,各寫為何值得或不值得回頭,值得者須對應到 `adjust` 之處置(已試者之未決細節寫在 `openQuestions`,不寫在此)。`adjust`:據此,本次方向之配比與選題如何調整(**配比與理由只寫在這裡**,`summary` 不必重複)。`prevReview`:前次之整體研判,哪些被本輪之結果支持、哪些被推翻(首次留空字串)。')
        L.push('  - 三個判定在**樣本不足以判定時填 `unknown`**,並在 `why` 寫還缺什麼;不要硬下結論。**判為 `concentrated` 或 `risk` 為 `high` 時:探索類之方向中,押新家族者(方向之 `newFamily: true`)至少占一半;驗證類不計入(候選仍須先驗證);做不到須在 `adjust` 寫理由。**判為 `scattered` 時先收斂驗證。此欄隨做夢文件交給下一輪之節點與日後之做夢;其結論另寫入 `sgud/state/state.md` §2。')
        //可疑方向(規則 R-REC-47): 挑選應由各臂之機制找出, 不得建構在策略庫之上層特徵(庫彙總量)上; 命中下列形狀者依各項處置(處置優先於該成品之分數)
        //  固定文字(不帶數字之設定值、不帶任何專案之事實); 名詞定義在合約 §5「判讀名詞」(contract/pick-contract.md); 位置在 §3 之 guidance.directions 之前(寫方向時已讀過)
        L.push('- **可疑方向**(彙整與寫方向之前先過一遍;命中者依下列各項處置,處置優先於該成品之分數;名詞定義見 `docs/pick-contract.md` §5「判讀名詞」):')
        L.push('  - **資訊來源分三級**(判斷一個成品之內容用到什麼資訊):**第 1 級 = 策略自身之量**(其進出場、已實現損益、進場條件、持倉狀態);**第 2 級 = 庫內相對**(同一次決策內之分位、名次、前若干比例);**第 3 級 = 庫彙總量**(整側、型態、因子家族、行為群之彙總損益或計數,全庫之做多比例,以全庫之中位或分位切型態)—— 第 3 級把策略庫當行情之感測器,最依賴庫之組成。**用到第 3 級之成品,其內容須於隨機半庫(至少 6 個;`g_eval.mjs --member <鹽>:<0|1>`)與分層子庫(拿掉或只留庫內某一類成員;分層者以 `g_eval.mjs --subset <規則>` 評估;隨機半庫照舊可用 `--member`,或 `--subset rand:…`)重算後仍在,才可稱挑選內容**;未做者只列為候選。')
        //側別曝險之判定關閉者(規則 R-REC-55 ③): 第 1 項改列單押之界定(固定文字)、第 4 項改列中性版(同一個底之連續疊加仍要防, 只是補救不用兩側席次固定之版本), 序號不變; 開啟者(含未給)逐字不變
        L.push(exposureOn
            ? '  - **1. 側別曝險冒充挑選**:迴圈檢查列「下單流量偏一側」、或擴充診斷之提示指出成品等同某一個固定狀態(例:`fixedState`)、同比例隨機時機之安慰劑(`placeboTiming`)無內容 ⇒ 記為側別曝險:彙整時不列 `worked`,**不列為已驗證之最高、不作為其後方向與預先核對之起點**;要在其上延伸者,先以兩側席次固定之版本重做。'
            : '  - **1. 單押之界定**:多空兩側各自運行 —— 某時段只有一側下單,是各策略自身之條件之結果,不算單押;某側於整段期間恆無入選、或該側沒有自己之入選條件者才算單押。')
        L.push('  - **2. 以庫彙總量定側別或席次**(例:依整側之彙總損益或全庫之做多比例配兩側之席次):屬第 3 級,同上之要求(隨機半庫與分層子庫重算仍在才可稱挑選內容,否則只是候選)。')
        L.push('  - **3. 以落後之延續規則定側別**(依近期已實現損益之好壞決定側別或席次):須有兩種以上行情段(走勢方向不同之期間)之證據;只在單一行情段成立者列 `patterns`,不列 `worked`。')
        L.push(exposureOn
            ? '  - **4. 同一個底之連續疊加**(近數輪之方向與預先核對皆以同一成品或同一側別層為底):**探索類之方向與預先核對至少一半改用側別中性之底**(兩側席次固定之版本);做不到須在 `adjust` 寫理由。'
            : '  - **4. 同一個底之連續疊加**(近數輪之方向與預先核對皆以同一成品為底):**探索類之方向與預先核對至少一半不以該成品為起點**(改為無起點之方向、其他資訊源或尚未試過之臂);做不到須在 `adjust` 寫理由。')
        L.push('  - **5. 成員依賴**(隨機半庫之內容保持率之中位 < 0.5,或任一半庫之相位平均為負):不列 `worked`。' + (memberOn ? '迴圈之讀數:合格之新成品於派做夢之前已以隨機半庫重跑 —— 命中者 §1 之「迴圈檢查」列「提示(成員依賴)」,其餘見節點文件之迴圈判讀之「成員穩健性」一列;無迴圈之讀數者以 `--member` 自行核對。' : '') + '**「顯著」不等於穩健**:各半庫內之 p 皆小只說明各半內有超額,不說明超額之量級仍在;判定看內容保持率之量級。')
        L.push('  - **6. 內容只在庫之某一類成員成立**(某止盈止損帶、某持倉長度、某求解批次、某因子家族):標示其範圍,不外推為一般之挑選內容。')
        L.push(`- \`guidance.directions\`:給下一輪之方向 ${x.maxDirections} 條以內,每條 \`{ type, newFamily, arms: [臂 id…], base: 節點 id 或 null, claim, rationale, expect }\`:`)
        L.push('  - `type`(任務類型;節點任務書依此給不同之做法要求):`explore`(探索:寫出新機制,或在起點上加臂、改進;節點可試 3 ~ 12 個變體,依機制先定交付版)或 `verify`(驗證:檢驗一項既有之主張 —— 消融、以不同定義重複、穩健性;**設計由你在 `expect` 定死**(交付版、對照版、評估次數、判定方式),節點不得另試變體;**須寫明交付清單之 `control.mjs` 是哪一檔**(方向所指之對照版,或起點成品之逐位複本並完整評估一次以核可重現 —— 計入評估次數;不得寫「起點不重跑」,那與節點之交付清單牴觸);方向指名之節點成品,迴圈會複製到節點工作夾之 `ref_<節點 id 前 8 碼>.mjs`,寫方向時以節點 id 指名即可;**判定只設兩帶:門檻即主張本身,達到 ⇒ 成立、未達 ⇒ 不成立,不設「部分成立」之中間帶**(下一輪回顧之判定無中間值可對應;要報之範圍與差另列為「另須報」))。`verify` 須另給 `claim`:一句話寫出要檢驗之主張(例:「某成品之回測期優勢來自其排序鍵之內容,而非只是排除了休眠之策略」)。單一成品之高分在被重複(換亂數種子、鄰近參數、以不同定義重做)之前只是候選:先排驗證,再疊加機制。')
        //配比之例外之二(規則 R-REC-29): 只在派做夢當下可選之臂皆已試過(context.outward.nUntried === 0; 領域層以派做夢前之樹求得)時列出;
        //  未給 outward 或尚有未試之臂者此句不出現, 任務書與改前逐字相同。輪末摘要之附註(outwardNoteOf)以套用做夢之審計後之樹判定(同例外之一之既有寫法), 附註字串同一來源(OUT_SATURATED_NOTE);
        //  兩個時點只在「做夢判刪除某臂之唯一已試節點」時不同(該臂回到未試 ⇒ 摘要照舊標示) —— 此句寫明該情形, 使做夢依任務書所為者與摘要之判定一致
        let satClause = satOkOf(x) ? `**例外之二(向外可為 0 條;現行資訊範圍內已無可試之向外方向)**:可選之臂皆已試過(本輪即是),且你已宣告(或續存)「現行資訊範圍內已無可試之向外方向」時,方向可只含驗證類(向外 0 條),**不必另以完整評估預先核對新機制**(此時不受上句「照舊須有向外」之限);於 \`synthesis.overview.outwardSaturated\` 填 \`{ basis: 已核之機制與結果,或首次宣告之輪次與其依據 }\`(每輪重申;未填即不適用此例外),輪末摘要即記為「${OUT_SATURATED_NOTE.slice(1)}」。輪末摘要依套用你之審計後之樹判定:你判刪除之節點若是某臂唯一之已試者,該臂即回到未試,此例外不適用(須有向外)。改提 \`guidance.improvements\`(評估器之新能力、專案以外之資訊)或 \`guidance.armProposals\`(新臂)照舊每輪皆可;日後有新資訊源或新臂開放時,向外照常。` : ''
        L.push('  - **配比:向內深掘與向外探勘並行**(如蟻群:沿已有線索深掘,同時保留向外探路者)。**向內** = 以未被否決之節點為對象之驗證與改進;**向外** = 不以現有候選為起點(`base` 為 null)之探索,且「含至少一個未試之臂(看板之「未試之可選臂」)」或「押新家族(`newFamily: true`:不同於現有有內容成品之資訊源或機制;須附預先核對或具體之依據)」—— 可選之臂皆已試過時,向外即指後者。有待驗證之候選時以向內為主,但**每輪至少 1 條向外**,以免整棵樹收斂在單一線索;候選被推翻時改以向外為主。**例外(向外可為 0 條)**:可選之臂皆已試過,且你本輪已以完整評估預先核對 **3 種以上**不同之新資訊源或機制(各含兩端)而皆無內容 —— 預期作用量很小者不必硬派成方向;此時於 `synthesis.overview.outwardChecked` 填 `{ kinds: 種數, files: [所核之檔名…] }`,並於 `adjust` 列出各設計與其數字(內容、時效),輪末摘要即記為「向外 0(預先核對皆不成立)」。尚有未試之臂、或只核了 1 ~ 2 種者,照舊須有向外。' + satClause + '向外之方向同樣須寫「它抓到什麼結構、為何可望使回測期之績效更佳」,不是隨機挑臂。**用了未試之臂不等於換了機制**(r003:兩條向外之方向最後都做成與現有候選同一家族之排序鍵)⇒ 每條方向另標 `newFamily`(`true` = 押不同於現有有內容成品之資訊源或機制;`false` = 同家族之驗證、延伸或鄰點)。本次之配比與理由寫在 `synthesis.overview.adjust`(迴圈會統計並列於輪末摘要)。')
        //預先核對與求解窗後段(規則 R-REC-37): 求解窗後段(共同儲存區之 postfit 欄)是設計定案後之佐證; 用它挑設計, 它對該設計即不再獨立
        //  句內附所指之處(任務書他處不定義「求解窗後段」): 已有共同儲存區(總表)者為其 postfit 欄; 尚無者不提共同儲存區(規則 R-REC-25), 指節點文件之附算列(POSTFIT_HEAD)
        let pfRef = hasStore() ? '共同儲存區之 `postfit` 欄' : `節點文件摘要之「${POSTFIT_HEAD.replace(/:$/, '')}」一列`
        L.push(`  - **預先核對(跑前登錄)之設計取捨不得以求解窗後段(${pfRef})為判準**:此段只於設計定案後附報(否則該段對該設計即非獨立之佐證)。`)
        L.push(`  - \`arms\` 須為「可選臂」之 id(清單與各臂之現況見 \`rsi/ARMS_BOARD.md\`;機制說明見 \`arms/catalog.json\`),一個節點至多 ${maxArmsOf(st.rsi)} 臂。`)
        L.push('  - `base` 為 null(從零)或一個已採納(accept)且**未被否決**之節點 id(在其成品上加臂 / 改進;被否決者——超過硬限制或審計不可信——不得作為起點);`arms` 是該節點**完整**之臂組合(含起點已有之臂)。探索類:同臂組合 + 同起點之節點若已存在,迴圈會讓該方向之規格另帶一個區分用之鍵(依據文字之雜湊)後照常入前緣;依據文字完全相同者(同一探索之重提)才略過。**無依據文字者、或樹上尚無同規格之節點而前緣內已有同臂同起點之待執行提案者,仍會被略過**(輪末摘要列出)—— 同一機制請勿換個說法重提,不同之機制請在 `rationale` 寫清楚其差異。既有之臂之下已掛多種互不相干之機制者,宜另提新臂(`guidance.armProposals`),使看板之「已試」有意義。**驗證類:去重另含主張**(`claim` 之文字)—— 同一候選之不同主張之驗證(半庫、鄰格、換定義重複)可用相同之臂與起點,各成一個節點;主張之文字完全相同者才略過。')
        L.push('  - 方向要兼顧「擴展有希望者」(回測期 S 較高、對隨機挑之超額顯著之節點:怎麼讓它更高、各相位皆為正、更穩)與「探索未試之層」;`rationale` 寫清楚依據(哪個節點之哪個數字),並說明**此方向抓到什麼市場結構或數據特徵、為何可望使回測期之績效更佳且換一段期間仍成立**;`expect` 寫預期與判定方式(以回測期之 S、最差相位、對隨機挑或對照之差判定)。**判定若含「相鄰 / 平原 / 同向」,須寫量級門檻**(例:鄰點之' + ph('相位') + '平均、或其對組成對照之超額 ≥ 交付版之一半),只看符號不算平原;選集之每隻訊號數為全體隨機之 2 倍以上者(或預期會如此者),判準另含近期活躍度之組成對照(`metrics.ext.nullRecentAct.side`)之超額與 p。判準以組成對照之 p 為條件者,併列其時間誤差之 p(`metrics.nullSideAct.time.both.pTime`)。**對照以評估器內建之組成對照 / 幾何對照(' + nDraws + ' 抽)為準**,不要求節點另手跑單抽之替換樣板(只有要換活躍度或分組之定義時才指名樣板)。要量選集重疊率時寫「以 `quick --ref` 量」(不計為版本;交付之 `result_full.json` 不帶 `--ref`),不寫「交付版之 full 加 `--ref`」或「不跑 quick」。**探索方向之交付規則須與判定所用之條件一致**:交付規則與判定用同一組量,不另寫較寬之規則。**判定量會隨抽取而變者**(池內隨機抽取之成品;或依鍵取席而迴圈重放之 S 與主分數相差 > 5、下單率 < 30% 之成品)**以 ≥ 3 組抽取之平均為準**(池內隨機用 pick 開頭多耗 0 / 1 / 2 次 `ctx.rand`;依鍵取席用 `snippets/tieAlt.mjs` 之 k 0 / 1 / 2;節點文件與看板已列「正本與兩次重放之平均」,亦可用),不以單抽、也不以「每抽皆 ≥ X」為準 —— 效果略高於門檻時每抽皆過之機率很低,而無內容者單抽即可能過 p ≤ ' + sc.ladder1.nullP + '。')
        L.push('  - 寫方向前自查三件事:①所提之變換在比較群內是否**單調**(例如分側排序下「扣除同側平均」只是常數平移,排序不變,等於沒做);②機制作用在哪一層:挑哪些策略、兩側之配比如何隨狀態改變、還是席次數與下單時機(關側、空手、執行規則)—— 後者會改變絕對績效但不改變「挑得好不好」,判定時須與「同樣席次 / 時機之隨機挑」比(評估輸出之虛無沿用成品每次決策之選集大小與 `accept`);③方向所依據之**組成前提**與**預期作用量**(名單會換掉多少、所針對之量預期變多少)是否已核對 —— 以既有之評估輸出或一次診斷(`quick` 即可;`g_eval.mjs --ref <參考模組>` 可直接得兩個模組之選集重疊率)核對後,把結果寫入 `rationale`;預期作用量很小(例如名單換掉不到 20%,或所針對之量不會變)者不列為方向,改寫入 `openQuestions`。主張含「自適應」「依狀態切換之時機」者,對照須含**同比例、隨機時機之安慰劑**(讀擴充診斷 `metrics.ext.placeboTiming`;判定用 `templates/placebo_randomState.mjs` 之精確版 ≥ 2 抽之平均)—— 固定參數版只分得出「是否只是某一個固定狀態」,分不出時機與各狀態之混合。')
        L.push('- `guidance.avoid`:下一輪應避免之做法(附依據)。`openQuestions`:待解之問題。')
        L.push('- `synthesis.prevDirections`:**前次方向之回顧**(對做夢自己之檢核)。範本已預填前次做夢所給之方向與本輪節點所出自之方向,每條填 `verdict` 與 `note`(對應之節點與依據);**節點已自判主張成立與否者(節點文件「結論」首列之「主張之判定」),範本已預填其判定** —— 核對後照用,或改判並說明原因(節點只會填 `confirmed` / `refuted`;對照不足、設計被改動等仍由你改判 `inconclusive` / `flawed`):')
        L.push('  - `confirmed`:已執行,預期成立。 `refuted`:已如實執行,預期不成立(方向本身合理,是一筆負面結果)。 `inconclusive`:已執行但無法判定(節點未照方向做、對照不足…)。 `flawed`:**方向本身**有設計或邏輯之錯,不論結果(例如所提之變換在比較群內單調而無作用)。 `not-run`:尚未執行。')
        L.push('  - 有 `flawed` 或多條 `inconclusive` 時,想清楚問題出在審計規程、寫方向之方式、還是節點任務書,並列入下述之改進項。')
        L.push('- `guidance.improvements`:**改進項**。只收「原則性 / 結構性 / 共用」之改進,每筆 `{ kind, target, what, evidence }`(`target` = 要改之檔或機制;`what` = 具體要改成什麼;`evidence` = 依據之節點、紀錄列或數字)。`kind` 依作用對象擇一:')
        L.push('  - `loop`:迴圈架構 —— 流程、紀錄、機械檢查與操作稽核、派工、資源。')
        L.push('  - `dream`:做夢之評估 / 審計之**原則性指導**(本任務書之規程該怎麼改;不是本輪之審計內容)。')
        L.push('  - `node`:節點任務之**原則性指導與限制**(節點任務書之通則:中性預設、做法要求、禁止事項)。')
        L.push('  - `tool`:節點與做夢共用之工具與介面中**須改評估器核心者**(`ctx` 之欄位、評估輸出之診斷欄、合約之說明);寫明規格與驗收方式。' + (x.toolbox ? '**能在共用工具區做到者不列為改進項,由你在 §4 直接完成。**' : ''))
        L.push('  - `score`:績效計算與判準(S 之定義、虛無、階梯與其門檻)。')
        L.push('  - `validation`:量尺本身(評估期間、相位、亂數種子之重放、防偶然之檢核)。門檻最高:量尺一改,既有成品之數字即不可比;只在有機制性之理由時提出,是否採用由迴圈維護者研判。')
        L.push('  - `external`:專案以外(自有套件、全域技能、全域設定)。')
        L.push('  - **不列為改進項者**:本輪之審計結論與彙整(寫在 `audits` / `synthesis`;它本來就隨材料而變);對個別節點、個別臂之做法或某條方向之修改建議與提示(寫在 `avoid` / `directions` 與經驗檔,供日後之節點參考);**臂目錄本身之增、修、停用**(另寫在下述之 `guidance.armProposals`)。判別法:這項改動是否對**之後每一個**節點或每一輪做夢都適用?是 ⇒ 改進項;只對某類機制或某個節點有用 ⇒ 提示。')
        L.push('  - 提出 `node` 類之前先自問:同一件事能否由迴圈之**機械檢查或預設值**做到(那是 `loop` / `tool`)?任務書之文字越加越長,節點之遵循率會下降;能機械擋下者不要加文字條款。沒有改進項就給空陣列,不必湊數。')
        if (guidesOn) {
            L.push(`  - **寫法守則由你自己維護,不必列為改進項**:「方向該怎麼寫、判定該怎麼定、節點實驗之通則」這一類(以往之 \`dream\` / \`node\` 類改進項多屬此),直接改 \`${GUIDE.dream.rel}\`(給日後之做夢;上限 ${GUIDE.dream.cap} 位元組)與 \`${GUIDE.node.rel}\`(給節點;上限 ${GUIDE.node.cap} 位元組)。兩檔之條目自下一輪起**原文附於做夢 / 節點任務書之末**。寫法:一條一列、以「- 」開頭、註明依據之輪次與節點;過時者刪、同類者合併(逾上限之部分會被截掉);**與任務書本文牴觸者無效** —— 要改本文、機械檢查或評估器者才列改進項。`)
        }
        //臂目錄之提案(規則 R-ARM-1): 目錄不是封閉的; 節點與做夢皆可提, 由做夢彙整、主控審查, 通過者下一輪加入目錄
        {
            let ap = x.armProposals || {}
            L.push(`- \`guidance.armProposals\`:**臂目錄之提案**(選配;沒有就給空陣列)。臂目錄(\`arms/catalog.json\`)**不是封閉的**:它起於專案建立時之既有分類(依「作用在挑選流程之哪一步」分 A ~ G 七層),本專案之 rsi 可以、也應該長出自己的臂,乃至新的臂之種類。由你彙整後提出,**主控(迴圈之維護者)審查,通過者於下一輪加入目錄**${ap.ledger ? `;提案與處置之帳在 \`${ap.ledger}\`(已在帳上者不必重提;要補充依據或撤回者照提並在 \`evidence\` 註明)` : ''}。每筆 \`{ kind, arm, layer, title, mechanism, boundary, evidence, sources }\`:`)
            L.push('  - `new`:**新臂** —— 樹上已出現、而目錄內沒有對應之臂之機制(目前只能暫掛在範圍很寬之臂之下,例如「行為屬性資格」「新排序鍵」「跨層移植」);或你判斷值得一試、目錄內沒有之機制。`layer` 寫所屬之既有層之代號。')
            L.push('  - `layer`:**新的一層(新的臂之種類)** —— 現有七層之切法容不下之一類機制(例如以「資訊源」而非「流程步驟」為軸之分類)。`title` 寫層名,`mechanism` 寫這一層管什麼、與既有各層之關係。')
            L.push('  - `revise`:既有臂之定義過寬(其下已掛多種互不相干之機制,看板之「已試 / 未試」因此失真)、與他臂重疊、說明有誤或依合約做不到 ⇒ 修訂其定義、拆分或改為不可選。`arm` 寫該臂之 id,`mechanism` 寫修訂後之定義。')
            L.push('  - `retire`:停用或併入他臂(`arm` 寫該臂之 id,`mechanism` 寫理由)。')
            L.push('  - `mechanism` 一律寫**機制之中性描述**(做什麼、用到什麼資訊),不寫結論與數字(目錄只定義方向;結果在節點文件與做夢文件);依據寫在 `evidence`(節點 id、數字、搜尋地圖之機制家族);`boundary` 寫與既有臂之界線(最相近之臂是哪些、差在哪);`sources` 寫出處之節點 id。')
            L.push('  - **方向之 `arms` 仍須為目錄內之可選臂**:新臂於主控審過、加入目錄後(下一輪起)才可指派;本輪要走該機制之方向照舊掛在最接近之現有臂之下。提案不是改進項,也不必湊數。判別法:這個機制若只寫成「某個寬臂之下之一種做法」,日後之節點與看板是否就分不出它、也看不出它試過沒有?是 ⇒ 提。')
            //補位之關閉(規則 R-RUN-13: settings.rsi.backfill = false)與只計〔機制〕(規則 R-REC-54: 底只取〔機制〕, 無底時須有底之層不補位)者改述為實情; 其餘逐字不變
            L.push(!backfillOn
                ? '  - **補位與提案之關係**:補位已關閉(設定 `rsi.backfill` = `false`):迴圈不以未試之臂補位 —— 每輪之節點數 = 你給之方向數(至多每輪之節點數);未試之臂只經你之方向試,向外探勘之空間要靠你之方向與新臂之提案。'
                : '  - **補位與提案之關係**:你給之方向不足每輪之節點數時,迴圈只以**尚未試過之臂**補位(取法 / 執行層之臂以樹上最佳之可信' + (formGateOn ? '〔機制〕成品為底、對照即該成品,尚無〔機制〕之成品者這些層不補位' : '成品為底、對照即該成品') + ';其餘為單臂);未試之臂用完後不再補位 —— 屆時每輪之節點數 = 你給之方向數,向外探勘之空間要靠新臂之提案補充。')
            if (Array.isArray(ap.fromNodes) && ap.fromNodes.length) {
                L.push(`  - 本輪節點之提案(請彙整:合併重複者、補上界線與依據;你不採者不必列):${ap.fromNodes.map((p) => `\`${String(p.nodeId).slice(0, 8)}\` ${strOneline(armProposalLine(p), 200)}`).join(';')}`)
            }
        }
        L.push('')
        let no = 4
        if (x.toolbox) {
            let tb = x.toolbox
            L.push(`## ${no++}. 擴建:共用工具(由你統籌並親手完成)`)
            L.push('')
            L.push(`節點各自為自己的成品寫輔助程式,同一件事常被重寫(各版本細節不同,結果不可比),有用之診斷也只留在各自之工作夾。**把值得共用者整併成共用工具是你的工作**(不是迴圈維護者的):共用工具區 \`${tb.dir}/\`,索引 \`${tb.index}\`(現有 ${tb.nTools} 個工具;**先讀索引**)。`)
            L.push('')
            L.push('1. **收集**:各節點文件之 `code.shareable`(節點自報可共用者;見下)、`conclusion.limitations` 內關於工具 / 評估輸出 / 合約之不足、你審計時看到之**重複實作**(兩個以上之節點各自實作同一件事,例如隨機抽取、取前 K 名、依側配席、因子組合之鍵、市況切分)、你自己本輪寫之診斷。')
            if (tb.shareable && tb.shareable.length) {
                L.push(`   - 本輪節點自報:${tb.shareable.map((s) => `\`${s.nodeId.slice(0, 8)}\` ${strOneline(String(s.file))}(${strOneline(String(s.what), 80)})`).join(';')}`)
            }
            else {
                L.push('   - 本輪節點自報:無(仍請看各成品有無重複實作)。')
            }
            L.push('2. **逐項決定**,記入 `dream.json` 之 `expansion`(每項一筆 `{ item, sources, decision, files, verify, note }`;`sources` = 出處之節點 id 或檔):')
            L.push(`   - \`built\`(新增)/ \`updated\`(更新):由你寫入共用工具區。先在自己的工作夾實測 —— 函式片段:做一個用它之最小挑選模組,\`g_eval.mjs --mode quick\` 跑得過;取自某節點之成品者,把該成品改用片段後 \`selHash\` 與原成品相同為證 —— 再放入;\`files\` 列所寫之檔,\`verify\` 寫怎麼驗、看到什麼。`)
            L.push('   - `declined`(不納入):只有單一節點用得到、太瑣碎、或已有等價之工具;`note` 寫理由。')
            L.push('   - `core`(須改評估器核心):新的 `ctx` 欄位、判準(S、階梯、評估期間)之類,在共用工具區做不到 ⇒ 你不改核心,另在 `guidance.improvements` 提一筆(`tool` 或 `score`),寫明規格與驗收方式。**評估輸出要多一種對照、虛無或診斷者不屬此類 —— 寫成 `metrics/` 之擴充診斷即可(見下),由你直接完成。**')
            L.push('3. **共用工具區之規矩**(迴圈會逐檔機械檢查;不合之檔會被還原,並記入做夢文件。**交付前執行 `node g_toolbox.mjs` 自檢** —— 同一套規則、唯讀;不必自寫檢查腳本):')
            L.push('   - `snippets/*.mjs`:可貼入挑選模組之**純函數片段**(挑選模組不得 `import`,所以節點是複製使用)。須符合合約 §1 之限制(不 `import`、不用時鐘與 `Math.random`);亂數用傳入之 `ctx.rand`,同分次鍵用 `ctx.meta.tie`。檔頭註解寫:用途、參數與回傳、**`ctx.rand` 之消耗次數**(影響同種子之配對對照)、出處節點。')
            L.push('   - `templates/*.mjs`:完整之挑選模組樣板(須為合法之挑選模組;例:中性預設之骨架、去臂對照之樣板)。')
            L.push('   - `diag/*.mjs`:診斷腳本,**只讀評估結果檔(`*.json`)與 `.evals.log`** 做整理與比較;只可匯入 node 內建模組(`fs`、`path` 等),不得匯入迴圈與評估器之程式(`' + codeRootRel + '/`)、不得讀帳本、不得自行計算績效、不得起子行程(績效數字一律出自 `g_eval.mjs`)。')
            L.push('   - `metrics/*.mjs`:**擴充診斷** —— 每次完整評估由評估器自動載入,結果列於評估輸出之「擴充診斷」、結果檔之 `metrics.ext.<檔名>` 與節點文件(節點與你都不必再手跑)。**你或兩個以上之節點為了判讀而反覆手跑之對照、虛無、安慰劑、分段,就寫成它。**寫法:`export default function (api) { … return { text: \'一行說明\', … } }`,限制同挑選模組(不 `import`、不碰檔案與時鐘);`api` 只給唯讀之資料與函數(成品之逐決策選集、成品之績效與三等分、`simulate` 以成品之執行規則(或另給之 `opts.accept`)重放另一組選集並回兩側與各子帳之下單數與損益,另可給 `opts.orderSalt` 只換同一進場棒之訊號次序、給 `opts.byDay` 另回兩側之逐日單數與損益、`replaceNull` 配對隨機替換(可只換所列子帳之席 `onlyGroups`、或只換遮罩內之決策之席 `onlyDecisions`;給 `time` 另回時間誤差)、`timeStat` 由兩組逐日單數與損益算含「換一段時間」之起伏之 p(自組之隨機組用)、`fillRandom` 依各決策之兩側席數以活躍度匹配隨機填席(回可直接交給 `simulate` 之選集;同比例、隨機時機之安慰劑等用)、分組、亂數、`market` / `factor` / `series` / `stat` 取某棒以前之行情、因子、外部序列、各策略之進出場統計之值(依各決策當時之狀態把選集分組後重放用;為某次決策分組時 `bar` 只用該決策自己之決策棒或更早者);詳見合約 §7),**改不了 S、階梯、selHash**。回傳物件另帶 `board` / `boardLabel`(短值與其欄名)者自動列於看板與搜尋地圖,帶 `flag`(一句提示)者列入節點之迴圈檢查(不否決),帶 `notContent`(一句理由;條件不成立時不帶)者表示「此成品之組成對照不是挑選內容之量」—— 搜尋地圖不把它計入「有內容」與量尺之「挑選內容」,並於譜系與看板註明理由,帶 `subset`(子集之名稱,例:「時效 ≥ 15」;條件不成立時不帶)者表示「此成品屬於該子集」—— 搜尋地圖於量尺旁另列各子集內「有內容且可信」之最高者(並列、不取代現行量尺)—— 要讓某個診斷之量出現在看板或迴圈檢查、或要改變某類成品在量尺上之計法,由你在診斷內帶這幾欄,不必列改進項。**新增或改寫之診斷只對其後之完整評估生效**;' + (backlogOn ? FILL_BACKLOG_ON : FILL_BACKLOG_OFF) + '不得把較晚做出之選集挪到較早之決策使用(那是前視)。機械檢查會以範例模組實際試跑一次;單檔執行宜在數秒內(每次完整評估都會跑)。檔頭註解寫:觸發(何時看這一列)、作法、判讀方式。')
            L.push(`   - \`${tb.indexName}\`:索引。**須有「## 依情境找工具」一節:一列一個情境(遇到什麼情況 → 用哪個檔),每個工具檔都要出現在該節**(機械檢查;節點與你靠它不必讀程式碼即知何時用哪個工具),其後為「工具一覽」之表,**每個檔一列**(相對路徑、用途、用法、出處、驗證方式、加入之輪次);新增或更新工具時兩處同步改。已發布之檔不得刪除;要改既有工具之行為時另存新檔名(如 \`_v2\`),舊檔留著(已有成品抄自舊版;檔頭註解以外之改寫會被還原);**\`metrics/\` 之擴充診斷可同名修正**,改後由迴圈或補算工具重算。`)
            L.push('4. 下一輪之節點任務書會指向索引;你給方向時,可在 `expect` 指名要用之共用工具。沒有值得共用者,`expansion` 給空陣列,不必湊數。')
            L.push('5. **共用片段之計算量也歸你管**:上表「成品每次完整評估之挑選耗時」偏高(約 60 秒以上)者,節點能試之次數與一輪之時長都受其限制(節點同時併行,實際更慢)。其耗時若出自共用片段(每次決策重算全部策略之多個窗),另存 `_v2` 改為增量或快取於 `ctx.state` 之寫法,**以「同一成品改用新片段後 `selHash` 相同」為證**,並在索引註明舊版較慢。')
            L.push('')
        }
        L.push(`## ${no++}. 參考`)
        L.push('')
        L.push('- `rsi/ARMS_BOARD.md`:各臂之節點數、最佳 S、未試之臂。')
        L.push('- `rsi/SEARCH_MAP.md`:搜尋地圖(逐輪趨勢、各層之覆蓋、譜系、集中度之機械指標;整體研判之依據)。')
        if (hasStore()) {
            L.push('- `' + storeRel + '/INDEX.md`:**共同儲存「自適應挑選策略」區**之總表(全部已執行節點之成品:回測期 S、' + ph('相位') + '、挑選內容、審計、**保留期之正負號**;全部欄位 `index.json`、各策略之程式碼複本 `<節點 id>/pick.mjs`;說明 `README.md`)。保留期(回測期之後、未用於搜尋之期間)之檢定由主控執行,**只提供正負號**(績效與挑選內容各一;新節點之正負號於下一輪補入):用於大致判斷一條線於回測期之外是否仍成立 —— 看同一家族多個成品是否同號,不以單一成品之正負號下結論,亦不為湊出正號而反覆換設計;' + SIGNS_CLAUSE + (hasCross() ? '總表另列**其他標的之正負號**(`cross` 欄:同一挑選模組原樣不改、於另一標的之策略庫上評估;回測期與保留期各給績效與挑選內容之號;同樣由主控執行、**只提供正負號**,新節點之正負號於下一輪補入):用於大致判斷一條線換一個標的是否仍成立(機制是否只屬本標的);讀法與限制同保留期之正負號。' : ''))
        }
        for (let r of x.refs || []) {
            L.push(`- \`${strOneline(String(r.path))}\`:${strOneline(String(r.why))}`)
        }
        L.push('')
        L.push(`## ${no++}. 交付`)
        L.push('')
        L.push(`1. \`${wd}/dream.json\`:做夢文件之 agent 部分。**照 \`${wd}/dream.template.json\` 之鍵填寫**(${req && !c.nodeIds.length ? '本輪無節點,`audits` 為空陣列' : '`audits` 已預填本輪各節點之 id,每個都要審'});必須是合法 JSON(UTF-8、雙引號、無註解、無結尾逗號)。`)
        if (x.extra) {
            L.push(x.extra)
        }
        L.push('')
        L.push(`## ${no++}. 禁止`)
        L.push('')
        L.push(`- 不得修改節點之成品、節點文件與 \`rsi/records/\`、\`rsi/tree/\`(審計結果寫在 dream.json,由迴圈寫回);不得改 \`${codeRootRel}/\`、\`g_*.mjs\`、\`settings.json\`、\`arms/\`、\`docs/\`;不得派發其他 agent。暫存檔一律放你的工作夾(不寫專案之 \`tmp/\`)。${x.toolbox ? `可寫之處只有:你的工作夾 \`${wd}/\`、共用工具區 \`${x.toolbox.dir}/\`、下述之專案指引文件。` : ''}`)
        L.push('- 不得讀取 `data/` 下之檔自行計算(績效一律出自 `g_eval.mjs`;你可以跑它,預設即評估回測期);不得執行 `g_backtest.mjs`、不得以 `--no-log`、`--seed` 或 `--tie-salt` 執行評估(要檢驗同分次序之影響,用共用工具區之 `snippets/tieAlt.mjs`;迴圈之重放已同時換種子與同分次序,見節點文件之迴圈判讀);不得讀取 `tmp/` 與專案夾以外之路徑(含私有資料與舊制之備份)。')
        //寫法守則(做夢自己維護; 規則 R-MON-3): 原文附於末(有條目才列)
        let gDream = guidesOn ? guideText(FD_ROOT, GUIDE.dream) : ''
        if (gDream) {
            L.push('')
            L.push(`## ${no++}. 你自己維護之寫法守則(\`${GUIDE.dream.rel}\`;與上文牴觸時以上文為準)`)
            L.push('')
            L.push(gDream)
        }
        L.push('')
        L.push(`完成後,回覆之**最後一行**只寫:\`DONE ${wd}/dream.json\`;無法完成則寫 \`FAILED <原因>\`。`)
        L.push('')
        return L.join('\n')
    }

    let dreamPrompt = (c) => `請閱讀 ${rel(c.workDir)}/brief.md(做夢任務書)並完成其全部要求;過程中自行使用工具讀檔、寫檔、執行指令,不要向我提問。完成後最後一行只輸出 DONE ${rel(c.workDir)}/dream.json;無法完成則輸出 FAILED <原因>。`

    let dreamTemplate = (c) => ({
        //inactiveArms: 預填節點自報之「指派而交付版未作用之臂」(做夢核對後增刪; 規則 R-REC-20)
        //form: 預填節點自標之成品之形式(無自標者 null; 做夢覆核後定案; 規則 R-REC-53)
        audits: c.nodeIds.map((id) => {
            let cn = ((c.context && c.context.nodes) || []).find((n) => n.nodeId === id) || {}
            return { nodeId: id, trust: 'trusted | partial | untrusted(擇一)', action: 'accept | rework | delete(擇一)', evidence: ['(查了什麼、看到什麼;附檔名或數字)'], issues: ['(問題;無則空陣列)'], inactiveArms: (cn.inactiveArms || []).slice(), form: FORMS.includes(cn.form) ? cn.form : null, reworkBrief: '(action 為 rework 時必填, 否則刪除此鍵)', deleteWhy: '(action 為 delete 時必填, 否則刪除此鍵)' }
        }),
        synthesis: {
            plain: '(給使用者之白話摘要: 400 字以內, 不用代號與縮寫; 本輪結果 / 目前最好的成品與可信程度 / 整體搜尋之現況 / 下一輪要做什麼)',
            summary: '(一段話: 本輪之整體結果)',
            worked: ['(有效之機制與依據)'],
            failed: ['(無效之機制與依據)'],
            patterns: ['(跨節點之型態)'],
            prevDirections: ((c.context && c.context.prevDirections) || []).map((x) => {
            //節點已自判主張之成立與否者(conclusion.claimVerdict)預填其判定: 做夢核對後照用或改判
            //帶主張鍵之方向(同臂同起點而主張不同之驗證)另以鍵區分, 並於該條列出主張之開頭; 探索類之區分用之鍵(無主張)則列依據之開頭
                //臂之鍵取單一實作 armKeyOf(去重; 與領域層對應方向與來源方向者同一個; 排程第 614 項 ③ X2: 原此處另用不去重之鍵)
                let keyOf = (d) => `${d.round}|${armKeyOf(d.arms)}|${d.base || ''}|${d.claimKey || ''}`
                let hit = ((c.context && c.context.nodes) || []).find((n) => n.from && n.claimVerdict && keyOf(n.from) === keyOf(x))
                return { round: x.round, arms: x.arms, ...(x.claimKey ? ('claim' in x ? { claim: x.claim } : { rationale: x.rationale }) : {}), verdict: hit ? hit.claimVerdict : 'confirmed | refuted | inconclusive | flawed | not-run(擇一)', note: hit ? `(節點 ${String(hit.nodeId).slice(0, 8)} 自判 ${hit.claimVerdict}${hit.claimNote ? `: ${hit.claimNote}` : ''};請核對後改寫為依據,要改判者說明原因)` : '(對應之節點與依據)' }
            }),
            overview: { families: [{ name: '(家族名: 資訊源 × 方向 × 時間尺度)', nodes: ['(節點 id)'], basis: '(歸類之依據)' }], coverage: { verdict: 'concentrated | balanced | scattered | unknown(擇一)', why: '(依家族看; 依據之節點與數字)' }, progress: { verdict: 'advancing | flat | regressing | unknown(擇一)', why: '(以有內容且可信者對組成對照之超額為主; 最高點是否已驗證)' }, localOptimum: { risk: 'low | medium | high | unknown(擇一)', why: '(改進是否遞減; 有無第二條線; 行情性質之支持與反對證據)' }, blindSpots: ['(至多 6 項: 尚未觸及或只淺試之區域與理由)'], adjust: '(據此對本次方向之配比與選題之調整; 配比與理由只寫在這裡)', outwardChecked: null, ...(satOkOf(c.context) ? { outwardSaturated: null } : {}), prevReview: '(前次整體研判之回顧; 首次留空字串)' }
        },
        guidance: { directions: [{ type: 'explore | verify(擇一)', newFamily: false, arms: ['(臂 id)'], base: null, claim: '(type 為 verify 時必填: 要檢驗之主張; explore 則刪除此鍵)', rationale: '(依據)', expect: '(預期與判定方式; verify 須寫定交付版、對照版、評估次數)' }], avoid: ['(應避免之做法與依據)'], openQuestions: ['(待解問題)'], improvements: [{ kind: 'loop | dream | node | tool | score | validation | external(擇一)', target: '(要改之檔或機制)', what: '(具體要改成什麼)', evidence: '(依據之節點、紀錄列或數字)' }], armProposals: [] },
        ...(c.context && c.context.toolbox ? { expansion: [{ item: '(可共用之輔助: 是什麼)', sources: ['(出處之節點 id 或檔)'], decision: 'built | updated | declined | core(擇一)', files: ['(built / updated 時必填: 共用工具區內所寫之檔)'], verify: '(built / updated 時必填: 怎麼驗、看到什麼)', note: '(declined 之理由、core 所對應之改進項等; 無則刪除此鍵)' }] } : {}),
        docsUpdated: [{ file: '(你更新之專案文件路徑)', what: '(更新了什麼)' }],
    })

    return { nodeBrief, nodePrompt, nodeTemplate, dreamBrief, dreamPrompt, dreamTemplate, ladderText }
}


export { makeTexts, GUIDE, guideText, OUT_SATURATED_NOTE, SIGNS_CLAUSE, ENV_CHANGED_HINT, FILL_BACKLOG_OFF, FILL_BACKLOG_ON }
export default makeTexts
