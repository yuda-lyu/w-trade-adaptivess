import fs from 'fs'
import os from 'os'
import path from 'path'
import { createRequire } from 'module'
import fsGetAbsPath from 'wsemi/src/fsGetAbsPath.mjs'
import genDiagStreamMasker from 'wsemi/src/genDiagStreamMasker.mjs'
import maskDiagText from 'wsemi/src/maskDiagText.mjs'
import getErrorMessage from 'wsemi/src/getErrorMessage.mjs'
import iseint from 'wsemi/src/iseint.mjs'
import { agentEnvOf } from './agentRole.mjs'
import { entryLabelOf } from './agentLog.mjs'
import { cutText } from './cutText.mjs'
import { rsiNumOf } from './rsiNums.mjs'
import { isPlain, objReq, strReq, rdOf, strOpt, boolOpt, agentsCheck } from './inputs.mjs'

//numOr: 設定之數值之取值(排程第 595 項; K3、K4、K7): 數字或其數字字串轉為數值後使用, 無效或未給取 def(原: Number.isFinite 使數字字串被當成未給;
//  `cfg.timeoutMin || 120` 使 'abc' 成 NaN 而 0 取預設、負數照用)
let numOr = (v, kind, def) => {
    let x = rsiNumOf(v, kind)
    return x === null ? def : x
}


//額度用盡之處置(規則 R-RUN-8; Gitea #156):
//  ① 派工套件之結果 { ok: false, errorType: 'quota' } = 因額度而未完成(免費池用量用盡時 CLI 不會自行結束; 偵測與終止由派工套件負責, 數秒內即回); 本套件只依此欄判定, 不自行偵測錯誤字樣、不終止子行程
//  ② 派工結果帶 quota: 主模型之用量達門檻而不派、或派工套件回 quota ⇒ 該條目 quota; 鏈上每一家皆因額度而未完成 ⇒ 整體 quota: true(任一家為其他原因之失敗者不標)
//  ③ 呼叫端(arsi.mjs 之 runNode)遇 quota: true 不重跑驗證、不把工作夾內之半成品當成交付
//  ④ 起跑前之檢查(checkQuota 之 probe: true)於主模型達門檻而有備援時實際試一次備援, 備援因額度而不可用即擋下, 並回報達門檻之視窗全部重置之時刻(retryAt)
//  ⑤ 用量守門之門檻可設定(makeDispatch 之 maxPercent、agents.<role>.quotaMaxPercent)
//  ⑥ 全部 opencode 條目之 stderr 經共用之串流遮罩器(wsemi 之 genDiagStreamMasker; 秘密 = 本次讀到之金鑰; 排程第 486 項之使用端)後附寫到派工紀錄檔同夾之 <主檔名>.stderr.log
//     輸出以列為單位(收到換行才交出該列; 每列 = maskDiagText(該列); 與塊之切法無關); 已登錄之秘密(含跨塊與跨列者)、網址帳密、憑證鍵值對與 Bearer 皆整段遮到; 長列分段之切點避開整段命中; 二進位塊以 UTF-8 串流解碼
//     已知限制(wsemi 之 genDiagStreamMasker 之 JSDoc): 未登錄之憑證值若為引號內含換行者, 第二列起不被視為憑證值(逐列遮罩之結果; 原: 整批完整列合成一塊遮, 視塊之切法可能整段遮到); 已登錄之秘密不受此限
//  ⑧ 派工結果之 error 欄(派工套件取 stderr 尾段, 只遮當次所用之金鑰; 金鑰檔所列之其他金鑰若出現於該尾段則原樣留下)另經本庫之秘密清單(secretsOf)以 wsemi 之 maskDiagText(串流遮罩器之一次性形式; 同一組規則)遮一次, 再截至 300 字元:
//     先遮再截(截斷若先於遮罩, 會切開金鑰而使留下之前段不被辨認)、一處(makeDispatch 回傳之函數記入 errs 之處; 成功時 error 為 null 不經此; 主模型與各備援、claude 與 opencode、派工例外皆走同一處)
//  ⑨ 與 error 欄同源之其他輸出(排程第 655 項 ②): 起跑前額度查詢失敗之 row.note(checkQuota; 印於 g_rsi.mjs 與 tools/quota.mjs)、g_rsi.mjs 之 run-failed 事件之 error、補做夢拋錯之堆疊與輪次失敗之狀態檔與日誌、額度查詢失敗與 Claude 用量查詢失敗之印出,
//     皆經同一個 errTextOf(本檔之單一定義; 遮罩 = maskDiagText 加 secretsOfWda 之秘密清單, 含其內建樣式〔網址帳密、Bearer、憑證鍵值對〕; 先遮再截, 截斷長度各依原值: 120 / 160 / 300 / 500 / 2000, 日誌不截); 無派工套件在手之呼叫端(g_rsi.mjs、tools/quota.mjs)以 makeErrText 取同一組秘密清單(取不到 ⇒ 只用內建之樣式, 不拋)
//     不在範圍: 派工紀錄檔 agent_aN.log 內 stdout 之原樣附寫、使用端以 inject.dispatch 換上之自訂派工器

//PROBE_PROMPT, 探測備援用之極小提示詞
let PROBE_PROMPT = '只回覆兩個字: OK'

//secretsOf, 本次自金鑰檔讀到之金鑰(供串流遮罩器 genDiagStreamMasker 之秘密清單; 去重):
//  ① 金鑰變數(派工套件條目表所列之 envVar, 預設 OPENCODE_GO_KEYS)之各值依「,」「;」拆開、長度 ≥ 4 者(這些必為金鑰, 取較低之門檻; 長度門檻在此取 ≥ 4 / ≥ 8, 免得把短值如旗標、數字遮成亂碼 —— 遮罩器本身對各長度之秘密皆照遮)
//  ② 檔內其他變數之各值依同法拆開、長度 ≥ 8 者(未知用途之值: 短值如旗標、數字不列入, 免得把一般文字遮成亂碼)
let secretsOf = (env, keyVars) => {
    let out = new Set()
    for (let [name, v] of Object.entries(env || {})) {
        let min = keyVars.includes(name) ? 4 : 8
        for (let s of String(v).split(/[,;]/)) {
            let k = s.trim()
            if (k.length >= min) {
                out.add(k)
            }
        }
    }
    return [...out]
}

//secretsOfWda, 金鑰變數 = 預設 OPENCODE_GO_KEYS 與派工套件條目表所列之 envVar(makeDispatch 與 checkQuota 共用; 取代各自內嵌之同一段)
let secretsOfWda = (wda, env) => secretsOf(env, [...new Set(['OPENCODE_GO_KEYS', ...(Array.isArray(wda.providers) ? wda.providers.map((p) => p && p.envVar).filter((x) => typeof x === 'string' && x) : [])])])

//errTextOf, 錯誤文字之留存(單一定義; ⑧、⑨): 先以秘密清單遮罩(maskDiagText 為串流遮罩器之一次性形式, 同一組規則; 永不拋, 內部失敗回 ***)、再截(opt.firstLine 者先取第一列; opt.max 為截斷長度, 預設 300)
//  先遮再截: 截斷若先於遮罩, 會切開金鑰而使留下之前段不被辨認; e 為空值 ⇒ 空字串
let errTextOf = (e, secrets, opt) => {
    let { max = 300, firstLine = false } = isPlain(opt) ? opt : {}
    let s = maskDiagText(String(e || ''), secrets)
    s = firstLine ? s.split('\n')[0] : s
    //max 為 Infinity(不截)或其他非長度之值者照字串之 slice(本函數永不拋)
    return iseint(max, { use: 'count' }) ? cutText(s, max) : s.slice(0, max)
}

//makeErrText, 取得 errTextOf 之包裝供無派工器在手之呼叫端(g_rsi.mjs、tools/quota.mjs): 秘密清單同 makeDispatch(金鑰檔所列之全部金鑰), 只有失敗之路徑會呼叫, 呼叫時才讀
//  讀到非空之清單才留用; 空清單(派工套件載不入、金鑰檔讀不了〔readEnvFile 對不存在之檔回 {}, 與空檔無從分辨〕)不留用 ⇒ 下次呼叫重讀(長時間之行程內, 一次讀不到不致使其後整個行程都不辨認金鑰)
//  讀不到時只剩 maskDiagText 之內建樣式(網址帳密、Bearer、憑證鍵值對)照遮 —— 清單所列之金鑰此時無從辨認(已知限制); 永不拋(失敗之路徑不得再因遮罩而失敗)
//  opt: { skillsRoot, envFile, inject: { wda } }(同 makeDispatch; 無效者視為未給); 回 (e, opt) → 字串, opt 同 errTextOf 之第三引數
//  讀檔在其後 ⇒ 兩個路徑於建立當下即轉為絕對(規則 R-PKG-18): 其間行程改變工作目錄者, 否則讀不到金鑰清單而使金鑰不被遮罩; 以 rdOf 讀取(不拋)
let makeErrText = (opt) => {
    let secrets = []
    let rd = rdOf(opt)
    let skillsRoot = fsGetAbsPath(rd('skillsRoot', undefined, () => true))
    let envFile = fsGetAbsPath(rd('envFile', undefined, () => true))
    return (e, o) => {
        if (secrets.length === 0) {
            try {
                let ov = isPlain(opt) ? opt : {}
                let inject = isPlain(ov.inject) ? ov.inject : {}
                let wda = inject.wda || createRequire(import.meta.url)(path.join(String(skillsRoot), 'node_modules', 'w-dispatch-ai'))
                let env = envFile && fs.existsSync(envFile) ? wda.readEnvFile(envFile) : {}
                secrets = secretsOfWda(wda, env)
            }
            catch (err) {}
        }
        return errTextOf(e, secrets, o)
    }
}

