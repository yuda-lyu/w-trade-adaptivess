import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { getSettings } from '../src/cfg.mjs'
import { makeProject } from '../src/domain/domain.mjs'
import { peekRound, specHash } from '../src/engineApi.mjs'
import { makeTmp } from './tools/synthLedger.mjs'

//額度造成之失敗不消耗前緣重試次數(規則 R-RUN-8⑦; Gitea #157; w-recursi 1.0.12 之約定: 評估器拋出之值帶 transient: true ⇒ 前緣結案不計 retries、另記 transients)
//  接縫不用替身: 真 w-recursi(createRsi → auto → explore → runJobs → 前緣結案)+ 本套件真實之領域(makeProject 之 evaluator.evaluate → arsi.runNode);
//  只有「派工」換成假的(inject.dispatch): 節點派工回 quota: true(額度用盡)或拋例外(一般失敗), 不耗任何模型額度、不起子行程、不需真實帳本(額度分支在重跑驗證之前即中止)
describe('額度造成之失敗不消耗前緣重試(R-RUN-8⑦, Gitea #157): 真 w-recursi + 真領域 + 假派工', function () {
    let ARMS = ['A01_nt', 'B14_pitKey']
    let t
    beforeEach(() => {
        t = makeTmp('frontierTransient')
    })
    afterEach(() => {
        t.cleanup()
    })

    //mk, 於暫存夾組裝專案(狀態根、紀錄、帳本識別皆在暫存夾), 並把一個方向入前緣(= 引擎之前緣提案); 回 { P, calls }
    //  dispatchOf(節點派工之次數, { role, workDir }); 只派節點之案不讀第 2 引數
    let mk = (dispatchOf) => {
        let st = getSettings()
        let d = path.join(t.dir, 'proj')
        st.rsi.root = path.join(d, 'rsi')
        //專案根為本套件根: 走到輪末鉤子(重做之案)時, 其指引文件之自動整理會改寫入版控之 sgud/ ⇒ 關閉
        st.rsi.docLimits = false
        st.records = { nodeDir: path.join(d, 'rsi/records/nodes'), dreamDir: path.join(d, 'rsi/records/dreams'), trashDir: path.join(d, 'rsi/records/trash'), workDir: path.join(d, 'rsi/work'), toolboxDir: path.join(d, 'rsi/toolbox') }
        st.eval.ledgerDir = path.join(d, 'ledger')
        fs.mkdirSync(st.eval.ledgerDir, { recursive: true })
        fs.writeFileSync(path.join(st.eval.ledgerDir, 'meta.json'), JSON.stringify({ key: 'synth' }), 'utf8')
        let calls = { node: 0 }
        let dispatch = async (role, a) => {
            calls.node += role === 'node' ? 1 : 0
            return dispatchOf(calls.node, { role, workDir: path.dirname(a.logFile) })
        }
        let P = makeProject(st, { dispatch, gate: null, catalogFile: path.join(d, 'catalog.json') })
        P.rsi.init()
        let r = P.proposeDirection({ type: 'explore', arms: ARMS, base: null, rationale: '前緣提案' }, 1)
        assert.equal(r.ok, true, '方向須入前緣')
        return { P, calls, st }
    }
    //putBase, 於樹與工作夾放一個有成品之起點節點(任務之準備會把其成品複製進以它為起點之節點之工作夾); 回其 id
    let putBase = (P, st) => {
        let spec = { arms: ['A01_nt'], base: null }
        let id = P.idOf(spec)
        P.rsi.store.putNode({ id, spec, specHash: specHash(spec), status: 'executed', parents: [], round: 1 })
        fs.mkdirSync(path.join(st.records.workDir, id), { recursive: true })
        fs.writeFileSync(path.join(st.records.workDir, id, 'pick.mjs'), '//起點之成品', 'utf8')
        return id
    }
    //onDream, 假做夢: 照範本之節點交付審計(每個節點之處置為 action)
    let onDream = (wd, action) => {
        let tpl = JSON.parse(fs.readFileSync(path.join(wd, 'dream.template.json'), 'utf8'))
        fs.writeFileSync(path.join(wd, 'dream.json'), JSON.stringify({
            audits: tpl.audits.map((a) => ({ nodeId: a.nodeId, trust: 'partial', action, evidence: ['假審計'], issues: ['x'], reworkBrief: '重做' })),
            synthesis: { summary: '假做夢', worked: [], failed: [], patterns: [], prevDirections: [] },
            guidance: { directions: [], avoid: [], openQuestions: [], improvements: [], armProposals: [] },
            expansion: [],
            docsUpdated: [],
        }), 'utf8')
        return { ok: true, agent: { kind: 'fake', model: 'fake-dream' } }
    }
    let QUOTA = () => ({ ok: false, quota: true, error: 'fake: 額度用盡', agent: { kind: 'fake', model: 'fake-node' } })
    let PLAIN = () => {
        throw new Error('fake: 派工例外')
    }
    //run, 走一輪(引擎之 auto; 不做夢); 回該輪結果
    let run = (P) => P.rsi.auto({ by: 'test', protocol: { round: peekRound(P.rsi.paths) }, arms: 1, novelty: 1, workers: 1, noDream: true })
    let rowOf = (P) => P.rsi.store.listFrontier().find((f) => f.spec.arms.join('+') === ARMS.join('+'))

    it('額度用盡(節點派工回 quota: true)⇒ 前緣之該提案維持 proposed、retries 未增、transients 為 1;節點為 error 且帶 transient;摘要記 transient 而非 retried', async () => {
        let { P, calls } = mk(QUOTA)
        let res = await run(P)
        assert.equal(calls.node, 1)
        let row = rowOf(P)
        //spec(Gitea #157): 額度造成之失敗不再消耗前緣重試次數
        assert.deepEqual([row.status, row.transients, row.retries || 0], ['proposed', 1, 0])
        assert.strictEqual(row.note, undefined, '不寫「評估錯誤」之 note(retries 路徑才寫)')
        assert.deepEqual([res.frontierRes.retried, res.frontierRes.blocked, res.frontierRes.transient], [0, 0, 1])
        let n = res.nodes.find((x) => x.spec.arms.join('+') === ARMS.join('+'))
        assert.deepEqual([n.status, n.notes.transient], ['error', true])
        assert(/額度用盡而未完成/.test(n.notes.error), '節點之錯誤文字仍留額度用盡之說明')
    })

    it('連續多輪額度用盡(超過 maxRetries 預設 2)⇒ 提案仍為 proposed、不被封存(blocked);transients 逐輪加一;每輪皆重新派工', async () => {
        let { P, calls } = mk(QUOTA)
        for (let k = 1; k <= 4; k++) {
            let res = await run(P)
            let row = rowOf(P)
            assert.deepEqual([row.status, row.transients, row.retries || 0, calls.node], ['proposed', k, 0, k], `第 ${k} 輪`)
            assert.deepEqual([res.frontierRes.retried, res.frontierRes.blocked, res.frontierRes.transient], [0, 0, 1], `第 ${k} 輪之摘要`)
        }
    })

    it('一般失敗(派工拋例外、無 transient)⇒ 照舊計 retries:第 1 輪 retries 1 仍 proposed、第 2 輪達 maxRetries 2 而 blocked;不記 transients', async () => {
        let { P } = mk(PLAIN)
        let res1 = await run(P)
        let row = rowOf(P)
        assert.deepStrictEqual([row.status, row.retries, row.transients], ['proposed', 1, undefined])
        assert.deepStrictEqual([res1.frontierRes.retried, res1.frontierRes.blocked, res1.frontierRes.transient], [1, 0, undefined])
        let n = res1.nodes.find((x) => x.spec.arms.join('+') === ARMS.join('+'))
        assert.deepStrictEqual([n.status, n.notes.transient], ['error', undefined])
        let res2 = await run(P)
        row = rowOf(P)
        assert.deepStrictEqual([row.status, row.retries, row.transients], ['blocked', 2, undefined])
        assert.deepEqual([res2.frontierRes.retried, res2.frontierRes.blocked], [0, 1])
    })

    it('額度失敗與一般失敗交錯 ⇒ 兩個計數各記各的:額度 transients、一般 retries;只有一般失敗達上限才封存', async () => {
        //第 1 輪額度、第 2 輪一般、第 3 輪額度、第 4 輪一般
        let { P } = mk((k) => (k % 2 === 1 ? QUOTA() : PLAIN()))
        await run(P)
        let row = rowOf(P)
        assert.deepEqual([row.status, row.transients, row.retries || 0], ['proposed', 1, 0], '第 1 輪(額度)')
        await run(P)
        row = rowOf(P)
        assert.deepEqual([row.status, row.transients, row.retries], ['proposed', 1, 1], '第 2 輪(一般)')
        await run(P)
        row = rowOf(P)
        assert.deepEqual([row.status, row.transients, row.retries], ['proposed', 2, 1], '第 3 輪(額度)')
        await run(P)
        row = rowOf(P)
        assert.deepEqual([row.status, row.transients, row.retries], ['blocked', 2, 2], '第 4 輪(一般達 maxRetries 2)')
    })

    //節點文件存在而讀不成(R-PKG-16 ②): 不當成首次派工; 不是候選本身之問題 ⇒ 與額度用盡同為暫時性錯誤
    it('節點文件存在而讀不成 ⇒ 不派工、不建工作夾、文件逐位未變;該提案留在前緣(transients 加一、retries 未增)、日誌記一列檔名;文件移除後下一輪照常派工', async () => {
        let { P, calls, st } = mk(PLAIN)
        let id = P.idOf(rowOf(P).spec)
        let fp = P.records.paths.nodeJson(id)
        let text = '{"schema":"arsi.node/3","attempt":1,"history":['
        fs.mkdirSync(path.dirname(fp), { recursive: true })
        fs.writeFileSync(fp, text, 'utf8')
        for (let k = 1; k <= 3; k++) {
            let res = await run(P)
            let row = rowOf(P)
            assert.deepEqual([row.status, row.transients, row.retries || 0, calls.node], ['proposed', k, 0, 0], `第 ${k} 輪(maxRetries 為 2)`)
            assert.deepEqual([res.frontierRes.retried, res.frontierRes.blocked, res.frontierRes.transient], [0, 0, 1])
            let n = res.nodes.find((x) => x.spec.arms.join('+') === ARMS.join('+'))
            assert.ok(n.notes.transient === true && n.notes.error.includes('can not read node document'), n.notes.error)
        }
        assert.equal(fs.readFileSync(fp, 'utf8'), text)
        assert.equal(fs.existsSync(path.join(st.records.workDir, id)), false, '工作夾未建(任務之準備亦未執行)')
        let lines = fs.readFileSync(path.join(st.rsi.root, 'logs', 'arsi.log'), 'utf8').split('\n').filter((l) => l.includes('已停止處理(不覆寫)'))
        assert.equal(lines.length, 3)
        assert.ok(lines.every((l) => l.trim().endsWith(`: ${id}.json`)), lines[0])
        fs.rmSync(fp)
        await run(P)
        assert.equal(calls.node, 1, '文件移除 ⇒ 照常派工')
    })

    it('有起點之節點:節點文件讀不成者於任務之準備之前即拋暫時性錯誤(起點之成品不複製進工作夾);文件移除 ⇒ 準備照常', async () => {
        let { P, calls, st } = mk(QUOTA)
        let spec = { arms: ['A02_ntPit'], base: putBase(P, st) }
        let id = P.idOf(spec)
        let wd = path.join(st.records.workDir, id)
        let fp = P.records.paths.nodeJson(id)
        fs.mkdirSync(path.dirname(fp), { recursive: true })
        fs.writeFileSync(fp, '[]', 'utf8')
        await assert.rejects(P.domain.evaluator.evaluate(spec, {}, { round: 1 }), { message: 'can not read node document', transient: true })
        assert.deepEqual([fs.existsSync(wd), calls.node, fs.readFileSync(fp, 'utf8')], [false, 0, '[]'])
        fs.rmSync(fp)
        await assert.rejects(P.domain.evaluator.evaluate(spec, {}, { round: 1 }), (e) => e.quota === true)
        assert.deepEqual([fs.readFileSync(path.join(wd, 'base_pick.mjs'), 'utf8'), calls.node], ['//起點之成品', 1])
    })

    it('做夢判重做而節點文件於審計寫回之後讀不成 ⇒ 不派工、不動工作夾、文件逐位未變;重做之結果記 ok false 與固定訊息;文件還原後重做照常(次數加一、歷史保留)', async () => {
        let { P, calls, st } = mk((k, { role, workDir }) => (role === 'dream' ? onDream(workDir, 'rework') : QUOTA()))
        let spec = { arms: ['A02_ntPit'], base: putBase(P, st) }
        let id = P.idOf(spec)
        P.rsi.store.putNode({ id, spec, specHash: specHash(spec), status: 'executed', parents: [], round: 1 })
        P.records.putNodeDoc({ nodeId: id, round: 1, attempt: 1, status: 'verified', createdAt: '2026-01-01T00:00:00.000Z', spec, task: { rework: null }, agent: { role: 'node', kind: 'fake', model: 'fake-node', ok: true, error: null }, plan: null, code: null, results: null, conclusion: { summary: '第一版之結論' }, harness: null, audit: null, history: [] })
        let wd = path.join(st.records.workDir, id)
        fs.mkdirSync(wd, { recursive: true })
        fs.writeFileSync(path.join(wd, 'node.json'), '{"conclusion":"前次之交付"}', 'utf8')
        let fp = P.records.paths.nodeJson(id)
        //審計寫回(該節點文件之第一次寫入)之後, 檔案變為只寫一半
        let put = P.records.putNodeDoc
        let good = null
        P.records.putNodeDoc = (d) => {
            let r = put(d)
            if (good === null && d.nodeId === id && d.audit) {
                good = fs.readFileSync(fp, 'utf8')
                fs.writeFileSync(fp, good.slice(0, -30), 'utf8')
            }
            return r
        }
        await P.domain.hooks.afterRound({ round: 1, nodes: [P.rsi.store.getNode(id)] })
        assert.ok(good !== null, '前提: 審計已寫回')
        assert.equal(calls.node, 0, '未派工')
        assert.equal(fs.readFileSync(fp, 'utf8'), good.slice(0, -30), '未覆寫')
        assert.deepEqual(fs.readdirSync(wd), ['node.json'], '工作夾未動(未移入 attempt1、起點之成品未複製進來)')
        assert.deepEqual(P.records.getDreamDoc(1).harness.applied.rework, [{ nodeId: id, ok: false, note: 'can not read node document' }])
        fs.writeFileSync(fp, good, 'utf8')
        await P.redream(1)
        assert.equal(calls.node, 1, '還原後重做照常派工')
        let d = P.records.getNodeDoc(id)
        assert.deepEqual([d.attempt, d.history.length, d.history[0].attempt], [2, 1, 1])
        assert.ok(fs.existsSync(path.join(wd, 'attempt1', 'node.json')))
    })

    it('做夢文件於套用寫回之後讀不成 ⇒ 輪末鉤子以固定訊息失敗、文件逐位未變(操作稽核不以新文件取代)', async () => {
        let { P } = mk((k, { role, workDir }) => (role === 'dream' ? onDream(workDir, 'accept') : QUOTA()))
        let spec = { arms: ['A02_ntPit'], base: null }
        let id = P.idOf(spec)
        P.rsi.store.putNode({ id, spec, specHash: specHash(spec), status: 'executed', parents: [], round: 1 })
        P.records.putNodeDoc({ nodeId: id, round: 1, attempt: 1, status: 'verified', createdAt: '2026-01-01T00:00:00.000Z', spec, task: { rework: null }, agent: { role: 'node', kind: 'fake', model: 'fake-node', ok: true, error: null }, plan: null, code: null, results: null, conclusion: { summary: '結論' }, harness: null, audit: null, history: [] })
        let fp = P.records.paths.dreamJson(1)
        let put = P.records.putDreamDoc
        let text = null
        P.records.putDreamDoc = (d) => {
            let r = put(d)
            if (text === null && d.harness && d.harness.applied) {
                text = fs.readFileSync(fp, 'utf8').slice(0, -30)
                fs.writeFileSync(fp, text, 'utf8')
            }
            return r
        }
        await assert.rejects(P.domain.hooks.afterRound({ round: 1, nodes: [P.rsi.store.getNode(id)] }), { message: 'can not read dream document' })
        assert.ok(text !== null, '前提: 套用之結果已寫回')
        assert.equal(fs.readFileSync(fp, 'utf8'), text, '未覆寫')
    })

    it('最新一輪之做夢文件存在而讀不成 ⇒ pendingDream 拋固定訊息(不當成未做夢而補做);無文件 ⇒ 列為待補做', () => {
        let { P } = mk(PLAIN)
        let spec = { arms: ['A02_ntPit'], base: null }
        let id = P.idOf(spec)
        P.rsi.store.putNode({ id, spec, specHash: specHash(spec), status: 'executed', parents: [], round: 1 })
        assert.deepEqual(P.pendingDream(), { round: 1, nodeIds: [id] }, '前提: 無做夢文件')
        let fp = P.records.paths.dreamJson(1)
        fs.mkdirSync(path.dirname(fp), { recursive: true })
        fs.writeFileSync(fp, '{"round":1,"audits":[', 'utf8')
        assert.throws(() => P.pendingDream(), (e) => e.message === 'can not read dream document')
        assert.equal(fs.readFileSync(fp, 'utf8'), '{"round":1,"audits":[')
    })
})
