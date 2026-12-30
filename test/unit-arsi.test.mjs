import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { createArsi, claimIssueOf, claimNumOf } from '../src/arsi/arsi.mjs'
import { createFileRecords } from '../src/arsi/records.mjs'
import { createToolbox } from '../src/arsi/toolbox.mjs'
import { makeTmp } from './tools/synthLedger.mjs'


//代理式節點與做夢之通用流程(src/arsi/arsi.mjs 檔頭之契約; R-REC-2、R-REC-3): 派工、驗證、任務書皆以假件注入
let part = (claimed) => ({
    plan: { target: 't', approach: 'a' },
    code: { artifact: 'x.mjs' },
    results: { claimed, experiments: [] },
    conclusion: { outcome: 'neutral', summary: 's' },
})

//snapOf, 資料夾內全部檔案之相對路徑與內容(資料夾記為 '/'), 供比對「未動任何檔」
let snapOf = (dir) => Object.fromEntries(fs.readdirSync(dir, { recursive: true }).map(String).sort().map((f) => {
    let fp = path.join(dir, f)
    return [f, fs.statSync(fp).isDirectory() ? '/' : fs.readFileSync(fp, 'utf8')]
}))

let setup = (t, o = {}) => {
    let calls = { dispatch: [], verify: [], hooks: [], log: [] }
    let log = (s) => calls.log.push(s)
    let records = createFileRecords({ nodeDir: path.join(t.dir, 'nodes'), dreamDir: path.join(t.dir, 'dreams'), trashDir: path.join(t.dir, 'trash'), log })
    let arsi = createArsi({
        records,
        log,
        workDir: path.join(t.dir, 'work'),
        ...(o.runningDir ? { runningDir: o.runningDir } : {}),
        artifactFiles: ['x.mjs'],
        dispatch: async (role, a) => {
            calls.dispatch.push({ role, tag: a.tag })
            if (o.dispatchThrow) {
                throw o.dispatchThrow
            }
            let wd = path.dirname(a.logFile)
            if (o.onDispatch) {
                return o.onDispatch(wd)
            }
            if (o.noDeliver) {
                return { ok: true, agent: { kind: 'fake', model: `fake-${role}` } }
            }
            if (role === 'node') {
                fs.writeFileSync(path.join(wd, 'x.mjs'), `v${calls.dispatch.length}`)
                fs.writeFileSync(path.join(wd, 'extra.txt'), 'e')
                if (o.nodeJson !== null) {
                    fs.writeFileSync(path.join(wd, 'node.json'), JSON.stringify(o.nodeJson || part({ S: 10, fp: 'abc' })))
                }
            }
            else if (o.dreamJson) {
                fs.writeFileSync(path.join(wd, 'dream.json'), JSON.stringify(o.dreamJson))
            }
            return o.dispatchResult || { ok: true, agent: { kind: 'fake', model: `fake-${role}` } }
        },
        verify: async (a) => {
            calls.verify.push(a)
            return o.verify ? o.verify(a) : { ok: true, raw: { payload: 1 }, score: { S: 10, ladder: 1, flags: { vetoed: false, why: [] } }, summary: [{ key: 'S', label: '分數', value: 10 }, { key: 'fp', label: '指紋', value: 'abc' }], notes: ['n'], fingerprint: 'abc', issues: [], checks: { nEvals: 3 }, validation: { name: 'v', flag: 'pass', at: 'x', error: null }, evalJson: 'e.json' }
        },
        texts: { nodeBrief: (c) => `brief ${c.nodeId} a${c.attempt}${c.rework ? ` rework:${c.rework}` : ''}`, nodePrompt: () => 'p', nodeTemplate: () => ({ t: 1 }), dreamBrief: (c) => `dream ${c.round}`, dreamPrompt: () => 'p', dreamTemplate: () => ({ t: 1 }) },
        hooks: { onNodeDone: (d) => calls.hooks.push(`node:${d.nodeId}`), onDreamDone: (d) => calls.hooks.push(`dream:${d.round}`), onRoundEnd: (c) => calls.hooks.push(`end:${c.round}`) },
    })
    return { records, arsi, calls }
}