//makeStderrSink, 錯誤輸出之留存: 以 wsemi 之串流遮罩器(genDiagStreamMasker; 排程第 486 項之使用端; 診斷輸出與遮罩規格 §2)逐列遮罩後附寫; push(chunk) 收區塊、flush() 收尾(無換行之尾段)
//  遮罩之規則、跨塊與跨列之秘密、長列之分段、二進位塊之解碼與不可檢查之塊之 fail-closed 皆由遮罩器負責(本套件不再自寫切點與憑證樣式); 回傳非空才寫(有輸出時才建檔, 先寫一行標頭); 寫檔失敗不拋
//  輸出以列為單位: 收到換行才交出該列(原: 逐塊之完整列合成一塊遮); 遮罩器之 push / flush 永不拋錯(內部失敗回 ***)
let makeStderrSink = ({ fp, head, secrets }) => {
    let sm = genDiagStreamMasker(secrets)
    let started = false
    let put = (s) => {
        if (s === '') {
            return
        }
        try {
            let out = started ? '' : head
            started = true
            fs.appendFileSync(fp, out + s)
        }
        catch (err) {}
    }
    return {
        push: (chunk) => {
            put(sm.push(chunk))
        },
        flush: () => {
            put(sm.flush())
        },
    }
}

//isQuotaFail, 派工套件之結果是否為「因額度而未完成」(契約: ok 為 false 且 errorType 為 'quota')
let isQuotaFail = (r) => !!r && r.ok !== true && r.errorType === 'quota'

//retryOf, 一組視窗中達門檻者全部重置之時刻(取最晚); 無達門檻之視窗、或其一無法解析重置時刻 ⇒ null
let retryOf = (ws, mx) => {
    let hot = ws.filter((w) => typeof w.percent === 'number' && w.percent >= mx)
    let best = null
    for (let w of hot) {
        let ms = typeof w.resetAt === 'string' ? Date.parse(w.resetAt) : NaN
        if (!Number.isFinite(ms)) {
            return null
        }
        if (best === null || ms > best.ms) {
            best = { ms, at: w.resetAt }
        }
    }
    return best ? best.at : null
}

//訂閱類之新 kind(codex、antigravity)之用量(節點之混用; README〈節點之混用〉): 以派工套件之讀者查(唯讀、不耗額度), 作法仿 w-dispatch-ai 之 src/subQuotaGate.mjs 與 src/quotaJudge.mjs
//  SUB_READERS: kind → 派工套件之讀者(getQuotaCodex: codex app-server, 失敗時退回官方之用量端點; getQuotaAntigravity: agy -p /usage)
//  SUB_CACHE_MS: 同一行程內之快取(同派工套件之預設: codex 60 秒、antigravity 300 秒; 查詢中者共用同一個 Promise; 失敗亦快取同長度 —— 讀者故障時不每派一次就再等一次)
let SUB_READERS = { codex: 'getQuotaCodex', antigravity: 'getQuotaAntigravity' }
let SUB_CACHE_MS = { codex: 60000, antigravity: 300000 }
//SUB_TIMEOUT_MIN, codex、antigravity 之條目之逾時之預設(分; 未給 timeoutMin 且角色亦未給時; 同 opencode 之節點之預設)
let SUB_TIMEOUT_MIN = 120
//CODEX_READ_HINT, codex 之提示詞之附句(接於原提示詞之後): Codex 讀檔即執行殼層, Windows 上以 PowerShell 之 Get-Content 或其管線讀 UTF-8 之中文檔會失真(外表正常而內容為亂碼),
//  原生工具直接輸出者(rg、cmd /c type)不失真 —— 全域技能 dispatch-codex〈Windows 讀非 ASCII 檔案〉: 派工之提示詞須寫明讀法; 任務書與參考文件皆為中文
let CODEX_READ_HINT = `(讀檔一律用 \`rg -n '^' -- <檔>\`(限範圍用 rg 之 -m / -A / -B / -C)或 \`cmd /c type "<檔>"\`;不要用 Get-Content 或接 PowerShell 之管線讀檔 —— 其讀中文檔會失真。)`

//WDA_PURE, 本套件改用之 w-dispatch-ai 之純函數(主入口匯出; w-dispatch-ai 1.0.145 起; Gitea #319、#320 之盤點第 1 ~ 3 列; 規則 R-RUN-18):
//  orderGoKeys(多把 OpenCode Go 金鑰之次序; 原自寫之 monthlyResetOf、betterKey)、agyGroupsOf(antigravity 之 model → /usage 之群組候選; 原自寫之同名函數)、splitKeys(金鑰清單之拆分; 原自寫之 keysOf 之拆法)
//  缺任一(技能根之 w-dispatch-ai 舊於 1.0.145)⇒ makeDispatch 同步拋、checkQuota reject 固定訊息(wdaPureCheck; 不退回自寫之規則)
let WDA_PURE = ['orderGoKeys', 'agyGroupsOf', 'splitKeys']
let WDA_PURE_MSG = `w-dispatch-ai >= 1.0.145 is required (${WDA_PURE.join(', ')}); update w-dispatch-ai in the skills root`
//wdaPureCheck, 載入派工套件之後、任何副作用(讀金鑰檔、查用量、派工)之前呼叫: WDA_PURE 皆須為函數, 否則拋 WDA_PURE_MSG(訊息固定、不帶輸入值; 讀取拋錯者〔如已撤銷之 Proxy〕亦同)
//  為何在起首檢查(不在使用處): checkQuota 每列之例外一律轉為「用量查詢失敗(不擋)」之 note(fail-open), 若在使用處才報錯, 起跑前之檢查會放行而派工時才失敗
let wdaPureCheck = (wda) => {
    let ok = false
    try {
        ok = WDA_PURE.every((k) => typeof wda[k] === 'function')
    }
    catch (err) {}
    if (!ok) {
        throw new Error(WDA_PURE_MSG)
    }
}
//wdaMsgOf, 命令列與工具之入口用(形同 configMsgOf、inputMsgOf): err 為 wdaPureCheck 之版本不足 ⇒ 回該固定訊息, 否則 null
//  入口據以印 `ERROR <訊息>`、離開碼 2(不印堆疊): 組裝專案者於 makeProjectOrExit(domain.mjs); 不經專案組裝而呼叫派工器者(tools/quota、tools/smokeDispatch)自行接
let wdaMsgOf = (err) => (err && err.message === WDA_PURE_MSG ? WDA_PURE_MSG : null)

//pctOf, 用量百分比之有效值(數字、或十進位之數字字串; 其餘 ⇒ null = 未知, 不擋)
let pctOf = (v) => {
    if (typeof v === 'number') {
        return Number.isFinite(v) ? v : null
    }
    if (typeof v === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(v)) {
        return Number(v.trim())
    }
    return null
}

//subWindowsOf, 讀者之視窗中適用於該條目者 [{ label, percent, resetAt }](同 subQuotaGate.mjs 之 windowApplies):
//  antigravity: model 對得到群組 ⇒ 視窗之 scope(無 scope 時看 label)須含該群組名(群組取候選中於視窗出現之第一個; 皆不出現 ⇒ 首選, 即無適用之視窗、不擋); 對不到群組 ⇒ 全部
//    群組候選 = groupsOf(model); groupsOf 為 w-dispatch-ai 之 agyGroupsOf(呼叫端傳 wda.agyGroupsOf; 已經 wdaPureCheck 核對; 原: 本檔自寫之同名對照表);
//    kind 為 antigravity 而 groupsOf 非函數 ⇒ 拋固定訊息(不退回自寫之對照表; 第四引數為 1.0.84 新增, 只有三個引數之呼叫於 codex 不受影響)
//  codex: scope 為空者一律適用; scope 非空者(模型別之視窗)只在條目之 model 含該 scope(忽略大小寫與非英數)時適用(不用 groupsOf)
let subWindowsOf = (kind, model, windows, groupsOf) => {
    let ws = (Array.isArray(windows) ? windows : []).filter((w) => isPlain(w))
    let textOf = (w) => String((typeof w.scope === 'string' && w.scope !== '' ? w.scope : w.label) || '').toLowerCase()
    let norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '')
    let keep = () => true
    if (kind === 'antigravity') {
        if (typeof groupsOf !== 'function') {
            throw new Error('invalid groupsOf: must be a function (agyGroupsOf of w-dispatch-ai >= 1.0.145)')
        }
        let cands = groupsOf(model)
        if (cands !== null) {
            let g = (cands.find((c) => ws.some((w) => textOf(w).includes(c.toLowerCase()))) || cands[0]).toLowerCase()
            keep = (w) => textOf(w).includes(g)
        }
    }
    else {
        keep = (w) => !(typeof w.scope === 'string' && w.scope !== '') || (norm(model) !== '' && norm(model).includes(norm(w.scope)))
    }
    return ws.filter(keep).map((w) => ({ label: String(w.label || w.scope || ''), percent: pctOf(w.usedPercent), resetAt: typeof w.resetAt === 'string' && w.resetAt !== '' ? w.resetAt : null }))
}

