import fs from 'fs'
import path from 'path'
import mdQuote from 'wsemi/src/mdQuote.mjs'
import mdTable from 'wsemi/src/mdTable.mjs'
import strOneline from 'wsemi/src/strOneline.mjs'
import { settingsOrExit, cliGuard } from '../cfg.mjs'
import { timePOf } from '../eval/score.mjs'
import { pTextOf } from '../eval/timeStat.mjs'
import { phaseCountOfMetrics, phaseCountOfAll, phaseText } from '../eval/cfgNum.mjs'
import { guardEntry } from '../domain/agentEntries.mjs'
import { rsiNumOf } from '../arsi/rsiNums.mjs'
import { UNTRACED_HEAD } from '../arsi/agentLog.mjs'
import { writeTextReq, readDocOrNull } from '../arsi/files.mjs'
import { parseEvalRows } from '../domain/evalRows.mjs'

//agent(ARSI_AGENT_ROLE = node / dream)⇒ 帶 --out(寫出 DIGEST.md)者拒跑(離開碼 2; 規則 R-RUN-11); 只印出者照常
guardEntry('roundDigest')
//命令列只認 [輪次] 與 --out(TOOL_FLAGS.roundDigest): 未列之旗標、等號、重複、多餘之位置引數一律拒收(離開碼 2; 於讀設定與任何寫入之前; 訊息固定、不帶輸入值)
cliGuard('roundDigest')

