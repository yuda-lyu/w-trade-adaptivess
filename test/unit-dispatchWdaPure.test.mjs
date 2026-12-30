import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { makeDispatch, checkQuota, subWindowsOf } from '../src/arsi/dispatchers.mjs'
import { makeTmp } from './tools/synthLedger.mjs'
import { makeSynthProject, runEntry } from './tools/synthProject.mjs'
import { wdaPure, WDA_PURE_NAMES, WDA_PURE_CJS } from './tools/wdaPure.mjs'


//派工器改用 w-dispatch-ai 之純函數(Gitea #319、#320; 規則 R-RUN-18; README〈Breaking changes〉, 預計 1.0.84):
//  orderGoKeys(多把 OpenCode Go 金鑰之次序)、agyGroupsOf(antigravity 之 model → /usage 之群組候選)、splitKeys(金鑰清單之拆分); 本庫不再自寫, 亦不退回自寫
//  規格句(以【】標於各案):
//    【P1】載入之派工套件(含 inject.wda)缺三者任一(未定義或非函數)⇒ makeDispatch 同步拋、checkQuota reject 固定訊息 MSG(不帶輸入值)
//    【P2】核對先於任何副作用: 拋 / reject 時派工套件之 I/O 函數(讀金鑰檔、查用量、派工)一次都未呼叫, 且除三者之名外未讀派工套件之任何屬性(金鑰檔存在)
//    【P3】讀取即拋之派工套件(已撤銷之 Proxy)⇒ 同一固定訊息(不拋原生錯誤)
//    【P4】opt 之輸入檢測(R-EV-54)仍先於核對: opt、agents、probe 不合者照舊拋 / reject 其固定訊息
//    【P5】正式之載入路徑(技能根之 node_modules/w-dispatch-ai): 舊版(無三者)⇒ 同【P1】且不讀金鑰檔; 新版 ⇒ 照常建立
//    【W1】三處之選鑰(派工、起跑前主條目之列、mix 之 opencode-go 項之列)皆以 orderGoKeys 之回傳為次序, 取其中第一把未達門檻且未被限流者;
//          判定物件 = { monthlyResetsAt: usage.monthly.resetsAt(舊名 resetAt 亦收) }, 達門檻或被限流者給 null
//    【W2】金鑰清單 = splitKeys(金鑰檔之值).keys(逗號與分號皆為分隔、修剪空白、去空項; 變數不在檔內 ⇒ 空清單 ⇒ 同改前之「未提供」)
//    【W3】antigravity 之適用視窗之群組候選 = agyGroupsOf(model)(派工時之守門、起跑前主條目之列、mix 之項之列三處)
//    【S1】subWindowsOf 之第四引數 groupsOf: antigravity 未給或非函數 ⇒ 拋固定訊息(不退回自寫之對照表); codex 不用(三引數者結果不變)
//    【O1】選鑰之次序之代表案(真實之 orderGoKeys; 三處同一結果): 同一時刻之不同寫法依清單之順序、無法解析者排後、舊欄名、達門檻與被限流者除外
//    【X1】命令列與工具之入口(組裝專案者經 makeProjectOrExit; tools/quota、tools/smokeDispatch 自行接)遇【P1】之訊息 ⇒ 標準輸出只印一列 `ERROR <MSG>`、離開碼 2、不印堆疊, 狀態根不被寫
//    【X2】其他錯誤(派工套件載入即拋)照舊拋出(非 0 且非 2、帶堆疊), 不被當成版本不足
//  派工套件之替身: 三個純函數取開發相依之真實 w-dispatch-ai(test/tools/wdaPure.mjs), I/O 函數為記錄呼叫之替身; 【P1】~【O1】不起任何子行程, 【X1】【X2】以子行程實跑入口

let MSG = 'w-dispatch-ai >= 1.0.145 is required (orderGoKeys, agyGroupsOf, splitKeys); update w-dispatch-ai in the skills root'
let GROUPS_MSG = 'invalid groupsOf: must be a function (agyGroupsOf of w-dispatch-ai >= 1.0.145)'
let GO = 'ocgo:opencode-go/main'
let FREE = 'oc:opencode/free'
let K1 = 'oc_go_WPKEY_000000000001'
let K2 = 'oc_go_WPKEY_000000000002'
let K3 = 'oc_go_WPKEY_000000000003'
let K4 = 'oc_go_WPKEY_000000000004'
let OK = { ok: true, stdout: 'done', durationMs: 1 }