//subRead, 呼叫讀者(永不拋; 讀者拋錯、回傳非一般物件、ok 非 true 或無視窗陣列 ⇒ { ok: false })
let subRead = async (wda, kind) => {
    try {
        let q = await wda[SUB_READERS[kind]]()
        return isPlain(q) && q.ok === true && Array.isArray(q.windows) ? { ok: true, windows: q.windows } : { ok: false, windows: [] }
    }
    catch (err) {
        return { ok: false, windows: [] }
    }
}

//codexFinalOf, codex 條目之 validate(派工套件之自訂驗證函數; 收 stdout): 帶 --json 時 stdout 為 JSONL 之事件流(不可用 'json'; 'nonempty' 對任何事件流皆過而驗不到成敗) ⇒
//  取最後一次嘗試(最後一個 thread.started 之後; 派工套件之重試會把多份事件流累積於同一份 stdout, 同 w-dispatch-ai 之 parseCodexEvents.mjs), 須有 item.completed 之 agent_message
//  且其 text 非空白(= 最終訊息), 且其後無 turn.failed 或 error 事件; 不合即拋(派工套件記為 errorType 'validation'、stderr 前綴 validate threw: <訊息>; 訊息固定、不帶輸出之內容)
//  只驗「agent 正常結束並交回最終訊息」; 是否真的交付成品由迴圈之驗證(pick.mjs 之有無與重跑)判定 —— 沙箱擋讀而回「請貼上內容」之類之假成功亦在該處被擋
let codexFinalOf = (stdout) => {
    let msg = false
    let failedAfter = false
    for (let line of String(stdout || '').split('\n')) {
        let s = line.replace(/\r$/, '').trim()
        if (!s.startsWith('{')) {
            continue
        }
        let ev = null
        try {
            ev = JSON.parse(s)
        }
        catch (err) {
            continue
        }
        if (!isPlain(ev) || typeof ev.type !== 'string') {
            continue
        }
        if (ev.type === 'thread.started') {
            msg = false
            failedAfter = false
        }
        else if (ev.type === 'item.completed' && isPlain(ev.item) && ev.item.type === 'agent_message' && typeof ev.item.text === 'string' && ev.item.text.trim() !== '') {
            msg = true
            failedAfter = false
        }
        else if (ev.type === 'turn.failed' || ev.type === 'error') {
            failedAfter = true
        }
    }
    if (!msg) {
        throw new Error('codex --json: no non-empty agent_message (final message) in the last attempt')
    }
    if (failedAfter) {
        throw new Error('codex --json: turn.failed or error event after the last agent_message')
    }
    return true
}

//infoOf, 派工條目之資訊(派工結果之 agent 欄; 節點文件之 agent 欄據以分辨是哪一家): claude、opencode 之形不變; codex = { kind, model, effort(未給 = 'high') }、antigravity = { kind, model, effort: null }(檔位含於 slug)
let infoOf = (c) => {
    if (c.kind === 'claude') {
        return { kind: 'claude', model: c.model, effort: c.effort || 'xhigh' }
    }
    if (c.kind === 'codex') {
        return { kind: 'codex', model: c.model, effort: c.effort || 'high' }
    }
    if (c.kind === 'antigravity') {
        return { kind: 'antigravity', model: c.model, effort: null }
    }
    return { kind: 'opencode', model: c.id, variant: c.variant || null }
}

/**
 * 節點之派工設定之描述(輪首之日誌用):主條目(opencode = 條目 id、claude = id 欄,未給者為 claude:<model>(effort <effort>)、codex / antigravity = kind:model)與 mix 之各項
 *
 * @param {Object} cfg 輸入 agents.node
 * @returns {String} 回傳描述;未設 mix 者與既有之 `${cfg.id}` 相同
 * @example
 * nodeAgentDescOf({ kind: 'opencode', id: 'ocgo:opencode-go/m', mix: [{ kind: 'codex', model: 'gpt-6.2-sol' }] })
 * // => 'ocgo:opencode-go/m(混用: 第 1 個 codex:gpt-6.2-sol)'
 */
let nodeAgentDescOf = (cfg) => {
    //claude 之條目不需 id(派工以 model 與 effort): 有給 id 者照印, 否則印 claude:<model>(effort <effort>)
    let info = infoOf(cfg)
    let main = cfg.kind === 'codex' || cfg.kind === 'antigravity' ? entryLabelOf(info) : cfg.kind === 'claude' && !cfg.id ? `claude:${info.model}(effort ${info.effort})` : cfg.id
    let mix = Array.isArray(cfg.mix) ? cfg.mix.filter((x) => isPlain(x)) : []
    return mix.length ? `${main}(混用: ${mix.map((x, i) => `第 ${i + 1} 個 ${entryLabelOf(infoOf(x))}`).join('、')})` : `${main}`
}

//pickAt, 多個時刻字串取最晚(later 為 true)或最早; 任一為 null 或無法解析 ⇒ null(查不到者不假設)
let pickAt = (list, later) => {
    let best = null
    for (let x of list) {
        let ms = typeof x === 'string' ? Date.parse(x) : NaN
        if (!Number.isFinite(ms)) {
            return null
        }
        if (best === null || (later ? ms > best.ms : ms < best.ms)) {
            best = { ms, at: x }
        }
    }
    return best ? best.at : null
}

//多把 OpenCode Go 金鑰之選用(規則 R-RUN-17; 1.0.84 起排序改用 w-dispatch-ai 之 orderGoKeys, 刪自寫之 monthlyResetOf、betterKey; R-RUN-18): 月額度重置較近者優先使用(將重置之額度先用完); 其他視窗(rolling、weekly)之重置時刻不計
//goDecisionOf, 一把金鑰之用量查詢之結果 → orderGoKeys 之判定物件 { monthlyResetsAt }: 月額度(usage.monthly)之重置時刻(欄名 resetsAt; 舊名 resetAt 亦收, 同 checkQuota; 原 monthlyResetOf 之取法);
//  monthly 缺漏 ⇒ 該欄 null(回傳仍為物件); 時刻之判讀(非字串、空字串、無法解析 ⇒ 查不到 ⇒ 排在有值者之後)由 orderGoKeys 負責
let goDecisionOf = (u) => {
    let m = u && u.ok && isPlain(u.usage) && isPlain(u.usage.monthly) ? u.usage.monthly : null
    return { monthlyResetsAt: m ? (m.resetsAt || m.resetAt) : null }
}

//goPickOf, 所選之金鑰之索引: orderGoKeys(decs)(月額度重置較早者在前、查不到者排後、同時刻維持清單之順序)之中第一把可用者(hots[i] 為假 = 未達門檻且未被限流); 皆不可用 ⇒ -1
//  decs: 各把之判定物件, 達門檻或被限流者給 null(不參與選用, 亦不讀其月額度; 同原: 只對可用者取月額度)
//  與原 betterKey 之選法(可用者之中取最早、缺漏者排後、同時刻取先者)相同: 改版時之對拍 20 萬組 0 處不同(#319)
let goPickOf = (wda, decs, hots) => {
    let i = wda.orderGoKeys(decs).find((j) => !hots[j])
    return i === undefined ? -1 : i
}


