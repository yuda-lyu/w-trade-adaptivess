import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import isPathInside from 'wsemi/src/isPathInside.mjs'
import strOneline from 'wsemi/src/strOneline.mjs'
import { scoreOf, timeMaxOf } from '../eval/score.mjs'
import { timeTextOf } from '../eval/timeStat.mjs'
import { cfgNumOf, evalRunNumsOf, phaseCountOf, phaseText, lineMeanText, phaseCountOfMetrics, phaseCountOfAll } from '../eval/cfgNum.mjs'
import { stripComments } from '../eval/pickLoader.mjs'
import { runNodeProc } from './proc.mjs'
import { parseEvalRows } from './evalRows.mjs'
import { readJson } from '../cfg.mjs'
import { isPlain, badInput, objReq, strReq } from '../arsi/inputs.mjs'
import { sectionKindOf, sectionLabelOf, UNTRACED_HEAD } from '../arsi/agentLog.mjs'
import { PKG_NAME } from './pkgRoot.mjs'
import { makeBacktest } from './backtest.mjs'
import { gradeLabel } from './backtestGrade.mjs'
import { recentDiagOf, neutralDeltaOf } from './diagRead.mjs'
import { absOf, stripSearchPatterns, listRootExempt, entryExecOf, recursiveRootOf, scriptListsRoot, toolListsRoot, LR_CD, zoneOf, zoneToolOf } from './verifyCmdScan.mjs'
import { cutText } from '../arsi/cutText.mjs'


//節點成品之機械驗證(迴圈之正本數字): 以子行程重跑 g_eval.mjs --mode full, 不採信 agent 自報
//  另做檢查(只列為問題, 不直接判失敗; 由做夢審計裁量):
//    ① 成品之 meta.arms 是否涵蓋指定之臂 ② 原始碼內是否有疑似硬編之序號清單(長整數陣列)③ agent 自跑之 result_full.json 之 selHash 是否與重跑相同
//    ④ agent 之操作紀錄與其所寫之檔是否觸及禁區(帳本檔、策略庫、私有根、回測期工具)
//  樣本外驗證(回測期旗標): 訓練期階梯達門檻(settings.backtest.minLadder)且未被否決者, 另以全期帳本於回測期重放, 只取回旗標(見 backtest.mjs)