//fullWda, 齊備之派工套件之替身(三個純函數為真實者); o.env(金鑰檔之內容)、o.usage(金鑰 → 用量查詢之結果)、o.agyWin(antigravity 之視窗)、o.pure(覆寫純函數)
let fullWda = (o = {}) => {
    let calls = []
    let rec = (fn, x) => calls.push(x === undefined ? fn : `${fn}:${x}`)
    let wda = {
        ...wdaPure(),
        ...(o.pure || {}),
        providers: [
            { id: GO, kind: 'opencode', provider: 'opencode-go', model: 'opencode-go/main', envVar: 'OPENCODE_GO_KEYS' },
            { id: FREE, kind: 'opencode', provider: 'opencode', model: 'opencode/free' },
        ],
        readEnvFile: () => {
            rec('readEnvFile')
            return o.env || { OPENCODE_GO_KEYS: [K1, K2, K3].join(',') }
        },
        opencodeGoUsage: async ({ key }) => {
            rec('usage', key)
            return typeof o.usage === 'function' ? o.usage(key) : { ok: true, usage: { rolling: { status: 'ok', percent: 10, resetsAt: '2026-12-05T00:00:00.000Z' } } }
        },
        getQuotaClaude: async () => {
            rec('getQuotaClaude')
            return { ok: true, windows: [] }
        },
        getQuotaCodex: async () => {
            rec('getQuotaCodex')
            return { ok: true, windows: [] }
        },
        getQuotaAntigravity: async () => {
            rec('getQuotaAntigravity')
            return { ok: true, windows: o.agyWin || [] }
        },
        dispatchOpencode: async (prompt, opts) => {
            rec('dispatchOpencode', opts.key || '-')
            return OK
        },
        dispatchClaude: async () => {
            rec('dispatchClaude')
            return OK
        },
        dispatchCodex: async () => {
            rec('dispatchCodex')
            return OK
        },
        dispatchAntigravity: async (prompt, opts) => {
            rec('dispatchAntigravity', opts.model)
            return OK
        },
    }
    return { wda, calls }
}
//AG, 涵蓋全部列之角色: node(opencode-go 主條目 + 免費池之 fallback + antigravity 之 mix)、dream(claude)
let AG = () => ({ node: { kind: 'opencode', id: GO, fallback: [{ kind: 'opencode', id: FREE }], mix: [{ kind: 'antigravity', model: 'gemini-4-neon-high' }] }, dream: { kind: 'claude', model: 'claude-opus-5-5' } })
//BAD, 「缺」之形: 屬性不存在、undefined、null、字串、數字、物件、布林
let BAD = [['absent'], ['undefined', undefined], ['null', null], ['string', 'orderGoKeys'], ['number', 1], ['object', {}], ['boolean', true]]