//派工器之預設實作: 以 w-dispatch-ai(裝在全域技能根, 不在專案安裝)呼叫各家 CLI; 模型由專案設定 agents.<role> 指定(可含 fallback 鏈)
//  makeDispatch({ agents, skillsRoot, envFile, cwd, maxPercent, inject }) → async (role, { prompt, tag, logFile }) → { ok, error, stdout, agent: { kind, model, variant|effort }, quota? }
//    quota: true = 鏈上每一家皆因額度而未能完成(主模型之用量達門檻而不派、或派工套件回 errorType 'quota'): 不是 agent 之過失, 呼叫端據以不把半成品當成交付(arsi.mjs 之 runNode)
//  agents.<role> = { kind: 'opencode', id: 'ocgo:opencode-go/<模型>' 或 'oc:opencode/<模型>', variant, timeoutMin, quotaMaxPercent, fallback: [同形] }
//                 或 { kind: 'claude', model, effort, timeoutMin }
//                 或 { kind: 'codex', model, effort(未給 'high'), timeoutMin, quotaMaxPercent } 或 { kind: 'antigravity', model(slug 含檔位), timeoutMin, quotaMaxPercent }(主條目、fallback、mix 皆可用)
//  agents.node.mix(選配; 節點之混用): [同 fallback 之形]; 呼叫時給 o.slot(該輪之序號 i, 自 0 起)且 i < mix.length 者, 其鏈 = [mix[i], 主條目, ...主條目之 fallback]; 其餘之鏈不變
//    mix 之條目沿用該角色之 timeoutMin 與 quotaMaxPercent(條目自己有給者優先; 同 fallback); 未設 mix、或未給 slot ⇒ 與既有之行為逐位相同
//  金鑰自 envFile 讀(readEnvFile, 不進 process.env), 只傳給該次子程序, 不落任何檔
//  opencode: 權限放開(edit / write / bash 皆 allow; 節點須寫檔與跑評估), 不帶 --auto(專案夾外之存取維持被拒)
//  claude  : 沿用本機之訂閱登入; 未另限工具(工作區為自有專案)
//  codex   : 沿用本機之訂閱登入; sandbox workspace-write(工作根 = cwd 可寫, 其外不可寫; Windows 須已完成 elevated 沙箱之一次性設定, 見全域技能 dispatch-codex);
//            提示詞之後附 CODEX_READ_HINT(讀中文檔之讀法; 只對 codex);
//            extraArgs = --config model_reasoning_effort="<effort>" 與 --json(事件流逐塊附寫到 logFile, 供操作掃描; 見 agentLog.mjs); validate = codexFinalOf(最終訊息);
//            cleanCodexRefs: 同一專案根不會同時有他 codex 工作階段者為 true(派工後刪本次新留下之 refs/codex/*, 免其壞 ref 使 git gc 失敗) —— 即 node 之角色之主條目與 fallback 皆非 codex
//            (mix 內至多 1 個 codex, 見 inputs.mjs 之 agentsCheck); node 之主條目或 fallback 為 codex 者(並行之節點可能同時跑 codex)為 false(不刪他工作階段之 ref; 代價為 refs/codex/* 留在專案之 repo)
//  antigravity: 沿用本機之 OAuth 登入; skipPermissions: true、readOnly: false(節點須寫檔與跑指令)、addDirs: [cwd]、validate 'nonempty'; 不另給 printTimeout(由 timeoutMs 推導, 晚 30 秒)與 effort(slug 已含檔位)
//  codex、antigravity 之用量守門(各位置皆然): 派出前以派工套件之讀者查(subRead; 同一行程內快取 SUB_CACHE_MS), 任一適用之視窗(subWindowsOf)達門檻 ⇒ 不派(記為額度之失敗, 由鏈之下一家接手);
//    門檻大於 100 ⇒ 不查(讀者不回限流, 不以用量守門); 讀者失敗 ⇒ 照派(fail-open)
/**
 * 建立派工函數(以 w-dispatch-ai 呼叫各家 CLI;模型由 agents.<role> 指定,可含 fallback 鏈;節點另可設 mix 而使一輪內前幾個節點改用他家)
 *
 * 金鑰自 envFile 讀取,只傳給該次子程序。回傳之函數依序嘗試 agents[role] 與其 fallback,首個成功者即回傳;呼叫時給 slot(該輪之序號 i)且 agents[role].mix 有第 i 項者,先試 mix[i] 再試主條目與其 fallback。
 * 因額度而未完成(主模型之用量達門檻而不派、或派工套件回報 errorType 為 quota)者記為額度之失敗;鏈上每一家皆如此時結果帶 quota: true。codex、antigravity 之條目於派出前查用量,任一適用之視窗達門檻即不派(記為額度之失敗;讀者失敗則照派)。
 * 全部 opencode 條目之錯誤輸出(stderr)經共用遮罩後附寫到派工紀錄檔同夾之「主檔名.stderr.log」。
 * 輸入之檢測(R-EV-54):opt、agents 非一般物件、skillsRoot 非非空字串(給 inject.wda 者除外)、agents.<role> 之 kind 非 opencode / claude / codex / antigravity、fallback 或 mix 非物件之陣列、
 * codex / antigravity 之條目缺 model、codex 之 effort 不在值域、mix 設於 node 以外之角色或含 2 個以上之 codex ⇒ 同步拋 invalid opt.…: must be …(固定訊息、不帶輸入值;見 inputs.mjs 之 agentsCheck);
 * 回傳之派工函數於 o 非一般物件或 prompt、logFile 非字串時回 ok 為 false 之結果(不派工);slot 非非負整數者視為未給(不用 mix)。
 * 載入之派工套件(含 inject.wda)缺 orderGoKeys、agyGroupsOf、splitKeys 任一函數(技能根之 w-dispatch-ai 舊於 1.0.145)⇒ 同步拋 w-dispatch-ai >= 1.0.145 is required (…)(固定訊息;先於讀金鑰檔;不退回自寫之規則)。
 *
 * @param {Object} opt 輸入設定物件
 * @param {Object} opt.agents 輸入各角色設定,agents.<role> 為 { kind: 'opencode', id, variant, timeoutMin, quotaMaxPercent, fallback } 或 { kind: 'claude', model, effort, timeoutMin } 或 { kind: 'codex', model, effort, timeoutMin, quotaMaxPercent } 或 { kind: 'antigravity', model, timeoutMin, quotaMaxPercent };agents.node 另可帶 mix(同 fallback 之形之陣列);quotaMaxPercent 為該角色之用量守門百分比(優先於 maxPercent;大於 100 表示不以用量守門,被限流者仍不派)
 * @param {String} opt.skillsRoot 輸入 w-dispatch-ai 所在之技能根路徑(其 node_modules 內須有 w-dispatch-ai)
 * @param {String} [opt.envFile] 輸入金鑰環境檔路徑
 * @param {String} [opt.cwd] 輸入子程序工作路徑(codex 之可寫之工作根、antigravity 之工作區);相對路徑以建立當下之工作目錄定案(skillsRoot、envFile 亦同;各次派工之 logFile 以呼叫當下定案)
 * @param {Number} [opt.maxPercent=95] 輸入訂閱之用量守門百分比,任一視窗達此值即不派該條目(由 fallback 接手),非有限數取預設,預設95
 * @param {Object} [opt.inject] 輸入測試用之替身:{ wda(派工套件之替身;須含 orderGoKeys、agyGroupsOf、splitKeys 三函數), now(時鐘函數,回毫秒;codex、antigravity 之用量快取之計時,未給用 Date.now) }
 * @returns {Function} 回傳 async (role, { prompt, tag, logFile, slot }) → { ok, error, agent, quota, tried, ... } 之派工函數;該 role 未設定時回傳 ok 為 false;quota 為 true 表示鏈上每一家皆因額度而未能完成;agent 為 { kind, model, variant }(opencode)或 { kind, model, effort }(claude、codex;antigravity 之 effort 為 null)
 * @example
 * let dispatch = makeDispatch({ agents, skillsRoot: './skills', envFile: './.env', cwd: './work' })
 * let r = await dispatch('node', { prompt, tag: 'r001_node', logFile: './work/agent.log' })
 * let r2 = await dispatch('node', { prompt, tag: 'r001_node2', logFile: './work/agent2.log', slot: 0 }) //agents.node.mix[0] 先試
 */
