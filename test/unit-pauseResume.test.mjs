import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import zlib from 'zlib'
import { spawn, spawnSync } from 'child_process'
import { pathToFileURL } from 'url'
import isPidAlive from 'wsemi/src/isPidAlive.mjs'
import { ADD_CODES } from 'w-recursi/src/loop/resume.mjs'
import { getSettings } from '../src/cfg.mjs'
import { specHash } from '../src/engineApi.mjs'
import { createArsi } from '../src/arsi/arsi.mjs'
import { createFileRecords } from '../src/arsi/records.mjs'
import { PAUSE_FILE, pauseFileOf, pauseFileExists, STOP_FILE, planGateOf, trailingFailures } from '../src/arsi/runner.mjs'
//新增之具名匯出(ADD_REASON_TEXT、addFailOf;2026-12-12)以命名空間取得(修前之複本無此匯出時, 本檔仍可載入, 各案以斷言失敗呈現)
import * as DOM from '../src/domain/domain.mjs'
import { FD_ROOT, NO_PID, makeTmp, writeSynthLedger } from './tools/synthLedger.mjs'
import { WDA_PURE_CJS } from './tools/wdaPure.mjs'


//輪內之暫停與跨行程接續(2026-12-11; 暫停檔 PAUSE、引擎 w-recursi 之 cfg.resume)
//  spec: ①暫停檔 PAUSE(狀態根之直下)= 停在下一個安全點; STOP 之「跑完本輪才停」不變
//        ②節點之間:不再派新節點, 已派者做完並入樹; 事件 round-paused(at nodes)、run-done(reason pause-file); 不寫 ROUND.json; 刪除暫停檔後再起 ⇒ 接續同一輪(同輪號、已完成之節點不再派)
//        ③節點已齊、輪末鉤子之前:事件 round-paused(at beforeDream)、ROUND.json 帶 paused 而 hook 為 null; 再起 ⇒ 補做夢(R-RUN-6)
//        ④行程於節點階段被殺 ⇒ 再起接續同一輪:已完成之節點不再派, 中斷之節點重跑(其工作夾之殘留移入 interrupted_{k})
//        ⑤無暫停檔時:事件之序、ROUND.json、狀態檔與改前同(不帶 paused / resumed 鍵)
//        ⑥補算:開始前有暫停檔 ⇒ 離開碼 3(同停止檔)
//        ⑦⑧加派(--mode add):對開著之輪(執行中 / 暫停中)加一個節點 ⇒ 節點之間或接續時受理;該節點之任務書列主控之加派說明;做夢審本輪檔案上之全部節點(含加派者)
//        ⑨加派:輪已結束 ⇒ 離開碼 3;請求不合 ⇒ 離開碼 2
//  修正輪(2026-12-12;主控裁示 Q1～Q4):
//        D1 起輪帶 expectRound:兩次詢問之間該輪變為不可接手 ⇒ 不起輪、事件 skipped(reason round-busy)、離開碼 3、不計連續失敗
//        D2 輪之狀態檔讀不到或損毀(RSI_ROUND_UNREADABLE)⇒ run-failed(經 errText)、狀態檔 stage error、離開碼 1
//        D3 末輪開著(plan.json 帶 resumable 而無 summary.json)而其持有者判為存活 ⇒ 不補做夢、不起輪(同 D1 之口徑;訊息「輪 rNNN 開著而其持有者判為存活;確認無他行程後再起」)
//        D4 中斷之重做 ⇒ 工作夾補回前一次交付之成品副本(重做之起點)
//        D5 加派之拒收只印結果碼與固定說明(不印引擎之 why;V20);RSI_ROUND_UNREADABLE ⇒ 離開碼 1
//        D10 加派之請求檔之錯誤依原因分訊息(不存在 / 讀不到 / 非 UTF-8 / 非 JSON / 非物件)、離開碼 2、於組裝專案之前(不寫狀態根)
//        另鎖住現行正確之行為:輪與輪之間之暫停、同輪先完成者不作參考(excludeRound)、重開機後 pid 被重用、接續前已被回收
//  第 1396 項(2026-12-20):替身行程已否結束以 exit 事件判定, 不以 pid 查存活(pid 可配給他行程)
describe('輪內之暫停(PAUSE)與跨行程接續', function () {

    describe('純函數', function () {
        it('PAUSE_FILE = PAUSE(與 STOP 不同檔);pauseFileOf / pauseFileExists 隨檔之有無', () => {
            let t = makeTmp('pausePure')
            try {
                assert.equal(PAUSE_FILE, 'PAUSE')
                assert.notEqual(PAUSE_FILE, STOP_FILE)
                assert.equal(pauseFileOf(t.dir), path.join(t.dir, 'PAUSE'))
                assert.equal(pauseFileExists(t.dir), false)
                fs.writeFileSync(pauseFileOf(t.dir), '')
                assert.equal(pauseFileExists(t.dir), true)
            }
            finally {
                t.cleanup()
            }
        })
        it('planGateOf:可接續之輪(nResume)⇒ 一般輪次照起;只做夢輪次不受理;未給 nResume 者判定與改前同', () => {
            assert.deepEqual(planGateOf({ nItems: 0, nResume: 1 }), { go: true })
            let b = planGateOf({ dreamOnly: true, nItems: 0, nResume: 1 })
            assert.deepEqual([b.go, b.reason], [false, 'dream-only-busy'])
            assert.deepEqual(planGateOf({ dreamOnly: true, nItems: 0, nResume: 0 }), { go: true }, '只做夢輪次:無可接續之輪(nResume 0)且計畫為空 ⇒ 照起')
            assert.equal(planGateOf({ nItems: 0 }).reason, 'frontier-empty')
            assert.equal(planGateOf({ nItems: 0, nResume: '1' }).reason, 'frontier-empty', '非整數視為 0')
        })
        //D5(Q3):拒收只印結果碼與其固定說明;說明之鍵 = 引擎之結果碼全集(引擎增減結果碼時本案即紅, 提醒補說明)
        it('D5 ADD_REASON_TEXT:鍵 = 引擎之 ADD_CODES(12 個)、說明皆為非空且互異之固定字串', () => {
            assert.ok(DOM.ADD_REASON_TEXT && typeof DOM.ADD_REASON_TEXT === 'object', 'domain.mjs 匯出 ADD_REASON_TEXT')
            assert.deepEqual(Object.keys(DOM.ADD_REASON_TEXT).sort(), ADD_CODES.slice().sort())
            assert.equal(ADD_CODES.length, 12)
            let texts = Object.values(DOM.ADD_REASON_TEXT)
            assert.ok(texts.every((x) => typeof x === 'string' && x.trim().length > 0))
            assert.equal(new Set(texts).size, texts.length, '說明互異')
            assert.ok(Object.isFrozen(DOM.ADD_REASON_TEXT))
        })
        it('D5 addFailOf:RSI_ADD_REJECTED ⇒ 離開碼 2、「不受理(<碼>):<固定說明>」(不含引擎之 why);RSI_BAD_ARG ⇒ 2;RSI_ROUND_CLOSED ⇒ 3;其餘(含 RSI_ROUND_UNREADABLE、未知之碼、非物件)⇒ null', () => {
            assert.equal(typeof DOM.addFailOf, 'function', 'domain.mjs 匯出 addFailOf')
            let E = (code, extra = {}) => Object.assign(new Error('engine message ARM_SECRET_X'), { code, ...extra })
            for (let c of ADD_CODES) {
                let f = DOM.addFailOf(E('RSI_ADD_REJECTED', { reason: c, why: 'why ARM_SECRET_X node_1234abcd' }))
                assert.deepEqual(f, { exit: 2, text: `不受理(${c}):${DOM.ADD_REASON_TEXT[c]}` }, c)
                assert.ok(!f.text.includes('ARM_SECRET_X') && !f.text.includes('1234abcd'), `${c}: 不回顯引擎之 why 與訊息`)
            }
            assert.deepEqual(DOM.addFailOf(E('RSI_BAD_ARG')), { exit: 2, text: '--round 須為正整數(省略 = 末輪)' })
            assert.deepEqual(DOM.addFailOf(E('RSI_ROUND_CLOSED')), { exit: 3, text: '無開著之輪(節點階段已結束,或 --round 所指不是末輪);下一輪請改以前緣之提案' })
            for (let x of [E('RSI_ROUND_UNREADABLE'), E('RSI_ADD_REJECTED', { reason: 'noSuchCode' }), E('RSI_ADD_REJECTED', { reason: 'toString' }), E('RSI_ADD_REJECTED'), E(undefined), new Error('x'), null, undefined, 'RSI_ROUND_CLOSED', 3]) {
                assert.strictEqual(DOM.addFailOf(x), null, String(x && x.code))
            }
        })
    })

    //D3 之「開著」:輪夾有 plan.json(帶 resumable v1 與 items)而無 summary.json;嚴格讀(不存在 ⇒ 否;讀不到或非 JSON ⇒ 拋 RSI_ROUND_UNREADABLE)
    describe('D3 openRoundOf、pendingDream 與 excludeRound(真領域;暫存夾之專案)', function () {
        this.timeout(120000)
        let t
        beforeEach(() => {
            t = makeTmp('openRound')
        })
        afterEach(() => {
            t.cleanup()
        })
        //mk: 暫存夾之專案(真領域、真 w-recursi);假派工記錄節點之任務書後拋錯(不入樹)
        let mk = () => {
            let st = getSettings()
            let d = path.join(t.dir, 'proj')
            st.resources = {}
            st.rsi.root = path.join(d, 'rsi')
            st.rsi.docLimits = false
            st.records = { nodeDir: path.join(d, 'rsi/records/nodes'), dreamDir: path.join(d, 'rsi/records/dreams'), trashDir: path.join(d, 'rsi/records/trash'), workDir: path.join(d, 'rsi/work'), toolboxDir: path.join(d, 'rsi/toolbox') }
            st.eval.ledgerDir = path.join(d, 'ledger')
            fs.mkdirSync(st.eval.ledgerDir, { recursive: true })
            fs.writeFileSync(path.join(st.eval.ledgerDir, 'meta.json'), JSON.stringify({ key: 'synthOpen' }), 'utf8')
            let briefs = []
            let dispatch = async (role, { prompt }) => {
                let m = /請閱讀 (\S+)\/brief\.md/.exec(prompt)
                briefs.push(m ? fs.readFileSync(path.join(path.resolve(st.FD_ROOT, m[1]), 'brief.md'), 'utf8') : null)
                throw new Error('fake: 節點派工例外')
            }
            let P = DOM.makeProject(st, { dispatch, gate: null, catalogFile: path.join(d, 'catalog.json') })
            P.rsi.init()
            return { P, briefs, fdOf: (n) => path.join(st.rsi.root, 'rounds', `r00${n}`) }
        }
        it('開著 ⇒ { round };有 summary.json、無 plan.json、plan.json 無 resumable v1 或 items 非陣列、輪號非正整數 ⇒ null', () => {
            let { P, fdOf } = mk()
            assert.equal(typeof P.openRoundOf, 'function', '專案物件有 openRoundOf')
            let fd = fdOf(1)
            assert.strictEqual(P.openRoundOf(1), null, '無輪夾')
            fs.mkdirSync(fd, { recursive: true })
            assert.strictEqual(P.openRoundOf(1), null, '無 plan.json')
            let put = (o) => fs.writeFileSync(path.join(fd, 'plan.json'), JSON.stringify(o), 'utf8')
            put({ resumable: { v: 1 }, items: [] })
            assert.deepEqual(P.openRoundOf(1), { round: 1 })
            for (let x of [0, -1, 1.5, '1', null, undefined, NaN]) {
                assert.strictEqual(P.openRoundOf(x), null, String(x))
            }
            //輪號 0 之輪夾即使帶開輪檔亦不算開著(輪號自 1 起;不讀 r000)
            fs.mkdirSync(fdOf(0), { recursive: true })
            fs.writeFileSync(path.join(fdOf(0), 'plan.json'), JSON.stringify({ resumable: { v: 1 }, items: [] }), 'utf8')
            assert.strictEqual(P.openRoundOf(0), null, '輪號 0 ⇒ null(r000 帶開輪檔亦然)')
            for (let o of [{ items: [] }, { resumable: { v: 2 }, items: [] }, { resumable: 1, items: [] }, { resumable: { v: 1 } }, { resumable: { v: 1 }, items: {} }, [], null]) {
                put(o)
                assert.strictEqual(P.openRoundOf(1), null, JSON.stringify(o))
            }
            put({ resumable: { v: 1 }, items: [] })
            fs.writeFileSync(path.join(fd, 'summary.json'), '{}', 'utf8')
            assert.strictEqual(P.openRoundOf(1), null, '已結束(有 summary.json)')
            //summary.json 存在者不讀 plan.json(已結束之輪之 plan.json 損毀不影響)
            fs.writeFileSync(path.join(fd, 'plan.json'), '{損毀', 'utf8')
            assert.strictEqual(P.openRoundOf(1), null)
        })
        it('plan.json 非 JSON 或讀不到(非不存在)⇒ 拋 code RSI_ROUND_UNREADABLE(訊息帶輪夾與檔名、不帶內容)', () => {
            let { P, fdOf } = mk()
            let fd = fdOf(1)
            fs.mkdirSync(fd, { recursive: true })
            fs.writeFileSync(path.join(fd, 'plan.json'), '{損毀之內容XYZ', 'utf8')
            assert.throws(() => P.openRoundOf(1), (e) => e.code === 'RSI_ROUND_UNREADABLE' && e.message.includes('r001/plan.json') && !e.message.includes('XYZ'))
            fs.rmSync(path.join(fd, 'plan.json'))
            fs.mkdirSync(path.join(fd, 'plan.json'))
            assert.throws(() => P.openRoundOf(1), (e) => e.code === 'RSI_ROUND_UNREADABLE' && e.message.includes('r001/plan.json'), '讀不到(資料夾)')
        })
        it('pendingDream:最新一輪之節點已入樹而做夢未交付;該輪開著 ⇒ null(不補做夢);該輪已結束 ⇒ 補做夢;plan.json 損毀 ⇒ 拋 RSI_ROUND_UNREADABLE', () => {
            let { P, fdOf } = mk()
            let spec = { arms: [P.selectable[0].id], base: null }
            P.rsi.store.putNode({ id: P.idOf(spec), spec, specHash: specHash(spec), status: 'executed', parents: [], round: 1 })
            let fd = fdOf(1)
            fs.mkdirSync(fd, { recursive: true })
            fs.writeFileSync(path.join(fd, 'plan.json'), JSON.stringify({ resumable: { v: 1 }, items: [] }), 'utf8')
            assert.strictEqual(P.pendingDream(), null, '開著(不論可否接手)⇒ 不補做夢')
            fs.writeFileSync(path.join(fd, 'plan.json'), '{損毀', 'utf8')
            assert.throws(() => P.pendingDream(), (e) => e.code === 'RSI_ROUND_UNREADABLE')
            fs.writeFileSync(path.join(fd, 'summary.json'), '{}', 'utf8')
            assert.deepEqual(P.pendingDream(), { round: 1, nodeIds: [P.idOf(spec)] }, '已結束而做夢未交付 ⇒ 補做夢')
        })
        //輪內續跑之下節點一完成即入樹 ⇒ 節點階段中同輪先完成者不作參考(與改前「同輪之節點於節點階段不在樹上」相同);接縫不用替身: 領域之評估器 → taskFor → arsi.runNode → 任務書
        it('同輪先完成之節點不作參考(excludeRound):本輪(r1)已執行之節點不列於 r1 之節點之任務書;前提:同一節點列於他輪(r2)之節點之任務書', async () => {
            let { P, briefs } = mk()
            let specX = { arms: [P.selectable[0].id], base: null }
            let idX = P.idOf(specX)
            let metrics = { selHash: 'sel-x', ext: {}, op: { eqYr: { mean: 12.5, min: -1.5, byPhase: [1, 2, 3, 4, 5, 6, 7] }, monthlyOrders: { mean: 90 }, peakHold: { max: 30 }, winRate: 0.4 } }
            P.rsi.store.putNode({ id: idX, spec: specX, specHash: specHash(specX), status: 'executed', parents: [], round: 1, raw: { metrics, issues: [] }, score: { S: 7, ladder: 3, flags: { vetoed: false, why: [] } } })
            let specY = { arms: [P.selectable[1].id], base: null }
            await assert.rejects(() => P.domain.evaluator.evaluate(specY, {}, { round: 1 }), /fake/)
            await assert.rejects(() => P.domain.evaluator.evaluate(specY, {}, { round: 2 }), /fake/)
            assert.equal(briefs.length, 2)
            assert.ok(briefs[1].includes(idX), '前提: 他輪之節點之任務書列該節點為參考')
            assert.ok(!briefs[0].includes(idX), '同輪先完成者不作參考')
        })
        //addNode(領域)之 round(主控裁示 2026-12-12 乙;原: 非正整數視為未給而改投末輪):未給(undefined、null)= 末輪;給了而非正整數 ⇒ 原樣轉交引擎而拒收
        //  (引擎拋 RSI_BAD_ARG ⇒ addFailOf 離開碼 2);命令列之 --round 先擋非正整數(離開碼 2)
        it('addNode 之 round 給了而非正整數(0、-1、1.5、非數字字串、空字串、布林、NaN、Infinity、物件)⇒ 拒收 RSI_BAD_ARG(addFailOf ⇒ 離開碼 2);未給(undefined、null)⇒ 末輪(無開著之輪 ⇒ RSI_ROUND_CLOSED)', () => {
            let { P } = mk()
            let req = { arms: [P.selectable[0].id] }
            let errOf = (fn) => {
                try {
                    fn()
                    return null
                }
                catch (err) {
                    return err
                }
            }
            let lab = (x) => (typeof x === 'string' ? JSON.stringify(x) : x && typeof x === 'object' ? '物件' : String(x))
            assert.equal((errOf(() => P.addNode(req)) || {}).code, 'RSI_ROUND_CLOSED', '前提: 未給 round 而無開著之輪')
            for (let opt of [{}, { round: undefined }, { round: null }, null, undefined]) {
                assert.equal((errOf(() => P.addNode(req, opt)) || {}).code, 'RSI_ROUND_CLOSED', `未給:${opt && 'round' in opt ? lab(opt.round) : `無 round 鍵(${lab(opt)})`} ⇒ 末輪`)
            }
            for (let x of [0, -1, 1.5, 'x', '', true, NaN, Infinity, {}]) {
                let err = errOf(() => P.addNode(req, { round: x }))
                assert.equal((err || {}).code, 'RSI_BAD_ARG', `round ${lab(x)} ⇒ 拒收(不改投末輪)`)
                assert.deepEqual(DOM.addFailOf(err), { exit: 2, text: '--round 須為正整數(省略 = 末輪)' }, `round ${lab(x)} ⇒ 離開碼 2`)
            }
            //給了者原樣轉交 ⇒ 數字字串依引擎之判定(wsemi iseint, min 1)為有效之輪號而照收(不拒收;無開著之輪 ⇒ RSI_ROUND_CLOSED)
            for (let x of ['1', ' 2 ']) {
                assert.equal((errOf(() => P.addNode(req, { round: x })) || {}).code, 'RSI_ROUND_CLOSED', `round ${lab(x)} ⇒ 依引擎照收(非 RSI_BAD_ARG)`)
            }
        })
        //taskFor 之 goal(節點文件「任務」一節之一句): 有起點者寫起點節點 id 之前 8 字, 從零者寫「從零」
        it('taskFor 之 goal:有起點 ⇒「於起點節點 <id 前 8 字> 之成品上」;從零 ⇒「從零」', () => {
            let { P } = mk()
            let specX = { arms: [P.selectable[0].id], base: null }
            let idX = P.idOf(specX)
            P.rsi.store.putNode({ id: idX, spec: specX, specHash: specHash(specX), status: 'executed', parents: [], round: 1 })
            assert.ok(idX.length > 8, '前提: 節點 id 長於 8 字')
            let g1 = P.taskFor({ arms: [P.selectable[1].id], base: idX }, 2).goal
            assert.ok(g1.includes(`, 於起點節點 ${idX.slice(0, 8)} 之成品上`), g1)
            let g0 = P.taskFor({ arms: [P.selectable[1].id], base: null }, 2).goal
            assert.ok(g0.includes(', 從零') && !g0.includes('起點節點'), g0)
        })
    })

    describe('runNode:中斷之派工之殘留(opt.runningDir 之標記)', function () {
        let t
        beforeEach(() => {
            t = makeTmp('runNodeInt')
        })
        afterEach(() => {
            t.cleanup()
        })
        let mk = (calls) => createArsi({
            records: createFileRecords({ nodeDir: path.join(t.dir, 'nodes'), dreamDir: path.join(t.dir, 'dreams'), trashDir: path.join(t.dir, 'trash') }),
            workDir: path.join(t.dir, 'work'),
            runningDir: path.join(t.dir, 'running'),
            artifactFiles: ['x.mjs'],
            dispatch: async (role, a) => {
                let wd = path.dirname(a.logFile)
                calls.push({ role, running: fs.existsSync(path.join(t.dir, 'running', path.basename(wd) + '.json')), root: fs.readdirSync(path.dirname(wd)).sort(), files: fs.readdirSync(wd).sort() })
                fs.writeFileSync(path.join(wd, 'x.mjs'), 'v')
                fs.writeFileSync(path.join(wd, 'node.json'), JSON.stringify({ plan: { target: 't', approach: 'a' }, code: { artifact: 'x.mjs' }, results: { claimed: { S: 1 }, experiments: [] }, conclusion: { outcome: 'neutral', summary: 's' } }))
                return { ok: true, agent: { kind: 'fake', model: 'fake' } }
            },
            verify: async () => ({ ok: true, raw: { p: 1 }, score: { S: 1, ladder: 0, flags: { vetoed: false, why: [] } }, summary: [{ key: 'S', label: 'S', value: 1 }], notes: [], fingerprint: 'f', issues: [], checks: {} }),
            texts: { nodeBrief: (c) => `brief ${c.nodeId}`, nodePrompt: () => 'p', nodeTemplate: () => ({ t: 1 }), dreamBrief: () => 'd', dreamPrompt: () => 'p', dreamTemplate: () => ({}) },
            log: () => {},
        })
        it('派工中有標記(節點工作夾之外)、結束後刪除;工作夾內不見標記;上一次中斷之殘留(與標記)移入 interrupted_1 後照常派工(第 1 次)', async () => {
            let calls = []
            let arsi = mk(calls)
            let r1 = await arsi.runNode({ nodeId: 'n1', spec: { arms: ['A'] }, round: 1, task: {} })
            assert.equal(r1.doc.attempt, 1)
            assert.equal(calls[0].running, true, '派工時已有標記')
            assert.ok(!fs.existsSync(path.join(t.dir, 'running', 'n1.json')), '結束後刪除')
            assert.deepEqual(calls[0].root, ['n1'], '工作夾之根不含標記')
            assert.ok(!calls[0].files.some((x) => /running/.test(x)), 'agent 所見之工作夾不含標記')
            //模擬另一節點之派工中斷:工作夾內留半成品與標記(節點文件未寫)
            let wd2 = path.join(t.dir, 'work', 'n2')
            fs.mkdirSync(path.join(wd2, 'sub'), { recursive: true })
            fs.mkdirSync(path.join(t.dir, 'running'), { recursive: true })
            fs.writeFileSync(path.join(t.dir, 'running', 'n2.json'), JSON.stringify({ nodeId: 'n2', round: 3, attempt: 1, pid: 999999, startedAt: 'x' }))
            fs.writeFileSync(path.join(wd2, 'node.json'), '{半成品')
            fs.writeFileSync(path.join(wd2, 'agent_a1.log'), '中斷前之日誌')
            fs.writeFileSync(path.join(wd2, 'sub', 'k.txt'), 'k')
            let r2 = await arsi.runNode({ nodeId: 'n2', spec: { arms: ['A'] }, round: 3, task: {} })
            assert.equal(r2.doc.attempt, 1, '無節點文件 ⇒ 仍為第 1 次')
            assert.equal(r2.doc.status, 'verified')
            let int = path.join(wd2, 'interrupted_1')
            assert.deepEqual(fs.readdirSync(int).sort(), ['.running.json', 'agent_a1.log', 'node.json', 'sub'].sort())
            assert.ok(!calls[1].files.includes('agent_a1.log'), `派工時工作夾不含中斷前之日誌(替身派工不寫日誌):${calls[1].files.join(',')}`)
            assert.ok(!calls[1].files.includes('sub'), '派工時工作夾不含中斷前之子夾')
            assert.ok(!fs.existsSync(path.join(t.dir, 'running', 'n2.json')))
        })
        it('派工拋錯 ⇒ 標記亦刪除(只有行程被殺才留下);未給 runningDir ⇒ 不寫標記(與改前同)', async () => {
            let seen = []
            let mkThrow = (runningDir) => createArsi({
                records: createFileRecords({ nodeDir: path.join(t.dir, 'nodes'), dreamDir: path.join(t.dir, 'dreams'), trashDir: path.join(t.dir, 'trash') }),
                workDir: path.join(t.dir, 'work'),
                ...(runningDir ? { runningDir } : {}),
                artifactFiles: ['x.mjs'],
                dispatch: async (role, a) => {
                    seen.push(fs.existsSync(path.join(t.dir, 'running', `${path.basename(path.dirname(a.logFile))}.json`)))
                    throw new Error('派工失敗')
                },
                verify: async () => ({ ok: false }),
                texts: { nodeBrief: () => 'b', nodePrompt: () => 'p', nodeTemplate: () => ({}), dreamBrief: () => 'd', dreamPrompt: () => 'p', dreamTemplate: () => ({}) },
                log: () => {},
            })
            await assert.rejects(() => mkThrow(path.join(t.dir, 'running')).runNode({ nodeId: 'n3', spec: { arms: ['A'] }, round: 1, task: {} }), /派工失敗/)
            assert.ok(!fs.existsSync(path.join(t.dir, 'running', 'n3.json')))
            await assert.rejects(() => mkThrow(null).runNode({ nodeId: 'n4', spec: { arms: ['A'] }, round: 1, task: {} }), /派工失敗/)
            assert.deepEqual(seen, [true, false], '有 runningDir 者派工時有標記;未給者無')
        })
        //D4 之替身(以下三案共用): dispatch 記錄 agent 所見之工作夾(檔名、成品副本之內容)後交 onDispatch 處置; 每次 mkD 為一個新之實例(另一個行程之替身)
        let mkD = (seen, onDispatch) => createArsi({
            records: createFileRecords({ nodeDir: path.join(t.dir, 'nodes'), dreamDir: path.join(t.dir, 'dreams'), trashDir: path.join(t.dir, 'trash') }),
            workDir: path.join(t.dir, 'work'),
            runningDir: path.join(t.dir, 'running'),
            artifactFiles: ['x.mjs'],
            dispatch: async (role, a) => {
                let wd = path.dirname(a.logFile)
                seen.push({ files: fs.readdirSync(wd).sort(), x: fs.existsSync(path.join(wd, 'x.mjs')) ? fs.readFileSync(path.join(wd, 'x.mjs'), 'utf8') : null })
                return onDispatch(wd)
            },
            verify: async () => ({ ok: true, raw: { p: 1 }, score: { S: 1, ladder: 0, flags: { vetoed: false, why: [] } }, summary: [{ key: 'S', label: 'S', value: 1 }], notes: [], fingerprint: 'f', issues: [], checks: {} }),
            texts: { nodeBrief: (c) => `brief ${c.nodeId} a${c.attempt}`, nodePrompt: () => 'p', nodeTemplate: () => ({ t: 1 }), dreamBrief: () => 'd', dreamPrompt: () => 'p', dreamTemplate: () => ({}) },
            log: () => {},
        })
        //交付: 寫成品(content 為 null ⇒ 不交付成品)與節點文件
        let deliver = (content) => (wd) => {
            if (content !== null) {
                fs.writeFileSync(path.join(wd, 'x.mjs'), content)
            }
            fs.writeFileSync(path.join(wd, 'node.json'), JSON.stringify({ plan: { target: 't', approach: 'a' }, code: { artifact: 'x.mjs' }, results: { claimed: { S: 1 }, experiments: [] }, conclusion: { outcome: 'neutral', summary: 's' } }))
            return { ok: true, agent: { kind: 'fake', model: 'fake' } }
        }
        //節點 n1 之重做之派工中斷(行程被殺之替身: 寫半成品後永不返回 ⇒ 標記留下、節點文件不寫); 回傳之 promise 於進入派工時落定(派工前即拋錯 ⇒ 拒絕)
        let hangRework = (seen, spec, content) => new Promise((resolve, reject) => {
            mkD(seen, (wd) => {
                fs.writeFileSync(path.join(wd, 'x.mjs'), content)
                resolve()
                return new Promise(() => {})
            }).runNode({ nodeId: 'n1', spec, round: 1, task: {}, rework: '重做說明' }).catch(reject)
        })
        //D4: 任務書寫「成品另留一份在工作夾供你修改」(重做之起點);中斷之重做之殘留(含該副本)移入 interrupted_{k} 後, 須自前一次之封存夾補回
        it('D4 重做之派工中斷後再派:殘留(含半成品)移入 interrupted_1、工作夾補回前一次交付之成品副本(內容 = attempt1 之版);新一次為第 2 次(原: 工作夾無成品副本)', async () => {
            let seen = []
            let spec = { arms: ['A'] }
            await mkD(seen, deliver('第1次交付')).runNode({ nodeId: 'n1', spec, round: 1, task: {} })
            await hangRework(seen, spec, '半成品')
            assert.equal(seen[1].x, '第1次交付', '前提: 未中斷之重做之起點 = 前一次之成品')
            assert.ok(fs.existsSync(path.join(t.dir, 'running', 'n1.json')), '前提: 中斷之派工留下標記')
            //另一個行程(新之實例)再派同一節點之重做
            let r3 = await mkD(seen, deliver('第2次交付')).runNode({ nodeId: 'n1', spec, round: 1, task: {}, rework: '重做說明' })
            let wd = path.join(t.dir, 'work', 'n1')
            assert.equal(seen[2].x, '第1次交付', `agent 所見之工作夾有成品副本且為前一次交付之版:${JSON.stringify(seen[2])}`)
            assert.ok(seen[2].files.includes('interrupted_1') && seen[2].files.includes('attempt1'), JSON.stringify(seen[2].files))
            assert.equal(fs.readFileSync(path.join(wd, 'interrupted_1', 'x.mjs'), 'utf8'), '半成品', '中斷之半成品存查於 interrupted_1')
            assert.equal(fs.readFileSync(path.join(wd, 'attempt1', 'x.mjs'), 'utf8'), '第1次交付', '封存夾之版不變')
            assert.equal(r3.doc.attempt, 2)
            assert.ok(!fs.existsSync(path.join(t.dir, 'running', 'n1.json')))
        })
        //外審 F4: 前一案之前一次恰為第 1 次、中斷恰 1 次 ⇒ 寫死 attempt1 或 interrupted_1 之變異測不出; 本案前一次為第 2 次(attempt1 與 attempt2 之成品內容不同)且連續中斷兩次
        it('D4 第 2 次交付後之重做連續中斷兩次:殘留依序移入 interrupted_1、interrupted_2;每次再派之起點皆補回 attempt2 之成品(= 第 2 次交付之版,非 attempt1 之版);封存夾不變;新一次為第 3 次', async () => {
            let seen = []
            let spec = { arms: ['A'] }
            let wd = path.join(t.dir, 'work', 'n1')
            await mkD(seen, deliver('第1次交付')).runNode({ nodeId: 'n1', spec, round: 1, task: {} })
            let r2 = await mkD(seen, deliver('第2次交付')).runNode({ nodeId: 'n1', spec, round: 1, task: {}, rework: '重做說明' })
            assert.equal(r2.doc.attempt, 2, '前提: 前一次為第 2 次')
            await hangRework(seen, spec, '半成品1')
            await hangRework(seen, spec, '半成品2')
            let r5 = await mkD(seen, deliver('第3次交付')).runNode({ nodeId: 'n1', spec, round: 1, task: {}, rework: '重做說明' })
            assert.equal(seen.length, 5, '前提: 派工 5 次(交付 2、中斷 2、交付 1)')
            assert.equal(seen[2].x, '第2次交付', '前提: 未中斷之重做之起點 = 前一次(第 2 次)之成品')
            assert.equal(seen[3].x, '第2次交付', `第 1 次中斷後再派之起點 = attempt2 之成品:${JSON.stringify(seen[3])}`)
            assert.equal(seen[4].x, '第2次交付', `第 2 次中斷後再派之起點 = attempt2 之成品:${JSON.stringify(seen[4])}`)
            assert.ok(seen[4].files.includes('interrupted_1') && seen[4].files.includes('interrupted_2'), JSON.stringify(seen[4].files))
            assert.equal(fs.readFileSync(path.join(wd, 'interrupted_1', 'x.mjs'), 'utf8'), '半成品1', '第 1 次中斷之半成品存查於 interrupted_1')
            assert.equal(fs.readFileSync(path.join(wd, 'interrupted_2', 'x.mjs'), 'utf8'), '半成品2', '第 2 次中斷之半成品存查於 interrupted_2')
            assert.ok(fs.existsSync(path.join(wd, 'interrupted_1', '.running.json')) && fs.existsSync(path.join(wd, 'interrupted_2', '.running.json')), '兩次中斷之標記各自存查')
            assert.equal(fs.readFileSync(path.join(wd, 'attempt1', 'x.mjs'), 'utf8'), '第1次交付', '封存夾 attempt1 不變')
            assert.equal(fs.readFileSync(path.join(wd, 'attempt2', 'x.mjs'), 'utf8'), '第2次交付', '封存夾 attempt2 不變')
            assert.equal(r5.doc.attempt, 3)
            assert.ok(!fs.existsSync(path.join(t.dir, 'running', 'n1.json')))
        })
        //前一次之節點文件無 attempt(舊格式; 讀時視為第 1 次, 同封存之 attempt{n})⇒ 補回之來源與封存同為 attempt1
        it('D4 前一次之節點文件無 attempt(舊格式,視為第 1 次)而其重做中斷後再派 ⇒ 自 attempt1 補回成品副本(與封存同一夾);新一次為第 2 次', async () => {
            let seen = []
            let spec = { arms: ['A'] }
            let wd = path.join(t.dir, 'work', 'n1')
            await mkD(seen, deliver('第1次交付')).runNode({ nodeId: 'n1', spec, round: 1, task: {} })
            let fpDoc = path.join(t.dir, 'nodes', 'n1.json')
            let doc = JSON.parse(fs.readFileSync(fpDoc, 'utf8'))
            assert.equal(doc.attempt, 1, '前提: 文件之 attempt 為 1')
            delete doc.attempt
            fs.writeFileSync(fpDoc, JSON.stringify(doc))
            await hangRework(seen, spec, '半成品')
            assert.equal(seen[1].x, '第1次交付', '前提: 重做之起點 = 前一次之成品')
            assert.equal(fs.readFileSync(path.join(wd, 'attempt1', 'x.mjs'), 'utf8'), '第1次交付', '前提: 無 attempt 之文件之封存夾為 attempt1')
            let r3 = await mkD(seen, deliver('第2次交付')).runNode({ nodeId: 'n1', spec, round: 1, task: {}, rework: '重做說明' })
            assert.equal(seen[2].x, '第1次交付', `中斷後再派之起點 = attempt1 之成品:${JSON.stringify(seen[2])}`)
            assert.ok(!seen[2].files.includes('attempt0'), JSON.stringify(seen[2].files))
            assert.equal(fs.readFileSync(path.join(wd, 'interrupted_1', 'x.mjs'), 'utf8'), '半成品')
            assert.equal(r3.doc.attempt, 2)
        })
        //外審 F5: 前一次之封存夾無該成品(前一次未交付成品)⇒ 不補、不拋錯(arsi.mjs 之「存在且為檔」之判定)
        it('D4 對照:前一次未交付成品(封存夾無該檔)而其重做中斷後再派 ⇒ 不補成品副本、不拋錯;殘留照常移入 interrupted_1;新一次為第 2 次', async () => {
            let seen = []
            let spec = { arms: ['A'] }
            let wd = path.join(t.dir, 'work', 'n1')
            await mkD(seen, deliver(null)).runNode({ nodeId: 'n1', spec, round: 1, task: {} })
            await hangRework(seen, spec, '半成品')
            assert.equal(seen[1].x, null, '前提: 前一次未交付成品 ⇒ 重做之起點無成品')
            assert.ok(!fs.existsSync(path.join(wd, 'attempt1', 'x.mjs')), '前提: 封存夾無該成品')
            let r3 = await mkD(seen, deliver('第2次交付')).runNode({ nodeId: 'n1', spec, round: 1, task: {}, rework: '重做說明' })
            assert.equal(seen[2].x, null, `封存夾無成品 ⇒ 不補:${JSON.stringify(seen[2])}`)
            assert.equal(fs.readFileSync(path.join(wd, 'interrupted_1', 'x.mjs'), 'utf8'), '半成品')
            assert.equal(r3.doc.attempt, 2)
        })
        it('D4 對照:中斷者為首次之派工(無前一次之節點文件)⇒ 不補任何成品副本(與改前同)', async () => {
            let calls = []
            let arsi = mk(calls)
            let wd2 = path.join(t.dir, 'work', 'n5')
            fs.mkdirSync(wd2, { recursive: true })
            fs.mkdirSync(path.join(t.dir, 'running'), { recursive: true })
            fs.writeFileSync(path.join(t.dir, 'running', 'n5.json'), JSON.stringify({ nodeId: 'n5', round: 1, attempt: 1, pid: 999999, startedAt: 'x' }))
            fs.writeFileSync(path.join(wd2, 'x.mjs'), '首次之半成品')
            await arsi.runNode({ nodeId: 'n5', spec: { arms: ['A'] }, round: 1, task: {} })
            assert.ok(!calls[0].files.includes('x.mjs'), `首次之派工不補成品:${calls[0].files.join(',')}`)
            assert.equal(fs.readFileSync(path.join(wd2, 'interrupted_1', 'x.mjs'), 'utf8'), '首次之半成品')
        })
    })

    describe('命令列 g_rsi.mjs --mode round(合成專案根、替身派工套件)', function () {
        this.timeout(600000)
        let t
        before(() => {
            t = makeTmp('pauseCli')
        })
        after(() => {
            t.cleanup()
        })
        //替身派工套件: 節點 = 以範例挑選模組交付(可被迴圈重跑);做夢 = 審計全部採納並更新專案文件
        //  QSTUB_PAUSE_AT=k: 第 k 個節點之派工時建立暫停檔(該節點照常交付);QSTUB_HANG_AT=k: 第 k 個節點之派工記一列後不返回(供殺行程)
        //  QSTUB_PAUSE_DREAM=1: 做夢交付時建立暫停檔(輪與輪之間之安全點);各節點之紀錄另帶 addSec(任務書之「主控之加派說明」段)
        let STUB = `
const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')
const rec = (x) => fs.appendFileSync(process.env.QSTUB_LOG, JSON.stringify(x) + '\\n')
let nNode = 0
module.exports = {
    ${WDA_PURE_CJS}
    providers: [{ id: 'ocgo:opencode-go/m', kind: 'opencode', provider: 'opencode-go', model: 'opencode-go/m', envVar: 'OPENCODE_GO_KEYS' }],
    readEnvFile: () => ({ OPENCODE_GO_KEYS: 'oc_sk_TESTKEY00000001' }),
    opencodeGoUsage: async () => ({ ok: true, limited: false, usage: { rolling: { percent: 0, resetsAt: '2026-01-01T05:00:00.000Z' }, weekly: { percent: 10, resetsAt: '2026-01-05T00:00:00.000Z' } } }),
    dispatchOpencode: async (prompt, opts) => {
        nNode++
        const m = /請閱讀 (\\S+)\\/brief\\.md/.exec(prompt)
        const wd = path.resolve(opts.cwd, m[1])
        const id = path.basename(wd)
        const files = fs.readdirSync(wd)
        if (String(nNode) === process.env.QSTUB_HANG_AT) {
            rec({ fn: 'node', id, hang: true, files })
            await new Promise((r) => setTimeout(r, 600000))
        }
        const brief0 = fs.readFileSync(path.join(wd, 'brief.md'), 'utf8')
        const iAdd = brief0.indexOf('### 主控之加派說明')
        rec({ fn: 'node', id, files, addBrief: iAdd >= 0, addSec: iAdd >= 0 ? brief0.slice(iAdd, iAdd + 600) : null })
        if (String(nNode) === process.env.QSTUB_ADD_AT) {
            const r = spawnSync(process.execPath, [process.env.QSTUB_RSI, '--mode', 'add', '--file', process.env.QSTUB_ADD_FILE], { cwd: opts.cwd, env: process.env, windowsHide: true, encoding: 'utf8' })
            rec({ fn: 'add', status: r.status, out: String(r.stdout || '') + String(r.stderr || '') })
        }
        if (String(nNode) === process.env.QSTUB_PAUSE_AT) {
            fs.writeFileSync(path.join(process.env.QSTUB_ROOT, 'rsi', 'PAUSE'), '')
        }
        const brief = fs.readFileSync(path.join(wd, 'brief.md'), 'utf8')
        const arms = /export const meta = \\{ arms: \\[([^\\]]*)\\]/.exec(brief)[1]
        const src = 'export const meta = { arms: [' + arms + '], params: {}, desc: "替身" }\\nexport default function pick(ctx) {\\n    let ids = []\\n    for (let s = 0; s < ctx.n; s += 2) {\\n        ids.push(s)\\n    }\\n    return ids\\n}\\n'
        fs.writeFileSync(path.join(wd, 'pick.mjs'), src, 'utf8')
        fs.writeFileSync(path.join(wd, 'node.json'), JSON.stringify({ plan: { target: '替身', approach: '範例', hypotheses: ['流程'] }, code: { artifact: path.relative(opts.cwd, path.join(wd, 'pick.mjs')).replace(/\\\\/g, '/'), files: [], reused: [], notes: '' }, results: { claimed: {}, experiments: [] }, conclusion: { outcome: 'neutral', summary: '替身', findings: [], limitations: [], nextIdeas: [] } }))
        return { ok: true, stdout: 'DONE', durationMs: 5 }
    },
    dispatchClaude: async (prompt, opts) => {
        const m = /請閱讀 (\\S+)\\/brief\\.md/.exec(prompt)
        const wd = path.resolve(opts.cwd, m[1])
        const tpl = JSON.parse(fs.readFileSync(path.join(wd, 'dream.template.json'), 'utf8'))
        rec({ fn: 'dream', round: tpl.round, ids: tpl.audits.map((a) => a.nodeId) })
        fs.writeFileSync(path.join(wd, 'dream.json'), JSON.stringify({ audits: tpl.audits.map((a) => ({ nodeId: a.nodeId, trust: 'trusted', action: 'accept', evidence: ['替身'], issues: [] })), synthesis: { summary: '替身做夢', worked: [], failed: [], patterns: [], prevDirections: [] }, guidance: { directions: [], avoid: [], openQuestions: [], improvements: [], armProposals: [] }, expansion: [], docsUpdated: [] }))
        for (const f of ['sgud/state/state.md', 'sgud/exp/experience.md']) {
            fs.mkdirSync(path.dirname(path.join(opts.cwd, f)), { recursive: true })
            fs.writeFileSync(path.join(opts.cwd, f), '替身做夢所更新\\n')
        }
        if (process.env.QSTUB_PAUSE_DREAM === '1') {
            fs.writeFileSync(path.join(process.env.QSTUB_ROOT, 'rsi', 'PAUSE'), '')
        }
        return { ok: true, stdout: 'DONE', durationMs: 5 }
    },
    getQuotaClaude: async () => ({ ok: true, windows: [{ label: 'week', usedPercent: 10, resetAt: '' }] }),
}
`
        let mkProject = (name, { nodes = 3 } = {}) => {
            let dir = path.join(t.dir, name)
            fs.mkdirSync(path.join(dir, 'skills', 'node_modules', 'w-dispatch-ai'), { recursive: true })
            fs.mkdirSync(path.join(dir, 'arms'), { recursive: true })
            fs.copyFileSync(path.join(FD_ROOT, 'arms', 'base.json'), path.join(dir, 'arms', 'base.json'))
            writeSynthLedger(path.join(dir, 'ledger'), { n: 60, nBars: 2400, seed: 7 })
            let st = JSON.parse(fs.readFileSync(path.join(FD_ROOT, 'settings.json'), 'utf8'))
            //合成帳本之期間與評估設定(同 unit-fillCli)
            st.periods = { train: { start: '2022-07-01T00:00:00', end: '2023-01-17T00:00:00' }, backtest: { start: '2023-02-01T00:00:00', end: '2023-08-05T00:00:00' } }
            st.eval = { ledgerDir: './ledger', warmupDays: 60, cadenceDays: 7, phases: [0, 3], horizons: [7], nullDraws: 8, seed: 1, fitEnd: { long: '2022-11-01T00:00:00', short: '2023-02-01T00:00:00' }, limits: { monthlyOrders: 400, peakHold: 50 }, timeoutSec: 240 }
            st.dispatch = { skillsRoot: path.join(dir, 'skills'), envFile: path.join(dir, '.env') }
            st.rsi = { ...st.rsi, nodesPerRound: nodes, parallelNodes: 1, backfill: true, formGate: false, exposure: true, rankBy: 'key', docLimits: false, autoFill: false, memberCheck: false }
            st.resources = {}
            st.agents = { node: { kind: 'opencode', id: 'ocgo:opencode-go/m', variant: 'high', timeoutMin: 1 }, dream: { kind: 'claude', model: 'claude-opus-5-5', effort: 'xhigh', timeoutMin: 1 } }
            fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(st, null, 1))
            fs.writeFileSync(path.join(dir, '.env'), 'OPENCODE_GO_KEYS=oc_sk_TESTKEY00000001\n')
            fs.writeFileSync(path.join(dir, 'skills', 'node_modules', 'w-dispatch-ai', 'package.json'), JSON.stringify({ name: 'w-dispatch-ai', main: 'index.cjs' }))
            fs.writeFileSync(path.join(dir, 'skills', 'node_modules', 'w-dispatch-ai', 'index.cjs'), STUB)
            //專案之進入檔 g_eval.mjs(迴圈之重跑驗證以之評估節點之成品): 專案根 = 本夾, 載入本套件之命令列程式(同 initProject 所產之進入檔, 匯入路徑改指本套件)
            fs.writeFileSync(path.join(dir, 'g_eval.mjs'), `import path from 'path'\nimport { fileURLToPath } from 'url'\nprocess.env.ARSI_ROOT = path.dirname(fileURLToPath(import.meta.url))\nawait import(${JSON.stringify(pathToFileURL(path.join(FD_ROOT, 'src', 'cli', 'eval.mjs')).href)})\n`)
            return dir
        }
        let envOf = (dir, env) => ({ ...process.env, ARSI_ROOT: dir, QSTUB_LOG: path.join(dir, 'calls.log'), QSTUB_ROOT: dir, QSTUB_EXAMPLE: path.join(FD_ROOT, 'examples', 'pick_example.mjs'), ...env })
        let lines = (fp) => (fs.existsSync(fp) ? fs.readFileSync(fp, 'utf8').split(/\r?\n/).filter(Boolean).map((s) => JSON.parse(s)) : [])
        let readOut = (dir) => ({ calls: lines(path.join(dir, 'calls.log')), events: lines(path.join(dir, 'rsi', 'logs', 'events.jsonl')) })
        let MS_CHILD = 180000 //子行程之防懸置上限(不是規格;每次實跑約 2 秒,整機高負載時曾逾 60 秒)
        //runCli: 執行一次命令列;pre = 置於 rsi.mjs 之前之 node 引數(預載)
        let runCli = (dir, args, env = {}, pre = []) => {
            let r = spawnSync(process.execPath, [...pre, path.join(FD_ROOT, 'src', 'cli', 'rsi.mjs'), ...args], { cwd: t.dir, env: envOf(dir, env), windowsHide: true, encoding: 'utf8', timeout: MS_CHILD })
            return { status: r.status, out: `${r.stdout}\n${r.stderr}`, ...readOut(dir) }
        }
        //存活之他行程(模擬「持有者判為存活」或「重開機後 pid 被重用」): 只等待(時長須逾 MS_CHILD, 否則子行程較慢時它已先結束)、不寫任何檔;本 describe 結束時一律結束並回驗
        let sleepers = []
        let sleeper = async () => {
            let p = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 600000)'], { windowsHide: true, stdio: 'ignore' })
            sleepers.push(p)
            await new Promise((resolve, reject) => {
                p.once('spawn', resolve)
                p.once('error', reject)
            })
            return p
        }
        //行程是否已結束: 以本行程收到之 exit 事件為準(exitCode / signalCode 非 null;該事件依行程之控制代碼而發, 與 pid 無關)
        //  不以 pid 查存活: 行程結束後其 pid 可配給他行程, 查到的是別人(第 1396 項: 高負載下清理之回驗誤紅)
        let hasExited = (p) => p.exitCode !== null || p.signalCode !== null
        let killProc = async (p) => {
            if (hasExited(p)) {
                return
            }
            let exited = new Promise((resolve) => p.once('exit', resolve))
            spawnSync('taskkill', ['/T', '/F', '/PID', String(p.pid)], { windowsHide: true })
            await exited
        }
        let assertEnded = (list) => assert.ok(list.every(hasExited), '代替用之存活行程皆已結束')
        let endSleepers = async (list) => {
            for (let p of list) {
                await killProc(p)
            }
            assertEnded(list)
        }
        after(async () => {
            await endSleepers(sleepers)
        })
        it('替身行程已結束而其 pid 被他行程重用 ⇒ 清理之回驗仍過;仍在跑者回驗仍紅(第 1396 項: 不以 pid 查存活)', async () => {
            let s = await sleeper()
            //回驗不得放寬: 仍在跑之替身行程須判為未結束
            assert.throws(() => assertEnded([s]), /代替用之存活行程皆已結束/)
            //模擬 pid 重用: 該 pid 之存活探測(訊號 0)恆回存活, 其他 pid 與訊號照原樣
            let origKill = process.kill
            process.kill = (pid, sig) => (pid === s.pid && sig === 0 ? true : origKill.call(process, pid, sig))
            try {
                await endSleepers([s])
                assert.equal(isPidAlive(s.pid), true, '前提: 模擬生效(結束後以 pid 查仍回存活)')
            }
            finally {
                process.kill = origKill
            }
        })
        //killAt2: 起 --mode round(3 個節點)、第 2 個節點之派工懸置時殺行程(模擬中斷)⇒ { done1: 已完成之節點 id, hung: 中斷之節點 id }
        let killAt2 = async (dir) => {
            let p = spawn(process.execPath, [path.join(FD_ROOT, 'src', 'cli', 'rsi.mjs'), '--mode', 'round'], { cwd: t.dir, env: envOf(dir, { QSTUB_HANG_AT: '2' }), windowsHide: true, stdio: 'ignore' })
            let exited = new Promise((resolve) => p.on('exit', resolve))
            let t0 = Date.now()
            //等到派工紀錄出現懸置之一列, 或行程已結束(不必等滿上限即可判定前提不成立)
            while (!readOut(dir).calls.some((c) => c.hang) && !hasExited(p) && Date.now() - t0 < MS_CHILD) {
                await new Promise((resolve) => setTimeout(resolve, 200))
            }
            let c0 = readOut(dir).calls
            let code = p.exitCode
            //先結束行程再斷言: 前提不成立時亦不留下行程
            await killProc(p)
            await exited
            assert.ok(c0.some((c) => c.hang), `前提: 第 2 個節點已開始(行程之離開碼 ${code}, null 為仍在跑)`)
            assert.ok(hasExited(p), '前提: 被殺之行程已不在')
            return { done1: c0.filter((c) => c.fn === 'node' && !c.hang).map((c) => c.id), hung: c0.find((c) => c.hang).id }
        }
        //rewriteLiveness: 把 r001 之心跳(.alive.json)與遺留認領(節點檔 <id>.json.gz 與索引)之 pid / 時刻改寫 ⇒ { hadHeartbeat, claimsRewritten }(呼叫端斷言改寫筆數 > 0, 前提自驗)
        let rewriteLiveness = (dir, { pid, beatAt, claimAt = null }) => {
            let hb = path.join(dir, 'rsi', 'rounds', 'r001', '.alive.json')
            let hbOld = fs.existsSync(hb) ? JSON.parse(fs.readFileSync(hb, 'utf8')) : null
            fs.writeFileSync(hb, JSON.stringify({ pid, pidStartedAt: hbOld ? hbOld.pidStartedAt : beatAt, beatAt }))
            let n = 0
            if (claimAt) {
                let fdNodes = path.join(dir, 'rsi', 'tree', 'nodes')
                for (let f of fs.readdirSync(fdNodes).filter((x) => x.endsWith('.json.gz'))) {
                    let fp = path.join(fdNodes, f)
                    let node = JSON.parse(zlib.gunzipSync(fs.readFileSync(fp)).toString('utf8'))
                    if (node.claim && ['planned', 'running'].includes(node.status)) {
                        node.claim = { ...node.claim, pid, at: claimAt }
                        fs.writeFileSync(fp, zlib.gzipSync(Buffer.from(JSON.stringify(node), 'utf8')))
                        n++
                    }
                }
                let fpIdx = path.join(dir, 'rsi', 'tree', 'index.jsonl')
                let rows = lines(fpIdx).map((r) => (r.claim && ['planned', 'running'].includes(r.status) ? { ...r, claim: { ...r.claim, pid, at: claimAt } } : r))
                fs.writeFileSync(fpIdx, rows.map((r) => JSON.stringify(r)).join('\n') + '\n')
            }
            return { hadHeartbeat: !!hbOld, claimsRewritten: n }
        }
        //pauseAt1: 起 --mode round、第 1 個節點交付後暫停(r001 開著)⇒ 刪暫停檔與派工紀錄 ⇒ 回已完成之節點 id
        let pauseAt1 = (dir) => {
            let r0 = runCli(dir, ['--mode', 'round'], { QSTUB_PAUSE_AT: '1' })
            assert.deepEqual(r0.events.map((e) => e.event), ['run-start', 'round-paused', 'run-done'], r0.out)
            fs.rmSync(path.join(dir, 'rsi', 'PAUSE'))
            fs.rmSync(path.join(dir, 'calls.log'))
            assert.equal(r0.calls.filter((c) => c.fn === 'node').length, 1)
            return r0.calls.filter((c) => c.fn === 'node').map((c) => c.id)
        }
        let BUSY_MSG = '輪 r001 開著而其持有者判為存活;確認無他行程後再起'
        let roundDirs = (dir) => (fs.existsSync(path.join(dir, 'rsi', 'rounds')) ? fs.readdirSync(path.join(dir, 'rsi', 'rounds')).filter((d) => /^r\d+$/.test(d)) : [])
        let statusOf = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'rsi', 'STATUS.json'), 'utf8'))
        let roundJsonOf = (dir, n) => JSON.parse(fs.readFileSync(path.join(dir, 'rsi', 'rounds', `r00${n}`, 'ROUND.json'), 'utf8'))
        let recsOf = (dir, n) => {
            let fd = path.join(dir, 'rsi', 'rounds', `r00${n}`, 'nodes')
            return fs.existsSync(fd) ? fs.readdirSync(fd).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)) : []
        }

        it('⑤ 無暫停檔:事件 run-start → round-done → run-done、ROUND.json 與狀態檔不帶 paused / resumed;各節點之完成紀錄於輪夾之 nodes/', () => {
            let dir = mkProject('plain', { nodes: 2 })
            let r = runCli(dir, ['--mode', 'round'])
            assert.equal(r.status, 0, r.out)
            assert.deepEqual(r.events.map((e) => e.event), ['run-start', 'round-done', 'run-done'], r.out)
            assert.strictEqual(r.events[2].reason, undefined)
            let R = roundJsonOf(dir, 1)
            assert.strictEqual(R.paused, undefined)
            assert.equal(R.nodes.length, 2)
            assert.ok(R.nodes.every((n) => n.status === 'executed'), JSON.stringify(R.nodes))
            assert.ok(R.hook && R.hook.dream, '做夢已交付')
            let stt = statusOf(dir)
            assert.equal('paused' in stt, false)
            assert.equal('resumed' in stt, false)
            assert.deepEqual(recsOf(dir, 1).sort(), R.nodes.map((n) => n.id).sort())
            assert.deepEqual(r.calls.filter((c) => c.fn === 'dream').map((c) => c.ids.length), [2])
        })

        it('② 暫停於節點之間:第 1 個節點交付後不再派;round-paused(at nodes)、run-done(pause-file)、無 ROUND.json;刪除暫停檔後再起 ⇒ 接續第 1 輪(已完成者不再派)、做夢審全部節點', () => {
            let dir = mkProject('pauseNodes', { nodes: 3 })
            let r = runCli(dir, ['--mode', 'round'], { QSTUB_PAUSE_AT: '1' })
            assert.equal(r.status, 0, r.out)
            assert.deepEqual(r.events.map((e) => e.event), ['run-start', 'round-paused', 'run-done'], r.out)
            assert.deepEqual([r.events[1].round, r.events[1].at, r.events[1].done, r.events[1].pending], [1, 'nodes', 1, 2])
            assert.ok(typeof r.events[1].wallMin === 'number' && r.events[1].wallMin >= 0, `round-paused 帶本輪已歷之分鐘數:${JSON.stringify(r.events[1])}`)
            assert.equal(r.events[2].reason, 'pause-file')
            assert.equal(r.events[2].stopped, '暫停於節點之間(暫停檔 rsi/PAUSE 存在)', 'run-done 之 stopped 寫明暫停之理由(暫停檔之相對路徑)')
            assert.equal(trailingFailures(r.events), 0, '暫停不計為失敗')
            let nodes1 = r.calls.filter((c) => c.fn === 'node').map((c) => c.id)
            assert.equal(nodes1.length, 1, '只派了 1 個節點')
            assert.equal(r.calls.filter((c) => c.fn === 'dream').length, 0, '未做夢')
            assert.ok(!fs.existsSync(path.join(dir, 'rsi', 'rounds', 'r001', 'ROUND.json')), '本輪未結束 ⇒ 無 ROUND.json')
            assert.ok(!fs.existsSync(path.join(dir, 'rsi', 'rounds', 'r001', 'summary.json')))
            assert.deepEqual(recsOf(dir, 1), nodes1, '已完成之節點已入樹並有完成紀錄')
            let stt = statusOf(dir)
            assert.deepEqual([stt.paused.round, stt.paused.at, stt.paused.done, stt.paused.pending, stt.run.reason, stt.paused.why, stt.stage], [1, 'nodes', 1, 2, 'pause-file', '暫停檔 rsi/PAUSE 存在', 'done'])
            assert.equal(stt.round, 1, '狀態檔之 round = 開著之輪')
            //暫停檔仍在 ⇒ 再起不啟動(skipped pause-file)
            let r1 = runCli(dir, ['--mode', 'round'])
            assert.equal(r1.status, 3, r1.out)
            assert.deepEqual(r1.events.slice(3).map((e) => [e.event, e.reason]), [['skipped', 'pause-file']])
            fs.rmSync(path.join(dir, 'rsi', 'PAUSE'))
            fs.rmSync(path.join(dir, 'calls.log'))
            let r2 = runCli(dir, ['--mode', 'round'])
            assert.equal(r2.status, 0, r2.out)
            assert.deepEqual(r2.events.slice(4).map((e) => e.event), ['run-start', 'round-done', 'run-done'], r2.out)
            assert.equal(r2.events[5].round, 1, '接續第 1 輪')
            let nodes2 = r2.calls.filter((c) => c.fn === 'node').map((c) => c.id)
            assert.equal(nodes2.length, 2, '只派未完成之 2 個')
            assert.ok(!nodes2.includes(nodes1[0]), '已完成者不再派')
            assert.deepEqual(roundDirs(dir), ['r001'], '不開新輪')
            let R = roundJsonOf(dir, 1)
            assert.equal(R.nodes.length, 3)
            assert.strictEqual(R.paused, undefined)
            let dreams = r2.calls.filter((c) => c.fn === 'dream')
            assert.equal(dreams.length, 1)
            assert.deepEqual(dreams[0].ids.sort(), [...nodes1, ...nodes2].sort(), '做夢審本輪全部節點(含暫停前完成者)')
            assert.equal('paused' in statusOf(dir), false, '接續之輪開始時移除 paused')
            let logText = r2.out + fs.readFileSync(path.join(dir, 'rsi', 'logs', fs.readdirSync(path.join(dir, 'rsi', 'logs')).find((f) => /\.log$/.test(f)) || 'events.jsonl'), 'utf8')
            assert.ok(logText.includes('接續已開而未完成之輪 r001:計畫 3 個節點、已完成 1 個(沿用, 不再派)、待跑 2 個'), '日誌寫明接續之輪與其計畫、已完成、待跑之節點數')
        })

        it('③ 暫停於節點已齊、輪末鉤子之前:round-paused(at beforeDream)、ROUND.json 帶 paused 而 hook 為 null、未做夢;再起 ⇒ 補做夢(round-done recovered)', () => {
            let dir = mkProject('pauseDream', { nodes: 1 })
            let r = runCli(dir, ['--mode', 'round'], { QSTUB_PAUSE_AT: '1' })
            assert.equal(r.status, 0, r.out)
            assert.deepEqual(r.events.map((e) => e.event), ['run-start', 'round-paused', 'run-done'], r.out)
            assert.deepEqual([r.events[1].round, r.events[1].at, r.events[1].nExecuted, r.events[1].nError, r.events[1].summary], [1, 'beforeDream', 1, 0, 'rsi/rounds/r001/ROUND.json'])
            assert.ok(typeof r.events[1].wallMin === 'number' && r.events[1].wallMin >= 0, JSON.stringify(r.events[1]))
            assert.equal(r.events[2].reason, 'pause-file')
            assert.equal(r.events[2].stopped, '暫停於節點入樹後、輪末鉤子之前(暫停檔 rsi/PAUSE 存在)', 'run-done 之 stopped 寫明暫停之時點與理由')
            assert.equal(r.calls.filter((c) => c.fn === 'dream').length, 0, '未做夢')
            let R = roundJsonOf(dir, 1)
            assert.equal(R.hook, null)
            assert.equal(R.paused.at, 'beforeDream')
            assert.equal(statusOf(dir).paused.at, 'beforeDream')
            fs.rmSync(path.join(dir, 'rsi', 'PAUSE'))
            fs.rmSync(path.join(dir, 'calls.log'))
            let r2 = runCli(dir, ['--mode', 'round', '--rounds', '1'], { QSTUB_PAUSE_AT: '1' })
            assert.equal(r2.status, 0, r2.out)
            let evs = r2.events.slice(3)
            assert.deepEqual(evs.slice(0, 2).map((e) => e.event), ['run-start', 'round-done'], r2.out)
            assert.deepEqual([evs[1].round, evs[1].recovered], [1, true], '補做夢')
            let dreams = r2.calls.filter((c) => c.fn === 'dream')
            assert.ok(dreams.length >= 1 && dreams[0].ids.length === 1, JSON.stringify(dreams))
            assert.ok(roundJsonOf(dir, 1).hook.dream, '補做夢後 ROUND.json 之 hook 已交付')
        })

        it('④ 行程於節點階段被殺 ⇒ 再起接續第 1 輪:已完成之節點不再派、中斷之節點重跑(殘留移入 interrupted_1)、不開新輪', async () => {
            let dir = mkProject('kill', { nodes: 3 })
            let { done1, hung } = await killAt2(dir)
            assert.equal(done1.length, 1)
            assert.deepEqual(recsOf(dir, 1), done1)
            fs.rmSync(path.join(dir, 'calls.log'))
            let r2 = runCli(dir, ['--mode', 'round'])
            assert.equal(r2.status, 0, r2.out)
            let evs = r2.events
            assert.deepEqual(evs.slice(-3).map((e) => e.event), ['run-start', 'round-done', 'run-done'], r2.out)
            assert.equal(evs[evs.length - 2].round, 1)
            let nodes2 = r2.calls.filter((c) => c.fn === 'node').map((c) => c.id)
            assert.equal(nodes2.length, 2)
            assert.ok(!nodes2.includes(done1[0]), '已完成者不再派')
            assert.ok(nodes2.includes(hung), '中斷之節點重跑')
            let hungCall = r2.calls.find((c) => c.fn === 'node' && c.id === hung)
            assert.ok(hungCall.files.includes('interrupted_1'), `中斷之殘留已移入 interrupted_1:${hungCall.files.join(',')}`)
            assert.ok(fs.existsSync(path.join(dir, 'rsi', 'work', hung, 'interrupted_1', '.running.json')))
            assert.deepEqual(roundDirs(dir), ['r001'])
            assert.equal(roundJsonOf(dir, 1).nodes.length, 3)
        })

        //加派之請求: 取臂目錄基底之最後一個可選之臂(與計畫之前幾個未試之臂不同), 從零
        let addReqOf = (dir, brief, extra = {}) => {
            let base = JSON.parse(fs.readFileSync(path.join(dir, 'arms', 'base.json'), 'utf8'))
            let arm = base.arms.filter((a) => a.selectable !== false).slice(-1)[0].id
            let fp = path.join(dir, 'add_req.json')
            fs.writeFileSync(fp, JSON.stringify({ arms: [arm], base: null, reason: '主控臨時加派', brief, ...extra }), 'utf8')
            return { fp, arm }
        }
        let RSI = path.join(FD_ROOT, 'src', 'cli', 'rsi.mjs')

        it('⑦ 執行中加派(--mode add,不取輪次鎖):於節點之間受理、該節點之任務書列主控之加派說明、做夢審含加派者、ROUND.json 3 個節點', () => {
            let dir = mkProject('addRun', { nodes: 2 })
            let { fp } = addReqOf(dir, '請以最簡單之寫法實作此臂\n第二行之說明')
            let r = runCli(dir, ['--mode', 'round'], { QSTUB_ADD_AT: '1', QSTUB_ADD_FILE: fp, QSTUB_RSI: RSI })
            assert.equal(r.status, 0, r.out)
            assert.deepEqual(r.events.map((e) => e.event), ['run-start', 'round-done', 'run-done'], r.out)
            let add = r.calls.find((c) => c.fn === 'add')
            assert.equal(add.status, 0, add.out)
            assert.match(add.out, /已加派: r001 之請求/)
            let nodes = r.calls.filter((c) => c.fn === 'node')
            assert.equal(nodes.length, 3, '計畫 2 + 加派 1')
            assert.deepEqual(nodes.map((c) => c.addBrief), [false, false, true], '只有加派之節點之任務書列主控之加派說明')
            //任務書之段落:主控之原文為本節點之任務內容(逐行引用)
            let sec = nodes[2].addSec
            assert.ok(sec.includes('下列為主控之原文,**為本節點之任務內容**'), sec)
            assert.ok(sec.includes('> 請以最簡單之寫法實作此臂\n> 第二行之說明\n'), sec)
            let R = roundJsonOf(dir, 1)
            assert.equal(R.nodes.length, 3)
            let dream = r.calls.find((c) => c.fn === 'dream')
            assert.deepEqual(dream.ids.sort(), nodes.map((c) => c.id).sort(), '做夢審含加派者')
            let fdAdd = path.join(dir, 'rsi', 'rounds', 'r001', 'add')
            let res = fs.readdirSync(fdAdd).filter((f) => f.endsWith('.result.json')).map((f) => JSON.parse(fs.readFileSync(path.join(fdAdd, f), 'utf8')))
            assert.deepEqual(res.map((x) => [x.status, x.id]), [['accepted', nodes[2].id]])
        })

        it('⑧ 暫停中加派 ⇒ 接續時一併派;做夢審計畫 + 加派之全部節點;請求給了之理由、提出者與說明原樣記於請求檔(不以預設蓋過)', () => {
            let dir = mkProject('addPaused', { nodes: 2 })
            let r = runCli(dir, ['--mode', 'round'], { QSTUB_PAUSE_AT: '1' })
            assert.deepEqual(r.events.map((e) => e.event), ['run-start', 'round-paused', 'run-done'], r.out)
            let first = r.calls.filter((c) => c.fn === 'node').map((c) => c.id)
            let { fp } = addReqOf(dir, '暫停中加派之說明', { by: '使用端之代理' })
            let a = runCli(dir, ['--mode', 'add', '--file', fp])
            assert.equal(a.status, 0, a.out)
            assert.match(a.out, /已加派: r001 之請求/)
            //給了之 reason / by / brief ⇒ 請求檔記其原值(預設「主控加派」、「main」只用於未給者,見 D5)
            let fdAdd = path.join(dir, 'rsi', 'rounds', 'r001', 'add')
            let rqs = fs.readdirSync(fdAdd).filter((f) => f.endsWith('.json') && !f.endsWith('.result.json')).map((f) => JSON.parse(fs.readFileSync(path.join(fdAdd, f), 'utf8')))
            assert.deepEqual(rqs.map((q) => [q.reason, q.by, q.brief]), [['主控臨時加派', '使用端之代理', '暫停中加派之說明']])
            fs.rmSync(path.join(dir, 'rsi', 'PAUSE'))
            fs.rmSync(path.join(dir, 'calls.log'))
            let r2 = runCli(dir, ['--mode', 'round'])
            assert.equal(r2.status, 0, r2.out)
            assert.deepEqual(r2.events.slice(3).map((e) => [e.event, e.round]), [['run-start', undefined], ['round-done', 1], ['run-done', undefined]], r2.out)
            let nodes2 = r2.calls.filter((c) => c.fn === 'node')
            assert.equal(nodes2.length, 2, '未完成 1 + 加派 1')
            assert.ok(!nodes2.some((c) => first.includes(c.id)))
            assert.deepEqual(nodes2.map((c) => c.addBrief).sort(), [false, true])
            assert.equal(r2.calls.find((c) => c.fn === 'dream').ids.length, 3)
            assert.deepEqual(roundDirs(dir), ['r001'])
        })

        let USAGE_ADD = '用法: node g_rsi.mjs --mode add --file <請求.json: { arms: [臂 id], base, reason, brief }> [--round N]'
        let outLines = (r) => r.out.split(/\r?\n/).filter(Boolean)
        it('⑨ 加派:輪已結束 ⇒ 離開碼 3(未加派之固定說明);請求不合 ⇒ 離開碼 2(不受理之結果碼);檔不存在 ⇒ 離開碼 2(invalid --file 之原因);未給 --file ⇒ 離開碼 2(用法)', () => {
            let dir = mkProject('addClosed', { nodes: 1 })
            let r = runCli(dir, ['--mode', 'round'])
            assert.equal(r.status, 0, r.out)
            let { fp } = addReqOf(dir, 'x')
            let a = runCli(dir, ['--mode', 'add', '--file', fp])
            assert.equal(a.status, 3, a.out)
            assert.deepEqual(outLines(a), ['未加派: 無開著之輪(節點階段已結束,或 --round 所指不是末輪);下一輪請改以前緣之提案'])
            fs.writeFileSync(path.join(dir, 'bad.json'), JSON.stringify({ arms: [] }))
            let b = runCli(dir, ['--mode', 'add', '--file', path.join(dir, 'bad.json')])
            assert.equal(b.status, 2, b.out)
            assert.deepEqual(outLines(b), ['未加派: 不受理(badRequest):請求不合(arms 須為臂 id 之非空陣列)'])
            let c = runCli(dir, ['--mode', 'add', '--file', path.join(dir, 'nope.json')])
            assert.equal(c.status, 2, c.out)
            assert.deepEqual(outLines(c), ['invalid --file: must be an existing file (the add request)', USAGE_ADD])
            let d = runCli(dir, ['--mode', 'add'])
            assert.equal(d.status, 2, d.out)
            assert.deepEqual(outLines(d), [USAGE_ADD])
        })

        it('D10 加派之請求檔之錯誤依原因分訊息(不存在 / 讀不到 / 非 UTF-8 / 非 JSON / 非物件)、離開碼 2、不帶路徑;於組裝專案之前(未建狀態根);BOM 開頭之 JSON 照收(原: 一律只印用法、且先建狀態根)', () => {
            let dir = mkProject('addFile', { nodes: 1 })
            let fd = path.join(dir, 'reqs_zq')
            fs.mkdirSync(fd)
            let put = (name, buf) => {
                fs.writeFileSync(path.join(fd, name), buf)
                return path.join(fd, name)
            }
            let cases = [
                [path.join(fd, 'nope.json'), 'must be an existing file (the add request)'],
                [fd, 'must be a readable file (the add request)'],
                [put('bin.json', Buffer.from([0x7b, 0xff, 0xfe, 0x7d])), 'must be UTF-8 text (the add request)'],
                [put('notjson.json', '{arms: [x]'), 'must be JSON (the add request)'],
                [put('arr.json', '[{"arms":["A"]}]'), 'must be a JSON object { arms, base, reason, brief } (the add request)'],
                [put('null.json', 'null'), 'must be a JSON object { arms, base, reason, brief } (the add request)'],
                [put('str.json', '"x"'), 'must be a JSON object { arms, base, reason, brief } (the add request)'],
                [put('empty.json', ''), 'must be JSON (the add request)'],
            ]
            for (let [fp, want] of cases) {
                let r = runCli(dir, ['--mode', 'add', '--file', fp])
                assert.equal(r.status, 2, `${path.basename(fp)}: ${r.out}`)
                assert.deepEqual(outLines(r), [`invalid --file: ${want}`, USAGE_ADD], path.basename(fp))
                assert.ok(!r.out.includes('reqs_zq'), '訊息不帶路徑')
            }
            assert.ok(!fs.existsSync(path.join(dir, 'rsi')), '請求檔不合者不經組裝專案與狀態根之建立')
            //BOM 開頭之合格 JSON ⇒ 通過請求檔之檢查(其後:無開著之輪 ⇒ 離開碼 3)
            let bom = put('bom.json', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(JSON.stringify({ arms: ['A01_nt'] }), 'utf8')]))
            let r = runCli(dir, ['--mode', 'add', '--file', bom])
            assert.equal(r.status, 3, r.out)
            assert.deepEqual(outLines(r), ['未加派: 無開著之輪(節點階段已結束,或 --round 所指不是末輪);下一輪請改以前緣之提案'])
        })

        it('D5 加派被拒(暫停中之開著之輪):只印結果碼與固定說明(不回顯臂 id 與引擎之 why)、離開碼 2;--round 非末輪 ⇒ 3;受理者之請求檔(從零 ⇒ parentId root、理由與提出者之預設);輪之狀態檔損毀 ⇒ 離開碼 1', () => {
            let dir = mkProject('addReject', { nodes: 2 })
            pauseAt1(dir)
            let fd = path.join(dir, 'rsi', 'rounds', 'r001')
            let put = (name, o) => {
                fs.writeFileSync(path.join(dir, name), JSON.stringify(o))
                return path.join(dir, name)
            }
            let add = (fp, extra = []) => runCli(dir, ['--mode', 'add', '--file', fp, ...extra])
            let a1 = add(put('noarm.json', { arms: ['NO_SUCH_ARM_QZ'], reason: 'x' }))
            assert.equal(a1.status, 2, a1.out)
            assert.deepEqual(outLines(a1), [`未加派: 不受理(invalidSpec):${DOM.ADD_REASON_TEXT.invalidSpec}`])
            assert.ok(!a1.out.includes('NO_SUCH_ARM_QZ'), '不回顯臂 id')
            let plan = JSON.parse(fs.readFileSync(path.join(fd, 'plan.json'), 'utf8'))
            let a2 = add(put('inplan.json', { arms: plan.items[0].spec.arms, base: plan.items[0].spec.base || null }))
            assert.equal(a2.status, 2, a2.out)
            assert.deepEqual(outLines(a2), [`未加派: 不受理(inPlan):${DOM.ADD_REASON_TEXT.inPlan}`])
            for (let [name, o] of [['str.json', { arms: 'A01_nt' }], ['num.json', { arms: [1] }], ['empty.json', { arms: [] }], ['none.json', { reason: 'x' }]]) {
                let a = add(put(name, o))
                assert.equal(a.status, 2, `${name}: ${a.out}`)
                assert.deepEqual(outLines(a), [`未加派: 不受理(badRequest):${DOM.ADD_REASON_TEXT.badRequest}`], name)
            }
            let base = JSON.parse(fs.readFileSync(path.join(dir, 'arms', 'base.json'), 'utf8'))
            let arm = base.arms.filter((a) => a.selectable !== false).slice(-1)[0].id
            let fpOk = put('ok.json', { arms: [arm] })
            let a3 = add(fpOk, ['--round', '2'])
            assert.equal(a3.status, 3, a3.out)
            assert.deepEqual(outLines(a3), ['未加派: 無開著之輪(節點階段已結束,或 --round 所指不是末輪);下一輪請改以前緣之提案'])
            assert.ok(!fs.existsSync(path.join(fd, 'add')) || fs.readdirSync(path.join(fd, 'add')).length === 0, '被拒者不寫請求檔')
            let a4 = add(fpOk, ['--round', '1'])
            assert.equal(a4.status, 0, a4.out)
            assert.match(a4.out, /已加派: r001 之請求/)
            let reqs = fs.readdirSync(path.join(fd, 'add')).filter((f) => f.endsWith('.json') && !f.endsWith('.result.json'))
            assert.equal(reqs.length, 1)
            let rq = JSON.parse(fs.readFileSync(path.join(fd, 'add', reqs[0]), 'utf8'))
            assert.deepEqual([rq.spec, rq.parentId, rq.reason, rq.by, 'brief' in rq], [{ arms: [arm], base: null }, 'root', '主控加派', 'main', false])
            //輪之狀態檔損毀 ⇒ 不是「請求不合」:離開碼 1、印經遮罩之原因
            fs.writeFileSync(path.join(fd, 'plan.json'), '{損毀')
            let a5 = add(put('ok2.json', { arms: [arm], reason: 'y' }))
            assert.equal(a5.status, 1, a5.out)
            assert.match(a5.out, /未加派: .*r001\/plan\.json/)
        })

        it('D3 末輪開著而其持有者判為存活(心跳為存活之他行程)⇒ 不補做夢、不起輪:事件 skipped(round-busy)、離開碼 3、不計連續失敗、r001 仍開著、不開 r002;持有者結束後再起 ⇒ 接續 r001(原: 對未完成之 r001 補做夢並隨即開 r002)', async () => {
            let dir = mkProject('busyOpen', { nodes: 3 })
            let nodes1 = pauseAt1(dir)
            let s = await sleeper()
            //暫停時引擎已移除心跳檔 ⇒ 寫一份「存活之他行程」之心跳(紀錄時刻 = 現在)
            let beatAt = new Date().toISOString()
            rewriteLiveness(dir, { pid: s.pid, beatAt })
            let r = runCli(dir, ['--mode', 'round'])
            assert.equal(r.status, 3, r.out)
            let evs = r.events.slice(3)
            assert.deepEqual(evs.map((e) => [e.event, e.reason]), [['run-start', undefined], ['skipped', 'round-busy']], r.out)
            assert.deepEqual([evs[1].round, evs[1].detail], [1, BUSY_MSG])
            assert.match(r.out, new RegExp(`本次不啟動: ${BUSY_MSG}`))
            assert.equal(trailingFailures(r.events), 0, '不計為連續失敗')
            assert.equal(r.calls.length, 0, '未派節點、未做夢')
            assert.deepEqual(roundDirs(dir), ['r001'])
            assert.ok(!fs.existsSync(path.join(dir, 'rsi', 'rounds', 'r001', 'summary.json')), 'r001 仍開著')
            let stt = statusOf(dir)
            assert.deepEqual([stt.stage, stt.done, stt.error, stt.run.reason, stt.run.stopped], ['done', true, null, 'round-busy', BUSY_MSG])
            //持有者結束 ⇒ 可接手 ⇒ 再起即接續 r001
            //  心跳之 pid 改為查無行程之代號: 剛結束之 pid 可能已配給他行程而判為仍存活(第 1396 項)
            await killProc(s)
            rewriteLiveness(dir, { pid: NO_PID, beatAt })
            let r2 = runCli(dir, ['--mode', 'round'])
            assert.equal(r2.status, 0, r2.out)
            assert.deepEqual(r2.events.slice(5).map((e) => [e.event, e.round]), [['run-start', undefined], ['round-done', 1], ['run-done', undefined]], r2.out)
            let nodes2 = r2.calls.filter((c) => c.fn === 'node').map((c) => c.id)
            assert.equal(nodes2.length, 2)
            assert.ok(!nodes2.includes(nodes1[0]))
            assert.deepEqual(roundDirs(dir), ['r001'])
        })

        it('D1 起輪時帶 expectRound:問過引擎(可接手)之後、起輪之前該輪變為不可接手 ⇒ 引擎拋 RSI_ROUND_MISMATCH(零寫入)⇒ 事件 skipped(round-busy)、離開碼 3、不開 r002、不派節點(原: 引擎開 r002 而協定仍帶輪號 1)', async () => {
            let dir = mkProject('busyMismatch', { nodes: 3 })
            pauseAt1(dir)
            let s = await sleeper()
            let pre = ['--import', pathToFileURL(path.join(FD_ROOT, 'test', 'tools', 'busyOnExplore.mjs')).href]
            let fdR1 = path.join(dir, 'rsi', 'rounds', 'r001')
            let r = runCli(dir, ['--mode', 'round'], { QBUSY_PID: String(s.pid), QBUSY_ROUND_DIR: fdR1 }, pre)
            assert.equal(JSON.parse(fs.readFileSync(path.join(fdR1, '.alive.json'), 'utf8')).pid, s.pid, '前提: 預載已於起輪前把心跳改為存活之他行程')
            assert.equal(r.status, 3, r.out)
            let evs = r.events.slice(3)
            assert.deepEqual(evs.map((e) => [e.event, e.reason]), [['run-start', undefined], ['skipped', 'round-busy']], r.out)
            assert.deepEqual([evs[1].round, evs[1].detail], [1, BUSY_MSG])
            assert.equal(trailingFailures(r.events), 0)
            assert.equal(r.calls.filter((c) => c.fn === 'node').length, 0, '未派節點')
            assert.deepEqual(roundDirs(dir), ['r001'], '未開新輪')
            assert.ok(!fs.existsSync(path.join(fdR1, 'summary.json')))
            assert.equal(statusOf(dir).run.reason, 'round-busy')
        })

        it('D2 末輪之 plan.json 損毀(暫停後)⇒ run-failed(訊息帶 r001/plan.json)、狀態檔 stage error、離開碼 1、計入連續失敗(原: 只有 run-start、狀態檔不更新)', () => {
            let dir = mkProject('corruptPlan', { nodes: 3 })
            pauseAt1(dir)
            fs.writeFileSync(path.join(dir, 'rsi', 'rounds', 'r001', 'plan.json'), '{損毀之內容XYZ')
            let r = runCli(dir, ['--mode', 'round'])
            assert.equal(r.status, 1, r.out)
            let evs = r.events.slice(3)
            assert.deepEqual(evs.map((e) => e.event), ['run-start', 'run-failed'], r.out)
            assert.match(evs[1].error, /r001\/plan\.json/)
            assert.ok(!evs[1].error.includes('XYZ'), '不帶檔之內容')
            assert.equal(trailingFailures(r.events), 1, '計入連續失敗')
            let stt = statusOf(dir)
            assert.deepEqual([stt.stage, stt.done], ['error', true])
            assert.match(stt.error, /r001\/plan\.json/)
            assert.equal(r.calls.length, 0)
        })

        it('暫停於輪與輪之間(--rounds 2;第 1 輪之做夢交付時建立暫停檔)⇒ 第 1 輪照常結束、不起第 2 輪(run-done reason pause-file、rounds 1)、無 r002', () => {
            let dir = mkProject('pauseBetween', { nodes: 1 })
            let r = runCli(dir, ['--mode', 'round', '--rounds', '2'], { QSTUB_PAUSE_DREAM: '1' })
            assert.equal(r.status, 0, r.out)
            assert.deepEqual(r.events.map((e) => e.event), ['run-start', 'round-done', 'run-done'], r.out)
            assert.deepEqual([r.events[2].reason, r.events[2].rounds, r.events[2].stopped], ['pause-file', 1, '暫停檔 rsi/PAUSE 存在'])
            assert.deepEqual(roundDirs(dir), ['r001'])
            assert.equal(r.calls.filter((c) => c.fn === 'dream').length, 1)
            assert.equal(statusOf(dir).run.reason, 'pause-file')
        })

        it('重開機後 pid 被重用(心跳與遺留認領之 pid 為一個啟動晚於紀錄之存活行程)⇒ 仍接續 r001:已完成者不再派、中斷者重跑、做夢審 3 個、不開新輪', async () => {
            let dir = mkProject('pidReuse', { nodes: 3 })
            let { done1, hung } = await killAt2(dir)
            let s = await sleeper()
            let past = new Date(Date.now() - 10 * 60000).toISOString()
            let rw = rewriteLiveness(dir, { pid: s.pid, beatAt: past, claimAt: past })
            assert.ok(rw.hadHeartbeat && rw.claimsRewritten > 0, `前提: 心跳與遺留認領皆已改寫:${JSON.stringify(rw)}`)
            fs.rmSync(path.join(dir, 'calls.log'))
            let r = runCli(dir, ['--mode', 'round'])
            assert.equal(r.status, 0, r.out)
            assert.deepEqual(r.events.slice(-3).map((e) => [e.event, e.round]), [['run-start', undefined], ['round-done', 1], ['run-done', undefined]], r.out)
            let nodes2 = r.calls.filter((c) => c.fn === 'node').map((c) => c.id)
            assert.equal(nodes2.length, 2)
            assert.ok(nodes2.includes(hung) && !nodes2.includes(done1[0]))
            assert.deepEqual(r.calls.filter((c) => c.fn === 'dream').map((c) => c.ids.length), [3])
            assert.deepEqual(roundDirs(dir), ['r001'])
        })

        it('接續前已有人回收遺留認領(他行程之 store.reclaimStale)⇒ 仍接續 r001 之全部未完成項(ROUND.json 3 個節點、不開新輪)', async () => {
            let dir = mkProject('reclaimed', { nodes: 3 })
            let { done1, hung } = await killAt2(dir)
            let rc = spawnSync(process.execPath, [path.join(FD_ROOT, 'test', 'tools', 'reclaimStale.mjs')], { cwd: t.dir, env: envOf(dir, {}), windowsHide: true, encoding: 'utf8', timeout: MS_CHILD })
            assert.equal(rc.status, 0, String(rc.stdout) + String(rc.stderr))
            let got = JSON.parse(String(rc.stdout).trim().split(/\r?\n/).slice(-1)[0])
            assert.ok(Array.isArray(got.reclaimed) && got.reclaimed.includes(hung), `前提: 遺留認領已被回收:${JSON.stringify(got)}`)
            fs.rmSync(path.join(dir, 'calls.log'))
            let r = runCli(dir, ['--mode', 'round'])
            assert.equal(r.status, 0, r.out)
            assert.deepEqual(r.events.slice(-3).map((e) => [e.event, e.round]), [['run-start', undefined], ['round-done', 1], ['run-done', undefined]], r.out)
            let nodes2 = r.calls.filter((c) => c.fn === 'node').map((c) => c.id)
            assert.equal(nodes2.length, 2)
            assert.ok(nodes2.includes(hung) && !nodes2.includes(done1[0]))
            assert.equal(roundJsonOf(dir, 1).nodes.length, 3)
            assert.deepEqual(roundDirs(dir), ['r001'])
        })

        it('⑥ 補算:開始前有暫停檔 ⇒ 未執行、離開碼 3', () => {
            let dir = mkProject('fill', { nodes: 1 })
            fs.mkdirSync(path.join(dir, 'rsi'), { recursive: true })
            fs.writeFileSync(path.join(dir, 'rsi', 'PAUSE'), '')
            let r = runCli(dir, ['--mode', 'fill'])
            assert.equal(r.status, 3, r.out)
            assert.match(r.out, /未執行: 暫停檔 rsi\/PAUSE 存在;刪除後再補算/)
        })
    })
})