describe('w-dispatch-ai 之純函數:起首之核對(P1 ~ P5)', function () {
    let t
    let envFile
    beforeEach(() => {
        t = makeTmp('dwdaP')
        envFile = path.join(t.dir, '.env')
        fs.writeFileSync(envFile, 'X=1\n')
    })
    afterEach(() => {
        t.cleanup()
    })
    //watched, 以 Proxy 記下對派工套件之每一次屬性讀取
    let watched = (base) => {
        let gets = []
        let p = new Proxy(base, {
            get: (tg, k, r) => {
                gets.push(String(k))
                return Reflect.get(tg, k, r)
            },
        })
        return { p, gets }
    }
    let lacking = (name, bad) => {
        let f = fullWda()
        if (bad.length === 1) {
            delete f.wda[name]
        }
        else {
            f.wda[name] = bad[1]
        }
        return f
    }

    it('【P1】【P2】三者任一缺(7 種形 × 3 個名)⇒ makeDispatch 同步拋固定訊息;I/O 函數 0 次呼叫、只讀三者之名(金鑰檔存在)', () => {
        let n = 0
        for (let name of WDA_PURE_NAMES) {
            for (let bad of BAD) {
                let f = lacking(name, bad)
                let w = watched(f.wda)
                assert.throws(() => makeDispatch({ agents: AG(), skillsRoot: 'x', envFile, cwd: t.dir, inject: { wda: w.p } }), (e) => e instanceof Error && e.message === MSG, `${name} ${bad[0]}`)
                assert.deepEqual(f.calls, [], `${name} ${bad[0]}: 未呼叫任何 I/O 函數`)
                assert.ok(w.gets.length > 0 && w.gets.every((k) => WDA_PURE_NAMES.includes(k)), `${name} ${bad[0]}: 只讀三者之名(實讀 ${w.gets.join(',')})`)
                n++
            }
        }
        assert.equal(n, 21)
    })

    it('【P1】【P2】三者任一缺 ⇒ checkQuota reject 固定訊息(不轉為各列之 note);I/O 函數 0 次呼叫、只讀三者之名', async () => {
        for (let name of WDA_PURE_NAMES) {
            for (let bad of BAD) {
                let f = lacking(name, bad)
                let w = watched(f.wda)
                let pr = checkQuota({ agents: AG(), skillsRoot: 'x', envFile, probe: true, inject: { wda: w.p } })
                assert.ok(pr instanceof Promise, '回傳 Promise(不同步拋)')
                await assert.rejects(pr, (e) => e instanceof Error && e.message === MSG, `${name} ${bad[0]}`)
                assert.deepEqual(f.calls, [], `${name} ${bad[0]}: 未呼叫任何 I/O 函數`)
                assert.ok(w.gets.length > 0 && w.gets.every((k) => WDA_PURE_NAMES.includes(k)), `${name} ${bad[0]}: 只讀三者之名(實讀 ${w.gets.join(',')})`)
            }
        }
    })

    it('【P1】對照: 三者齊備 ⇒ makeDispatch 回函數、checkQuota resolve(且確有讀金鑰檔: 上兩案之「0 次呼叫」有鑑別力)', async () => {
        let f = fullWda()
        assert.equal(typeof makeDispatch({ agents: AG(), skillsRoot: 'x', envFile, cwd: t.dir, inject: { wda: f.wda } }), 'function')
        assert.deepEqual(f.calls, ['readEnvFile'])
        let g = fullWda()
        let q = await checkQuota({ agents: AG(), skillsRoot: 'x', envFile, inject: { wda: g.wda } })
        assert.deepEqual(q.rows.map((r) => r.role), ['node', 'node.mix[0]', 'dream'])
        assert.equal(g.calls[0], 'readEnvFile')
    })

    it('【P3】讀取即拋之派工套件(已撤銷之 Proxy)⇒ makeDispatch 拋、checkQuota reject 同一固定訊息', async () => {
        let { proxy, revoke } = Proxy.revocable(fullWda().wda, {})
        revoke()
        assert.throws(() => makeDispatch({ agents: AG(), skillsRoot: 'x', envFile, inject: { wda: proxy } }), (e) => e.message === MSG)
        await assert.rejects(checkQuota({ agents: AG(), skillsRoot: 'x', envFile, inject: { wda: proxy } }), (e) => e.message === MSG)
    })

    it('【P4】opt 之輸入檢測先於核對: agents 非物件、kind 不合、probe 非布林 ⇒ 各自之固定訊息(派工套件缺三者亦然)', async () => {
        let empty = {}
        assert.throws(() => makeDispatch({ agents: 5, skillsRoot: 'x', inject: { wda: empty } }), (e) => e.message === 'invalid opt.agents: must be an object')
        assert.throws(() => makeDispatch({ agents: { node: { kind: 'bogus' } }, skillsRoot: 'x', inject: { wda: empty } }), (e) => e.message.startsWith('invalid opt.agents.') && e.message !== MSG)
        await assert.rejects(checkQuota({ agents: 5, skillsRoot: 'x', inject: { wda: empty } }), (e) => e.message === 'invalid opt.agents: must be an object')
        await assert.rejects(checkQuota({ agents: AG(), skillsRoot: 'x', probe: 'yes', inject: { wda: empty } }), (e) => e.message.startsWith('invalid opt.probe') && e.message !== MSG)
    })

    it('【P5】正式之載入路徑: 技能根之 w-dispatch-ai 為舊版(無三者)⇒ makeDispatch 拋、checkQuota reject 固定訊息且不讀金鑰檔;新版 ⇒ 照常建立並讀金鑰檔', async () => {
        let mkSkills = (name, withPure) => {
            let dir = path.join(t.dir, name)
            let pk = path.join(dir, 'node_modules', 'w-dispatch-ai')
            fs.mkdirSync(pk, { recursive: true })
            let log = path.join(t.dir, `${name}.log`)
            fs.writeFileSync(path.join(pk, 'package.json'), JSON.stringify({ name: 'w-dispatch-ai', main: 'index.cjs' }))
            fs.writeFileSync(path.join(pk, 'index.cjs'), `module.exports = { ${withPure ? WDA_PURE_CJS : ''} providers: [], readEnvFile: () => { require('fs').appendFileSync(${JSON.stringify(log)}, 'readEnvFile\\n'); return {} }, getQuotaClaude: async () => ({ ok: true, windows: [] }) }\n`)
            return { dir, log }
        }
        let old = mkSkills('skillsOld', false)
        assert.throws(() => makeDispatch({ agents: AG(), skillsRoot: old.dir, envFile }), (e) => e.message === MSG)
        await assert.rejects(checkQuota({ agents: AG(), skillsRoot: old.dir, envFile }), (e) => e.message === MSG)
        assert.equal(fs.existsSync(old.log), false, '舊版: 金鑰檔未被讀')
        let neu = mkSkills('skillsNew', true)
        assert.equal(typeof makeDispatch({ agents: AG(), skillsRoot: neu.dir, envFile }), 'function')
        let q = await checkQuota({ agents: { dream: { kind: 'claude', model: 'claude-opus-5-5' } }, skillsRoot: neu.dir, envFile })
        assert.equal(q.ok, true)
        assert.equal(fs.readFileSync(neu.log, 'utf8'), 'readEnvFile\nreadEnvFile\n', '新版: 建立與查詢各讀一次')
    })
})