let makeDispatch = (opt) => {
    //輸入之檢測(跨套件規格 V4、K3、§5.1; R-EV-54; 工廠 ⇒ 同步拋固定訊息, 先於任何副作用): opt、agents 須為一般物件; skillsRoot 須為非空字串(給 inject.wda 者除外);
    //  agents.<role> 之 kind 給了須為 opencode、claude、codex 或 antigravity、fallback 與 mix 給了須為物件之陣列(各項之 kind 同; 其餘見 agentsCheck); maxPercent 無效者用預設(K3)
    //  原: opt 為 null 或缺 skillsRoot ⇒ 原生 TypeError; kind 為其他值 ⇒ 靜默走 opencode 分支; fallback 非陣列 ⇒ 展開時拋原生 TypeError
    let ov = objReq(opt, 'opt')
    let agents = objReq(ov.agents, 'opt.agents')
    let inject = ov.inject === undefined || ov.inject === null ? {} : objReq(ov.inject, 'opt.inject')
    let skillsRoot = inject.wda ? ov.skillsRoot : strReq(ov.skillsRoot, 'opt.skillsRoot')
    agentsCheck(agents)
    //cwd(agent 之工作根: 其下 edit / write / bash 皆放行)給了而非非空字串 ⇒ 拋(安全相關; 不靜默取行程之工作目錄)
    let cwd = strOpt(rdOf(ov), 'cwd', undefined)
    let { envFile, maxPercent = 95 } = ov
    //相對路徑以建立當下之工作目錄定案(規則 R-PKG-18): 派工在其後; cwd 為 agent 可寫之工作根, 行程改變工作目錄不得使其指到他處。skillsRoot 須為絕對才是路徑(相對者被 require 當成套件名)
    cwd = fsGetAbsPath(cwd)
    let wda = inject.wda || createRequire(import.meta.url)(path.join(fsGetAbsPath(skillsRoot), 'node_modules', 'w-dispatch-ai'))
    //派工套件之純函數(orderGoKeys、agyGroupsOf、splitKeys; inject.wda 亦同)須在, 否則同步拋固定訊息(先於讀金鑰檔; 見 wdaPureCheck)
    wdaPureCheck(wda)
    let env = envFile && fs.existsSync(envFile) ? wda.readEnvFile(envFile) : {}
    //keysOf, 金鑰變數之值 → 金鑰陣列(w-dispatch-ai 之 splitKeys: 逗號與分號皆為分隔、修剪空白、去空項; 值非字串〔含 undefined = 檔內無此變數〕⇒ [];
    //  原: String(env[name] || '').split(/[,;]/) 之自寫拆法 —— env 之值來自 readEnvFile(只有字串), 字串與 undefined 之結果相同)
    let keysOf = (name) => wda.splitKeys(env[name]).keys
    let secrets = secretsOfWda(wda, env)
    //訂閱之用量守門之預設門檻(與起跑前之額度檢查同一設定: 專案設定 rsi.preflight.quotaMaxPercent); 非有限數取 95
    let gateMax = numOr(maxPercent, 'num', 95)

    //agentEnv(規則 R-RUN-11): 節點與做夢之 agent 子行程另帶 ARSI_AGENT_ROLE = 角色(經 w-dispatch-ai 之 opt.env 只注入該次子行程; 不寫入本行程之環境)
    //  ⇒ agent 所起之指令執行寫檔或起行程之進入檔與模式即被拒跑(src/domain/agentEntries.mjs); 其他角色不帶
    let runOpencode = async (cfg, { prompt, logFile, agentEnv = null }) => {
        let entry = wda.providers.find((p) => p.id === cfg.id)
        if (!entry) {
            return { ok: false, error: `派工條目 ${cfg.id} 不在 w-dispatch-ai 之條目表` }
        }
        let opts = {
            model: entry.model,
            extraArgs: cfg.variant ? ['--variant', cfg.variant] : (entry.extraArgs || []),
            //experimental.continue_loop_on_deny(規則 R-RUN-7): opencode 於「ask 被自動拒絕」(例: 寫檔路徑打錯而落在專案夾外)後預設結束整個工作階段(離開碼 0);
            //  設為 true 則只把錯誤交回模型, 模型可改正續做; 權限規則不變(專案夾外仍寫不出)。
            //  不以 permission.external_directory: 'deny' 代替: 使用者規則接在預設之後且比對取最後一筆, 會蓋過預設放行之工具輸出截斷檔夾與暫存夾(opencode 1.19.5)
            config: { permission: { edit: 'allow', write: 'allow', bash: 'allow' }, experimental: { continue_loop_on_deny: true } },
            cwd,
            timeoutMs: numOr(cfg.timeoutMin, 'timerMin', 120) * 60000,
            validate: 'nonempty',
            detectTruncation: entry.detectTruncation === true,
            onStdout: (chunk) => {
                try {
                    fs.appendFileSync(logFile, chunk)
                }
                catch (err) {}
            },
            ...(agentEnv ? { env: agentEnv } : {}),
        }
        if (entry.provider === 'opencode-go') {
            let keys = keysOf(entry.envVar || 'OPENCODE_GO_KEYS')
            if (keys.length === 0) {
                return { ok: false, error: `${entry.envVar || 'OPENCODE_GO_KEYS'} 未提供(${envFile})` }
            }
            //用量守門: 任一視窗達門檻或被限流 ⇒ 不派(由 fallback 接手; 結果記為額度之失敗);
            //  門檻 = 該角色之 quotaMaxPercent(agents.<role>.quotaMaxPercent), 未設則取 makeDispatch 之 maxPercent(預設 95);
            //  設為大於 100 之值 = 不以用量守門(用到訂閱實際用盡為止; 被限流者仍不派)
            let mx = numOr(cfg.quotaMaxPercent, 'num', gateMax)
            //多把金鑰時依月額度之重置時刻選用(goDecisionOf、goPickOf; 排序為 w-dispatch-ai 之 orderGoKeys): 全部金鑰皆查(清單之順序), 未達門檻且未被限流者之中取月額度較早重置者(原: 取清單中第一把未達門檻者)
            let decs = []
            let hots = []
            for (let k of keys) {
                let u = await wda.opencodeGoUsage({ key: k })
                let ws = u && u.ok && u.usage ? Object.values(u.usage) : []
                let hot = ws.some((w) => w && typeof w.percent === 'number' && w.percent >= mx) || (u && u.limited === true)
                hots.push(hot)
                decs.push(hot ? null : goDecisionOf(u))
            }
            //所選之金鑰 = 可用者之中月額度之重置最近者(無可用之金鑰 ⇒ null)
            let pick = goPickOf(wda, decs, hots)
            let key = pick >= 0 ? keys[pick] : null
            if (!key) {
                return { ok: false, quota: true, error: `OpenCode Go 用量已達 ${mx}% 或被限流, 不派` }
            }
            opts.provider = 'opencode-go'
            opts.key = key
        }
        else {
            opts.useStoredAuth = false
        }
        //錯誤輸出之留存(全部 opencode 條目): agent 因上游錯誤(額度用盡、限流、模型停用…)而中止時, 其原文只出現在 stderr;
        //  派工結果之 stderr 欄只留前段(失敗 1000 字元、逾時 500 字元), 故以 onStderr 取全文; 先遮罩再寫
        let fpErr = `${String(logFile).replace(/\.log$/, '')}.stderr.log`
        let sink = makeStderrSink({ fp: fpErr, head: `\n===== ${new Date().toISOString()} stderr ${cfg.id} =====\n`, secrets })
        opts.onStderr = (chunk) => sink.push(chunk)
        let r
        try {
            r = await wda.dispatchOpencode(prompt, opts)
        }
        finally {
            sink.flush()
        }
        return { ok: r.ok === true, ...(isQuotaFail(r) ? { quota: true } : {}), error: r.ok ? null : `${r.errorType || ''} ${r.error || ''}`.trim(), stdout: r.stdout || '', durationMs: r.durationMs }
    }

    let runClaude = async (cfg, { prompt, logFile, agentEnv = null }) => {
        let r = await wda.dispatchClaude(prompt, {
            ...(agentEnv ? { env: agentEnv } : {}),
            model: cfg.model,
            //--strict-mcp-config: 不帶入帳號之外部連接器工具(只需讀寫專案檔與跑指令)
            //--output-format stream-json --verbose: 輸出逐步事件(含每次工具呼叫之輸入), 落於 logFile 供事後稽核其操作; cfg.trace === false 時只輸出最終文字
            extraArgs: ['--strict-mcp-config', '--effort', cfg.effort || 'xhigh', ...(cfg.trace === false ? [] : ['--output-format', 'stream-json', '--verbose'])],
            cwd,
            timeoutMs: numOr(cfg.timeoutMin, 'timerMin', 240) * 60000,
            validate: 'nonempty',
            onStdout: (chunk) => {
                try {
                    fs.appendFileSync(logFile, chunk)
                }
                catch (err) {}
            },
        })
        return { ok: r.ok === true, ...(isQuotaFail(r) ? { quota: true } : {}), error: r.ok ? null : `${r.errorType || ''} ${r.error || ''}`.trim(), stdout: r.stdout || '', durationMs: r.durationMs }
    }

    //codex、antigravity 之用量查詢之快取(本派工器之內; kind → { t: 查詢之起點, p: 讀者之 Promise }; 時鐘可注入〔inject.now; 測試用〕, 非函數者視為未給)
    let nowOf = typeof inject.now === 'function' ? inject.now : () => Date.now()
    let subCache = new Map()
    let subQuery = (kind) => {
        let t = nowOf()
        let hit = subCache.get(kind)
        if (hit && t - hit.t >= 0 && t - hit.t < SUB_CACHE_MS[kind]) {
            return hit.p
        }
        let p = subRead(wda, kind)
        subCache.set(kind, { t, p })
        return p
    }
    //subGate, codex、antigravity 之條目之用量守門: 門檻同 opencode-go(該條目 / 角色之 quotaMaxPercent, 未設取 maxPercent); 大於 100 ⇒ 不查; 讀者失敗 ⇒ 不擋(fail-open)
    //  回 null(照派)或 { mx, over: [達門檻之視窗] }(不派)
    let subGate = async (cfg) => {
        let mx = numOr(cfg.quotaMaxPercent, 'num', gateMax)
        if (mx > 100) {
            return null
        }
        let q = await subQuery(cfg.kind)
        if (!q.ok) {
            return null
        }
        let over = subWindowsOf(cfg.kind, cfg.model, q.windows, wda.agyGroupsOf).filter((w) => w.percent !== null && w.percent >= mx)
        return over.length ? { mx, over } : null
    }
    //codexSolo, codex 之條目之 cleanCodexRefs(見檔頭): node 之角色之主條目或 fallback 為 codex 者 false(並行之節點可能於同一專案根同時跑 codex), 其餘 true
    let codexSolo = (role) => {
        let rc = agents[role]
        return !(role === 'node' && isPlain(rc) && [rc, ...(Array.isArray(rc.fallback) ? rc.fallback : [])].some((x) => isPlain(x) && x.kind === 'codex'))
    }

    //appendTo, 輸出逐塊附寫到派工紀錄檔(寫檔失敗不拋; 同 opencode、claude)
    let appendTo = (logFile) => (chunk) => {
        try {
            fs.appendFileSync(logFile, chunk)
        }
        catch (err) {}
    }
    //gated, 用量守門擋下之結果(額度之失敗; gated: true 只供本函數之 failure agent 之判定, 不外傳)
    let gated = (name, g) => ({ ok: false, quota: true, gated: true, error: `${name} 用量已達 ${g.mx}%(${g.over.map((w) => `${w.label} ${w.percent}%`).join('、')}), 不派` })

    //runCodex, codex 之條目(見檔頭): 逾時之預設同 opencode(SUB_TIMEOUT_MIN = 120 分); role = 呼叫之角色(cleanCodexRefs 之判定, codexSolo)
    let runCodex = async (cfg, { prompt, logFile, agentEnv = null }, role) => {
        let g = await subGate(cfg)
        if (g) {
            return gated('Codex', g)
        }
        let r = await wda.dispatchCodex(`${prompt}\n\n${CODEX_READ_HINT}`, {
            model: cfg.model,
            ...(agentEnv ? { env: agentEnv } : {}),
            sandbox: 'workspace-write',
            extraArgs: ['--config', `model_reasoning_effort="${cfg.effort || 'high'}"`, '--json'],
            cwd,
            timeoutMs: numOr(cfg.timeoutMin, 'timerMin', SUB_TIMEOUT_MIN) * 60000,
            validate: codexFinalOf,
            cleanCodexRefs: codexSolo(role),
            onStdout: appendTo(logFile),
        })
        return { ok: r.ok === true, ...(isQuotaFail(r) ? { quota: true } : {}), error: r.ok ? null : `${r.errorType || ''} ${r.error || ''}`.trim(), stdout: r.stdout || '', durationMs: r.durationMs }
    }

    //runAntigravity, antigravity 之條目(見檔頭): 逾時之預設同 opencode(SUB_TIMEOUT_MIN = 120 分); cwd 未給者不給 addDirs(派工套件自動加入其工作目錄)
    let runAntigravity = async (cfg, { prompt, logFile, agentEnv = null }) => {
        let g = await subGate(cfg)
        if (g) {
            return gated('Antigravity', g)
        }
        let r = await wda.dispatchAntigravity(prompt, {
            model: cfg.model,
            ...(agentEnv ? { env: agentEnv } : {}),
            skipPermissions: true,
            readOnly: false,
            ...(cwd ? { addDirs: [cwd] } : {}),
            cwd,
            timeoutMs: numOr(cfg.timeoutMin, 'timerMin', SUB_TIMEOUT_MIN) * 60000,
            validate: 'nonempty',
            onStdout: appendTo(logFile),
        })
        return { ok: r.ok === true, ...(isQuotaFail(r) ? { quota: true } : {}), error: r.ok ? null : `${r.errorType || ''} ${r.error || ''}`.trim(), stdout: r.stdout || '', durationMs: r.durationMs }
    }

    let runOf = (kind) => (kind === 'claude' ? runClaude : kind === 'codex' ? runCodex : kind === 'antigravity' ? runAntigravity : runOpencode)

    return async (role, o) => {
        //呼叫之輸入(結果物件通道): o 須為一般物件且 prompt、logFile 為字串, 否則回 ok: false(不派工、不寫檔; 原: 取 o.logFile 之原生 TypeError 被當成「派工例外」)
        if (!isPlain(o) || typeof o.prompt !== 'string' || typeof o.logFile !== 'string' || o.logFile === '') {
            return { ok: false, error: 'invalid opt: must be an object with a string prompt and a non-empty string logFile', agent: {} }
        }
        let cfg = agents[role]
        if (!cfg) {
            return { ok: false, error: `settings.agents.${role} 未設定`, agent: {} }
        }
        //紀錄檔於派工期間逐塊附寫 ⇒ 相對路徑以呼叫當下定案(規則 R-PKG-18)
        o = { ...o, logFile: fsGetAbsPath(o.logFile) }
        //混用(節點): o.slot 為非負整數 i 且 i < mix.length ⇒ mix[i] 排在鏈首; 未給、無效或超出者不用 mix(鏈與既有相同)
        let mix = Array.isArray(cfg.mix) ? cfg.mix : []
        let slot = Number.isSafeInteger(o.slot) && o.slot >= 0 ? o.slot : null
        let head = slot !== null && slot < mix.length ? [mix[slot]] : []
        let chain = [...head, cfg, ...(cfg.fallback || [])]
        let errs = []
        let headGated = false
        for (let [k, c] of chain.entries()) {
            //備援條目(與 mix 之條目)沿用該角色之逾時與用量門檻(條目自己有給者優先; 門檻非有限數者視同未給)
            let c2 = { ...c, timeoutMin: numOr(c.timeoutMin, 'timerMin', cfg.timeoutMin), quotaMaxPercent: numOr(c.quotaMaxPercent, 'num', cfg.quotaMaxPercent) }
            let info = infoOf(c2)
            let r
            try {
                fs.mkdirSync(path.dirname(o.logFile), { recursive: true })
                fs.appendFileSync(o.logFile, `\n===== ${new Date().toISOString()} dispatch ${role} ${entryLabelOf(info)} tag ${o.tag} =====\n`)
                let oe = { ...o, agentEnv: agentEnvOf(role) }
                r = await runOf(c2.kind)(c2, oe, role)
            }
            catch (err) {
                r = { ok: false, error: `派工例外: ${getErrorMessage(err)}` }
            }
            if (r.ok) {
                return { ...r, agent: info, tried: errs }
            }
            if (k === 0 && head.length && r.gated === true) {
                headGated = true
            }
            errs.push({ model: info.model, error: errTextOf(r.error, secrets), ...(r.quota === true ? { quota: true } : {}) })
        }
        //quota: 鏈上每一家皆因額度而未完成(任一家為其他原因之失敗者不標: 該次失敗另有成因, 照既有流程處理)
        let quota = errs.length > 0 && errs.every((e) => e.quota === true)
        //失敗時之 agent: 鏈首(未用 mix 者 = 主條目, 與既有相同); mix 之條目因用量守門而未派者不算, 取主條目
        let lead = head.length && !headGated ? head[0] : cfg
        return { ok: false, ...(quota ? { quota: true } : {}), error: errs.map((e) => `${e.model}: ${e.error}`).join(' | '), agent: lead.kind === 'claude' ? { kind: 'claude', model: lead.model, effort: lead.effort } : lead.kind === 'codex' || lead.kind === 'antigravity' ? infoOf(lead) : { kind: 'opencode', model: lead.id, variant: lead.variant }, tried: errs }
    }
}


