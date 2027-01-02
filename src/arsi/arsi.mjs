import fs from 'fs'
import path from 'path'
import fsGetAbsPath from 'wsemi/src/fsGetAbsPath.mjs'
import isenum from 'wsemi/src/isenum.mjs'
import isPlainObj from 'wsemi/src/isPlainObj.mjs'
import getErrorMessage from 'wsemi/src/getErrorMessage.mjs'
import { checkNodeAgentPart, checkDreamAgentPart, tallyDream, roundName, FORMS } from './records.mjs'
import { objReq, objAnyReq, strReq, fnReq, fnOpt, badInput } from './inputs.mjs'
import { readJson } from './files.mjs'
import { cutText } from './cutText.mjs'


//代理式 rsi 之通用流程件(不含領域用語; 一律依賴注入):
//  節點 = 一個 agent 依任務書寫出可被機械重跑之成品(artifact)並交付節點文件; 迴圈以注入之 verify 重跑成品取得正本數字
//  做夢 = 一個 agent 審計本輪節點(可信 / 部分可信 / 不可信 → 採納 / 重做 / 刪除)、彙整、給下一輪方向, 交付做夢文件
//  注入:
//    records   文件儲存(見 records.mjs; 可換儲存機制與路徑)
//    dispatch  async (role, { prompt, tag, logFile, slot? }) → { ok, error, agent: { kind, model, variant|effort } }; role 為 'node' 或 'dream'(模型由專案設定指定);
//              slot 只在 runNode 給了 slot 時才帶(節點之混用之序號; 見 runNode)
//    verify    async ({ nodeId, spec, workDir, round, attempt }) → { ok, error, raw, score, summary, notes, fingerprint, issues, checks, validation, evalJson }
//              raw        專案之完整結果(任意物件; 原樣成為入樹之 raw 與節點文件之 harness.raw)
//              score      { S, ladder, flags: { vetoed, why[] } }(引擎之分數形狀)
//              summary    [{ key, label, value, tol? }]: 重點數字(有序); 與 agent 自報(results.claimed)之同鍵逐項比對(數字容差 tol, 預設 max(0.05, |值| × 1e-4); 字串須相等), 不符列為問題
//              notes      [字串]: 渲染於節點文件之補充說明列(專案之領域指標)
//              fingerprint 成品行為之指紋(字串; 重做前後、agent 自跑與迴圈重跑之比對用)
//              issues     [字串]: 專案之機械檢查發現之問題
//              checks     { 鍵: 值 }(選配): 其他機械檢查之數值(如 agent 之評估次數), 併入節點文件之 harness.checks
//              validation { name, flag: 專案自訂之旗標字串 | null, label, at, error }(選配): 專案自訂之獨立驗證(如樣本外期間); 記入節點文件之 harness.validation 與 raw.validation
//    texts     { nodeBrief(ctx), nodePrompt(ctx), nodeTemplate(ctx), dreamBrief(ctx), dreamPrompt(ctx), dreamTemplate(ctx) }(專案之任務書文字)
//    hooks     { onNodeDone(doc), onDreamDone(doc), onRoundEnd(ctx) }(選配; 專案之事件回調, 如更新自家之指引文件、通知、統計)
//    workDir   各節點 / 做夢之工作夾之根
//    artifactFiles  成品之檔名清單(節點工作夾內; 重做時保留一份給 agent 當起點, 其餘交付物移入 attempt{n} 夾)
//    gate      async ({ role, id, round }) → 任意(選配): 起工作前之閘(如資源閘: 等 CPU / 記憶體回到門檻內才放行; 見 resources.mjs); 拋錯不擋
//              role 為 'node'(派節點 agent 前)、'verify'(重跑驗證前)、'dream'(派做夢 agent 前)
//    toolbox   共用工具區(選配; 見 toolbox.mjs 之 createToolbox): 給定時, 做夢前留快照、做夢後做機械檢查(不合之檔逐檔還原),
//              並與做夢文件之 expansion 對照(有變動而未記入者、列了而不存在者各列為問題); 結果記入做夢文件之 harness.toolbox
//              —— 共用工具之擴建由做夢 agent 統籌並親手完成, 迴圈只檢查、不代寫
let nowIso = () => new Date().toISOString()

//typeNameOf, 值之型別名稱(陣列與 null 另列)
let typeNameOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v)

/**
 * 自報值作為數值之讀法(規則 R-REC-58):數字原樣,十進位之數字字串轉為數值
 *
 * @param {*} v 輸入自報值
 * @returns {Number|null} 回傳數值;其餘(未填、其他型別、不能轉為有限數之字串)回 null
 * @example
 * claimNumOf('10.5') // => 10.5
 */
let claimNumOf = (v) => (isenum(v) ? Number(v) : null)