describe('w-dispatch-ai 之純函數:接線(W1 ~ W3、S1、O1)', function () {
    let t
    let envFile
    let logFile
    beforeEach(() => {
        t = makeTmp('dwdaW')
        envFile = path.join(t.dir, '.env')
        fs.writeFileSync(envFile, 'X=1\n')
        logFile = path.join(t.dir, 'w', 'agent_a1.log')
    })
    afterEach(() => {
        t.cleanup()
    })
    //usageOf, 金鑰之用量: rolling 之百分比 = 10 + 序號(1 起; 據以辨認列出者為哪一把)、monthly 由 mon 給定; hot 之鍵 ⇒ rolling 99
    let usageOf = (keys, mon, hot = []) => (key) => {
        let i = keys.indexOf(key)
        let usage = { rolling: { status: 'ok', percent: hot.includes(key) ? 99 : 11 + i, resetsAt: '2026-12-05T00:00:00.000Z' } }
        if (mon[key] !== undefined) {
            usage.monthly = mon[key]
        }
        return { ok: true, usage }
    }
    let dispatchKey = async (f, agents = { node: { kind: 'opencode', id: GO, fallback: [{ kind: 'opencode', id: FREE }] } }, slot) => {
        let r = await makeDispatch({ agents, skillsRoot: 'x', envFile, cwd: t.dir, inject: { wda: f.wda } })('node', { prompt: 'p', tag: 'r001_n_a1', logFile, ...(slot === undefined ? {} : { slot }) })
        let used = f.calls.filter((c) => c.startsWith('dispatchOpencode:') && c !== 'dispatchOpencode:-').map((c) => c.slice('dispatchOpencode:'.length))
        return { r, used }
    }
    let rowsOf = async (f, agents) => {
        let q = await checkQuota({ agents, skillsRoot: 'x', envFile, inject: { wda: f.wda } })
        return Object.fromEntries(q.rows.map((r) => [r.role, r]))
    }
    let rollingOf = (row) => (row.windows.find((w) => w.label === 'rolling') || {}).percent
    let GOMIX = { node: { kind: 'opencode', id: GO, mix: [{ kind: 'opencode', id: GO }] } }
    let MON = { [K1]: { status: 'ok', percent: 1, resetsAt: '2026-12-10T00:00:00.000Z' }, [K2]: { status: 'ok', percent: 2, resetAt: '2026-12-20T00:00:00.000Z' }, [K3]: { status: 'ok', percent: 3, resetsAt: '2026-12-15T00:00:00.000Z' } }

    it('【W1】派工與起跑前之兩列皆依 orderGoKeys 之回傳取第一把可用者:包裝為「清單之反序」⇒ 三處皆取第 3 把;判定物件逐把為 { monthlyResetsAt }(舊名 resetAt 亦收);呼叫次數 = 處數', async () => {
        let K = [K1, K2, K3]
        let ord = []
        let rev = {
            orderGoKeys: (decs) => {
                ord.push(decs)
                return decs.map((d, i) => i).reverse()
            },
        }
        let f = fullWda({ usage: usageOf(K, MON), pure: rev })
        let a = await dispatchKey(f)
        assert.deepEqual(a.used, [K3], '派工: 反序之第一把')
        assert.deepEqual(ord, [[{ monthlyResetsAt: '2026-12-10T00:00:00.000Z' }, { monthlyResetsAt: '2026-12-20T00:00:00.000Z' }, { monthlyResetsAt: '2026-12-15T00:00:00.000Z' }]], '派工: 呼叫一次、判定物件')
        ord.length = 0
        let rows = await rowsOf(fullWda({ usage: usageOf(K, MON), pure: rev }), GOMIX)
        assert.deepEqual([rollingOf(rows.node), rollingOf(rows['node.mix[0]'])], [13, 13], '起跑前之兩列: 反序之第一把(第 3 把)')
        assert.equal(ord.length, 2, '起跑前: 主條目之列與 mix 之項之列各一次')
        //對照: 真實之 orderGoKeys(月額度最早者 = 第 1 把)⇒ 三處皆取第 1 把(上案之結果確由包裝決定)
        let g = fullWda({ usage: usageOf(K, MON) })
        assert.deepEqual((await dispatchKey(g)).used, [K1])
        let rows2 = await rowsOf(fullWda({ usage: usageOf(K, MON) }), GOMIX)
        assert.deepEqual([rollingOf(rows2.node), rollingOf(rows2['node.mix[0]'])], [11, 11])
    })

    it('【W1】達門檻者之判定物件為 null 且不選(即使排在首位);全部皆達門檻 ⇒ 派工不派(走備援)、主條目之列為第 1 把、mix 之項為最後一把(同改前)', async () => {
        let K = [K1, K2, K3]
        let ord = []
        let rev = {
            orderGoKeys: (decs) => {
                ord.push(decs)
                return decs.map((d, i) => i).reverse()
            },
        }
        let a = await dispatchKey(fullWda({ usage: usageOf(K, MON, [K3]), pure: rev }))
        assert.deepEqual(a.used, [K2], '第 3 把達門檻 ⇒ 反序之下一把')
        assert.equal(ord[0][2], null, '達門檻者之判定物件為 null')
        let all = await dispatchKey(fullWda({ usage: usageOf(K, MON, K) }))
        assert.deepEqual([all.used, all.r.agent.model, all.r.tried[0].quota], [[], FREE, true])
        let rows = await rowsOf(fullWda({ usage: usageOf(K, MON, K) }), GOMIX)
        assert.deepEqual([rows.node.windows.length > 0, rows['node.mix[0]'].windows.length > 0], [true, true])
        //皆 99 ⇒ 以 monthly 之百分比辨認(第 1 把 1、最後一把 3)
        let monPct = (row) => row.windows.find((w) => w.label === 'monthly').percent
        assert.deepEqual([monPct(rows.node), monPct(rows['node.mix[0]'])], [1, 3])
    })

    it('【W2】金鑰清單經 splitKeys:分號與逗號皆為分隔、修剪空白、去空項 ⇒ 依序查 A、B、C(派工與起跑前之兩列);包裝之 splitKeys 之回傳即為所用之清單(收到金鑰檔之原值)', async () => {
        let A = 'oc_go_SPLIT_00000000000A'
        let B = 'oc_go_SPLIT_00000000000B'
        let C = 'oc_go_SPLIT_00000000000C'
        let raw = ` ${A}; ${B},${C} ,,;`
        let f = fullWda({ env: { OPENCODE_GO_KEYS: raw } })
        await dispatchKey(f)
        assert.deepEqual(f.calls.filter((c) => c.startsWith('usage:')), [`usage:${A}`, `usage:${B}`, `usage:${C}`])
        let g = fullWda({ env: { OPENCODE_GO_KEYS: raw } })
        await rowsOf(g, GOMIX)
        assert.deepEqual(g.calls.filter((c) => c.startsWith('usage:')), [A, B, C, A, B, C].map((k) => `usage:${k}`))
        //包裝: 回傳別的清單 ⇒ 所查者即該清單(接線, 非本庫另拆)
        let sp = []
        let Z = ['oc_go_SPLIT_0000000000Z1', 'oc_go_SPLIT_0000000000Z2']
        let wrap = {
            splitKeys: (v, ...rest) => {
                sp.push([v, rest.length])
                return { keys: Z.slice(), hasSemicolon: false }
            },
        }
        let h = fullWda({ env: { OPENCODE_GO_KEYS: raw }, pure: wrap })
        await dispatchKey(h)
        assert.deepEqual(h.calls.filter((c) => c.startsWith('usage:')), Z.map((k) => `usage:${k}`))
        let h2 = fullWda({ env: { OPENCODE_GO_KEYS: raw }, pure: wrap })
        await rowsOf(h2, GOMIX)
        assert.deepEqual(h2.calls.filter((c) => c.startsWith('usage:')), [...Z, ...Z].map((k) => `usage:${k}`))
        assert.deepEqual(sp, [[raw, 0], [raw, 0], [raw, 0]], 'splitKeys 收到金鑰檔之原值(只給一個引數: 分號視同逗號之預設)')
    })

    it('【W2】金鑰變數不在檔內(值為 undefined)⇒ 空清單:派工記「未提供」而走備援、起跑前 mix 之項記「未提供金鑰」(同改前)', async () => {
        let f = fullWda({ env: { OTHER: 'x' } })
        let a = await dispatchKey(f)
        assert.equal(a.r.tried[0].error, `OPENCODE_GO_KEYS 未提供(${envFile})`)
        assert.equal(a.r.agent.model, FREE)
        let rows = await rowsOf(fullWda({ env: { OTHER: 'x' } }), GOMIX)
        assert.equal(rows['node.mix[0]'].note, '未提供金鑰')
        assert.deepEqual(rows.node.windows, [])
        assert.deepEqual(wdaPure().splitKeys(undefined).keys, [], '前提: 真實之 splitKeys(undefined) 為空清單(同改前之 String(undefined || \'\') 拆出者)')
    })

    it('【W3】antigravity 之群組候選經 agyGroupsOf(派工時之守門、起跑前主條目之列、mix 之項之列):包裝為「Custom Group」⇒ 三處皆只看該群組之視窗', async () => {
        let NEON = 'gemini-4-neon-high'
        let wins = [{ label: '5小時(Custom Group)', scope: 'Custom Group', usedPercent: 99 }, { label: '5小時(Gemini Models)', scope: 'Gemini Models', usedPercent: 10 }]
        let ag = []
        let wrap = {
            agyGroupsOf: (m) => {
                ag.push(m)
                return ['Custom Group']
            },
        }
        let mixAg = { node: { kind: 'opencode', id: GO, mix: [{ kind: 'antigravity', model: NEON }] } }
        //派工時之守門: 包裝 ⇒ Custom Group 99% 擋下而改走主條目; 真實 ⇒ Gemini Models 10% 照派
        let a = await dispatchKey(fullWda({ agyWin: wins, pure: wrap }), mixAg, 0)
        assert.deepEqual([a.r.agent.kind, a.r.tried[0].quota], ['opencode', true])
        let b = await dispatchKey(fullWda({ agyWin: wins }), mixAg, 0)
        assert.equal(b.r.agent.kind, 'antigravity')
        //起跑前 mix 之項之列與主條目之列
        let rows = await rowsOf(fullWda({ agyWin: wins, pure: wrap }), mixAg)
        assert.deepEqual(rows['node.mix[0]'].windows, [{ label: '5小時(Custom Group)', percent: 99, resetAt: null }])
        let main = await rowsOf(fullWda({ agyWin: wins, pure: wrap }), { node: { kind: 'antigravity', model: NEON } })
        assert.deepEqual([main.node.windows.map((w) => w.label), main.node.blocked], [['5小時(Custom Group)'], true])
        let main2 = await rowsOf(fullWda({ agyWin: wins }), { node: { kind: 'antigravity', model: NEON } })
        assert.deepEqual([main2.node.windows.map((w) => w.label), main2.node.blocked], [['5小時(Gemini Models)'], false])
        assert.ok(ag.length >= 3 && ag.every((m) => m === NEON), `包裝收到條目之 model(實收 ${ag.length} 次)`)
    })

    it('【S1】subWindowsOf:antigravity 未給 groupsOf 或非函數 ⇒ 拋固定訊息;codex 不用 groupsOf(三引數與四引數結果相同,不呼叫之)', () => {
        let ws = [{ label: 'a', scope: 'Gemini Models', usedPercent: 5 }, { label: 'b', usedPercent: 6 }, { label: 'c', scope: 'sol', usedPercent: 7 }]
        for (let g of [undefined, null, 'agyGroupsOf', {}, 1]) {
            assert.throws(() => subWindowsOf('antigravity', 'gemini-4-neon-high', ws, g), (e) => e.message === GROUPS_MSG, String(g))
        }
        let boom = () => {
            throw new Error('groupsOf must not be called for codex')
        }
        let three = subWindowsOf('codex', 'gpt-6.2-sol', ws)
        assert.deepEqual(three, [{ label: 'b', percent: 6, resetAt: null }, { label: 'c', percent: 7, resetAt: null }])
        assert.deepEqual(subWindowsOf('codex', 'gpt-6.2-sol', ws, boom), three)
        assert.deepEqual(subWindowsOf('antigravity', 'gemini-4-neon-high', ws, wdaPure().agyGroupsOf).map((w) => w.label), ['a'])
    })

    it('【O1】選鑰之次序(真實之 orderGoKeys;三處同一結果):無法解析者排後、同一時刻之不同寫法依清單之順序、舊欄名亦收、最早者達門檻或被限流則除外', async () => {
        let K = [K1, K2, K3, K4]
        let mon = {
            [K1]: { status: 'ok', percent: 1, resetsAt: 'not-a-date' },
            [K2]: { status: 'ok', percent: 2, resetAt: '2026-12-12T00:00:00.000Z' },
            [K3]: { status: 'ok', percent: 3, resetsAt: '2026-12-12T08:00:00+08:00' },
            [K4]: { status: 'ok', percent: 4, resetsAt: '2026-12-01T00:00:00.000Z' },
        }
        let three = async (usage) => {
            let a = await dispatchKey(fullWda({ env: { OPENCODE_GO_KEYS: K.join(',') }, usage }))
            let rows = await rowsOf(fullWda({ env: { OPENCODE_GO_KEYS: K.join(',') }, usage }), GOMIX)
            return [K.indexOf(a.used[0]) + 1, rollingOf(rows.node) - 10, rollingOf(rows['node.mix[0]']) - 10]
        }
        assert.deepEqual(await three(usageOf(K, mon, [K4])), [2, 2, 2], '第 4 把最早而達門檻 ⇒ 第 2 把(與第 3 把同一時刻、清單在前)')
        assert.deepEqual(await three(usageOf(K, mon)), [4, 4, 4], '皆可用 ⇒ 最早之第 4 把')
        let lim = (key) => (k) => ({ ...usageOf(K, mon, [K4])(k), ...(k === key ? { limited: true } : {}) })
        assert.deepEqual(await three(lim(K2)), [3, 3, 3], '第 2 把被限流 ⇒ 同一時刻之第 3 把')
        let only1 = (k) => (k === K1 ? usageOf(K, mon)(k) : usageOf(K, mon, [K2, K3, K4])(k))
        assert.deepEqual(await three(only1), [1, 1, 1], '只剩無法解析之第 1 把 ⇒ 第 1 把')
        assert.ok(Date.parse('2026-12-12T00:00:00.000Z') === Date.parse('2026-12-12T08:00:00+08:00') && '2026-12-12T08:00:00+08:00' > '2026-12-12T00:00:00.000Z', '前提: 同一時刻而字串不同')
    })
})