//checkQuota, 起跑前之額度查詢(無人值守用; 規則 R-RUN-5、R-RUN-8): 各角色所用之訂閱其用量是否已達上限
//  checkQuota({ agents, skillsRoot, envFile, maxPercent = 95, probe = false, probeTimeoutMs = 60000, inject }) → { ok, why, retryAt, rows: [{ role, kind, model, windows: [{ label, percent, resetAt }], blocked, note, maxPercent, retryAt, limited }] }
//    claude  : 以 w-dispatch-ai 之 getQuotaClaude 讀本機登入態之用量(唯讀、不耗額度); 帶 scope 之視窗(某模型專屬)只在角色之 model 含該 scope 時計入
//    opencode-go: 以 opencodeGoUsage 查各金鑰(列出之視窗 = 派工所選那把: 未達門檻且未被限流者之中月額度較早重置者, 皆達門檻 ⇒ 第一把; 見 goDecisionOf、goPickOf〔排序為 w-dispatch-ai 之 orderGoKeys〕); 全部金鑰皆有任一視窗達上限或被限流才算擋下(有 fallback 者只記 note, 不擋 —— 派工時會自動改用 fallback; 但 probe 為 true 時見下)
//    門檻: 各角色之 quotaMaxPercent(agents.<role>.quotaMaxPercent)優先, 未設取 maxPercent(非有限數取 95); 與派工時之用量守門同一個值; 大於 100 = 不以用量守門
//    probe: true(起跑前之守門與連跑時之每輪檢查才給): 主模型之全部金鑰皆達門檻而設有 fallback 時, 實際試一次備援 ——
//      備援為免費池之條目(provider 非 opencode-go): 以極小之提示詞、probeTimeoutMs、系統暫存夾下新建之空夾試一次; 派工套件回 errorType 'quota' 即不可用; 其他失敗(逾時、斷線)不視為不可用(守門不是另一個會卡住起跑之故障點);
//      備援為同為訂閱之條目: 與主模型共用金鑰(同一金鑰變數)且其門檻不高於主模型者(或全部金鑰皆被限流者)⇒ 不可用; 金鑰變數不同或門檻較高者無從得知用量 ⇒ 視為可用; 其他種類(如 claude)或不在條目表者: 不探測、視為可用; 備援皆不可用 ⇒ 擋下(blocked)
//      未給 probe 者維持舊行為(有 fallback 即不擋; 輪末之用量快照與一般查詢不必耗一次探測)
//    retryAt: 被擋之角色達門檻之視窗全部重置之時刻(各角色取最晚; 多把金鑰取最早可用者; 任一查不到重置時刻 ⇒ null); 重置時刻之欄名為 resetsAt(派工套件之用量查詢; 舊名 resetAt 亦收)
//    codex / antigravity 之主條目: 以 getQuotaCodex / getQuotaAntigravity 查(唯讀、不耗額度; 適用之視窗同派工時之守門, 見 subWindowsOf); 達門檻 ⇒ 擋下(有 fallback 者只記 note、不擋、不探測)
//    mix(節點之混用)之各項: 另列一行(role = '<角色>.mix[i]'; 視窗依其 kind 查, 門檻 = 該項之 quotaMaxPercent, 未設取角色之門檻); 達門檻**不擋起跑**(blocked 恆為 false、retryAt 恆為 null),
//      只記 note「用量已達起跑門檻; 該節點改用主條目(不擋)」—— 派工時該項由用量守門略過而改走主條目;
//      同一次查詢內 codex、antigravity 之讀者(與主條目之列共用)與 mix 之 claude 項之讀者各只查一次(主條目為 claude 之列另查, 同改前)
//  查詢本身失敗(斷線、未登入)不擋(fail-open; 記 note): 守門是為了不白跑, 不是另一個會卡住排程之故障點
//  回傳內容不含金鑰、帳號與電子郵件
/**
 * 起跑前查詢各角色所用訂閱之額度(唯讀;查詢本身失敗不擋,僅記 note)
 *
 * 回傳內容不含金鑰、帳號與電子郵件。
 * 輸入之檢測(R-EV-54;回傳 Promise 者 ⇒ reject 固定訊息、先於任何查詢或探測):opt、agents 非一般物件、skillsRoot 非非空字串(給 inject.wda 者除外)、agents 之 kind、fallback 與 mix 不合(同 makeDispatch)、probe 給了而不是 true / false;
 * probeTimeoutMs 為計時值(§3.7):正數且不超過 2147483647,缺或無效者用預設 60000。
 * 載入之派工套件(含 inject.wda)缺 orderGoKeys、agyGroupsOf、splitKeys 任一函數(技能根之 w-dispatch-ai 舊於 1.0.145)⇒ reject w-dispatch-ai >= 1.0.145 is required (…)(固定訊息;先於讀金鑰檔與任何查詢,不轉為各列之 note)。
 * probe 為 true 時,主模型之全部金鑰皆達門檻而設有 fallback 者,會實際試一次備援(免費池之備援用盡即擋下);未給 probe 者不探測。
 * agents.node.mix 之各項另列一行(role 為 node.mix[i]),達門檻不擋起跑(只記 note)。
 *
 * @param {Object} opt 輸入設定物件
 * @param {Object} opt.agents 輸入各角色設定(同 makeDispatch;角色之 quotaMaxPercent 優先於 maxPercent)
 * @param {String} opt.skillsRoot 輸入 w-dispatch-ai 所在之技能根路徑
 * @param {String} [opt.envFile] 輸入金鑰環境檔路徑
 * @param {Number} [opt.maxPercent=95] 輸入用量上限百分比,任一視窗達此值即視為擋下,非有限數取預設,預設95
 * @param {Boolean} [opt.probe=false] 輸入是否於主模型達門檻而有 fallback 時實際探測備援,預設 false
 * @param {Number} [opt.probeTimeoutMs=60000] 輸入每次探測之逾時毫秒數,預設 60000
 * @param {Object} [opt.inject] 輸入測試用之替身:{ wda(派工套件之替身;須含 orderGoKeys、agyGroupsOf、splitKeys 三函數) }
 * @returns {Promise<Object>} 回傳 Promise,resolve 為 { ok, why, retryAt, rows },retryAt 為被擋之角色達門檻之視窗全部重置之時刻(查不到或未被擋為 null),rows 每列為 { role, kind, model, windows: [{ label, percent, resetAt }], blocked, note, maxPercent, retryAt, limited(主模型之全部金鑰皆達門檻時,是否有金鑰被限流) }
 * @example
 * let q = await checkQuota({ agents, skillsRoot: './skills', envFile: './.env' })
 * console.log(q.ok)
 */