/**
 * 自報值與迴圈重跑值之比對(規則 R-REC-58):重跑值為數字者,自報之數字與數字字串依容差比對;重跑值為字串者須相等;型別不同或字串不能轉為數值者亦為問題
 *
 * 自報為 null、undefined、空字串者為未填,不比對;重跑值不是數字或字串者(如沒有該值之 null)無從比對。
 *
 * @param {Object} s 輸入重跑結果之一項 { key, label, value, tol },tol 未給者取 max(0.05, |value| × 0.0001)
 * @param {*} c 輸入同鍵之自報值
 * @returns {String} 回傳問題之說明;相符或不比對者回空字串
 * @example
 * claimIssueOf({ key: 'S', label: '分數', value: 10 }, '10.2') // => '自報 分數 10.2 與重跑 10 不符'
 */
let claimIssueOf = (s, c) => {
    let v = s.value
    let label = s.label || s.key
    if (c === null || c === undefined || c === '' || (typeof v !== 'number' && typeof v !== 'string')) {
        return ''
    }
    let x = typeof v === 'number' ? claimNumOf(c) : (typeof c === 'string' ? c : null)
    if (x === null) {
        return `自報 ${label} 之型別不符(自報 ${typeNameOf(c)}、重跑 ${typeNameOf(v)})`
    }
    if (typeof v === 'number') {
        let tol = typeof s.tol === 'number' ? s.tol : Math.max(0.05, Math.abs(v) * 1e-4)
        return Math.abs(x - v) > tol ? `自報 ${label} ${x} 與重跑 ${v} 不符` : ''
    }
    return x !== v ? `自報 ${label} ${x} 與重跑 ${v} 不符(成品於自報後有改, 或結果不可重現)` : ''
}

/**
 * 建立代理式 rsi 之通用流程件(節點執行、做夢審計、處置套用);一律依賴注入,不含領域用語
 *
 * 各注入項(verify 之回傳欄位、texts 之函數、hooks 之回調)之詳細形狀見本檔上方之說明。
 * 輸入之檢測(R-EV-54;工廠 ⇒ 同步拋固定訊息、不帶輸入值):opt、records、texts(含六個任務書函數)、hooks(null、undefined 視為 {})須為一般物件;dispatch、verify 須為函數;workDir 須為非空字串;
 * gate 給了須為函數、toolbox 給了須為一般物件、artifactFiles 給了須為字串陣列;log 非函數者視為未給。
 *
 * @param {Object} opt 輸入設定物件
 * @param {Object} opt.records 輸入文件儲存物件(如 createFileRecords 之回傳;使用 getNodeDoc、putNodeDoc、getDreamDoc、putDreamDoc;讀取時帶第 2 引數 { strict: true }:文件存在而讀不成者須拋錯,回 null 只代表沒有該文件)
 * @param {Function} opt.dispatch 輸入派工函數,形式 async (role, { prompt, tag, logFile, slot }) → { ok, error, agent },role 為 'node' 或 'dream';slot 只在 runNode 給了 slot(節點之混用之序號,非負整數)時才帶,並記入節點文件之 agent.slot
 * @param {Function} opt.verify 輸入重跑驗證函數,形式 async ({ nodeId, spec, workDir, round, attempt }) → { ok, error, raw, score, summary, ... }
 * @param {Object} opt.texts 輸入任務書文字函數物件,含 nodeBrief、nodePrompt、nodeTemplate、dreamBrief、dreamPrompt、dreamTemplate(皆接收 ctx)
 * @param {Object} [opt.hooks={}] 輸入事件回調物件,可含 onNodeDone、onDreamDone、onRoundEnd,預設{}
 * @param {String} opt.workDir 輸入各節點與做夢工作夾之根路徑;相對路徑以建立當下之工作目錄定案,交給 dispatch、verify、texts 之工作夾與日誌檔一律為絕對路徑(runningDir 亦以建立當下定案)
 * @param {Array} [opt.artifactFiles=[]] 輸入成品檔名陣列,預設[]
 * @param {Function} [opt.gate=null] 輸入派工前之閘函數,形式 async ({ role, id, round }),預設null
 * @param {Object} [opt.toolbox=null] 輸入共用工具區物件(如 createToolbox 之回傳),預設null
 * @param {Function} [opt.log=()=>{}] 輸入記錄函數,預設空函數
 * @param {String} [opt.runningDir=null] 輸入派工進行中之標記夾(給了才啟用:派工期間寫 <runningDir>/<nodeId>.json、結束即刪;下次派同一節點見之 ⇒ 前次中斷, 工作夾之殘留移入 interrupted_{k});預設null(不寫標記, 與改前相同)
 * @returns {Object} 回傳物件,含方法 runNode(執行節點任務)、runDream(執行一輪做夢)、applyDream(把做夢審計寫回節點並經注入之 actions 處置)、roundEnd(觸發 onRoundEnd)、nodeWorkDir(節點工作夾路徑)、dreamWorkDir(做夢工作夾路徑)
 * @example
 * let arsi = createArsi({ records, dispatch, verify, texts, workDir: './work' })
 * let { doc, raw } = await arsi.runNode({ nodeId, spec, round: 1, task })
 */