describe('w-dispatch-ai 版本不足:命令列與工具之入口(X1、X2)', function () {
    this.timeout(300000)
    let t
    let root
    let stub
    //OLD_STUB, 舊版之派工套件(沒有三個純函數; I/O 函數不派工)
    let OLD_STUB = 'module.exports = { providers: [], readEnvFile: () => ({}), dispatchOpencode: async () => ({ ok: false, error: \'stub\' }), getQuotaClaude: async () => ({ ok: true, windows: [] }) }\n'
    let ENTRIES = [
        ['g_rsi.mjs --mode dry', ['src', 'cli', 'rsi.mjs'], ['--mode', 'dry']],
        ['g_rsi.mjs --mode round', ['src', 'cli', 'rsi.mjs'], ['--mode', 'round']],
        ['g_rsi.mjs --mode init', ['src', 'cli', 'rsi.mjs'], ['--mode', 'init']],
        ['g_rsi.mjs --mode board', ['src', 'cli', 'rsi.mjs'], ['--mode', 'board']],
        ['tools/searchMap.mjs', ['src', 'tools', 'searchMap.mjs'], []],
        ['tools/briefPreview.mjs', ['src', 'tools', 'briefPreview.mjs'], []],
        ['tools/armInactive.mjs', ['src', 'tools', 'armInactive.mjs'], []],
        ['tools/exposure.mjs', ['src', 'tools', 'exposure.mjs'], []],
        ['tools/formSet.mjs', ['src', 'tools', 'formSet.mjs'], []],
        ['tools/rankCompare.mjs', ['src', 'tools', 'rankCompare.mjs'], []],
        ['tools/quota.mjs', ['src', 'tools', 'quota.mjs'], []],
        ['tools/smokeDispatch.mjs', ['src', 'tools', 'smokeDispatch.mjs'], []],
    ]
    //listOf, 夾下之全部檔(相對路徑、已排序): 供「狀態根不被寫」之比對
    let listOf = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).map(String).sort() : [])
    before(() => {
        t = makeTmp('dwdaX')
        root = makeSynthProject(t.dir, 'p', {}).root
        stub = path.join(root, 'skills', 'node_modules', 'w-dispatch-ai', 'index.cjs')
    })
    after(() => {
        t.cleanup()
    })

    for (let [name, rel, args] of ENTRIES) {
        it(`【X1】${name}:舊版之派工套件 ⇒ 標準輸出只印一列 ERROR <固定訊息>、離開碼 2、不印堆疊、狀態根不被寫`, () => {
            fs.writeFileSync(stub, OLD_STUB, 'utf8')
            let before0 = listOf(path.join(root, 'rsi'))
            let r = runEntry(root, rel, args)
            assert.deepEqual([r.status, r.out], [2, [`ERROR ${MSG}`]], `${r.status} ${r.out.join(' | ')} ${r.err.slice(0, 400)}`)
            assert.ok(!/\n\s+at /.test(r.err), `標準錯誤不含堆疊: ${r.err.slice(0, 400)}`)
            assert.deepEqual(listOf(path.join(root, 'rsi')), before0)
        })
    }

    it('【X2】對照: 其他錯誤(派工套件載入即拋)照舊拋出 —— 組裝專案之入口與 tools/quota、tools/smokeDispatch 皆非 2、帶堆疊、不印 ERROR 一列', () => {
        fs.writeFileSync(stub, 'throw new Error(\'boom-load\')\n', 'utf8')
        for (let [name, rel, args] of [ENTRIES[0], ENTRIES[10], ENTRIES[11]]) {
            let r = runEntry(root, rel, args)
            assert.ok(r.status !== 0 && r.status !== 2, `${name}: status ${r.status}`)
            assert.ok(r.err.includes('boom-load') && /\n\s+at /.test(r.err), `${name}: ${r.err.slice(0, 400)}`)
            assert.deepEqual(r.out.filter((x) => x.startsWith('ERROR')), [], name)
        }
    })

    it('【X1】對照: 三者齊備之派工套件 ⇒ g_rsi.mjs --mode dry 與 tools/quota.mjs 照常結束(離開碼 0、不印版本之訊息;上列之失敗確由缺函數造成)', () => {
        fs.writeFileSync(stub, `module.exports = { ${WDA_PURE_CJS} providers: [], readEnvFile: () => ({}), dispatchOpencode: async () => ({ ok: false, error: 'stub' }), getQuotaClaude: async () => ({ ok: true, windows: [] }) }\n`, 'utf8')
        for (let [name, rel, args] of [ENTRIES[0], ENTRIES[10]]) {
            let r = runEntry(root, rel, args)
            assert.equal(r.status, 0, `${name}: ${r.out.join(' | ')} ${r.err.slice(0, 400)}`)
            assert.ok(!r.out.join('\n').includes(MSG), name)
        }
    })

    //smokeDispatch 之建派工器在本版改包於 try(版本不足之訊息); 其成功路徑傳給派工器之設定(金鑰檔、工作目錄、起跑之用量門檻)以實跑守住
    it('【X3】tools/smokeDispatch.mjs 之成功路徑:金鑰取自設定之金鑰檔、工作目錄為專案根、用量門檻取 rsi.preflight.quotaMaxPercent(低於用量 ⇒ 不派;高於 ⇒ 派)', () => {
        let fpCalls = path.join(root, 'wda_calls.jsonl')
        let fpSt = path.join(root, 'settings.json')
        let stText = fs.readFileSync(fpSt, 'utf8')
        let envText = fs.readFileSync(path.join(root, '.env'), 'utf8')
        //派工之標準輸出 450 字(各 3 字皆不同): 末段為最後 300 字, 不加省略記號
        let stdout = Array.from({ length: 150 }, (_, i) => String(i).padStart(3, '0')).join('')
        let run = (quotaMaxPercent) => {
            let st = JSON.parse(stText)
            st.rsi.preflight = { quotaMaxPercent }
            fs.writeFileSync(fpSt, JSON.stringify(st), 'utf8')
            fs.rmSync(fpCalls, { force: true })
            let r = runEntry(root, ['src', 'tools', 'smokeDispatch.mjs'], ['node'])
            let calls = fs.existsSync(fpCalls) ? fs.readFileSync(fpCalls, 'utf8').split('\n').filter(Boolean).map((x) => JSON.parse(x)) : []
            return { r, calls, line: r.out.find((x) => x.startsWith('[node] ok ')) || '' }
        }
        try {
            fs.writeFileSync(path.join(root, '.env'), 'k-smoke', 'utf8')
            fs.writeFileSync(stub, [
                'const fs = require(\'fs\')',
                `const rec = (x) => fs.appendFileSync(${JSON.stringify(fpCalls)}, JSON.stringify(x) + '\\n')`,
                `module.exports = { ${WDA_PURE_CJS}`,
                '    providers: [{ id: \'ocgo:opencode-go/deepseek-v4.1-flash\', provider: \'opencode-go\', envVar: \'OPENCODE_GO_KEYS\', model: \'m\' }],',
                '    readEnvFile: (fp) => ({ OPENCODE_GO_KEYS: fs.readFileSync(fp, \'utf8\') }),',
                '    opencodeGoUsage: async () => ({ ok: true, usage: { monthly: { percent: 60, resetsAt: \'2026-01-01T00:00:00Z\' } } }),',
                `    dispatchOpencode: async (prompt, opts) => { rec({ key: opts.key, cwd: opts.cwd }); return { ok: true, stdout: '${stdout}' } },`,
                '}',
                '',
            ].join('\n'), 'utf8')
            let low = run(50)
            assert.equal(low.r.status, 0, low.r.err.slice(0, 400))
            assert.deepEqual(low.calls, [], '用量 60% 達門檻 50% ⇒ 不派')
            assert.ok(low.line.startsWith('[node] ok false ') && low.line.includes('用量已達 50%'), low.line)
            assert.ok(low.r.out.map((x) => x.trim()).includes('[node] stdout 末段:'), `沒有標準輸出者末段為空: ${low.r.out.join('|').slice(0, 400)}`)
            let high = run(70)
            assert.equal(high.r.status, 0, high.r.err.slice(0, 400))
            assert.deepEqual(high.calls.map((c) => [c.key, path.resolve(c.cwd).toLowerCase()]), [['k-smoke', path.resolve(root).toLowerCase()]])
            assert.ok(high.line.startsWith('[node] ok true '), high.line)
            assert.ok(high.r.out.includes(`[node] stdout 末段: ${stdout.slice(-300)}`), high.r.out.join('|').slice(0, 800))
        }
        finally {
            fs.writeFileSync(fpSt, stText, 'utf8')
            fs.writeFileSync(path.join(root, '.env'), envText, 'utf8')
        }
    })
})
