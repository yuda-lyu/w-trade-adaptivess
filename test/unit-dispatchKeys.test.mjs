import assert from 'assert/strict'
import path from 'path'
import { makeDispatch, checkQuota } from '../src/arsi/dispatchers.mjs'
import { makeTmp, FD_ROOT } from './tools/synthLedger.mjs'
import { wdaPure } from './tools/wdaPure.mjs'


//OpenCode Go 之多把金鑰之選用(README〈OpenCode Go 之多把金鑰〉; 規則 R-RUN-17; 1.0.84 起排序經 w-dispatch-ai 之 orderGoKeys, dispatchers.mjs 之 goDecisionOf、goPickOf; 原自寫之 monthlyResetOf、betterKey 已刪):
//  派工套件一律以替身注入(inject.wda), 不起任何子行程、不查真實之額度; 替身記下每一次之用量查詢(金鑰)與派工之選項(金鑰)
//  替身之三個純函數(orderGoKeys、agyGroupsOf、splitKeys)取開發相依之真實 w-dispatch-ai(test/tools/wdaPure.mjs) ⇒ 下列各案對真實之排序規則跑(本檔不另寫排序)
//  規格句(以【】標於各案):
//    【G1】opencode-go 之條目派出前查全部金鑰之用量(清單之順序); 未達門檻且未被限流之金鑰之中, 取月額度(usage.monthly)之重置時刻(resetsAt; 舊名 resetAt 亦收)最早者
//    【G2】monthly 或其重置時刻缺漏、無法解析 ⇒ 排在有值者之後; 同一時刻(以時刻比較, 不以字串)或皆缺漏 ⇒ 依清單之順序(先者)
//    【G3】其他視窗(rolling、weekly)之重置時刻不影響選用; 達門檻(任一視窗 ≥ 門檻, 含恰等於)或被限流之金鑰不選, 即使其月額度最早
//    【G4】全部金鑰皆達門檻或被限流 ⇒ 與改前相同: 該條目不派、記為額度之失敗(訊息不變)、由 fallback 接手
//    【G5】起跑前之額度列(checkQuota): 主條目之列與 mix 之 opencode-go 項之列, 列出之視窗 = 派工所選那把之視窗; 皆達門檻 ⇒ 主條目之列為第 1 把、mix 之項為最後一把(同改前)
//    【G6】單一金鑰: 派工與額度列與改前相同(查一次、用該把; 有無 monthly 皆然)
//    【G7】mix 內之 opencode-go 條目與主條目同一選法

let ENVF = path.join(FD_ROOT, 'package.json')
let K1 = 'oc_go_KEYA_000000000001'
let K2 = 'oc_go_KEYB_000000000002'
let K3 = 'oc_go_KEYC_000000000003'

//GO, opencodeGoUsage 之替身之回傳(形同派工套件: { ok, limited?, usage: { rolling, weekly, monthly? } }); 各把之百分比與時刻由 o 給定(未給者依 tag 逐把相異)
//  o.monthly: 未給 = 無 monthly 視窗; o.rolling / o.weekly: 百分比; o.rollingAt / o.weeklyAt: 其他視窗之重置時刻(不得影響選用)
let GO = (o = {}, tag = 0) => ({
    ok: true,
    ...(o.limited ? { limited: true } : {}),
    usage: {
        rolling: { status: 'ok', percent: o.rolling === undefined ? 10 + tag : o.rolling, resetsAt: o.rollingAt || `2026-12-05T0${tag}:00:00.000Z` },
        weekly: { status: 'ok', percent: o.weekly === undefined ? 20 + tag : o.weekly, resetsAt: o.weeklyAt || `2026-12-${String(7 + tag).padStart(2, '0')}T00:00:00.000Z` },
        ...(o.monthly === undefined ? {} : { monthly: o.monthly }),
    },
})
let MON = (resetsAt, percent = 30) => ({ status: 'ok', percent, resetsAt })

