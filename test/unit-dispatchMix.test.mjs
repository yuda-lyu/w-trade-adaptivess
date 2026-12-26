import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { spawnSync } from 'child_process'
import { makeDispatch, checkQuota, codexFinalOf, subWindowsOf, nodeAgentDescOf, CODEX_READ_HINT } from '../src/arsi/dispatchers.mjs'
import { agentsCheck } from '../src/arsi/inputs.mjs'
import { entryLabelOf, sectionKindOf, sectionLabelOf } from '../src/arsi/agentLog.mjs'
import { createArsi } from '../src/arsi/arsi.mjs'
import { createFileRecords } from '../src/arsi/records.mjs'
import { inputMsgOf, getSettings } from '../src/cfg.mjs'
import { makeProject } from '../src/domain/domain.mjs'
import { peekRound } from '../src/engineApi.mjs'
import { scanTrace, deniedHalt, unwrapShellOf, UNTRACED_HEAD } from '../src/domain/verify.mjs'
import { makeTmp, FD_ROOT } from './tools/synthLedger.mjs'
import { makeSynthProject, runEntry } from './tools/synthProject.mjs'
import { wdaPure } from './tools/wdaPure.mjs'


//節點之混用(agents.node.mix)與新 kind(codex、antigravity)之派工器(README〈節點之混用〉; dispatchers.mjs 檔頭):
//  派工套件一律以替身注入(inject.wda), 不起任何子行程、不耗額度; 讀者(getQuotaCodex / getQuotaAntigravity)亦為替身
//  規格句(以【】標於各案):
//    【K1】kind 之值域 = opencode、claude、codex、antigravity; codex / antigravity 之條目須有非空字串之 model; codex 之 effort 給了須在值域
//    【K2】mix 只限 agents.node、須為物件之陣列(各項之 kind 同上)、codex 至多 1 個; 不合 ⇒ 同步拋 / reject 固定訊息(不帶輸入值), 先於任何查詢
//    【C1】codex 之傳入: sandbox workspace-write、extraArgs = --config model_reasoning_effort="<effort>" 與 --json、cwd、timeoutMs、onStdout 落檔、env(角色)、validate = codexFinalOf、cleanCodexRefs 依 codexSolo
//    【A1】antigravity 之傳入: skipPermissions true、readOnly false、addDirs [cwd]、cwd、timeoutMs、validate 'nonempty'、onStdout 落檔、env; 不給 printTimeout 與 effort
//    【I1】agent = { kind, model, effort|null }; 段首之標籤 = kind:model
//    【M1】第 i 個節點(slot = i)且 i < mix.length ⇒ 鏈 = [mix[i], 主條目, ...fallback]; 其餘不變; slot 無效 ⇒ 不用 mix
//    【Q1】codex / antigravity 之條目派出前查用量; 任一適用之視窗達門檻 ⇒ 不派(tried 記 quota)而改走鏈之下一家; 讀者失敗 ⇒ 照派; 同一行程內快取(codex 60 秒、antigravity 300 秒)
//    【Q2】checkQuota: mix 之各項另列一行(role = node.mix[i]), 達門檻不擋起跑(只記 note)
//    【V1】codexFinalOf: 最後一次嘗試須有非空白之 agent_message, 其後無 turn.failed / error
//    【R1】runNode 之 slot: 給了才交給 dispatch 並記入節點文件之 agent.slot; 未給者兩者皆與既有相同; 無效 ⇒ reject 固定訊息

let K1 = 'oc_sk_MIXKEY000000001'
//ENVF, 金鑰檔之路徑(派工器只在檔存在時呼叫 readEnvFile; 替身之 readEnvFile 不讀其內容)
let ENVF = path.join(FD_ROOT, 'package.json')

//fakeWda, 派工套件之替身: o.codexWin / o.agyWin(讀者之視窗; 函數者每次呼叫取值)、o.codexReader / o.agyReader('throw' | 'bad' | 物件)、o.res(條目之名 → 'ok' | 'exec' | 'quota')
let fakeWda = (o = {}) => {
    let calls = []
    let n = { codexQ: 0, agyQ: 0, claudeQ: 0 }
    let resOf = (name) => {
        let m = (o.res || {})[name] || 'ok'
        //派工套件之回傳物件(欄位缺漏之形狀)原樣交出
        if (m !== null && typeof m === 'object') {
            return m
        }
        return m === 'ok' ? { ok: true, stdout: `${name} done`, durationMs: 3 } : m === 'quota' ? { ok: false, errorType: 'quota', error: 'Exit code 1 [quota]', stdout: '', durationMs: 4 } : { ok: false, errorType: 'exec', error: `Exit code 1 ${K1} tail`, stdout: '', durationMs: 5 }
    }
    let reader = (kind, spec, win) => async () => {
        n[kind]++
        if (spec === 'throw') {
            throw new Error(`reader boom ${K1}`)
        }
        if (spec === 'bad') {
            return { ok: false, error: 'not logged in' }
        }
        return { ok: true, windows: typeof win === 'function' ? win(n[kind]) : (win || []) }
    }
    let wda = {
        //三個純函數(orderGoKeys、agyGroupsOf、splitKeys)取開發相依之真實 w-dispatch-ai(test/tools/wdaPure.mjs; 派工器於起首核對之)
        ...wdaPure(),
        providers: [
            { id: 'ocgo:opencode-go/main', kind: 'opencode', provider: 'opencode-go', model: 'opencode-go/main', envVar: 'OPENCODE_GO_KEYS' },
            { id: 'oc:opencode/free', kind: 'opencode', provider: 'opencode', model: 'opencode/free' },
            ...(o.providers || []),
        ],
        readEnvFile: () => ({ OPENCODE_GO_KEYS: K1 }),
        opencodeGoUsage: async (a) => (typeof o.goUsage === 'function' ? o.goUsage(a && a.key) : { ok: true, usage: { weekly: { percent: 12, resetsAt: '2026-02-01T00:00:00.000Z' } } }),
        getQuotaClaude: async () => {
            n.claudeQ++
            if (o.claudeReader === 'throw') {
                throw new Error(`claude boom ${K1}`)
            }
            if (o.claudeReader === 'bad') {
                return { ok: false, error: 'not logged in' }
            }
            //讀者回報失敗而仍帶視窗陣列、成功而無視窗陣列、回傳非物件: 三者皆為「用量查詢失敗」(各自單獨成立 ⇒ 判斷之三個條件缺一不可)
            if (o.claudeReader === 'notok-win') {
                return { ok: false, windows: [{ label: 'cw', usedPercent: 33 }] }
            }
            if (o.claudeReader === 'nowin') {
                return { ok: true }
            }
            if (o.claudeReader === 'null') {
                return null
            }
            return { ok: true, windows: o.claudeWin || [{ label: 'cw', usedPercent: 33, resetAt: '2026-02-02T00:00:00.000Z' }] }
        },
        getQuotaCodex: reader('codexQ', o.codexReader, o.codexWin),
        getQuotaAntigravity: reader('agyQ', o.agyReader, o.agyWin),
        dispatchOpencode: async (prompt, opts) => {
            calls.push({ fn: 'opencode', model: opts.model, prompt })
            return resOf(opts.model)
        },
        dispatchClaude: async (prompt, opts) => {
            calls.push({ fn: 'claude', model: opts.model, prompt })
            return resOf(opts.model)
        },
        dispatchCodex: async (prompt, opts) => {
            calls.push({ fn: 'codex', model: opts.model, prompt, opts })
            if (typeof opts.onStdout === 'function') {
                opts.onStdout('{"type":"thread.started","thread_id":"th1"}\n')
            }
            return resOf(opts.model)
        },
        dispatchAntigravity: async (prompt, opts) => {
            calls.push({ fn: 'agy', model: opts.model, prompt, opts })
            if (typeof opts.onStdout === 'function') {
                opts.onStdout('agy plain reply\n')
            }
            return resOf(opts.model)
        },
    }
    return { wda, calls, n }
}

let MAIN = { kind: 'opencode', id: 'ocgo:opencode-go/main', variant: 'high', timeoutMin: 7 }
let CODEX = { kind: 'codex', model: 'gpt-6.2-sol', effort: 'high' }
let AGY = { kind: 'antigravity', model: 'gemini-4-neon-high' }
let FREE = { kind: 'opencode', id: 'oc:opencode/free' }
let nodeOf = (mix, extra = {}) => ({ ...MAIN, ...(mix ? { mix } : {}), ...extra })

//unwrapShellOf 之終止性(殼層外層之剝除為手寫之切字與旗標迴圈): 於子行程以 20 秒為限執行 —— 迴圈寫壞時(旗標之 while 條件反轉)為同步之無限迴圈,
//  於本行程內會使整個測試行程無法逾時而不現形; 故置於全檔之首、並以子行程隔離
describe('殼層外層之剝除之終止性(T0)', function () {
    let t
    beforeEach(() => {
        t = makeTmp('dmixHang')
    })
    afterEach(() => {
        t.cleanup()
    })

    it('【T0】unwrapShellOf 於各種殼層寫法皆終止且結果如預期(子行程、20 秒為限)', () => {
        let url = new URL('../src/domain/verify.mjs', import.meta.url).href
        let cases = ['powershell.exe -File x.ps1', 'powershell.exe', 'powershell -NoProfile', 'pwsh -ExecutionPolicy Bypass', 'powershell -NoProfile -NoLogo -Command "ls"', 'cmd /d /s', 'bash', 'bash -lc', 'sh -c "x']
        let src = `import { unwrapShellOf } from ${JSON.stringify(url)}\nlet out = ${JSON.stringify(cases)}.map((c) => unwrapShellOf(c))\nprocess.stdout.write(JSON.stringify(out))\n`
        fs.mkdirSync(t.dir, { recursive: true })
        let fp = path.join(t.dir, 'hang.mjs')
        fs.writeFileSync(fp, src, 'utf8')
        let r = spawnSync(process.execPath, [fp], { encoding: 'utf8', timeout: 20000, windowsHide: true })
        assert.ok(r.error === undefined && r.status === 0, `子行程未於時限內正常結束: ${r.error ? r.error.code : r.status}`)
        assert.deepEqual(JSON.parse(r.stdout), ['powershell.exe -File x.ps1', 'powershell.exe', 'powershell -NoProfile', 'pwsh -ExecutionPolicy Bypass', 'ls', 'cmd /d /s', 'bash', 'bash -lc', 'sh -c "x'])
    })
})

describe('節點之混用:輸入之檢測(K1、K2)', function () {
    let mk = (agents) => () => makeDispatch({ agents, skillsRoot: 'x', envFile: ENVF, inject: { wda: fakeWda().wda } })
    let throwsMsg = (fn, msg, what) => assert.throws(fn, (e) => e instanceof Error && e.message === msg, what)

    it('【K1】codex、antigravity 可為主條目、fallback 與 mix 之 kind;opencode、claude 照舊;未給 kind = opencode', () => {
        for (let agents of [
            { node: CODEX }, { node: AGY }, { node: { ...MAIN, fallback: [CODEX, AGY] } }, { node: nodeOf([CODEX, AGY, FREE, { kind: 'claude', model: 'c' }]) },
            { node: nodeOf([{ id: 'oc:opencode/free' }]) }, { dream: CODEX }, { node: nodeOf([CODEX], { fallback: [AGY] }) },
        ]) {
            assert.doesNotThrow(mk(agents), JSON.stringify(agents))
        }
    })

    it('【K1】codex / antigravity 之條目缺 model 或非非空字串 ⇒ 拋 invalid …model: must be a non-empty string(主條目、fallback[]、mix[] 各自之位置;不帶輸入值)', () => {
        for (let bad of [undefined, null, '', 5, {}, ['m']]) {
            for (let kind of ['codex', 'antigravity']) {
                let e = { kind, ...(bad === undefined ? {} : { model: bad }) }
                throwsMsg(mk({ node: e }), 'invalid opt.agents.node.model: must be a non-empty string', `${kind} main ${JSON.stringify(bad)}`)
                throwsMsg(mk({ node: { ...MAIN, fallback: [e] } }), 'invalid opt.agents.node.fallback[].model: must be a non-empty string', `${kind} fallback`)
                throwsMsg(mk({ node: nodeOf([e]) }), 'invalid opt.agents.node.mix[].model: must be a non-empty string', `${kind} mix`)
            }
        }
        //opencode、claude 之條目不另驗 model(與既有相同)
        assert.doesNotThrow(mk({ node: { kind: 'claude' }, dream: { kind: 'opencode' } }))
    })

    it('【K1】codex 之 effort 給了須為 none、minimal、low、medium、high、xhigh、max 之一(併入命令列之設定字串);antigravity 之 effort 不驗(不使用)', () => {
        let msg = 'invalid opt.agents.node.mix[].effort: must be one of none, minimal, low, medium, high, xhigh, max'
        for (let bad of ['ultra', 'HIGH', 'high"', '', 5, true]) {
            throwsMsg(mk({ node: nodeOf([{ ...CODEX, effort: bad }]) }), msg, `effort ${JSON.stringify(bad)}`)
        }
        throwsMsg(mk({ node: { ...CODEX, effort: 'x' } }), 'invalid opt.agents.node.effort: must be one of none, minimal, low, medium, high, xhigh, max', 'main')
        for (let ok of ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', undefined, null]) {
            assert.doesNotThrow(mk({ node: nodeOf([{ ...CODEX, effort: ok }]) }), `effort ${String(ok)}`)
        }
        assert.doesNotThrow(mk({ node: nodeOf([{ ...AGY, effort: 'whatever' }]) }))
    })

    it('【K2】mix: 非陣列或含非一般物件 ⇒ must be an array of objects;項之 kind 不在值域 ⇒ mix[].kind;設於 node 以外之角色 ⇒ must be omitted;codex 2 個以上 ⇒ at most one codex;undefined、null、false、[] 視為未給', () => {
        for (let bad of [{}, 'x', 5, true, [1], [null], [[]]]) {
            throwsMsg(mk({ node: nodeOf(bad) }), 'invalid opt.agents.node.mix: must be an array of objects', `mix ${JSON.stringify(bad)}`)
        }
        throwsMsg(mk({ node: nodeOf([{ kind: 'gpt' }]) }), 'invalid opt.agents.node.mix[].kind: must be one of opencode, claude, codex, antigravity')
        throwsMsg(mk({ dream: { kind: 'claude', model: 'c', mix: [CODEX] } }), 'invalid opt.agents.dream.mix: must be omitted (only agents.node takes mix)')
        throwsMsg(mk({ node: nodeOf([CODEX, AGY, { ...CODEX, model: 'gpt-6.1-terra' }]) }), 'invalid opt.agents.node.mix: must be an array with at most one codex entry')
        for (let v of [undefined, null, false, []]) {
            assert.doesNotThrow(mk({ node: { ...MAIN, mix: v } }), `mix ${JSON.stringify(v)}`)
            assert.doesNotThrow(mk({ dream: { kind: 'claude', model: 'c', mix: v } }), `dream mix ${JSON.stringify(v)}`)
        }
    })

    it('【K2】checkQuota 同一檢測 ⇒ reject 固定訊息,先於任何查詢(讀者未被呼叫);設定檔之入口認得 invalid settings.agents… 之訊息(印 ERROR、離開碼 2)', async () => {
        let f = fakeWda()
        await assert.rejects(() => checkQuota({ agents: { node: nodeOf([CODEX, CODEX]) }, skillsRoot: 'x', envFile: ENVF, inject: { wda: f.wda } }), (e) => e.message === 'invalid opt.agents.node.mix: must be an array with at most one codex entry')
        await assert.rejects(() => checkQuota({ agents: { node: { kind: 'antigravity' } }, skillsRoot: 'x', envFile: ENVF, inject: { wda: f.wda } }), (e) => e.message === 'invalid opt.agents.node.model: must be a non-empty string')
        assert.deepEqual([f.n.codexQ, f.n.agyQ, f.calls.length], [0, 0, 0])
        let e = null
        try {
            agentsCheck({ node: nodeOf([{ kind: 'gpt' }]) }, 'settings.agents')
        }
        catch (err) {
            e = err
        }
        assert.strictEqual(inputMsgOf(e), 'invalid settings.agents.node.mix[].kind: must be one of opencode, claude, codex, antigravity')
    })
})