describe('arsi:節點(派工 → 迴圈重跑 → 節點文件)', function () {
    let t
    beforeEach(() => {
        t = makeTmp('arsi')
    })
    afterEach(() => {
        t.cleanup()
    })

    it('正常交付:寫任務書與範本、派工、以 verify 之結果為正本;節點文件含 summary / notes / 指紋 / 檢查 / 獨立驗證;raw = 專案之 raw + 通用欄', async () => {
        let { arsi, records, calls } = setup(t)
        let { doc, raw } = await arsi.runNode({ nodeId: 'n1', spec: { arms: ['A'] }, round: 1, task: { goal: 'g' } })
        assert(fs.existsSync(path.join(t.dir, 'work', 'n1', 'brief.md')) && fs.existsSync(path.join(t.dir, 'work', 'n1', 'node.template.json')))
        assert.deepEqual(calls.dispatch, [{ role: 'node', tag: 'r001_n1_a1' }])
        assert.equal(calls.verify[0].attempt, 1)
        assert.deepEqual([doc.status, doc.attempt, doc.harness.ok, doc.harness.fingerprint], ['verified', 1, true, 'abc'])
        assert.deepEqual(doc.harness.checks, { issues: [], nEvals: 3 })
        assert.deepStrictEqual(doc.harness.validation, { name: 'v', flag: 'pass', at: 'x', error: null })
        assert.deepEqual(doc.harness.raw, { payload: 1 })
        assert.equal(doc.agent.model, 'fake-node')
        //契約: 入樹之 raw = 專案之完整結果 + 第幾次交付、agent、文件是否合格、問題、自報、獨立驗證之旗標
        assert.deepEqual([raw.payload, raw.attempt, raw.docOk, raw.issues.length], [1, 1, true, 0])
        assert.deepEqual(raw.validation, { name: 'v', flag: 'pass' })
        assert.deepEqual(raw.claimed, { S: 10, fp: 'abc' })
        assert.deepEqual(calls.hooks, ['node:n1'])
        assert.equal(records.getNodeDoc('n1').schema, 'arsi.node/3')
    })

    it('自報與正本不符(數字超出容差、指紋不同)、文件不合格、未自報 ⇒ 各列為問題(不判失敗)', async () => {
        let a = setup(t, { nodeJson: part({ S: 10.2, fp: 'zzz' }) })
        let r1 = await a.arsi.runNode({ nodeId: 'n1', spec: {}, round: 1, task: {} })
        //R-REC-2: 自報與正本逐項比對(summary 同鍵); 數字容差預設 max(0.05, |值| × 1e-4)
        assert(r1.raw.issues.some((x) => /自報 分數 10\.2 與重跑 10 不符/.test(x)))
        assert(r1.raw.issues.some((x) => /自報 指紋 zzz 與重跑 abc 不符/.test(x)))
        let b = setup(t, { nodeJson: part({ S: 10.04, fp: 'abc' }) })
        assert.deepEqual((await b.arsi.runNode({ nodeId: 'n2', spec: {}, round: 1, task: {} })).raw.issues, [], '容差內不列')
        let c = setup(t, { nodeJson: { plan: {} } })
        let r3 = await c.arsi.runNode({ nodeId: 'n3', spec: {}, round: 1, task: {} })
        assert.equal(r3.raw.docOk, false)
        assert(r3.raw.issues.some((x) => /^文件: /.test(x)) && r3.raw.issues.some((x) => /未自報最終結果/.test(x)))
        let d = setup(t, { nodeJson: null })
        let r4 = await d.arsi.runNode({ nodeId: 'n4', spec: {}, round: 1, task: {} })
        assert(r4.raw.issues.some((x) => /未交付 node\.json/.test(x)))
    })

    describe('自報值之型別(規則 R-REC-58)', () => {
        let issuesOf = async (claimed) => {
            let { arsi } = setup(t, { nodeJson: part(claimed) })
            return (await arsi.runNode({ nodeId: 'n1', spec: {}, round: 1, task: {} })).raw.issues
        }

        it('重跑值為數字而自報為數字字串 ⇒ 轉為數值後依容差比對', async () => {
            assert.deepEqual(await issuesOf({ S: '10', fp: 'abc' }), [])
            assert.deepEqual(await issuesOf({ S: ' 10.04 ', fp: 'abc' }), [])
            assert.deepEqual(await issuesOf({ S: '99', fp: 'abc' }), ['自報 分數 99 與重跑 10 不符'])
        })

        it('不能轉為數值, 或型別不同 ⇒ 列為問題;訊息只帶項目名與兩者之型別', async () => {
            for (let [v, type] of [['SECRETV', 'string'], [' ', 'string'], ['0x0a', 'string'], ['Infinity', 'string'], [true, 'boolean'], [[10], 'array'], [{ v: 10 }, 'object']]) {
                assert.deepEqual(await issuesOf({ S: v, fp: 'abc' }), [`自報 分數 之型別不符(自報 ${type}、重跑 number)`], JSON.stringify(v))
            }
            for (let [v, type] of [[123, 'number'], [false, 'boolean'], [['abc'], 'array']]) {
                assert.deepEqual(await issuesOf({ S: 10, fp: v }), [`自報 指紋 之型別不符(自報 ${type}、重跑 string)`], JSON.stringify(v))
            }
        })

        it('自報為 null 或空字串 ⇒ 未填, 不比對;缺該鍵者亦同', async () => {
            for (let c of [{ S: null, fp: null }, { S: '', fp: '' }, {}]) {
                assert.deepEqual(await issuesOf(c), [], JSON.stringify(c))
            }
        })

        it('results 或 results.claimed 不是物件 ⇒ 視為未自報, 列為問題而不中斷;重跑之結果照記', async () => {
            let has = (issues) => [issues.includes('文件: results.claimed 須為物件(自報之最終績效)'), issues.includes('未自報最終結果(results.claimed)'), issues.length]
            for (let v of ['S 為 10', 10, true, ['S', 'fp']]) {
                assert.deepEqual(has(await issuesOf(v)), [true, true, 2], JSON.stringify(v))
            }
            for (let results of ['S 為 10', 10, ['claimed']]) {
                let { arsi, records } = setup(t, { nodeJson: { ...part({ S: 10, fp: 'abc' }), results } })
                let r = await arsi.runNode({ nodeId: 'n1', spec: {}, round: 1, task: {} })
                assert.deepEqual(has(r.raw.issues), [true, true, 2], JSON.stringify(results))
                assert.deepEqual([r.raw.claimed, records.getNodeDoc('n1').status], [null, 'verified'])
            }
        })

        it('重跑值沒有該值(null)或為其他型別者無從比對;容差為 0 者數字字串亦須恰等', () => {
            for (let value of [null, undefined, true, {}]) {
                assert.equal(claimIssueOf({ key: 'p', label: 'p', value }, 0.5), '')
            }
            assert.equal(claimIssueOf({ key: 'n', label: '階梯', value: 2, tol: 0 }, '2'), '')
            assert.equal(claimIssueOf({ key: 'n', value: 2, tol: 0 }, '2.01'), '自報 n 2.01 與重跑 2 不符')
            assert.equal(claimIssueOf({ key: 'n', value: 100000 }, '100010'), '', '容差 max(0.05, |值| × 0.0001)')
            assert.equal(claimIssueOf({ key: 'n', value: 100000 }, '100010.5'), '自報 n 100010.5 與重跑 100000 不符')
            assert.deepEqual([3, '3.5', ' -2 ', null, '', 'x', '0x10', true, [3], undefined].map(claimNumOf), [3, 3.5, -2, null, null, null, null, null, null, null])
        })
    })

    it('額度用盡而未完成(派工結果 quota: true)⇒ 不重跑驗證、不把工作夾內之半成品當成交付;節點文件記 failed、呼叫 onNodeDone、拋錯(錯誤物件帶 quota 與 doc)', async () => {
        //R-RUN-8(Gitea #156): 替身之派工照樣在工作夾留下成品檔與文件(= 半成品), 但回 quota: true ⇒ verify 不得被呼叫
        let { arsi, records, calls } = setup(t, { dispatchResult: { ok: false, quota: true, error: 'm: 額度用盡', agent: { kind: 'fake', model: 'fake-node' } } })
        //R-RUN-8⑦(Gitea #157): 額度造成之失敗為暫時性失敗 ⇒ 錯誤物件另帶 transient: true(嚴格為 true; 引擎前緣結案據此不計 retries)
        await assert.rejects(() => arsi.runNode({ nodeId: 'n1', spec: { arms: ['A'] }, round: 1, task: {} }), (e) => /額度用盡而未完成/.test(e.message) && e.quota === true && e.transient === true && e.doc.status === 'failed' && e.doc.nodeId === 'n1')
        assert.equal(calls.verify.length, 0, '不重跑驗證')
        let d = records.getNodeDoc('n1')
        assert.deepStrictEqual([d.status, d.attempt, d.harness.ok, d.agent.ok, d.results, d.conclusion, d.plan, d.code], ['failed', 1, false, false, null, null, null, null])
        assert(/額度用盡/.test(d.harness.error) && /額度用盡/.test(d.agent.error), '節點文件寫明因額度而未完成')
        assert.strictEqual(d.harness.score, null)
        assert.deepEqual(calls.hooks, ['node:n1'], 'onNodeDone 照常呼叫')
        //其他原因之派工失敗(無 quota)⇒ 既有行為: 照常重跑驗證(逾時之半成品亦由驗證判定)
        let b = setup(t, { dispatchResult: { ok: false, error: 'timeout TIMEOUT after 7200s', agent: { kind: 'fake', model: 'fake-node' } } })
        let r2 = await b.arsi.runNode({ nodeId: 'n2', spec: {}, round: 1, task: {} })
        assert.deepEqual([b.calls.verify.length, r2.doc.status, r2.doc.agent.ok], [1, 'verified', false])
        //quota 不為 true(缺、false)者一律不算
        for (let q of [undefined, false, 'true', 1]) {
            let c = setup(t, { dispatchResult: { ok: false, ...(q === undefined ? {} : { quota: q }), error: 'x', agent: { kind: 'fake', model: 'fake-node' } } })
            await c.arsi.runNode({ nodeId: 'n3', spec: {}, round: 1, task: {} })
            assert.equal(c.calls.verify.length, 1, `quota = ${String(q)}`)
        }
    })

    it('額度以外之失敗(成品無法評估、驗證拋錯、派工拋錯)⇒ 錯誤物件不帶 transient(也不帶 quota); 前緣照舊計 retries(R-RUN-8⑦, Gitea #157)', async () => {
        //成品無法評估(驗證回 ok: false): 拋錯附 doc, 既有行為
        let a = setup(t, { verify: () => ({ ok: false, error: '成品無法評估', issues: [], checks: {} }) })
        await assert.rejects(() => a.arsi.runNode({ nodeId: 'n1', spec: {}, round: 1, task: {} }), (e) => /節點未交付可評估之成品/.test(e.message) && e.doc.status === 'failed' && e.transient === undefined && e.quota === undefined)
        //驗證本身拋錯: 原錯誤逕拋, 不被加上標記
        let b = setup(t, {
            verify: () => {
                throw new Error('驗證炸了')
            }
        })
        await assert.rejects(() => b.arsi.runNode({ nodeId: 'n2', spec: {}, round: 1, task: {} }), (e) => e.message === '驗證炸了' && e.transient === undefined && e.quota === undefined)
        //派工器拋例外: 原錯誤逕拋(引擎視為一般失敗)
        let c = setup(t, { dispatchThrow: new Error('派工炸了') })
        await assert.rejects(() => c.arsi.runNode({ nodeId: 'n3', spec: {}, round: 1, task: {} }), (e) => e.message === '派工炸了' && e.transient === undefined && e.quota === undefined)
    })

    it('重做之派工因額度而未完成 ⇒ 節點文件之次數加一並留歷史、記 failed;不動前次已移入 attempt 夾之交付物', async () => {
        let a = setup(t)
        await a.arsi.runNode({ nodeId: 'n1', spec: {}, round: 1, task: {} })
        let d1 = a.records.getNodeDoc('n1')
        d1.audit = { round: 1, trust: 'partial', action: 'rework' }
        a.records.putNodeDoc(d1)
        //同一份紀錄與工作夾上, 改以回 quota 之派工器重做
        let arsi2 = createArsi({
            records: a.records,
            workDir: path.join(t.dir, 'work'),
            artifactFiles: ['x.mjs'],
            dispatch: async () => ({ ok: false, quota: true, error: '額度', agent: { kind: 'fake', model: 'fake-node' } }),
            verify: async () => {
                throw new Error('不得呼叫')
            },
            texts: { nodeBrief: () => 'b', nodePrompt: () => 'p', nodeTemplate: () => ({ t: 1 }), dreamBrief: () => 'd', dreamPrompt: () => 'p', dreamTemplate: () => ({ t: 1 }) },
            hooks: {},
        })
        await assert.rejects(() => arsi2.runNode({ nodeId: 'n1', spec: {}, round: 1, task: {}, rework: '請補對照' }), (e) => e.quota === true && e.transient === true && e.doc.attempt === 2)
        let d = a.records.getNodeDoc('n1')
        assert.deepEqual([d.status, d.attempt, d.history.length, d.history[0].attempt], ['failed', 2, 1, 1])
        assert(fs.existsSync(path.join(t.dir, 'work', 'n1', 'attempt1', 'x.mjs')), '前次之成品檔留在 attempt1')
    })

    it('成品無法評估 ⇒ 節點文件記 failed 並拋錯(錯誤物件附文件)', async () => {
        let { arsi, records } = setup(t, { verify: async () => ({ ok: false, error: '重跑失敗', issues: [] }) })
        await assert.rejects(() => arsi.runNode({ nodeId: 'n1', spec: {}, round: 1, task: {} }), (e) => /未交付可評估之成品/.test(e.message) && e.doc.status === 'failed')
        assert.equal(records.getNodeDoc('n1').harness.ok, false)
    })

    it('重做:前次交付物移入 attempt1(成品檔留副本)、任務書帶重做要求、文件之次數加一並留歷史', async () => {
        let { arsi, records } = setup(t)
        await arsi.runNode({ nodeId: 'n1', spec: {}, round: 1, task: {} })
        let d1 = records.getNodeDoc('n1')
        d1.audit = { round: 1, trust: 'partial', action: 'rework' }
        records.putNodeDoc(d1)
        let { doc } = await arsi.runNode({ nodeId: 'n1', spec: {}, round: 1, task: {}, rework: '請補對照' })
        let wd = path.join(t.dir, 'work', 'n1')
        assert.equal(doc.attempt, 2)
        //契約: 重做時前次之交付物移入 attempt{n}; 成品檔(artifactFiles)留一份副本於工作夾給 agent 當起點
        assert.deepEqual(fs.readdirSync(path.join(wd, 'attempt1')).sort(), ['brief.md', 'extra.txt', 'node.json', 'node.template.json', 'x.mjs'])
        assert.equal(fs.readFileSync(path.join(wd, 'attempt1', 'x.mjs'), 'utf8'), 'v1', '前次之成品留存')
        assert.equal(fs.readFileSync(path.join(wd, 'x.mjs'), 'utf8'), 'v2', '工作夾內為重做後之成品')
        assert.match(fs.readFileSync(path.join(wd, 'brief.md'), 'utf8'), /a2 rework:請補對照/)
        assert.equal(doc.task.rework, '請補對照')
        assert.strictEqual(doc.audit, null, '重做後待再審')
        assert.deepEqual(doc.history.map((h) => [h.attempt, h.S, h.fingerprint, h.audit.action]), [[1, 10, 'abc', 'rework']])
    })

    //R-PKG-16 ②: 不存在才是首次; 檔在而讀不成者當成首次, 即以新文件取代原有之審計與歷史, 並把工作夾內前一次之交付當成本次之結果
    it('節點文件存在而讀不成(只寫一半、空檔、內容不是物件、讀不到)⇒ 不派工、不覆寫、不動工作夾,拋固定訊息(帶 transient)並記一列檔名;文件還原後重做照常、歷史保留', async () => {
        let { arsi, records, calls } = setup(t)
        await arsi.runNode({ nodeId: 'n1', spec: {}, round: 1, task: {} })
        let d1 = records.getNodeDoc('n1')
        d1.audit = { round: 1, trust: 'partial', action: 'rework' }
        records.putNodeDoc(d1)
        let fp = records.paths.nodeJson('n1')
        let good = fs.readFileSync(fp, 'utf8')
        let put = (s) => () => fs.writeFileSync(fp, s, 'utf8')
        for (let [name, spoil] of [
            ['只寫一半', put(good.slice(0, -20))],
            ['空檔', put('')],
            ['null', put('null')],
            ['陣列', put('[]')],
            ['數字', put('1')],
            ['讀不到(資料夾)', () => {
                fs.rmSync(fp)
                fs.mkdirSync(fp)
            }],
        ]) {
            spoil()
            let before = snapOf(t.dir)
            let nPrepare = 0
            let prepare = () => {
                nPrepare++
            }
            let task = Object.defineProperty({}, 'prepare', { enumerable: false, value: prepare })
            for (let rework of ['請補對照', null]) {
                calls.log.length = 0
                await assert.rejects(() => arsi.runNode({ nodeId: 'n1', spec: {}, round: 2, task, ...(rework ? { rework } : {}) }), (e) => e.message === 'can not read node document' && e.transient === true && e.quota === undefined, name)
                assert.deepStrictEqual(snapOf(t.dir), before, `${name}: 文件與工作夾皆未變`)
                assert.deepEqual([calls.dispatch.length, calls.verify.length, nPrepare, calls.hooks.length], [1, 1, 0, 1], `${name}: 未派工、未重跑驗證`)
                assert.deepEqual(calls.log, ['文件讀不到或非 JSON,已停止處理(不覆寫): n1.json'], name)
            }
        }
        fs.rmSync(fp, { recursive: true })
        fs.writeFileSync(fp, good, 'utf8')
        let { doc } = await arsi.runNode({ nodeId: 'n1', spec: {}, round: 2, task: {}, rework: '請補對照' })
        assert.deepEqual([doc.attempt, doc.history.map((h) => [h.attempt, h.audit.action])], [2, [[1, 'rework']]])
        assert.equal(fs.readFileSync(path.join(t.dir, 'work', 'n1', 'attempt1', 'x.mjs'), 'utf8'), 'v1')
    })

    it('無節點文件而工作夾留有前一次之交付(node.json 或成品檔)⇒ 派工前移入 attempt{n}(取現有者之次一號)、本次記為次一次;本次未交付者不把前一次之交付當成本次之結果', async () => {
        for (let [name, files, nOld] of [
            ['node.json 與成品', ['node.json', 'x.mjs'], 1],
            ['只有 node.json', ['node.json'], 1],
            ['只有成品', ['x.mjs'], 1],
            ['已有 attempt2、attempt10', ['node.json', 'x.mjs', 'attempt2/x.mjs', 'attempt10/x.mjs'], 11],
        ]) {
            let id = `n${nOld}_${files.length}_${files[0][0]}`
            let seen = null
            let verify = (a) => {
                seen = fs.readdirSync(a.workDir).sort()
                return { ok: false, error: '無成品', issues: [] }
            }
            let { arsi, records, calls } = setup(t, { noDeliver: true, verify })
            let wd = path.join(t.dir, 'work', id)
            for (let f of [...files, 'notes.txt', 'sub/k.txt']) {
                fs.mkdirSync(path.dirname(path.join(wd, f)), { recursive: true })
                fs.writeFileSync(path.join(wd, f), f === 'node.json' ? JSON.stringify(part({ S: 77, fp: '前次' })) : `前次 ${f}`, 'utf8')
            }
            let task = Object.defineProperty({}, 'prepare', { enumerable: false, value: (dir) => fs.writeFileSync(path.join(dir, 'ref_x.mjs'), 'ref', 'utf8') })
            await assert.rejects(() => arsi.runNode({ nodeId: id, spec: {}, round: 3, task }), (e) => /未交付可評估之成品/.test(e.message), name)
            let doc = records.getNodeDoc(id)
            assert.deepStrictEqual([doc.status, doc.attempt, doc.history || [], doc.results, doc.conclusion], ['failed', nOld + 1, [], null, null], `${name}: 前一次之自報與結論未記入`)
            assert.ok(!seen.includes('node.json') && !seen.includes('x.mjs') && !seen.includes('notes.txt'), `${name}: 驗證時工作夾 ${seen}`)
            assert.ok(seen.includes('ref_x.mjs') && seen.includes('sub') && seen.includes('brief.md'), `${name}: 封存先於補回輔助檔;子夾不動`)
            let fdOld = path.join(wd, `attempt${nOld}`)
            assert.deepEqual(fs.readdirSync(fdOld).sort(), [...files.filter((f) => !f.includes('/')), 'notes.txt'].sort(), name)
            assert.equal(calls.dispatch[0].tag, `r003_${id}_a${nOld + 1}`)
            assert.deepEqual(calls.log.filter((s) => s.includes('無節點文件')), [`節點 ${id.slice(0, 8)} 之工作夾留有前一次之交付而無節點文件:移入 attempt${nOld} 存查後派工`], name)
        }
        //工作夾只有其他檔(無前一次之交付)⇒ 首次: 不封存
        let { arsi, records, calls } = setup(t)
        let wd = path.join(t.dir, 'work', 'n9')
        fs.mkdirSync(wd, { recursive: true })
        fs.writeFileSync(path.join(wd, 'ref_y.mjs'), 'ref', 'utf8')
        await arsi.runNode({ nodeId: 'n9', spec: {}, round: 3, task: {} })
        assert.equal(records.getNodeDoc('n9').attempt, 1)
        assert.deepEqual([fs.existsSync(path.join(wd, 'attempt1')), fs.existsSync(path.join(wd, 'ref_y.mjs')), calls.log.filter((s) => s.includes('無節點文件')).length], [false, true, 0])
        //已有存查夾而工作夾無前一次之交付 ⇒ 次序接在最大號之後, 不封存
        let wd8 = path.join(t.dir, 'work', 'n8')
        for (let f of ['attempt2/x.mjs', 'attempt10/x.mjs', 'ref_y.mjs']) {
            fs.mkdirSync(path.dirname(path.join(wd8, f)), { recursive: true })
            fs.writeFileSync(path.join(wd8, f), f, 'utf8')
        }
        await arsi.runNode({ nodeId: 'n8', spec: {}, round: 3, task: {} })
        assert.equal(records.getNodeDoc('n8').attempt, 11)
        assert.deepEqual([fs.readdirSync(path.join(wd8, 'attempt10')), fs.existsSync(path.join(wd8, 'attempt11')), fs.existsSync(path.join(wd8, 'ref_y.mjs')), calls.log.filter((s) => s.includes('無節點文件')).length], [['x.mjs'], false, true, 0])
    })

    it('無節點文件之交付封存後派工中斷 ⇒ 再派、再重做之次序皆不倒退(日誌、派工標記、節點文件),三份交付各在其夾,互不覆寫', async () => {
        let wd = path.join(t.dir, 'work', 'n1')
        let nums = []
        //run, 另起一個實例(= 另一個行程)執行一次; text 為 null ⇒ 派工中斷: 寫半成品後不返回(進行中之標記留下、節點文件未寫)
        let run = (text, opt = {}) => new Promise((resolve, reject) => {
            let note = (calls) => nums.push([Number(/第 (\d+) 次派工/.exec(calls.log.join('\n'))[1]), calls.dispatch[0].tag])
            let { arsi, calls } = setup(t, {
                runningDir: path.join(t.dir, 'running'),
                onDispatch: (fd) => {
                    fs.writeFileSync(path.join(fd, 'x.mjs'), text === null ? '半成品' : text, 'utf8')
                    if (text === null) {
                        note(calls)
                        resolve(null)
                        return new Promise(() => {})
                    }
                    fs.writeFileSync(path.join(fd, 'node.json'), JSON.stringify(part({ S: 10, fp: 'abc' })), 'utf8')
                    return { ok: true, agent: { kind: 'fake', model: 'fake-node' } }
                },
            })
            arsi.runNode({ nodeId: 'n1', spec: {}, round: 1, task: {}, ...opt }).then(({ doc }) => {
                note(calls)
                resolve(doc)
            }, reject)
        })
        let read = (f) => fs.readFileSync(path.join(wd, f), 'utf8')
        //前一次已交付而節點文件未寫成
        fs.mkdirSync(wd, { recursive: true })
        fs.writeFileSync(path.join(wd, 'x.mjs'), '甲', 'utf8')
        fs.writeFileSync(path.join(wd, 'node.json'), '{}', 'utf8')
        await run(null)
        assert.equal(read('attempt1/x.mjs'), '甲')
        assert.equal((await run('乙')).attempt, 2)
        assert.equal(read('interrupted_1/x.mjs'), '半成品')
        assert.equal((await run('丙', { rework: '重做' })).attempt, 3)
        assert.deepEqual([read('attempt1/x.mjs'), read('attempt2/x.mjs'), read('x.mjs')], ['甲', '乙', '丙'])
        assert.deepEqual(nums, [[2, 'r001_n1_a2'], [2, 'r001_n1_a2'], [3, 'r001_n1_a3']])
    })

    it('有節點文件而重做之交付完成後文件寫不成 ⇒ 其後之重做取次一號封存,各份交付皆在、次序不重複;其間派工中斷者自最近一份交付補回起點', async () => {
        for (let isHalf of [false, true]) {
            let dir = path.join(t.dir, `half${isHalf}`)
            let wd = path.join(dir, 'work', 'n1')
            let nums = []
            let seen = [] //各次派工開始時工作夾內之成品(起點)
            //run, 另起一個實例執行一次; o.isLost: 節點文件寫不成; text 為 null ⇒ 派工中斷(寫半成品後不返回)
            let run = (text, o = {}) => new Promise((resolve, reject) => {
                let a = setup({ dir }, {
                    runningDir: path.join(dir, 'running'),
                    onDispatch: (fd) => {
                        nums.push(Number(/第 (\d+) 次派工/.exec(a.calls.log.join('\n'))[1]))
                        seen.push(fs.existsSync(path.join(fd, 'x.mjs')) ? fs.readFileSync(path.join(fd, 'x.mjs'), 'utf8') : null)
                        fs.writeFileSync(path.join(fd, 'x.mjs'), text === null ? '半成品' : text, 'utf8')
                        if (text === null) {
                            resolve(null)
                            return new Promise(() => {})
                        }
                        fs.writeFileSync(path.join(fd, 'node.json'), JSON.stringify({ ...part({ S: 10, fp: 'abc' }), memo: text }), 'utf8')
                        return { ok: true, agent: { kind: 'fake', model: 'fake-node' } }
                    },
                })
                if (o.isLost) {
                    a.records.putNodeDoc = () => {
                        throw new Error('can not write node document')
                    }
                }
                a.arsi.runNode({ nodeId: 'n1', spec: {}, round: 1, task: {}, ...(seen.length ? { rework: '重做' } : {}) }).then(({ doc }) => resolve(doc), (e) => (o.isLost ? resolve(e.message) : reject(e)))
            })
            let read = (f) => fs.readFileSync(path.join(wd, f), 'utf8')
            assert.equal((await run('甲')).attempt, 1)
            assert.equal(await run('乙', { isLost: true }), 'can not write node document')
            if (isHalf) {
                await run(null)
            }
            let doc = await run('丙')
            assert.equal(doc.attempt, 3)
            assert.deepEqual([read('attempt1/x.mjs'), read('attempt2/x.mjs'), read('x.mjs')], ['甲', '乙', '丙'])
            assert.deepEqual(['attempt1', 'attempt2'].map((f) => JSON.parse(read(`${f}/node.json`)).memo), ['甲', '乙'])
            assert.deepEqual(nums, isHalf ? [1, 2, 3, 3] : [1, 2, 3])
            assert.deepEqual(seen, isHalf ? [null, '甲', '乙', '乙'] : [null, '甲', '乙'])
            //文件恢復正常後之重做照舊: 依節點文件所記封存
            assert.equal((await run('丁')).attempt, 4)
            assert.deepEqual([read('attempt3/x.mjs'), fs.existsSync(path.join(wd, 'attempt4'))], ['丙', false])
            //文件連續兩次寫不成: 節點文件所記之號落後存查夾之最大號, 封存仍取最大號之次一號而不覆寫其間之交付
            assert.equal(await run('戊', { isLost: true }), 'can not write node document')
            assert.equal(await run('己', { isLost: true }), 'can not write node document')
            assert.equal((await run('庚')).attempt, 7)
            assert.deepEqual([3, 4, 5, 6].map((n) => read(`attempt${n}/x.mjs`)), ['丙', '丁', '戊', '己'])
            assert.deepEqual([read('x.mjs'), fs.existsSync(path.join(wd, 'attempt7'))], ['庚', false])
        }
    })

    it('task.prepare(選配;不可列舉之函數):於封存之後、寫任務書之前呼叫 —— 重做時專案得以把任務書所指之輔助檔補回工作夾;拋錯不中斷派工;不入節點文件', async () => {
        //規則 R-REC-13: 起點與參考成品之複本(base_pick.mjs、ref_<id>.mjs)在重做時會隨前次之檔移入 attempt{n}, 須由專案補回
        let { arsi, records } = setup(t)
        let wd = path.join(t.dir, 'work', 'n9')
        let mk = (throws = false) => {
            let task = {}
            Object.defineProperty(task, 'prepare', {
                enumerable: false,
                value: (dir) => {
                    fs.writeFileSync(path.join(dir, 'ref_x.mjs'), 'ref', 'utf8'); if (throws) {
                        throw new Error('boom')
                    }
                }
            })
            return task
        }
        await arsi.runNode({ nodeId: 'n9', spec: {}, round: 1, task: mk() })
        assert(fs.existsSync(path.join(wd, 'ref_x.mjs')))
        let { doc } = await arsi.runNode({ nodeId: 'n9', spec: {}, round: 1, task: mk(true), rework: '重做' })
        assert.equal(doc.attempt, 2)
        assert(fs.existsSync(path.join(wd, 'attempt1', 'ref_x.mjs')), '前次之複本隨封存移入 attempt1')
        assert(fs.existsSync(path.join(wd, 'ref_x.mjs')), '封存後由 prepare 補回')
        assert(!('prepare' in JSON.parse(JSON.stringify(records.getNodeDoc('n9').task || {}))))
    })
})