//fakeWda, 派工套件之替身: spec = 金鑰 → GO 之參數(或 'fail' = 查詢失敗 { ok: false }); keys = 金鑰檔之金鑰(清單之順序)
let fakeWda = (spec, keys) => {
    let calls = []
    let wda = {
        ...wdaPure(),
        providers: [
            { id: 'ocgo:opencode-go/main', kind: 'opencode', provider: 'opencode-go', model: 'opencode-go/main', envVar: 'OPENCODE_GO_KEYS' },
            { id: 'oc:opencode/free', kind: 'opencode', provider: 'opencode', model: 'opencode/free' },
        ],
        readEnvFile: () => ({ OPENCODE_GO_KEYS: keys.join(',') }),
        opencodeGoUsage: async ({ key }) => {
            calls.push({ fn: 'usage', key })
            let i = keys.indexOf(key)
            return spec[key] === 'fail' ? { ok: false, error: 'down' } : GO(spec[key], i + 1)
        },
        getQuotaClaude: async () => ({ ok: true, windows: [] }),
        dispatchOpencode: async (prompt, opts) => {
            calls.push({ fn: 'opencode', model: opts.model, provider: opts.provider || null, key: opts.key || null, useStoredAuth: opts.useStoredAuth })
            return { ok: true, stdout: `${opts.model} done`, durationMs: 3 }
        },
        dispatchClaude: async (prompt, opts) => {
            calls.push({ fn: 'claude', model: opts.model })
            return { ok: true, stdout: 'c', durationMs: 3 }
        },
    }
    return { wda, calls }
}

let MAIN = { kind: 'opencode', id: 'ocgo:opencode-go/main', variant: 'high', timeoutMin: 7, fallback: [{ kind: 'opencode', id: 'oc:opencode/free' }] }