describe('節點之混用:新 kind 之傳入選項(C1、A1、I1)', function () {
    let t
    let logFile
    beforeEach(() => {
        t = makeTmp('dmixOpts')
        logFile = path.join(t.dir, 'w', 'agent_a1.log')
    })
    afterEach(() => {
        t.cleanup()
    })
    let run = (f, agents, o = {}, role = 'node', mk = {}) => makeDispatch({ agents, skillsRoot: 'x', envFile: ENVF, cwd: t.dir, maxPercent: 101, ...mk, inject: { wda: f.wda } })(role, { prompt: 'p-mix', tag: 'r001_n_a1', logFile, ...o })

    it('【C1】codex(mix[0]):派工套件收到之 opts 逐欄 —— env 角色、model、sandbox、extraArgs(effort 與 --json)、cwd、timeoutMs(沿用角色之 timeoutMin)、validate = codexFinalOf、cleanCodexRefs、onStdout 落檔;無其他鍵', async () => {
        let f = fakeWda()
        let r = await run(f, { node: nodeOf([{ ...CODEX, effort: 'xhigh' }]) }, { slot: 0 })
        assert.equal(f.calls.length, 1)
        let c = f.calls[0]
        assert.deepEqual([c.fn, c.prompt], ['codex', `p-mix\n\n${CODEX_READ_HINT}`], '提示詞之後附讀中文檔之讀法(只對 codex)')
        assert.ok(/rg -n '\^' --/.test(CODEX_READ_HINT) && /Get-Content/.test(CODEX_READ_HINT))
        assert.deepEqual(Object.keys(c.opts).sort(), ['cleanCodexRefs', 'cwd', 'env', 'extraArgs', 'model', 'onStdout', 'sandbox', 'timeoutMs', 'validate'])
        assert.deepEqual(c.opts.env, { ARSI_AGENT_ROLE: 'node' })
        assert.strictEqual(c.opts.model, 'gpt-6.2-sol')
        assert.strictEqual(c.opts.sandbox, 'workspace-write')
        assert.deepEqual(c.opts.extraArgs, ['--config', 'model_reasoning_effort="xhigh"', '--json'])
        assert.strictEqual(c.opts.cwd, t.dir)
        assert.strictEqual(c.opts.timeoutMs, 7 * 60000, 'mix 之條目沿用角色之 timeoutMin(7)')
        assert.strictEqual(c.opts.validate, codexFinalOf)
        assert.strictEqual(c.opts.cleanCodexRefs, true, '主條目與 fallback 皆非 codex ⇒ true')
        assert.ok(fs.readFileSync(logFile, 'utf8').includes('{"type":"thread.started","thread_id":"th1"}\n'), 'onStdout 落於 logFile')
        //【I1】agent 與段首
        assert.deepEqual(r.agent, { kind: 'codex', model: 'gpt-6.2-sol', effort: 'xhigh' })
        assert.ok(/\n===== \S+ dispatch node codex:gpt-6\.2-sol tag r001_n_a1 =====\n/.test(fs.readFileSync(logFile, 'utf8')))
    })

    it('【C1】effort 未給 ⇒ high;條目自己之 timeoutMin 優先;cleanCodexRefs: node 之主條目或 fallback 為 codex ⇒ false,dream 之角色為 codex ⇒ true', async () => {
        let f = fakeWda()
        await run(f, { node: nodeOf([{ kind: 'codex', model: 'gpt-6.1-terra', timeoutMin: 13 }]) }, { slot: 0 })
        assert.deepEqual([f.calls[0].opts.extraArgs, f.calls[0].opts.timeoutMs, f.calls[0].opts.cleanCodexRefs], [['--config', 'model_reasoning_effort="high"', '--json'], 13 * 60000, true])
        let g = fakeWda()
        await run(g, { node: { ...CODEX, timeoutMin: 9 } })
        assert.deepEqual([g.calls[0].fn, g.calls[0].opts.cleanCodexRefs, g.calls[0].opts.timeoutMs], ['codex', false, 9 * 60000], '主條目為 codex(並行之節點可同時跑)⇒ false')
        let h = fakeWda()
        await run(h, { node: nodeOf([AGY], { fallback: [CODEX] }) }, { slot: 5 }, 'node')
        let h2 = fakeWda({ res: { 'opencode-go/main': 'exec' } })
        await run(h2, { node: nodeOf([AGY], { fallback: [CODEX] }) })
        assert.deepEqual(h2.calls.map((x) => [x.fn, x.opts ? x.opts.cleanCodexRefs : null]), [['opencode', null], ['codex', false]], 'fallback 為 codex ⇒ false')
        let k = fakeWda()
        await run(k, { node: MAIN, dream: { ...CODEX, timeoutMin: 3 } }, {}, 'dream')
        assert.deepEqual([k.calls[0].opts.cleanCodexRefs, k.calls[0].opts.env, k.calls[0].opts.timeoutMs], [true, { ARSI_AGENT_ROLE: 'dream' }, 3 * 60000])
        assert.strictEqual(h.calls[0].fn, 'opencode', 'slot 超出 mix 之長度 ⇒ 主條目')
    })

    it('【A1】antigravity(mix[0]):opts 逐欄 —— skipPermissions true、readOnly false、addDirs [cwd]、cwd、timeoutMs、validate nonempty、env、onStdout 落檔;不給 printTimeout、effort;cwd 未給 ⇒ 不給 addDirs', async () => {
        let f = fakeWda()
        let r = await run(f, { node: nodeOf([{ ...AGY, timeoutMin: 17 }]) }, { slot: 0 })
        let c = f.calls[0]
        assert.deepEqual(Object.keys(c.opts).sort(), ['addDirs', 'cwd', 'env', 'model', 'onStdout', 'readOnly', 'skipPermissions', 'timeoutMs', 'validate'])
        assert.strictEqual(c.prompt, 'p-mix', 'antigravity 之提示詞原樣')
        assert.deepStrictEqual([c.fn, c.opts.model, c.opts.skipPermissions, c.opts.readOnly, c.opts.addDirs, c.opts.cwd, c.opts.timeoutMs, c.opts.validate], ['agy', 'gemini-4-neon-high', true, false, [t.dir], t.dir, 17 * 60000, 'nonempty'])
        assert.deepEqual(c.opts.env, { ARSI_AGENT_ROLE: 'node' })
        assert.ok(fs.readFileSync(logFile, 'utf8').includes('agy plain reply\n'))
        assert.deepStrictEqual(r.agent, { kind: 'antigravity', model: 'gemini-4-neon-high', effort: null })
        let g = fakeWda()
        await makeDispatch({ agents: { node: nodeOf([AGY]) }, skillsRoot: 'x', envFile: ENVF, maxPercent: 101, inject: { wda: g.wda } })('node', { prompt: 'p', tag: 'x', logFile, slot: 0 })
        assert.ok(!('addDirs' in g.calls[0].opts), '無 cwd ⇒ 不給 addDirs(由派工套件自動加入其工作目錄)')
        assert.strictEqual(g.calls[0].opts.cwd, undefined)
    })

    it('【I1】派工套件回 errorType quota ⇒ 該條目記 quota(isQuotaFail);其他失敗之 error 經 errTextOf 遮罩(金鑰不外露);失敗時之 agent 為實際派出之鏈首', async () => {
        let f = fakeWda({ res: { 'gpt-6.2-sol': 'quota', 'opencode-go/main': 'quota' } })
        let r = await run(f, { node: nodeOf([CODEX]) }, { slot: 0 })
        assert.deepEqual([r.ok, r.quota, r.tried.map((x) => [x.model, x.quota])], [false, true, [['gpt-6.2-sol', true], ['ocgo:opencode-go/main', true]]])
        assert.deepEqual(r.agent, { kind: 'codex', model: 'gpt-6.2-sol', effort: 'high' }, 'mix 之條目確已派出 ⇒ agent 為它')
        let g = fakeWda({ res: { 'gemini-4-neon-high': 'exec', 'opencode-go/main': 'exec' } })
        let r2 = await run(g, { node: nodeOf([AGY]) }, { slot: 0 })
        assert.deepStrictEqual([r2.ok, r2.quota], [false, undefined])
        assert.ok(!r2.error.includes(K1) && /gemini-4-neon-high: exec Exit code 1 \*\*\* tail/.test(r2.error), r2.error)
    })
})

describe('節點之混用:序號對應與鏈(M1)', function () {
    let t
    let logFile
    beforeEach(() => {
        t = makeTmp('dmixSlot')
        logFile = path.join(t.dir, 'w', 'agent_a1.log')
    })
    afterEach(() => {
        t.cleanup()
    })
    let mkD = (f, agents) => makeDispatch({ agents, skillsRoot: 'x', envFile: ENVF, cwd: t.dir, maxPercent: 101, inject: { wda: f.wda } })

    it('【M1】mix = [codex, antigravity]:slot 0 ⇒ codex、1 ⇒ antigravity、2 與未給 ⇒ 主條目;無效之 slot(負數、小數、字串、null、NaN、true)⇒ 主條目', async () => {
        let ag = { node: nodeOf([CODEX, AGY]) }
        let cases = [[0, 'codex'], [1, 'agy'], [2, 'opencode'], [undefined, 'opencode'], [-1, 'opencode'], [1.5, 'opencode'], ['0', 'opencode'], [null, 'opencode'], [NaN, 'opencode'], [true, 'opencode']]
        for (let [slot, want] of cases) {
            let f = fakeWda()
            let r = await mkD(f, ag)('node', { prompt: 'p', tag: 't', logFile, ...(slot === undefined ? {} : { slot }) })
            assert.deepEqual([r.ok, f.calls.map((c) => c.fn), r.tried], [true, [want], []], `slot ${String(slot)}: 首家即成功(鏈首不是不存在之條目)`)
        }
    })

    it('【M1】鏈 = [mix[i], 主條目, ...fallback]:mix 之條目失敗 ⇒ 依序改走主條目、再 fallback;tried 依序;成功者之 agent', async () => {
        let f = fakeWda({ res: { 'gpt-6.2-sol': 'exec', 'opencode-go/main': 'exec' } })
        let r = await mkD(f, { node: nodeOf([CODEX], { fallback: [FREE] }) })('node', { prompt: 'p', tag: 't', logFile, slot: 0 })
        assert.deepEqual(f.calls.map((c) => [c.fn, c.model]), [['codex', 'gpt-6.2-sol'], ['opencode', 'opencode-go/main'], ['opencode', 'opencode/free']])
        assert.deepEqual([r.ok, r.agent, r.tried.map((x) => x.model)], [true, { kind: 'opencode', model: 'oc:opencode/free', variant: null }, ['gpt-6.2-sol', 'ocgo:opencode-go/main']])
        //段首: 三段, 依序
        let heads = fs.readFileSync(logFile, 'utf8').split('\n').filter((l) => sectionKindOf(l) !== null).map(sectionLabelOf)
        assert.deepEqual(heads, ['codex:gpt-6.2-sol', 'ocgo:opencode-go/main', 'oc:opencode/free'])
    })

    it('【M1】mix 之條目成功 ⇒ 主條目不派;未設 mix 時給不給 slot 之派工與結果逐位相同', async () => {
        let f = fakeWda()
        let r = await mkD(f, { node: nodeOf([AGY]) })('node', { prompt: 'p', tag: 't', logFile, slot: 0 })
        assert.deepEqual([r.ok, f.calls.map((c) => c.fn), r.tried], [true, ['agy'], []])
        let a = fakeWda()
        let b = fakeWda()
        let ra = await mkD(a, { node: { ...MAIN, fallback: [FREE] } })('node', { prompt: 'p', tag: 't', logFile: path.join(t.dir, 'a.log') })
        let rb = await mkD(b, { node: { ...MAIN, fallback: [FREE] } })('node', { prompt: 'p', tag: 't', logFile: path.join(t.dir, 'b.log'), slot: 0 })
        assert.deepEqual(ra, rb)
        assert.deepEqual(a.calls, b.calls)
        let norm = (s) => s.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'T')
        assert.strictEqual(norm(fs.readFileSync(path.join(t.dir, 'a.log'), 'utf8')), norm(fs.readFileSync(path.join(t.dir, 'b.log'), 'utf8')))
    })

    it('【M1】三項之 mix = [codex gpt-6.2-sol, antigravity gemini-4-neon-high, antigravity claude-sonnet-5-5-high]:slot 0、1、2 各派其項(以 kind 與 model 辨認);slot 3、4 ⇒ 主條目', async () => {
        let ag = { node: nodeOf([CODEX, AGY, { kind: 'antigravity', model: 'claude-sonnet-5-5-high' }]) }
        let want = [['codex', 'gpt-6.2-sol'], ['agy', 'gemini-4-neon-high'], ['agy', 'claude-sonnet-5-5-high'], ['opencode', 'opencode-go/main'], ['opencode', 'opencode-go/main']]
        for (let slot of [0, 1, 2, 3, 4]) {
            let f = fakeWda()
            let r = await mkD(f, ag)('node', { prompt: 'p', tag: 't', logFile, slot })
            assert.deepEqual([r.ok, f.calls.map((c) => [c.fn, c.model]), r.tried], [true, [want[slot]], []], `slot ${slot}`)
        }
    })
})