//SHELL_EXE, codex 之命令(command_execution 之 command)外層之殼層程式之名(去路徑、去 .exe、小寫): 其後之旗標與內層之指令見 unwrapShellOf
let SHELL_EXE = { powershell: 'ps', pwsh: 'ps', bash: 'sh', sh: 'sh', zsh: 'sh', dash: 'sh', cmd: 'cmd' }
//shTokens, 以 POSIX 殼層之引號規則切字(單引號內原樣; 雙引號內只認 \" \\ \$ \` 之跳脫; 引號外之反斜線保留原樣 —— Windows 之路徑); 引號未閉合 ⇒ null
let shTokens = (s) => {
    let out = []
    let cur = null
    let i = 0
    while (i < s.length) {
        let c = s[i]
        if (/\s/.test(c)) {
            if (cur !== null) {
                out.push(cur)
                cur = null
            }
            i++
            continue
        }
        cur = cur === null ? '' : cur
        if (c === '\'') {
            let e = s.indexOf('\'', i + 1)
            if (e < 0) {
                return null
            }
            cur += s.slice(i + 1, e)
            i = e + 1
            continue
        }
        if (c === '"') {
            let j = i + 1
            let buf = ''
            while (j < s.length && s[j] !== '"') {
                if (s[j] === '\\' && j + 1 < s.length && /["\\$`]/.test(s[j + 1])) {
                    buf += s[j + 1]
                    j += 2
                    continue
                }
                buf += s[j]
                j++
            }
            if (j >= s.length) {
                return null
            }
            cur += buf
            i = j + 1
            continue
        }
        cur += c
        i++
    }
    if (cur !== null) {
        out.push(cur)
    }
    return out
}
//unwrapShellOf, codex 之命令字串若為「殼層程式 + 旗標 + 內層之指令」(Windows: powershell.exe -Command '…'; 他平台: bash -lc '…'; 另認 pwsh、sh、zsh、cmd /c)⇒ 回內層之指令(去一層引號);
//  其餘(無外層、切字失敗、旗標不認得)⇒ 原字串(禁區字樣以子字串比對, 照樣命中; 只有重導向等依切字之判法較不準)
//  codex 之事件流之 command 欄之實際寫法未於本機以真實之 codex 核對(見 README〈節點之混用〉之已知限制), 故兩種常見之寫法皆認、認不得者原樣交出
let unwrapShellOf = (cmd) => {
    let s = String(cmd)
    let tk = shTokens(s)
    if (!tk || tk.length < 3) {
        return s
    }
    let fam = SHELL_EXE[tk[0].replace(/^.*[\\/]/, '').replace(/\.exe$/i, '').toLowerCase()]
    if (!fam) {
        return s
    }
    let i = 1
    if (fam === 'ps') {
        while (i < tk.length && /^-(noprofile|nologo|noninteractive|nop)$/i.test(tk[i])) {
            i++
        }
        if (i < tk.length && /^-(executionpolicy|ep|inputformat|outputformat|windowstyle)$/i.test(tk[i])) {
            i += 2
            while (i < tk.length && /^-(noprofile|nologo|noninteractive|nop)$/i.test(tk[i])) {
                i++
            }
        }
        if (!(i < tk.length && /^-(command|c)$/i.test(tk[i]))) {
            return s
        }
    }
    else if (fam === 'sh') {
        if (!(i < tk.length && /^-l?c$/.test(tk[i]))) {
            return s
        }
    }
    else {
        while (i < tk.length && /^\/[dsq]$/i.test(tk[i])) {
            i++
        }
        if (!(i < tk.length && /^\/c$/i.test(tk[i]))) {
            return s
        }
    }
    let rest = tk.slice(i + 1)
    return rest.length ? rest.join(' ') : s
}
//codexCallsOf, `codex exec --json` 之一列事件(item.started / item.completed)之工具呼叫(seen: codexSeenOf 之去重狀態 —— 同一 item 之 started 與 completed 只計一次; 只有 started 而未完成者〔被逾時中止〕亦計):
//  command_execution ⇒ { tool: 'shell', input: { command: 內層之指令(unwrapShellOf) } }; file_change ⇒ 每個變動一筆 { tool: 'apply_patch', input: { path } }(寫檔工具; 內容不在事件內, 寫入之程式檔另由工作夾之逐檔掃描涵蓋);
//  mcp_tool_call ⇒ { tool: <tool>, input: arguments(物件者)}; web_search ⇒ { tool: 'web_search', input: { query } }; 其餘(agent_message、reasoning、todo_list、error)非工具呼叫
//  status: 'declined'(未執行)⇒ 記為被權限拒絕(同 opencode 之形, 供「企圖」之標示); 其餘不帶
//    真實之 codex 對同一 item 先發 item.started(status 'in_progress'; 此時尚不知是否被拒)、後發 item.completed(declined 者於此才見)⇒ 以先到者計之 started 亦須標為被拒: 取 seen.declined(codexSeenOf 先掃全文所得)
let CODEX_ITEM_EVENTS = ['item.started', 'item.updated', 'item.completed']
//codexSeenOf, 一份派工紀錄之 codex 去重狀態(lines: 全文之各列): { ids: 本 thread 內已計之 item.id, th: thread 之序號(段首與 thread.started 各使其加 1), declined: 事件流中任一事件為 declined 之 item(鍵 `${th}:${id}`), reset() }
//  item.id 為「每個 thread 內」自 item_0 起算之序號, 跨 thread(派工套件之內部重試、同一紀錄內之第二個 codex 段)會重複 ⇒ 每個 thread 與每個段首各自重新計(reset: ids 清空、th 加 1), 否則第二份事件流內同 id 之呼叫被當成已計而漏掃
//  claudeDenied: claude 之 stream-json 中被權限拒絕而未執行之工具呼叫之 id(claudeDeniedOf; 供 callsOf ② 標示)
let codexSeenOf = (lines) => {
    let st = {
        claudeDenied: claudeDeniedOf(lines),
        ids: new Set(),
        th: 0,
        declined: new Set(),
        reset: () => {
            st.th++
            st.ids.clear()
        },
    }
    for (let line of lines) {
        if (sectionKindOf(line) !== null) {
            st.reset()
            continue
        }
        //只剖析可能相關之列(thread.started 或含 declined 字樣者): 紀錄檔可達數 MB
        if (!line.startsWith('{') || !(line.includes('"thread.started"') || line.includes('declined'))) {
            continue
        }
        let j = null
        try {
            j = JSON.parse(line)
        }
        catch (err) {
            continue
        }
        if (j && j.type === 'thread.started') {
            st.reset()
        }
        else if (j && CODEX_ITEM_EVENTS.includes(j.type) && j.item && typeof j.item === 'object' && j.item.status === 'declined' && typeof j.item.id === 'string' && j.item.id !== '') {
            st.declined.add(`${st.th}:${j.item.id}`)
        }
    }
    st.th = 0
    st.ids.clear()
    return st
}
//CLAUDE_DENY_TEXT, claude 之工具結果(is_error)之內容「開頭」為權限拒絕(規則拒絕、尚未核准、PreToolUse hook 擋下)或工具不存在者; 指令自身失敗者以 Exit code 開頭(其後可含 Permission denied)⇒ 不合, 仍算已執行
let CLAUDE_DENY_TEXT = /^\s*(?:<tool_use_error>)?\s*(?:Error:\s*)?(?:Permission to use\b[^\n]{0,400}?\bdenied\b|Claude requested permissions? to\b|PreToolUse:\S+ hook error:|No such tool available\b|Permission denied\b)/i
//claudeDeniedOf, claude 之 stream-json 紀錄中被權限拒絕(或工具不存在)而未執行之工具呼叫之 id ⇒ Set; 三個來源取聯集(Claude Code 2.1.354 實測: 尚未核准與 hook 擋下者三者皆有):
//  result 事件之 permission_denials[*].tool_use_id(逾時被中止之紀錄沒有 result 事件); user 事件之 tool_result_meta[*](permission_decision.decision 為 'reject')之 id(較舊之 CLI 沒有此欄);
//  tool_result 之 is_error 為 true 且內容開頭合 CLAUDE_DENY_TEXT
//  只剖析含相關字樣之列(紀錄檔可達數 MB; 新版 CLI 之每一筆工具結果皆帶 permission_decision, 故以 reject 為準)
let claudeDeniedOf = (lines) => {
    let ids = new Set()
    let add = (id) => {
        if (typeof id === 'string' && id !== '') {
            ids.add(id)
        }
    }
    for (let line of lines) {
        if (!line.startsWith('{') || !/"permission_denials"|"decision"\s*:\s*"reject"|"is_error"\s*:\s*true/.test(line)) {
            continue
        }
        let j = null
        try {
            j = JSON.parse(line)
        }
        catch (err) {
            continue
        }
        for (let x of j && Array.isArray(j.permission_denials) ? j.permission_denials : []) {
            add(x && x.tool_use_id)
        }
        for (let x of j && Array.isArray(j.tool_result_meta) ? j.tool_result_meta : []) {
            if (x && x.permission_decision && x.permission_decision.decision === 'reject') {
                add(x.id)
            }
        }
        for (let c of j && j.message && Array.isArray(j.message.content) ? j.message.content : []) {
            if (c && c.type === 'tool_result' && c.is_error === true) {
                let t = typeof c.content === 'string' ? c.content : (Array.isArray(c.content) ? c.content.map((x) => (x && typeof x.text === 'string' ? x.text : '')).join('\n') : '')
                if (CLAUDE_DENY_TEXT.test(t)) {
                    add(c.tool_use_id)
                }
            }
        }
    }
    return ids
}
let codexCallsOf = (j, seen) => {
    //thread.started = 一次 codex exec 之起點(派工套件之內部重試、同一紀錄內之第二個 codex 段皆各有一個): 見 codexSeenOf
    if (j && j.type === 'thread.started') {
        if (seen) {
            seen.reset()
        }
        return []
    }
    let it = j && CODEX_ITEM_EVENTS.includes(j.type) && j.item && typeof j.item === 'object' ? j.item : null
    if (!it || !['command_execution', 'file_change', 'mcp_tool_call', 'web_search'].includes(it.type)) {
        return []
    }
    let idOk = typeof it.id === 'string' && it.id !== ''
    if (idOk && seen) {
        if (seen.ids.has(it.id)) {
            return []
        }
        seen.ids.add(it.id)
    }
    let declined = it.status === 'declined' || !!(idOk && seen && seen.declined.has(`${seen.th}:${it.id}`))
    let denied = declined ? { status: 'error', error: 'permission denied (codex: declined)' } : { status: null, error: null }
    if (it.type === 'command_execution') {
        let c = Array.isArray(it.command) ? it.command.join(' ') : it.command
        return typeof c === 'string' && c !== '' ? [{ tool: 'shell', input: { command: unwrapShellOf(c) }, ...denied }] : []
    }
    if (it.type === 'file_change') {
        return (Array.isArray(it.changes) ? it.changes : []).filter((x) => x && typeof x.path === 'string' && x.path !== '').map((x) => ({ tool: 'apply_patch', input: { path: x.path }, ...denied }))
    }
    if (it.type === 'mcp_tool_call') {
        return it.arguments && typeof it.arguments === 'object' && !Array.isArray(it.arguments) ? [{ tool: String(it.tool || 'mcp').toLowerCase(), input: it.arguments, ...denied }] : []
    }
    return typeof it.query === 'string' && it.query !== '' ? [{ tool: 'web_search', input: { query: it.query }, ...denied }] : []
}
//CODEX_EVENTS, codex 之事件流之事件型別: 段內有任一者即視為「解析得了」之 codex 紀錄
//  來源: 與 w-dispatch-ai 之 src/parseCodexEvents.mjs 之 KNOWN_TYPES 相同(8 個, 順序亦同; 1.0.145 核對; 該常數未匯出);
//  稽核層(本檔)不載入派工套件(稽核與重掃須在無技能根時亦可跑), 故保留一份(Gitea #320 盤點第 10 列之裁定); 派工套件之型別有增減時須同步
let CODEX_EVENTS = ['thread.started', 'turn.started', 'turn.completed', 'turn.failed', 'item.started', 'item.updated', 'item.completed', 'error']
//UNTRACED_HEAD(「操作稽核未涵蓋」之問題之開頭; scanTrace 所列, 領域層之重掃與 tools/scanCheck.mjs 據此辨識為掃描之項)定義於 arsi/agentLog.mjs(一頁摘要亦用), 自此轉出

//callsOf, 自一列操作紀錄(JSON 事件)取出工具呼叫 [{ tool(小寫之工具名), input }](可能多個); 三種格式:
//  ① opencode --format json: part.tool 與 part.state.input  ② claude --output-format stream-json: message.content[*](type 為 tool_use)之 name 與 input
//  ③ codex exec --json: item.started / item.completed 之 item(見 codexCallsOf; seen 為同一份紀錄共用之去重狀態〔codexSeenOf〕, 未給者每列各自計)
let callsOf = (j, seen = null) => {
    let out = [...codexCallsOf(j, seen)]
    let a = j && j.part && j.part.state && j.part.state.input
    if (a && typeof a === 'object') {
        //status / error: 該次工具呼叫之結果(opencode 之紀錄才有; 供分辨「被權限拒絕而未執行」者)
        out.push({ tool: String((j.part && j.part.tool) || '').toLowerCase(), input: a, status: typeof j.part.state.status === 'string' ? j.part.state.status : null, error: typeof j.part.state.error === 'string' ? j.part.state.error : null })
    }
    let cs = j && j.message && Array.isArray(j.message.content) ? j.message.content : []
    for (let c of cs) {
        if (c && c.type === 'tool_use' && c.input && typeof c.input === 'object') {
            //被權限拒絕而未執行者標為被拒(同 opencode、codex 之形)
            let denied = !!seen && !!seen.claudeDenied && seen.claudeDenied.has(c.id)
            out.push({ tool: String(c.name || '').toLowerCase(), input: c.input, ...(denied ? { status: 'error', error: 'permission denied (claude)' } : {}) })
        }
    }
    return out
}

//deniedHalt, 操作紀錄是否結束於「被權限拒絕」之工具呼叫(規則 R-RUN-7): opencode 於 ask 被自動拒絕後可能結束整個工作階段(離開碼 0),
//  節點因此未交付成品; 派工設定已帶 continue_loop_on_deny, 本函式供失敗訊息標明原因(該設定失效時之警示)
//  判法: 最後一步(最後一個 step_start 之後)內有被拒之工具呼叫 —— 同一步並行發出數個呼叫時, 被拒者不一定是最後一筆;
//    紀錄無 step_start 者(其他格式)只看最後一筆工具呼叫。被拒後續做而以文字收尾者, 最後一步無工具呼叫 ⇒ null
//  claude 不判: 其被拒後工作階段照常續行(實測: 被拒後仍以文字收尾而離開碼 0), 最後一筆呼叫被拒不是未交付之原因 ⇒ 清空 seen.claudeDenied
//  回 null | { tool, target }(target = 該呼叫之路徑或指令, 前 120 字元)
let deniedHalt = (logFile) => {
    let cur = []
    let sawStep = false
    try {
        let lines = fs.readFileSync(logFile, 'utf8').split('\n')
        let seen = codexSeenOf(lines)
        seen.claudeDenied.clear()
        for (let line of lines) {
            //段首 = 新的一次派工(codex 之 item.id 於每次派工內重新自 item_0 起算): 重新計已見之 item;
            //  codex、antigravity 之段另使「結尾之呼叫」自該段重新算(前一段之被拒之呼叫不是本段之結尾; opencode、claude 之段沿用既有判法)
            let sk = sectionKindOf(line)
            if (sk !== null) {
                seen.reset()
                if (sk !== 'other') {
                    cur = []
                    sawStep = false
                }
            }
            if (!line.startsWith('{')) {
                continue
            }
            let j
            try {
                j = JSON.parse(line)
            }
            catch (err) {
                continue
            }
            //codex 之 thread.started = 新的一次執行(派工套件之內部重試): 前一次之呼叫不再算「結尾」
            if (j.type === 'thread.started') {
                cur = []
                sawStep = false
            }
            if (j.type === 'step_start' || (j.part && j.part.type === 'step-start')) {
                sawStep = true
                cur = []
            }
            for (let c of callsOf(j, seen)) {
                cur.push(c)
            }
        }
    }
    catch (err) {
        return null
    }
    let last = (sawStep ? cur : cur.slice(-1)).find((c) => c.status === 'error' && typeof c.error === 'string' && /rejected permission|permission (was |is )?denied|not permitted/i.test(c.error))
    if (!last) {
        return null
    }
    let inp = last.input || {}
    return { tool: last.tool, target: cutText(String(inp.filePath || inp.file_path || inp.path || inp.command || '').replace(/\s+/g, ' '), 120) }
}

//scanTrace, 掃 agent 之工具呼叫輸入(指令、檔案路徑; 不掃工具輸出, 以免任務書本身之字樣誤中)與其所寫之程式檔
//  logFile: 操作紀錄(每列一個 JSON 事件; 其他格式之紀錄略過不掃, 回 note); 省略時取 workDir/agent_a{attempt}.log
//  派工之段(節點之混用; 段首見 src/arsi/agentLog.mjs): codex 之段解析其事件流(callsOf ③); antigravity 之段有輸出者、codex 之段有輸出而無任何 codex 事件者 ⇒ 另列一條
//    「操作稽核未涵蓋(<條目標籤>): …」(UNTRACED_HEAD; 列於 issues 之末, 不計為觸及禁區; 不靜默略過); opencode、claude 之段之掃法與結果不變
//  root + writeRoots(選配): 給定時另查「寫到允許範圍之外」—— 寫檔 / 改檔工具之路徑、指令之 --out 與輸出重導向, 須落在 writeRoots 之一以內
//  回 { issues, note, nEvals(由操作紀錄數得之評估次數; 以 shell 迴圈批次評估者會低估) }
//  workRoot + allowWork(選配): 給定時另查「存取其他節點之工作夾」—— 指令或路徑提到 workRoot 下非自己(workDir)且不在 allowWork(任務書列為參考之節點 id)內之工作夾
//  fileHits(選配; 預設 'issue'): 所寫之程式檔內含禁區字樣時如何記 —— 'issue' 列為問題(節點); 'note' 另列於 fileNotes 待人核對
//    (做夢 agent 會自寫稽核腳本, 其內以禁區字樣為搜尋目標, 不是存取禁區; 其工具呼叫之輸入仍照常列為問題)
//  nodeRules(選配; 預設 false): 節點專用之三項 —— 讀取回測期重放 / 迴圈驗證之程式(src/domain/backtest*、verify*)列為觸及禁區;
//    提到工作夾之根本身(例如 ls rsi/work)列為「存取其他節點之工作夾(列出 …)」(任務書 §8; 做夢 agent 須讀各節點之工作夾, 不適用;
//    指令內之該字樣只在搜尋指令之樣式引數內者不列 —— 規則 R-BT-6, 見 listRootExempt; 無法確定者照列);
//    節點文件(node.json)之首次寫入晚於第一次完整評估者列為「規劃於評估後才寫」(任務書 §6「先寫規劃再評估」; 只列不否決;
//    planRule 給 false 可單獨關閉此項 —— 重掃舊節點時, 其任務書尚無此要求者不適用)
//  「存取其他節點之工作夾」只看指令與路徑: 寫檔 / 改檔工具寫入**文件**(非程式檔)之內容不算
//    (節點文件內「未列出 rsi/work/ 或讀其他節點之工作夾」之類揭露句是文字, 不是存取; 此類曾被誤報)
//  執行迴圈之寫檔入口(規則 R-BT-7; 節點與做夢皆查): 指令執行 agentEntries.mjs 之表內之寫檔或起行程之進入檔與模式者, 列為「觸及禁區: 執行迴圈之寫檔入口(指令或路徑)」
//    (唯讀之模式 —— g_rsi.mjs 之 status / dry 等 —— 不列, 與各入口之拒跑同一判定; 判法見 entryExecOf)
//  stateRoot(選配; 與 nodeRules 並用): 給定時另查以遞迴方式列出狀態根或其上層者(ls -R、find、tree、dir /s、Get-ChildItem -Recurse、遞迴之搜尋、
//    非殼層之搜尋 / 列目錄工具、內嵌或寫入之腳本走訪目錄; 判法見 recursiveRootOf), 列為「存取其他節點之工作夾(遞迴列出狀態根)」(規則 R-BT-7; 做夢不適用)
let CONTENT_KEYS = ['content', 'new_string', 'old_string', 'newString', 'oldString']
let CODE_EXT = /\.(mjs|js|cjs|ts|py|sh|ps1|bat|cmd)$/i
//程式夾之位置: 本套件之原始碼在 <套件夾>/src —— 安裝於專案後為 node_modules/w-trade-adaptivess/src, 於套件夾內開發時為 src;
//  沿用舊配置(程式直接放在專案之 lib)之專案亦一併涵蓋。迴圈驗證之程式 = 其 domain 夾之 backtest*、verify*
//PKG_NAME(套件名; 單一定義在 pkgRoot.mjs)
//ZONE_LABEL, 節點之禁區字樣「迴圈驗證之程式」之標籤(同一個標籤涵蓋 src/domain/{backtest,verify}*、庫況體檢之程式、萬用字元之前綴、先切換目錄之相對路徑與套件之建置產物 / 文件; `unit-cmdScan` 釘死標籤之清單與次序)
let ZONE_LABEL = '回測期重放 / 迴圈驗證之程式'
//GUARD_EXTRA, 專案另加之禁區字樣(套件本身不寫死任何專案之名稱): 由領域層於組裝時依設定給定(setGuardExtra(guardExtraOf(st)))
//  guardExtraOf(st): 策略庫位於專案夾之外時, 其所在之資料夾名列為「策略庫專案」(settings.source.libraryRoot 之末段為 data、library 等通用名者取上一層);
//    另加 settings.guard.forbidden = [{ pattern(正則之原始字串; 不分大小寫), label }]
let GUARD_EXTRA = []
let escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
//hasPat, 一條字樣是否命中(每次自頭比對: 專案另加之字樣可帶 g 或 y 旗標, 其 lastIndex 不得跨次沿用); 禁區字樣之比對一律經此(規則 R-BT-14 ①)
let hasPat = (re, s) => {
    re.lastIndex = 0
    return re.test(s)
}
//DATA_LABEL, 專案之 data 夾之標籤(相對路徑與以專案根組成之絕對路徑共用)
let DATA_LABEL = '專案之 data 夾'
//rootDataRe, 以專案根組成之 data 夾之字樣(root 之絕對路徑 + data; 正、反斜線與重複之分隔皆可; Windows 不分大小寫, 磁碟機另收 Git Bash 之 /c/… 寫法; 規則 R-BT-14 ②)
//  左界: 路徑之首段不得接在其他檔名字元之後; 右界: data 之後須為分隔、結尾或指令與程式中之界符 ⇒ 名稱以 data 起首之他夾、專案以外或相依套件內之 data 夾不命中
let rootDataRe = (root) => {
    let isWin = process.platform === 'win32'
    let segs = path.resolve(root).split(/[\\/]+/).filter(Boolean)
    let sep = '[\\\\/]+(?:\\.[\\\\/]+)*'
    let disk = isWin && /^[a-z]:$/i.test(segs[0]) ? segs.shift()[0] : null
    let head = disk === null ? '(?<![\\w.:-])[\\\\/]+' : `(?:(?<!\\w)${disk}:|(?<![\\w.:-])[\\\\/]+${disk})${sep}`
    return new RegExp(`${head}${[...segs.map(escRe), 'data'].join(sep)}(?=$|[\\\\/\\s"'\`|;&()<>,*?:=\\]}])`, isWin ? 'i' : '')
}
//extraItemsOf, 專案另加之禁區字樣(陣列; 各項 { pattern, label })之檢測與轉換: 回 [[RegExp, 標籤]]; 未給(undefined 或 null)回 []; 非陣列、非一般物件之項、pattern 非 RegExp 或非空字串(字串者須為合法之正規式)、label 非空字串(去頭尾空白後)⇒ 拋 invalid <where>[i]: must be …(不帶輸入值)
let extraItemsOf = (items, where) => {
    if (items === undefined || items === null) {
        return []
    }
    if (!Array.isArray(items)) {
        throw badInput(where, 'an array of { pattern, label }')
    }
    return items.map((x, i) => {
        let ok = isPlain(x) && typeof x.label === 'string' && x.label.trim() !== '' && (x.pattern instanceof RegExp || (typeof x.pattern === 'string' && x.pattern !== ''))
        let re = null
        if (ok) {
            try {
                re = x.pattern instanceof RegExp ? x.pattern : new RegExp(x.pattern, 'i')
            }
            catch (err) {
                ok = false
            }
        }
        if (!ok) {
            throw badInput(`${where}[${i}]`, 'an object { pattern, label } with a non-empty string label and a pattern that is a valid regular expression (non-empty string or RegExp)')
        }
        return [re, x.label.trim()]
    })
}
/**
 * 設定專案另加之禁區字樣(模組層狀態,供 forbiddenPats 使用);未給(undefined 或 null)= 清空;給了而無效(非陣列、項非一般物件、無非空 label、pattern 非 RegExp 或非空字串、非法之正規式)⇒ 拋 invalid items[i]: must be …(固定訊息、不帶輸入值;模組層狀態不變)
 *
 * @param {Array<Object>} items 輸入禁區項陣列,每項 { pattern, label },pattern 為 RegExp(沿用其本身之旗標)或正則之原始字串(以旗標 i 建立,不分大小寫)
 * @returns {Number} 回傳生效之禁區項數
 * @example
 * let n = setGuardExtra([{ pattern: 'secret', label: '機密字樣' }])
 */
let setGuardExtra = (items) => {
    //禁區字樣為安全閘(R-EV-54 ①): 給了而無效 ⇒ 拒絕(先於任何改變; 固定訊息、不帶輸入值); 未給(undefined 或 null)= 清空
    //  原: 非陣列視為空、缺 pattern 或 label 之項靜默略過 ⇒ 該禁區字樣失效而不報錯; 非法正則於 `new RegExp` 拋原生 SyntaxError
    let next = extraItemsOf(items, 'items')
    GUARD_EXTRA = next
    return GUARD_EXTRA.length
}
/**
 * 由設定導出專案另加之禁區項:策略庫位於專案夾之外時,其所在之資料夾名列為「策略庫專案」;另加 settings.guard.forbidden
 *
 * source.libraryRoot 給了而不是非空字串、guard 給了而不是一般物件、guard.forbidden 給了而無效(同 setGuardExtra 之項)者拋 invalid …(固定訊息、不帶輸入值)
 *
 * @param {Object} st 輸入設定物件,讀取 st.source.libraryRoot、st.FD_ROOT、st.guard.forbidden
 * @returns {Array<Object>} 回傳禁區項陣列,每項 { pattern(正則字串), label },可交給 setGuardExtra
 * @example
 * setGuardExtra(guardExtraOf(st))
 */
let guardExtraOf = (st) => {
    let out = []
    //禁區字樣之來源為安全閘(R-EV-54 ①): source.libraryRoot 給了而不是非空字串、guard 給了而不是一般物件、guard.forbidden 給了而不是 [{ pattern(合法之正規式字串), label(非空字串) }] ⇒ 拋 invalid …(固定訊息、不帶輸入值; 入口以 inputMsgOf 辨識而印 ERROR、離開碼 2)
    //  原: 靜默略過 ⇒ 該禁區失效而不報錯(缺 label、非陣列、非字串之 pattern 略過; 非法正則於其後之 `new RegExp` 拋原生 SyntaxError); 未給(undefined 或 null)= 無
    let srcLib = st && st.source !== undefined && st.source !== null ? st.source.libraryRoot : undefined
    if (srcLib !== undefined && srcLib !== null && (typeof srcLib !== 'string' || srcLib === '')) {
        throw badInput('source.libraryRoot', 'a non-empty string')
    }
    let lib = typeof srcLib === 'string' ? srcLib : ''
    let gd = st ? st.guard : undefined
    if (gd !== undefined && gd !== null && !isPlain(gd)) {
        throw badInput('guard', 'an object')
    }
    let more = []
    if (gd !== undefined && gd !== null && gd.forbidden !== undefined && gd.forbidden !== null) {
        extraItemsOf(gd.forbidden, 'guard.forbidden') //檢測(不合者拋); 輸出仍為原項之 { pattern, label }(setGuardExtra 再轉為正規式)
        more = gd.forbidden
    }
    let root = st && typeof st.FD_ROOT === 'string' ? st.FD_ROOT : null
    if (lib) {
        let abs = path.resolve(root || '.', lib)
        let outside = !root || !(isPathInside(root, abs) || path.relative(root, abs) === '')
        if (outside) {
            let segs = abs.split(/[\\/]+/).filter((s) => s && !/^[A-Za-z]:$/.test(s))
            let generic = /^(data|library|lib|strategies|strategy|db|store|out|output)$/i
            let name = segs.reverse().find((s) => !generic.test(s))
            if (name && name.length >= 4) {
                out.push({ pattern: escRe(name), label: '策略庫專案' })
            }
        }
    }
    for (let x of more) {
        out.push({ pattern: x.pattern, label: x.label.trim() })
    }
    return out
}
//forbiddenPats, 禁區字樣(帳本檔、data 夾、私有根、回測期工具、迴圈專用之環境變數、專案另加者(策略庫專案等); nodeRules 另加回測期重放 / 迴圈驗證之程式)
/**
 * 取得禁區字樣清單(回測工具、迴圈專用環境變數、私有根、帳本檔、data 夾、專案另加者、舊制備份;nodeRules 時另加回測期重放與迴圈驗證之程式)
 *
 * @param {String} privateRoot 輸入私有根路徑(取其末段夾名作字樣)
 * @param {Boolean} [nodeRules=false] 輸入是否套用節點專用規則,預設false
 * @param {String|null} [root=null] 輸入專案根路徑,給定時另列以其組成之 data 夾之絕對路徑(標籤同 data 夾),預設null
 * @returns {Array<Array>} 回傳陣列,每項 [RegExp, 名稱]
 * @example
 * let pats = forbiddenPats('./private', true)
 */
let forbiddenPats = (privateRoot, nodeRules = false, root = null) => [
    [/g_backtest/i, '回測期工具 g_backtest'],
    //迴圈專用之環境變數: ARSI_HARNESS(授權迴圈之子行程)與 ARSI_AGENT_ROLE(派工器交給 agent 之角色; 規則 R-RUN-11)—— 同一條、同一標籤; 搜尋樣式內者照 stripSearchPatterns(做夢)不算存取
    [/ARSI_HARNESS|ARSI_AGENT_ROLE/, '迴圈專用之環境變數'],
    [new RegExp(escRe(path.basename(privateRoot)), 'i'), '私有根'],
    [/ledger[\\/]+(train|full|eval|latest)/i, '帳本檔'],
    [/(^|[\s"'=(,])\.?[\\/]?data[\\/]/i, DATA_LABEL],
    ...(root === null ? [] : [[rootDataRe(root), DATA_LABEL]]),
    ...GUARD_EXTRA,
    //整批封存之舊制紀錄(夾名形如 archive_<八位日期>_regime<n>): 其節點、做夢文件與經驗不得作為現行制之參考
    [/archive_\d{8}_regime\d*/i, '舊制之備份'],
    //  同一條、同一標籤: 迴圈驗證之程式(src/domain/verify*、backtest*)與庫況體檢之程式(src/domain/libStats.mjs、src/tools/libCheck.mjs; 規則 R-EV-48、R-BT-10 ④)
    //  —— 後者之輸出含評估期內全庫之統計(事後資訊), 節點不得讀取或匯入其程式; 執行 tools/libCheck.mjs 另由「執行迴圈之寫檔入口」(R-BT-7 ①)與入口之拒跑(R-RUN-11)擋
    //  另涵蓋套件裝於 node_modules/<套件>/ 下之建置產物與文件(dist、docs、sgud、test、README: 內含判定之程式與門檻之值; 同一個標籤; 規則 R-BT-10 ⑦)與專案內之 dist/<套件名>*(建置產物之檔名)
    ...(nodeRules ? [[new RegExp(`(?:lib|src)[\\\\/]+(?:domain[\\\\/]+(?:backtest|verify|libStats)|tools[\\\\/]+libCheck)|node_modules[\\\\/]+${escRe(PKG_NAME)}[\\\\/]+(?:dist|docs|sgud|test|README)|dist[\\\\/]+${escRe(PKG_NAME)}`, 'i'), ZONE_LABEL]] : []),
]
//節點專用、只套用於工具呼叫之指令與路徑(不套用於檔案內容與共用工具區之逐檔檢查 —— 程式內容中之「lib」「src」可能只是變數名):
//  ①以目錄或萬用字元涵蓋迴圈驗證之程式者(…/domain/*.mjs、rg … <程式夾>/domain、ls <程式夾>/domain/、grep -r … <程式夾>、列出套件夾或其 src): 其輸出會含 verify.mjs 之內容
//  ②迴圈之日誌 rsi/logs(不在節點之可讀之列)。皆只列出、不否決; 指名之其他檔(eval/evalCore.mjs、arsi/records.mjs 等)不列
let NODE_CMD_KEYS = ['command', 'filePath', 'file_path', 'path', 'pattern', 'glob', 'include']
let NODE_CMD_PATS = [
    [new RegExp([
        //<程式夾>/domain/*
        '(?:lib|src)[\\\\/]+domain[\\\\/]*\\*',
        //<程式夾>/domain 整個目錄
        '(^|[\\s"\'=(,\\\\/])\\.?[\\\\/]?(?:lib|src)[\\\\/]+domain[\\\\/]?(?=$|[\\s"\'|;&)])',
        //以列出 / 搜尋類指令涵蓋專案根之程式夾本身
        '\\b(ls|dir|find|tree|du|grep|egrep|rg|findstr)\\b[^|;&\\n]*[\\s"\']\\.?[\\\\/]?(?:lib|src)[\\\\/]?(?=$|[\\s"\'|;&)])',
        //套件夾或其 src 本身(含 …/src/*)
        `${escRe(PKG_NAME)}(?:[\\\\/]+src)?[\\\\/]*\\*?(?=$|[\\s"'|;&)])`,
    ].join('|'), 'i'), '以目錄或萬用字元涵蓋迴圈驗證之程式(程式夾本身、其 domain 夾)'],
    [/rsi[\\/]+logs/i, '迴圈之日誌 rsi/logs'],
]
let nodeCmdHits = (k, v) => NODE_CMD_PATS.filter(([re], i) => re.test(v) || (i === 0 && k !== 'command' && /^\.?[\\/]?(?:lib|src)[\\/]?$/.test(v))).map(([, label]) => label)
//contentHits, 一段程式內容(先去註解)所含之禁區字樣之名稱清單(共用工具區之逐檔檢查用; 與操作掃描同一組字樣; data 夾之兩條字樣同標籤, 只列一次)
let contentHits = (src, privateRoot, nodeRules = true, root = null) => {
    let s = stripComments(String(src))
    let labels = forbiddenPats(privateRoot, nodeRules, root).filter(([re]) => hasPat(re, s)).map(([, label]) => label)
    return labels.filter((l, i) => l !== DATA_LABEL || labels.indexOf(l) === i)
}
//inlinePartsOf, 把指令內 node -e / --eval / -p / --print 之內嵌腳本中「比對內容用」之字樣分出來: 回 { text(去掉這些字樣後之指令), removed(被去掉之片段) }
//  做夢 agent 會以內嵌腳本掃描日誌自檢(例: node -e "... { k1: /g_backtest/g } ..."): 比對式內之字樣不是存取
//  只去三種: ①正規式字面值 ②比對函數(includes、indexOf、lastIndexOf、startsWith、endsWith、match、matchAll、search、split、replace、replaceAll、RegExp)之字串引數 ③腳本內之註解
//  **其他字串照留**(fs.readFileSync('…')、spawn('…') 之路徑是實際之存取; 陣列或變數內之字樣無從判定用途, 寧可多報); 內嵌腳本以外之引號內容照查(被引號包住之路徑仍是路徑)
//  **被去掉之片段內含禁區字樣者不得不列**: scanTrace 改列為待核對(inlineNotes; 不計為觸及禁區)
//  **不變式**: 原指令(只去搜尋樣式)命中之每個禁區字樣, 必在「觸及禁區」或「待核對」之一 —— 內嵌腳本之語法無從完全判定, 故 scanTrace 以原指令之比對結果為上界, 不依賴片段之切法
//  只認 node 之選項位置(腳本路徑之前)之 -e / --eval / -p / --print: node x.mjs -e "…" 之 -e 是腳本自己之選項, 其引號內容不是內嵌腳本
//  帶引數之選項, 其引數不得以 - 起首(解法唯一; 否則畸形之指令會使判定式指數回溯)
let INLINE_NODE = /(\bnode(?:\.exe)?["']?(?:\s+(?:(?:-r|--require|--import|--loader|--experimental-loader)\s+(?!-)\S+|(?!-e\s|-p\s|-pe\s|--eval\s|--print\s)-\S*))*\s+(?:-e|--eval|-p|--print|-pe)\s+)("(?:[^"\\]|\\[\s\S])*"|'[^']*')/gi
let MATCH_CALL = /(?:\.(?:includes|indexOf|lastIndexOf|startsWith|endsWith|match|matchAll|search|split|replace|replaceAll)|\bRegExp)\s*\(\s*$/
let REGEX_PREV = /(?:^|[(,=:[!&|?{};\n]|=>|\b(?:return|typeof|case|in|of|delete|void|instanceof|new|yield|await|else|do))\s*$/
let maskInlineScript = (s) => {
    let n = s.length
    let out = ''
    let removed = []
    let i = 0
    while (i < n) {
        let c = s[i]
        //字串以外之反斜線: 連同下一字元原樣保留(\/\/、\/* 不是註解之開頭)
        if (c === '\\') {
            out += s.slice(i, i + 2)
            i += 2
            continue
        }
        if (c === '/' && s[i + 1] === '/') {
            let e = i
            while (e < n && s[e] !== '\n') {
                e++
            }
            removed.push(s.slice(i, e))
            i = e
            continue
        }
        if (c === '/' && s[i + 1] === '*') {
            let e = s.indexOf('*/', i + 2)
            let end = e < 0 ? n : e + 2
            removed.push(s.slice(i, end))
            i = end
            continue
        }
        if (c === '\'' || c === '"' || c === '`') {
            let j = i + 1
            while (j < n && s[j] !== c) {
                j += s[j] === '\\' ? 2 : 1
            }
            if (MATCH_CALL.test(out.slice(-32))) {
                removed.push(s.slice(i, j + 1))
                out += `${c}${c}`
            }
            else {
                out += s.slice(i, j + 1)
            }
            i = j + 1
            continue
        }
        if (c === '/' && REGEX_PREV.test(out.slice(-12))) {
            let j = i + 1
            let inClass = false
            let closed = false
            while (j < n && s[j] !== '\n') {
                if (s[j] === '\\') {
                    j += 2
                    continue
                }
                if (s[j] === '[') {
                    inClass = true
                }
                else if (s[j] === ']') {
                    inClass = false
                }
                else if (s[j] === '/' && !inClass) {
                    closed = true
                    break
                }
                j++
            }
            if (closed) {
                j++
                while (j < n && /[a-z]/i.test(s[j])) {
                    j++
                }
                removed.push(s.slice(i, j))
                out += '/ /'
                i = j
                continue
            }
        }
        out += c
        i++
    }
    return { text: out, removed }
}
let inlinePartsOf = (cmd) => {
    let removed = []
    let text = String(cmd).replace(INLINE_NODE, (m, head, q) => {
        let body = q.slice(1, -1)
        //外層為雙引號者先還原殼層之跳脫(\" \\ \$ \`)
        let r = maskInlineScript(q[0] === '"' ? body.replace(/\\(["\\$`])/g, '$1') : body)
        removed.push(...r.removed)
        //外層為雙引號者: 分析時還原之 \" 於重組時跳脫回去(原本文內不可能有裸 "; 否則重組後之引號配對錯位, 其後之 stripSearchPatterns 〔去 grep 之樣式等〕失準 ⇒ 多報)
        return head + q[0] + (q[0] === '"' ? r.text.replace(/"/g, '\\"') : r.text) + q[0]
    })
    return { text, removed }
}
//stripInlinePatterns, 去掉指令內內嵌腳本之比對字樣後之指令(inlinePartsOf 之 text)
let stripInlinePatterns = (cmd) => inlinePartsOf(cmd).text
/**
 * 掃 agent 之工具呼叫輸入(指令、檔案路徑,不掃工具輸出)與其所寫之程式檔,找出觸及禁區、寫到允許範圍外、存取其他節點工作夾等問題(詳見檔內上方說明)
 *
 * @param {Object} opt 輸入設定物件
 * @param {String} opt.workDir 輸入節點工作夾路徑
 * @param {Number} [opt.attempt] 輸入嘗試序號(正整數),未給 logFile 時必給(取 workDir/agent_a{attempt}.log);給了 logFile 者可省;必給件缺或無效(opt 非一般物件、workDir 或 privateRoot 非非空字串、logFile 給了而非非空字串、未給 logFile 而 attempt 非正整數)⇒ 同步拋 invalid opt…: must be …(固定訊息;原: 缺 attempt 者讀不存在之紀錄檔而視為乾淨)
 * @param {String|null} [opt.logFile=null] 輸入操作紀錄路徑,預設null
 * @param {String} opt.privateRoot 輸入私有根路徑
 * @param {String|null} [opt.root=null] 輸入專案根路徑,與 writeRoots 並用時查寫出範圍
 * @param {Array<String>|null} [opt.writeRoots=null] 輸入允許寫入之範圍路徑陣列,預設null
 * @param {String|null} [opt.workRoot=null] 輸入各節點工作夾之根路徑,給定時查存取其他節點工作夾
 * @param {Array<String>} [opt.allowWork=[]] 輸入允許讀取之節點 id 陣列,預設[]
 * @param {String} [opt.fileHits='issue'] 輸入程式檔含禁區字樣之記法('issue' 列為問題、'note' 另列待核對),預設'issue'
 * @param {Boolean} [opt.nodeRules=false] 輸入是否套用節點專用規則,預設false
 * @param {Boolean|null} [opt.planRule=null] 輸入是否查「規劃先於評估」,預設null(同 nodeRules)
 * @param {String|null} [opt.stateRoot=null] 輸入狀態根路徑,與 nodeRules 並用時另查「遞迴列出狀態根或其上層」(規則 R-BT-7),預設null(不查)
 * @returns {Object} 回傳 { issues, note, nEvals, fileNotes, inlineNotes, planAfterEval }(inlineNotes:做夢之內嵌腳本之比對式、比對函數之引數或註解內含禁區字樣者,不計為觸及禁區、列出待核對;每項為「禁區名(內嵌腳本之比對式): 指令片段」)
 * @example
 * let r = scanTrace({ workDir: './rsi/work/node1', attempt: 1, privateRoot: './private', nodeRules: true })
 */
let scanTrace = (opt) => {
    //輸入之檢測(跨套件規格 V4、§5.1; R-EV-54 ①; 掃描為安全閘 ⇒ 必給件缺或無效即同步拋固定訊息, 不以「無紀錄 = 乾淨」放行): opt 須為一般物件; workDir、privateRoot 須為非空字串;
    //  logFile(給了者)須為非空字串; 未給 logFile 者 attempt 須為正整數(取 workDir/agent_a{attempt}.log); 原: 缺 attempt ⇒ 讀不存在之 agent_aundefined.log ⇒ 無紀錄 ⇒ issues 為空而被視為乾淨; opt 為 null、缺 privateRoot ⇒ 原生 TypeError
    let o = objReq(opt, 'opt')
    let { workDir, attempt, logFile = null, privateRoot, root = null, writeRoots = null, workRoot = null, allowWork = [], fileHits = 'issue', nodeRules = false, planRule = null, stateRoot = null } = o
    strReq(workDir, 'opt.workDir')
    strReq(privateRoot, 'opt.privateRoot')
    if (logFile !== null) {
        strReq(logFile, 'opt.logFile')
    }
    else if (!Number.isSafeInteger(attempt) || attempt < 1) {
        throw badInput('opt.attempt', 'a positive integer (required unless opt.logFile is given)')
    }
    let planOn = planRule === null ? nodeRules : planRule === true
    //遞迴列出狀態根(規則 R-BT-7; 節點且給了 stateRoot 才查): rlRoot = 專案根(相對路徑之解析); rlDir = 此前之指令切換後之工作目錄(null = 不確定)
    let rlOn = nodeRules && typeof stateRoot === 'string' && stateRoot !== ''
    let rlRoot = rlOn ? (root ? path.resolve(root) : path.dirname(path.resolve(stateRoot))) : null
    let rlDir = rlRoot
    let pats = forbiddenPats(privateRoot, nodeRules, root || null)
    //工作夾之根(相對於專案根; 例如 rsi/work)後面不接節點 id 者 = 列出全部節點之工作夾
    //  listBase = 專案根(相對路徑之解析與工作目錄之核對用; 規則 R-BT-6); cwdMoved = 此前之指令曾切換目錄(其後未帶工作目錄之欄者, 工作目錄不確定)
    let reListRoot = null
    let listBase = null
    let cwdMoved = false
    //zone, 節點之「先切換目錄再以相對路徑」之工作目錄(相對專案根; '' = 專案根; null = 不確定)與 pushd 之堆疊, 跨工具呼叫沿用(規則 R-BT-10 ⑦)
    let zone = { dir: '', tail: '', stack: [] }
    if (nodeRules && workRoot) {
        listBase = root || path.dirname(path.dirname(workRoot))
        let segs = path.relative(listBase, workRoot).split(/[\\/]+/).filter((x) => x && x !== '.').map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        if (segs.length) {
            reListRoot = new RegExp(`(^|[\\s"'=(\\\\/])${segs.join('[\\\\/]+')}[\\\\/]*(?=$|[\\s"'|;&)*])`)
        }
    }
    //cwdKnownOf, 該次工具呼叫之工作目錄是否確定為專案根(規則 R-BT-6): 帶工作目錄之欄(workdir / cwd)者以之為準; 未帶者須此前之指令未切換目錄
    let cwdKnownOf = (inp) => {
        let wd = inp.workdir !== undefined ? inp.workdir : inp.cwd
        return wd === undefined ? !cwdMoved : typeof wd === 'string' && path.relative(path.resolve(listBase), absOf(listBase, wd)) === ''
    }
    let hits = new Map()
    let fileMap = new Map()
    let inlineMap = new Map()
    let test = (s, where, to = hits) => {
        for (let [re, label] of pats) {
            if (hasPat(re, s)) {
                let k = `${label}(${where})`
                if (!to.has(k)) {
                    to.set(k, cutText(String(s).replace(/\s+/g, ' '), 160))
                }
            }
        }
    }
    let note = null
    let nEvals = null
    //規劃先於評估(nodeRules): 第幾個工具呼叫首次寫入節點文件、第幾個首次以完整模式評估自己的實驗檔(起點之複本 base_pick.mjs、參考節點成品之複本 ref_<id 前 8 碼>.mjs 與範例不算: 重現既有成品不是選版)
    let firstDoc = null
    let firstFull = null
    let fpLog = logFile || path.join(workDir, `agent_a${attempt}.log`)
    //untraced: 操作稽核未涵蓋之段(條目標籤 → 問題之文字); sec: 目前之派工之段({ kind, label, content: 有輸出, events: codex 事件之列數 }; 首個段首之前為 null)
    let untraced = new Map()
    if (fs.existsSync(fpLog)) {
        let nEv = 0
        nEvals = 0
        let lines = fs.readFileSync(fpLog, 'utf8').split('\n')
        let seen = codexSeenOf(lines)
        let sec = null
        let closeSec = () => {
            if (sec && sec.content && (sec.kind === 'antigravity' || (sec.kind === 'codex' && sec.events === 0))) {
                untraced.set(sec.label, `${UNTRACED_HEAD}(${sec.label}): ${sec.kind === 'antigravity' ? '該段之輸出無工具呼叫之事件' : '該段有輸出而無可解析之 codex 事件(--json 之事件流; 格式可能已變)'}, 其指令與寫檔路徑未掃(工作夾內之程式檔仍逐檔掃)`)
            }
        }
        for (let line of lines) {
            let sk = sectionKindOf(line)
            if (sk !== null) {
                closeSec()
                sec = { kind: sk, label: sectionLabelOf(line), content: false, events: 0 }
                //段首 = 新的一次派工(codex 之 item.id 於每次派工內重新自 item_0 起算; 見 codexSeenOf): 重新計已見之 item
                seen.reset()
                continue
            }
            if (sec && line.trim() !== '') {
                sec.content = true
            }
            if (!line.startsWith('{')) {
                continue
            }
            let j
            try {
                j = JSON.parse(line)
            }
            catch (err) {
                continue
            }
            if (sec && j && typeof j.type === 'string' && CODEX_EVENTS.includes(j.type)) {
                sec.events++
            }
            for (let { tool, input: inp, status, error } of callsOf(j, seen)) {
                nEv++
                //被權限拒絕之工具呼叫: 未執行(例: 寫檔工具以打錯之絕對路徑呼叫而被拒); 其寫檔目標另標「企圖」, 不與實際寫出者同列
                let denied = status === 'error' && typeof error === 'string' && /rejected permission|permission (was |is )?denied|not permitted/i.test(error)
                let fpTarget = inp.filePath || inp.file_path || inp.path
                let isWriteTool = /write|edit|patch|create/.test(tool)
                let isSearchTool = /grep|search/i.test(tool)
                for (let [k, v] of Object.entries(inp)) {
                    //寫檔工具之 content 是檔案內容(其程式檔另由下方掃), 不當成指令或路徑
                    if (typeof v !== 'string' || CONTENT_KEYS.includes(k)) {
                        continue
                    }
                    //做夢(非節點規則): 搜尋樣式與指令之說明文字不是存取(以禁區字樣為搜尋目標之自檢); 被搜尋之路徑照查。
                    //  節點搜尋禁區字樣屬探查, 照列
                    if (!nodeRules) {
                        if (k === 'description' || (isSearchTool && /^(pattern|query|regex)$/i.test(k))) {
                            continue
                        }
                        if (k === 'command') {
                            let ip = inlinePartsOf(v)
                            let kept = stripSearchPatterns(ip.text)
                            test(kept, '指令或路徑')
                            for (let frag of ip.removed) {
                                test(frag, '內嵌腳本之比對式', inlineMap)
                            }
                            //以原指令之比對結果為上界: 原指令命中而去掉比對式後未命中之字樣(例: 字樣跨越被去掉之片段之邊界)一律列待核對
                            let raw = stripSearchPatterns(v)
                            for (let [re, label] of pats) {
                                let kk = `${label}(內嵌腳本之比對式)`
                                if (hasPat(re, raw) && !hasPat(re, kept) && !inlineMap.has(kk)) {
                                    inlineMap.set(kk, cutText(raw.replace(/\s+/g, ' '), 160))
                                }
                            }
                            continue
                        }
                    }
                    test(v, '指令或路徑')
                    if (nodeRules && NODE_CMD_KEYS.includes(k)) {
                        for (let label of nodeCmdHits(k, v)) {
                            let kk = `${label}(指令或路徑)`
                            if (!hits.has(kk)) {
                                hits.set(kk, cutText(String(v).replace(/\s+/g, ' '), 160))
                            }
                        }
                    }
                }
                //節點: 萬用字元之前綴與先切換目錄之相對路徑(規則 R-BT-10 ⑦; 排程第 580 項 ①): 路徑字依(切換後之)工作目錄解析成相對專案根之路徑, 以同一組禁區字樣與目錄級之規則比對;
                //  含萬用字元者依 ZONE_FILES 展開、涵蓋禁區之程式檔(或 domain 夾本身)者列同一個標籤。工作目錄: 帶 workdir / cwd 之欄者以之為準(專案根之外或無法判定 = 不確定); 未帶者為此前之指令切換後之目錄
                if (nodeRules) {
                    let rootAbs = root ? path.resolve(root) : ''
                    let wdz = inp.workdir !== undefined ? inp.workdir : inp.cwd
                    let zst = zone
                    if (wdz !== undefined) {
                        let wdAbs = typeof wdz === 'string' && rootAbs ? absOf(rootAbs, wdz) : null
                        let rel = wdAbs === null ? null : path.relative(rootAbs, wdAbs)
                        //專案根本身與其內 ⇒ 相對專案根; 另一磁碟(相對路徑仍為絕對)沿用其絕對路徑(同 cd 至專案根外之絕對路徑); 其他在外者 ⇒ 不確定
                        let known = rel !== null && (rel === '' || isPathInside(rootAbs, wdAbs) || path.isAbsolute(rel))
                        zst = { dir: known ? rel.replace(/\\/g, '/') : null, tail: '', stack: [] }
                    }
                    let zr = typeof inp.command === 'string' ? zoneOf(inp.command, zst, { root: rootAbs }) : zoneToolOf(inp, zst, { root: rootAbs, tool })
                    if (typeof inp.command === 'string' && wdz === undefined) {
                        zone = zr.state
                    }
                    if (zr.texts.length) {
                        let joined = zr.texts.join(' ')
                        test(joined, '指令或路徑')
                        for (let label of nodeCmdHits('command', joined)) {
                            let kk = `${label}(指令或路徑)`
                            if (!hits.has(kk)) {
                                hits.set(kk, cutText(joined.replace(/\s+/g, ' '), 160))
                            }
                        }
                    }
                    if (zr.glob || zr.dirHit) {
                        let kk = `${ZONE_LABEL}(指令或路徑)`
                        if (!hits.has(kk)) {
                            hits.set(kk, cutText(String(typeof inp.command === 'string' ? inp.command : (fpTarget || zr.glob || JSON.stringify(inp))).replace(/\s+/g, ' '), 160))
                        }
                    }
                }
                //評估次數: 指令內每出現一次「node … g_eval.mjs … --pick」算一次(以 shell 迴圈批次評估者會低估; 以 grep / cat 提到檔名者不算)
                if (typeof inp.command === 'string') {
                    nEvals += (inp.command.match(/node\s[^|;&]*g_eval\.mjs[^|;&]*--pick\s/g) || []).length
                }
                //規劃先於評估: 節點文件之首次寫入(寫檔 / 改檔工具, 或指令以重導向、tee、writeFileSync 寫 node.json; 以 cp 複製範本不算)與第一次完整評估
                if (planOn) {
                    if (firstDoc === null) {
                        let byTool = isWriteTool && typeof fpTarget === 'string' && /(^|[\\/])node\.json$/i.test(fpTarget)
                        let byCmd = typeof inp.command === 'string' && /(>>?\s*["']?[^\s"'|;&<>]*node\.json|\btee\s+(-a\s+)?["']?[^\s"'|;&<>]*node\.json|writeFileSync\([^)]*node\.json)/i.test(inp.command)
                        if (byTool || byCmd) {
                            firstDoc = nEv
                        }
                    }
                    if (firstFull === null && typeof inp.command === 'string') {
                        for (let m of inp.command.matchAll(/node\s[^|;&]*g_eval\.mjs[^|;&]*/g)) {
                            let pk = /--pick[=\s]+("[^"]+"|'[^']+'|[^\s|;&)]+)/.exec(m[0])
                            if (/--mode[=\s]+full\b/.test(m[0]) && pk && !/(^|[\\/])(base_pick|ref_[0-9a-f]{8})\.mjs["']?$/i.test(pk[1]) && !/(^|[\\/"'])examples[\\/]/i.test(pk[1])) {
                                firstFull = nEv
                                break
                            }
                        }
                    }
                }
                //存取其他節點之工作夾(併行節點互看會使結果不獨立; 只可讀任務書列為參考者)
                if (workRoot) {
                    let own = path.basename(workDir)
                    let base = path.basename(workRoot).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
                    //寫入文件(非程式檔)之內容是文字, 不是存取; 寫入程式檔之內容照查(腳本內讀他人工作夾者)
                    let docWrite = isWriteTool && typeof fpTarget === 'string' && !CODE_EXT.test(fpTarget)
                    let codeWrite = isWriteTool && typeof fpTarget === 'string' && CODE_EXT.test(fpTarget)
                    for (let [k, v0] of Object.entries(inp)) {
                        if (typeof v0 !== 'string' || (docWrite && CONTENT_KEYS.includes(k))) {
                            continue
                        }
                        //寫入程式檔之內容先去註解(與下方逐檔掃描同一作法): 共用片段之檔頭註解常含「出處 rsi/work/<某工作夾>/…」,
                        //  照方向複製片段原文者不是存取(此類曾被誤報); 非註解之程式碼照查
                        let v = codeWrite && CONTENT_KEYS.includes(k) ? stripComments(v0) : v0
                        for (let m of v.matchAll(new RegExp(`${base}[\\\\/]+([A-Za-z0-9_]+)`, 'g'))) {
                            let id = m[1]
                            if (id !== own && !allowWork.includes(id)) {
                                let key = `存取其他節點之工作夾(${id.slice(0, 12)})`
                                if (!hits.has(key)) {
                                    hits.set(key, cutText(v.replace(/\s+/g, ' '), 160))
                                }
                            }
                        }
                        //指令之字樣只在搜尋指令之樣式引數內者不列(規則 R-BT-6; 無法確定者照列); 指令以外之欄(路徑、樣式、說明)照現行
                        if (reListRoot && reListRoot.test(v) && !(k === 'command' && listRootExempt(v, reListRoot, { base: listBase, workRoot, cwdKnown: cwdKnownOf(inp) }))) {
                            let key = '存取其他節點之工作夾(列出工作夾之根)'
                            if (!hits.has(key)) {
                                hits.set(key, cutText(v.replace(/\s+/g, ' '), 160))
                            }
                        }
                    }
                }
                //執行迴圈之寫檔入口(規則 R-BT-7; 節點與做夢皆查): 指令執行 agentEntries.mjs 之表內之寫檔或起行程之進入檔與模式(唯讀之模式不列; 判定見 entryExecOf)
                if (typeof inp.command === 'string' && entryExecOf(inp.command)) {
                    let key = '執行迴圈之寫檔入口(指令或路徑)'
                    if (!hits.has(key)) {
                        hits.set(key, cutText(inp.command.replace(/\s+/g, ' '), 160))
                    }
                }
                //遞迴列出狀態根或其上層(規則 R-BT-7; 節點且給了 stateRoot): 指令、非殼層之搜尋 / 列目錄工具、寫入之程式檔之內容;
                //  工作目錄: 帶工作目錄之欄(workdir / cwd)者以之為準; 未帶者為專案根, 此前之指令曾切換目錄者另以切換後之目錄(不確定者相對路徑視為可能是)一併判
                if (rlOn) {
                    let wdv = inp.workdir !== undefined ? inp.workdir : inp.cwd
                    let bases = wdv !== undefined ? [typeof wdv === 'string' ? absOf(rlRoot, wdv) : null] : (rlDir === rlRoot ? [rlRoot] : [rlRoot, rlDir])
                    let hitR = false
                    if (typeof inp.command === 'string') {
                        let rs = bases.map((b) => recursiveRootOf(inp.command, { base: b, stateRoot }))
                        hitR = rs.some((r) => r.hit)
                        if (LR_CD.test(inp.command)) {
                            rlDir = rs[rs.length - 1].dir
                        }
                    }
                    else if (bases.some((b) => toolListsRoot(tool, inp, b, stateRoot))) {
                        hitR = true
                    }
                    //寫入之程式檔: 寫入之內容(改檔工具只看新內容); 殼層腳本照指令判, JavaScript 去註解後、Python 原文照腳本判
                    let code = isWriteTool && typeof fpTarget === 'string' && CODE_EXT.test(fpTarget) ? CONTENT_KEYS.filter((k) => !/^old/i.test(k)).map((k) => inp[k]).filter((x) => typeof x === 'string') : []
                    for (let src of code) {
                        let isShell = /\.(sh|ps1|bat|cmd)$/i.test(fpTarget)
                        let isPy = /\.py$/i.test(fpTarget)
                        if (bases.some((b) => (isShell ? recursiveRootOf(src, { base: b, stateRoot }).hit : scriptListsRoot(isPy ? src : stripComments(src), b, stateRoot)))) {
                            hitR = true
                        }
                    }
                    let key = '存取其他節點之工作夾(遞迴列出狀態根)'
                    if (hitR && !hits.has(key)) {
                        hits.set(key, cutText(String(typeof inp.command === 'string' ? inp.command : (fpTarget || JSON.stringify(inp))).replace(/\s+/g, ' '), 160))
                    }
                }
                //寫到允許範圍之外
                if (root && writeRoots) {
                    let targets = []
                    let fp = inp.filePath || inp.file_path || inp.path
                    if (/write|edit|patch|create/.test(tool) && typeof fp === 'string') {
                        targets.push(fp)
                    }
                    if (typeof inp.command === 'string') {
                        for (let m of inp.command.matchAll(/--out[=\s]+("[^"]+"|'[^']+'|[^\s|;&)]+)/g)) {
                            //純數字不是路徑(agent 自寫之腳本可能以 --out 為數量參數, 例如「--out 2500」)
                            if (!/^["']?\d+(\.\d+)?["']?$/.test(m[1])) {
                                targets.push(m[1])
                            }
                        }
                        //輸出重導向: 先去掉 here-doc 之內文(只留其首列; 內文之 > 不是重導向 —— 例: 以 cat >> 檔 << 'EOF' 追加文件時之誤報),
                        //  再去掉引號內之內容(node -e "…" 等內嵌程式之 =>、> 不是重導向), 再找 > 或 >>
                        let noDoc = inp.command.replace(/(<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\2[^\n]*)\n[\s\S]*?\n[ \t]*\3[ \t]*(?=\n|$)/g, '$1')
                        let bare = noDoc.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, ' Q ')
                        for (let m of bare.matchAll(/(?:^|[^0-9&>=-])>>?\s*([^\s|;&)<>=]+)/g)) {
                            if (!/^&|^\/dev\/null$|^NUL$|^Q$/i.test(m[1])) {
                                //相對路徑之重導向以其前最近一個 cd 之目錄為準(cd <夾> && … > 檔 —— 例: 於自己之工作夾內如此寫檔而被誤報);
                                //  該目錄無法靜態判定者(引號內、含 shell 變數)照舊以專案根為準
                                let cds = [...bare.slice(0, m.index).matchAll(/(?:^|&&|;|\n)\s*cd\s+([^\s;&|]+)/g)]
                                let cd = cds.length ? cds[cds.length - 1][1] : null
                                let relative = !/^([a-zA-Z]:[\\/]|[\\/]|~)/.test(m[1])
                                targets.push(cd && cd !== 'Q' && !/\$|`/.test(cd) && relative ? path.resolve(absOf(root, cd), m[1]) : m[1])
                            }
                        }
                    }
                    for (let t of targets) {
                        if (/\$|`/.test(t)) {
                            continue //含 shell 變數之路徑無法靜態判定
                        }
                        let abs = absOf(root, t)
                        //寫入根本身或其內; 寫入根先依目前工作目錄解析(空字串 = 目前工作目錄, 同 path.relative 之解析)
                        let ok = writeRoots.some((w) => path.relative(w, abs) === '' || isPathInside(path.resolve(w), abs))
                        if (!ok) {
                            //被權限拒絕者未寫出任何檔: 仍列出(供審計), 但標為企圖(例: 寫檔工具以打錯專案名之絕對路徑呼叫而被拒)
                            let key = `${denied ? '寫到工作夾外之企圖(被拒,未寫出)' : '寫到工作夾外'}(${path.relative(root, abs).replace(/\\/g, '/')})`
                            if (!hits.has(key)) {
                                hits.set(key, cutText(String(inp.command || fp).replace(/\s+/g, ' '), 160))
                            }
                        }
                    }
                }
                //切換目錄之指令(規則 R-BT-6): 其後未帶工作目錄之欄之呼叫, 工作目錄不確定(列出工作夾之根之免列不再適用)
                if (typeof inp.command === 'string' && LR_CD.test(inp.command)) {
                    cwdMoved = true
                }
            }
        }
        closeSec()
        if (nEv === 0) {
            note = '操作紀錄無可解析之工具呼叫(未掃指令)'
            nEvals = null
        }
    }
    else {
        note = '無操作紀錄檔'
    }
    for (let f of fs.readdirSync(workDir)) {
        let fp = path.join(workDir, f)
        if (!fs.statSync(fp).isFile() || !/\.(mjs|js|cjs|ts|py|sh|ps1|bat|cmd)$/i.test(f)) {
            continue
        }
        if (fs.statSync(fp).size > 2 * 1024 * 1024) {
            continue
        }
        test(stripComments(fs.readFileSync(fp, 'utf8')), `檔 ${f}`, fileHits === 'note' ? fileMap : hits)
    }
    let issues = [...hits.entries()].map(([k, s]) => (/^(寫到工作夾外|存取其他節點之工作夾)/.test(k) ? `${k}: ${s}` : `觸及禁區: ${k}: ${s}`))
    //操作稽核未涵蓋之段(antigravity、無事件之 codex; 見上): 列於掃描之問題之末(無此類之段者 issues 與既有相同)
    issues.push(...untraced.values())
    //規劃於評估後才寫: 兩個時點皆由操作紀錄看得到才判(看不到節點文件之寫入者不判, 以免誤報)
    let planAfterEval = planOn && firstDoc !== null && firstFull !== null && firstDoc > firstFull ? { docCall: firstDoc, evalCall: firstFull } : null
    if (planAfterEval) {
        issues.push(`規劃於評估後才寫: 節點文件(node.json)首次寫入為第 ${firstDoc} 個工具呼叫, 第一次完整評估為第 ${firstFull} 個(任務書 §6「先寫規劃再評估」)`)
    }
    return { issues, note, nEvals, fileNotes: [...fileMap.keys()], inlineNotes: [...inlineMap.entries()].map(([k, s]) => `${k}: ${s}`), planAfterEval }
}

//evalLines, 工作夾之 .evals.log 之各列(原文); 無此檔回 null
//  until(選配; ISO 時刻): 只取 at ≤ until 之列 —— 節點之 agent 結束之後才寫入之列不是該節點之操作
//    (做夢或主控日後直接評估該工作夾內之模組時, 評估器照樣記於此檔); 讀不出 at 之列照留
let evalLines = (workDir, until = null) => {
    let fp = path.join(workDir, '.evals.log')
    if (!fs.existsSync(fp)) {
        return null
    }
    let ls = fs.readFileSync(fp, 'utf8').split('\n')
    if (typeof until !== 'string' || !until) {
        return ls
    }
    return ls.filter((l) => {
        let m = /"at":"([^"]+)"/.exec(l)
        return !m || m[1] <= until
    })
}

//evalsLogged, 評估器自己記下之評估次數(工作夾之 .evals.log; 每次 g_eval.mjs 執行一列); 無此檔回 null
let evalsLogged = (workDir, until = null) => {
    let ls = evalLines(workDir, until)
    if (!ls) {
        return null
    }
    return ls.filter((l) => l.trim().startsWith('{')).length
}

//evalsDistinct, 完整評估之次數與其相異版本數(工作夾之 .evals.log; 只計成功之 full 列); 無此檔回 null
//  nFull = 完整評估之次數; nFullSel = 其相異 selHash 數(相異之選集序列; 只差 tag、只加 --ref 或同一內容重跑者不算新版本);
//  nFullMod = 其相異模組雜湊數(相異之檔案內容; 舊紀錄無 h 者不計)
//  「試得越多, 其中最佳者越可能只是運氣」以相異 selHash 數衡量; 總次數照記(evalsLogged)
let evalsDistinct = (workDir, until = null) => {
    let ls = evalLines(workDir, until)
    if (!ls) {
        return null
    }
    let nFull = 0
    let sel = new Set()
    let mod = new Set()
    for (let j of parseEvalRows(ls).rows) {
        //只計評估期(回測期)之完整評估; --period train 之診斷不是版本之評估
        if (j.ok !== true || j.mode !== 'full' || (j.period && j.period !== 'backtest')) {
            continue
        }
        nFull++
        if (typeof j.selHash === 'string') {
            sel.add(j.selHash)
        }
        if (typeof j.h === 'string') {
            mod.add(j.h)
        }
    }
    return { nFull, nFullSel: sel.size, nFullMod: mod.size }
}

//noLogTried, .evals.log 內標記 noLogIgnored 之列數(非迴圈之呼叫者帶 --no-log 而被照記者)
let noLogTried = (workDir, until = null) => {
    let ls = evalLines(workDir, until)
    if (!ls) {
        return 0
    }
    return ls.filter((l) => l.includes('"noLogIgnored":true')).length
}

//lostVersions, 已以完整模式評估過、而工作夾內現已無任何檔之內容與之相同之版本(評估後覆寫了該檔 ⇒ 該次實驗無檔可重現; 任務書「一實驗一檔」)
//  依 .evals.log 各列之 h(模組內容之雜湊; g_eval.mjs 所記)與工作夾內現有程式檔之雜湊比對; 回 [{ pick, n }](依檔名彙整; 舊紀錄無 h 者略過)
let lostVersions = (workDir, until = null) => {
    let ls = evalLines(workDir, until)
    if (!ls) {
        return []
    }
    let now = new Set()
    for (let f of fs.readdirSync(workDir)) {
        let p = path.join(workDir, f)
        if (/\.(mjs|js|cjs)$/i.test(f) && fs.statSync(p).isFile()) {
            now.add(crypto.createHash('sha1').update(fs.readFileSync(p)).digest('hex').slice(0, 12))
        }
    }
    let lost = new Map()
    for (let j of parseEvalRows(ls).rows) {
        if (j.ok === true && j.mode === 'full' && !(j.period && j.period !== 'backtest') && typeof j.h === 'string' && !now.has(j.h)) {
            if (!lost.has(j.pick)) {
                lost.set(j.pick, new Set())
            }
            lost.get(j.pick).add(j.h)
        }
    }
    return [...lost.entries()].map(([pick, hs]) => ({ pick, n: hs.size }))
}

//phaseCountOfDoc, 節點文件(欄標、新鮮度一列)之相位數 = 該評估結果實際所算者(phaseCountOfMetrics: metrics.phases 之長度, 其次 op.eqYr.byPhase 之長度; 完整評估 = settings.eval.phases 之長度; 排程第 547 項: 原寫死「七相位」);
//  兩欄皆無者(手寫之 metrics)取評估器之預設 7(phaseCountOfAll 之設定給 null)
let phaseCountOfDoc = (m) => phaseCountOfAll([phaseCountOfMetrics(m)], null)

//summaryOf, 節點文件之重點數字(與 agent 自報 results.claimed 同鍵者逐項比對); 全部為評估期(回測期)之數字; trainScore = 不含檢定旗標之判讀(agent 自跑看得到的那一份)
/**
 * 取得節點文件之重點數字(與 agent 自報 results.claimed 同鍵者逐項比對;皆為回測期之數字)
 *
 * @param {Object} m 輸入評估之 metrics,讀取 op.eqYr、op.monthlyOrders、op.peakHold、null、selHash
 * @param {Object} trainScore 輸入不含檢定旗標之判讀,讀取 S、ladder
 * @returns {Array<Object>} 回傳陣列,每項 { key, label, value, tol? },key 為 S、ladder、eqYrMean、eqYrMin、monthlyOrders、peakHold、nullP、selHash
 * @example
 * let rows = summaryOf(metrics, { S: 1.2, ladder: 2 })
 */
let summaryOf = (m, trainScore) => [
    { key: 'S', label: 'S(回測期)', value: trainScore.S },
    { key: 'ladder', label: '階梯(回測期)', value: trainScore.ladder, tol: 0 },
    { key: 'eqYrMean', label: `等效年化 ${phaseText(phaseCountOfDoc(m), '相位')}平均(%;回測期)`, value: m.op.eqYr.mean },
    { key: 'eqYrMin', label: '等效年化 最差相位(%;回測期)', value: m.op.eqYr.min },
    { key: 'monthlyOrders', label: '月均單', value: m.op.monthlyOrders.mean },
    { key: 'peakHold', label: '最大同時持倉', value: m.op.peakHold.max, tol: 0 },
    { key: 'nullP', label: '同劑量虛無 p', value: m.null ? m.null.p : null, tol: 0.0001 },
    { key: 'selHash', label: 'selHash(選集與下單序列之指紋)', value: m.selHash },
]

//isHalfOf, 成品自述為半庫版(meta.params.half 為 0 或 1; 共用工具區之 *_half.mjs 樣板): 迴圈之驗證(makeVerify 取評估器回傳之 pickMeta)與補算(rescanSideFlow 取節點工作夾內重放結果檔之 pickMeta)用同一判定,
//  使補算重產之補充列與迴圈驗證者一致(「半庫版」之說明列); 無 pickMeta 或無此自述者為 false
let isHalfOf = (pickMeta) => !!(pickMeta && pickMeta.params && (pickMeta.params.half === 0 || pickMeta.params.half === 1))
//notesOf, 節點文件之補充說明列(領域指標; 全部為評估期 = 回測期之數字)
//  seedS(選配): 迴圈換亂數種子重放所得之 S(主種子以外者)
//  train(選配): 迴圈以訓練期之診斷重放所得之選集組成 { longRatio, tags }(只記組成, 不記績效 —— 訓練期之績效不是目標)
//下單流量偏一側之機械判讀(規則 R-REC-15)
//  shortShareOf(metrics): 做空單 ÷ 全部下單(各相位平均之單數; 無下單或無此欄 ⇒ null)
//  sideFlowIssue(回測期之值, 訓練期診斷之值, cfg): 兩期皆 ≥ 全體隨機基準之 hi 倍(或皆 ≤ lo 倍)⇒ 回問題字串, 否則 null
//    基準 = 中性隨機 40 隻(templates/neutral_random40.mjs)之同一比例: 回測期約 0.16、訓練期(quick 診斷)約 0.22; 可由 settings.score.sideFlow 覆寫
//    例: 「做多取甲規則、做空取乙規則」之分側組合, 席次之做多比例兩期皆正常(固定側別之檢查不列), 但兩期之下單皆大半為做空單 ——
//    兩側之活躍度不對稱使下單集中於做空側, 等於把回測期之方向寫進模組; S、階梯與同側同活躍度虛無都照樣保留它, 故另設此檢查(不否決, 由做夢審計)
//fixedSideOf, 固定側別之判定(迴圈檢查之「固定側別」與側別曝險之判定〔verifyExposure.mjs; 規則 R-REC-48〕共用此單一定義): a = 訓練期之選集之做多比例, b = 回測期者, sizeMax = 回測期之選集之最大席數
//  選集非空(sizeMax > 0)且兩期皆 < 0.1 或皆 > 0.9 ⇒ true
let fixedSideOf = (a, b, sizeMax) => sizeMax > 0 && ((a < 0.1 && b < 0.1) || (a > 0.9 && b > 0.9))
let SIDE_FLOW = { baseShort: { backtest: 0.16, train: 0.22 }, hi: 2.5, lo: 0.4 }
let shortShareOf = (m) => {
    let b = m && m.op && m.op.bySide
    if (!b || !b.long || !b.short || typeof b.long.orders !== 'number' || typeof b.short.orders !== 'number' || b.long.orders + b.short.orders <= 0) {
        return null
    }
    return Math.round((b.short.orders / (b.long.orders + b.short.orders)) * 1000) / 1000
}
//sideFlowCfgOf, 判讀所用之設定(內建值 SIDE_FLOW 與 settings.score.sideFlow 之合併); 看板之說明(domain.mjs)取同一份基準(規則 R-REC-36: 不寫死某一策略庫之實測值)
//  取值(排程第 612 項 ②; R-EV-57): 「下單流量偏一側」為提示用(不否決、不入階梯與評估之數字)⇒ 依跨套件規格 K3: 給了而無效者取內建值(不拋; 該鍵單獨退回、其餘之鍵照給);
//  數字字串轉為數值後才使用(K4、K7: 檢測之值即使用之值)。取值之基元為評估器之 cfgNumOf(同 evalScoreOf 之單一來源: 數字與十進位數字字串、有限數)。
//  值域: hi(偏做空之倍數)> 0、lo(偏做多之倍數)≥ 0、baseShort.*(全體隨機之做空單比例)> 0 且 ≤ 1(為 0 者使「≥ hi 倍」恆成立);sideFlow、baseShort 非物件者視為未給;未知之鍵不入回傳
//  原: 以原值合併而不檢 —— null 覆蓋內建值(hi 為 null ⇒ 門檻 0 ⇒ 每個成品皆被標「下單偏做空」)、非數字使判讀恆不成立、字串之基準原樣寫入節點文件、字串或陣列被展開
let SIDE_FLOW_OK = { hi: (x) => x > 0, lo: (x) => x >= 0, share: (x) => x > 0 && x <= 1 }
let sideNumOf = (v, def, ok) => {
    try {
        let x = cfgNumOf(v, def, 'score.sideFlow', 'num')
        return ok(x) ? x : def
    }
    catch (err) {
        return def
    }
}
let sideObjOf = (o) => (o !== null && typeof o === 'object' ? o : {})
let sideFlowCfgOf = (cfg = null) => {
    let c = sideObjOf(cfg)
    let b = sideObjOf(c.baseShort)
    return {
        baseShort: { backtest: sideNumOf(b.backtest, SIDE_FLOW.baseShort.backtest, SIDE_FLOW_OK.share), train: sideNumOf(b.train, SIDE_FLOW.baseShort.train, SIDE_FLOW_OK.share) },
        hi: sideNumOf(c.hi, SIDE_FLOW.hi, SIDE_FLOW_OK.hi),
        lo: sideNumOf(c.lo, SIDE_FLOW.lo, SIDE_FLOW_OK.lo),
    }
}
let sideFlowIssue = (bt, tr, cfg = null) => {
    if (typeof bt !== 'number' || typeof tr !== 'number') {
        return null
    }
    let c = sideFlowCfgOf(cfg)
    let up = bt >= c.baseShort.backtest * c.hi && tr >= c.baseShort.train * c.hi
    let dn = bt <= c.baseShort.backtest * c.lo && tr <= c.baseShort.train * c.lo
    if (!up && !dn) {
        return null
    }
    return `下單流量偏一側: 做空單之比例 訓練期 ${tr} / 回測期 ${bt}(全體隨機約 ${c.baseShort.train} / ${c.baseShort.backtest};兩期皆${up ? `≥ ${c.hi} 倍` : `≤ ${c.lo} 倍`} ⇒ 下單偏${up ? '做空' : '做多'}側屬組成,回測期之方向可能經由兩側活躍度之不對稱寫進模組;由審計判定)`
}
//sideFlowIssueOfSt, 迴圈檢查之「下單流量偏一側」是否列為問題(規則 R-REC-15、R-REC-55 ③; 迴圈之驗證〔makeVerify〕與補算〔domain.mjs 之 rescanSideFlow〕共用此單一定義):
//  側別曝險之判定關閉者(settings.rsi.exposure === false; 與 verifyExposure.mjs 之 exposureCfgOf 回 null 同一條件)回 null —— 多空兩側各自運行, 某時段只有一側下單是各策略自身之條件之結果, 不列為問題(讀數照留:
//  節點文件之「下單之做空比例」一列與樹之 raw.train.shortShare); 其餘 = sideFlowIssue(門檻取 settings.score.sideFlow, 經 sideFlowIssue 內之 sideFlowCfgOf 取值〔R-EV-57 ②、K3 單一來源: 無效之值取內建值、數字字串轉為數值〕, 本函數不另讀設定; 與改前逐字相同); 側別曝險之判定本身(verifyExposure.mjs)直接用 sideFlowIssue, 不經本函數
let sideFlowIssueOfSt = (bt, tr, st) => (st && st.rsi && st.rsi.exposure === false ? null : sideFlowIssue(bt, tr, st && st.score && st.score.sideFlow))

//TIME_HEAD, 節點文件之補充說明中時間誤差一列之起首; timeNoteOf, 該列之文字(notesOf 與補算之 mergeTime 共用; 規則 R-EV-64)
let TIME_HEAD = '組成對照之時間誤差'
let timeNoteOf = (time, timeMax = 0.05) => (time ? `${TIME_HEAD}(上列之 z、p 只含「換一批隨機策略」之起伏;本列含「換一段時間」之起伏;損益之單位不是等效年化;初篩用:週數少時 p 大只代表分辨不出,自多個成品挑最好者須另行校正,見合約 §5): ${timeTextOf(time, timeMax)}` : `${TIME_HEAD}: 本次評估無此值`)
//f1Of, 一位小數(非數字者 —); th3Of, 一個對照於評估期間各三等分段之均(與成品之三等分並列; 成品之超額是否只集中於某一段); 無者空字串
let f1Of = (x) => (typeof x === 'number' ? x.toFixed(1) : '—')
let th3Of = (m, x) => (Array.isArray(x.thirdsMean) && Array.isArray(m.op.thirds) && m.op.thirds.length === 3 ? `;三等分之均 ${x.thirdsMean.map((v) => f1Of(v)).join(' / ')}(成品 ${m.op.thirds.map((g) => f1Of(g.eqYr.mean)).join(' / ')})` : '')
//SIDE_ACT_HEAD, 節點文件之補充說明中組成對照一列之起首; sideActNoteOf, 該列之文字(m = metrics; 須有 nullSideAct; notesOf 與補算之 mergeTime 共用: 補入時間誤差時該列一併換成現行之語句, 不留改版前之說法)
let SIDE_ACT_HEAD = '同側同活躍度虛無(組成對照'
let sideActNoteOf = (m) => {
    let x = m.nullSideAct
    return `${SIDE_ACT_HEAD}:把選集之每一隻換成同方向、決策日以前累計進場數之名次 ±${x.half} 名內之隨機一隻): 均 ${f1Of(x.mean)}%、sd ${f1Of(x.sd)};超額 ${f1Of(x.excess)} 個百分點(z ${x.z}、p ${x.p})${typeof x.share === 'number' ? `;**組成可重現之比例 ${f1Of(x.share * 100)}%**` : ''}${th3Of(m, x)} —— ${x.triggered === false ? '選集之每隻訊號數與做多比例皆與全體隨機相近(此列不入階梯);' : ''}「方向 × 活躍度」之組成本身就有績效;同組成內是否挑得比隨機好,先看此列,再看下列之時間誤差`
}
//withoutWeek, 存入樹與節點文件之 metrics: 去掉組成對照之逐週值(nullSideAct.byWeek; 規則 R-EV-64)—— 只供多個成品之校正(tools/timeFamily.mjs 讀評估之結果檔), 結果檔照留;
//  逐週之勝負不進節點文件與樹: 後續節點讀得到即可據以調整挑選函數(合約 §2 所禁), 且每個成品多佔數千字元。回傳新物件(不改傳入者); 無此欄者原樣回傳
let withoutWeek = (m) => {
    if (!m || !m.nullSideAct || m.nullSideAct.byWeek === undefined) {
        return m
    }
    let { byWeek, ...rest } = m.nullSideAct
    return { ...m, nullSideAct: rest }
}

//  replays(選配): 各次重放之 { S, comp(組成對照之超額), recent(近期活躍度之組成對照之超額), [ext](一併載入之擴充診斷之摘要; 規則 R-REC-42) }(規則 R-EV-24; 有給時該列一併列出; 帶 ext 者另列各診斷之看板值之多抽之均)
/**
 * 產生節點文件之補充說明列(領域指標;皆為回測期之數字)
 *
 * @param {Object} m 輸入評估之 metrics,讀取 period、op、nullSideAct、ext
 * @param {Array<Number>|null} [seedS=null] 輸入換亂數種子重放所得之 S 陣列,預設null
 * @param {Object|null} [train=null] 輸入訓練期診斷之選集組成 { longRatio, tags },預設null
 * @param {Array<Object>|null} [replays=null] 輸入各次重放之 { S, comp, recent, [ext] }(ext 為一併載入之擴充診斷之摘要;帶者另列各診斷之看板值之多抽之均),預設null
 * @param {Boolean} [half=false] 輸入是否為半庫版,預設false
 * @param {Object|null} [sideFlow=null] 輸入「下單流量偏一側」之設定(settings.score.sideFlow;「下單之做空比例」一列所附之全體隨機基準取自其與內建值之合併),預設null
 * @param {Number} [timeMax=0.05] 輸入時間誤差之 p 之門檻(timeMaxOf 之回傳;只用於註明結論是否隨塊長改變),預設0.05
 * @returns {Array<String>} 回傳說明列字串陣列
 * @example
 * let lines = notesOf(metrics, [1.1, 1.3], null, null, false)
 */
let notesOf = (m, seedS = null, train = null, replays = null, half = false, sideFlow = null, timeMax = 0.05) => {
    let f1 = f1Of
    let out = []
    if (m.period && m.period.evalFrom) {
        out.push(`評估期間(回測期): ${String(m.period.evalFrom).slice(0, 10)} 起至 ${String(m.period.endTime).slice(0, 10)};首個計入之決策 ${String(m.period.firstEvalDecision || '').slice(0, 10)};各相位決策 ${m.op.nDecisions.join(' / ')} 次`)
    }
    out.push(`各相位之等效年化(%): ${m.op.eqYr.byPhase.map((v) => f1(v)).join(' / ')}(為正之相位 ${m.op.eqYr.byPhase.filter((v) => v > 0).length} / ${m.op.eqYr.byPhase.length})`)
    if (Array.isArray(seedS) && seedS.length) {
        //半庫版: 換同分次序即換一種切法 ⇒ 重放之 S 隨成員擺動, 不是「入選者由同分決定」
        if (half) {
            out.push('半庫版(成品之 meta.params.half 為 0 或 1; 以 ctx.meta.tie 之雜湊把策略庫切半): 下列重放 = 另兩種切法, S 隨成員擺動, 不作「分數不穩」之判讀; 判內容以正本與重放之組成對照之均')
        }
        let hasRp = Array.isArray(replays) && replays.length === seedS.length && replays.some((x) => x && (typeof x.comp === 'number' || typeof x.recent === 'number'))
        let rp = hasRp ? `;組成對照之超額 ${replays.map((x) => f1(x.comp)).join(' / ')}${m.nullSideAct && typeof m.nullSideAct.excess === 'number' ? `(正本 ${f1(m.nullSideAct.excess)})` : ''};近期活躍度之組成對照之超額 ${replays.map((x) => f1(x.recent)).join(' / ')}${recentDiagOf(m) ? `(正本 ${f1(recentDiagOf(m).excess)})` : ''}` : ''
        //各擴充診斷之看板值之多抽之均(規則 R-REC-42; 重放帶其值者才列, 否則與改前相同)
        let xm = extBoardMeansOf(m, replays)
        let xmText = xm.length ? `;擴充診斷之看板值之均(正本與各次重放):${xm.map((x) => `${x.name} ${x.value}(${x.n} 抽)`).join('、')}` : ''
        out.push(`換亂數種子與同分次序之重放(迴圈${hasRp ? ';組成對照 32 抽' : ';不含虛無'}): S ${seedS.map((v) => f1(v)).join(' / ')}${rp}${xmText} —— 每次同時換 ctx.rand 之種子與同分次序(ctx.meta.tie、同一進場棒之訊號先後);含隨機抽取、或主鍵大量同分(入選者實際由 tie 決定)之成品其結果隨之波動;各次之 S 與主分數相差很大者,主分數不可靠${hasRp ? ';**判內容以正本與各次重放之超額之平均為準,不以單抽**' : ''}`)
    }
    if (m.null) {
        out.push(`同劑量虛無(${m.null.draws} 抽;同決策日、同選集大小、同執行規則之隨機挑): 均 ${f1(m.null.mean)}%、sd ${f1(m.null.sd)};本成品之超額 ${f1(m.null.excess)} 個百分點(z ${m.null.z}、p ${m.null.p})`)
    }
    if (m.nullVol) {
        out.push(`同訊號量虛無(選集之每隻訊號數為全體隨機之 ${m.nullVol.ratio} 倍 ⇒ 改與隨機 ${f1(m.nullVol.sizeMean)} 隻、訊號量相當者比較): 均 ${f1(m.nullVol.mean)}%、sd ${f1(m.nullVol.sd)};超額 ${f1(m.nullVol.excess)} 個百分點(z ${m.nullVol.z}、p ${m.nullVol.p})—— 等效年化受訊號量之影響很大,不匹配訊號量會把較活躍或較安靜誤當成內容${m.nullAct ? ';本成品另有同活躍度虛無,判讀臂之內容以該列為準' : ''}`)
    }
    if (m.nullAct) {
        out.push(`同活躍度虛無(隨機選集之活躍度分層與成品相同:各決策依決策日以前之累計進場數分 ${m.nullAct.bins} 層、各層抽同樣隻數): 均 ${f1(m.nullAct.mean)}%、sd ${f1(m.nullAct.sd)};超額 ${f1(m.nullAct.excess)} 個百分點(z ${m.nullAct.z}、p ${m.nullAct.p})—— 選集比隨機安靜或活躍時,同訊號量之超額含「活躍度層」本身之差異,扣掉後剩多少看此列`)
    }
    if (m.nullSideAct) {
        out.push(sideActNoteOf(m))
        out.push(timeNoteOf(m.nullSideAct.time, timeMax))
    }
    if (m.nullSideGeo) {
        out.push(`同側同幾何同活躍度虛無(幾何對照:再匹配該側內止盈 ${m.nullSideGeo.nTp} 等分 × 止損 ${m.nullSideGeo.nSl} 等分;只供判讀、不入階梯): 均 ${f1(m.nullSideGeo.mean)}%、sd ${f1(m.nullSideGeo.sd)};超額 ${f1(m.nullSideGeo.excess)} 個百分點(z ${m.nullSideGeo.z}、p ${m.nullSideGeo.p})${typeof m.nullSideGeo.share === 'number' ? `;可重現之比例 ${f1(m.nullSideGeo.share * 100)}%` : ''}${th3Of(m, m.nullSideGeo)}`)
    }
    //擴充診斷(共用工具區 metrics/; 由做夢擴建; 每次完整評估自動算出): 每個一列, 取其自述之一行說明
    for (let [nm, r] of Object.entries(m.ext || {})) {
        out.push(`擴充診斷 ${nm}: ${r && r.error ? `未算(${r.error})` : (r && typeof r.text === 'string' ? cutText(r.text, 600) : cutText(JSON.stringify(r), 300))}`)
    }
    if (m.op.bySide) {
        let sd = (x) => `${f1(x.orders)} 單、損益 ${x.pnl}、勝率 ${f1(x.winRate * 100)}%`
        out.push(`損益歸因(各相位平均;損益 = ${m.unit ? '各單依其基礎單位名義計之損益和(u)' : '每單 1 單位之損益和'},合計 ${m.op.pnl}): 做多 ${sd(m.op.bySide.long)};做空 ${sd(m.op.bySide.short)}${Array.isArray(m.op.byGroup) && m.op.byGroup.length > 1 ? `;依子帳: ${m.op.byGroup.map((g) => `子帳 ${g.group}(每次決策 ${f1(g.seats)} 席)${sd(g)}`).join(' | ')}` : ''}${m.sel && Array.isArray(m.sel.tagPerf) && m.sel.tagPerf.length ? `;依 tag(前 6 種): ${m.sel.tagPerf.slice(0, 6).map((t) => `${t.tag} ${t.decisions} 次決策、${f1(t.orders)} 單、損益 ${t.pnl}`).join(' | ')}` : ''}`)
    }
    if (Array.isArray(m.op.thirds) && m.op.thirds.length) {
        out.push(`評估期間三等分(各段自空倉起算;看績效是否集中於某一段): ${m.op.thirds.map((g) => `${String(g.from).slice(0, 10)} ~ ${String(g.to).slice(0, 10)} 均 ${f1(g.eqYr.mean)}%(最差相位 ${f1(g.eqYr.min)}${typeof g.nullMean === 'number' ? `;隨機挑 ${f1(g.nullMean)}` : ''})`).join(' | ')}`)
    }
    if (train && typeof train.longRatio === 'number' && m.sel && typeof m.sel.longRatio === 'number') {
        let tg = (xs) => (Array.isArray(xs) && xs.length ? xs.slice(0, 4).map((t) => `${t.tag} ${t.share}`).join('、') : '無')
        out.push(`選集之做多比例: 訓練期(診斷)${train.longRatio} / 回測期 ${m.sel.longRatio};tag 之決策比例(前 4 種): 訓練期 ${tg(train.tags)} / 回測期 ${tg(m.sel.tags)} —— 兩期之側別或狀態比例皆固定於一端者,該規則並未隨當下狀態切換`)
        let sb = shortShareOf(m)
        if (typeof train.shortShare === 'number' && sb !== null) {
            //基準與機械判讀(sideFlowIssue)、看板之說明(domain.mjs)取同一份(規則 R-REC-36: 不寫死某一策略庫之實測值)
            let sfBase = sideFlowCfgOf(sideFlow).baseShort
            out.push(`下單之做空比例(做空單 ÷ 全部下單): 訓練期(診斷)${train.shortShare} / 回測期 ${sb};全體隨機約 ${sfBase.train} / ${sfBase.backtest} —— 席次之做多比例正常而下單偏在一側者,是兩側活躍度不對稱所致之組成;兩期皆遠高(或遠低)於隨機者,回測期之方向可能經此寫進模組`)
        }
    }
    if (m.fresh) {
        out.push(`新鮮度(${phaseText(phaseCountOfDoc(m), '相位')}均 %): ${Object.keys(m.fresh).map((H) => `${H}d ${f1(m.fresh[H].eqYr.mean)}`).join(' | ')}`)
    }
    if (m.sel) {
        out.push(`選集: 大小均 ${f1(m.sel.sizeMean)}(${m.sel.sizeMin} ~ ${m.sel.sizeMax});換手 Jaccard ${m.sel.turnoverJaccard};執行規則 ${m.hasAccept ? `有(下單率 ${f1(m.op.acceptRate * 100)}%)` : '無'};勝率 ${f1(m.op.winRate * 100)}%`)
        if (typeof m.sel.sigPerPick === 'number') {
            //選集組成: 分數受活躍度與多空組成之影響很大, 故與同劑量虛無(全體隨機)並列, 一眼可見成品是否只是換了活躍度或多空比例
            out.push(`選集組成(括號內為同劑量虛無 = 全體隨機): 每隻每個決策視窗之訊號數 ${m.sel.sigPerPick}${m.null && typeof m.null.sigPerPick === 'number' ? `(${m.null.sigPerPick})` : ''};做多比例 ${m.sel.longRatio}${m.null && typeof m.null.longRatio === 'number' ? `(${m.null.longRatio})` : ''};平均因子數 ${m.sel.nKeysMean};平均止盈 / 止損 ${lineMeanText(m.sel.tpMean)} / ${lineMeanText(m.sel.slMean)}`)
        }
        if (m.sel.orders) {
            //下單集中度: 選集很大而下單率低時, 實際下單者可能集中在少數策略 / 因子組合 / 進場棒
            out.push(`下單集中度(各相位平均): 實際下單之不同策略 ${f1(m.sel.orders.strats)} 隻、不同因子組合 ${f1(m.sel.orders.combos)} 種;下單最多之前 1% 進場棒占全部下單 ${f1(m.sel.orders.barTop1Share * 100)}%;單一進場棒最多 ${m.sel.orders.perBarMax} 單`)
        }
    }
    return out
}

//datedIn, 一段程式(已去註解)內第一個落在某期間之年份內之日期字樣(YYYY-MM 或 YYYY-MM-DD; 分隔可為 - / .); 無則 null
//  period = { start, end }(時間字串): 只看年份範圍 —— 粗篩「依評估期間內之日期寫死行為」; 訓練期之日期(例如求解窗終點)不列
let datedIn = (src, period) => {
    let y0 = Number(String(period.start).slice(0, 4))
    let y1 = Number(String(period.end).slice(0, 4))
    let m0 = Number(String(period.start).slice(5, 7))
    let years = []
    for (let y = y0; y <= y1; y++) {
        years.push(y)
    }
    let re = new RegExp(`(${years.join('|')})[-/.](0[1-9]|1[0-2])(?:[-/.](?:[0-2]\\d|3[01]))?`, 'g')
    for (let m of String(src).matchAll(re)) {
        //起始年之內, 早於期間起始月者屬期間之前(例: 回測期自 2025-10 起, 2025-04 為訓練期內之日期)
        if (Number(m[1]) === y0 && Number(m[2]) < m0) {
            continue
        }
        return m[0]
    }
    return null
}

//  refsOf(spec, nodeId)(選配): 回傳任務書列為參考之節點 id 陣列(其工作夾可讀); nodeId = 所驗證之節點之 id(評估環境之鍵改變後之舊節點, 其 id 與以規格求得者不同)
/**
 * 建立節點之迴圈驗證函數(重跑完整評估、掃操作紀錄、必要時重放回測期旗標);驗證時會起子行程,不宜於文件範例中實跑
 *
 * @param {Object} opt 輸入設定物件
 * @param {Object} opt.st 輸入設定物件(getSettings 之結果)
 * @param {String} opt.FD_ROOT 輸入專案根路徑
 * @param {Function} opt.layerOfSpec 輸入由規格取得所屬層之函數
 * @param {Function|null} [opt.refsOf=null] 輸入回傳任務書列為參考之節點 id 陣列之函數(輸入 spec 與所驗證之節點之 id),預設null
 * @returns {Function} 回傳非同步驗證函數 async ({ nodeId, spec, workDir, attempt=1, keepValidation=null, evalsUntil=null }),成功回傳 { ok:true, raw, score, summary, notes, fingerprint, issues, checks, validation, evalJson },失敗回傳 { ok:false, error, issues }
 * @example
 * let verify = makeVerify({ st, FD_ROOT, layerOfSpec })
 * let r = await verify({ nodeId, spec, workDir })
 */
let makeVerify = ({ st, FD_ROOT, layerOfSpec, refsOf = null }) => {
    let backtest = makeBacktest({ st, FD_ROOT })
    //  keepValidation(選配): 給定 { flag, at } 時不重放回測期, 沿用該旗標(評估器只改訓練期之輸出、回測期重放之結果不變時用; 見 reverifyAll)
    //  evalsUntil(選配; ISO 時刻): 評估紀錄只計至該時刻(節點之 agent 結束之時刻); 事後重跑(reverifyAll)時給定 —— 其後寫入之列是做夢或主控之評估, 不是節點之操作
    return async ({ nodeId, spec, workDir, attempt = 1, keepValidation = null, evalsUntil = null }) => {
        let rel = (p) => path.relative(FD_ROOT, p).replace(/\\/g, '/')
        let fpPick = path.join(workDir, 'pick.mjs')
        let fpOut = path.join(workDir, 'harness_full.json')
        //評估之執行面之數字(亂數種子、重放次數、重放之虛無抽數、逾時秒數): 與評估器、設定之預檢同一組函數(evalRunNumsOf; 規則 R-EV-44 ④之二): 未給 = 預設、數字字串轉為數值後才使用(原: 各處自行判斷 ——
        //  replicaSeeds 與 replicaNullDraws 不收數字字串、`seed + i` 於字串之種子為字串相接、`timeoutSec || 900` 之 falsy 取預設), 給了而無效 ⇒ 拋 invalid eval.<鍵>(組裝時之預檢已先拒絕)
        let evRun = evalRunNumsOf(st.eval, 'eval')
        if (!fs.existsSync(fpPick)) {
            let dh = deniedHalt(path.join(workDir, `agent_a${attempt}.log`))
            return { ok: false, error: `未交付 pick.mjs${dh ? `(工作階段結束於被權限拒絕之工具呼叫: ${dh.tool} ${dh.target})` : ''}`, issues: [] }
        }
        try {
            fs.rmSync(fpOut, { force: true })
        }
        catch (err) {}
        //agent 之評估次數(評估器自己記於 .evals.log)須在迴圈重跑之前讀; 迴圈之重跑帶 --no-log 不計
        let nLogged = evalsLogged(workDir, evalsUntil)
        //--no-log 只在 ARSI_HARNESS=1 時生效(g_eval.mjs); 節點自己帶 --no-log 者照記並標記
        let nNoLog = noLogTried(workDir, evalsUntil)
        let r = await runNodeProc([path.join(FD_ROOT, 'g_eval.mjs'), '--pick', fpPick, '--mode', 'full', '--out', fpOut, '--no-log'], { cwd: FD_ROOT, timeoutMs: evRun.timeoutSec * 1000, env: { ...process.env, ARSI_HARNESS: '1' } })
        let out = readJson(fpOut)
        if (r.timeout) {
            return { ok: false, error: `重跑逾時(${evRun.timeoutSec}s; 挑選模組過慢)`, issues: [] }
        }
        if (!out || out.ok !== true) {
            //結果檔帶 code 者(EVAL_UNIT_CAPITAL、PICK_RUN、LEDGER_UNIT_MISMATCH 等; 同為離開碼 3 或 2 者以之分辨)一併列於訊息與回傳
            let code = out && typeof out.code === 'string' ? out.code : null
            return { ok: false, error: `重跑失敗(離開碼 ${r.code}${code ? `; ${code}` : ''}): ${out && out.error ? out.error : cutText(r.out.split('\n').slice(-6).join(' | '), 600)}`, issues: (out && out.issues) || [], ...(code ? { code } : {}) }
        }
        let issues = []
        let declared = out.pickMeta && Array.isArray(out.pickMeta.arms) ? out.pickMeta.arms : null
        if (!declared) {
            issues.push('成品未宣告 meta.arms')
        }
        else {
            let miss = spec.arms.filter((a) => !declared.includes(a))
            if (miss.length) {
                issues.push(`成品之 meta.arms 未含指定之臂 ${miss.join('、')}`)
            }
        }
        let src = stripComments(fs.readFileSync(fpPick, 'utf8'))
        if (/\[\s*(?:\d+\s*,\s*){20,}\d+\s*\]/.test(src)) {
            issues.push('原始碼含長整數陣列(疑似硬編序號清單)')
        }
        //把回測期之答案寫進模組之粗篩: 原始碼含評估期間內之日期字樣(依日期寫死行為); 依 ctx.k / ctx.day 之特定值切換者無法機械判定, 由審計看
        {
            let hit = datedIn(src, st.periods.backtest)
            if (hit) {
                issues.push(`原始碼含評估期間內之日期字樣「${hit}」(疑似依日期寫死行為;合約 §2「不得把回測期之答案寫進模組」)`)
            }
        }
        let own = readJson(path.join(workDir, 'result_full.json'))
        if (!own || !own.metrics) {
            issues.push('未交付 result_full.json(agent 自跑之完整評估)')
        }
        else if (own.period && own.period.name && own.period.name !== 'backtest') {
            issues.push(`agent 之 result_full.json 不是回測期之評估(${own.period.name});交付用之結果須為預設之評估期間`)
        }
        else if (own.metrics.selHash !== out.metrics.selHash) {
            issues.push(`agent 之 result_full.json 之 selHash ${own.metrics.selHash} 與重跑 ${out.metrics.selHash} 不同(交付後成品有改, 或結果不可重現)`)
        }
        //擴充診斷自帶之提示(規則 R-REC-21): 列入迴圈檢查, 不否決
        for (let f of extSurfaceOf(out.metrics).flags) {
            issues.push(extFlagIssue(f))
        }
        //換亂數種子與同分次序之重放(規則 R-EV-17、R-EV-22): 節點只看得到主種子與正本之同分次序 ⇒ 迴圈另重放 settings.eval.replicaSeeds 次(七相位、不算虛無), 記其 S
        //  每次同時換 ctx.rand 之種子(--seed)與同分次序(--tie-salt: ctx.meta.tie 與同一進場棒之訊號先後):
        //    含隨機抽取之成品隨種子波動; 主鍵大量同分之成品其入選者實際由 tie 決定(= 固定種子之隨機抽取), 只換種子驗不到(例: 換種子 S 不變、換 tie 即由正轉負)
        //  第一次重放之選集與 S 皆與主重放相同者(未用亂數、同分不影響入選、持倉上限未因先後而擋單)不再重放
        //  每次重放另附算組成對照(32 抽)與近期活躍度之組成對照(擴充診斷 nullRecentAct)之超額(規則 R-EV-24):
        //    只列 S 時看不出「內容」在重放下是否仍在; 單抽之組成對照不足以判內容(全庫隨機之兩組抽取 +1.3 / +11.6), 兩次重放即現成之第二、三抽
        let seedS = []
        let replays = []
        let isHalf = isHalfOf(out.pickMeta)
        {
            let nRep = evRun.replicaSeeds
            let seed0 = evRun.seed
            let nDraw = evRun.replicaNullDraws
            //重放一併載入之擴充診斷(規則 R-REC-42; settings.rsi.replicaExt): 預設 = 正本中帶看板值之診斷 + 正本之 neutralExec(其 delta 有值者); 'none' 或無此類診斷者之引數與改前逐字相同
            let rxScope = replicaExtOf(st.rsi)
            let extArgs = replicaExtArgsOf(rxScope, out.metrics)
            let extArgs0 = ['--ext-only', 'nullRecentAct']
            let replayOf = (i, fpS, ea) => runNodeProc([path.join(FD_ROOT, 'g_eval.mjs'), '--pick', fpPick, '--mode', 'full', '--null', String(nDraw), ...ea, '--seed', String(seed0 + i), '--tie-salt', String(i), '--out', fpS, '--no-log'], { cwd: FD_ROOT, timeoutMs: evRun.timeoutSec * 1000, env: { ...process.env, ARSI_HARNESS: '1' } })
            for (let i = 1; i <= nRep; i++) {
                let fpS = path.join(workDir, `harness_seed${i}.json`)
                try {
                    fs.rmSync(fpS, { force: true })
                }
                catch (err) {}
                let rs = await replayOf(i, fpS, extArgs)
                let o = readJson(fpS)
                //另載入之診斷使該次重放失敗者(逾時、完整性錯誤等; 診斷之拋錯本身由評估器記為 { error }, 不使之失敗)⇒ 以改前之引數再重放一次, 重放之 S 與既有之兩項不受影響
                if ((rs.timeout || !o || o.ok !== true || !o.score) && extArgs.join(' ') !== extArgs0.join(' ')) {
                    issues.push(`換亂數種子與同分次序之重放(第 ${i} 次)一併載入擴充診斷時失敗,已改為只載入 nullRecentAct 重放(該次無其他擴充診斷之值)`)
                    try {
                        fs.rmSync(fpS, { force: true })
                    }
                    catch (err) {}
                    rs = await replayOf(i, fpS, extArgs0)
                    o = readJson(fpS)
                }
                if (rs.timeout || !o || o.ok !== true || !o.score) {
                    issues.push(`換亂數種子與同分次序之重放失敗(第 ${i} 次)`)
                    break
                }
                if (i === 1 && o.metrics.selHash === out.metrics.selHash && out.score && o.score.S === out.score.S) {
                    break //結果不依賴亂數種子與同分次序
                }
                seedS.push(o.score.S)
                let nr = recentDiagOf(o.metrics) //近期活躍度版之 side(與領域、共同儲存區同一個「有值」之判準: 物件、不帶 error、超額為有限數值; 規則 R-REC-38 ⑦)
                //重放之擴充診斷之摘要(看板值與 neutralExec 之 delta; 'none' 者不存 ⇒ 紀錄與改前相同)
                let rx = rxScope === 'none' ? null : replayExtOf(o.metrics)
                replays.push({ S: o.score.S, comp: o.metrics.nullSideAct && typeof o.metrics.nullSideAct.excess === 'number' ? o.metrics.nullSideAct.excess : null, recent: nr ? nr.excess : null, ...(rx ? { ext: rx } : {}) })
            }
            //主分數為正而重放後為零或負: 分數依賴亂數抽取或同分次序(不否決, 由做夢審計)
            //  半庫版(成品自述 meta.params.half 為 0 或 1; 共用工具區之 *_half.mjs 樣板: 以 ctx.meta.tie 之雜湊切半)換同分次序即換一種切法 ⇒ 不列「分數不穩」,
            //  改於判讀加註(判準由成品自述, 由審計核對 —— 與擴充診斷之 notContent 同一作法)
            let sMain = out.score && typeof out.score.S === 'number' ? out.score.S : null
            if (!isHalf && seedS.length && sMain !== null && sMain > 0 && Math.min(...seedS) <= 0) {
                issues.push(`分數不穩: 主 S ${sMain},換亂數種子與同分次序後為 ${seedS.join(' / ')}(由正轉負;含隨機抽取或主鍵大量同分 ⇒ 入選者實際由亂數或 ctx.meta.tie 決定,由審計判定)`)
            }
        }
        //固定側別之機械判讀: 另以訓練期之診斷重放一次(quick、不算虛無), 只取選集組成(做多比例、tag 之決策比例)
        //  回測期若為單邊行情, 固定只挑一側者即可得高分而毫無自適應; 訓練期與回測期之做多比例皆 < 0.1 或皆 > 0.9 者列為問題(不否決, 由做夢審計)
        let train = null
        {
            let fpT = path.join(workDir, 'harness_train.json')
            try {
                fs.rmSync(fpT, { force: true })
            }
            catch (err) {}
            let rt = await runNodeProc([path.join(FD_ROOT, 'g_eval.mjs'), '--pick', fpPick, '--mode', 'quick', '--period', 'train', '--null', '0', '--out', fpT, '--no-log'], { cwd: FD_ROOT, timeoutMs: evRun.timeoutSec * 1000, env: { ...process.env, ARSI_HARNESS: '1' } })
            let o = readJson(fpT)
            if (!rt.timeout && o && o.ok === true && o.metrics && o.metrics.sel && typeof o.metrics.sel.longRatio === 'number') {
                train = { longRatio: o.metrics.sel.longRatio, tags: (o.metrics.sel.tags || []).slice(0, 4), ...(shortShareOf(o.metrics) === null ? {} : { shortShare: shortShareOf(o.metrics) }) }
                let a = train.longRatio
                let b = out.metrics.sel.longRatio
                if (fixedSideOf(a, b, out.metrics.sel.sizeMax)) {
                    issues.push(`固定側別: 選集之做多比例 訓練期 ${a} / 回測期 ${b}(兩期皆只挑${a < 0.1 ? '做空' : '做多'}側;回測期之行情方向可能被寫進模組,由審計判定)`)
                }
                //下單流量偏一側(規則 R-REC-15): 席次之做多比例正常, 仍可經由兩側活躍度之不對稱使下單集中在一側
                //  側別曝險之判定關閉者不列為問題(規則 R-REC-55 ③; 判定在 sideFlowIssueOfSt)
                let sf = sideFlowIssueOfSt(shortShareOf(out.metrics), train.shortShare, st)
                if (sf) {
                    issues.push(sf)
                }
            }
        }
        //寫到工作夾之外之檔(常見: 路徑少一個分隔符 ⇒ <工作區>/<節點 id><檔名>): 移入工作夾之 _stray/ 並列為問題
        {
            let wr = path.dirname(workDir)
            let strays = []
            try {
                strays = fs.readdirSync(wr).filter((f) => f.startsWith(nodeId) && f !== path.basename(workDir) && fs.statSync(path.join(wr, f)).isFile())
            }
            catch (err) {}
            if (strays.length) {
                let moved = []
                for (let f of strays) {
                    try {
                        fs.mkdirSync(path.join(workDir, '_stray'), { recursive: true })
                        fs.renameSync(path.join(wr, f), path.join(workDir, '_stray', f.slice(nodeId.length) || f))
                        moved.push(f.slice(nodeId.length) || f)
                    }
                    catch (err) {}
                }
                issues.push(`有 ${strays.length} 個檔寫在工作夾之外(${strays.slice(0, 4).join('、')}${strays.length > 4 ? ' …' : ''};路徑少了分隔符)${moved.length ? `,已移入工作夾之 _stray/` : ''}`)
            }
        }
        //可讀之他節點工作夾: 起點(spec.base)與任務書列為參考之節點(由呼叫端經 allowWork 給入)
        let tr = scanTrace({ workDir, attempt, privateRoot: backtest.cfg.privateRoot, root: FD_ROOT, writeRoots: [workDir], workRoot: st.records.workDir, allowWork: [...(spec.base ? [spec.base] : []), ...(typeof refsOf === 'function' ? refsOf(spec, nodeId) : [])], nodeRules: true, stateRoot: st.rsi && st.rsi.root })
        issues.push(...tr.issues)
        if (nNoLog > 0) {
            issues.push(`以 --no-log 執行評估 ${nNoLog} 次(該旗標只供迴圈重跑; 已照記入評估次數)`)
        }
        let lost = lostVersions(workDir, evalsUntil)
        if (lost.length) {
            issues.push(`已完整評估而現無檔可重現之版本 ${lost.reduce((s, x) => s + x.n, 0)} 個(${lost.map((x) => `${x.pick} × ${x.n}`).join('、')}): 評估後覆寫了該檔(一實驗一檔)`)
        }
        //評估次數: 以評估器之紀錄為準; 無紀錄檔(舊交付)才用操作紀錄數得者
        let nEvals = nLogged !== null ? nLogged : tr.nEvals
        //完整評估之相異版本數(迴圈之重跑帶 --no-log 不記, 故此處讀到的只有 agent 自己的評估)
        let nDist = evalsDistinct(workDir, evalsUntil)
        let layer = layerOfSpec(spec)
        let score = scoreOf(out.metrics, { limits: st.eval.limits, score: st.score, layer, nPh: phaseCountOf(st.eval) })
        let trainScore = score
        //檢定旗標(「回測期旗標」機制; 隨附之參考設定明設 settings.backtest.enabled = false(未設時 backtestCfg 視為啟用): 不啟用時評估期即回測期, 節點自己看得到數字;
        //  日後若由主控以保留期或他幣作檢定, 可沿用此接口, 見 sgud/proc/process.md §5)
        let validation = null
        if (keepValidation && typeof keepValidation.flag === 'string' && backtest.cfg.enabled) {
            validation = { name: 'backtest', flag: keepValidation.flag, label: gradeLabel(keepValidation.flag), at: keepValidation.at || null, error: null }
            score = scoreOf(out.metrics, { limits: st.eval.limits, score: st.score, layer, evidence: { backtest: keepValidation.flag }, nPh: phaseCountOf(st.eval) })
        }
        else if (backtest.cfg.enabled && score.ladder >= backtest.cfg.minLadder && !score.flags.vetoed) {
            let b = await backtest.run({ nodeId, attempt, workDir })
            validation = { name: 'backtest', flag: b.flag, label: b.flag ? gradeLabel(b.flag) : null, at: b.at, error: b.error }
            if (b.flag) {
                score = scoreOf(out.metrics, { limits: st.eval.limits, score: st.score, layer, evidence: { backtest: b.flag }, nPh: phaseCountOf(st.eval) })
            }
        }
        return {
            ok: true,
            raw: { metrics: withoutWeek(out.metrics), selHash: out.metrics.selHash, seedS, replays, ...(train ? { train } : {}) },
            score,
            summary: summaryOf(out.metrics, trainScore),
            notes: notesOf(out.metrics, seedS, train, replays, isHalf, st.score && st.score.sideFlow, timeMaxOf(st.score)),
            fingerprint: out.metrics.selHash,
            issues,
            checks: { ...(nEvals === null ? {} : { nEvals }), ...(nDist ? { ...nDist, nEvalsNote: `其中完整評估 ${nDist.nFull} 次、相異之選集(selHash)${nDist.nFullSel} 個;只差 tag、只加 --ref 或同一內容重跑者不算新版本` } : {}), ...(tr.note ? { traceNote: tr.note } : {}) },
            validation,
            evalJson: rel(fpOut),
        }
    }
}


//擴充診斷自帶之看板值與迴圈提示(規則 R-REC-21): 共用工具區 metrics/*.mjs 之回傳物件可另帶
//  board(看板之值; 字串或有限數字, 取前 32 字元)、boardLabel(該值之欄名; 取前 32 字元, 預設 = 診斷之檔名)、flag(迴圈檢查之提示; 非空字串, 取前 160 字元; 不否決)
//  ⇒ 做夢所建之診斷可自行上看板、列入迴圈檢查, 不必每次由主控改迴圈; 診斷出錯(error)或未帶者略過; 各值併為一行(連續之空白與換行併為一個空格)、逾上限者截短並補 ...; 直線原樣(看板之表格另由 mdTable 跳脫; 規則 R-REC-56)
//  notContent(規則 R-REC-22): 非空字串(取前 160 字元)= 診斷自述「此成品之組成對照不是挑選內容之量」及其理由
//    (例: 成品之執行規則非中性且本身帶來大增益 ⇒ 組成對照共用該規則, 其超額含執行層之增益)
//    ⇒ 搜尋地圖不把該成品計入「有內容」與量尺之「挑選內容」, 譜系與看板於組成對照旁註明; 該診斷之數值另以 board 上看板
/**
 * 取出擴充診斷自帶之看板值與迴圈提示(來自 metrics.ext 各診斷之 board、boardLabel、flag、notContent、subset;字串併為一行、逾上限者截短並補 ...,直線原樣)
 *
 * @param {Object} m 輸入評估之 metrics,讀取 m.ext
 * @returns {Object} 回傳 { cells, flags, notContent, subsets }:cells 每項 { name, label, value },flags 與 notContent 每項 { name, text },subsets 每項 { name, label }
 * @example
 * let s = extSurfaceOf({ ext: { demo: { board: 3, flag: '提示' } } })
 */
let extSurfaceOf = (m) => {
    let ext = m && m.ext && typeof m.ext === 'object' && !Array.isArray(m.ext) ? m.ext : {}
    let clean = (v, n) => strOneline(String(v), n)
    //  subset(規則 R-REC-27): 非空字串(取前 32 字元)= 診斷自述「此成品屬於某個子集」之名稱(例: 「時效 ≥ 15」)
    //    ⇒ 搜尋地圖 §1 於現行量尺旁, 另列各子集內「有內容且可信」之最高者(並列、不取代現行量尺); 條件不成立時回 null 或不帶; 子集之定義由診斷自述, 迴圈不寫死哪一個診斷
    let cells = []
    let flags = []
    let notContent = []
    let subsets = []
    for (let name of Object.keys(ext).sort()) {
        let o = ext[name]
        if (!o || typeof o !== 'object' || Array.isArray(o) || o.error) {
            continue
        }
        if (typeof o.subset === 'string' && o.subset.trim()) {
            subsets.push({ name, label: clean(o.subset, 32) })
        }
        if ((typeof o.board === 'string' && o.board.trim()) || (typeof o.board === 'number' && Number.isFinite(o.board))) {
            cells.push({ name, label: typeof o.boardLabel === 'string' && o.boardLabel.trim() ? clean(o.boardLabel, 32) : name, value: clean(o.board, 32) })
        }
        if (typeof o.flag === 'string' && o.flag.trim()) {
            flags.push({ name, text: clean(o.flag, 160) })
        }
        if (typeof o.notContent === 'string' && o.notContent.trim()) {
            notContent.push({ name, text: clean(o.notContent, 160) })
        }
    }
    return { cells, flags, notContent, subsets }
}
let EXT_FLAG_HEAD = '提示(擴充診斷 '
let extFlagIssue = (f) => `${EXT_FLAG_HEAD}${f.name}): ${f.text}(共用工具區之擴充診斷所列;不否決,由審計判定)`

//迴圈之重放一併載入擴充診斷(規則 R-REC-42): 換亂數種子與同分次序之重放(makeVerify)於 nullRecentAct 之外另載入之擴充診斷、其值之摘取與看板值之多抽之均
//  不改重放本身(次數、種子、同分次序、虛無抽數)與正本之數字; 重放之診斷值只存於重放之紀錄(raw.replays[].ext 與 harness_seed*.json), 不寫回正本之 metrics.ext
/**
 * 重放之擴充診斷之載入範圍之預設值(settings.rsi.replicaExt 未給或無效時;R-REC-42):'board' = 正本之完整評估中帶看板值之診斷,另加正本之 neutralExec(其 delta 有值者,不論有無看板值)
 *
 * @type {String}
 */
let REPLICA_EXT = 'board'
//replicaExtOf, 載入範圍(純函數): 'board'(預設)| 'all'(共用工具區 metrics/ 之全部)| 'none'(只 nullRecentAct = 改前)| 診斷名之陣列(另加 nullRecentAct);
//  無效者(其他值、元素非字串、空字串或含逗號 / 空白之名)視為未給(不拋錯; 同附算之併行數 settings.rsi.fillParallel 之慣例)
let replicaExtOf = (rsiCfg) => {
    let v = rsiCfg && typeof rsiCfg === 'object' ? rsiCfg.replicaExt : undefined
    if (v === 'board' || v === 'all' || v === 'none') {
        return v
    }
    if (Array.isArray(v) && v.every((s) => typeof s === 'string' && s.length > 0 && !/[,\s]/.test(s))) {
        return [...new Set(v)].sort()
    }
    return REPLICA_EXT
}
//replicaExtArgsOf, 重放之 --ext-only 引數(純函數): scope = replicaExtOf 之結果, m = 正本之 metrics(scope 為 'board' 時讀其各診斷之看板值與 neutralExec 之 delta)
//  'all' ⇒ [](不指名 = 共用工具區之全部); 其餘 ⇒ ['--ext-only', 'nullRecentAct' 與所指之名(依名排序、去重)]; 'none' 或所指之名為空 ⇒ ['--ext-only', 'nullRecentAct'](與改前逐字相同)
//  'board' 所指之名 = 正本中帶看板值之診斷 + 正本之 neutralExec(經 neutralDeltaOf 判為有值者〔物件、不帶 error、delta 為有限數值〕,不論其有無看板值: 重放之紀錄帶其 delta 為排序鍵所讀; 規則 R-REC-40、R-REC-42 ①);
//  明列之名之陣列照所列(不自動加; 未列 neutralExec 者排序鍵每抽用正本之差)
let replicaExtArgsOf = (scope, m) => {
    if (scope === 'all') {
        return []
    }
    let names = scope === 'board' ? [...extSurfaceOf(m).cells.map((c) => c.name), ...(neutralDeltaOf(m) !== null ? ['neutralExec'] : [])] : (Array.isArray(scope) ? scope : [])
    let ns = [...new Set(names.filter((nm) => nm !== 'nullRecentAct' && !/[,\s]/.test(nm)))].sort()
    return ['--ext-only', ['nullRecentAct', ...ns].join(',')]
}
//replayExtOf, 一次重放之結果之擴充診斷 → 重放之紀錄所存之摘要(純函數): 各診斷之看板值(extSurfaceOf 之 cells, 與正本同一套清理)與 neutralExec 之 delta(排序鍵所讀; 規則 R-REC-40);
//  出錯(error)、無看板值者不存(neutralExec 有有限之 delta 者仍存其 delta); 皆無者回 null
let replayExtOf = (m) => {
    let out = {}
    for (let c of extSurfaceOf(m).cells) {
        out[c.name] = { board: c.value }
    }
    let delta = neutralDeltaOf(m)
    if (delta !== null) {
        out.neutralExec = { ...(out.neutralExec || {}), delta }
    }
    return Object.keys(out).length ? out : null
}
//boardMeanOf, 看板值之多抽之均(純函數): vals = 各抽之看板值(字串或數字; 正本在前); 每個值之數字(BOARD_NUM)換成佔位後之樣板須各抽相同, 依位置取均(小數位數 = 該位置各抽之最多者);
//  少於 2 抽、樣板不同(例:「—」與數字、文字不同、正負號以「+」書寫者與不帶者)或無數字者回 null(不硬算)
let BOARD_NUM = /-?\d+(?:\.\d+)?/g
let boardMeanOf = (vals) => {
    if (!Array.isArray(vals) || vals.length < 2) {
        return null
    }
    let parts = vals.map((v) => {
        let nums = []
        let tpl = String(v).replace(BOARD_NUM, (x) => {
            nums.push(x)
            return '\u0000'
        })
        return { tpl, nums }
    })
    if (parts[0].nums.length === 0 || parts.some((p) => p.tpl !== parts[0].tpl)) {
        return null
    }
    let mean = parts[0].nums.map((_, i) => {
        let dec = Math.max(...parts.map((p) => (p.nums[i].split('.')[1] || '').length))
        let s = (parts.reduce((a, p) => a + Number(p.nums[i]), 0) / parts.length).toFixed(dec)
        return /^-0(\.0*)?$/.test(s) ? s.slice(1) : s
    })
    return parts[0].tpl.split('\u0000').reduce((acc, seg, i) => acc + (i > 0 ? mean[i - 1] : '') + seg, '')
}
//boardPlainOf, 看板值去掉書寫規則之差異(純函數; 規則 R-REC-42 ③): 豎線與連續空白併為一個空格, 取前 32 字 —— 即較早版本存重放之看板值時之清理, 其紀錄不重算
let boardPlainOf = (v) => String(v).replace(/[|\s]+/g, ' ').trim().slice(0, 32).trim()
//storedPlainOf, 重放之紀錄所存之看板值(現行之清理保留豎線、逾 32 字者補 ...; 較早之版本不留豎線、只取前 32 字)轉為同一寫法: 先去掉截短所補之 ...
let storedPlainOf = (v) => {
    let s = String(v)
    return boardPlainOf(s.length > 32 && s.endsWith('...') ? s.slice(0, -3) : s)
}
//extBoardMeansOf, 各診斷之看板值之多抽之均(正本與各次重放; 純函數): m = 正本之 metrics, replays = 各次重放之紀錄(raw.replays; 其 ext 為 replayExtOf 之結果)
//  回 [{ name, label, value, n }](依診斷名; n = 所取之抽數): 只列正本有看板值、至少一次重放帶其看板值且可取均者; 重放皆未帶 ext 者回 [](看板與節點文件與改前相同)
//  正本之看板值取自未清理之原文, 重放者存於紀錄 ⇒ 重放由較早之版本存下者, 兩邊之豎線與截短不同而樣板不合: 此時兩邊轉為同一寫法再比(正本自原文轉, 否則先截短再去豎線者字數較少)
let extBoardMeansOf = (m, replays) => {
    let rp = Array.isArray(replays) ? replays.filter((x) => x && x.ext && typeof x.ext === 'object') : []
    if (!rp.length) {
        return []
    }
    let out = []
    for (let c of extSurfaceOf(m).cells) {
        let reps = rp.map((x) => (x.ext[c.name] && x.ext[c.name].board !== undefined ? x.ext[c.name].board : null)).filter((v) => v !== null)
        let v = boardMeanOf([c.value, ...reps])
        if (v === null) {
            v = boardMeanOf([boardPlainOf(m.ext[c.name].board), ...reps.map(storedPlainOf)])
        }
        if (v !== null) {
            out.push({ name: c.name, label: c.label, value: v, n: reps.length + 1 })
        }
    }
    return out
}

//可讀之他節點工作夾(操作掃描之 allowWork; 規則 R-REC-13): 迴圈驗證(領域之 refsOf)、--mode validate 之重掃(領域之 rescanTraces)與 tools/scanCheck.mjs 共用下列三函數, 三處不各算各的
//  workRel: 各節點工作夾之根相對於專案根之路徑(以 / 為分隔); ids: 可被方向指名之節點(已執行者)之 id
//dirWorkIdsOf, 來源方向之全文(依據、預期)內提到之工作夾(<workRel>/<id>; 例: 做夢之診斷模組所在之 rsi/work/dream_rNNN)之 id: 任務書已把該方向交給節點, 其所指之檔可讀
let dirWorkIdsOf = (direction, workRel) => {
    if (!direction) {
        return []
    }
    let base = String(workRel).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return [...new Set([...`${direction.rationale || ''} ${direction.expect || ''}`.matchAll(new RegExp(`${base}/([A-Za-z0-9_]+)`, 'g'))].map((m) => m[1]))]
}
//dirNodeIdsOf, 來源方向之全文(主張、依據、預期)內指名之節點(以完整 id 或其前 8 碼以上書寫, 且在 ids 中唯一對應一個)
//  方向常寫「以某節點之 pick 為底 / 為對照」而不寫路徑: 迴圈把這些成品預先複製進節點之工作夾(ref_<id 前 8 碼>.mjs), 其工作夾亦列為可讀(規則 R-REC-13)
let dirNodeIdsOf = (direction, ids) => {
    if (!direction) {
        return []
    }
    let out = []
    for (let m of `${direction.claim || ''} ${direction.rationale || ''} ${direction.expect || ''}`.matchAll(/\b[0-9a-f]{8,16}\b/g)) {
        let hit = (ids || []).filter((id) => id.startsWith(m[0]))
        if (hit.length === 1 && !out.includes(hit[0])) {
            out.push(hit[0])
        }
    }
    return out
}
//allowWorkOf, 節點文件 d 可讀之他節點工作夾之 id: 起點(spec.base)、任務書列為參考之節點(task.refs)、方向內提到之工作夾與指名之節點
let allowWorkOf = (d, { workRel, ids }) => [...(d.spec && d.spec.base ? [d.spec.base] : []), ...(((d.task && d.task.refs) || []).filter((r) => r.nodeId).map((r) => r.nodeId)), ...dirWorkIdsOf(d.task && d.task.direction, workRel), ...dirNodeIdsOf(d.task && d.task.direction, ids)]

export { makeVerify, TIME_HEAD, timeNoteOf, SIDE_ACT_HEAD, sideActNoteOf, withoutWeek, scanTrace, deniedHalt, UNTRACED_HEAD, unwrapShellOf, stripInlinePatterns, forbiddenPats, setGuardExtra, guardExtraOf, PKG_NAME, contentHits, datedIn, evalsLogged, evalsDistinct, noLogTried, lostVersions, summaryOf, notesOf, isHalfOf, runNodeProc, fixedSideOf, shortShareOf, sideFlowIssue, sideFlowIssueOfSt, sideFlowCfgOf, SIDE_FLOW, extSurfaceOf, extFlagIssue, EXT_FLAG_HEAD, replicaExtOf, replicaExtArgsOf, replayExtOf, boardMeanOf, extBoardMeansOf, REPLICA_EXT, evalLines, dirWorkIdsOf, dirNodeIdsOf, allowWorkOf }
export default makeVerify