let createArsi = (opt) => {
    //輸入之檢測(跨套件規格 V4、K3、K5、§5.1; R-EV-54; 工廠 ⇒ 同步拋固定訊息, 先於任何副作用): opt、records、texts(六個任務書函數)、hooks(選配; null、undefined 視為 {})須為一般物件;
    //  dispatch、verify 須為函數; workDir 須為非空字串; gate(派工前之資源閘)給了須為函數(原: 非函數者靜默不設閘); toolbox 給了須為一般物件; artifactFiles 給了須為字串陣列; log 非函數者視為未給(K3; 觀察用)
    //  原: opt 為 null、hooks 為 null、缺必給件者為原生 TypeError(`Cannot read properties of null` 等), 於第一次呼叫時才現形
    let o = objReq(opt, 'opt')
    //注入之元件(records、texts、hooks、toolbox)可為類別實例(依賴注入): 只核對為非 null 之物件(objAnyReq); opt 本身依 V4 須為一般物件
    let records = objAnyReq(o.records, 'opt.records')
    let dispatch = fnReq(o.dispatch, 'opt.dispatch')
    let verify = fnReq(o.verify, 'opt.verify')
    let texts = objAnyReq(o.texts, 'opt.texts')
    for (let k of ['nodeBrief', 'nodePrompt', 'nodeTemplate', 'dreamBrief', 'dreamPrompt', 'dreamTemplate']) {
        fnReq(texts[k], `opt.texts.${k}`)
    }
    let hooks = o.hooks === undefined || o.hooks === null ? {} : objAnyReq(o.hooks, 'opt.hooks')
    let workDir = strReq(o.workDir, 'opt.workDir')
    let artifactFiles = o.artifactFiles === undefined || o.artifactFiles === null ? [] : o.artifactFiles
    if (!Array.isArray(artifactFiles) || !artifactFiles.every((x) => typeof x === 'string')) {
        throw badInput('opt.artifactFiles', 'an array of strings')
    }
    let gate = fnOpt(o.gate, 'opt.gate')
    let toolbox = o.toolbox === undefined || o.toolbox === null ? null : objAnyReq(o.toolbox, 'opt.toolbox')
    let log = typeof o.log === 'function' ? o.log : () => {}
    //runningDir(2026-12-11; 選配): 給了須為非空字串; 未給(undefined、null)= 不寫派工標記(與改前相同)
    let runningDir = o.runningDir === undefined || o.runningDir === null ? null : strReq(o.runningDir, 'opt.runningDir')
    //相對路徑以建立當下之工作目錄定案(規則 R-PKG-18): 派工可歷時數小時, 其間行程改變工作目錄不影響工作夾之去處; 交給 dispatch、verify、texts 之路徑亦為絕對, 只有對外之 nodeWorkDir、dreamWorkDir 維持所給之形式
    let workRoot = fsGetAbsPath(workDir)
    runningDir = fsGetAbsPath(runningDir)

    //passGate, 派工前之閘(選配); 閘本身出錯不擋派工
    let passGate = async (x) => {
        if (typeof gate !== 'function') {
            return
        }
        try {
            await gate(x)
        }
        catch (err) {
            log(`派工前之閘失敗(照常派工): ${getErrorMessage(err)}`)
        }
    }

    let nodeWorkDir = (nodeId) => path.join(workDir, nodeId)
    let dreamWorkDir = (round) => path.join(workDir, `dream_${roundName(round)}`)
    let call = async (name, ...a) => {
        if (typeof hooks[name] === 'function') {
            try {
                return await hooks[name](...a)
            }
            catch (err) {
                log(`hook ${name} 失敗: ${getErrorMessage(err)}`)
            }
        }
        return null
    }

    //runNode, 執行一個節點任務(首次或重做); 回 { doc, raw }; 成品無法評估 ⇒ 拋錯(錯誤物件附 doc);
    //  派工結果 quota: true(額度用盡而未完成; 規則 R-RUN-8)⇒ 不重跑驗證、節點文件記 failed、拋錯(錯誤物件附 doc 並帶 quota: true 與 transient: true)
    //  slot(選配; 節點之混用之序號 i, 自 0 起; 由呼叫端決定 —— 領域層取該輪之計畫之次序, 重做沿用節點文件所記者): 給了 ⇒ 原樣交給 dispatch('node', { …, slot })
    //    並記入節點文件之 agent.slot; 未給(undefined、null)⇒ 派工之輸入與節點文件皆與既有相同; 給了而不是非負整數 ⇒ reject 固定訊息(決定所用之模型 = 影響計費; 先於任何寫入)
    //派工進行中之標記(2026-12-11; opt.runningDir 給了才啟用): 派工之前寫入 <runningDir>/<nodeId>.json({ nodeId, round, attempt, pid, startedAt }; 放在工作夾之根以外 ⇒ agent 所見之工作夾與其根皆與改前相同),
    //  runNode 結束時(成功、失敗、拋錯)刪除 ⇒ 只有行程被殺 / 重開機才會留下
    //  下一次對同一節點之 runNode 見之 ⇒ 該次派工中斷: 工作夾內之檔與夾(attempt{n}、interrupted_{n} 之存查夾除外)與標記移入 interrupted_{k} 存查(標記改名為 .running.json), 再照常派工(重跑; 中斷之 agent 無從續)
    //  同一節點不會被兩個行程同時派工(引擎之認領為之保證)⇒ 不以標記之 pid 判存活(重開機後 pid 被重用而誤判)
    let runningFileOf = (nodeId) => (runningDir ? path.join(runningDir, `${nodeId}.json`) : null)
    let runNode = async (opt) => {
        let ctl = { marked: false }
        try {
            return await runNodeOnce(opt, ctl)
        }
        finally {
            if (ctl.marked && runningFileOf(opt.nodeId)) {
                try {
                    fs.rmSync(runningFileOf(opt.nodeId), { force: true })
                    //標記夾已空 ⇒ 一併移除(未中斷之輪結束後狀態根與改前相同); 他節點之標記仍在者 rmdir 失敗即保留
                    fs.rmdirSync(runningDir)
                }
                catch (err) {}
            }
        }
    }
    let runNodeOnce = async ({ nodeId, spec, round, task, rework = null, slot = null }, ctl) => {
        if (slot !== null && slot !== undefined && !(Number.isSafeInteger(slot) && slot >= 0)) {
            throw badInput('opt.slot', 'a non-negative integer')
        }
        let slotOn = slot !== null && slot !== undefined
        //無節點文件才是首次; 檔在而讀不成者於此拋錯(先於任何寫入: 不派工、不動工作夾、不覆寫)—— 當成首次會以新文件取代原有之審計與歷史, 並把工作夾內前一次之交付當成本次之結果
        let prev = records.getNodeDoc(nodeId, { strict: true })
        let wd = path.join(workRoot, nodeId)
        fs.mkdirSync(wd, { recursive: true })
        //nMax, 現有存查夾 attempt{n} 之最大號(0 = 沒有)
        let nMax = Math.max(0, ...fs.readdirSync(wd).map((f) => Number((/^attempt(\d+)$/.exec(f) || [])[1] || 0)))
        //上一次派工中斷之殘留(見 runningFileOf): 移入 interrupted_{k} 存查(先於重做之封存 ⇒ 半成品不混入 attempt{n})
        let fpRunning = runningFileOf(nodeId)
        if (fpRunning && fs.existsSync(fpRunning)) {
            let was = readJson(fpRunning) || {}
            let k = 1
            while (fs.existsSync(path.join(wd, `interrupted_${k}`))) {
                k++
            }
            let fdInt = path.join(wd, `interrupted_${k}`)
            fs.mkdirSync(fdInt, { recursive: true })
            for (let f of fs.readdirSync(wd)) {
                if (/^(attempt\d+|interrupted_\d+)$/.test(f)) {
                    continue
                }
                fs.renameSync(path.join(wd, f), path.join(fdInt, f))
            }
            fs.renameSync(fpRunning, path.join(fdInt, '.running.json'))
            log(`節點 ${nodeId.slice(0, 8)} 之上一次派工未正常結束(${Number.isInteger(was.round) ? roundName(was.round) : '?'} 第 ${was.attempt || '?'} 次;pid ${was.pid || '?'}):殘留移入 interrupted_${k} 存查後重跑`)
            //中斷者為重做(2026-12-12): 其起點之成品副本(重做之封存時留於工作夾者)已隨殘留移入 interrupted_{k} ⇒ 自前一次之封存夾 attempt{n} 補回(內容 = 前一次之交付版; 任務書所寫「另留一份供你修改」)
            //  取現有之最大號: 通常即節點文件所記者; 其後另有交付而文件未寫成者(見下)則為該份, 起點與中斷前相同
            //  封存夾無該檔(前一次未交付該成品)⇒ 不補(與一般重做相同)
            if (prev) {
                let fdOld = path.join(wd, `attempt${nMax || prev.attempt || 1}`)
                for (let f of artifactFiles) {
                    if (fs.existsSync(path.join(fdOld, f)) && fs.statSync(path.join(fdOld, f)).isFile()) {
                        fs.copyFileSync(path.join(fdOld, f), path.join(wd, f))
                    }
                }
            }
        }
        //nOld, 前一次之次序(0 = 首次); isLeft, 工作夾內留有前一次之交付而須封存。有節點文件者依其所記, 該號之存查夾已存在者取現有之最大號
        //  工作夾內之交付與該存查夾內之同名檔內容不同(例: 重做已交付而節點文件未寫成)⇒ 取次一號: 存查夾內之交付一律不覆寫
        //  無節點文件者(例: 前一次交付後文件未寫成)至少取現有 attempt{n} 之最大號: 取得較小者, 其後之重做會把交付移入既有之存查夾而覆寫之
        //    留有交付物 ⇒ 最大號之次一號並封存(不封存則本次之 agent 未交付時, 迴圈會把前一次之交付當成本次之結果); 沒有(例: 封存後之派工中斷, 殘留已移入 interrupted_{n})⇒ 最大號, 不封存
        let nOld = prev ? (prev.attempt || 1) : nMax
        let isLeft = !!prev
        if (prev && fs.existsSync(path.join(wd, `attempt${nOld}`))) {
            nOld = Math.max(nOld, nMax)
            let isDiff = ['node.json', ...artifactFiles].some((f) => {
                let fps = [path.join(wd, f), path.join(wd, `attempt${nOld}`, f)]
                return fps.every((fp) => fs.existsSync(fp) && fs.statSync(fp).isFile()) && !fs.readFileSync(fps[0]).equals(fs.readFileSync(fps[1]))
            })
            if (isDiff) {
                nOld++
                log(`節點 ${nodeId.slice(0, 8)} 之工作夾留有節點文件未記之交付:移入 attempt${nOld} 存查後派工`)
            }
        }
        if (!prev) {
            isLeft = ['node.json', ...artifactFiles].some((f) => fs.existsSync(path.join(wd, f)))
            if (isLeft) {
                nOld++
                log(`節點 ${nodeId.slice(0, 8)} 之工作夾留有前一次之交付而無節點文件:移入 attempt${nOld} 存查後派工`)
            }
        }
        let attempt = nOld + 1
        //前一次之交付物移入 attempt{n} 夾存查; 重做者之成品檔(artifactFiles)另留一份副本給 agent 當起點
        if (isLeft) {
            let fdOld = path.join(wd, `attempt${nOld}`)
            fs.mkdirSync(fdOld, { recursive: true })
            for (let f of fs.readdirSync(wd)) {
                let fp = path.join(wd, f)
                if (!fs.statSync(fp).isFile()) {
                    continue
                }
                if (prev && artifactFiles.includes(f)) {
                    fs.copyFileSync(fp, path.join(fdOld, f))
                }
                else {
                    fs.renameSync(fp, path.join(fdOld, f))
                }
            }
        }
        //專案之工作夾準備(選配; task.prepare, 不可列舉之函數): 於封存之後、寫任務書之前呼叫 —— 重做時前一次之檔已移入 attempt{n} 夾,
        //  任務書所指之輔助檔(例如起點與參考成品之複本)須由專案補回; 拋錯只記錄, 不中斷派工
        if (task && typeof task.prepare === 'function') {
            try {
                task.prepare(wd)
            }
            catch (err) {
                log(`節點 ${nodeId.slice(0, 8)} 之工作夾準備失敗: ${cutText(getErrorMessage(err), 200)}`)
            }
        }
        let ctx = { nodeId, spec, round, attempt, task, rework, workDir: wd, prevDoc: prev }
        fs.writeFileSync(path.join(wd, 'brief.md'), texts.nodeBrief(ctx), 'utf8')
        fs.writeFileSync(path.join(wd, 'node.template.json'), JSON.stringify(texts.nodeTemplate(ctx), null, 1), 'utf8')
        await passGate({ role: 'node', id: nodeId, round })
        if (fpRunning) {
            fs.mkdirSync(runningDir, { recursive: true })
            fs.writeFileSync(fpRunning, JSON.stringify({ nodeId, round, attempt, pid: process.pid, startedAt: nowIso() }), 'utf8')
            ctl.marked = true
        }
        let startedAt = nowIso()
        let t0 = Date.now()
        log(`節點 ${nodeId.slice(0, 8)} 第 ${attempt} 次派工(${spec.arms ? spec.arms.join('+') : ''})`)
        let r = await dispatch('node', { prompt: texts.nodePrompt(ctx), tag: `${roundName(round)}_${nodeId.slice(0, 8)}_a${attempt}`, logFile: path.join(wd, `agent_a${attempt}.log`), ...(slotOn ? { slot } : {}) })
        let agent = { role: 'node', ...(r.agent || {}), ...(slotOn ? { slot } : {}), startedAt, endedAt: nowIso(), durationSec: Math.round((Date.now() - t0) / 1000), ok: r.ok === true, error: r.ok === true ? null : cutText(String(r.error || ''), 500) }
        //額度用盡而未完成(派工結果 quota: true; 規則 R-RUN-8): agent 未跑完, 工作夾內只有半成品(範本原樣之文件、草稿)⇒ 不重跑驗證、不當成交付,
        //  節點文件記 failed、呼叫 onNodeDone 後拋錯(錯誤物件帶 quota: true、transient: true 與 doc); 引擎把該提案留在前緣(不計 retries、另記 transients), 額度恢復後之輪次重試
        //  其他原因之派工失敗(逾時、離開碼非零…)維持既有行為: 照常讀 node.json 並重跑驗證
        if (r.ok !== true && r.quota === true) {
            let why = '節點 agent 之額度用盡而未完成(未重跑驗證; 額度恢復後重試)'
            let doc = records.putNodeDoc({
                nodeId,
                round,
                attempt,
                status: 'failed',
                createdAt: prev ? prev.createdAt : nowIso(),
                spec,
                task: { ...task, rework },
                agent,
                plan: null,
                code: null,
                results: null,
                conclusion: null,
                harness: { ok: false, summary: [], notes: [], score: null, fingerprint: null, checks: { issues: [] }, validation: null, raw: null, evalJson: null, error: why },
                audit: null,
                history: [...((prev && prev.history) || []), ...(prev ? [{ attempt: prev.attempt || 1, S: prev.harness && prev.harness.score ? prev.harness.score.S : null, fingerprint: prev.harness ? (prev.harness.fingerprint || null) : null, audit: prev.audit || null }] : [])],
            })
            await call('onNodeDone', doc)
            log(`節點 ${nodeId.slice(0, 8)} 失敗: ${why}(agent ${agent.durationSec}s)`)
            //transient: true(Gitea #157; w-recursi 1.0.12 起): 額度用盡不是候選本身之問題 ⇒ 引擎前緣結案不計 retries、另記 transients(同程序與子程序兩種評估模式皆依拋出之值之 transient === true 判定);
            //  評估器(domain.mjs 之 evaluator.evaluate)不攔截此錯誤、原物件逕拋給引擎, 欄位不會被重包而遺失
            throw Object.assign(new Error(`${why}: ${cutText(String(r.error || ''), 300)}`), { doc, quota: true, transient: true })
        }
        let part = readJson(path.join(wd, 'node.json'))
        let docIssues = part ? checkNodeAgentPart(part) : ['未交付 node.json 或其內容不是合法 JSON']
        //重跑驗證亦經閘(多個節點同時交付時, 其重跑會疊在一起)
        await passGate({ role: 'verify', id: nodeId, round })
        let v = await verify({ nodeId, spec, workDir: wd, round, attempt })
        let issues = [...docIssues.map((x) => `文件: ${x}`), ...(v.issues || [])]
        let claimed = part && isPlainObj(part.results) && isPlainObj(part.results.claimed) ? part.results.claimed : null //不是物件者視為未自報, 不逐項比對(R-REC-58)
        if (v.ok && claimed) {
            //自報與正本逐項比對(同鍵者; 見 claimIssueOf)
            for (let s of Array.isArray(v.summary) ? v.summary : []) {
                if (!s || !(s.key in claimed)) {
                    continue
                }
                let issue = claimIssueOf(s, claimed[s.key])
                if (issue !== '') {
                    issues.push(issue)
                }
            }
        }
        else if (v.ok && !claimed) {
            issues.push('未自報最終結果(results.claimed)')
        }
        let doc = {
            nodeId,
            round,
            attempt,
            status: v.ok ? 'verified' : 'failed',
            createdAt: prev ? prev.createdAt : nowIso(),
            spec,
            task: { ...task, rework },
            agent,
            plan: part && part.plan ? part.plan : null,
            code: part && part.code ? part.code : null,
            results: part && part.results ? part.results : null,
            conclusion: part && part.conclusion ? part.conclusion : null,
            harness: { ok: v.ok === true, summary: v.summary || [], notes: v.notes || [], score: v.score || null, fingerprint: v.fingerprint || null, checks: { issues, ...(v.checks || {}) }, validation: v.validation || null, raw: v.raw || null, evalJson: v.evalJson || null, error: v.ok ? null : cutText(String(v.error || ''), 800) },
            audit: null,
            history: [...((prev && prev.history) || []), ...(prev ? [{ attempt: prev.attempt || 1, S: prev.harness && prev.harness.score ? prev.harness.score.S : null, fingerprint: prev.harness ? (prev.harness.fingerprint || null) : null, audit: prev.audit || null }] : [])],
        }
        doc = records.putNodeDoc(doc)
        await call('onNodeDone', doc)
        log(`節點 ${nodeId.slice(0, 8)} ${v.ok ? `完成: S ${v.score.S} 階梯 ${v.score.ladder}${v.validation ? `; 驗證 ${v.validation.name} ${v.validation.flag || `未得(${cutText(String(v.validation.error || ''), 60)})`}` : ''}` : `失敗: ${cutText(String(v.error || ''), 120)}`}(agent ${agent.durationSec}s${issues.length ? `; 檢查 ${issues.length} 項` : ''})`)
        if (!v.ok) {
            throw Object.assign(new Error(`節點未交付可評估之成品: ${cutText(String(v.error || ''), 300)}`), { doc })
        }
        //入樹之 raw = 專案之完整結果 + 通用欄(第幾次交付、agent、文件是否合格、問題、自報、獨立驗證之旗標)
        return { doc, raw: { ...(v.raw || {}), attempt, agent: { kind: agent.kind, model: agent.model, durationSec: agent.durationSec, ok: agent.ok }, docOk: docIssues.length === 0, issues, claimed, validation: v.validation ? { name: v.validation.name, flag: v.validation.flag } : null } }
    }

    //runDream, 執行一輪之做夢(審計 + 彙整 + 方向); 回 { doc, ok, issues }
    let runDream = async ({ round, nodeIds, reworkedIds = [], context = {} }) => {
        //同一輪之做夢文件於做夢後覆寫: 檔在而讀不成者於此拋錯(先於派工與任何寫入), 不當成未做過而取代原有之審計
        records.getDreamDoc(round, { strict: true })
        let wd = path.join(workRoot, `dream_${roundName(round)}`)
        fs.mkdirSync(wd, { recursive: true })
        for (let f of ['dream.json']) {
            let fp = path.join(wd, f)
            if (fs.existsSync(fp)) {
                fs.renameSync(fp, path.join(wd, `${Date.now()}_${f}`))
            }
        }
        let ctx = { round, nodeIds, reworkedIds, workDir: wd, context }
        fs.writeFileSync(path.join(wd, 'brief.md'), texts.dreamBrief(ctx), 'utf8')
        fs.writeFileSync(path.join(wd, 'dream.template.json'), JSON.stringify(texts.dreamTemplate(ctx), null, 1), 'utf8')
        await passGate({ role: 'dream', id: roundName(round), round })
        //共用工具區: 做夢前留快照(做夢後據以比對差異、還原不合之檔)
        let snap = null
        if (toolbox) {
            try {
                snap = toolbox.snapshot()
            }
            catch (err) {
                log(`共用工具區之快照失敗(本輪不檢查): ${getErrorMessage(err)}`)
            }
        }
        let startedAt = nowIso()
        let t0 = Date.now()
        log(`做夢 ${roundName(round)}: 審計 ${nodeIds.length} 個節點`)
        let r = await dispatch('dream', { prompt: texts.dreamPrompt(ctx), tag: `${roundName(round)}_dream`, logFile: path.join(wd, 'agent.log') })
        let agent = { role: 'dream', ...(r.agent || {}), startedAt, endedAt: nowIso(), durationSec: Math.round((Date.now() - t0) / 1000), ok: r.ok === true, error: r.ok === true ? null : cutText(String(r.error || ''), 500) }
        let part = readJson(path.join(wd, 'dream.json'))
        let issues = part ? checkDreamAgentPart(part, nodeIds) : ['未交付 dream.json 或其內容不是合法 JSON']
        //共用工具區之機械檢查(不合之檔逐檔還原)與 expansion 之對照
        let tb = null
        if (toolbox && snap) {
            try {
                tb = toolbox.check(snap)
            }
            catch (err) {
                tb = { ok: false, changed: { added: [], changed: [], removed: [] }, reverted: [], issues: [`共用工具區之檢查失敗: ${cutText(getErrorMessage(err), 200)}`] }
            }
            let exp = part && Array.isArray(part.expansion) ? part.expansion.filter((x) => x && typeof x === 'object') : []
            let norm = (s) => String(s).replace(/\\/g, '/')
            let listed = exp.flatMap((x) => (Array.isArray(x.files) ? x.files : [])).map(norm)
            let hit = (rel) => listed.some((f) => f === rel || f.endsWith(`/${rel}`))
            for (let rel of [...tb.changed.added, ...tb.changed.changed]) {
                if (rel !== toolbox.indexFile && !hit(rel)) {
                    tb.issues.push(`有變動之檔 ${rel} 未記入 expansion`)
                }
            }
            let now = toolbox.list().map((f) => f.rel)
            for (let x of exp.filter((y) => y.decision === 'built' || y.decision === 'updated')) {
                for (let f of (Array.isArray(x.files) ? x.files : []).map(norm)) {
                    if (!now.some((rel) => f === rel || f.endsWith(`/${rel}`))) {
                        tb.issues.push(`expansion 所列之檔 ${f} 不在共用工具區(未寫入、路徑不符或已被還原)`)
                    }
                }
            }
            tb.ok = tb.reverted.length === 0 && tb.issues.length === 0
        }
        let doc = records.putDreamDoc({
            round,
            createdAt: nowIso(),
            agent,
            //request(選配): 主控對本輪做夢之要求({ why, dreamOnly }; 由領域經 context.request 傳入)—— 記入文件, 日後之讀者才知本份之範圍與緣由
            //  why 非字串或為空白者視同未帶(與任務書、渲染之判斷一致; 規則 R-RUN-9)⇒ scope 與改前相同
            scope: { nodes: nodeIds, reworked: reworkedIds, ...(context && context.request && typeof context.request.why === 'string' && context.request.why.trim() ? { request: context.request } : {}) },
            audits: part && Array.isArray(part.audits) ? part.audits : [],
            synthesis: part && part.synthesis ? part.synthesis : null,
            guidance: part && part.guidance ? part.guidance : null,
            docsUpdated: part && Array.isArray(part.docsUpdated) ? part.docsUpdated : [],
            //expansion 只在有共用工具區、或做夢有交付此欄時才入文件(未啟用擴建之專案, 其做夢文件不出現此節)
            ...(toolbox || (part && Array.isArray(part.expansion)) ? { expansion: part && Array.isArray(part.expansion) ? part.expansion : [] } : {}),
            harness: { docIssues: issues, tally: tallyDream(part), ...(tb ? { toolbox: tb } : {}) },
        })
        log(`做夢 ${roundName(round)} ${part ? '交付' : '未交付'}(agent ${agent.durationSec}s${issues.length ? `; 文件問題 ${issues.length} 項` : ''}${tb ? `; 共用工具區 新增 ${tb.changed.added.length}、修改 ${tb.changed.changed.length}、還原 ${tb.reverted.length}` : ''})`)
        return { doc, ok: !!part, issues, tally: doc.harness.tally, toolbox: tb }
    }

    //applyDream, 把做夢文件之審計結果寫回節點文件, 並經注入之 actions 執行處置
    //  actions: { accept(nodeId, audit), rework(nodeId, audit) → { ok, note }, remove(nodeId, audit) → { ok, note }, propose(direction) → { ok, note } }(皆可 async)
    //  appliedExtra(選配): 專案附記於做夢文件 harness.applied 之鍵(物件; 不得覆寫上列之鍵)
    let applyDream = async ({ doc, actions, appliedExtra = null }) => {
        let applied = { ...(appliedExtra || {}), accepted: [], rework: [], deleted: [], proposals: [], skipped: [] }
        let scope = new Set((doc.scope && doc.scope.nodes) || [])
        for (let a of doc.audits || []) {
            if (!scope.has(a.nodeId)) {
                applied.skipped.push({ nodeId: a.nodeId, why: '不在本輪審計範圍' })
                continue
            }
            let nd = null
            try {
                nd = records.getNodeDoc(a.nodeId, { strict: true })
            }
            catch (err) {
                //讀不成者不寫回(不覆寫), 其餘節點照常處置
                applied.skipped.push({ nodeId: a.nodeId, why: `節點文件讀不成: ${cutText(getErrorMessage(err), 200)}` })
                continue
            }
            if (!nd) {
                applied.skipped.push({ nodeId: a.nodeId, why: '無節點文件' })
                continue
            }
            //inactiveArms(選配): 審計所定之「指派而交付版未作用之臂」; 有給才帶(未給 = 審計未表示意見, 由專案決定是否沿用節點自報)
            //form(選配; 規則 R-REC-53): 審計所定之成品之形式 —— 採納(accept)而做夢有給(值域內)者才帶; 未給者不帶(不以節點之自標代替: 形式須經審計); 重做、刪除不帶
            let audit = { round: doc.round, by: doc.agent ? doc.agent.model : null, trust: a.trust, action: a.action, evidence: a.evidence || [], issues: a.issues || [], reworkBrief: a.reworkBrief || null, deleteWhy: a.deleteWhy || null, ...(Array.isArray(a.inactiveArms) ? { inactiveArms: a.inactiveArms.filter((x) => typeof x === 'string') } : {}), ...(a.action === 'accept' && FORMS.includes(a.form) ? { form: a.form } : {}) }
            nd.audit = audit
            records.putNodeDoc(nd)
            if (a.action === 'delete') {
                let r = await actions.remove(a.nodeId, audit)
                applied.deleted.push({ nodeId: a.nodeId, ...(r || {}) })
            }
            else if (a.action === 'rework') {
                await actions.accept(a.nodeId, audit) //先記審計結果(可信度), 重做後由下一輪再審
                let r = await actions.rework(a.nodeId, audit)
                applied.rework.push({ nodeId: a.nodeId, ...(r || {}) })
            }
            else {
                await actions.accept(a.nodeId, audit)
                applied.accepted.push(a.nodeId)
            }
        }
        for (let d of (doc.guidance && doc.guidance.directions) || []) {
            let r = await actions.propose(d)
            applied.proposals.push({ arms: d.arms, base: d.base || null, ...(r || {}) })
        }
        let d2 = records.getDreamDoc(doc.round, { strict: true })
        d2.harness = { ...(d2.harness || {}), applied }
        d2 = records.putDreamDoc(d2)
        await call('onDreamDone', d2)
        return { applied, doc: d2 }
    }

    let roundEnd = (ctx) => call('onRoundEnd', ctx)

    return { runNode, runDream, applyDream, roundEnd, nodeWorkDir, dreamWorkDir }
}


export { createArsi, claimIssueOf, claimNumOf }
export default createArsi