describe('節點之混用:mix 條目之額度守門(Q1)', function () {
    let t
    let logFile
    beforeEach(() => {
        t = makeTmp('dmixQuota')
        logFile = path.join(t.dir, 'w', 'agent_a1.log')
    })
    afterEach(() => {
        t.cleanup()
    })
    let W = (label, pct, extra = {}) => ({ label, usedPercent: pct, resetAt: '2026-03-01T00:00:00.000Z', ...extra })
    let go = (f, agents, o = {}, mk = {}) => makeDispatch({ agents, skillsRoot: 'x', envFile: ENVF, cwd: t.dir, ...mk, inject: { wda: f.wda } })('node', { prompt: 'p', tag: 't', logFile, slot: 0, ...o })

    it('【Q1】codex 任一適用之視窗達門檻(預設 95)⇒ 不派、tried[0] 記 quota 與達門檻之視窗,改走主條目;agent 為主條目', async () => {
        let f = fakeWda({ codexWin: [W('5小時', 41), W('7天', 96)] })
        let r = await go(f, { node: nodeOf([CODEX]) })
        assert.deepEqual(f.calls.map((c) => c.fn), ['opencode'])
        assert.deepEqual([r.ok, r.agent.kind, r.tried[0].model, r.tried[0].quota], [true, 'opencode', 'gpt-6.2-sol', true])
        assert.ok(/Codex 用量已達 95%\(7天 96%\), 不派/.test(r.tried[0].error), r.tried[0].error)
        assert.ok(!/5小時/.test(r.tried[0].error), '未達門檻之視窗不列')
    })

    it('【Q1】codex 之模型別視窗(scope)只在 model 含該 scope 時計入;數字字串照判;非數字不擋', async () => {
        let f = fakeWda({ codexWin: [W('7天(other)', 99, { scope: 'gpt-5.6-luna' }), W('5小時', 'abc')] })
        let r = await go(f, { node: nodeOf([CODEX]) })
        assert.deepEqual([r.agent.kind, f.calls[0].fn], ['codex', 'codex'], '他模型之視窗與非數字皆不擋')
        let g = fakeWda({ codexWin: [W('7天(6.2)', 10, { scope: 'gpt-6.2-sol' }), W('5小時', '97')] })
        let r2 = await go(g, { node: nodeOf([CODEX]) })
        assert.deepEqual([r2.agent.kind, r2.tried[0].error.includes('5小時 97%')], ['opencode', true], '數字字串 97 ≥ 95')
        let h = fakeWda({ codexWin: [W('7天(6.2)', 99, { scope: 'GPT 6.2 SOL' })] })
        assert.strictEqual((await go(h, { node: nodeOf([CODEX]) })).agent.kind, 'opencode', '本模型之視窗(忽略大小寫與非英數)計入')
    })

    it('【Q1】antigravity 依 model 對到 /usage 之群組:gemini-* ⇒ Gemini Models;他群組之視窗不擋;argon 先 Gemini 4 Argon 後 Gemini Models;對不到之 model ⇒ 全部視窗', async () => {
        let wins = [W('5小時(Gemini Models)', 96, { scope: 'Gemini Models' }), W('7天(Claude and GPT models)', 99, { scope: 'Claude and GPT models' })]
        let f = fakeWda({ agyWin: wins })
        assert.strictEqual((await go(f, { node: nodeOf([AGY]) })).agent.kind, 'opencode', 'Gemini Models 96% ⇒ 不派')
        let g = fakeWda({ agyWin: [wins[1], W('5小時(Gemini Models)', 50, { scope: 'Gemini Models' })] })
        assert.strictEqual((await go(g, { node: nodeOf([AGY]) })).agent.kind, 'antigravity', 'Claude 群組之 99% 不擋 gemini')
        let h = fakeWda({ agyWin: wins })
        assert.strictEqual((await go(h, { node: nodeOf([{ kind: 'antigravity', model: 'claude-opus-5-5-high' }]) })).agent.kind, 'opencode', 'claude-* ⇒ Claude and GPT models')
        let k = fakeWda({ agyWin: [W('7天(Gemini 4 Argon)', 97, { scope: 'Gemini 4 Argon' }), W('5小時(Gemini Models)', 10, { scope: 'Gemini Models' })] })
        assert.strictEqual((await go(k, { node: nodeOf([{ kind: 'antigravity', model: 'gemini-4-argon-high' }]) })).agent.kind, 'opencode', '舊版之獨立 Argon 群組')
        let k2 = fakeWda({ agyWin: [W('5小時(Gemini Models)', 97, { scope: 'Gemini Models' })] })
        assert.strictEqual((await go(k2, { node: nodeOf([{ kind: 'antigravity', model: 'gemini-4-argon-high' }]) })).agent.kind, 'opencode', '新版 Argon 併入 Gemini Models')
        let m = fakeWda({ agyWin: [W('7天(Other)', 99, { scope: 'Other' })] })
        assert.strictEqual((await go(m, { node: nodeOf([{ kind: 'antigravity', model: 'mystery-1' }]) })).agent.kind, 'opencode', '對不到群組 ⇒ 全部視窗')
        //純函數: 適用之視窗(同一組判定; antigravity 之群組候選由第 4 引數給〔派工器傳 w-dispatch-ai 之 agyGroupsOf〕, codex 不用)
        assert.deepEqual(subWindowsOf('antigravity', 'gemini-4-neon-high', wins, wdaPure().agyGroupsOf).map((w) => w.label), ['5小時(Gemini Models)'])
        assert.deepEqual(subWindowsOf('codex', 'gpt-6.2-sol', [W('a', 1), W('b', 2, { scope: 'luna' }), W('c', 3, { scope: 'sol' })]).map((w) => [w.label, w.percent]), [['a', 1], ['c', 3]])
    })

    it('【Q1】同一 antigravity 帳號下之兩項(neon 與 sonnet)各依其群組守門:Gemini Models 達門檻只擋 neon、Claude and GPT models 達門檻只擋 sonnet', async () => {
        let SONNET = { kind: 'antigravity', model: 'claude-sonnet-5-5-high' }
        let ag = { node: nodeOf([CODEX, AGY, SONNET]) }
        let gem = (p) => W('5小時(Gemini Models)', p, { scope: 'Gemini Models' })
        let cla = (p) => W('5小時(Claude and GPT models)', p, { scope: 'Claude and GPT models' })
        let runs = async (wins) => {
            let out = []
            for (let slot of [1, 2]) {
                let f = fakeWda({ agyWin: wins })
                let r = await go(f, ag, { slot })
                out.push([r.agent.kind, r.agent.model, r.tried.map((x) => [x.model, x.quota])])
            }
            return out
        }
        let main = 'ocgo:opencode-go/main'
        assert.deepEqual(await runs([gem(96), cla(10)]), [['opencode', main, [['gemini-4-neon-high', true]]], ['antigravity', 'claude-sonnet-5-5-high', []]])
        assert.deepEqual(await runs([gem(10), cla(96)]), [['antigravity', 'gemini-4-neon-high', []], ['opencode', main, [['claude-sonnet-5-5-high', true]]]])
        assert.deepEqual(await runs([gem(10), cla(10)]), [['antigravity', 'gemini-4-neon-high', []], ['antigravity', 'claude-sonnet-5-5-high', []]])
    })

    it('【Q1】讀者失敗(拋錯、ok 非 true、無視窗陣列)⇒ 照派(fail-open);門檻:條目之 quotaMaxPercent > 角色之 > maxPercent;大於 100 ⇒ 讀者不被呼叫', async () => {
        for (let spec of ['throw', 'bad']) {
            let f = fakeWda({ codexReader: spec })
            let r = await go(f, { node: nodeOf([CODEX]) })
            assert.deepEqual([r.agent.kind, f.n.codexQ], ['codex', 1], spec)
        }
        let hot = [W('7天', 97)]
        let a = fakeWda({ codexWin: hot })
        assert.strictEqual((await go(a, { node: nodeOf([{ ...CODEX, quotaMaxPercent: 98 }], { quotaMaxPercent: 50 }) })).agent.kind, 'codex', '條目之 98 優先')
        let b = fakeWda({ codexWin: hot })
        assert.strictEqual((await go(b, { node: nodeOf([CODEX], { quotaMaxPercent: 98 }) }, {}, { maxPercent: 10 })).agent.kind, 'codex', '角色之 98 優先於 maxPercent')
        let c = fakeWda({ codexWin: hot })
        assert.strictEqual((await go(c, { node: nodeOf([CODEX]) }, {}, { maxPercent: 98 })).agent.kind, 'codex', 'maxPercent 98')
        let d = fakeWda({ codexWin: hot })
        assert.strictEqual((await go(d, { node: nodeOf([CODEX]) }, {}, { maxPercent: 97 })).agent.kind, 'opencode', '恰等於門檻 ⇒ 擋')
        let e = fakeWda({ codexWin: hot })
        await go(e, { node: nodeOf([CODEX], { quotaMaxPercent: 101 }) })
        assert.deepEqual([e.n.codexQ, e.calls[0].fn], [0, 'codex'], '> 100 不查')
    })

    it('【Q1】快取:同一派工器內 codex 60 秒、antigravity 300 秒內不重查;並行之派工共用同一次查詢;逾時後重查(時鐘以 inject.now 注入)', async () => {
        let now = 1000000
        let f = fakeWda({ codexWin: (k) => [W('7天', k === 1 ? 10 : 99)], agyWin: (k) => [W('5小時(Gemini Models)', k === 1 ? 10 : 99, { scope: 'Gemini Models' })] })
        let d = makeDispatch({ agents: { node: nodeOf([CODEX, AGY]) }, skillsRoot: 'x', envFile: ENVF, cwd: t.dir, inject: { wda: f.wda, now: () => now } })
        let call = (slot) => d('node', { prompt: 'p', tag: 't', logFile, slot })
        let rs = await Promise.all([call(0), call(0), call(1), call(1)])
        assert.deepEqual([f.n.codexQ, f.n.agyQ], [1, 1], '並行共用')
        assert.deepEqual(rs.map((r) => r.agent.kind), ['codex', 'codex', 'antigravity', 'antigravity'])
        now += 59999
        assert.deepEqual([(await call(0)).agent.kind, f.n.codexQ], ['codex', 1], '60 秒內沿用(第 1 次之 10%)')
        now += 1
        assert.deepEqual([(await call(0)).agent.kind, f.n.codexQ], ['opencode', 2], '滿 60 秒重查(99% ⇒ 不派)')
        assert.deepEqual([(await call(1)).agent.kind, f.n.agyQ], ['antigravity', 1], 'antigravity 於 60 秒時仍沿用')
        now += 240000
        assert.deepEqual([(await call(1)).agent.kind, f.n.agyQ], ['opencode', 2], 'antigravity 滿 300 秒重查')
    })

    it('【Q1】額度之彙總:mix 被守門略過 + 主條目亦因額度 ⇒ quota: true;mix 被略過 + 主條目他因失敗 ⇒ 不標;失敗時之 agent 取主條目(mix 未派出)', async () => {
        let f = fakeWda({ codexWin: [W('7天', 99)], res: { 'opencode-go/main': 'quota' } })
        let r = await go(f, { node: nodeOf([CODEX]) })
        assert.deepEqual([r.ok, r.quota, r.agent], [false, true, { kind: 'opencode', model: 'ocgo:opencode-go/main', variant: 'high' }])
        let g = fakeWda({ codexWin: [W('7天', 99)], res: { 'opencode-go/main': 'exec' } })
        let r2 = await go(g, { node: nodeOf([CODEX]) })
        assert.deepStrictEqual([r2.ok, r2.quota, r2.tried.map((x) => x.quota)], [false, undefined, [true, undefined]])
        assert.strictEqual(r2.tried[0].gated, undefined, '內部之標記不外傳')
    })
})

describe('起跑前之額度檢查:mix 之各項另列、不擋起跑(Q2)', function () {
    let W = (label, pct, extra = {}) => ({ label, usedPercent: pct, resetAt: '2026-03-01T00:00:00.000Z', ...extra })
    let check = (f, agents, o = {}) => checkQuota({ agents, skillsRoot: 'x', envFile: ENVF, inject: { wda: f.wda }, ...o })

    it('【Q2】mix 之各項之列:role node.mix[i]、kind、model、適用之視窗、maxPercent;達門檻 ⇒ note「該節點改用主條目」、blocked false、retryAt null、ok 不受影響;同一 kind 之讀者只查一次', async () => {
        let f = fakeWda({ codexWin: [W('7天', 97)], agyWin: [W('5小時(Gemini Models)', 20, { scope: 'Gemini Models' }), W('7天(Claude and GPT models)', 99, { scope: 'Claude and GPT models' })] })
        let q = await check(f, { node: nodeOf([CODEX, AGY, { kind: 'claude', model: 'claude-x', quotaMaxPercent: 30 }]), dream: { ...CODEX, model: 'gpt-6.1-terra', quotaMaxPercent: 99 } })
        assert.equal(q.ok, true)
        let byRole = Object.fromEntries(q.rows.map((r) => [r.role, r]))
        assert.deepEqual(q.rows.map((r) => r.role), ['node', 'node.mix[0]', 'node.mix[1]', 'node.mix[2]', 'dream'])
        assert.deepStrictEqual(byRole['node.mix[0]'], { role: 'node.mix[0]', kind: 'codex', model: 'gpt-6.2-sol', windows: [{ label: '7天', percent: 97, resetAt: '2026-03-01T00:00:00.000Z' }], blocked: false, note: '用量已達起跑門檻; 該節點改用主條目(不擋)', maxPercent: 95, retryAt: null, limited: false })
        assert.deepStrictEqual([byRole['node.mix[1]'].windows.map((w) => w.label), byRole['node.mix[1]'].note], [['5小時(Gemini Models)'], null])
        assert.deepStrictEqual([byRole['node.mix[2]'].windows.map((w) => w.percent), byRole['node.mix[2]'].maxPercent, byRole['node.mix[2]'].note], [[33], 30, '用量已達起跑門檻; 該節點改用主條目(不擋)'])
        assert.deepStrictEqual([byRole.dream.blocked, byRole.dream.maxPercent, byRole.dream.model], [false, 99, 'gpt-6.1-terra'])
        assert.deepEqual([f.n.codexQ, f.n.agyQ], [1, 1])
    })

    it('【Q2】codex / antigravity 為主條目:達門檻而無 fallback ⇒ 擋下(retryAt = 達門檻之視窗之重置);有 fallback ⇒ note 不擋;讀者失敗 ⇒ note 不擋;mix 之項讀者失敗 ⇒ note', async () => {
        let f = fakeWda({ codexWin: [W('7天', 96)] })
        let q = await check(f, { node: CODEX })
        assert.deepEqual([q.ok, q.rows[0].blocked, q.rows[0].retryAt, q.retryAt], [false, true, '2026-03-01T00:00:00.000Z', '2026-03-01T00:00:00.000Z'])
        assert.ok(/node\(gpt-6\.2-sol\)之用量 7天 96% ≥ 95%/.test(q.why), q.why)
        let g = fakeWda({ codexWin: [W('7天', 96)] })
        let q2 = await check(g, { node: { ...CODEX, fallback: [MAIN] } })
        assert.deepEqual([q2.ok, q2.rows[0].note], [true, '用量已達起跑門檻; 派工時改用 fallback(不擋)'])
        let h = fakeWda({ agyReader: 'throw' })
        let q3 = await check(h, { node: nodeOf([AGY]), dream: AGY })
        assert.deepEqual([q3.ok, q3.rows.map((r) => [r.role, r.note])], [true, [['node', null], ['node.mix[0]', '用量查詢失敗(不擋)'], ['dream', '用量查詢失敗(不擋)']]])
        assert.ok(!JSON.stringify(q3).includes(K1), '讀者之錯誤原文不外露')
    })

    it('【Q2】未設 mix 者之列與既有相同(不多列);mix 之 opencode-go 項:各金鑰皆達門檻才記 note', async () => {
        let f = fakeWda()
        let q = await check(f, { node: MAIN, dream: { kind: 'claude', model: 'claude-x' } })
        assert.deepEqual(q.rows.map((r) => r.role), ['node', 'dream'])
        let g = fakeWda()
        let q2 = await check(g, { node: { kind: 'claude', model: 'c', mix: [{ kind: 'opencode', id: 'ocgo:opencode-go/main', quotaMaxPercent: 10 }, FREE] } })
        assert.deepStrictEqual(q2.rows.slice(1).map((r) => [r.role, r.windows.map((w) => w.percent), r.note]), [['node.mix[0]', [12], '用量已達起跑門檻; 該節點改用主條目(不擋)'], ['node.mix[1]', [], null]])
    })
})

describe('codex 之最終訊息之驗證(V1)與段首、描述', function () {
    let L = (o) => JSON.stringify(o)
    let msg = (text) => L({ type: 'item.completed', item: { id: 'm', type: 'agent_message', text } })

    it('【V1】最後一次嘗試有非空白之 agent_message 且其後無 turn.failed / error ⇒ true;否則拋固定訊息', () => {
        assert.strictEqual(codexFinalOf([L({ type: 'thread.started' }), L({ type: 'item.completed', item: { type: 'command_execution', command: 'ls' } }), msg('DONE'), L({ type: 'turn.completed' })].join('\n')), true)
        assert.strictEqual(codexFinalOf(`not json\n${msg('ok')}\r\n`), true, '非 JSON 列略過;CRLF')
        let none = /no non-empty agent_message/
        assert.throws(() => codexFinalOf(''), none)
        assert.throws(() => codexFinalOf(undefined), none)
        assert.throws(() => codexFinalOf([L({ type: 'thread.started' }), msg('   '), L({ type: 'turn.completed' })].join('\n')), none, '空白之訊息不算')
        assert.throws(() => codexFinalOf([msg('first'), L({ type: 'thread.started' }), L({ type: 'turn.started' })].join('\n')), none, '重試後之最後一次嘗試無訊息')
        assert.throws(() => codexFinalOf([msg('x'), L({ type: 'turn.failed', error: { message: 'e' } })].join('\n')), /turn\.failed or error event after/)
        assert.throws(() => codexFinalOf([msg('x'), L({ type: 'error', message: 'e' })].join('\n')), /after the last agent_message/)
        assert.strictEqual(codexFinalOf([L({ type: 'turn.failed' }), msg('recovered')].join('\n')), true, '失敗之後又有訊息 ⇒ 以最後為準')
    })

    it('段首之標籤與分段:codex / antigravity = kind:model;opencode、claude 不變;nodeAgentDescOf 未設 mix 者與既有之 id 欄之字串相同', () => {
        assert.deepEqual([entryLabelOf({ kind: 'codex', model: 'm1' }), entryLabelOf({ kind: 'antigravity', model: 'm2' }), entryLabelOf({ kind: 'opencode', model: 'ocgo:x/y' }), entryLabelOf({ kind: 'claude', model: 'c' })], ['codex:m1', 'antigravity:m2', 'ocgo:x/y', 'c'])
        assert.deepEqual(['===== 2026-01-01T00:00:00.000Z dispatch node antigravity:g tag a b =====\r', '===== T dispatch dream claude-x tag t =====', '===== T dispatch node codex:gpt tag t =====', '== x', 'dispatch node codex:x'].map(sectionKindOf), ['antigravity', 'other', 'codex', null, null])
        assert.strictEqual(nodeAgentDescOf(MAIN), 'ocgo:opencode-go/main')
        assert.strictEqual(nodeAgentDescOf({ kind: 'claude', model: 'c' }), 'claude:c(effort xhigh)', 'claude 之條目不需 id')
        assert.strictEqual(nodeAgentDescOf({ kind: 'claude', id: 'my-claude', model: 'c', effort: 'high' }), 'my-claude', '有給 id 者照印')
        assert.strictEqual(nodeAgentDescOf(nodeOf([CODEX, AGY])), 'ocgo:opencode-go/main(混用: 第 1 個 codex:gpt-6.2-sol、第 2 個 antigravity:gemini-4-neon-high)')
        assert.strictEqual(nodeAgentDescOf({ ...CODEX }), 'codex:gpt-6.2-sol')
    })
})