describe('OpenCode Go 之多把金鑰之選用(G1 ~ G7)', function () {
    let t
    beforeEach(() => {
        t = makeTmp('dkeys')
    })
    afterEach(() => {
        t.cleanup()
    })
    //pick, 派一個節點; 回 { r, used(opencode-go 之條目所用之金鑰), queried(查用量之金鑰之順序), calls }
    let pick = async (spec, { keys = [K1, K2], agents = { node: MAIN }, slot, maxPercent = 95 } = {}) => {
        let f = fakeWda(spec, keys)
        let d = makeDispatch({ agents, skillsRoot: 'x', envFile: ENVF, cwd: t.dir, maxPercent, inject: { wda: f.wda } })
        let r = await d('node', { prompt: 'p', tag: 'r001_k_a1', logFile: path.join(t.dir, 'w', 'agent_a1.log'), ...(slot === undefined ? {} : { slot }) })
        return { r, calls: f.calls, used: f.calls.filter((c) => c.fn === 'opencode' && c.provider === 'opencode-go').map((c) => c.key), queried: f.calls.filter((c) => c.fn === 'usage').map((c) => c.key) }
    }

    it('【G1】兩把皆可用:第 2 把之月額度較早 ⇒ 用第 2 把;第 1 把較早 ⇒ 用第 1 把;全部金鑰皆查(清單之順序;第 1 把已可用仍查第 2 把);舊欄名 resetAt 亦收', async () => {
        let a = await pick({ [K1]: { monthly: MON('2026-12-20T00:00:00.000Z') }, [K2]: { monthly: MON('2026-12-10T00:00:00.000Z') } })
        assert.deepEqual([a.r.ok, a.used, a.queried], [true, [K2], [K1, K2]])
        assert.deepEqual(a.r.agent, { kind: 'opencode', model: 'ocgo:opencode-go/main', variant: 'high' })
        let b = await pick({ [K1]: { monthly: MON('2026-12-10T00:00:00.000Z') }, [K2]: { monthly: MON('2026-12-20T00:00:00.000Z') } })
        assert.deepEqual([b.used, b.queried], [[K1], [K1, K2]])
        let c = await pick({ [K1]: { monthly: { status: 'ok', percent: 5, resetAt: '2026-12-21T00:00:00.000Z' } }, [K2]: { monthly: { status: 'ok', percent: 6, resetAt: '2026-12-11T00:00:00.000Z' } } })
        assert.deepEqual(c.used, [K2], '舊欄名 resetAt')
    })

    it('【G1】【G2】三把:可用者之中取最早;缺漏者排在有值者之後(不論其位置)', async () => {
        let a = await pick({ [K1]: {}, [K2]: { monthly: MON('2026-12-15T00:00:00.000Z') }, [K3]: { monthly: MON('2026-12-10T00:00:00.000Z') } }, { keys: [K1, K2, K3] })
        assert.deepEqual([a.used, a.queried], [[K3], [K1, K2, K3]])
        let b = await pick({ [K1]: { monthly: MON('2026-12-12T00:00:00.000Z') }, [K2]: { monthly: MON('2026-12-09T00:00:00.000Z') }, [K3]: {} }, { keys: [K1, K2, K3] })
        assert.deepEqual(b.used, [K2], '居中者最早')
    })

    it('【G2】第 1 把之 monthly 缺漏(無此視窗、null、無重置時刻、無法解析、空字串、非字串)或其用量查詢失敗、第 2 把有 ⇒ 用第 2 把', async () => {
        for (let miss of [undefined, null, { status: 'ok', percent: 5 }, MON('not-a-date'), MON(''), MON(12345)]) {
            let a = await pick({ [K1]: { monthly: miss }, [K2]: { monthly: MON('2026-12-25T00:00:00.000Z') } })
            assert.deepEqual(a.used, [K2], JSON.stringify(miss))
        }
        let f = await pick({ [K1]: 'fail', [K2]: { monthly: MON('2026-12-25T00:00:00.000Z') } })
        assert.deepEqual(f.used, [K2], '查詢失敗(視為可用而無月額度之時刻)⇒ 排後')
    })

    it('【G2】兩把皆缺漏(含查詢失敗)⇒ 第 1 把(清單之順序;與改前之「第一把可用者」相同)', async () => {
        for (let [m1, m2] of [[undefined, undefined], [null, MON('not-a-date')], [{ status: 'ok', percent: 5 }, null]]) {
            let a = await pick({ [K1]: { monthly: m1, rollingAt: '2026-12-05T09:00:00.000Z' }, [K2]: { monthly: m2, rollingAt: '2026-12-05T01:00:00.000Z' } })
            assert.deepEqual(a.used, [K1], JSON.stringify([m1, m2]))
        }
        let f = await pick({ [K1]: 'fail', [K2]: {} })
        assert.deepEqual(f.used, [K1])
    })

    it('【G2】同一時刻(寫法不同亦以時刻比較)⇒ 第 1 把;三把同時刻 ⇒ 第 1 把;相差 1 毫秒 ⇒ 較早者', async () => {
        let a = await pick({ [K1]: { monthly: MON('2026-12-10T00:00:00Z') }, [K2]: { monthly: MON('2026-12-10T00:00:00.000Z') } })
        assert.deepEqual(a.used, [K1])
        let b = await pick({ [K1]: { monthly: MON('2026-12-10T00:00:00.000Z') }, [K2]: { monthly: MON('2026-12-10T08:00:00+08:00') } })
        assert.deepEqual(b.used, [K1], '+08:00 之同一時刻')
        let c = await pick({ [K1]: { monthly: MON('2026-12-10T00:00:00.000Z') }, [K2]: { monthly: MON('2026-12-10T00:00:00.000Z') }, [K3]: { monthly: MON('2026-12-10T00:00:00.000Z') } }, { keys: [K1, K2, K3] })
        assert.deepEqual(c.used, [K1])
        let d = await pick({ [K1]: { monthly: MON('2026-12-10T00:00:00.001Z') }, [K2]: { monthly: MON('2026-12-10T00:00:00.000Z') } })
        assert.deepEqual(d.used, [K2], '字串較大者不一定較晚: 依時刻')
        //前提: 寫法不同之同一時刻, 字串比較會判為不同(依時刻才同)
        assert.ok('2026-12-10T08:00:00+08:00' > '2026-12-10T00:00:00.000Z' && Date.parse('2026-12-10T08:00:00+08:00') === Date.parse('2026-12-10T00:00:00.000Z'))
    })

    it('【G3】其他視窗之重置時刻不影響;月額度最早之一把達門檻(任一視窗 ≥ 95,含恰等於)或被限流 ⇒ 不選;94 仍可選', async () => {
        let a = await pick({ [K1]: { monthly: MON('2026-12-20T00:00:00.000Z'), rollingAt: '2026-12-05T01:00:00.000Z', weeklyAt: '2026-12-06T00:00:00.000Z' }, [K2]: { monthly: MON('2026-12-10T00:00:00.000Z'), rollingAt: '2026-12-05T09:00:00.000Z', weeklyAt: '2026-12-09T00:00:00.000Z' } })
        assert.deepEqual(a.used, [K2], '第 1 把之 rolling、weekly 較早仍以月額度為準')
        for (let hot of [{ monthly: MON('2026-12-10T00:00:00.000Z', 99) }, { monthly: MON('2026-12-10T00:00:00.000Z'), weekly: 96 }, { monthly: MON('2026-12-10T00:00:00.000Z'), rolling: 95 }, { monthly: MON('2026-12-10T00:00:00.000Z'), limited: true }]) {
            let b = await pick({ [K1]: { monthly: MON('2026-12-20T00:00:00.000Z') }, [K2]: hot })
            assert.deepEqual(b.used, [K1], JSON.stringify(hot))
        }
        let ok = await pick({ [K1]: { monthly: MON('2026-12-20T00:00:00.000Z') }, [K2]: { monthly: MON('2026-12-10T00:00:00.000Z'), rolling: 94 } })
        assert.deepEqual(ok.used, [K2])
        let c = await pick({ [K1]: { monthly: MON('2026-12-08T00:00:00.000Z'), weekly: 99 }, [K2]: { monthly: MON('2026-12-12T00:00:00.000Z') }, [K3]: { monthly: MON('2026-12-11T00:00:00.000Z') } }, { keys: [K1, K2, K3] })
        assert.deepEqual(c.used, [K3], '最早者達門檻 ⇒ 其餘之最早')
        let d = await pick({ [K1]: { monthly: MON('2026-12-12T00:00:00.000Z'), limited: true }, [K2]: {}, [K3]: { monthly: MON('not-a-date') } }, { keys: [K1, K2, K3] })
        assert.deepEqual(d.used, [K2], '被限流者除外後皆缺漏 ⇒ 清單之順序')
    })

    it('【G4】全部金鑰皆達門檻或被限流 ⇒ 主條目不派、tried 記額度之失敗(訊息同改前)、由免費池之備援接手(不帶金鑰)', async () => {
        for (let spec of [{ [K1]: { monthly: MON('2026-12-20T00:00:00.000Z', 99) }, [K2]: { monthly: MON('2026-12-10T00:00:00.000Z', 99) } }, { [K1]: { monthly: MON('2026-12-20T00:00:00.000Z'), limited: true }, [K2]: { monthly: MON('2026-12-10T00:00:00.000Z'), weekly: 97 } }]) {
            let a = await pick(spec)
            assert.deepEqual(a.used, [])
            assert.deepEqual([a.r.ok, a.r.agent.model, a.r.tried.length, a.r.tried[0].quota, a.r.tried[0].error], [true, 'oc:opencode/free', 1, true, 'OpenCode Go 用量已達 95% 或被限流, 不派'])
            let fb = a.calls.filter((c) => c.fn === 'opencode')
            assert.deepEqual(fb.map((c) => [c.model, c.key, c.useStoredAuth]), [['opencode/free', null, false]])
        }
    })

    it('【G6】單一金鑰:有無 monthly、monthly 達門檻與否 ⇒ 查一次;可用即用該把,達門檻即改走備援(同改前)', async () => {
        for (let o of [{}, { monthly: MON('2026-12-10T00:00:00.000Z') }, { monthly: MON('bad') }]) {
            let a = await pick({ [K1]: o }, { keys: [K1] })
            assert.deepEqual([a.used, a.queried, a.r.tried], [[K1], [K1], []], JSON.stringify(o))
        }
        let h = await pick({ [K1]: { monthly: MON('2026-12-10T00:00:00.000Z', 95) } }, { keys: [K1] })
        assert.deepEqual([h.used, h.queried, h.r.agent.model], [[], [K1], 'oc:opencode/free'])
    })

    it('【G7】mix 內之 opencode-go 條目(序號 0)與主條目同一選法;主條目為 claude 時亦然', async () => {
        let agents = { node: { kind: 'claude', model: 'claude-x', mix: [{ kind: 'opencode', id: 'ocgo:opencode-go/main', variant: 'high' }] } }
        let a = await pick({ [K1]: { monthly: MON('2026-12-20T00:00:00.000Z') }, [K2]: { monthly: MON('2026-12-10T00:00:00.000Z') } }, { agents, slot: 0 })
        assert.deepEqual([a.used, a.r.agent.model], [[K2], 'ocgo:opencode-go/main'])
        assert.deepEqual(a.calls.filter((c) => c.fn === 'claude'), [], 'mix 之條目成功 ⇒ 主條目不派')
    })
})