//唯讀: 某一輪之一頁摘要(不含回測期數字; 只讀輪次結果檔、節點文件、做夢文件與各工作夾之 .evals.log)
//  node tools/roundDigest.mjs [輪次(預設最近一輪)] [--out]     --out: 另存為 rsi/rounds/rNNN/DIGEST.md
//  用途: 無人監控(排程執行)時, 回來看這一頁即知該輪做了什麼、有無異常、下一輪要做什麼
let st = settingsOrExit()
let rel = (p) => path.relative(st.FD_ROOT, p).replace(/\\/g, '/')
let nd = st.records.nodeDir
let dd = st.records.dreamDir || path.join(path.dirname(nd), 'dreams')
//broken, 讀不成之文件之檔名: 不列入摘要, 於標題之下列出(否則該節點或該輪之做夢看似不存在)
let broken = []
let readDoc = (fp) => readDocOrNull(fp, (name) => broken.push(name))
let docs = fs.readdirSync(nd).filter((f) => f.endsWith('.json')).map((f) => readDoc(path.join(nd, f))).filter(Boolean)
//輪次(位置引數; 已於上之 cliGuard 檢查為正整數〔TOOL_FLAGS.roundDigest.pos〕, 此處取轉換值 —— K4): 給了而該輪不存在(無輪次結果檔、無做夢文件、無該輪之節點文件)⇒ 拒收(離開碼 2; 訊息固定、不帶輸入值; 排程第 607 項)
//  原: 值不驗 —— `r003`、`abc` 等不是數字者被忽略而靜默改為最近一輪; 不存在之輪次印一份空摘要
let argRound = process.argv.slice(2).find((a) => !a.startsWith('--'))
let round = argRound !== undefined ? rsiNumOf(argRound, 'posInt') : Math.max(...docs.map((d) => d.round || 0))
let rn = `r${String(round).padStart(3, '0')}`
let fdRound = path.join(st.rsi.root, 'rounds', rn)
let R = readDoc(path.join(fdRound, 'ROUND.json'))
let dream = readDoc(path.join(dd, `${rn}.json`))
//該輪之輪次結果檔或做夢文件在而讀不成者, 該輪仍存在(照印, 列出檔名)
let hasRound = R || dream || broken.some((name) => name === 'ROUND.json' || name === `${rn}.json`) || docs.some((d) => d.round === round)
if (argRound !== undefined && !hasRound) {
    console.log('invalid round: must be a round that exists (a round result, a dream document or a node document of that round)')
    process.exit(2)
}
let out = []
let P = (s = '') => out.push(s)
//PL, 含外來文字(節點與做夢 agent、輪次結果檔所寫)之一列: 整列併為一行 ⇒ 值內之換行不得成為標題、清單或圍欄(規則 R-REC-56)
let PL = (s) => P(strOneline(s))
//cut, 外來文字併為一行並限長(逾者補 ...)
let cut = (x, n) => strOneline(String(x || ''), n)
PL(`# ${rn} 摘要${R ? `(${R.at};${R.wallMin} 分)` : '(輪次尚未結束或無 ROUND.json)'}`)
P('')
if (broken.length) {
    PL(`**讀不到或非 JSON 而未列入之文件 ${broken.length} 份**:${broken.join('、')}`)
    P('')
}
//0. 白話摘要(做夢所寫, 給使用者; 規則 R-REC-16): 只讀這一段即知現況; 其後為迴圈之機械摘要
{
    let plain = dream && dream.synthesis && typeof dream.synthesis.plain === 'string' ? dream.synthesis.plain.trim() : ''
    if (plain && ![0xFF08, 0x28].includes(plain.charCodeAt(0))) {
        P('## 白話摘要(做夢所寫)')
        P('')
        P(mdQuote(plain)) //可為多行: 整段引用
        P('')
    }
    let lines = (R && R.hook && R.hook.lines) || []
    //量尺之並列與側別讀數之警示(規則 R-REC-49、R-REC-50): 輪末摘要有其列者才取(無者與改前逐字相同)
    let facts = [/^整體研判/, /^向外飽和/, /^額度/, /^改進項/, /^做夢之操作稽核/, /^量尺\(並列/, /^側別讀數之警示/].map((re) => lines.find((l) => re.test(l))).filter(Boolean)
    if (R) {
        P('## 一眼看完(迴圈之機械摘要)')
        P('')
        PL(`- 本輪 ${R.wallMin} 分;節點執行 ${R.summary ? R.summary.nExecuted : '—'}、錯誤 ${R.summary ? R.summary.nError : '—'};輪末回調 ${R.hook && R.hook.failed ? '**失敗**' : '正常'}`)
        //只做夢輪次(規則 R-RUN-9): 主控要求、本輪無節點; 要求之原文(截短)
        if (R.dreamOnly && typeof R.dreamOnly.why === 'string') {
            PL(`- **只做夢輪次**(主控要求;本輪無節點、審計 0):${cut(R.dreamOnly.why, 300)}`)
        }
        for (let f of facts) {
            PL(`- ${f}`)
        }
        P('')
    }
}
//1. 節點
let rows = docs.filter((d) => d.round === round).sort((a, b) => a.nodeId.localeCompare(b.nodeId))
let hex = /\b[0-9a-f]{20}\b/g
P('## 節點')
P('')
//評估期 = 回測期; 欄為回測期之 S / 階梯、七相位平均 / 最差相位、組成對照(同側同活躍度虛無)之超額與可重現比例、換種子與同分次序之 S
let heads = ['節點', '類型', '臂(←起點)', '回測期 S / 階梯', `${phaseText(phaseCountOfAll(rows.map((d) => phaseCountOfMetrics(d.harness && d.harness.raw && d.harness.raw.metrics)), st.eval), '相位')}平均 / 最差相位`, '組成對照之超額 / p / 時間誤差之 p / 可重現', '換種子與同分次序之 S', 'agent 秒', '評估(完整 / 相異選集)', '迴圈檢查', '方向指定之選集指紋', '共用工具', '試驗']
let f1 = (x) => (typeof x === 'number' ? x.toFixed(1) : '—')
//tableRows, 節點表之各列: 經 mdTable 逐格轉換(迴圈檢查之文字引用 agent 所下之指令, 可含豎線與換行; 規則 R-REC-56)
let tableRows = []
let nFullAll = 0
let nSelAll = 0
let nBadAll = 0
for (let d of rows) {
    let h = d.harness || {}
    let ck = h.checks || {}
    let wd = path.join(st.records.workDir, d.nodeId)
    let evs = []
    try {
        let ev = parseEvalRows(fs.readFileSync(path.join(wd, '.evals.log'), 'utf8').split('\n'))
        evs = ev.rows
        nBadAll += ev.nBad
    }
    catch (err) {}
    let full = evs.filter((e) => e.ok === true && e.mode === 'full')
    let sel = new Set(full.map((e) => e.selHash).filter(Boolean))
    nFullAll += full.length
    nSelAll += sel.size
    //來源方向之文字內指定之選集指紋(20 位十六進位), 是否出現在本節點之評估紀錄內
    let dir = d.task && d.task.direction ? `${d.task.direction.rationale || ''} ${d.task.direction.expect || ''}` : ''
    let want = [...new Set(dir.match(hex) || [])]
    let got = new Set(evs.map((e) => e.selHash).filter(Boolean))
    let hit = want.filter((x) => got.has(x))
    let reused = ((d.code && d.code.reused) || []).map(String)
    let tb = reused.filter((s) => /toolbox/i.test(s)).length
    let issues = (ck.issues || []).map(String)
    let mm = h.raw && h.raw.metrics
    let ns = mm && mm.nullSideAct
    let sd = h.raw && Array.isArray(h.raw.seedS) && h.raw.seedS.length ? h.raw.seedS.map((v) => f1(v)).join(' / ') : '—'
    tableRows.push([
        `\`${d.nodeId.slice(0, 8)}\``,
        d.task && d.task.type === 'verify' ? '驗證' : '探索',
        `${d.spec.arms.join(' + ')}${d.spec.base ? ` ←${d.spec.base.slice(0, 8)}` : ''}`,
        h.score ? `**${h.score.S}** / ${h.score.ladder}` : '—',
        mm && mm.op ? `${f1(mm.op.eqYr.mean)} / ${f1(mm.op.eqYr.min)}` : '—',
        ns ? `${f1(ns.excess)} / ${ns.p} / ${pTextOf(timePOf(ns))} / ${typeof ns.share === 'number' ? `${Math.round(ns.share * 100)}%` : '—'}` : '—',
        sd,
        `${d.agent && d.agent.durationSec}`,
        `${evs.length}(${full.length} / ${sel.size})`,
        issues.length ? issues.map((s) => strOneline(s, 60)).join(';') : '無異常',
        want.length ? `${hit.length} / ${want.length} 個出現於評估紀錄` : '—',
        `${tb ? `引用 ${tb} 項` : '未引用'}${d.code && Array.isArray(d.code.shareable) && d.code.shareable.length ? `;自報 ${d.code.shareable.length}` : ''}`,
        d.task && d.task.trial ? `${d.task.trial.id}/${d.task.trial.variant}` : '—',
    ])
}
P(mdTable(heads, tableRows))
P('')
P(`完整評估 ${nFullAll} 次、相異選集 ${nSelAll} 個(比 ${nSelAll ? (nFullAll / nSelAll).toFixed(2) : '—'})。${nBadAll ? `(評估紀錄有 ${nBadAll} 列無法解析,已略過)` : ''}`)
if (R && R.nodes) {
    let bad = R.nodes.filter((n) => n.status !== 'executed')
    if (bad.length) {
        PL(`未交付可評估成品之節點 ${bad.length} 個:${bad.map((n) => `\`${n.id.slice(0, 8)}\`(${n.error || n.status})`).join(';')}`)
    }
}
P('')
//2. 迴圈之輪末摘要(原文)
P('## 迴圈之輪末摘要')
P('')
if (R && R.hook) {
    PL(`- 輪末回調:${R.hook.failed ? '**失敗**' : '正常'}${(R.hook.errors || []).length ? `;錯誤:${cut(R.hook.errors.join(';'), 300)}` : ''}`)
    for (let l of R.hook.lines || []) {
        PL(`- ${cut(l, 400)}`)
    }
    if (R.resources) {
        PL(`- 資源:CPU 平均 ${R.resources.cpuMean}%、最高 ${R.resources.cpuPeak}%;已用記憶體最高 ${R.resources.ramPeakGB} GB;超過上限之取樣 CPU ${R.resources.overCpu} / 記憶體 ${R.resources.overRam}`)
    }
}
else {
    P('(無)')
}
P('')
//3. 做夢: 審計、前次方向之回顧、下一輪之方向、改進項、擴建
P('## 做夢')
P('')
if (dream) {
    let au = dream.audits || []
    PL(`- 審計:${au.map((a) => `\`${String(a.nodeId).slice(0, 8)}\` ${a.trust}/${a.action}`).join('、') || '無'}`)
    let syn = dream.synthesis || {}
    for (let p of syn.prevDirections || []) {
        PL(`- 前次方向 ${Array.isArray(p.arms) ? p.arms.join(' + ') : ''}:**${p.verdict}** —— ${cut(p.note || p.why, 160)}`)
    }
    let g = dream.guidance || {}
    P('')
    P('下一輪之方向:')
    P('')
    for (let [i, x] of (g.directions || []).entries()) {
        PL(`${i + 1}. 〔${x.type === 'verify' ? '驗證' : '探索'}〕${(x.arms || []).join(' + ')}${x.base ? ` ←${String(x.base).slice(0, 8)}` : ''}${x.claim ? `;主張:${cut(x.claim, 140)}` : ''} —— ${cut(x.rationale, 200)}`)
    }
    P('')
    let imp = g.improvements || []
    P(`改進項 ${imp.length} 筆${imp.length ? ':' : ''}`)
    for (let x of imp) {
        PL(`- 〔${x.kind}〕${cut(x.target, 80)}:${cut(x.what || x.change || x.spec, 220)}`)
    }
    let ex = dream.expansion || []
    if (ex.length) {
        P('')
        PL(`擴建 ${ex.length} 項:${ex.map((x) => `${x.decision} ${cut(x.item, 40)}`).join(';')}`)
    }
    let tr = dream.harness && dream.harness.trace
    //「操作稽核未涵蓋」之段(做夢由 codex / antigravity 執行者)不計為觸及禁區之項(同 domain.mjs 輪次摘要之口徑): 另列段數; 無此類者本列與既有相同
    let trHit = tr ? (tr.issues || []).filter((s) => !String(s).startsWith(UNTRACED_HEAD)) : []
    let trUn = tr ? (tr.issues || []).filter((s) => String(s).startsWith(UNTRACED_HEAD)) : []
    P('')
    PL(`做夢之操作稽核:${trHit.length ? `**${trHit.length} 項** —— ${trHit.map((s) => cut(s, 120)).join(';')}` : '0 項'}${trUn.length ? `;${UNTRACED_HEAD} ${trUn.length} 段(不計為觸及禁區):${trUn.map((s) => cut(s, 120)).join(';')}` : ''}${tr && (tr.inlineNotes || []).length ? `;待核對 ${tr.inlineNotes.length} 處(內嵌腳本之比對式含禁區字樣,不計為觸及禁區):${tr.inlineNotes.map((s) => cut(s, 80)).join('、')}` : ''}${dream.harness && dream.harness.toolbox ? `;共用工具區:${dream.harness.toolbox.ok ? '檢查通過' : '有問題'}(還原 ${(dream.harness.toolbox.reverted || []).length} 檔)` : ''};做夢耗時 ${dream.agent && dream.agent.durationSec ? dream.agent.durationSec : '—'} 秒`)
}
else {
    P('(做夢文件尚未產生)')
}
P('')
//4. 樹之現況(回測期之階梯分佈與 S 最高之前 3 個)
let cnt = {}
for (let d of docs) {
    let f = d.harness && d.harness.score ? `階梯 ${d.harness.score.ladder}` : '無分數'
    cnt[f] = (cnt[f] || 0) + 1
}
P(`## 樹之現況`)
P('')
PL(`${docs.length} 個節點:${Object.keys(cnt).sort().map((k) => `${k} × ${cnt[k]}`).join('、')}`)
let top = docs.filter((d) => d.harness && d.harness.score && !(d.harness.score.flags && d.harness.score.flags.vetoed)).sort((a, b) => b.harness.score.S - a.harness.score.S).slice(0, 3)
if (top.length) {
    P('')
    PL(`回測期 S 最高者:${top.map((d) => {
        let ns = d.harness.raw && d.harness.raw.metrics && d.harness.raw.metrics.nullSideAct; return `\`${d.nodeId.slice(0, 8)}\`(${d.spec.arms.join(' + ')})S ${d.harness.score.S}、階梯 ${d.harness.score.ladder}${ns && typeof ns.share === 'number' ? `、組成可重現 ${Math.round(ns.share * 100)}%` : ''}`
    }).join(';')}`)
}
let text = out.join('\n') + '\n'
console.log(text)
if (process.argv.includes('--out')) {
    let fp = path.join(fdRound, 'DIGEST.md')
    writeTextReq(fp, text, 'can not write DIGEST.md')
    console.log(`→ ${rel(fp)}`)
}