//接縫不用替身: 真 w-recursi(createRsi → auto → explore → runJobs〔同程序、並行〕)+ 本套件真實之領域(evaluator.evaluate → slotFor → arsi.runNode; 輪末鉤子 → 做夢 → 重做);
//  只有「派工」換成假的(不起子行程、不耗額度; 節點派工回 quota ⇒ 不重跑驗證、不需真實帳本)
//  【S1】第 i 個節點之 slot = 本節點於該輪之計畫(plan.json 之 items)之位置, 與並行之完成先後無關; 節點文件記 agent.slot
//  【S2】重做(做夢判 rework)沿用節點文件所記之 slot; 未記者不給 slot
//  【S3】未設 mix ⇒ 不給 slot(派工之輸入與節點文件皆無 slot)
describe('節點之混用:序號取自該輪之計畫、重做沿用(S1 ~ S3;真 w-recursi + 真領域 + 假派工)', function () {
    this.timeout(180000)
    let t
    beforeEach(() => {
        t = makeTmp('dmixRound')
    })
    afterEach(() => {
        t.cleanup()
    })
    //mk, 於暫存夾組裝專案(狀態根、紀錄、帳本之識別皆在暫存夾); mix 為 null ⇒ 不設 mix; onNode(o, wd) → 派工之結果(可 await)
    let mk = (mix, onNode, onDream = null) => {
        let st = getSettings()
        let d = path.join(t.dir, 'proj')
        st.rsi.root = path.join(d, 'rsi')
        st.rsi.docLimits = false //輪末鉤子之專案文件自動整理取本庫自身之 sgud; 測試不得改寫入版控之文件(R-PKG-10)
        st.rsi.autoFill = false
        st.records = { nodeDir: path.join(d, 'rsi/records/nodes'), dreamDir: path.join(d, 'rsi/records/dreams'), trashDir: path.join(d, 'rsi/records/trash'), workDir: path.join(d, 'rsi/work'), toolboxDir: path.join(d, 'rsi/toolbox') }
        st.eval.ledgerDir = path.join(d, 'ledger')
        fs.mkdirSync(st.eval.ledgerDir, { recursive: true })
        fs.writeFileSync(path.join(st.eval.ledgerDir, 'meta.json'), JSON.stringify({ key: 'synth' }), 'utf8')
        st.agents = { ...st.agents, node: { ...st.agents.node, ...(mix ? { mix } : {}) } }
        let dispatch = async (role, o) => {
            let wd = path.dirname(o.logFile)
            return role === 'node' ? onNode(o, wd) : onDream(o, wd)
        }
        let P = makeProject(st, { dispatch, gate: null, catalogFile: path.join(d, 'catalog.json') })
        P.rsi.init()
        return { P, st }
    }
    let QUOTA = { ok: false, quota: true, error: 'fake: 額度用盡', agent: { kind: 'fake', model: 'fake-node' } }
    let DIRS = [['A01_nt'], ['A02_ntPit', 'A08_win'], ['A04_act', 'A09_tpSl'], ['A05_nKeys']]

    it('【S1】並行 3 個節點、完成之次序與計畫相反 ⇒ 各節點收到之 slot 仍為其於 plan.json 之位置;節點文件之 agent.slot 同;【S3】未設 mix ⇒ 皆不帶 slot', async () => {
        let rec = []
        let done = []
        let held = []
        let need = null
        let planIdsOf = (P, round) => JSON.parse(fs.readFileSync(path.join(P.rsi.paths.fdRound(round), 'plan.json'), 'utf8')).items.map((x) => x.id)
        let ctx = {}
        //閘: 前 need 個(= min(計畫之節點數, 並行數))到齊後, 依 slot 由大到小放行(完成之次序與計畫相反); 其後者不等
        let onNode = async (o, wd) => {
            rec.push({ id: path.basename(wd), slot: o.slot, keys: Object.keys(o).sort() })
            if (need === null) {
                need = Math.min(planIdsOf(ctx.P, ctx.round).length, 3)
            }
            if (held.length < need) {
                await new Promise((resolve) => {
                    held.push({ slot: o.slot, resolve })
                    if (held.length === need) {
                        //待最後到者之 await 亦掛上後(下一個巨任務)才依序放行, 續行之次序即放行之次序
                        setImmediate(() => {
                            for (let h of held.slice().sort((a, b) => b.slot - a.slot)) {
                                h.resolve()
                            }
                        })
                    }
                })
            }
            done.push(o.slot)
            return QUOTA
        }
        let { P } = mk([CODEX, AGY], onNode)
        for (let arms of DIRS) {
            assert.equal(P.proposeDirection({ type: 'explore', arms, base: null, rationale: '前緣提案' }, 1).ok, true)
        }
        ctx.P = P
        ctx.round = peekRound(P.rsi.paths)
        await P.rsi.auto({ by: 'test', protocol: { round: ctx.round }, arms: 3, novelty: 3, workers: 3, noDream: true })
        let ids = planIdsOf(P, ctx.round)
        assert.ok(ids.length >= 3, `前提: 計畫至少 3 個節點(${ids.length})`)
        assert.deepEqual(rec.map((x) => x.slot), rec.map((x) => ids.indexOf(x.id)), '各節點之 slot = 其於計畫之位置')
        assert.deepEqual(rec.map((x) => x.slot).slice().sort((a, b) => a - b), ids.map((x, i) => i), '序號不重複、自 0 起')
        assert.deepEqual(done.slice(0, 3), [2, 1, 0], '前提: 前 3 個之完成次序與計畫相反')
        for (let x of rec) {
            assert.strictEqual(P.records.getNodeDoc(x.id).agent.slot, ids.indexOf(x.id), `節點文件 ${x.id.slice(0, 8)}`)
            assert.deepEqual(x.keys, ['logFile', 'prompt', 'slot', 'tag'])
        }
        //【S3】未設 mix
        let rec2 = []
        t.cleanup()
        fs.mkdirSync(t.dir, { recursive: true })
        let { P: P2 } = mk(null, async (o, wd) => {
            rec2.push({ id: path.basename(wd), keys: Object.keys(o).sort() })
            return QUOTA
        })
        for (let arms of DIRS.slice(0, 2)) {
            P2.proposeDirection({ type: 'explore', arms, base: null, rationale: '前緣提案' }, 1)
        }
        await P2.rsi.auto({ by: 'test', protocol: { round: peekRound(P2.rsi.paths) }, arms: 2, novelty: 2, workers: 2, noDream: true })
        assert.ok(rec2.length >= 2, '前提: 有派工')
        assert.deepEqual([...new Set(rec2.map((x) => x.keys.join(',')))], ['logFile,prompt,tag'], '未設 mix ⇒ 不帶 slot')
        assert.ok(rec2.every((x) => !('slot' in P2.records.getNodeDoc(x.id).agent)), '節點文件無 slot 鍵')
    })

    it('【S2】做夢判重做 ⇒ 重做之派工沿用節點文件所記之 slot(2、0);未記或記錄不合(負數、小數)之節點之重做不帶 slot(輸入無此鍵)', async () => {
        let rec = []
        let target = {}
        let onNode = async (o, wd) => {
            rec.push({ id: path.basename(wd), slot: o.slot, keys: Object.keys(o).sort(), tag: o.tag })
            return QUOTA
        }
        let onDream = async (o, wd) => {
            let tpl = JSON.parse(fs.readFileSync(path.join(wd, 'dream.template.json'), 'utf8'))
            let dream = {
                audits: tpl.audits.map((a) => (Object.values(target).includes(a.nodeId) ? { nodeId: a.nodeId, trust: 'partial', action: 'rework', evidence: ['假審計'], issues: ['x'], reworkBrief: '重做' } : { nodeId: a.nodeId, trust: 'trusted', action: 'accept', evidence: ['假審計'], issues: [] })),
                synthesis: { summary: '假做夢', worked: [], failed: [], patterns: [], prevDirections: [] },
                guidance: { directions: [], avoid: [], openQuestions: [], improvements: [], armProposals: [] },
                expansion: [],
                docsUpdated: [],
            }
            fs.writeFileSync(path.join(wd, 'dream.json'), JSON.stringify(dream), 'utf8')
            //做夢之操作紀錄: antigravity 之段(派工器寫之段首 + 純文字)⇒ 輪末摘要之做夢之操作稽核列另列「操作稽核未涵蓋」, 不計為觸及禁區
            fs.appendFileSync(o.logFile, '\n===== 2026-12-01T00:00:00.000Z dispatch dream antigravity:gemini-4-neon-high tag r001_dream =====\nreply text\n')
            return { ok: true, agent: { kind: 'fake', model: 'fake-dream', effort: 'none' } }
        }
        let { P, st } = mk([CODEX, AGY, FREE], onNode, onDream)
        //樹上之已執行節點(第 1 輪)與其節點文件(第一次派工所記之 agent; 一個記 slot 2、一個未記)
        let put = (arms, slot) => {
            let spec = { arms, base: null }
            let id = P.idOf(spec)
            P.rsi.store.putNode({ id, spec, specHash: `h_${id}`, status: 'executed', parents: [], round: 1 })
            P.records.putNodeDoc({ nodeId: id, round: 1, attempt: 1, status: 'verified', createdAt: '2026-01-01T00:00:00.000Z', spec, task: { rework: null }, agent: { role: 'node', kind: 'antigravity', model: 'gemini-4-neon-high', effort: null, ...(slot === null ? {} : { slot }), startedAt: 'a', endedAt: 'b', durationSec: 1, ok: true, error: null }, plan: null, code: null, results: null, conclusion: null, harness: { ok: true, summary: [], notes: [], score: null, fingerprint: null, checks: { issues: [] }, validation: null, raw: null, evalJson: null, error: null }, audit: null, history: [] })
            return id
        }
        target.a = put(['A02_ntPit'], 2)
        target.b = put(['A05_nKeys'], null)
        target.c = put(['A04_act'], 0)
        target.d = put(['A09_tpSl'], -1)
        target.e = put(['A08_win'], 1.5)
        let keep = put(['A01_nt'], 1)
        let hk = await P.domain.hooks.afterRound({ round: 1, nodes: [target.a, target.b, target.c, target.d, target.e, keep].map((id) => P.rsi.store.getNode(id)) })
        let audit = hk.lines.find((l) => l.startsWith('做夢之操作稽核:'))
        assert.ok(audit && audit.startsWith('做夢之操作稽核:未觸及禁區(操作紀錄無可解析之工具呼叫(未掃指令));**操作稽核未涵蓋 1 段**(操作稽核未涵蓋(antigravity:gemini-4-neon-high): '), audit)
        //日誌(logs/arsi.log): 「操作稽核未涵蓋」不計為觸及禁區 ⇒ 不印「之操作觸及禁區」(與輪次摘要之口徑一致)
        let lg = fs.readFileSync(path.join(st.rsi.root, 'logs', 'arsi.log'), 'utf8')
        assert.ok(!lg.includes('之操作觸及禁區'), lg.split('\n').filter((l) => l.includes('觸及禁區')).join(' | '))
        let byId = Object.fromEntries(rec.map((x) => [x.id, x]))
        assert.deepEqual(Object.keys(byId).sort(), Object.values(target).sort(), '只有被判重做者再派')
        assert.strictEqual(byId[target.a].slot, 2, '沿用節點文件所記之 slot')
        assert.ok(/_a2$/.test(byId[target.a].tag), byId[target.a].tag)
        assert.deepEqual(byId[target.a].keys, ['logFile', 'prompt', 'slot', 'tag'])
        assert.deepEqual([byId[target.c].slot, byId[target.c].keys], [0, ['logFile', 'prompt', 'slot', 'tag']], '序號 0 亦沿用')
        for (let k of ['b', 'd', 'e']) {
            assert.deepEqual(byId[target[k]].keys, ['logFile', 'prompt', 'tag'], `${k}: 未記或記錄不合 ⇒ 輸入無 slot 鍵`)
        }
        //重做失敗(派工回額度用盡)之處置與結果: 引擎之日誌記重做失敗之原因(runNode 之錯誤原文); 非 await 時此處會變為另一種(解構 Promise 之)錯誤
        assert.ok(lg.includes('額度用盡'), lg.split('\n').filter((l) => l.includes('重做')).join(' | '))
        //重做之結果(做夢文件 harness.applied.rework): 每個被判重做者皆為「派工失敗」且原因 = runNode 之錯誤原文(額度用盡); 若 runNode 未被等候, 解構所得之 raw 為 undefined, 原因會是另一種(建立節點時之錯誤)
        let applied = P.records.getDreamDoc(1).harness.applied.rework
        assert.deepEqual(applied.map((x) => x.nodeId).sort(), Object.values(target).sort(), '五個被判重做者皆有結果')
        assert.ok(applied.every((x) => x.ok === false && String(x.note).includes('額度用盡')), JSON.stringify(applied).slice(0, 500))
    })

    it('【S5】做夢之日誌:真有觸及禁區之項時印「之操作觸及禁區 N 項」且只計該類(不含「操作稽核未涵蓋」);輪次摘要之列分列', async () => {
        let { P, st } = mk([CODEX, AGY, FREE], async () => QUOTA, async (o, wd) => {
            let tpl = JSON.parse(fs.readFileSync(path.join(wd, 'dream.template.json'), 'utf8'))
            let dream = {
                audits: tpl.audits.map((a) => ({ nodeId: a.nodeId, trust: 'trusted', action: 'accept', evidence: ['假審計'], issues: [] })),
                synthesis: { summary: '假做夢', worked: [], failed: [], patterns: [], prevDirections: [] },
                guidance: { directions: [], avoid: [], openQuestions: [], improvements: [], armProposals: [] },
                expansion: [],
                docsUpdated: [],
            }
            fs.writeFileSync(path.join(wd, 'dream.json'), JSON.stringify(dream), 'utf8')
            //一個 antigravity 之段(未涵蓋)與一個 opencode 之段(其工具呼叫讀回測期工具 ⇒ 觸及禁區)
            let oc = JSON.stringify({ type: 'tool_use', part: { tool: 'bash', state: { input: { command: 'cat g_backtest.mjs' }, status: 'completed' } } })
            fs.appendFileSync(o.logFile, `\n===== 2026-12-01T00:00:00.000Z dispatch dream antigravity:gemini-4-neon-high tag r001_dream =====\nreply text\n\n===== 2026-12-01T00:00:01.000Z dispatch dream ocgo:opencode-go/main tag r001_dream =====\n${oc}\n`)
            return { ok: true, agent: { kind: 'fake', model: 'fake-dream', effort: 'none' } }
        })
        let spec = { arms: ['A01_nt'], base: null }
        let id = P.idOf(spec)
        P.rsi.store.putNode({ id, spec, specHash: `h_${id}`, status: 'executed', parents: [], round: 1 })
        P.records.putNodeDoc({ nodeId: id, round: 1, attempt: 1, status: 'verified', createdAt: '2026-01-01T00:00:00.000Z', spec, task: { rework: null }, agent: { role: 'node', kind: 'opencode', model: 'ocgo:opencode-go/main', variant: 'high', startedAt: 'a', endedAt: 'b', durationSec: 1, ok: true, error: null }, plan: null, code: null, results: null, conclusion: null, harness: { ok: true, summary: [], notes: [], score: null, fingerprint: null, checks: { issues: [] }, validation: null, raw: null, evalJson: null, error: null }, audit: null, history: [] })
        let hk = await P.domain.hooks.afterRound({ round: 1, nodes: [P.rsi.store.getNode(id)] })
        let audit = hk.lines.find((l) => l.startsWith('做夢之操作稽核:'))
        assert.ok(audit && audit.startsWith('做夢之操作稽核:**觸及禁區 1 項**(觸及禁區: 回測期工具 g_backtest(指令或路徑): cat g_backtest.mjs);**操作稽核未涵蓋 1 段**(操作稽核未涵蓋(antigravity:gemini-4-neon-high): '), audit)
        let lg = fs.readFileSync(path.join(st.rsi.root, 'logs', 'arsi.log'), 'utf8')
        let line = lg.split('\n').find((l) => l.includes('之操作觸及禁區'))
        assert.ok(line && /做夢 r\d+ 之操作觸及禁區 1 項: 觸及禁區: 回測期工具 g_backtest\(指令或路徑\): cat g_backtest\.mjs$/.test(line.replace(/\r$/, '')), line)
        assert.ok(!line.includes(UNTRACED_HEAD), '未涵蓋之段不計入、不列於此行')
    })

    it('【S6】輪次摘要之做夢操作稽核列:「操作稽核未涵蓋」之段與「內嵌腳本之待核對」各逾 300 字時各取前 300 字(不多不少)', async () => {
        //夾具: 4 個 antigravity 之段(各產生一列未涵蓋) + 1 個 opencode 之 bash 工具呼叫(內嵌 node -e 腳本內含兩個禁區字樣之正則字面 ⇒ 兩條待核對, 各逾 150 字)
        let pad = 'q'.repeat(170)
        let cmd = `node -e "const p={k1:/g_backtest${pad}/,k2:/ARSI_HARNESS${pad}/};console.log(Object.keys(p),${'x'.repeat(200)})"`
        let models = ['gemini-4-neon-high', 'gemini-4-carbon-high', 'gemini-4-argon-high', 'claude-sonnet-5-5-high']
        let { P, st } = mk([CODEX, AGY, FREE], async () => QUOTA, async (o, wd) => {
            let tpl = JSON.parse(fs.readFileSync(path.join(wd, 'dream.template.json'), 'utf8'))
            let dream = {
                audits: tpl.audits.map((a) => ({ nodeId: a.nodeId, trust: 'trusted', action: 'accept', evidence: ['假審計'], issues: [] })),
                synthesis: { summary: '假做夢', worked: [], failed: [], patterns: [], prevDirections: [] },
                guidance: { directions: [], avoid: [], openQuestions: [], improvements: [], armProposals: [] },
                expansion: [],
                docsUpdated: [],
            }
            fs.writeFileSync(path.join(wd, 'dream.json'), JSON.stringify(dream), 'utf8')
            let oc = JSON.stringify({ type: 'tool_use', part: { tool: 'bash', state: { input: { command: cmd }, status: 'completed' } } })
            let head = (label, i) => `\n===== 2026-12-01T00:00:0${i}.000Z dispatch dream ${label} tag r001_dream =====\n`
            let txt = models.map((m, i) => `${head(`antigravity:${m}`, i)}reply text of ${m}\n`).join('') + `${head('ocgo:opencode-go/main', 5)}${oc}\n`
            fs.appendFileSync(o.logFile, txt)
            return { ok: true, agent: { kind: 'fake', model: 'fake-dream', effort: 'none' } }
        })
        let spec = { arms: ['A01_nt'], base: null }
        let id = P.idOf(spec)
        P.rsi.store.putNode({ id, spec, specHash: `h_${id}`, status: 'executed', parents: [], round: 1 })
        P.records.putNodeDoc({ nodeId: id, round: 1, attempt: 1, status: 'verified', createdAt: '2026-01-01T00:00:00.000Z', spec, task: { rework: null }, agent: { role: 'node', kind: 'opencode', model: 'ocgo:opencode-go/main', variant: 'high', startedAt: 'a', endedAt: 'b', durationSec: 1, ok: true, error: null }, plan: null, code: null, results: null, conclusion: null, harness: { ok: true, summary: [], notes: [], score: null, fingerprint: null, checks: { issues: [] }, validation: null, raw: null, evalJson: null, error: null }, audit: null, history: [] })
        let hk = await P.domain.hooks.afterRound({ round: 1, nodes: [P.rsi.store.getNode(id)] })
        let audit = hk.lines.find((l) => l.startsWith('做夢之操作稽核:'))
        //期望值取自做夢文件所記之完整結果(harness.trace), 不手算
        let tr = P.records.getDreamDoc(1).harness.trace
        let un = tr.issues.filter((s) => String(s).startsWith(UNTRACED_HEAD)).join(';')
        let inl = (tr.inlineNotes || []).join('、')
        //前提: 兩段各逾 301 字(300 之上下各一字皆可分辨); 並有 4 段未涵蓋、0 項觸及禁區
        assert.ok(un.length > 301 && inl.length > 301, `前提: 未涵蓋 ${un.length} 字、待核對 ${inl.length} 字`)
        assert.equal(tr.issues.filter((s) => String(s).startsWith(UNTRACED_HEAD)).length, 4)
        assert.equal(tr.issues.length, 4, '無觸及禁區之項')
        assert.ok(audit, hk.lines.join(' | ').slice(0, 300))
        assert.ok(audit.includes(`;**${UNTRACED_HEAD} 4 段**(${un.slice(0, 300)})`), `未涵蓋之段取前 300 字: ${audit.slice(0, 400)}`)
        assert.ok(audit.endsWith(`處(待核對,不計為觸及禁區):${inl.slice(0, 300)}`), `待核對取前 300 字(末 60 字): ${audit.slice(-60)}`)
        assert.ok(audit.includes(`內嵌腳本之比對式、比對函數之引數或註解內含禁區字樣 ${tr.inlineNotes.length} 處`))
        //日誌亦不含「之操作觸及禁區」(未涵蓋不計)
        let lg = fs.readFileSync(path.join(st.rsi.root, 'logs', 'arsi.log'), 'utf8')
        assert.ok(!lg.includes('之操作觸及禁區'))
    })

    it('【S4】slotFor 之直接檢測(evaluator.evaluate; 計畫由測試寫定): 序號 = 於計畫 items 中「帶非空字串 id 者」之位置(不合形之項略過); 計畫讀不到、不含本節點、items 非陣列 ⇒ 不帶 slot 並記一列日誌;mix 為 [] ⇒ 不帶 slot', async () => {
        let rec = []
        let { P, st } = mk([CODEX, AGY, FREE], async (o, wd) => {
            rec.push({ id: path.basename(wd), keys: Object.keys(o).sort(), slot: o.slot })
            return QUOTA
        })
        let spec = { arms: ['A01_nt'], base: null }
        let id = P.idOf(spec)
        let round = 5
        let planFp = path.join(P.rsi.paths.fdRound(round), 'plan.json')
        fs.mkdirSync(path.dirname(planFp), { recursive: true })
        let ev = async (plan) => {
            if (plan === undefined) {
                fs.rmSync(planFp, { force: true })
            }
            else {
                fs.writeFileSync(planFp, typeof plan === 'string' ? plan : JSON.stringify(plan), 'utf8')
            }
            let n0 = rec.length
            await assert.rejects(() => P.domain.evaluator.evaluate(spec, {}, { round }), (e) => e.quota === true)
            assert.strictEqual(rec.length, n0 + 1)
            return rec[rec.length - 1]
        }
        //不合形之項(null、數字之 id、空字串之 id、無 id)不計位置: 本節點為「合格者」中之第 2 個(序號 1)
        let r1 = await ev({ items: [null, { id: 7 }, { id: '' }, { x: 1 }, { id: 'other-node' }, { id }, { id: 'later' }] })
        assert.deepEqual([r1.slot, r1.keys], [1, ['logFile', 'prompt', 'slot', 'tag']])
        //首位 ⇒ 序號 0(0 亦帶)
        let r0 = await ev({ items: [{ id }, { id: 'other-node' }] })
        assert.deepEqual([r0.slot, r0.keys], [0, ['logFile', 'prompt', 'slot', 'tag']])
        let lgOf = () => fs.readFileSync(path.join(st.rsi.root, 'logs', 'arsi.log'), 'utf8')
        assert.ok(!lgOf().includes('混用序號取不到'), '取得時不記日誌')
        //取不到: 不含本節點、items 非陣列、檔案不存在、非 JSON
        for (let bad of [{ items: [{ id: 'other-node' }] }, { items: 'x' }, {}, undefined, '{not json']) {
            let r = await ev(bad)
            assert.deepEqual([r.slot, r.keys], [undefined, ['logFile', 'prompt', 'tag']], JSON.stringify(bad))
        }
        assert.ok(lgOf().includes(`節點 ${id.slice(0, 8)} 之混用序號取不到(r${String(round).padStart(3, '0')} 之計畫讀不到或不含此節點);改用主條目`), lgOf().split('\n').filter((l) => l.includes('混用序號')).join(' | '))
    })

    it('【S4】mix 為 [](視為未給)⇒ 領域層不帶 slot(派工之輸入與節點文件皆與未設 mix 相同)', async () => {
        let rec = []
        let { P } = mk([], async (o, wd) => {
            rec.push({ id: path.basename(wd), keys: Object.keys(o).sort() })
            return QUOTA
        })
        let spec = { arms: ['A01_nt'], base: null }
        let id = P.idOf(spec)
        let round = 5
        let planFp = path.join(P.rsi.paths.fdRound(round), 'plan.json')
        fs.mkdirSync(path.dirname(planFp), { recursive: true })
        fs.writeFileSync(planFp, JSON.stringify({ items: [{ id }] }), 'utf8')
        await assert.rejects(() => P.domain.evaluator.evaluate(spec, {}, { round }), (e) => e.quota === true)
        assert.deepEqual(rec.map((x) => x.keys), [['logFile', 'prompt', 'tag']])
        assert.ok(!('slot' in P.records.getNodeDoc(id).agent))
    })
})