describe('起跑前之額度列與派工同一選法(G5)', function () {
    //rollingOf, 列出之視窗之 rolling 之百分比(替身依金鑰之位置給 11 / 12 / 13 或指定值 ⇒ 據以辨認列出者為哪一把)
    let rollingOf = (row) => row.windows.find((w) => w.label === 'rolling').percent
    let run = async (spec, keys, agents) => {
        let f = fakeWda(spec, keys)
        let q = await checkQuota({ agents, skillsRoot: 'x', envFile: ENVF, maxPercent: 95, probe: false, inject: { wda: f.wda } })
        return { rows: Object.fromEntries(q.rows.map((r) => [r.role, r])), q, calls: f.calls }
    }
    let AG = { node: { ...MAIN, mix: [{ kind: 'opencode', id: 'ocgo:opencode-go/main', variant: 'high' }] } }

    it('【G5】主條目之列與 mix 之 opencode-go 項之列 = 所選那把之視窗;選中者置於第 1、第 2、第 2(三把)之位置,使「第一把可用者」與「最後一把可用者」之取法皆分得出', async () => {
        let first = await run({ [K1]: { monthly: MON('2026-12-10T00:00:00.000Z') }, [K2]: { monthly: MON('2026-12-20T00:00:00.000Z') } }, [K1, K2], AG)
        assert.deepEqual([rollingOf(first.rows.node), rollingOf(first.rows['node.mix[0]']), first.rows.node.blocked, first.q.ok], [11, 11, false, true])
        let second = await run({ [K1]: { monthly: MON('2026-12-20T00:00:00.000Z') }, [K2]: { monthly: MON('2026-12-10T00:00:00.000Z') } }, [K1, K2], AG)
        assert.deepEqual([rollingOf(second.rows.node), rollingOf(second.rows['node.mix[0]'])], [12, 12])
        let three = await run({ [K1]: {}, [K2]: { monthly: MON('2026-12-10T00:00:00.000Z') }, [K3]: { monthly: MON('2026-12-15T00:00:00.000Z') } }, [K1, K2, K3], AG)
        assert.deepEqual([rollingOf(three.rows.node), rollingOf(three.rows['node.mix[0]'])], [12, 12])
        //所列之視窗含 monthly(有者)與其重置時刻
        assert.deepEqual(second.rows.node.windows.find((w) => w.label === 'monthly'), { label: 'monthly', percent: 30, resetAt: '2026-12-10T00:00:00.000Z' })
    })

    it('【G5】皆達門檻 ⇒ 主條目之列為第 1 把之視窗、mix 之項為最後一把之視窗(同改前);主條目有備援 ⇒ 不擋、note 同改前', async () => {
        let hot = await run({ [K1]: { rolling: 96, monthly: MON('2026-12-20T00:00:00.000Z') }, [K2]: { rolling: 97, monthly: MON('2026-12-10T00:00:00.000Z') } }, [K1, K2], AG)
        assert.deepEqual([rollingOf(hot.rows.node), rollingOf(hot.rows['node.mix[0]'])], [96, 97])
        assert.deepEqual([hot.rows.node.blocked, hot.rows.node.note, hot.rows['node.mix[0]'].note], [false, '用量已達起跑門檻; 派工時改用 fallback(不擋)', '用量已達起跑門檻; 該節點改用主條目(不擋)'])
    })

    it('【G6】單一金鑰:列出該把之視窗;達門檻而無備援 ⇒ 擋下、retryAt 為達門檻之視窗之重置(同改前)', async () => {
        let one = await run({ [K1]: { monthly: MON('2026-12-10T00:00:00.000Z') } }, [K1], { node: { kind: 'opencode', id: 'ocgo:opencode-go/main' } })
        assert.deepEqual([rollingOf(one.rows.node), one.rows.node.blocked, one.q.ok, one.calls.length], [11, false, true, 1])
        let hot = await run({ [K1]: { weekly: 99, monthly: MON('2026-12-10T00:00:00.000Z') } }, [K1], { node: { kind: 'opencode', id: 'ocgo:opencode-go/main' } })
        assert.deepEqual([hot.rows.node.blocked, hot.rows.node.retryAt, hot.q.ok], [true, '2026-12-08T00:00:00.000Z', false])
    })

    it('【G5】起跑前之列之排後:全部金鑰皆無 monthly ⇒ 第 1 把;第 1 把查詢失敗(列出之視窗為空)而第 2 把有 monthly ⇒ 第 2 把、第 2 把無 monthly ⇒ 仍為第 1 把;monthly 之重置時刻無法解析者排在有值者之後(主條目與 mix 之項同)', async () => {
        //皆無 monthly: 第 1 把(rolling 11; 最後一把為 12、13)
        let none = await run({ [K1]: {}, [K2]: {}, [K3]: {} }, [K1, K2, K3], AG)
        assert.deepEqual([rollingOf(none.rows.node), rollingOf(none.rows['node.mix[0]'])], [11, 11])
        //第 1 把查詢失敗(ok:false ⇒ 無視窗、未達門檻、無 monthly)、第 2 把有 monthly ⇒ 第 2 把
        let failFirst = await run({ [K1]: 'fail', [K2]: { monthly: MON('2026-12-10T00:00:00.000Z') } }, [K1, K2], AG)
        assert.deepEqual([rollingOf(failFirst.rows.node), rollingOf(failFirst.rows['node.mix[0]'])], [12, 12])
        //第 1 把查詢失敗、第 2 把無 monthly ⇒ 皆缺漏者依清單之順序 ⇒ 第 1 把(其視窗為空)
        let failOnly = await run({ [K1]: 'fail', [K2]: {} }, [K1, K2], AG)
        assert.deepEqual([failOnly.rows.node.windows, failOnly.rows['node.mix[0]'].windows, failOnly.rows.node.blocked], [[], [], false])
        //重置時刻無法解析(第 1 把)⇒ 排在有值者(第 2 把)之後
        let bad = await run({ [K1]: { monthly: MON('not-a-time') }, [K2]: { monthly: MON('2026-12-10T00:00:00.000Z') } }, [K1, K2], AG)
        assert.deepEqual([rollingOf(bad.rows.node), rollingOf(bad.rows['node.mix[0]'])], [12, 12])
        //第 1 把達門檻、第 2 把可用而兩把皆無 monthly(排序上同為查不到、依清單之順序)⇒ 仍列可用之第 2 把
        let hotFirst = await run({ [K1]: { rolling: 96 }, [K2]: {} }, [K1, K2], AG)
        assert.deepEqual([rollingOf(hotFirst.rows.node), rollingOf(hotFirst.rows['node.mix[0]'])], [12, 12])
    })
})