describe('arsi:做夢(審計 → 處置)', function () {
    let t
    beforeEach(() => {
        t = makeTmp('arsiDream')
    })
    afterEach(() => {
        t.cleanup()
    })

    let dream = (audits, directions = []) => ({ audits, synthesis: { summary: 's' }, guidance: { directions }, docsUpdated: [] })

    it('runDream:寫任務書、派工、檢核交付;未交付者 ok 為 false', async () => {
        let a = setup(t, { dreamJson: dream([{ nodeId: 'n1', trust: 'trusted', action: 'accept', evidence: [], issues: [] }]) })
        let r = await a.arsi.runDream({ round: 3, nodeIds: ['n1'] })
        assert.deepEqual([r.ok, r.issues.length, r.doc.round, r.doc.agent.model], [true, 0, 3, 'fake-dream'])
        assert.equal(fs.readFileSync(path.join(t.dir, 'work', 'dream_r003', 'brief.md'), 'utf8'), 'dream 3')
        let b = setup(t)
        let r2 = await b.arsi.runDream({ round: 4, nodeIds: ['n1'] })
        assert.equal(r2.ok, false)
        assert(r2.issues.some((x) => /未交付 dream\.json/.test(x)))
    })

    it('做夢文件存在而讀不成 ⇒ runDream 於派工與任何寫入之前拋固定訊息(帶 transient)並記一列檔名;還原後照常', async () => {
        let a = setup(t, { dreamJson: dream([{ nodeId: 'n1', trust: 'trusted', action: 'accept', evidence: [], issues: [] }]) })
        await a.arsi.runDream({ round: 3, nodeIds: ['n1'] })
        let fp = a.records.paths.dreamJson(3)
        let good = fs.readFileSync(fp, 'utf8')
        for (let text of [good.slice(0, -20), '', '[]']) {
            fs.writeFileSync(fp, text, 'utf8')
            let before = snapOf(t.dir)
            a.calls.log.length = 0
            await assert.rejects(() => a.arsi.runDream({ round: 3, nodeIds: ['n1'] }), (e) => e.message === 'can not read dream document' && e.transient === true)
            assert.deepStrictEqual(snapOf(t.dir), before, '前一次之 dream.json 亦未改名')
            assert.equal(a.calls.dispatch.length, 1, '未派工')
            assert.deepEqual(a.calls.log, ['文件讀不到或非 JSON,已停止處理(不覆寫): r003.json'])
        }
        fs.writeFileSync(fp, good, 'utf8')
        assert.equal((await a.arsi.runDream({ round: 3, nodeIds: ['n1'] })).ok, true)
    })

    it('applyDream:某節點之文件讀不成 ⇒ 該節點不處置、列入 skipped 附原因、文件不覆寫,其餘節點與方向照常;處置期間做夢文件變為讀不成 ⇒ 拋固定訊息、不覆寫', async () => {
        let a = setup(t, {
            dreamJson: dream([
                { nodeId: 'n1', trust: 'trusted', action: 'accept', evidence: [], issues: [] },
                { nodeId: 'n2', trust: 'trusted', action: 'accept', evidence: [], issues: [] },
            ], [{ arms: ['A'], base: null, rationale: 'r' }])
        })
        for (let id of ['n1', 'n2']) {
            await a.arsi.runNode({ nodeId: id, spec: {}, round: 1, task: {} })
        }
        let { doc } = await a.arsi.runDream({ round: 1, nodeIds: ['n1', 'n2'] })
        let fpNode = a.records.paths.nodeJson('n1')
        fs.writeFileSync(fpNode, '{"nodeId":"n1","attempt":1', 'utf8')
        let seen = []
        let mk = (spoil) => ({
            accept: async (id) => {
                seen.push(`accept:${id}`)
            },
            propose: async () => {
                seen.push('propose')
                if (spoil) {
                    fs.writeFileSync(a.records.paths.dreamJson(1), '{"round":1', 'utf8')
                }
                return { ok: true }
            },
        })
        let { applied } = await a.arsi.applyDream({ doc, actions: mk(false) })
        assert.deepEqual(seen, ['accept:n2', 'propose'])
        assert.deepEqual([applied.accepted, applied.skipped], [['n2'], [{ nodeId: 'n1', why: '節點文件讀不成: can not read node document' }]])
        assert.equal(fs.readFileSync(fpNode, 'utf8'), '{"nodeId":"n1","attempt":1')
        assert.deepEqual(a.records.getDreamDoc(1).harness.applied.accepted, ['n2'])
        await assert.rejects(() => a.arsi.applyDream({ doc, actions: mk(true) }), (e) => e.message === 'can not read dream document')
        assert.equal(fs.readFileSync(a.records.paths.dreamJson(1), 'utf8'), '{"round":1')
    })

    it('applyDream:審計寫回節點文件;accept / rework / delete 與方向各呼叫注入之處置;範圍外者略過', async () => {
        let a = setup(t, {
            dreamJson: dream([
                { nodeId: 'n1', trust: 'trusted', action: 'accept', evidence: ['e'], issues: [] },
                { nodeId: 'n2', trust: 'partial', action: 'rework', evidence: [], issues: ['i'], reworkBrief: 'rb' },
                { nodeId: 'n3', trust: 'untrusted', action: 'delete', evidence: [], issues: [], deleteWhy: 'dw' },
                { nodeId: 'zz', trust: 'trusted', action: 'accept', evidence: [], issues: [] },
            ], [{ arms: ['A'], base: null, rationale: 'r' }])
        })
        for (let id of ['n1', 'n2', 'n3']) {
            await a.arsi.runNode({ nodeId: id, spec: {}, round: 1, task: {} })
        }
        let { doc } = await a.arsi.runDream({ round: 1, nodeIds: ['n1', 'n2', 'n3'] })
        let seen = []
        let { applied } = await a.arsi.applyDream({
            doc,
            actions: {
                accept: async (id, au) => {
                    seen.push(`accept:${id}:${au.trust}`)
                },
                rework: async (id, au) => {
                    seen.push(`rework:${id}:${au.reworkBrief}`); return { ok: true }
                },
                remove: async (id, au) => {
                    seen.push(`remove:${id}:${au.deleteWhy}`); return { ok: true }
                },
                propose: async (d) => {
                    seen.push(`propose:${d.arms.join('+')}`); return { ok: true, note: 'in' }
                },
            },
        })
        //§3 審計與處置: rework 先記審計結果再重派; delete 交由注入之 remove; 方向交由 propose
        assert.deepEqual(seen, ['accept:n1:trusted', 'accept:n2:partial', 'rework:n2:rb', 'remove:n3:dw', 'propose:A'])
        assert.deepEqual([applied.accepted, applied.rework.map((x) => x.nodeId), applied.deleted.map((x) => x.nodeId), applied.proposals.length, applied.skipped.map((x) => x.nodeId)], [['n1'], ['n2'], ['n3'], 1, ['zz']])
        assert.deepEqual([a.records.getNodeDoc('n1').audit.trust, a.records.getNodeDoc('n2').audit.reworkBrief], ['trusted', 'rb'])
        assert.deepEqual(a.records.getDreamDoc(1).harness.applied.accepted, ['n1'])
        assert(a.calls.hooks.includes('dream:1'))
        await a.arsi.roundEnd({ round: 1 })
        assert(a.calls.hooks.includes('end:1'))
    })

    it('runDream + 共用工具區:做夢前留快照、做夢後逐檔檢查;不合之檔還原、合格者留下;與 expansion 對照(未記入者、列了而不存在者各列為問題);結果記入做夢文件', async () => {
        //R-TB-2: 共用工具之擴建由做夢 agent 親手完成, 迴圈只做機械檢查(不合之檔逐檔還原)並把結果記入做夢文件之 harness.toolbox
        let dir = path.join(t.dir, 'toolbox')
        let toolbox = createToolbox({ dir, indexSeed: '# 索引\n', checkFile: ({ src }) => (/BAD/.test(src) ? ['內容不合'] : []) })
        let records = createFileRecords({ nodeDir: path.join(t.dir, 'nodes'), dreamDir: path.join(t.dir, 'dreams'), trashDir: path.join(t.dir, 'trash') })
        let arsi = createArsi({
            records,
            workDir: path.join(t.dir, 'work'),
            toolbox,
            dispatch: async (role, a) => {
                //假做夢: 寫一個合格之工具(有記入 expansion)、一個不合格者(應被還原)、一個合格但未記入 expansion 者, 並更新索引
                fs.mkdirSync(path.join(dir, 'snippets'), { recursive: true })
                fs.writeFileSync(path.join(dir, 'snippets', 'good.mjs'), 'export let f = () => 1\n')
                fs.writeFileSync(path.join(dir, 'snippets', 'bad.mjs'), 'BAD\n')
                fs.writeFileSync(path.join(dir, 'snippets', 'extra.mjs'), 'export let g = () => 2\n')
                fs.writeFileSync(path.join(dir, 'README.md'), '# 索引\nsnippets/good.mjs\nsnippets/bad.mjs\nsnippets/extra.mjs\n')
                fs.writeFileSync(path.join(path.dirname(a.logFile), 'dream.json'), JSON.stringify({
                    ...dream([{ nodeId: 'n1', trust: 'trusted', action: 'accept', evidence: [], issues: [] }]),
                    expansion: [
                        { item: '甲', sources: ['n1'], decision: 'built', files: ['rsi/toolbox/snippets/good.mjs'], verify: '跑過' },
                        { item: '乙', decision: 'built', files: ['rsi/toolbox/snippets/bad.mjs'], verify: '跑過' },
                        { item: '丙', decision: 'declined', note: '只有一個節點用得到' },
                    ],
                }))
                return { ok: true, agent: { kind: 'fake', model: `fake-${role}` } }
            },
            verify: async () => ({ ok: true }),
            texts: { nodeBrief: () => 'b', nodePrompt: () => 'p', nodeTemplate: () => ({}), dreamBrief: () => 'd', dreamPrompt: () => 'p', dreamTemplate: () => ({}) },
        })
        let r = await arsi.runDream({ round: 2, nodeIds: ['n1'] })
        assert.deepEqual(r.issues, [], 'expansion 之格式合格')
        assert(fs.existsSync(path.join(dir, 'snippets', 'good.mjs')), '合格者留下')
        assert(!fs.existsSync(path.join(dir, 'snippets', 'bad.mjs')), '不合者還原(本次新增 ⇒ 刪除)')
        let tb = r.doc.harness.toolbox
        assert.deepEqual(tb.reverted, [{ rel: 'snippets/bad.mjs', why: '內容不合' }])
        assert.deepEqual([tb.changed.added.sort(), tb.changed.changed], [['snippets/extra.mjs', 'snippets/good.mjs'], ['README.md']])
        assert(tb.issues.some((x) => /snippets\/extra\.mjs 未記入 expansion/.test(x)))
        assert(tb.issues.some((x) => /snippets\/bad\.mjs 不在共用工具區/.test(x)))
        assert.equal(tb.ok, false)
        assert.deepEqual(r.doc.harness.tally.expansion, { total: 3, built: 2, updated: 0, declined: 1, core: 0 })
        assert.equal(r.doc.expansion.length, 3)
        let md = fs.readFileSync(records.paths.dreamMd(2), 'utf8')
        let at = ['## 4. 擴建', '〔新增〕甲', 'rsi/toolbox/snippets/good.mjs', '已還原 1 檔', '## 5. 專案文件之更新'].map((s) => md.indexOf(s))
        assert(at.every((i) => i > 0) && at.every((i, k) => k === 0 || i > at[k - 1]), `做夢文件之擴建一節依序含處置、檔、還原紀錄, 且在專案文件之更新之前: ${at}`)
    })

    it('注入之函數拋錯(派工前之閘、工作夾準備、共用工具區之快照與檢查)⇒ 只記錄, 節點與做夢照常完成; 記錄帶錯誤訊息', async () => {
        let long = Array.from({ length: 250 }, (v, i) => String.fromCharCode(0x4e00 + i)).join('')
        let boom = (msg) => () => {
            throw new Error(msg)
        }
        let mk = (name, toolbox) => {
            let logs = []
            let d = path.join(t.dir, name)
            let arsi = createArsi({
                records: createFileRecords({ nodeDir: path.join(d, 'nodes'), dreamDir: path.join(d, 'dreams'), trashDir: path.join(d, 'trash') }),
                log: (s) => logs.push(s),
                workDir: path.join(d, 'work'),
                artifactFiles: ['x.mjs'],
                gate: async () => boom('閘之錯')(),
                toolbox,
                dispatch: async (role, a) => {
                    let wd = path.dirname(a.logFile)
                    fs.writeFileSync(path.join(wd, role === 'node' ? 'node.json' : 'dream.json'), JSON.stringify(role === 'node' ? part({ S: 10 }) : dream([{ nodeId: 'n1', trust: 'trusted', action: 'accept', evidence: [], issues: [] }])))
                    return { ok: true, agent: { kind: 'fake', model: `fake-${role}` } }
                },
                verify: async () => ({ ok: true, raw: {}, score: { S: 10, ladder: 1, flags: { vetoed: false, why: [] } }, summary: [], checks: { issues: [] } }),
                texts: { nodeBrief: () => 'b', nodePrompt: () => 'p', nodeTemplate: () => ({}), dreamBrief: () => 'd', dreamPrompt: () => 'p', dreamTemplate: () => ({}) },
            })
            return { arsi, logs }
        }
        let tb = { indexFile: 'README.md', list: () => [], snapshot: boom('快照之錯'), check: boom(long) }
        let a = mk('a', tb)
        let n = await a.arsi.runNode({ nodeId: 'n1', spec: {}, round: 1, task: Object.defineProperty({}, 'prepare', { enumerable: false, value: boom(long) }) })
        assert.equal(n.doc.status, 'verified')
        assert(a.logs.includes('派工前之閘失敗(照常派工): 閘之錯'), a.logs.join('\n'))
        assert(a.logs.includes(`節點 n1 之工作夾準備失敗: ${long.slice(0, 200)}`), a.logs.join('\n'))
        let r = await a.arsi.runDream({ round: 1, nodeIds: ['n1'] })
        assert(a.logs.includes('共用工具區之快照失敗(本輪不檢查): 快照之錯'), a.logs.join('\n'))
        assert.strictEqual(r.toolbox, null)
        //快照成功而檢查拋錯
        let b = mk('b', { ...tb, snapshot: () => ({ files: {} }) })
        let r2 = await b.arsi.runDream({ round: 1, nodeIds: ['n1'] })
        assert.deepEqual([r2.doc.harness.toolbox.ok, r2.doc.harness.toolbox.issues], [false, [`共用工具區之檢查失敗: ${long.slice(0, 200)}`]])
    })

    it('未注入共用工具區之專案:做夢文件不出現擴建一節,節號不變', async () => {
        let a = setup(t, { dreamJson: dream([{ nodeId: 'n1', trust: 'trusted', action: 'accept', evidence: [], issues: [] }]) })
        let r = await a.arsi.runDream({ round: 3, nodeIds: ['n1'] })
        assert.strictEqual(r.toolbox, null)
        assert.strictEqual(r.doc.expansion, undefined)
        let md = fs.readFileSync(a.records.paths.dreamMd(3), 'utf8')
        assert(!md.includes('擴建') && md.includes('## 4. 專案文件之更新') && md.includes('## 5. 迴圈之執行結果'))
    })
})