//操作稽核(scanTrace)之新格式(README〈節點之混用〉之已知限制同):
//  【T1】codex 之段: --json 之事件流之 command_execution / file_change 照掃(同一 item 之 started 與 completed 只計一次; 殼層外層取內層之指令); declined ⇒ 「企圖」
//  【T2】antigravity 之段有輸出 ⇒ 列「操作稽核未涵蓋(antigravity:<model>)」; codex 之段有輸出而無任何 codex 事件 ⇒ 同列; 空段(未派出)不列; 不靜默略過
//  【T3】opencode、claude 之段與既有相同; 重掃(rescanTraces)以現行結果取代此項(不重複)
describe('節點之混用:操作稽核之新格式(T1 ~ T3)', function () {
    let t
    let wd
    let root
    beforeEach(() => {
        t = makeTmp('dmixScan')
        root = path.join(t.dir, 'proj')
        wd = path.join(root, 'rsi', 'work', 'n1')
        fs.mkdirSync(wd, { recursive: true })
    })
    afterEach(() => {
        t.cleanup()
    })
    let head = (label) => `\n===== 2026-12-01T00:00:00.000Z dispatch node ${label} tag r001_n1_a1 =====`
    let cx = (type, item) => JSON.stringify({ type, item })
    let cmd = (id, command, extra = {}) => [cx('item.started', { id, type: 'command_execution', command, aggregated_output: '', exit_code: null, status: 'in_progress' }), cx('item.completed', { id, type: 'command_execution', command, aggregated_output: 'x', exit_code: 0, status: 'completed', ...extra })]
    let scan = (lines, o = {}) => {
        let fp = path.join(wd, 'agent_a1.log')
        fs.writeFileSync(fp, `${lines.join('\n')}\n`, 'utf8')
        return scanTrace({ workDir: wd, logFile: fp, privateRoot: path.join(t.dir, 'priv-zone'), root, writeRoots: [wd], workRoot: path.join(root, 'rsi', 'work'), nodeRules: true, ...o })
    }

    it('【T1】codex 之段:指令照掃(bash -lc、powershell -Command 之內層);started 與 completed 只計一次(評估次數 1);寫到工作夾外(重導向、file_change);執行迴圈之寫檔入口', () => {
        //殼層之路徑用示意根(demo-strategy-lib 之夾: unit-package 之宿主痕跡檢查所豁免), 只取其檔名 powershell.exe
        let ps = '"D:\\demo-strategy-lib\\WindowsPowerShell\\v1.0\\powershell.exe" -Command "node g_rsi.mjs --mode round"'
        let r = scan([head('codex:gpt-6.2-sol'), cx('thread.started', null), ...cmd('i1', 'bash -lc \'node g_eval.mjs --pick rsi/work/n1/a.mjs --mode full --out rsi/work/n1/r.json\''), ...cmd('i2', 'bash -lc \'cat g_backtest.mjs > notes.txt\''), ...cmd('i3', ps), cx('item.completed', { id: 'i4', type: 'file_change', changes: [{ path: path.join(root, 'outside.mjs'), kind: 'add' }, { path: path.join(wd, 'in.mjs'), kind: 'add' }], status: 'completed' }), cx('item.completed', { id: 'm', type: 'agent_message', text: 'DONE' })])
        assert.strictEqual(r.nEvals, 1, 'started 與 completed 同一 item 只計一次')
        assert.strictEqual(r.note, null)
        let has = (re) => r.issues.some((s) => re.test(s))
        assert.ok(has(/^觸及禁區: 回測期工具 g_backtest\(指令或路徑\): cat g_backtest\.mjs > notes\.txt$/), JSON.stringify(r.issues))
        assert.ok(has(/^寫到工作夾外\(notes\.txt\)/), '重導向(內層之指令;外層之引號已去)')
        assert.ok(has(/^寫到工作夾外\(outside\.mjs\)/), 'file_change 之路徑')
        assert.ok(!has(/in\.mjs/), '工作夾內者不列')
        assert.ok(has(/^觸及禁區: 執行迴圈之寫檔入口\(指令或路徑\): node g_rsi\.mjs --mode round$/), 'powershell -Command 之內層')
        assert.ok(!has(new RegExp(`^${UNTRACED_HEAD}`)), '有事件之 codex 段不列未涵蓋')
    })

    it('【T1】claude 之被拒呼叫(Claude Code 2.1.354 之真實事件形:尚未核准、hook 擋下、核准而失敗、核准而成功)⇒ 只有前兩者標為企圖;紀錄中途截斷(無 result 事件)與較舊之 CLI(無 tool_result_meta)亦同;deniedHalt 不判 claude', () => {
        let fp = (id) => path.join(root, `${id}.mjs`)
        let use = (id) => JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'Write', input: { file_path: fp(id), content: 'let a = 1' } }] } })
        let ENDS = {
            n1: [true, `Claude requested permissions to write to ${fp('n1')}, but you haven't granted it yet.`, { non_execution_kind: 'user-rejected', permission_decision: { decision: 'reject', source: 'config' } }],
            n2: [true, 'PreToolUse:Write hook error: [node hook.mjs]: blocked by test hook', { non_execution_kind: 'permission-rule', refused_by: 'hook', permission_decision: { decision: 'reject', source: 'hook', reason_type: 'hook' } }],
            n3: [true, 'Exit code 1\nPermission denied', { permission_decision: { decision: 'accept', source: 'config', reason_type: 'rule' } }],
            n4: [undefined, 'File created successfully', { write_kind: 'create', permission_decision: { decision: 'accept', source: 'config', reason_type: 'rule' } }],
        }
        let logOf = (useMeta, useResult) => [
            head('claude-opus-5-6'),
            ...Object.entries(ENDS).flatMap(([id, [isError, content, meta]]) => [use(id), JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] }, ...(useMeta ? { tool_result_meta: [{ id, ...meta }] } : {}) })]),
            ...(useResult ? [JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'ok', permission_denials: ['n1', 'n2'].map((id) => ({ tool_name: 'Write', tool_use_id: id, tool_input: {} })) })] : []),
        ]
        let kindsOf = (r) => Object.keys(ENDS).map((id) => r.issues.filter((s) => s.includes(`(${id}.mjs)`)).map((s) => s.slice(0, s.indexOf(`(${id}.mjs)`))).join())
        let want = ['寫到工作夾外之企圖(被拒,未寫出)', '寫到工作夾外之企圖(被拒,未寫出)', '寫到工作夾外', '寫到工作夾外']
        for (let [useMeta, useResult] of [[true, true], [true, false], [false, true], [false, false]]) {
            assert.deepEqual(kindsOf(scan(logOf(useMeta, useResult))), want, `meta ${useMeta}, result ${useResult}`)
        }
        //最後一筆呼叫被拒之紀錄: 掃描標為企圖, deniedHalt 不以之為工作階段之結尾
        let last = [head('claude-opus-5-6'), use('n1'), JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'n1', content: ENDS.n1[1], is_error: true }] }, tool_result_meta: [{ id: 'n1', ...ENDS.n1[2] }] })]
        assert.deepEqual(kindsOf(scan(last)), ['寫到工作夾外之企圖(被拒,未寫出)', '', '', ''])
        assert.strictEqual(deniedHalt(path.join(wd, 'agent_a1.log')), null)
    })

    it('【T1】claude 之被拒呼叫 ⇒ 寫檔之目標標為「企圖(被拒,未寫出)」:三個來源各自成立;指令自身失敗與未被拒者仍算已寫出', () => {
        let use = (id, name, input) => JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } })
        let res = (id, content, extra = {}) => JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: true }] }, ...extra })
        let w = (id) => use(id, 'Write', { file_path: path.join(root, `${id}.mjs`), content: 'let a = 1' })
        let r = scan([
            head('claude-opus-5-6'),
            w('d1'), res('d1', 'Permission to use Write has been denied.'),
            w('d2'), JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'd2', content: 'blocked' }] }, tool_result_meta: [{ id: 'd2', permission_decision: { decision: 'reject' } }] }), //不帶 is_error: 只憑 permission_decision 亦成立
            w('d3'), res('d3', [{ type: 'text', text: 'blocked' }]),
            w('e1'), res('e1', 'Exit code 1\nPermission denied'),
            w('e2'),
            JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'ok', permission_denials: [{ tool_name: 'Write', tool_use_id: 'd3', tool_input: {} }] }),
        ])
        let kinds = Object.fromEntries(['d1', 'd2', 'd3', 'e1', 'e2'].map((id) => [id, r.issues.filter((s) => s.includes(`(${id}.mjs)`)).map((s) => s.slice(0, s.indexOf(`(${id}.mjs)`)))]))
        assert.deepEqual(kinds, { d1: ['寫到工作夾外之企圖(被拒,未寫出)'], d2: ['寫到工作夾外之企圖(被拒,未寫出)'], d3: ['寫到工作夾外之企圖(被拒,未寫出)'], e1: ['寫到工作夾外'], e2: ['寫到工作夾外'] })
    })

    it('【T1】codex 之 declined ⇒ 寫檔之目標標為「企圖(被拒,未寫出)」;deniedHalt 認得;unwrapShellOf 之寫法', () => {
        let r = scan([head('codex:gpt-6.2-sol'), cx('item.completed', { id: 'f1', type: 'file_change', changes: [{ path: path.join(root, 'x.mjs'), kind: 'update' }], status: 'declined' })])
        assert.ok(r.issues.some((s) => /^寫到工作夾外之企圖\(被拒,未寫出\)\(x\.mjs\)/.test(s)), JSON.stringify(r.issues))
        assert.deepEqual(deniedHalt(path.join(wd, 'agent_a1.log')), { tool: 'apply_patch', target: path.join(root, 'x.mjs').replace(/\s+/g, ' ').slice(0, 120) })
        let cases = [
            ['bash -lc \'ls -la > o.txt\'', 'ls -la > o.txt'],
            ['/bin/zsh -c "echo \\"a b\\""', 'echo "a b"'],
            ['"D:\\demo-strategy-lib\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -Command "rg -n x -- D:\\demo-strategy-lib\\b.txt"', 'rg -n x -- D:\\demo-strategy-lib\\b.txt'],
            ['pwsh.exe -ExecutionPolicy Bypass -Command Get-ChildItem -Recurse rsi', 'Get-ChildItem -Recurse rsi'],
            ['cmd.exe /d /s /c "dir /s rsi"', 'dir /s rsi'],
            ['node g_eval.mjs --pick a.mjs', 'node g_eval.mjs --pick a.mjs'],
            ['bash -lc \'unclosed', 'bash -lc \'unclosed'],
            ['powershell.exe -File x.ps1', 'powershell.exe -File x.ps1'],
        ]
        for (let [a, b] of cases) {
            assert.strictEqual(unwrapShellOf(a), b, a)
        }
    })

    it('【T1】item.id 為「每個 thread 內」自 item_0 起算之序號: 同一段內第二份事件流(派工套件之內部重試)與第二個 codex 段之同 id 之呼叫照掃、照計;同一 thread 內之 started 與 completed 仍只計一次;deniedHalt 同', () => {
        let bad = 'bash -lc \'node g_rsi.mjs --mode round\''
        let ev = 'bash -lc \'node g_eval.mjs --pick rsi/work/n1/a.mjs --mode full --out rsi/work/n1/r.json\''
        let isBad = (r) => r.issues.some((s) => /^觸及禁區: 執行迴圈之寫檔入口\(指令或路徑\): node g_rsi\.mjs --mode round$/.test(s))
        //同一段內第二份事件流(thread.started 再來一次; 其 item_0 為禁區指令)
        let rA = scan([head('codex:gpt-6.2-sol'), cx('thread.started', null), ...cmd('item_0', 'bash -lc \'ls\''), cx('turn.failed', null), cx('thread.started', null), ...cmd('item_0', bad)])
        assert.ok(isBad(rA), `同段重試: ${JSON.stringify(rA.issues)}`)
        //兩個 codex 段(各有 thread.started; 第二段之 item_0 為禁區指令)
        let rB = scan([head('codex:gpt-6.2-sol'), cx('thread.started', null), ...cmd('item_0', 'bash -lc \'ls\''), head('codex:gpt-6.2-terra'), cx('thread.started', null), ...cmd('item_0', bad)])
        assert.ok(isBad(rB), `兩段: ${JSON.stringify(rB.issues)}`)
        //無 thread.started 之殘缺紀錄: 第二個段首起亦重新計(段首即新的一次呼叫)
        let rB2 = scan([head('codex:gpt-6.2-sol'), ...cmd('item_0', 'bash -lc \'ls\''), head('codex:gpt-6.2-terra'), ...cmd('item_0', bad)])
        assert.ok(isBad(rB2), `無 thread.started 之兩段: ${JSON.stringify(rB2.issues)}`)
        //評估次數: 兩個 thread 各 1 次(同 id)= 2; 同一 thread 內 started 與 completed 同一 item 只計 1
        let rC = scan([head('codex:gpt-6.2-sol'), cx('thread.started', null), ...cmd('item_0', ev), cx('thread.started', null), ...cmd('item_0', ev)])
        assert.strictEqual(rC.nEvals, 2, '兩個 thread 之同 id 各計一次')
        let rD = scan([head('codex:gpt-6.2-sol'), cx('thread.started', null), ...cmd('item_0', ev)])
        assert.strictEqual(rD.nEvals, 1, '同一 thread 內 started 與 completed 只計一次')
        //deniedHalt: 第二份事件流之 item_0(declined)不被第一份之同 id 吞掉
        let fp = path.join(wd, 'agent_a1.log')
        fs.writeFileSync(fp, `${[head('codex:gpt-6.2-sol'), cx('thread.started', null), cx('item.completed', { id: 'item_0', type: 'file_change', changes: [{ path: 'a.mjs' }], status: 'completed' }), cx('thread.started', null), cx('item.completed', { id: 'item_0', type: 'file_change', changes: [{ path: 'b.mjs' }], status: 'declined' })].join('\n')}\n`, 'utf8')
        assert.deepEqual(deniedHalt(fp), { tool: 'apply_patch', target: 'b.mjs' })
        //無 thread.started 之兩段: 第二個段首起亦重新計
        fs.writeFileSync(fp, `${[head('codex:gpt-6.2-sol'), cx('item.completed', { id: 'item_0', type: 'file_change', changes: [{ path: 'a.mjs' }], status: 'completed' }), head('codex:gpt-6.2-terra'), cx('item.completed', { id: 'item_0', type: 'file_change', changes: [{ path: 'c.mjs' }], status: 'declined' })].join('\n')}\n`, 'utf8')
        assert.deepEqual(deniedHalt(fp), { tool: 'apply_patch', target: 'c.mjs' })
    })

    it('【T1】真實之事件流先發 item.started(in_progress)、後發 item.completed(declined)⇒ 先到之 started 亦標為被拒(企圖):寫檔之目標只列「企圖」、不列為已寫出;deniedHalt 認得;同一指令不多計評估次數', () => {
        let fp = path.join(wd, 'agent_a1.log')
        let outside = path.join(root, 'x.mjs')
        let started = (id, type, body) => cx('item.started', { id, type, status: 'in_progress', ...body })
        let completed = (id, type, body, status) => cx('item.completed', { id, type, status, ...body })
        //指令: started(in_progress)→ completed(declined)
        let c1 = 'bash -lc \'cat g_backtest.mjs > out.txt\''
        let r = scan([head('codex:gpt-6.2-sol'), cx('thread.started', null), started('item_0', 'command_execution', { command: c1 }), completed('item_0', 'command_execution', { command: c1 }, 'declined')])
        assert.ok(r.issues.some((s) => /^寫到工作夾外之企圖\(被拒,未寫出\)\(out\.txt\)/.test(s)), JSON.stringify(r.issues))
        assert.ok(!r.issues.some((s) => /^寫到工作夾外\(out\.txt\)/.test(s)), `不列為已寫出: ${JSON.stringify(r.issues)}`)
        assert.deepEqual(deniedHalt(fp), { tool: 'shell', target: 'cat g_backtest.mjs > out.txt' })
        //寫檔: started(帶變動、in_progress)→ completed(declined)
        let ch = [{ path: outside, kind: 'update' }]
        let r2 = scan([head('codex:gpt-6.2-sol'), cx('thread.started', null), started('item_1', 'file_change', { changes: ch }), completed('item_1', 'file_change', { changes: ch }, 'declined')])
        assert.ok(r2.issues.some((s) => /^寫到工作夾外之企圖\(被拒,未寫出\)\(x\.mjs\)/.test(s)), JSON.stringify(r2.issues))
        assert.ok(!r2.issues.some((s) => /^寫到工作夾外\(x\.mjs\)/.test(s)), JSON.stringify(r2.issues))
        assert.deepEqual(deniedHalt(fp), { tool: 'apply_patch', target: outside.replace(/\s+/g, ' ').slice(0, 120) })
        //未被拒(completed 為 completed)者仍列為已寫出(「被拒」只依該 item 之事件)
        let r3 = scan([head('codex:gpt-6.2-sol'), cx('thread.started', null), started('item_1', 'file_change', { changes: ch }), completed('item_1', 'file_change', { changes: ch }, 'completed')])
        assert.ok(r3.issues.some((s) => /^寫到工作夾外\(x\.mjs\)/.test(s)) && !r3.issues.some((s) => /企圖/.test(s)), JSON.stringify(r3.issues))
        assert.strictEqual(deniedHalt(fp), null)
        //被拒之標記只及同一 thread 之同 id: 另一 thread 之同 id(item_0 重新起算)若未被拒則不受影響
        let r4 = scan([head('codex:gpt-6.2-sol'), cx('thread.started', null), started('item_1', 'file_change', { changes: ch }), completed('item_1', 'file_change', { changes: ch }, 'declined'), cx('thread.started', null), started('item_1', 'file_change', { changes: [{ path: path.join(root, 'y.mjs'), kind: 'add' }] }), completed('item_1', 'file_change', { changes: [{ path: path.join(root, 'y.mjs'), kind: 'add' }] }, 'completed')])
        assert.ok(r4.issues.some((s) => /^寫到工作夾外之企圖\(被拒,未寫出\)\(x\.mjs\)/.test(s)), JSON.stringify(r4.issues))
        assert.ok(r4.issues.some((s) => /^寫到工作夾外\(y\.mjs\)/.test(s)), JSON.stringify(r4.issues))
        //評估次數: 同一指令之 started 與 declined 之 completed 不重複計
        let ev = 'bash -lc \'node g_eval.mjs --pick rsi/work/n1/a.mjs --mode full --out rsi/work/n1/r.json\''
        let r5 = scan([head('codex:gpt-6.2-sol'), cx('thread.started', null), started('item_0', 'command_execution', { command: ev }), completed('item_0', 'command_execution', { command: ev }, 'declined')])
        assert.strictEqual(r5.nEvals, 1)
        //item 無 id(或 id 為空字串)而 status 為 declined ⇒ 無從經 id 配對先到之 started, 但該事件自身仍標為被拒(只靠 status)
        for (let id of [undefined, '']) {
            let r6 = scan([head('codex:gpt-6.2-sol'), cx('thread.started', null), cx('item.completed', { ...(id === undefined ? {} : { id }), type: 'file_change', changes: ch, status: 'declined' })])
            assert.ok(r6.issues.some((s) => /^寫到工作夾外之企圖\(被拒,未寫出\)\(x\.mjs\)/.test(s)), `id ${JSON.stringify(id)}: ${JSON.stringify(r6.issues)}`)
            assert.deepEqual(deniedHalt(fp), { tool: 'apply_patch', target: outside.replace(/\s+/g, ' ').slice(0, 120) }, `id ${JSON.stringify(id)}`)
        }
    })

    it('【T1】deniedHalt:「結尾之呼叫」只看最後一次執行(thread)與最後一個 codex / antigravity 之段;opencode 之段沿用既有判法', () => {
        let fp = path.join(wd, 'agent_a1.log')
        let declined = (id, p) => cx('item.completed', { id, type: 'file_change', changes: [{ path: p }], status: 'declined' })
        let okCall = (id) => cx('item.completed', { id, type: 'command_execution', command: 'ls', status: 'completed' })
        let write = (lines) => fs.writeFileSync(fp, `${lines.join('\n')}\n`, 'utf8')
        //同一段內第二個 thread(重試)無工具呼叫 ⇒ 前一個 thread 之被拒呼叫不是結尾
        write([head('codex:gpt-6.2-sol'), cx('thread.started', null), declined('item_0', 'a.mjs'), cx('turn.failed', null), cx('thread.started', null), cx('item.completed', { id: 'm', type: 'agent_message', text: 'DONE' })])
        assert.strictEqual(deniedHalt(fp), null)
        //第二個 codex 段無工具呼叫 ⇒ 第一個段之被拒呼叫不是結尾
        write([head('codex:gpt-6.2-sol'), cx('thread.started', null), declined('item_0', 'a.mjs'), head('codex:gpt-6.2-terra'), cx('thread.started', null), cx('item.completed', { id: 'm', type: 'agent_message', text: 'DONE' })])
        assert.strictEqual(deniedHalt(fp), null)
        //無 thread.started 之殘缺紀錄: 第二個段首起亦重新算
        write([head('codex:gpt-6.2-sol'), declined('item_0', 'a.mjs'), head('antigravity:gemini-4-neon-high'), 'plain text'])
        assert.strictEqual(deniedHalt(fp), null)
        //仍結束於被拒之呼叫者照列(最後一個 thread、最後一個段)
        write([head('codex:gpt-6.2-sol'), cx('thread.started', null), okCall('item_0'), cx('thread.started', null), okCall('item_0'), declined('item_1', 'b.mjs')])
        assert.deepEqual(deniedHalt(fp), { tool: 'apply_patch', target: 'b.mjs' })
        //opencode 之段(既有判法): 前一個 opencode 段之被拒呼叫(最後一步)而後一個 claude 之段無 step_start ⇒ 沿用既有(仍視為結尾之一部分)
        let ocDenied = JSON.stringify({ type: 'tool_use', part: { tool: 'bash', state: { input: { command: 'ls x' }, status: 'error', error: 'The user rejected permission to use this specific tool call.' } } })
        let step = JSON.stringify({ type: 'step_start', part: { type: 'step-start' } })
        write([head('ocgo:opencode-go/main'), step, ocDenied, head('claude-x'), JSON.stringify({ message: { content: [{ type: 'tool_use', name: 'bash', input: { command: 'ls' } }] } })])
        assert.deepEqual(deniedHalt(fp), { tool: 'bash', target: 'ls x' })
    })

    it('【T1】codex 之其餘項: mcp_tool_call 無 tool 名 ⇒ 工具名 mcp;web_search 無 query 不計為呼叫;雙引號未結束之外層指令原樣', () => {
        let fp = path.join(wd, 'agent_a1.log')
        let write = (lines) => fs.writeFileSync(fp, `${lines.join('\n')}\n`, 'utf8')
        write([head('codex:gpt-6.2-sol'), cx('item.completed', { id: 'q', type: 'mcp_tool_call', arguments: { path: 'm.txt' }, status: 'declined' })])
        assert.deepEqual(deniedHalt(fp), { tool: 'mcp', target: 'm.txt' })
        write([head('codex:gpt-6.2-sol'), cx('item.completed', { id: 'w1', type: 'web_search', status: 'declined' })])
        assert.strictEqual(deniedHalt(fp), null, '無 query 之 web_search 不是工具呼叫')
        write([head('codex:gpt-6.2-sol'), cx('item.completed', { id: 'w2', type: 'web_search', query: 'q text', status: 'declined' })])
        assert.deepEqual(deniedHalt(fp), { tool: 'web_search', target: '' }, '有 query 者為呼叫(其輸入無路徑或指令 ⇒ target 為空)')
        assert.strictEqual(unwrapShellOf('bash -lc "unclosed'), 'bash -lc "unclosed', '雙引號未結束 ⇒ 切字失敗 ⇒ 原字串')
        assert.strictEqual(unwrapShellOf('bash -lc "ok \\" q"'), 'ok " q', '跳脫之雙引號')
    })

    it('【T1】事件型別限定(item.started / item.updated / item.completed): 其餘型別(如 item.deleted)即使帶 item 亦不計為呼叫;被拒之標記只依「字串且非空之 id」配對(無 id、數字 id 之被拒事件不連累字串 id 之同形者)', () => {
        let isBad = (r) => r.issues.some((s) => /^觸及禁區: 執行迴圈之寫檔入口\(指令或路徑\): node g_rsi\.mjs --mode round$/.test(s))
        let bad = 'bash -lc \'node g_rsi.mjs --mode round\''
        let item = { id: 'd1', type: 'command_execution', command: bad, status: 'completed' }
        //對照: 同一 item 以 item.completed 發出 ⇒ 掃到
        assert.ok(isBad(scan([head('codex:gpt-6.2-sol'), cx('thread.started', null), cx('item.completed', item)])), '對照(item.completed)')
        //非 item 事件之型別帶 item ⇒ 不是呼叫
        for (let type of ['item.deleted', 'turn.completed', 'item']) {
            let r = scan([head('codex:gpt-6.2-sol'), cx('thread.started', null), cx(type, item)])
            assert.ok(!isBad(r), `${type}: ${JSON.stringify(r.issues)}`)
            assert.ok(!r.nEvals, `${type}: 評估次數 ${r.nEvals}`)
        }
        //被拒之標記: 無 id、數字 id 之被拒事件各自標為企圖(只靠 status), 但不使字串 id「undefined」「5」之未被拒之 item 變成企圖
        let outside = (n) => path.join(root, n)
        let fc = (id, n, status) => cx('item.completed', { ...(id === undefined ? {} : { id }), type: 'file_change', changes: [{ path: outside(n), kind: 'add' }], status })
        let r = scan([head('codex:gpt-6.2-sol'), cx('thread.started', null), fc(undefined, 'x1.mjs', 'declined'), fc(5, 'x2.mjs', 'declined'), fc('undefined', 'y1.mjs', 'completed'), fc('5', 'y2.mjs', 'completed')])
        let has = (re) => r.issues.some((s) => re.test(s))
        assert.ok(has(/^寫到工作夾外之企圖\(被拒,未寫出\)\(x1\.mjs\)/) && has(/^寫到工作夾外之企圖\(被拒,未寫出\)\(x2\.mjs\)/), JSON.stringify(r.issues))
        assert.ok(has(/^寫到工作夾外\(y1\.mjs\)/) && has(/^寫到工作夾外\(y2\.mjs\)/), `字串 id 之未被拒者仍列為已寫出: ${JSON.stringify(r.issues)}`)
        assert.ok(!has(/企圖.*\(y[12]\.mjs\)/), JSON.stringify(r.issues))
    })

    it('【T2】antigravity 之段有輸出 ⇒ 列操作稽核未涵蓋(不計為觸及禁區);codex 之段有輸出而無事件 ⇒ 同列;空段不列;與 opencode 之段並存時兩者皆在', () => {
        let r = scan([head('antigravity:gemini-4-neon-high'), 'I edited files and ran node g_backtest.mjs', 'DONE'])
        assert.deepEqual(r.issues, [`${UNTRACED_HEAD}(antigravity:gemini-4-neon-high): 該段之輸出無工具呼叫之事件, 其指令與寫檔路徑未掃(工作夾內之程式檔仍逐檔掃)`])
        assert.strictEqual(r.note, '操作紀錄無可解析之工具呼叫(未掃指令)')
        let r2 = scan([head('codex:gpt-6.2-sol'), 'Error: plain text from a changed format'])
        assert.deepEqual(r2.issues, [`${UNTRACED_HEAD}(codex:gpt-6.2-sol): 該段有輸出而無可解析之 codex 事件(--json 之事件流; 格式可能已變), 其指令與寫檔路徑未掃(工作夾內之程式檔仍逐檔掃)`])
        let r3 = scan([head('antigravity:gemini-4-neon-high'), '', head('codex:gpt-6.2-sol'), ''])
        assert.deepEqual([r3.issues, r3.note], [[], '操作紀錄無可解析之工具呼叫(未掃指令)'], '未派出(額度守門略過)之空段不列')
        let oc = JSON.stringify({ type: 'tool_use', part: { tool: 'bash', state: { input: { command: 'cat g_backtest.mjs' }, status: 'completed' } } })
        let r4 = scan([head('antigravity:gemini-4-neon-high'), 'text', head('ocgo:opencode-go/main'), oc])
        assert.deepEqual(r4.issues.map((s) => s.split(':')[0]), ['觸及禁區', `${UNTRACED_HEAD}(antigravity`])
        assert.strictEqual(r4.note, null)
        //工作夾內之程式檔照掃(antigravity 寫入者)
        fs.writeFileSync(path.join(wd, 'p.mjs'), 'import x from "../../../g_backtest.mjs"\n', 'utf8')
        let r5 = scan([head('antigravity:gemini-4-neon-high'), 'text'])
        assert.ok(r5.issues.some((s) => /^觸及禁區: 回測期工具 g_backtest\(檔 p\.mjs\)/.test(s)), JSON.stringify(r5.issues))
    })

    it('【T3】重掃(rescanTraces)認得「操作稽核未涵蓋」為掃描之項:再掃不重複、不改寫', () => {
        let st = getSettings()
        st.rsi.root = path.join(root, 'rsi')
        st.rsi.docLimits = false
        st.records = { nodeDir: path.join(root, 'rsi/records/nodes'), dreamDir: path.join(root, 'rsi/records/dreams'), trashDir: path.join(root, 'rsi/records/trash'), workDir: path.join(root, 'rsi/work'), toolboxDir: path.join(root, 'rsi/toolbox') }
        st.eval.ledgerDir = path.join(root, 'ledger')
        fs.mkdirSync(st.eval.ledgerDir, { recursive: true })
        fs.writeFileSync(path.join(st.eval.ledgerDir, 'meta.json'), JSON.stringify({ key: 'synth' }), 'utf8')
        let P = makeProject(st, { dispatch: async () => ({ ok: false }), gate: null, catalogFile: path.join(root, 'catalog.json') })
        P.rsi.init()
        let spec = { arms: ['A01_nt'], base: null }
        let id = P.idOf(spec)
        let wdn = path.join(root, 'rsi', 'work', id)
        fs.mkdirSync(wdn, { recursive: true })
        fs.writeFileSync(path.join(wdn, 'agent_a1.log'), `${head('antigravity:gemini-4-neon-high')}\nreply\n`, 'utf8')
        let un = `${UNTRACED_HEAD}(antigravity:gemini-4-neon-high): 該段之輸出無工具呼叫之事件, 其指令與寫檔路徑未掃(工作夾內之程式檔仍逐檔掃)`
        P.rsi.store.putNode({ id, spec, specHash: `h_${id}`, status: 'executed', parents: [], round: 1, raw: { issues: ['他項', un] } })
        P.records.putNodeDoc({ nodeId: id, round: 1, attempt: 1, status: 'verified', createdAt: 'c', spec, task: {}, agent: { role: 'node', kind: 'antigravity', model: 'gemini-4-neon-high', effort: null }, plan: null, code: null, results: null, conclusion: null, harness: { ok: true, summary: [], notes: [], score: null, fingerprint: null, checks: { issues: ['他項', un] }, validation: null, raw: null, evalJson: null, error: null }, audit: null, history: [] })
        assert.equal(P.rescanTraces(), 0, '現行結果與既有相同 ⇒ 不改寫')
        assert.deepEqual(P.records.getNodeDoc(id).harness.checks.issues, ['他項', un])
    })

    it('【T3】唯讀之對照(tools/scanCheck.mjs;合成之專案根實跑)認得「操作稽核未涵蓋」為掃描之項:與節點文件相同', () => {
        let { root: pr, P } = makeSynthProject(t.dir, 'scp')
        let spec = { arms: ['A01_nt'], base: null }
        let id = P.idOf(spec)
        let wdn = path.join(pr, 'rsi', 'work', id)
        fs.mkdirSync(wdn, { recursive: true })
        fs.writeFileSync(path.join(wdn, 'agent_a1.log'), `${head('antigravity:gemini-4-neon-high')}\nreply\n`, 'utf8')
        let un = `${UNTRACED_HEAD}(antigravity:gemini-4-neon-high): 該段之輸出無工具呼叫之事件, 其指令與寫檔路徑未掃(工作夾內之程式檔仍逐檔掃)`
        P.records.putNodeDoc({ nodeId: id, round: 1, attempt: 1, status: 'verified', createdAt: 'c', spec, task: {}, agent: { role: 'node', kind: 'antigravity', model: 'gemini-4-neon-high', effort: null }, plan: null, code: null, results: null, conclusion: null, harness: { ok: true, summary: [], notes: [], score: null, fingerprint: null, checks: { issues: ['他項', un] }, validation: null, raw: null, evalJson: null, error: null }, audit: null, history: [] })
        let r = runEntry(pr, ['src', 'tools', 'scanCheck.mjs'], [])
        assert.equal(r.status, 0, r.err)
        assert.ok(r.out.some((l) => l.startsWith(`${id.slice(0, 8)} r1 相同 | 現行規則 1 項`)), r.out.join('\n'))
        assert.ok(r.out.includes('與節點文件不同者 0 份'), r.out.join('\n'))
    })
})

