import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import mdGetSections from 'wsemi/src/mdGetSections.mjs'
import { PROPOSAL_KINDS, renderProposals } from 'w-recursi/src/search/governance.mjs'
import { getSettings } from '../src/cfg.mjs'
import { specHash } from '../src/engineApi.mjs'
import { makeTexts } from '../src/domain/texts.mjs'
import { renderNodeMd, renderDreamMd, armProposalLine } from '../src/arsi/records.mjs'
import { UNTRACED_HEAD } from '../src/arsi/agentLog.mjs'
import { extSurfaceOf } from '../src/domain/verify.mjs'
import { makeToolboxRules, TB_TRIGGER } from '../src/domain/toolboxRules.mjs'
import { archiveExperience } from '../src/domain/archiveDocs.mjs'
import { makeTmp } from './tools/synthLedger.mjs'
import { makeSynthProject, runEntry } from './tools/synthProject.mjs'


//迴圈所寫之 Markdown(規則 R-REC-56): 值為 agent、做夢、成品或目錄所寫之文字者, 其內之豎線、換行、反引號、標題、圍欄、控制字元不得改變文件之結構
//  判準(不取自被測物之輸出): ①標題之清單與給一般文字時相同 ②表格每列之欄數 = 欄名之欄數, 且該值所在之格讀回後含原文之各段 ③其後之章節仍在
describe('迴圈所寫之 Markdown:外來文字不改變文件之結構', function () {
    let t
    before(() => {
        t = makeTmp('mdOutput')
    })
    after(() => {
        t.cleanup()
    })

    //H, 敵意文字: 豎線、換行(LF 與 CRLF)、沒有成對之反引號、一級與二級標題、沒有關閉之圍欄、控制字元、另一列表格
    let H = (s) => `${s} cat x | head -5 | grep \`ctx\n# 大標\n## 2. 假章\n\`\`\`js\nlet a = 1 \u0007\r\n| c | d |`
    //ONE, 同一段文字併為一行(參考值: 連續空白為一個空格、去頭尾)
    let ONE = (s) => H(s).split(/\s+/).join(' ')
    //CUT, 取前 n 字(逾者補 ...)
    let CUT = (s, n) => (s.length > n ? `${s.slice(0, n)}...` : s)
    let titles = (md) => mdGetSections(md, { level: 6 }).map((x) => `${x.level} ${x.title}`)
    //cellsOf, 表格一列之各格(\| 為格內之豎線): 逐字拆, 不用被測之函數
    let cellsOf = (l) => {
        assert(l.startsWith('| ') && l.endsWith(' |'), l)
        let r = ['']
        let s = l.slice(2, -2)
        for (let i = 0; i < s.length; i++) {
            if (s[i] === '\\' && s[i + 1] === '|') {
                r[r.length - 1] += '|'
                i++
            }
            else if (s[i] === '|') {
                r.push('')
            }
            else {
                r[r.length - 1] += s[i]
            }
        }
        return r.map((x) => x.trim())
    }
    //tableOf, 以欄名列之起首找表 ⇒ { heads, rows }(至空行為止; 每列之欄數須與欄名相同)
    let tableOf = (md, head) => {
        let ls = md.split('\n')
        let i = ls.findIndex((l) => l.startsWith(head))
        assert(i >= 0, `無此表: ${head}`)
        let heads = cellsOf(ls[i])
        assert(ls[i - 1] === undefined || ls[i - 1] === '', '表格之前須有空行')
        assert.match(ls[i + 1], /^\|( --- \|)+$/)
        let rows = []
        for (let j = i + 2; j < ls.length && ls[j] !== ''; j++) {
            rows.push(cellsOf(ls[j]))
        }
        assert.deepEqual(rows.map((r) => r.length), rows.map(() => heads.length), `${head}: 每列之欄數`)
        return { heads, rows }
    }

    //walk, 遞迴走訪一份文件: 每個字串葉節點以 f(值, 路徑) 換之(不手列欄位 ⇒ 夾具內之字串欄全部走到)
    let walk = (o, f, p = '') => {
        if (typeof o === 'string') {
            return f(o, p)
        }
        if (Array.isArray(o)) {
            return o.map((x, i) => walk(x, f, `${p}[${i}]`))
        }
        return o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, walk(v, f, p ? `${p}.${k}` : k)])) : o
    }
    let leavesOf = (o) => {
        let r = []
        walk(o, (v, p) => {
            r.push(p)
            return v
        })
        return r
    }
    //HS, 各種敵意文字: 除 H 外, 另有「值之起首即為標題、圍欄、空行與表格之分隔列」與「單獨之 CR、U+2028 換行」
    let HS = {
        mixed: H,
        headFirst: (s) => `# 大標\n${s}\n## 2. 假章`,
        fenceFirst: (s) => `\`\`\`js\n${s}`,
        blankFirst: (s) => `\n\n## 2. 假章\n\n| a |\n| --- |\n| ${s} |\n`,
        crAndLs: (s) => `${s}\r\r## 2. 假章\u{2028}\`\`\`\u{2028}| x`,
    }
    //shapeOf, 文件之結構: 各章節之層級(依序)與各表之 [欄數, 列數](每列之欄數須與欄名相同; 頂層之程式碼區塊內者不計, 該區塊須有關閉)
    let shapeOf = (md) => {
        let ls = md.split('\n')
        let tables = []
        let fence = ''
        ls.forEach((l, i) => {
            if (fence !== '') {
                fence = /^`+$/.test(l) && l.length >= fence.length ? '' : fence
                return
            }
            fence = (/^(`{3,})[^`]*$/.exec(l) || [])[1] || ''
            if (/^\|( --- \|)+$/.test(l)) {
                let n = cellsOf(ls[i - 1]).length
                let j = i + 1
                for (; j < ls.length && ls[j] !== ''; j++) {
                    assert.equal(cellsOf(ls[j]).length, n, `第 ${j + 1} 行之欄數: ${ls[j]}`)
                }
                tables.push([n, j - i - 1])
            }
        })
        assert.equal(fence, '', '頂層之程式碼區塊皆有關閉')
        return { levels: mdGetSections(md, { level: 6 }).map((x) => x.level), tables }
    }

    let st0 = getSettings()
    let st = { ...st0, rsi: { ...st0.rsi, guides: false } }
    let texts = makeTexts({ st, FD_ROOT: st.FD_ROOT })
    let toolbox = { dir: 'rsi/toolbox', index: 'rsi/toolbox/README.md', indexName: 'README.md', nTools: 3 }
    let arm = { id: 'A04_act', layer: 'A', layerName: 'A 資格', title: '活躍度', desc: '近期有進場者', grid: null }
    let armsOf = (f) => [{ ...arm, layerName: f(arm.layerName), title: f(arm.title), desc: f(arm.desc), grid: { g: [1, 2] } }, { ...arm, id: 'B14_pitKey' }]
    let prop = (f) => ({ kind: 'new', layer: 'A', title: f('新臂名稱'), mechanism: f('只看近窗之勝率'), boundary: f('與 A04 不同'), evidence: f('節點 a1'), sources: ['aaaabbbb'] })

    describe('任務書', () => {
        let nodeBrief = (f) => texts.nodeBrief({
            workDir: path.join(st.records.workDir, 'nodeX'),
            task: { goal: 'g', type: 'verify', claim: f('主張甲'), arms: armsOf(f), base: { nodeId: 'n0aaaaaaaaaaaaaa', S: 1.5, ladder: 1, doc: 'rsi/records/nodes/n0.md', inactiveArms: [f('A02_off'), 'A03_off'] }, refs: [{ path: f('rsi/ref/a.md'), why: f('參考理由') }, { path: 'rsi/ref/b.md', why: '第二份' }], direction: { round: 3, doc: 'd.md', rationale: f('依據乙'), expect: f('預期丙') }, toolbox, addBrief: f('加派說明') },
            round: 7,
            nodeId: 'nodeX',
            attempt: 2,
            rework: f('請補對照'),
            prevDoc: { attempt: 1 },
        })
        let ctxNode = (o) => ({ nodeId: 'n1aaaaaaaaaaaaaa', arms: ['A04_act'], base: null, S: -12.3, worst: -30.1, excess: 8.2, ladder: 0, vetoed: false, claimedS: -12.3, nEvals: 6, nFull: 4, nFullSel: 4, issues: [], from: null, type: 'explore', docMd: 'rsi/records/nodes/n1.md', workDir: 'rsi/work/n1', ...o })
        let dreamBrief = (f, issues = [f('讀取他節點之工作夾:')]) => texts.dreamBrief({ round: 7, nodeIds: ['n1aaaaaaaaaaaaaa'], reworkedIds: [], workDir: path.join(st.records.workDir, 'dream_r007'), context: { nodes: [ctxNode({ issues }), ctxNode({ nodeId: 'n2bbbbbbbbbbbbbb' })], failed: [{ nodeId: 'n3cccccccccccccc', arms: [f('A05_x'), 'B14_pitKey'], error: f('逾時未交付') }], refs: [{ path: 'x.md', why: f('做夢文件') }, { path: f('rsi/dream/y.md'), why: '第二份' }], prevDirections: [], maxDirections: 7, extra: '2. 更新文件', toolbox: { ...toolbox, shareable: [{ nodeId: 'n1aaaaaaaaaa', file: f('seat.mjs'), what: f('依側配席') }] }, armProposals: { fromNodes: [{ ...prop(f), nodeId: 'n1aaaaaaaaaaaaaa' }] }, request: { why: f('主控要做之事'), dreamOnly: false } } })
        let plain = (s) => s

        it('節點任務書:方向之主張、依據、預期、加派說明、重做要求含假標題與沒有關閉之圍欄 ⇒ 各章與給一般文字時相同(原:§2 ~ §4 與加派一節不見、多出假章)', () => {
            let s = nodeBrief(H)
            assert.deepEqual(titles(s), titles(nodeBrief(plain)))
            assert(titles(s).some((x) => x === '2 2. 起點') && titles(s).some((x) => x.startsWith('2 9. 本次為重做')), '對照: 所述之章確實在')
            let ls = s.split('\n')
            for (let l of [`- **待驗之主張**:${ONE('主張甲')}`, `- **依據**:${ONE('依據乙')}`, `- **預期與判定方式**:${ONE('預期丙')}`]) {
                assert(ls.includes(l), l)
            }
            //加派說明、重做要求: 整段引用, 逐行原文(只加引用記號)
            for (let v of ['加派說明', '請補對照']) {
                let q = H(v).split(/\r?\n/).map((l) => `> ${l}`)
                let i = ls.indexOf(q[0])
                assert(i > 0, q[0])
                assert.deepEqual([ls[i - 1], ...ls.slice(i, i + q.length), ls[i + q.length]], ['', ...q, ''], `${v}: 引用之前後須有空行`)
            }
        })

        it('節點任務書 §1:臂之層名、名稱、機制說明(取自臂目錄)含假標題與沒有關閉之圍欄 ⇒ 前二者併為一行、說明為該項之內之引用,其後之格點與其餘之臂仍各為一項(原:§1 之後各章不見、多出假章)', () => {
            let ls = nodeBrief(H).split('\n')
            let i = ls.indexOf(`- **A04_act**(${ONE('A 資格')})${ONE('活躍度')}:`)
            assert(i > 0, ls.slice(0, 20).join('\n'))
            let q = H('近期有進場者').split(/\r?\n/).map((l) => `  > ${l}`)
            let rest = ['  - 建議格點(可自行增減): {"g":[1,2]}', '- **B14_pitKey**(A 資格)活躍度:', '  > 近期有進場者', '']
            assert.deepEqual(ls.slice(i + 1, i + 1 + q.length + rest.length), [...q, ...rest])
            //目錄未寫機制說明者: 不留空引用
            let ls2 = nodeBrief((s) => (s === arm.desc ? '' : s)).split('\n')
            let j = ls2.indexOf('- **A04_act**(A 資格)活躍度:')
            assert.equal(ls2[j + 1], rest[0])
        })

        it('節點任務書 §2 與參考一節:起點之未作用臂 id、參考之路徑與理由含換行、假標題與沒有關閉之圍欄 ⇒ 各併為一行、其後之項目與章節仍在(原:起點之句斷在中間、多出假章)', () => {
            let ls = nodeBrief(H).split('\n')
            let i = ls.findIndex((l) => l.startsWith('- 起點節點 `n0aaaaaaaaaaaaaa`'))
            assert(i > 0)
            assert(ls[i].endsWith(`起點所指派之臂中 ${ONE('A02_off')}、A03_off 於其交付版未作用(試過後關閉),起點之成績不含該臂。`), ls[i])
            let j = ls.indexOf(`- \`${ONE('rsi/ref/a.md')}\`:${ONE('參考理由')}`)
            assert(j > i, '參考之路徑與理由各併為一行')
            assert.equal(ls[j + 1], '- `rsi/ref/b.md`:第二份', '其後之一項不受影響')
            //給一般文字者逐字為原文(只併換行, 不改引用、不加長)
            let lp = nodeBrief(plain).split('\n')
            assert(lp.includes('- `rsi/ref/a.md`:參考理由') && lp.some((l) => l.includes('起點所指派之臂中 A02_off、A03_off 於其交付版未作用')))
        })

        it('做夢任務書:未交付節點之臂 id 與錯誤、參考之路徑含換行、假標題與沒有關閉之圍欄 ⇒ 各併為一行、其後之文字仍在同一行(原:該句斷在中間、多出假章)', () => {
            let ls = dreamBrief(H).split('\n')
            assert(ls.includes(`本輪另有 1 個節點未交付可評估之成品(不在審計範圍;下輪可能重派):\`n3cccccc\`(${ONE('A05_x')}+B14_pitKey:${ONE('逾時未交付')})。彙整時可提及原因。`), ls.filter((l) => l.includes('n3cccccc')).join('\n'))
            let j = ls.indexOf(`- \`x.md\`:${ONE('做夢文件')}`)
            assert(j > 0)
            assert.equal(ls[j + 1], `- \`${ONE('rsi/dream/y.md')}\`:第二份`)
        })

        it('做夢任務書 §1 之表:迴圈檢查之文字含豎線與換行 ⇒ 13 欄齊全、節點文件與工作夾兩欄在原位、該格讀回為原文(原:其後各欄被擠掉、表格斷列)', () => {
            let s = dreamBrief(H)
            assert.deepEqual(titles(s), titles(dreamBrief(plain)))
            let { heads, rows } = tableOf(s, '| 節點 | 臂 |')
            assert.deepEqual([heads.length, rows.length], [13, 2])
            assert.deepEqual(heads.slice(-3), ['迴圈檢查', '節點文件', '工作夾'])
            assert.deepEqual(rows[0].slice(-3), [ONE('讀取他節點之工作夾:'), '`rsi/records/nodes/n1.md`', '`rsi/work/n1/`'])
            assert.deepEqual(rows[1].slice(0, 1).concat(rows[1].slice(-3)), ['`n2bbbbbbbbbbbbbb`', '無異常', '`rsi/records/nodes/n1.md`', '`rsi/work/n1/`'], '其後之列不受影響')
        })

        it('做夢任務書:主控之要求為引用;參考之說明、節點之提案與自報之輔助併為一行(後二者截長並補 ...)', () => {
            let ls = dreamBrief(H).split('\n')
            let q = H('主控要做之事').split(/\r?\n/).map((l) => `> ${l}`)
            let i = ls.indexOf(q[0])
            assert.deepEqual([ls[i - 1], ...ls.slice(i, i + q.length), ls[i + q.length]], ['', ...q, ''])
            assert(ls.includes(`- \`x.md\`:${ONE('做夢文件')}`))
            let p = ls.find((l) => l.startsWith('  - 本輪節點之提案'))
            assert(p.endsWith(`\`n1aaaaaa\` ${armProposalLine(prop(H)).slice(0, 200)}...`), p)
            let r = ls.find((l) => l.startsWith('   - 本輪節點自報'))
            assert(r.endsWith(`\`n1aaaaaa\` ${ONE('seat.mjs')}(${ONE('依側配席')})`), r)
            assert(dreamBrief((s) => s.repeat(30)).includes(`(${'依側配席'.repeat(20)}...)`), '自報之說明取前 80 字')
        })

        it('加派說明與主控之要求之引用:空行為 >;單獨之 CR 與 U+2028 亦是換行(其後之標題不脫離引用)', () => {
            let f = (s) => `${s}\r# 大標\n\n第二段\u{2028}## 2. 假章`
            let q = ['> # 大標', '>', '> 第二段', '> ## 2. 假章', '']
            for (let [s, head] of [[nodeBrief(f), '> 加派說明'], [dreamBrief(f), '> 主控要做之事']]) {
                let ls = s.split('\n')
                let i = ls.indexOf(head)
                assert.deepEqual(ls.slice(i + 1, i + 6), q, head)
            }
        })
    })

    describe('節點文件與做夢文件', () => {
        let at = '2026-02-03T00:00:00.000Z'
        let nodeDoc = (f) => ({ nodeId: 'n1aaaaaaaaaaaaaa', round: 1, attempt: 1, status: 'verified', createdAt: at, spec: { arms: ['A01_nt'], base: null }, task: { goal: f('任務目標'), type: 'explore', claim: f('主張甲'), rework: f('請補對照'), refs: [] }, agent: null, plan: { target: 't', approach: 'a', hypotheses: [f('假設甲'), '假設乙'] }, code: { artifact: 'pick.mjs' }, results: { claimed: { 'S': 1.23456, 'note': f('自報'), 'empty': '', 'k|x': 2 }, experiments: [{ what: f('變體 A'), outcome: f('S 12') }] }, conclusion: { outcome: 'neutral', summary: 's', findings: [f('發現甲')], limitations: [f('限制甲')], nextIdeas: [], armProposals: [prop(f)] }, harness: { ok: true, summary: [{ key: 'S', label: '分數', value: 1.5 }, { key: 'note', label: f('說明'), value: f('值') }], notes: [], score: { S: 1.5, ladder: 1 }, checks: { issues: [] } }, audit: { round: 1, trust: 'trusted', action: 'accept', evidence: [f('證據甲')], issues: [f('問題甲')] } })
        let dreamDoc = (f) => ({ round: 3, createdAt: at, agent: null, scope: { nodes: ['n1'] }, audits: [{ nodeId: 'n1aaaaaaaaaaaaaa', trust: 'a|b', action: 'accept', issues: [f('問題甲'), '問題乙'], evidence: [f('證據甲')] }], synthesis: { summary: f('綜合摘要'), worked: [f('有效甲')], failed: [], patterns: [], prevDirections: [] }, guidance: { directions: [], avoid: [f('避免甲')], openQuestions: [], improvements: [], armProposals: [prop(f)] }, expansion: [], docsUpdated: [], harness: { text: f('執行') } })

        it('節點文件:任務目標與重做要求為引用(重做要求之標籤自成一行)、清單與實驗紀錄各項一行、績效表欄數不變', () => {
            let s = renderNodeMd(nodeDoc(H))
            assert.deepEqual(titles(s), titles(renderNodeMd(nodeDoc((x) => x))))
            let ls = s.split('\n')
            for (let l of [`- ${ONE('假設甲')}`, '- 假設乙', `- ${ONE('發現甲')}`, `- ${ONE('限制甲')}`, `- ${ONE('證據甲')}`, `- ${ONE('問題甲')}`, `1. ${ONE('變體 A')} → ${ONE('S 12')}`, `任務類型: **探索**(explore);待驗之主張: ${ONE('主張甲')}`]) {
                assert(ls.includes(l), `${l}\n${s}`)
            }
            let i = ls.indexOf('**重做要求(來自做夢審計)**:')
            assert.deepEqual(ls.slice(i + 1, i + 3), ['', `> ${H('請補對照').split('\n')[0]}`])
            assert(ls.includes(`> ${H('任務目標').split('\n')[0]}`))
            assert.deepEqual(tableOf(s, '| 項 |').rows, [['分數', '1.2346', '1.5'], [ONE('說明'), ONE('自報'), ONE('值')], ['empty', '—', '—'], ['k|x', '2', '—']])
        })

        it('做夢文件:綜合摘要為引用(其後之章仍在)、審計表欄數不變;執行結果之 JSON 區塊可讀回原物件(值含圍欄字樣亦同)', () => {
            let s = renderDreamMd(dreamDoc(H))
            assert.deepEqual(titles(s), titles(renderDreamMd(dreamDoc((x) => x))))
            assert(titles(s).includes('2 3. 給下一輪之方向'), '對照: 其後之章確實在')
            assert.deepEqual(tableOf(s, '| 節點 | 可信度 |').rows, [['n1aaaaaaaa', 'a|b', 'accept', '2']])
            assert(s.includes(`\n\n> ${H('綜合摘要').split('\n')[0]}\n> # 大標\n`))
            let sec = mdGetSections(s).at(-1)
            assert(sec.title.endsWith('迴圈之執行結果'))
            let ls = sec.body.trim().split('\n')
            assert.deepEqual([ls[0], ls.at(-1)], ['````json', '````'], '圍欄比內容最長之反引號(三個)多一個')
            assert(!ls.slice(1, -1).some((l) => l.startsWith(ls.at(-1))))
            assert.deepEqual(JSON.parse(ls.slice(1, -1).join('\n')), { text: H('執行') })
            assert.equal(renderDreamMd(dreamDoc((x) => x)).split('```json\n')[1], `${JSON.stringify({ text: '執行' }, null, 1)}\n\`\`\`\n`, '一般之值: 區塊逐字為三個反引號')
        })

        //fullNode、fullDream, 全欄之夾具: 渲染所讀之欄皆有值(由下方「夾具之完備」一案核對), 各欄之值相異
        let fullNode = {
            nodeId: 'n1aaaaaaaaaaaaaa',
            round: 1,
            attempt: 1,
            status: 'verified',
            createdAt: at,
            updatedAt: at,
            spec: { arms: ['A01_nt', 'B14_pitKey'], base: 'n0bbbbbbbbbbbbbb' },
            task: { goal: '目標之文', type: 'explore', claim: '主張之文', rework: '重做之文', trial: { id: 'T1', variant: 'A' }, refs: [{ nodeId: 'n2cccccccccccccc', why: '參考一之文' }, { dream: '前次做夢', why: '參考二之文' }, { file: 'x.md', why: '參考三之文' }, { path: 'y.md', why: '參考四之文' }] },
            agent: { kind: 'opencode', model: '模型名', variant: 'high', startedAt: at, endedAt: at, durationSec: 3, ok: false, error: '錯誤之文' },
            plan: { target: '規劃之目標', approach: '規劃之作法', hypotheses: ['假設之文'] },
            code: { artifact: 'pick.mjs', files: ['f1.mjs'], reused: ['引用之文'], notes: '說明之文', shareable: [{ file: 's1.mjs', what: '輔助之文' }], inactiveArms: ['A02_ntPit'] },
            results: { claimed: { 'S': 1.2, 'note': '自報之文', 'k\n# x|y': '自報之二' }, experiments: [{ what: '實驗之文', outcome: '結果之文' }] },
            conclusion: { claimVerdict: 'confirmed', claimNote: '主張之註', form: 'clue', outcome: 'neutral', summary: '結論之文', findings: ['發現之文'], limitations: ['限制之文'], nextIdeas: ['想法之文'], armProposals: [{ kind: 'new', layer: 'A', title: '提案之名', mechanism: '提案之機制', boundary: '提案之界線', evidence: '提案之依據', sources: ['n3dddddd'] }, { kind: 'revise', arm: 'C19_jaccard', mechanism: '修訂之文' }] },
            harness: { ok: true, summary: [{ key: 'rowA', label: '欄名之文', value: '值之文' }], notes: ['補充之文'], score: { S: 1, ladder: 1, flags: { vetoed: true, why: ['否決之文'] } }, validation: { name: '驗證之名', flag: 'other', label: '驗證之說明' }, checks: { issues: ['檢查之文'], nEvals: 3, nEvalsNote: '次數之註' } },
            audit: { round: 1, trust: 'trusted', action: 'accept', evidence: ['證據之文'], issues: ['問題之文'], reworkBrief: '審計之重做', deleteWhy: '審計之刪除', inactiveArms: ['A03_x'], form: 'mechanism' },
            control: { inactiveArms: { at, arms: ['A05_x'], offDef: ['A06_x'], why: '補記之由' }, exposureRelease: { at, fingerprint: 'ff00', why: '放行之由' }, form: { at, form: 'clue', why: '形式之由' } },
        }
        //fullNodeBad, 同上之另一面: 迴圈未取得結果、驗證未取得、agent 正常結束、舊欄 code.pick
        let fullNodeBad = { ...fullNode, agent: { ...fullNode.agent, ok: true }, code: { pick: 'old.mjs' }, harness: { ok: false, error: '重跑之錯誤', validation: { name: '驗證之名', error: '驗證之錯誤' }, checks: { issues: [] } }, control: undefined, audit: null }
        let fullDream = {
            round: 3,
            createdAt: at,
            updatedAt: at,
            agent: { kind: 'claude', model: '模型名', effort: 'high', startedAt: at, endedAt: at, durationSec: 1 },
            scope: { nodes: ['n1aaaaaaaaaaaaaa'], reworked: ['n1aaaaaaaaaaaaaa'], request: { why: '要求之文', dreamOnly: true } },
            audits: [{ nodeId: 'n1aaaaaaaaaaaaaa', trust: 'trusted', action: 'accept', issues: ['問題之文'], evidence: ['證據之文'], reworkBrief: '審計之重做', deleteWhy: '審計之刪除', inactiveArms: ['A01_nt'], form: 'clue' }],
            synthesis: {
                plain: '白話之文',
                summary: '綜合之文',
                worked: ['有效之文'],
                failed: ['無效之文'],
                patterns: ['型態之文'],
                overview: { coverage: { verdict: 'balanced', why: '集中度之由' }, progress: { verdict: 'flat', why: '進度之由' }, localOptimum: { risk: 'low', why: '局部之由' }, families: [{ name: '家族之名', nodes: ['n1aaaaaaaaaaaaaa'], basis: '家族之依據' }], blindSpots: ['盲區之文'], adjust: '調整之文', outwardChecked: { kinds: 2, files: ['o1.md'] }, outwardSaturated: { basis: '飽和之依據' }, prevReview: '回顧之文' },
                prevDirections: [{ round: 2, arms: ['A07_x'], verdict: 'confirmed', note: '前次之註' }],
            },
            guidance: { directions: [{ type: 'verify', newFamily: true, arms: ['A08_x'], rearmedFrom: ['A09_x'], base: 'n4eeeeeeeeeeeeee', claim: '方向之主張', rationale: '方向之依據', expect: '方向之預期' }], avoid: ['避免之文'], openQuestions: ['待解之文'], improvements: [{ kind: 'loop', target: '改進之對象', what: '改進之文', evidence: '改進之依據' }], toolRequests: ['需求之文'], armProposals: [{ kind: 'new', layer: 'A', title: '提案之名', mechanism: '提案之機制', boundary: '提案之界線', evidence: '提案之依據', sources: ['n3dddddd'] }] },
            expansion: [{ decision: 'built', item: '擴建之文', sources: ['n5ffffff'], files: ['e1.mjs'], verify: '擴建之驗證', note: '擴建之註' }],
            docsUpdated: [{ file: 'd1.md', what: '更新之文' }],
            harness: { addendum: [{ at, text: '註記之文' }], toolbox: { ok: false, changed: { added: ['t1.mjs'], changed: ['t2.mjs'] }, reverted: [{ rel: 't3.mjs', why: '還原之由' }], issues: ['工具區之問題'] }, text: '執行之文' },
        }
        let fulls = [['節點文件', fullNode, renderNodeMd], ['節點文件(未取得結果)', fullNodeBad, renderNodeMd], ['做夢文件', fullDream, renderDreamMd]]

        it('夾具之完備:渲染所讀之欄,夾具皆有值(沒有者只有下列已知之替代欄)', () => {
            //以代理記下「讀到 undefined」之路徑(陣列之序號併為 []); 內建之方法名(toJSON 等)不計
            let missOf = (render, doc) => {
                let r = new Set()
                let rec = (o, p) => new Proxy(o, {
                    get: (o2, k, self) => {
                        let v = Reflect.get(o2, k, self)
                        let q = /^\d+$/.test(String(k)) ? `${p}[]` : `${p}${p ? '.' : ''}${String(k)}`
                        if (v === undefined && typeof k === 'string' && k !== 'toJSON') {
                            r.add(q)
                        }
                        return v && typeof v === 'object' ? rec(v, q) : v
                    },
                })
                render(rec(doc, ''))
                return [...r].sort()
            }
            assert.deepEqual(missOf(renderNodeMd, fullNode), ['conclusion.armProposals[].arm', 'conclusion.armProposals[].boundary', 'conclusion.armProposals[].evidence', 'conclusion.armProposals[].layer', 'conclusion.armProposals[].sources', 'conclusion.armProposals[].title', 'results.claimed.rowA', 'task.refs[].dream', 'task.refs[].file', 'task.refs[].nodeId'])
            assert.deepEqual(missOf(renderDreamMd, fullDream), ['guidance.armProposals[].arm'])
            let bad = renderNodeMd(fullNodeBad)
            for (let v of ['重跑之錯誤', '驗證之錯誤', 'old.mjs', ';正常結束', '(尚未審計)']) {
                assert(bad.includes(v), v)
            }
        })

        it('全部字串欄同時為敵意文字(遞迴走訪、不手列)⇒ 章節之層級與次序、各表之欄數與列數與給一般文字時相同', () => {
            for (let [name, doc, render] of fulls) {
                let base = shapeOf(render(doc))
                for (let [k, f] of Object.entries(HS)) {
                    assert.deepEqual(shapeOf(render(walk(doc, f))), base, `${name}: ${k}`)
                }
            }
            assert.deepEqual([shapeOf(renderNodeMd(fullNode)), shapeOf(renderDreamMd(fullDream))], [{ levels: [1, 2, 2, 2, 2, 3, 2, 2], tables: [[3, 4]] }, { levels: [1, 2, 2, 3, 2, 3, 2, 2, 2, 2], tables: [[4, 1]] }], '對照: 給一般文字時之章與表')
        })

        it('逐欄放入敵意文字(一次一欄)⇒ 同上;其餘各章之標題逐字不變', () => {
            for (let [name, doc, render] of fulls) {
                let md0 = render(doc)
                let base = shapeOf(md0)
                let ts = titles(md0)
                let ps = leavesOf(doc)
                assert(ps.length >= (doc === fullNodeBad ? 40 : 60), `${name}: ${ps.length} 欄`)
                for (let p of ps) {
                    for (let [k, f] of Object.entries(HS)) {
                        let was
                        let md = render(walk(doc, (v, q) => {
                            was = q === p ? v : was
                            return q === p ? f(v) : v
                        }))
                        assert.deepEqual(shapeOf(md), base, `${name} ${p}: ${k}`)
                        titles(md).forEach((x, i) => assert(x === ts[i] || ts[i].includes(was), `${name} ${p}: ${k}: ${x}`))
                    }
                }
            }
        })

        it('每一個散文欄之值皆出現於輸出(夾具內以中文書寫之字串欄, 由走訪取得、不手列):換成各欄相異之字樣後逐一核對(原:只比結構, 某欄整段不印亦通過)', () => {
            //輸出之範圍: 做夢文件末段之 JSON 區塊為執行結果之原物件, 不算印出(其 text 一欄只在該區塊, 另核)
            let seen = new Set()
            for (let [name, doc, render] of fulls) {
                let ps = leavesOf(doc)
                let marks = new Map()
                let d = walk(doc, (v, p) => {
                    //未取得結果之一份只核前一份沒有之欄(其餘之欄於該情形本就不印, 例: 正常結束者之錯誤)
                    if (!/[\u{4e00}-\u{9fff}]/u.test(v) || (doc === fullNodeBad && seen.has(p))) {
                        return v
                    }
                    marks.set(p, `字樣〈${marks.size + 1}〉`)
                    return marks.get(p)
                })
                let md = render(d)
                let i = md.indexOf('```json')
                let text = i >= 0 ? md.slice(0, i) : md
                assert.deepEqual([...marks].filter(([p, m]) => !text.includes(m) && p !== 'harness.text').map((x) => x[0]), [], `${name}: 未出現於輸出之欄`)
                if (marks.has('harness.text')) {
                    assert(md.includes(marks.get('harness.text')))
                }
                ps.forEach((p) => seen.add(p))
                assert(marks.size >= (doc === fullNodeBad ? 2 : 30), `${name}: ${marks.size} 欄`)
            }
        })

        it('散文欄:單行者與標籤同一行(逐字不變);多行者標籤自成一行、其下為該項之內之引用;agent 之錯誤為程式碼區塊', () => {
            let two = (s) => `${s}\n## 2. 假章\n\n第二段`
            let q = (s) => [`  > ${s}`, '  > ## 2. 假章', '  >', '  > 第二段']
            //[文件, 渲染, 改一欄(以 set), 標籤, 原值]
            let at1 = (doc, path1, v) => walk(doc, (x, p) => (p === path1 ? v : x))
            for (let [doc, render, p, label, v] of [
                [fullNode, renderNodeMd, 'plan.target', '- 目標:', '規劃之目標'],
                [fullNode, renderNodeMd, 'plan.approach', '- 探索方式:', '規劃之作法'],
                [fullNode, renderNodeMd, 'code.notes', '- 說明:', '說明之文'],
                [fullNode, renderNodeMd, 'conclusion.summary', '- 摘要:', '結論之文'],
                [fullNode, renderNodeMd, 'audit.reworkBrief', '- 重做要求:', '審計之重做'],
                [fullNode, renderNodeMd, 'audit.deleteWhy', '- 刪除理由:', '審計之刪除'],
                [fullDream, renderDreamMd, 'audits[0].reworkBrief', '- 重做要求:', '審計之重做'],
                [fullDream, renderDreamMd, 'audits[0].deleteWhy', '- 刪除理由:', '審計之刪除'],
                [fullDream, renderDreamMd, 'synthesis.overview.adjust', '- 據此之調整:', '調整之文'],
                [fullDream, renderDreamMd, 'synthesis.overview.prevReview', '- 前次整體研判之回顧:', '回顧之文'],
                [fullDream, renderDreamMd, 'harness.addendum[0].text', '- (2026-02-03)', '註記之文'],
            ]) {
                let one = render(doc).split('\n')
                assert(one.includes(`${label} ${v}`) || one.includes(`${label}${v}`), `${p}: 單行`)
                let ls = render(at1(doc, p, two(v))).split('\n')
                let i = ls.indexOf(label)
                assert(i > 0, `${p}: 標籤自成一行`)
                assert.deepEqual(ls.slice(i + 1, i + 5), q(v), p)
            }
            let ls = renderNodeMd(at1(fullNode, 'agent.error', two('錯誤之文'))).split('\n')
            let i = ls.findIndex((l) => l.startsWith('- agent: '))
            assert(ls[i].endsWith('(3s);異常:'), ls[i])
            assert.deepEqual(ls.slice(i + 1, i + 9), ['', '```', '錯誤之文', '## 2. 假章', '', '第二段', '```', ''])
        })

        it('任務目標、綜合摘要未給或只有空白 ⇒ 「—」', () => {
            for (let v of [undefined, null, '', ' \n ']) {
                assert(renderNodeMd({ nodeId: 'n', round: 1, task: { goal: v } }).includes('## 1. 任務(迴圈指派)\n\n—\n'), JSON.stringify(v))
                assert(renderDreamMd({ round: 3, audits: [], synthesis: { summary: v }, harness: null }).includes('## 2. 彙整\n\n—\n'), JSON.stringify(v))
            }
            //白話摘要之前後空白不印(與標籤之間不多出空格)
            assert(renderDreamMd({ ...fullDream, synthesis: { ...fullDream.synthesis, plain: '  前後有空白\n之白話  ' } }).split('\n').includes('> **白話摘要(給使用者)**:前後有空白 之白話'))
        })

        it('一筆提案為單行文字', () => {
            assert.equal(armProposalLine(prop(H)), `〔新臂〕${ONE('新臂名稱')}(層:A):${ONE('只看近窗之勝率')};與既有臂之界線:${ONE('與 A04 不同')}(依據:${ONE('節點 a1')})(出處:aaaabbbb)`)
        })

        it('一筆提案之各欄去頭尾空白(欄與標點之間不留空白);各類別之字樣(含只入提案帳之「上呈」)與各欄之版式同引擎之提案帳', () => {
            let x = { kind: 'new', layer: ' A ', title: '\n名稱 ', mechanism: ' 機制\n之描述 ', boundary: ' 界線', evidence: '依據\t', sources: [' s1 ', 's2'] }
            assert.equal(armProposalLine(x), '〔新臂〕名稱(層:A):機制 之描述;與既有臂之界線:界線(依據:依據)(出處:s1、s2)')
            let labels = { new: '新臂', layer: '新層', revise: '修訂', retire: '停用', note: '上呈' }
            assert.deepEqual(PROPOSAL_KINDS, Object.keys(labels), '鑑別前提: 引擎之全部類別')
            for (let kind of PROPOSAL_KINDS) {
                let p = { ...x, kind, arm: ' A04_act ', id: 'P001', status: 'pending' }
                let line = armProposalLine(p)
                assert(line.startsWith(`〔${labels[kind]}〕A04_act 名稱`), line)
                assert(renderProposals({ seq: 1, items: [p] }).split('\n').some((l) => l.startsWith('- **P001**') && l.endsWith(line)), kind)
            }
        })
    })

    it('擴充診斷自帶之文字:併為一行、逾上限者截短並補 ...;豎線原樣(原:豎線換成空白)', () => {
        let r = extSurfaceOf({ ext: { a: { board: '1 | 2\n3', boardLabel: '甲|乙', flag: ' x |\r\n# y ', notContent: '因|故', subset: '時效\n≥ 15' }, b: { board: '字'.repeat(40), flag: '句'.repeat(170) } } })
        assert.deepEqual(r, {
            cells: [{ name: 'a', label: '甲|乙', value: '1 | 2 3' }, { name: 'b', label: 'b', value: `${'字'.repeat(32)}...` }],
            flags: [{ name: 'a', text: 'x | # y' }, { name: 'b', text: `${'句'.repeat(160)}...` }],
            notContent: [{ name: 'a', text: '因|故' }],
            subsets: [{ name: 'a', label: '時效 ≥ 15' }],
        })
    })

    describe('看板、搜尋地圖、共同儲存區總表、一頁摘要、任務書預覽(命令列;合成專案)', () => {
        let root
        let files = {}
        let digest
        let digest0
        let preview
        let ids = []
        let desc = (k) => (k === 2 ? '很長之自述'.repeat(40) : H(`依近窗之勝率${k}`))
        let longName = '很長之家族名'.repeat(40)
        //dreamOf、roundOf, 該輪之做夢文件與輪次結果檔(值為做夢、節點 agent 或外部程式所寫之文字者經 f)
        let dreamOf = (f) => ({
            round: 1,
            createdAt: '2026-02-03T00:00:00.000Z',
            agent: { kind: 'claude', model: 'm', durationSec: 5 },
            scope: { nodes: ids },
            audits: [{ nodeId: ids[0], trust: f('trusted'), action: f('accept'), issues: [], evidence: [] }],
            synthesis: { plain: f('白話之文'), summary: f('綜合之文'), worked: [], failed: [], patterns: [], prevDirections: [{ round: 0, arms: [f('A07_x')], verdict: f('confirmed'), note: f('前次之註') }], overview: { families: [{ name: f('家族甲'), nodes: ids.slice(0, 2), basis: f('家族之依據') }, { name: longName, nodes: ids.slice(2), basis: '' }] } },
            guidance: { directions: [{ type: 'explore', arms: [f('A08_x')], base: null, claim: f('方向之主張'), rationale: f('方向之依據'), expect: '' }], avoid: [], openQuestions: [], improvements: [{ kind: f('loop'), target: f('改進之對象'), what: f('改進之文'.repeat(60)) }] },
            expansion: [{ decision: f('built'), item: f('擴建之文') }],
            docsUpdated: [],
            harness: { trace: { issues: [f('稽核之文'), `${UNTRACED_HEAD}${f('未涵蓋之文')}`], inlineNotes: [f('待核之文')] }, toolbox: { ok: true, reverted: [] } },
        })
        let roundOf = (f) => ({ at: f('2026-02-03'), wallMin: 3, summary: { nExecuted: 3, nError: 1 }, dreamOnly: { why: f('只做夢之由') }, nodes: [{ id: ids[0], status: 'error', error: f('節點之錯誤') }], hook: { failed: false, errors: [f('回調之錯誤')], lines: [`整體研判:${f('研判之文')}`, `改進項 ${f('筆數之文')}`, f('他列之文')] }, resources: { cpuMean: 1, cpuPeak: 2, ramPeakGB: 3, overCpu: 0, overRam: 0 } })
        before(() => {
            let x = makeSynthProject(t.dir, 'proj')
            let putRound = (f) => {
                x.P.records.putDreamDoc(dreamOf(f))
                fs.mkdirSync(path.join(root, 'rsi', 'rounds', 'r001'), { recursive: true })
                fs.writeFileSync(path.join(root, 'rsi', 'rounds', 'r001', 'ROUND.json'), JSON.stringify(roundOf(f)), 'utf8')
            }
            let digestOf = () => {
                let d = runEntry(root, ['src', 'tools', 'roundDigest.mjs'], ['1', '--out'])
                assert.equal(d.status, 0, `${d.out.join('\n')}\n${d.err}`)
                return fs.readFileSync(path.join(root, 'rsi', 'rounds', 'r001', 'DIGEST.md'), 'utf8')
            }
            root = x.root
            //任務書預覽(目錄未改前)
            let fspec = { arms: ['A04_act'], base: null }
            x.P.rsi.store.pushFrontier([{ spec: fspec, specHash: specHash(fspec), kind: 'arm', reason: 'r', origin: { topic: 'dream', operator: 'dream', round: 1 }, priority: 1 }])
            let dirOut = path.join(t.dir, 'preview')
            let p = runEntry(root, ['src', 'tools', 'briefPreview.mjs'], ['--out', dirOut])
            assert.equal(p.status, 0, `${p.out.join('\n')}\n${p.err}`)
            preview = { out: p.out, brief: fs.readFileSync(path.join(dirOut, fs.readdirSync(dirOut)[0]), 'utf8') }
            //臂之名稱與層之名稱取自目錄(可經審定而擴充 ⇒ 外來文字)
            let fpArms = path.join(root, 'arms', 'base.json')
            let cat = JSON.parse(fs.readFileSync(fpArms, 'utf8'))
            cat.arms.forEach((a) => {
                a.title = H(a.title)
            })
            cat.layers = Object.fromEntries(Object.entries(cat.layers).map(([k, v]) => [k, H(String(v))]))
            fs.writeFileSync(fpArms, JSON.stringify(cat), 'utf8')
            ;[['A01_nt'], ['A02_ntPit', 'D27_dedup'], ['C19_jaccard']].forEach((arms, k) => {
                let spec = { arms, base: null }
                let id = x.P.idOf(spec)
                ids.push(id)
                let metrics = { selHash: `h${k}`, sel: { sigPerPick: 2 + k, longRatio: 0.5, sizeMean: 40 }, op: { eqYr: { mean: 10 + k, min: -2, byPhase: [1 + k, 2] }, monthlyOrders: { mean: 80 }, peakHold: { max: 20 } }, null: { mean: -3, excess: 5, z: 1, p: 0.002 }, nullSideAct: { mean: 2, excess: 4 + k, p: 0.01, share: 0.3, triggered: true }, ext: { fakeDiag: { board: `98.${k} |\n+13` } } }
                let score = { S: 41.3 - k, ladder: 1, flags: { vetoed: false, why: [] } }
                x.P.rsi.store.putNode({ id, spec, specHash: specHash(spec), status: 'executed', parents: [], round: 1, raw: { metrics, issues: [], selHash: `h${k}` }, score, evidence: { trust: 'trusted' } })
                x.P.records.putNodeDoc({ nodeId: id, round: 1, attempt: 1, status: 'verified', spec, task: { goal: 'g', type: 'explore' }, agent: { durationSec: 60 + k }, plan: {}, code: {}, results: { claimed: {} }, conclusion: { outcome: 'neutral', summary: 's' }, harness: { ok: true, summary: [], notes: [], score, checks: { issues: k === 0 ? [H('存取他夾:')] : [`一段超過六十字之檢查文字${'甲'.repeat(80)}`] }, raw: { metrics } }, audit: null, history: [] })
                let wd = path.join(x.st.records.workDir, id)
                fs.mkdirSync(wd, { recursive: true })
                fs.writeFileSync(path.join(wd, 'harness_full.json'), JSON.stringify({ pickMeta: { desc: desc(k) } }), 'utf8')
                fs.writeFileSync(path.join(wd, 'pick.mjs'), `export let meta = { name: 'p${k}', arms: ${JSON.stringify(arms)}, desc: ${JSON.stringify(desc(k))} }\nexport default function (ctx) {\n    return []\n}\n`, 'utf8')
            })
            putRound((s) => s)
            digest0 = digestOf()
            putRound(H)
            let r = runEntry(root, ['src', 'cli', 'rsi.mjs'], ['--mode', 'board'])
            assert.equal(r.status, 0, `${r.out.join('\n')}\n${r.err}`)
            for (let f of ['ARMS_BOARD.md', 'SEARCH_MAP.md', 'picks/INDEX.md', 'picks/README.md']) {
                files[f] = fs.readFileSync(path.join(root, 'rsi', f), 'utf8')
            }
            digest = digestOf()
        })

        it('看板:節點一覽與各可選臂兩表之列數、欄數不變(原:臂之名稱含換行即斷列);成品之自述保留原文之豎線、逾 160 字者補 ...', () => {
            let md = files['ARMS_BOARD.md']
            assert.deepEqual(titles(md), ['1 臂看板(自動產生;每輪末更新)', '2 節點一覽(未被否決者在前;其內依回測期之 S 由高至低)', '2 各可選臂'])
            let a = tableOf(md, '| 節點 | 臂 |')
            assert.deepEqual(a.rows.map((r) => r[0]), ids.map((id) => `\`${id}\``))
            assert.deepEqual(a.rows.map((r) => r.at(-1)), [ONE('依近窗之勝率0').slice(0, 160), ONE('依近窗之勝率1').slice(0, 160), `${'很長之自述'.repeat(32)}...`])
            let col = a.heads.indexOf('擴充診斷之看板值')
            assert.deepEqual(a.rows.map((r) => r[col]), ['fakeDiag 98.0 | +13', 'fakeDiag 98.1 | +13', 'fakeDiag 98.2 | +13'])
            let cat = JSON.parse(fs.readFileSync(path.join(root, 'arms', 'base.json'), 'utf8'))
            let b = tableOf(md, '| 臂 | 層 |')
            let sel = cat.arms.filter((x) => x.selectable === true)
            assert.deepEqual(b.rows.map((r) => r.slice(0, 3)), sel.map((x) => [x.id, x.layer, x.title.split(/\s+/).join(' ')]))
        })

        it('搜尋地圖:逐輪趨勢與各層之覆蓋兩表之欄數不變;譜系之自述併為一行', () => {
            let md = files['SEARCH_MAP.md']
            assert.deepEqual(titles(md).map((x) => x.slice(0, 5)), ['1 搜尋地', '2 1. ', '2 2. ', '2 3. ', '2 4. '])
            assert.deepEqual(tableOf(md, '| 輪 | 節點').rows.map((r) => r.slice(0, 3)), [['r001', '3(3 / 0)', '4']])
            let cov = tableOf(md, '| 層 | 可選臂 |')
            assert.deepEqual(cov.rows.map((r) => r[0].slice(0, 2)), cov.rows.map((r) => `${r[0][0]} `))
            assert(cov.rows.length >= 5 && cov.rows.every((r) => /^\d+$/.test(r[1]) && r[0].includes('| head -5 |')), JSON.stringify(cov.rows[0]))
            assert(md.split('\n').some((l) => l.startsWith(`- \`${ids[0].slice(0, 8)}\``) && l.endsWith(`;${ONE('依近窗之勝率0').slice(0, 90)}`)), md)
        })

        it('搜尋地圖之機制家族(做夢所歸類):名稱併為一行並取前 160 字,譜系之各列與家族之統計一列同之(原:換行即斷列、其內之標題成為章)', () => {
            let ls = files['SEARCH_MAP.md'].split('\n')
            let nameOf = [ONE('家族甲'), ONE('家族甲'), CUT(longName, 160)]
            ids.forEach((id, k) => {
                let l = ls.find((s) => s.startsWith(`- \`${id.slice(0, 8)}\``))
                assert(l.includes(`)〔${nameOf[k]}〕`), l)
            })
            let l = ls.find((s) => s.startsWith('- **機制家族**'))
            assert(l.startsWith(`- **機制家族**(做夢 r001 之歸類):${nameOf[0]} 2 個(有內容 `) && l.includes(`);${nameOf[2]} 1 個(有內容 `), l)
        })

        it('共同儲存區:總表之機制一欄保留原文之豎線、含換行者不斷列、逾 110 字者補 ...;說明檔之欄位表照舊', () => {
            let { rows } = tableOf(files['picks/INDEX.md'], '| 節點 | 輪 |')
            assert.deepEqual(rows.map((r) => [r[0], r.at(-1)]), [[`\`${ids[0].slice(0, 8)}\``, ONE('依近窗之勝率0')], [`\`${ids[1].slice(0, 8)}\``, ONE('依近窗之勝率1')], [`\`${ids[2].slice(0, 8)}\``, `${'很長之自述'.repeat(22)}...`]])
            assert(tableOf(files['picks/README.md'], '| 欄位 | 說明 |').rows.length > 20)
        })

        it('一頁摘要之節點表:迴圈檢查之文字含豎線與換行 ⇒ 13 欄齊全;各項取前 60 字並補 ...', () => {
            let { heads, rows } = tableOf(digest, '| 節點 | 類型 |')
            assert.deepEqual([heads.length, rows.length], [13, 3])
            let col = heads.indexOf('迴圈檢查')
            let by = Object.fromEntries(rows.map((r) => [r[0], r]))
            assert.equal(by[`\`${ids[0].slice(0, 8)}\``][col], `${ONE('存取他夾:').slice(0, 60)}...`)
            assert.equal(by[`\`${ids[1].slice(0, 8)}\``][col], `${`一段超過六十字之檢查文字${'甲'.repeat(80)}`.slice(0, 60)}...`)
            assert.deepEqual(rows.map((r) => r.slice(-2)), rows.map(() => ['未引用', '—']))
        })

        it('一頁摘要之其餘各段:做夢文件、輪次結果檔之文字含假標題與沒有關閉之圍欄 ⇒ 各章與給一般文字時相同;白話摘要為引用、其餘各項一行並限長', () => {
            let heads = ['2 白話摘要(做夢所寫)', '2 一眼看完(迴圈之機械摘要)', '2 節點', '2 迴圈之輪末摘要', '2 做夢', '2 樹之現況']
            assert.deepEqual(titles(digest0), ['1 r001 摘要(2026-02-03;3 分)', ...heads], '對照')
            assert.deepEqual(titles(digest), [`1 r001 摘要(${ONE('2026-02-03')};3 分)`, ...heads])
            let ls = digest.split('\n')
            let i = ls.indexOf(`## ${heads[0].slice(2)}`)
            let q = H('白話之文').split(/\r?\n/).map((l) => `> ${l}`)
            assert.deepEqual(ls.slice(i + 1, i + 3 + q.length), ['', ...q, ''])
            for (let l of [
                `- **只做夢輪次**(主控要求;本輪無節點、審計 0):${ONE('只做夢之由')}`,
                `- 整體研判:${ONE('研判之文')}`,
                `- 改進項 ${ONE('筆數之文')}`,
                `未交付可評估成品之節點 1 個:\`${ids[0].slice(0, 8)}\`(${ONE('節點之錯誤')})`,
                `- 輪末回調:正常;錯誤:${ONE('回調之錯誤')}`,
                `- ${ONE('他列之文')}`,
                `- 審計:\`${ids[0].slice(0, 8)}\` ${ONE('trusted')}/${ONE('accept')}`,
                `- 前次方向 ${ONE('A07_x')}:**${ONE('confirmed')}** —— ${ONE('前次之註')}`,
                `1. 〔探索〕${ONE('A08_x')};主張:${ONE('方向之主張')} —— ${ONE('方向之依據')}`,
                `- 〔${ONE('loop')}〕${CUT(ONE('改進之對象'), 80)}:${'改進之文'.repeat(55)}...`,
                `擴建 1 項:${ONE('built')} ${CUT(ONE('擴建之文'), 40)}`,
                `做夢之操作稽核:**1 項** —— ${CUT(ONE('稽核之文'), 120)};${UNTRACED_HEAD} 1 段(不計為觸及禁區):${CUT(`${UNTRACED_HEAD}${ONE('未涵蓋之文')}`, 120)};待核對 1 處(內嵌腳本之比對式含禁區字樣,不計為觸及禁區):${CUT(ONE('待核之文'), 80)};共用工具區:檢查通過(還原 0 檔);做夢耗時 5 秒`,
            ]) {
                assert(ls.includes(l), `${l}\n${digest}`)
            }
        })

        it('任務書預覽:各節之位元組數相加 = 總位元組數;各節之名 = 任務書之一至三級標題', () => {
            let l = preview.out.find((x) => x.includes('A04_act'))
            let m = /: (\d+) 位元組(?: \*\*逾門檻\*\*)? \| (.+)$/.exec(l)
            let parts = m[2].split(';').map((x) => /^(.*) (\d+)$/.exec(x))
            assert.equal(Number(m[1]), Buffer.byteLength(preview.brief, 'utf8'))
            assert.equal(parts.reduce((s, x) => s + Number(x[2]), 0), Number(m[1]))
            assert.deepEqual(parts.map((x) => x[1]), preview.brief.split('\n').filter((x) => /^#{1,3} /.test(x)).map((x) => x.replace(/^#+ /, '').slice(0, 14)))
        })
    })

    it('共用工具區之索引:節名只認二級標題 —— 內文先提到節名、節內之程式碼區塊含 # 起首之行皆不誤報;只寫在程式碼區塊內者不算有此節', () => {
        let { checkIndex } = makeToolboxRules({ privateRoot: path.join(t.dir, 'private') })
        let run = (text) => checkIndex({ text, files: ['snippets/a.mjs', 'diag/b.mjs'] })
        let both = 'snippets/a.mjs diag/b.mjs'
        assert.deepEqual(run(`# 索引\n\n先看「${TB_TRIGGER}」一節。\n\n## 說明\n\n無\n\n${TB_TRIGGER}\n\n${both}\n`), [])
        assert.deepEqual(run(`# 索引\n\n${TB_TRIGGER}\n\n\`\`\`bash\n# 註解\nnode x\n\`\`\`\n\n${both}\n\n## 其他\n`), [])
        assert.deepEqual(run(`# 索引\n\n${TB_TRIGGER}(先看)\r\n\r\n### 子節\r\n\r\n${both}\r\n`), [], '子節屬該節')
        let none = run(`# 索引\n\n${both}\n`)
        assert.deepEqual([none.length, none[0].startsWith('索引缺')], [1, true])
        assert.deepEqual(run(`# 索引\n\n\`\`\`\n${TB_TRIGGER}\n${both}\n\`\`\`\n`), none)
        assert.deepEqual(run(`# 索引\n\n${TB_TRIGGER}\n\nsnippets/a.mjs\n\n# 他章\n\ndiag/b.mjs\n`), ['「依情境找工具」一節未涵蓋 1 個檔: diag/b.mjs'], '至下一個同級或更高級之標題為止')
    })

    it('經驗檔之整理:程式碼區塊內之 ## 不切節;檔中間之一級標題隨其前之節搬移;抽出檔與主檔合計為原文(CRLF 亦同)', () => {
        let ent = (n) => `${n}. **〔通用〕標題${n}**(r00x): ${'內文'.repeat(120)}`
        let secs = [
            ['# 經驗', '', '> 說明', ''],
            ['## 建置期', '', ent(1), '', '```md', '## 範例標題', '```', '', ent(2), '', '# 另一章', '', ent(3), ''],
            ['## r001', '', ent(4), ''],
            //最後一節亦含之: 誤切者會多算一節, 而把 r001 一節搬走
            ['## r002', '', ent(5), '', '```md', '## 範例標題', '```', ''],
        ]
        for (let nl of ['\n', '\r\n']) {
            let dir = path.join(t.dir, `exp_${nl.length}`)
            fs.mkdirSync(dir)
            let fp = path.join(dir, 'experience.md')
            let txt = (ss) => ss.flat().join(nl)
            fs.writeFileSync(fp, `${txt(secs)}`, 'utf8')
            let r = archiveExperience({ fp, maxBytes: 100, keepBytes: 100, keepSections: 2, date: new Date('2026-11-12T00:00:00+08:00') })
            assert.deepEqual([r.moved, r.from, r.to], [3, 1, 3])
            let arc = fs.readFileSync(path.join(dir, r.file), 'utf8')
            let main = fs.readFileSync(fp, 'utf8')
            assert(arc.trimEnd().endsWith(`\n\n${txt([secs[1]]).trimEnd()}`), arc.slice(0, 300))
            assert(main.startsWith(txt([secs[0].slice(0, 3)])) && main.endsWith(txt(secs.slice(2))), main.slice(0, 300))
            assert.equal(mdGetSections(main).filter((s) => s.level === 2).length, 3, '索引一節 + 保留之兩節')
        }
    })
})