let checkQuota = async (opt) => {
    //輸入之檢測(§5.1、K3、K5、§3.7; R-EV-54; 回傳 Promise 者 ⇒ reject 固定訊息, 先於任何查詢或探測): opt、agents 須為一般物件、skillsRoot 須為非空字串(給 inject.wda 者除外)、
    //  probe(是否實際派一次備援 = 耗用額度)給了須為 true / false(原: 以 `probe === true` 判 ⇒ 字串 'true'、數字 1 靜默被當成不探測, 與意圖相反); agents 之 kind 與 fallback 同 makeDispatch; maxPercent 無效者用預設(K3);
    //  probeTimeoutMs 為計時值(§3.7): 正數且不超過 2147483647, 無效者用預設 60000(原: 不驗 ⇒ NaN、負數使探測之計時器立即觸發)
    let o = objReq(opt, 'opt')
    let agents = objReq(o.agents, 'opt.agents')
    let inject = o.inject === undefined || o.inject === null ? {} : objReq(o.inject, 'opt.inject')
    let skillsRoot = inject.wda ? o.skillsRoot : strReq(o.skillsRoot, 'opt.skillsRoot')
    agentsCheck(agents)
    let probe = boolOpt(rdOf(o), 'probe', false)
    let probeTimeoutMs = numOr(o.probeTimeoutMs, 'timerMs', 60000)
    let { envFile, maxPercent = 95 } = o
    let wda = inject.wda || createRequire(import.meta.url)(path.join(fsGetAbsPath(skillsRoot), 'node_modules', 'w-dispatch-ai'))
    //派工套件之純函數須在, 否則 reject 固定訊息(先於讀金鑰檔與任何查詢; 不經下方每列之 fail-open; 見 wdaPureCheck)
    wdaPureCheck(wda)
    let env = envFile && fs.existsSync(envFile) ? wda.readEnvFile(envFile) : {}
    //keysOf, 同 makeDispatch(w-dispatch-ai 之 splitKeys)
    let keysOf = (name) => wda.splitKeys(env[name]).keys
    //row.note 之查詢失敗文字經 errTextOf(⑨): 與 makeDispatch 同一組秘密清單
    let secrets = secretsOfWda(wda, env)
    let norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '')
    let gateMax = numOr(maxPercent, 'num', 95)
    //probeFree, 以極小之提示詞試一次免費池之條目(短逾時); 回 true = 因額度而不可用(派工套件回 errorType 'quota'), 其他結果(成功、逾時、斷線、例外)皆 false
    //  工作路徑取系統暫存夾下新建之空夾(用畢即刪): 不載入專案之指引檔; 不直接用系統暫存夾 —— 其內檔案眾多, CLI 啟動時會掃描而變慢
    let probeFree = async (entry, c) => {
        let dir = null
        let r = null
        try {
            dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arsi-probe-'))
            r = await wda.dispatchOpencode(PROBE_PROMPT, { model: entry.model, extraArgs: c.variant ? ['--variant', c.variant] : (entry.extraArgs || []), useStoredAuth: false, cwd: dir, timeoutMs: probeTimeoutMs })
        }
        catch (err) {}
        try {
            if (dir) {
                fs.rmSync(dir, { recursive: true, force: true })
            }
        }
        catch (err) {}
        return isQuotaFail(r)
    }
    //subOnce, codex / antigravity 之讀者(本次查詢內每個 kind 只查一次; 永不拋, 失敗回 { ok: false })
    let subMemo = new Map()
    let subOnce = (kind) => {
        if (!subMemo.has(kind)) {
            subMemo.set(kind, subRead(wda, kind))
        }
        return subMemo.get(kind)
    }
    //claudeWindowsOf, claude 之視窗(帶 scope 者只在 model 含該 scope 時計入; 同下方主條目之取法); 查詢失敗回 null
    //  mix 之 claude 項之間共用同一次查詢(claudeMemo; 讀者拋錯者亦共用: 各項之列皆記查詢失敗); 主條目為 claude 之列另查(同改前)
    let claudeMemo = null
    let claudeWindowsOf = async (model) => {
        if (claudeMemo === null) {
            claudeMemo = Promise.resolve().then(() => wda.getQuotaClaude())
        }
        let q = await claudeMemo
        if (!q || q.ok !== true || !Array.isArray(q.windows)) {
            return null
        }
        return q.windows.filter((w) => !(w.scope && !norm(model).includes(norm(w.scope)))).map((w) => ({ label: w.label, percent: w.usedPercent, resetAt: w.resetAt || null }))
    }
    //mixUsageOf, mix 之一項之用量(只供列出; 不擋): { windows, hot, note }; 讀不到 ⇒ note 為查詢失敗(不擋)
    //  opencode-go: 各金鑰之視窗取派工所選那把(未達門檻且未被限流者之中月額度較早重置者; goDecisionOf、goPickOf; 皆達門檻 ⇒ 最後一把), 全部金鑰皆達門檻或被限流才算 hot(同派工時之守門); 免費池與不在條目表者無視窗
    let mixUsageOf = async (c, mxc) => {
        let windows = []
        if (c.kind === 'codex' || c.kind === 'antigravity') {
            let q = await subOnce(c.kind)
            if (!q.ok) {
                return { windows, hot: false, note: '用量查詢失敗(不擋)' }
            }
            windows = subWindowsOf(c.kind, c.model, q.windows, wda.agyGroupsOf)
        }
        else if (c.kind === 'claude') {
            let ws = await claudeWindowsOf(c.model)
            if (ws === null) {
                return { windows, hot: false, note: '用量查詢失敗(不擋)' }
            }
            windows = ws
        }
        else {
            let entry = wda.providers.find((p) => p.id === c.id)
            if (!(entry && entry.provider === 'opencode-go')) {
                return { windows, hot: false, note: null }
            }
            let keys = keysOf(entry.envVar || 'OPENCODE_GO_KEYS')
            if (keys.length === 0) {
                return { windows, hot: false, note: '未提供金鑰' }
            }
            //列出之視窗 = 派工所選那把之視窗(未達門檻且未被限流者之中月額度較早重置者; goDecisionOf、goPickOf; 原: 第一把未達門檻者); 皆達門檻 ⇒ 最後一把之視窗(同原)
            let decs = []
            let hots = []
            let wss = []
            for (let k of keys) {
                let u = await wda.opencodeGoUsage({ key: k })
                let ws = u && u.ok && u.usage ? Object.entries(u.usage).map(([label, w]) => ({ label, percent: w && typeof w.percent === 'number' ? w.percent : null, resetAt: (w && (w.resetsAt || w.resetAt)) || null })) : []
                let hot = ws.some((w) => typeof w.percent === 'number' && w.percent >= mxc) || !!(u && u.limited === true)
                windows = ws
                wss.push(ws)
                hots.push(hot)
                decs.push(hot ? null : goDecisionOf(u))
            }
            let pick = goPickOf(wda, decs, hots)
            return { windows: pick >= 0 ? wss[pick] : windows, hot: pick < 0, note: null }
        }
        return { windows, hot: windows.some((w) => typeof w.percent === 'number' && w.percent >= mxc), note: null }
    }
    let rows = []
    for (let role of Object.keys(agents || {})) {
        let cfg = agents[role]
        if (!cfg || typeof cfg !== 'object') {
            continue
        }
        //mx: 該角色之門檻(agents.<role>.quotaMaxPercent; 未設則取 maxPercent)—— 與派工時之用量守門同一個值
        let mx = numOr(cfg.quotaMaxPercent, 'num', gateMax)
        let row = { role, kind: cfg.kind, model: cfg.kind === 'claude' || cfg.kind === 'codex' || cfg.kind === 'antigravity' ? cfg.model : cfg.id, windows: [], blocked: false, note: null, maxPercent: mx, retryAt: null, limited: false }
        try {
            if (cfg.kind === 'codex' || cfg.kind === 'antigravity') {
                //codex / antigravity 之主條目: 達門檻 ⇒ 擋下; 有 fallback 者只記 note(派工時由用量守門略過而改用 fallback; 不探測)
                let q = await subOnce(cfg.kind)
                if (!q.ok) {
                    row.note = '用量查詢失敗(不擋)'
                }
                else {
                    row.windows = subWindowsOf(cfg.kind, cfg.model, q.windows, wda.agyGroupsOf)
                    let hot = row.windows.some((w) => typeof w.percent === 'number' && w.percent >= mx)
                    if (hot && Array.isArray(cfg.fallback) && cfg.fallback.length) {
                        row.note = '用量已達起跑門檻; 派工時改用 fallback(不擋)'
                    }
                    else if (hot) {
                        row.blocked = true
                        row.retryAt = retryOf(row.windows, mx)
                    }
                }
            }
            else if (cfg.kind === 'claude') {
                let q = await wda.getQuotaClaude()
                if (!q || q.ok !== true || !Array.isArray(q.windows)) {
                    row.note = '用量查詢失敗(不擋)'
                }
                else {
                    for (let w of q.windows) {
                        if (w.scope && !norm(cfg.model).includes(norm(w.scope))) {
                            continue
                        }
                        row.windows.push({ label: w.label, percent: w.usedPercent, resetAt: w.resetAt || null })
                    }
                    row.blocked = row.windows.some((w) => typeof w.percent === 'number' && w.percent >= mx)
                    if (row.blocked) {
                        row.retryAt = retryOf(row.windows, mx)
                    }
                }
            }
            else if (cfg.kind === 'opencode') {
                let entry = wda.providers.find((p) => p.id === cfg.id)
                if (entry && entry.provider === 'opencode-go') {
                    let keys = keysOf(entry.envVar || 'OPENCODE_GO_KEYS')
                    let hotAll = keys.length > 0
                    let keyRetries = []
                    let keyLimited = []
                    //派工所選之金鑰(未達門檻且未被限流者之中月額度較早重置者; goDecisionOf、goPickOf), 列出其視窗(原: 最後一把未達門檻者); 皆達門檻 ⇒ 第一把之視窗(同原)
                    let decs = []
                    let hots = []
                    let wss = []
                    for (let k of keys) {
                        let u = await wda.opencodeGoUsage({ key: k })
                        //重置時刻之欄名為 resetsAt(派工套件之用量查詢; 舊名 resetAt 亦收)
                        let ws = u && u.ok && u.usage ? Object.entries(u.usage).map(([label, w]) => ({ label, percent: w && typeof w.percent === 'number' ? w.percent : null, resetAt: (w && (w.resetsAt || w.resetAt)) || null })) : []
                        let lim = !!(u && u.limited === true)
                        let overMx = ws.some((w) => typeof w.percent === 'number' && w.percent >= mx)
                        let hot = overMx || lim
                        keyLimited.push(lim)
                        wss.push(ws)
                        hots.push(hot)
                        decs.push(hot ? null : goDecisionOf(u))
                        if (!hot) {
                            hotAll = false
                        }
                        else {
                            //此把金鑰可用之時刻: 達門檻之視窗全部重置, 且(被限流者)限流解除(派工套件之 nextResetAt); 任一查不到 ⇒ null
                            let parts = []
                            if (overMx) {
                                parts.push(retryOf(ws, mx))
                            }
                            if (lim) {
                                parts.push(typeof u.nextResetAt === 'string' ? u.nextResetAt : null)
                            }
                            keyRetries.push(pickAt(parts, true))
                        }
                        if (row.windows.length === 0 || !hot) {
                            row.windows = ws
                        }
                    }
                    //列出所選那把(月額度之重置最近者)之視窗(有可用之金鑰時蓋過上列之取法; 皆達門檻者不經此, 仍為第一把)
                    let pick = goPickOf(wda, decs, hots)
                    if (pick >= 0) {
                        row.windows = wss[pick]
                    }
                    if (keys.length === 0) {
                        row.note = '未提供金鑰'
                    }
                    else if (hotAll) {
                        row.limited = keyLimited.some(Boolean)
                        if (Array.isArray(cfg.fallback) && cfg.fallback.length) {
                            //備援是否可用(probe 為 true 時才實際探測): 免費池之條目以 probeFree 試一次, 因額度而不可用者略過;
                            //  同為 opencode-go 之條目: 與主模型共用金鑰(同一金鑰變數)且其門檻不高於主模型者(或全部金鑰皆被限流者)⇒ 用量同樣達門檻而不可用;
                            //    金鑰變數不同、或門檻較高者無從得知其用量 ⇒ 視為可用(派工時照其自己之門檻判定; 因額度而未完成者結果回 quota);
                            //  其他種類(如 claude)或不在條目表者不探測、視為可用
                            let avail = probe !== true
                            let why = []
                            for (let c of (probe === true ? cfg.fallback : [])) {
                                let e2 = c && c.kind === 'opencode' ? wda.providers.find((p) => p.id === c.id) : null
                                if (!e2) {
                                    avail = true
                                    break
                                }
                                if (e2.provider === 'opencode-go') {
                                    let sameKeys = (e2.envVar || 'OPENCODE_GO_KEYS') === (entry.envVar || 'OPENCODE_GO_KEYS')
                                    let mx2 = numOr(c.quotaMaxPercent, 'num', mx)
                                    if (sameKeys && (mx2 <= mx || keyLimited.every(Boolean))) {
                                        why.push('同為訂閱之條目, 共用已達門檻之用量')
                                        continue
                                    }
                                    avail = true
                                    break
                                }
                                if (await probeFree(e2, c)) {
                                    why.push('免費池之用量已用盡')
                                    continue
                                }
                                avail = true
                                break
                            }
                            if (avail) {
                                row.note = '用量已達起跑門檻; 派工時改用 fallback(不擋)'
                            }
                            else {
                                row.blocked = true
                                row.note = `備援亦因額度而不可用: ${why.join('、')}`
                            }
                        }
                        else {
                            row.blocked = true
                        }
                        //多把金鑰皆達門檻: 任一把重置即可用 ⇒ 取最早; 任一把查不到 ⇒ null
                        if (row.blocked) {
                            row.retryAt = pickAt(keyRetries, false)
                        }
                    }
                }
            }
        }
        catch (err) {
            row.note = `用量查詢失敗(不擋): ${errTextOf(getErrorMessage(err), secrets, { max: 120 })}`
        }
        rows.push(row)
        //mix 之各項(節點之混用): 另列一行, 不擋起跑(blocked 恆 false); 門檻 = 該項之 quotaMaxPercent, 未設取角色之門檻(同派工時)
        for (let [i, c] of (Array.isArray(cfg.mix) ? cfg.mix : []).entries()) {
            let mxc = numOr(c.quotaMaxPercent, 'num', mx)
            let mrow = { role: `${role}.mix[${i}]`, kind: c.kind, model: c.kind === 'claude' || c.kind === 'codex' || c.kind === 'antigravity' ? c.model : c.id, windows: [], blocked: false, note: null, maxPercent: mxc, retryAt: null, limited: false }
            try {
                let u = await mixUsageOf(c, mxc)
                mrow.windows = u.windows
                mrow.note = u.note !== null ? u.note : (u.hot ? '用量已達起跑門檻; 該節點改用主條目(不擋)' : null)
            }
            catch (err) {
                //讀者拋錯(含 claude、opencode-go 之查詢): 只記固定文字(不帶錯誤之原文; 不擋)
                mrow.note = '用量查詢失敗(不擋)'
            }
            rows.push(mrow)
        }
    }
    let bad = rows.filter((r) => r.blocked)
    //retryAt: 全部被擋之角色皆可用之時刻(各角色之最晚者); 任一角色查不到 ⇒ null —— 無人值守之排程與主控據以決定何時再試
    let retryAt = bad.length ? pickAt(bad.map((r) => r.retryAt), true) : null
    let hotOf = (r) => r.windows.filter((w) => typeof w.percent === 'number' && w.percent >= r.maxPercent)
    let why = bad.length ? `${bad.map((r) => `${r.role}(${r.model})之用量 ${hotOf(r).map((w) => `${w.label} ${w.percent}%`).join('、') || (r.limited ? '被限流' : '')} ≥ ${r.maxPercent}%${r.note ? `(${r.note})` : ''}`).join(';')}${retryAt ? `;達門檻之視窗於 ${retryAt} 全部重置` : ''}` : null
    return { ok: bad.length === 0, why, retryAt, rows }
}


export { makeDispatch, checkQuota, wdaMsgOf, errTextOf, makeErrText, codexFinalOf, subWindowsOf, nodeAgentDescOf, CODEX_READ_HINT }
export default makeDispatch