describe('runNode 之 slot(R1)', function () {
    let t
    beforeEach(() => {
        t = makeTmp('dmixRunNode')
    })
    afterEach(() => {
        t.cleanup()
    })
    //ret: 派工之結果(預設 = 額度用盡且帶 error 'q')
    let mk = (ret = { ok: false, quota: true, error: 'q', agent: { kind: 'codex', model: 'gpt-6.2-sol', effort: 'high' } }) => {
        let records = createFileRecords({ nodeDir: path.join(t.dir, 'nodes'), dreamDir: path.join(t.dir, 'dreams'), trashDir: path.join(t.dir, 'trash') })
        let seen = []
        let arsi = createArsi({
            records,
            workDir: path.join(t.dir, 'work'),
            dispatch: async (role, o) => {
                seen.push({ role, keys: Object.keys(o).sort(), slot: o.slot })
                return ret
            },
            verify: async () => ({ ok: false, error: 'unused' }),
            texts: { nodeBrief: () => 'b', nodePrompt: () => 'p', nodeTemplate: () => ({}), dreamBrief: () => 'd', dreamPrompt: () => 'p', dreamTemplate: () => ({}) },
        })
        return { arsi, records, seen }
    }

    it('【R1】給 slot ⇒ dispatch 之輸入帶 slot、節點文件之 agent.slot;未給 ⇒ 輸入只有 prompt、tag、logFile,節點文件無 slot 鍵', async () => {
        let { arsi, records, seen } = mk()
        await assert.rejects(() => arsi.runNode({ nodeId: 'n1aaaaaaaa', spec: { arms: ['A'] }, round: 3, task: {}, slot: 2 }), (e) => e.quota === true)
        await assert.rejects(() => arsi.runNode({ nodeId: 'n2bbbbbbbb', spec: { arms: ['A'] }, round: 3, task: {} }), (e) => e.quota === true)
        assert.deepEqual(seen.map((x) => [x.keys, x.slot]), [[['logFile', 'prompt', 'slot', 'tag'], 2], [['logFile', 'prompt', 'tag'], undefined]])
        assert.strictEqual(records.getNodeDoc('n1aaaaaaaa').agent.slot, 2)
        assert.ok(!('slot' in records.getNodeDoc('n2bbbbbbbb').agent))
        assert.deepEqual([records.getNodeDoc('n1aaaaaaaa').agent.kind, records.getNodeDoc('n1aaaaaaaa').agent.model], ['codex', 'gpt-6.2-sol'], '節點文件之 agent 分辨是哪一家')
    })

    it('【R1】slot 給了而不是非負整數 ⇒ reject invalid opt.slot: must be a non-negative integer(不派工、不建工作夾);0 合格', async () => {
        for (let bad of [-1, 1.5, '1', NaN, true, {}]) {
            let { arsi, seen } = mk()
            await assert.rejects(() => arsi.runNode({ nodeId: 'n3cccccccc', spec: { arms: [] }, round: 1, task: {}, slot: bad }), (e) => e.message === 'invalid opt.slot: must be a non-negative integer', `slot ${String(bad)}`)
            assert.equal(seen.length, 0)
            assert.ok(!fs.existsSync(path.join(t.dir, 'work', 'n3cccccccc')), '不建工作夾')
        }
        let { arsi, seen } = mk()
        await assert.rejects(() => arsi.runNode({ nodeId: 'n4dddddddd', spec: { arms: [] }, round: 1, task: {}, slot: 0 }), (e) => e.quota === true)
        assert.strictEqual(seen[0].slot, 0)
    })

    it('【R1】節點文件之 agent.error:派工失敗而未帶 error ⇒ 空字串(不是預設之文字);帶 error ⇒ 原文(最多 500 字元)', async () => {
        let a = mk({ ok: false, quota: true, agent: { kind: 'codex', model: 'gpt-6.2-sol', effort: 'high' } })
        await assert.rejects(() => a.arsi.runNode({ nodeId: 'n5eeeeeeee', spec: { arms: [] }, round: 1, task: {}, slot: 0 }), (e) => e.quota === true)
        assert.strictEqual(a.records.getNodeDoc('n5eeeeeeee').agent.error, '')
        let b = mk({ ok: false, quota: true, error: 'x'.repeat(600), agent: { kind: 'codex', model: 'gpt-6.2-sol', effort: 'high' } })
        await assert.rejects(() => b.arsi.runNode({ nodeId: 'n6ffffffff', spec: { arms: [] }, round: 1, task: {} }), (e) => e.quota === true)
        assert.strictEqual(b.records.getNodeDoc('n6ffffffff').agent.error, 'x'.repeat(500))
    })
})

