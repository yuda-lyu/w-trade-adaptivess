import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { spawnSync } from 'child_process'
import { pathToFileURL } from 'url'
import * as AD from '../src/domain/archiveDocs.mjs'
import { FD_ROOT, makeTmp } from './tools/synthLedger.mjs'
import { makeSynthProject } from './tools/synthProject.mjs'

//以命名空間取得(修前之複本無 noSectionNoteOf 時, 本檔仍可載入)
let { archiveExperience, archiveFeedback, noSectionNoteOf } = AD
//SECS, 逾 500 位元組、每節約 90 位元組之經驗檔(供「依設定之上限搬出」之案)
let SECS = `# 經驗\n\n${Array.from({ length: 12 }, (_, i) => `## 節 ${i + 1}\n\n${i + 1}. **〔通則〕條 ${i + 1}**: 第 ${i + 1} 節之內文${'內文'.repeat(6)}\n`).join('\n')}`

describe('archiveDocs:專案指引文件之自動整理', function () {
    let t
    before(() => {
        t = makeTmp('archiveDocs')
    })
    after(() => {
        t.cleanup()
    })

    it('經驗檔:未逾上限不動;逾上限自最舊之節起整節搬出(原文照搬、條號不變),主檔留各條之條號與標題,至少保留最後兩節', () => {
        //規則 R-REC-17: 只搬不刪; 無人值守時文件逐輪變長, 節點與做夢每輪都要讀
        let fp = path.join(t.dir, 'experience.md')
        let body = (n) => `${n}. **〔通用〕標題${n}**(2026-11-12;r00x): ${'內文'.repeat(120)}`
        let mk = () => ['# 經驗', '', '> 說明', '', '## 主代理(建置期)', '', body(1), body(2), '', '## 做夢 agent(r001)', '', body(3), body(4), '', '## 做夢 agent(r002)', '', body(5), '', '## 做夢 agent(r003)', '', body(6), ''].join('\n')
        fs.writeFileSync(fp, mk(), 'utf8')
        assert.strictEqual(archiveExperience({ fp, maxBytes: 1e6 }), null)
        //抽出檔之日期取給定時點之台北日期(R-PKG-14): 給帶時區之時點, 不依主機時區
        let r = archiveExperience({ fp, maxBytes: 2000, keepBytes: 2500, keepSections: 2, date: new Date('2026-11-12T00:00:00+08:00') })
        assert.deepEqual([r.moved, r.from, r.to, r.file], [4, 1, 4, 'experience_20261112.md'])
        let main = fs.readFileSync(fp, 'utf8')
        let arc = fs.readFileSync(path.join(t.dir, 'experience_20261112.md'), 'utf8')
        assert(main.startsWith('# 經驗\n\n> 說明') && main.includes('## 已抽出之舊經驗') && main.includes('  - 3. 〔通用〕標題3') && main.includes('experience_20261112.md'))
        assert(!main.includes(body(1)) && main.includes(body(5)) && main.includes(body(6)), '主檔只留最後兩節之原文')
        assert(arc.includes(body(1)) && arc.includes(body(4)) && arc.includes('## 做夢 agent(r001)') && !arc.includes(body(5)), '搬出者原文照搬')
        assert(main.indexOf('## 已抽出之舊經驗') < main.indexOf('## 做夢 agent(r002)'))
        //再逾上限: 索引節續寫、不重複建; 同日之檔名加序號; 仍至少保留最後兩節
        fs.appendFileSync(fp, ['## 做夢 agent(r004)', '', body(7), ''].join('\n'))
        let r2 = archiveExperience({ fp, maxBytes: 2000, keepBytes: 2500, keepSections: 2, date: new Date('2026-11-12T00:00:00+08:00') })
        assert.deepEqual([r2.moved, r2.from, r2.to, r2.file], [1, 5, 5, 'experience_20261112_2.md'])
        let main2 = fs.readFileSync(fp, 'utf8')
        assert.equal(main2.split('## 已抽出之舊經驗').length - 1, 1)
        assert(main2.includes('  - 1. 〔通用〕標題1') && main2.includes('  - 5. 〔通用〕標題5') && main2.includes(body(6)) && main2.includes(body(7)) && !main2.includes(body(5)))
        assert.strictEqual(archiveExperience({ fp, maxBytes: 100, keepBytes: 100, keepSections: 2 }), null, '只剩應保留之節時不再搬')
    })

    it('經驗檔:既有多個索引節者, 各節之內容皆保留, 新列續於第一節', () => {
        let fp = path.join(t.dir, 'multi.md')
        let sec = (n) => [`## 節${n}`, '', `${n}. **標題${n}**: ${'內文'.repeat(60)}`, '']
        let idxA = ['## 已抽出之舊經驗(原文在所列之檔)', '', '- **`a.md`**(第 1 ~ 1 條):', '  - 1. 甲', '']
        let idxB = ['## 已抽出之舊經驗(舊)', '', '- **`b.md`**(第 2 ~ 2 條):', '  - 2. 乙', '人工之說明', '']
        fs.writeFileSync(fp, ['# 經驗', '', ...sec(3), ...idxA, ...sec(4), ...idxB, ...sec(5)].join('\n'))
        let r = archiveExperience({ fp, maxBytes: 100, keepBytes: 100, keepSections: 1, date: new Date('2026-11-12T00:00:00+08:00') })
        assert.deepEqual([r.moved, r.from, r.to, r.file], [2, 3, 4, 'multi_20261112.md'])
        assert.equal(fs.readFileSync(fp, 'utf8'), ['# 經驗', '', ...idxA, '- **`multi_20261112.md`**(第 3 ~ 4 條):', '  - 3. 標題3', '  - 4. 標題4', '', ...idxB, ...sec(5)].join('\n'))
        assert(fs.readFileSync(path.join(t.dir, 'multi_20261112.md'), 'utf8').endsWith([...sec(3), ...sec(4)].join('\n')))
    })

    it('經驗檔:隨機之文件(圍欄、縮排與空標題、多個索引節、各種換行)整理後, 原有之每一行皆在主檔或抽出檔', () => {
        let a = 7
        let rnd = () => {
            a = (Math.imul(a, 1664525) + 1013904223) >>> 0
            return a / 4294967296
        }
        let pick = (xs) => xs[Math.floor(rnd() * xs.length)]
        let LINES = ['## 節甲', '## 節乙', '## r00x', '# 大標', '### 小標', '1. **標題一**(r001): 內文內文內文內文', '23. **標題二**: xx', '- 項', '', '', '內文 ## 不是標題', '| a | b |', '##無空白', '> ## 引用內', '```md', '```', '~~~', '- ```js', '  ```', ' ## 縮排標題', '    ## 縮四', '##', '## ', '##\t分頁', '10. **x**', '---', '===', '## 尾井 ##', '## 已抽出之舊經驗(舊)', '## 已抽出之舊經驗', '\u{feff}## 有BOM']
        let dir = path.join(t.dir, 'rnd')
        fs.mkdirSync(dir)
        let fp = path.join(dir, 'e.md')
        let n = 0
        let nMulti = 0
        let nCr = 0
        for (let k = 0; k < 400; k++) {
            let nl = pick(['\n', '\n', '\r\n', '\r'])
            let text = Array.from({ length: 5 + Math.floor(rnd() * 25) }, () => pick(LINES)).join(nl) + pick(['', nl])
            fs.writeFileSync(fp, text)
            let r = archiveExperience({ fp, maxBytes: 20, keepBytes: 60, keepSections: 1, date: new Date('2026-11-12T00:00:00+08:00') })
            //只以單獨之 CR 換行者一律不整理(不切節; 沒有工具會寫出此種檔), 不是碰巧無可搬
            if (nl === '\r') {
                assert.strictEqual(r, null, JSON.stringify(text))
                assert.equal(fs.readFileSync(fp, 'utf8'), text)
                nCr++
                continue
            }
            if (r === null) {
                assert.equal(fs.readFileSync(fp, 'utf8'), text, '未整理者不動')
                continue
            }
            let fpA = path.join(dir, r.file)
            //以行之多重集合比對(空白行不計: 索引節尾之空行會收斂)
            let left = `${fs.readFileSync(fp, 'utf8')}\n${fs.readFileSync(fpA, 'utf8')}`.split('\n')
            fs.rmSync(fpA)
            let lost = text.split('\n').filter((l) => {
                let i = left.indexOf(l)
                if (i >= 0) {
                    left.splice(i, 1)
                }
                return i < 0 && l.trim() !== ''
            })
            assert.deepEqual(lost, [], JSON.stringify(text))
            n++
            nMulti += text.split('\n').filter((l) => l.startsWith('## 已抽出之舊經驗')).length > 1 ? 1 : 0
        }
        assert(n > 200 && nMulti > 50 && nCr > 50, `整理 ${n} 份, 其中多個索引節 ${nMulti} 份; 以單獨之 CR 換行 ${nCr} 份`)
    })

    it('經驗檔:各節之位元組數只量一次 —— 量測之總字元數隨檔案大小成比例,不隨節數相乘;所留者恰為不逾 keepBytes 之最多節', () => {
        let fp = path.join(t.dir, 'many.md')
        let nSec = 300
        let secs = Array.from({ length: nSec }, (_, i) => `## 節 ${i}\n\n${i + 1}. **〔通則〕第 ${i} 條**: ${'內文'.repeat(1 + (i % 7))}\n`)
        let text = `# 經驗\n\n${secs.join('')}`
        fs.writeFileSync(fp, text, 'utf8')
        let byteLength = Buffer.byteLength
        let nChar = 0
        let r
        try {
            Buffer.byteLength = (s, e) => {
                nChar += typeof s === 'string' ? s.length : 0
                return byteLength(s, e)
            }
            r = archiveExperience({ fp, maxBytes: 1000, keepBytes: 900, keepSections: 2 })
        }
        finally {
            Buffer.byteLength = byteLength
        }
        assert.ok(nChar <= text.length * 8, `量測 ${nChar} 字元, 原文 ${text.length} 字元`)
        //獨立求所留之節數: 自最舊者起逐節搬出, 至檔頭 + 其餘各節不逾 keepBytes
        let k = 0
        while (Buffer.byteLength(`# 經驗\n\n${secs.slice(k).join('')}`, 'utf8') > 900) {
            k++
        }
        assert.ok(k > 0 && k < nSec - 2, `鑑別前提: 搬出 ${k} 節`)
        assert.deepEqual([r.moved, r.from, r.to], [k, 1, k])
        assert.ok(fs.readFileSync(fp, 'utf8').endsWith(secs.slice(k).join('')))
        //界線: 恰等於 keepBytes 者不再搬; 少 1 位元組者多搬一節
        let exact = Buffer.byteLength(`# 經驗\n\n${secs.slice(k).join('')}`, 'utf8')
        for (let [keepBytes, n] of [[exact, k], [exact - 1, k + 1]]) {
            fs.writeFileSync(fp, text, 'utf8')
            assert.equal(archiveExperience({ fp, maxBytes: 1000, keepBytes, keepSections: 2 }).moved, n, `keepBytes ${keepBytes}`)
        }
    })

    it('經驗檔逾上限而沒有二級標題:不搬、不動檔,另給提示(noSectionNoteOf);未逾上限、有二級標題或無檔者無提示;指令工具印出提示', () => {
        let root = path.join(t.dir, 'proj')
        let fp = path.join(root, 'sgud', 'exp', 'experience.md')
        fs.mkdirSync(path.dirname(fp), { recursive: true })
        let flat = `# 經驗\n\n${Array.from({ length: 80 }, (_, i) => `${i + 1}. **〔通則〕條 ${i}**: 內文內文內文`).join('\n')}\n`
        let n = Buffer.byteLength(flat, 'utf8')
        let NOTE = (max) => `經驗檔 ${(n / 1024).toFixed(1)} KB 逾上限 ${(max / 1024).toFixed(1)} KB 而沒有二級標題(行首之「## 」),未整理;請加上分節標題(以節為單位搬出較舊者)`
        fs.writeFileSync(fp, flat, 'utf8')
        assert.equal(archiveExperience({ fp, maxBytes: 500, keepBytes: 300 }), null)
        assert.equal(fs.readFileSync(fp, 'utf8'), flat)
        assert.equal(noSectionNoteOf({ fp, maxBytes: 500 }), NOTE(500))
        assert.equal(noSectionNoteOf({ fp, maxBytes: n - 1 }), NOTE(n - 1))
        assert.equal(noSectionNoteOf({ fp, maxBytes: n }), '', '恰為上限者未逾')
        assert.equal(noSectionNoteOf({ fp }), '', '預設上限 30000')
        for (let [size, has] of [[30000, false], [30001, true]]) {
            fs.writeFileSync(fp, 'a'.repeat(size), 'utf8')
            assert.equal(noSectionNoteOf({ fp }) !== '', has, `預設上限之界線 ${size}`)
        }
        assert.equal(noSectionNoteOf({ fp: path.join(root, 'none.md'), maxBytes: 1 }), '')
        fs.writeFileSync(fp, `${flat}\n## 一節\n`, 'utf8')
        assert.equal(noSectionNoteOf({ fp, maxBytes: 500 }), '')
        for (let bad of [null, 5, {}]) {
            assert.throws(() => noSectionNoteOf(bad), /^Error: invalid opt/)
        }
        //指令工具: 有提示者印提示, 其餘照既有
        let st = JSON.parse(fs.readFileSync(path.join(FD_ROOT, 'settings.json'), 'utf8'))
        fs.writeFileSync(path.join(root, 'settings.json'), JSON.stringify({ ...st, resources: {}, rsi: { ...st.rsi, docLimits: { maxBytes: 500 } } }), 'utf8')
        let env = { ...process.env, ARSI_ROOT: root }
        delete env.ARSI_AGENT_ROLE
        let run = () => {
            let r = spawnSync(process.execPath, [path.join(FD_ROOT, 'src', 'tools', 'archiveDocs.mjs')], { cwd: root, env, windowsHide: true, encoding: 'utf8', timeout: 30000 })
            return [r.status, r.stdout.split('\n')[0]]
        }
        fs.writeFileSync(fp, flat, 'utf8')
        assert.deepEqual(run(), [0, NOTE(500)])
        assert.equal(fs.readFileSync(fp, 'utf8'), flat)
        fs.writeFileSync(fp, '# 經驗\n', 'utf8')
        assert.deepEqual(run(), [0, '經驗檔: 未逾上限或無可搬'])
        //有二級標題者依設定之 keepBytes 搬出(未採用該設定者以預設 18000 計, 無可搬)
        fs.writeFileSync(path.join(root, 'settings.json'), JSON.stringify({ ...st, resources: {}, rsi: { ...st.rsi, docLimits: { maxBytes: 500, keepBytes: 300 } } }), 'utf8')
        fs.writeFileSync(fp, SECS, 'utf8')
        let [status, line] = run()
        assert.equal(status, 0)
        assert.match(line, /^經驗檔 \S+ → \S+ KB:第 1 ~ \d+ 條\(\d+ 條\)→ sgud\/exp\/experience_\d{8}\.md$/)
    })

    it('輪末之整理:沒有二級標題而逾上限者於輪次摘要列提示、不動檔;有者依設定之 maxBytes、keepBytes 搬出並列一列', () => {
        //於子行程執行(專案根由環境變數指定): 不碰本套件自身之 sgud
        let { root } = makeSynthProject(t.dir, 'roundEnd', { init: false })
        let fpS = path.join(root, 'settings.json')
        let st = JSON.parse(fs.readFileSync(fpS, 'utf8'))
        fs.writeFileSync(fpS, JSON.stringify({ ...st, rsi: { ...st.rsi, autoFill: false, docLimits: { maxBytes: 500, keepBytes: 300 } } }), 'utf8')
        let flat = `# 經驗\n\n${Array.from({ length: 80 }, (_, i) => `${i + 1}. **〔通則〕條 ${i}**: 內文內文內文`).join('\n')}\n`
        let urlOf = (...a) => JSON.stringify(pathToFileURL(path.join(FD_ROOT, 'src', ...a)).href)
        let fpC = path.join(t.dir, 'roundEnd.mjs')
        fs.writeFileSync(fpC, `
import fs from 'fs'
import path from 'path'
import { getSettings } from ${urlOf('cfg.mjs')}
import { makeProject } from ${urlOf('domain', 'domain.mjs')}
import { specHash } from ${urlOf('engineApi.mjs')}
let st = getSettings()
let docs = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
let dispatch = async (role, { prompt }) => {
    let wd = path.resolve(st.FD_ROOT, /請閱讀 (\\S+)\\/brief\\.md/.exec(prompt)[1])
    let tpl = JSON.parse(fs.readFileSync(path.join(wd, 'dream.template.json'), 'utf8'))
    let audits = tpl.audits.map((a) => ({ nodeId: a.nodeId, trust: 'trusted', action: 'accept', evidence: ['假審計'], issues: [] }))
    fs.writeFileSync(path.join(wd, 'dream.json'), JSON.stringify({ audits, synthesis: { summary: '假做夢', worked: [], failed: [], patterns: [], prevDirections: [] }, guidance: { directions: [], avoid: [], openQuestions: [], improvements: [], armProposals: [] }, expansion: [], docsUpdated: [] }), 'utf8')
    return { ok: true, agent: { kind: 'fake', model: 'fake-dream', effort: 'none' } }
}
let P = makeProject(st, { dispatch, gate: null, catalogFile: path.join(st.FD_ROOT, 'catalog.json') })
P.rsi.init()
let fpE = path.join(st.FD_ROOT, 'sgud', 'exp', 'experience.md')
fs.mkdirSync(path.dirname(fpE), { recursive: true })
let out = []
for (let i = 0; i < docs.length; i++) {
    let spec = { arms: [P.selectable[i].id], base: null }
    let id = P.idOf(spec)
    let metrics = { selHash: 's' + i, op: { eqYr: { mean: 10, min: -2, byPhase: [1, 2] }, monthlyOrders: { mean: 80 }, peakHold: { max: 20 } }, null: { mean: -3, excess: 5, z: 1, p: 0.02 } }
    P.rsi.store.putNode({ id, spec, specHash: specHash(spec), status: 'executed', parents: [], round: i + 1, raw: { metrics, issues: [] }, score: { S: 10 + i, ladder: 1, flags: { vetoed: false, why: [] } }, evidence: { trust: null } })
    P.records.putNodeDoc({ nodeId: id, round: i + 1, attempt: 1, status: 'verified', createdAt: '2026-03-02T00:00:00.000Z', spec, task: { goal: '合成', type: 'explore', claim: null, arms: [], base: null, refs: [], direction: null }, agent: { role: 'node', kind: 'fake', model: 'fake-node', durationSec: 600, ok: true, error: null }, plan: { target: 't', approach: 'a', hypotheses: [] }, code: { artifact: 'pick.mjs', files: [], reused: [] }, results: { claimed: { S: 10 + i }, experiments: [] }, conclusion: { outcome: 'neutral', summary: 's', findings: [], limitations: [], nextIdeas: [] }, harness: { ok: true, summary: [], notes: [], score: { S: 10 + i, ladder: 1, flags: { vetoed: false, why: [] } }, fingerprint: 's' + i, checks: { issues: [], nEvals: 2 }, validation: null, raw: { metrics }, evalJson: null, error: null }, audit: null, history: [] })
    fs.writeFileSync(fpE, docs[i], 'utf8')
    let r = await P.domain.hooks.afterRound({ round: i + 1, nodes: [P.rsi.store.getNode(id)] })
    out.push({ lines: r.lines.filter((l) => l.startsWith('專案文件整理')), text: fs.readFileSync(fpE, 'utf8') })
}
fs.writeFileSync(process.argv[3], JSON.stringify(out), 'utf8')
`, 'utf8')
        let fpIn = path.join(t.dir, 'roundEnd.in.json')
        let fpOut = path.join(t.dir, 'roundEnd.out.json')
        fs.writeFileSync(fpIn, JSON.stringify([flat, SECS]), 'utf8')
        let env = { ...process.env, ARSI_ROOT: root }
        delete env.ARSI_AGENT_ROLE
        let r = spawnSync(process.execPath, [fpC, fpIn, fpOut], { cwd: root, env, windowsHide: true, encoding: 'utf8', timeout: 60000 })
        assert.equal(r.status, 0, `${r.stdout}${r.stderr}`.slice(-600))
        let [a, b] = JSON.parse(fs.readFileSync(fpOut, 'utf8'))
        let kb = (n) => (n / 1024).toFixed(1)
        assert.deepEqual(a.lines, [`專案文件整理:經驗檔 ${kb(Buffer.byteLength(flat, 'utf8'))} KB 逾上限 ${kb(500)} KB 而沒有二級標題(行首之「## 」),未整理;請加上分節標題(以節為單位搬出較舊者)`])
        assert.equal(a.text, flat)
        assert.equal(b.lines.length, 1, JSON.stringify(b.lines))
        assert.match(b.lines[0], /^專案文件整理\(逾上限者把較舊之內容原文搬出,主檔留索引\):經驗檔 \S+ → \S+ KB\(第 1 ~ \d+ 條/)
        assert.ok(b.text.includes('## 已抽出之舊經驗') && b.text.length < SECS.length * 2 && !b.text.includes('第 1 節之內文'))
    })

    it('回饋檔:逾上限時保留表頭與最後數列,其餘搬出(帶同一表頭);檔頭加註去處', () => {
        let fp = path.join(t.dir, 'feedback.md')
        let row = (i) => `| 2026-11-12 | 類別 | 對象${i} | ${'內容'.repeat(60)} | 依據 |`
        fs.writeFileSync(fp, ['# 回饋', '', '> 說明', '', '| 日期 | 類別 | 對象 | 內容 | 依據 |', '|---|---|---|---|---|', ...Array.from({ length: 10 }, (_, i) => row(i + 1)), ''].join('\n'), 'utf8')
        assert.strictEqual(archiveFeedback({ fp, maxBytes: 1e6 }), null)
        let r = archiveFeedback({ fp, maxBytes: 1000, keepRows: 3, date: new Date('2026-11-12T00:00:00+08:00') })
        assert.deepEqual([r.moved, r.file], [7, 'feedback_20261112.md'])
        let main = fs.readFileSync(fp, 'utf8')
        let arc = fs.readFileSync(path.join(t.dir, 'feedback_20261112.md'), 'utf8')
        assert(main.includes('feedback_20261112.md') && main.includes('| 日期 | 類別 | 對象 | 內容 | 依據 |') && main.includes(row(8)) && main.includes(row(10)) && !main.includes(row(7)))
        assert(arc.includes('| 日期 | 類別 | 對象 | 內容 | 依據 |') && arc.includes(row(1)) && arc.includes(row(7)) && !arc.includes(row(8)))
    })
})