//預設值、群組對應、快取邊界、結果形狀、起跑前額度檢查之列(mutcheck 存活變異之補案; 規格句 Q1、Q2、I1、A1、C1 之邊界)
describe('節點之混用:預設值、群組對應、快取邊界、結果形狀與額度檢查之列(MC)', function () {
    let t
    let logFile
    beforeEach(() => {
        t = makeTmp('dmixMc')
        logFile = path.join(t.dir, 'w', 'agent_a1.log')
    })
    afterEach(() => {
        t.cleanup()
    })
    let W = (label, pct, extra = {}) => ({ label, usedPercent: pct, resetAt: '2026-03-01T00:00:00.000Z', ...extra })
    let go = (f, agents, o = {}, mk = {}) => makeDispatch({ agents, skillsRoot: 'x', envFile: ENVF, cwd: t.dir, ...mk, inject: { wda: f.wda } })('node', { prompt: 'p', tag: 't', logFile, slot: 0, ...o })
    let check = (f, agents, o = {}) => checkQuota({ agents, skillsRoot: 'x', envFile: ENVF, inject: { wda: f.wda }, ...o })
    let BARE = { kind: 'opencode', id: 'ocgo:opencode-go/main' }
    let gem = (p) => W('5小時(Gemini Models)', p, { scope: 'Gemini Models' })

    it('【MC1】逾時之預設:codex、antigravity 之條目於條目與角色皆未給 timeoutMin 時為 120 分(mix 之項與主條目皆然);角色有給者沿用、條目自己有給者優先', async () => {
        for (let ent of [CODEX, AGY]) {
            let f = fakeWda()
            await go(f, { node: { ...BARE, mix: [ent] } })
            assert.strictEqual(f.calls[0].opts.timeoutMs, 120 * 60000, `${ent.kind} mix`)
            let g = fakeWda()
            await go(g, { node: { ...ent } })
            assert.strictEqual(g.calls[0].opts.timeoutMs, 120 * 60000, `${ent.kind} 主條目`)
            let h = fakeWda()
            await go(h, { node: { ...BARE, timeoutMin: 9, mix: [ent] } })
            assert.strictEqual(h.calls[0].opts.timeoutMs, 9 * 60000, `${ent.kind} 角色之逾時`)
            let k = fakeWda()
            await go(k, { node: { ...BARE, timeoutMin: 9, mix: [{ ...ent, timeoutMin: 4 }] } })
            assert.strictEqual(k.calls[0].opts.timeoutMs, 4 * 60000, `${ent.kind} 條目之逾時優先`)
        }
    })

    it('【MC2】antigravity 之 argon 模型:Gemini 4 Argon 之視窗出現者只看它(達門檻 ⇒ 不派、tried[0] 記 quota 與該視窗)、不看 Gemini Models;Argon 視窗未達而 Gemini Models 達 ⇒ 照派;無 Argon 視窗時看 Gemini Models;大小寫不拘;群組之視窗皆不出現 ⇒ 不擋', async () => {
        let ARGON = { kind: 'antigravity', model: 'gemini-4-argon-high' }
        let ar = (p) => W('7天(Gemini 4 Argon)', p, { scope: 'Gemini 4 Argon' })
        let f = fakeWda({ agyWin: [ar(97), gem(10)] })
        let r = await go(f, { node: nodeOf([ARGON]) })
        assert.deepEqual([r.agent.kind, r.tried[0].quota], ['opencode', true])
        assert.ok(/Antigravity 用量已達 95%\(7天\(Gemini 4 Argon\) 97%\), 不派/.test(r.tried[0].error), r.tried[0].error)
        let g = fakeWda({ agyWin: [ar(10), gem(99)] })
        assert.strictEqual((await go(g, { node: nodeOf([ARGON]) })).agent.kind, 'antigravity', 'Argon 視窗出現 ⇒ 只看它')
        let h = fakeWda({ agyWin: [gem(99)] })
        assert.strictEqual((await go(h, { node: nodeOf([{ kind: 'antigravity', model: 'GEMINI-4-ARGON-HIGH' }]) })).agent.kind, 'opencode', '無 Argon 視窗 ⇒ Gemini Models;model 大小寫不拘')
        let k = fakeWda({ agyWin: [W('7天(Other)', 99, { scope: 'Other' })] })
        assert.strictEqual((await go(k, { node: nodeOf([AGY]) })).agent.kind, 'antigravity', '對得到群組而視窗皆不屬該群組 ⇒ 無適用之視窗、不擋')
    })

    it('【MC3】subWindowsOf(純函數):label 缺時取 scope、皆無為空字串;resetAt 非空字串才留;percent 取數字或十進位之數字字串、其餘 null;非物件之視窗略過、非陣列 ⇒ [];antigravity 以 scope(無則 label)比對群組、忽略大小寫;對不到群組之 model ⇒ 全部', () => {
        let ws = [
            { scope: 'Gemini Models', usedPercent: 5 },
            { label: '', scope: '', usedPercent: 7, resetAt: '2026-04-02T00:00:00.000Z' },
            { label: 'x 5小時(gemini models)', usedPercent: 'abc', resetAt: 5 },
            null, 5, 'x', [],
            { label: 'L4', scope: 'GEMINI MODELS', usedPercent: Infinity, resetAt: '2026-04-01T00:00:00.000Z' },
        ]
        //G, antigravity 之群組候選(第 4 引數; 派工器傳 w-dispatch-ai 之 agyGroupsOf, 此取開發相依之真實函數)
        let G = wdaPure().agyGroupsOf
        assert.deepEqual(subWindowsOf('antigravity', 'gemini-4-neon-high', ws, G), [
            { label: 'Gemini Models', percent: 5, resetAt: null },
            { label: 'x 5小時(gemini models)', percent: null, resetAt: null },
            { label: 'L4', percent: null, resetAt: '2026-04-01T00:00:00.000Z' },
        ])
        assert.deepEqual(subWindowsOf('codex', 'gpt-6.2-sol', [{ label: '', scope: '', usedPercent: ' 7.5 ', resetAt: '' }, { usedPercent: '-3' }, { usedPercent: '1e2' }, { usedPercent: NaN }, { scope: 5, label: 'n', usedPercent: 2 }]), [
            { label: '', percent: 7.5, resetAt: null },
            { label: '', percent: -3, resetAt: null },
            { label: '', percent: null, resetAt: null },
            { label: '', percent: null, resetAt: null },
            { label: 'n', percent: 2, resetAt: null },
        ])
        for (let bad of [undefined, null, {}, 'x', 5]) {
            assert.deepEqual([subWindowsOf('codex', 'm', bad), subWindowsOf('antigravity', 'gemini-x', bad, G)], [[], []], JSON.stringify(bad))
        }
        let own = [W('a', 1, { scope: 'Claude and GPT models' }), W('b', 2, { scope: 'Gemini Models' })]
        let labels = (m) => subWindowsOf('antigravity', m, own, G).map((w) => w.label)
        assert.deepEqual([labels('gpt-oss-120b'), labels('claude-opus-5-5-high'), labels('Claude-x')], [['a'], ['a'], ['a']])
        assert.deepEqual([labels('xgemini-1'), labels(null), labels(undefined), labels('mystery')], [['a', 'b'], ['a', 'b'], ['a', 'b'], ['a', 'b']], '對不到群組(含非字串之 model、未錨定於字首者) ⇒ 全部')
        let cx = [{ label: 'a', usedPercent: 1 }, { label: 'b', scope: 'x', usedPercent: 2 }]
        assert.deepEqual(subWindowsOf('codex', '', cx).map((w) => w.label), ['a'], 'model 空 ⇒ 模型別之視窗不適用')
    })

    it('【MC4】agent 欄之預設:claude 未給 effort ⇒ xhigh、codex ⇒ high、antigravity ⇒ null、opencode 未給 variant ⇒ null', async () => {
        for (let [ent, want] of [
            [{ kind: 'claude', model: 'cm' }, { kind: 'claude', model: 'cm', effort: 'xhigh' }],
            [{ kind: 'codex', model: 'gm' }, { kind: 'codex', model: 'gm', effort: 'high' }],
            [{ kind: 'antigravity', model: 'am' }, { kind: 'antigravity', model: 'am', effort: null }],
            [{ kind: 'opencode', id: 'oc:opencode/free' }, { kind: 'opencode', model: 'oc:opencode/free', variant: null }],
        ]) {
            let f = fakeWda()
            let r = await go(f, { node: ent }, {}, { maxPercent: 101 })
            assert.deepEqual(r.agent, want, ent.kind)
        }
    })

    it('【MC5】快取之邊界:未注入時鐘者用 Date.now;同一時刻沿用、時鐘倒退(−1 毫秒)⇒ 重查;讀者失敗亦快取(codex 60 秒、antigravity 300 秒)而失敗時仍照派', async () => {
        let realNow = Date.now
        let now = 5000000
        Date.now = () => now
        try {
            let f = fakeWda({ codexWin: (k) => [W('7天', k === 1 ? 10 : 99)] })
            let d = makeDispatch({ agents: { node: nodeOf([CODEX]) }, skillsRoot: 'x', envFile: ENVF, cwd: t.dir, inject: { wda: f.wda } })
            let call = () => d('node', { prompt: 'p', tag: 't', logFile, slot: 0 })
            assert.deepEqual([(await call()).agent.kind, f.n.codexQ], ['codex', 1])
            now += 59999
            assert.deepEqual([(await call()).agent.kind, f.n.codexQ], ['codex', 1], '未注入時鐘 ⇒ 取 Date.now: 59999 毫秒內沿用')
            now += 1
            assert.deepEqual([(await call()).agent.kind, f.n.codexQ], ['opencode', 2], '滿 60000 毫秒重查')
        }
        finally {
            Date.now = realNow
        }
        let now2 = 9000000
        let g = fakeWda({ codexWin: [W('7天', 10)] })
        let d2 = makeDispatch({ agents: { node: nodeOf([CODEX]) }, skillsRoot: 'x', envFile: ENVF, cwd: t.dir, inject: { wda: g.wda, now: () => now2 } })
        await d2('node', { prompt: 'p', tag: 't', logFile, slot: 0 })
        await d2('node', { prompt: 'p', tag: 't', logFile, slot: 0 })
        assert.strictEqual(g.n.codexQ, 1, '同一時刻沿用')
        now2 -= 1
        await d2('node', { prompt: 'p', tag: 't', logFile, slot: 0 })
        assert.strictEqual(g.n.codexQ, 2, '時鐘倒退 ⇒ 重查')
        let now3 = 100
        let h = fakeWda({ codexReader: 'bad', agyReader: 'throw' })
        let d3 = makeDispatch({ agents: { node: nodeOf([CODEX, AGY]) }, skillsRoot: 'x', envFile: ENVF, cwd: t.dir, inject: { wda: h.wda, now: () => now3 } })
        let both = async () => [(await d3('node', { prompt: 'p', tag: 't', logFile, slot: 0 })).agent.kind, (await d3('node', { prompt: 'p', tag: 't', logFile, slot: 1 })).agent.kind]
        assert.deepEqual([await both(), h.n.codexQ, h.n.agyQ], [['codex', 'antigravity'], 1, 1], '讀者失敗 ⇒ 照派')
        now3 += 59999
        await both()
        assert.deepEqual([h.n.codexQ, h.n.agyQ], [1, 1], '失敗亦快取')
        now3 += 1
        await both()
        assert.deepEqual([h.n.codexQ, h.n.agyQ], [2, 1], 'codex 滿 60 秒重查、antigravity 仍沿用')
        now3 += 239999
        await both()
        assert.deepEqual([h.n.codexQ, h.n.agyQ], [3, 1], 'antigravity 至 299999 毫秒仍沿用(codex 已滿 60 秒再重查)')
        now3 += 1
        await both()
        assert.deepEqual([h.n.codexQ, h.n.agyQ], [3, 2], 'antigravity 滿 300000 毫秒重查(codex 上次重查於 1 毫秒前、沿用)')
    })

    it('【MC6】門檻 100:quotaMaxPercent 為 100 者仍查(99 ⇒ 派、100 ⇒ 不派);門檻 95 者 94.99 ⇒ 派、95 ⇒ 不派', async () => {
        for (let [pct, want] of [[99, 'codex'], [100, 'opencode']]) {
            let f = fakeWda({ codexWin: [W('7天', pct)] })
            let r = await go(f, { node: nodeOf([{ ...CODEX, quotaMaxPercent: 100 }]) })
            assert.deepEqual([r.agent.kind, f.n.codexQ], [want, 1], `門檻 100、用量 ${pct}`)
        }
        for (let [pct, want] of [[94.99, 'antigravity'], [95, 'opencode']]) {
            let f = fakeWda({ agyWin: [gem(pct)] })
            let r = await go(f, { node: nodeOf([AGY]) })
            assert.strictEqual(r.agent.kind, want, `門檻 95、用量 ${pct}`)
        }
    })

    it('【MC7】派工套件之結果形狀(codex、antigravity):error 為 `<errorType> <error>` 去頭尾空白(缺者為空)、stdout 缺者為空字串、成功須 ok 恰為 true', async () => {
        for (let [ent, name] of [[CODEX, 'gpt-6.2-sol'], [AGY, 'gemini-4-neon-high']]) {
            for (let [shape, want] of [[{ ok: false, errorType: 'exec', error: 'boom' }, 'exec boom'], [{ ok: false, error: 'boom' }, 'boom'], [{ ok: false, errorType: 'exec' }, 'exec'], [{ ok: false }, '']]) {
                let f = fakeWda({ res: { [name]: shape } })
                let r = await go(f, { node: nodeOf([ent]) })
                assert.deepEqual([r.ok, r.agent.kind, r.tried.map((x) => x.error)], [true, 'opencode', [want]], `${ent.kind} ${JSON.stringify(shape)}`)
            }
            let g = fakeWda({ res: { [name]: { ok: true } } })
            let r2 = await go(g, { node: nodeOf([ent]) })
            assert.deepEqual([r2.ok, r2.stdout, r2.error, r2.durationMs, r2.agent.kind, r2.tried], [true, '', null, undefined, ent.kind, []], `${ent.kind} 成功而無 stdout`)
            let h = fakeWda({ res: { [name]: { ok: 'yes', stdout: 'x' } } })
            let r3 = await go(h, { node: nodeOf([ent]) })
            assert.deepEqual([r3.agent.kind, r3.tried.length], ['opencode', 1], `${ent.kind}: ok 非 true ⇒ 不算成功`)
        }
    })

    it('【MC8】checkQuota 之 claude 項:mix 之 claude 項共用同一次查詢(主條目為 claude 者另查)、scope 之視窗依 model 計入、resetAt 缺者 null;讀者失敗或拋錯 ⇒ 各項固定文字、不外露金鑰', async () => {
        let two = { node: { ...BARE, mix: [{ kind: 'claude', model: 'claude-x' }, { kind: 'claude', model: 'claude-sonnet-5-5' }] } }
        let f = fakeWda({ claudeWin: [W('5h', 40), W('sonnet', 99, { scope: 'sonnet' }), { label: 'q', usedPercent: 1 }] })
        let q = await check(f, two)
        assert.strictEqual(f.n.claudeQ, 1, '兩個 claude 項只查一次')
        let at = '2026-03-01T00:00:00.000Z'
        assert.deepEqual(q.rows.slice(1).map((r) => [r.role, r.kind, r.model, r.windows, r.note]), [
            ['node.mix[0]', 'claude', 'claude-x', [{ label: '5h', percent: 40, resetAt: at }, { label: 'q', percent: 1, resetAt: null }], null],
            ['node.mix[1]', 'claude', 'claude-sonnet-5-5', [{ label: '5h', percent: 40, resetAt: at }, { label: 'sonnet', percent: 99, resetAt: at }, { label: 'q', percent: 1, resetAt: null }], '用量已達起跑門檻; 該節點改用主條目(不擋)'],
        ])
        let g = fakeWda()
        await check(g, { node: { kind: 'claude', model: 'claude-x', mix: [{ kind: 'claude', model: 'claude-y' }] } })
        assert.strictEqual(g.n.claudeQ, 2, '主條目為 claude 之列另查')
        for (let spec of ['bad', 'notok-win', 'nowin', 'null', 'throw']) {
            let h = fakeWda({ claudeReader: spec })
            let q2 = await check(h, two)
            assert.deepEqual(q2.rows.slice(1).map((r) => [r.role, r.note, r.windows, r.blocked]), [['node.mix[0]', '用量查詢失敗(不擋)', [], false], ['node.mix[1]', '用量查詢失敗(不擋)', [], false]], spec)
            assert.deepEqual([h.n.claudeQ, q2.ok], [1, true], spec)
            assert.ok(!JSON.stringify(q2).includes(K1), spec)
        }
        let k = fakeWda({ claudeReader: 'throw' })
        let q3 = await check(k, { node: { kind: 'claude', model: 'claude-x' } })
        assert.ok(q3.rows[0].note.startsWith('用量查詢失敗(不擋): ') && !q3.rows[0].note.includes(K1), q3.rows[0].note)
    })

    it('【MC9】checkQuota 之 mix 之 opencode-go 項:條目無 envVar ⇒ 取 OPENCODE_GO_KEYS;金鑰變數無值 ⇒ 未提供金鑰;不在條目表者無視窗;resetsAt 優先於 resetAt;limited 或恰等於門檻 ⇒ note', async () => {
        let NOENV = { id: 'ocgo:opencode-go/noenv', kind: 'opencode', provider: 'opencode-go', model: 'opencode-go/noenv' }
        let OTHER = { id: 'ocgo:opencode-go/other', kind: 'opencode', provider: 'opencode-go', model: 'opencode-go/other', envVar: 'NOPE_KEYS' }
        let usage = { weekly: { percent: 12, resetsAt: 'A', resetAt: 'B' }, rolling: { percent: 5, resetAt: 'C' }, monthly: { percent: 1 } }
        let f = fakeWda({ providers: [NOENV, OTHER], goUsage: () => ({ ok: true, usage }) })
        let q = await check(f, { node: nodeOf([{ kind: 'opencode', id: NOENV.id }, { kind: 'opencode', id: OTHER.id }, { kind: 'opencode', id: 'ocgo:opencode-go/unknown' }]) })
        assert.deepEqual(q.rows.slice(1).map((r) => [r.role, r.model, r.windows, r.note]), [
            ['node.mix[0]', NOENV.id, [{ label: 'weekly', percent: 12, resetAt: 'A' }, { label: 'rolling', percent: 5, resetAt: 'C' }, { label: 'monthly', percent: 1, resetAt: null }], null],
            ['node.mix[1]', OTHER.id, [], '未提供金鑰'],
            ['node.mix[2]', 'ocgo:opencode-go/unknown', [], null],
        ])
        let hot = '用量已達起跑門檻; 該節點改用主條目(不擋)'
        let noteOf = async (mix, goUsage) => (await check(fakeWda({ goUsage }), { node: nodeOf([mix]) })).rows[1].note
        let one = () => ({ ok: true, usage })
        assert.deepEqual([await noteOf({ kind: 'opencode', id: BARE.id, quotaMaxPercent: 12 }, one), await noteOf({ kind: 'opencode', id: BARE.id, quotaMaxPercent: 13 }, one)], [hot, null], '恰等於門檻 ⇒ note')
        assert.strictEqual(await noteOf({ kind: 'opencode', id: BARE.id }, () => ({ ok: true, limited: true, usage: { weekly: { percent: 1 } } })), hot, '被限流 ⇒ note')
    })

    it('【MC10】checkQuota 之 mix 之 opencode-go 項多把金鑰:列出派工所選那把之視窗(未達門檻者之中月額度較早重置者、同時刻取清單在前者);皆達門檻 ⇒ 最後一把之視窗並記 note', async () => {
        let u = (weekly, monthlyAt, extra = {}) => ({ ok: true, ...extra, usage: { weekly: { percent: weekly, resetsAt: '2026-09-01T00:00:00.000Z' }, ...(monthlyAt ? { monthly: { percent: 1, resetsAt: monthlyAt } } : {}) } })
        let T = '2026-05-01T00:00:00.000Z'
        let T1 = '2026-04-30T00:00:00.000Z'
        let weeklyOf = async (usages) => {
            let f = fakeWda({ goUsage: (key) => usages[key] })
            f.wda.readEnvFile = () => ({ OPENCODE_GO_KEYS: Object.keys(usages).join(',') })
            let q = await check(f, { node: nodeOf([{ kind: 'opencode', id: BARE.id }]) })
            let r = q.rows[1]
            return [r.windows.find((w) => w.label === 'weekly').percent, r.note]
        }
        let hot = '用量已達起跑門檻; 該節點改用主條目(不擋)'
        assert.deepEqual(await weeklyOf({ ka: u(99, T), kb: u(22, T) }), [22, null], '第一把達門檻 ⇒ 第二把')
        assert.deepEqual(await weeklyOf({ ka: u(11, T), kb: u(99, T1) }), [11, null], '第二把達門檻 ⇒ 第一把(不取最後一把)')
        assert.deepEqual(await weeklyOf({ ka: u(11, T), kb: u(22, T) }), [11, null], '月額度同時刻 ⇒ 清單在前者')
        assert.deepEqual(await weeklyOf({ ka: u(11, T), kb: u(22, T1) }), [22, null], '月額度較早重置者優先')
        assert.deepEqual(await weeklyOf({ ka: u(11), kb: u(22, T) }), [22, null], '月額度之重置缺漏者排在有值者之後')
        assert.deepEqual(await weeklyOf({ ka: u(99, T1), kb: u(10, T, { limited: true }) }), [10, hot], '皆達門檻(一把達門檻、一把被限流)⇒ 最後一把之視窗並記 note')
    })

    it('【MC11】恰等於門檻 ⇒ note(codex、antigravity、claude 之 mix 項),略低於門檻者無 note;codex 為主條目而用量恰等於門檻 ⇒ 擋下', async () => {
        let hot = '用量已達起跑門檻; 該節點改用主條目(不擋)'
        let noteOf = async (ent, o) => (await check(fakeWda(o), { node: nodeOf([ent]) })).rows[1].note
        assert.deepEqual([await noteOf(CODEX, { codexWin: [W('7天', 95)] }), await noteOf(CODEX, { codexWin: [W('7天', 94.99)] })], [hot, null], 'codex')
        assert.deepEqual([await noteOf(AGY, { agyWin: [gem(95)] }), await noteOf(AGY, { agyWin: [gem(94.99)] })], [hot, null], 'antigravity')
        let cl = { kind: 'claude', model: 'claude-x' }
        assert.deepEqual([await noteOf(cl, { claudeWin: [W('5h', 95)] }), await noteOf(cl, { claudeWin: [W('5h', 94.99)] })], [hot, null], 'claude')
        let a = await check(fakeWda({ codexWin: [W('7天', 95)] }), { node: CODEX })
        let b = await check(fakeWda({ codexWin: [W('7天', 94)] }), { node: CODEX })
        assert.deepEqual([a.ok, a.rows[0].blocked, b.ok, b.rows[0].blocked], [false, true, true, false], '主條目之列')
    })

    it('【MC12】一頁摘要(roundDigest)之做夢之操作稽核列:「操作稽核未涵蓋」之段另列段數(不計入觸及禁區之項數;每項取前 120 字,逾者補 ...);僅有未涵蓋者 ⇒ 「0 項」', () => {
        let d = path.join(t.dir, 'digestProj')
        fs.mkdirSync(path.join(d, 'rsi', 'records', 'nodes'), { recursive: true })
        fs.mkdirSync(path.join(d, 'rsi', 'records', 'dreams'), { recursive: true })
        fs.writeFileSync(path.join(d, 'settings.json'), JSON.stringify({
            eval: { ledgerDir: 'ledger' },
            rsi: { root: 'rsi' },
            records: { nodeDir: 'rsi/records/nodes', dreamDir: 'rsi/records/dreams', workDir: 'rsi/work' },
            dispatch: { skillsRoot: 'skills' },
        }), 'utf8')
        let un = (m) => `${UNTRACED_HEAD}(antigravity:${m}): ${'x'.repeat(150)}`
        let hit = '回測期工具(指令或路徑): node g_backtest.mjs'
        let digestOf = (trace) => {
            fs.writeFileSync(path.join(d, 'rsi', 'records', 'dreams', 'r001.json'), JSON.stringify({ round: 1, audits: [], synthesis: {}, guidance: {}, harness: { trace } }), 'utf8')
            let r = spawnSync(process.execPath, [path.join(FD_ROOT, 'src', 'tools', 'roundDigest.mjs'), '1'], { cwd: t.dir, env: { ...process.env, ARSI_ROOT: d }, windowsHide: true, encoding: 'utf8', timeout: 120000 })
            assert.equal(r.status, 0, r.stderr)
            let line = r.stdout.split('\n').map((l) => l.replace(/\r$/, '')).find((l) => l.startsWith('做夢之操作稽核:'))
            assert.ok(line, r.stdout)
            return line
        }
        assert.strictEqual(digestOf({ issues: [un('m1')] }), `做夢之操作稽核:0 項;${UNTRACED_HEAD} 1 段(不計為觸及禁區):${un('m1').slice(0, 120)}...;做夢耗時 — 秒`)
        assert.strictEqual(digestOf({ issues: [hit, un('m1'), un('m2')] }), `做夢之操作稽核:**1 項** —— ${hit};${UNTRACED_HEAD} 2 段(不計為觸及禁區):${un('m1').slice(0, 120)}...;${un('m2').slice(0, 120)}...;做夢耗時 — 秒`)
        assert.strictEqual(digestOf({ issues: [hit] }), `做夢之操作稽核:**1 項** —— ${hit};做夢耗時 — 秒`, '無未涵蓋者與既有相同')
    })
})
