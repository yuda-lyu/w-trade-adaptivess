import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { pathToFileURL, fileURLToPath } from 'url'
import { writeSynthLedger } from './synthLedger.mjs'
import { writeSynthLib } from './synthLib.mjs'
import { wdaPure, WDA_PURE_CJS } from './wdaPure.mjs'


//測試用(unit-latePath; 規則 R-PKG-18): 相對路徑於呼叫當下定案之單案子行程(process.chdir 為整個行程之狀態 ⇒ 不在測試行程內切換)
//  node test/tools/latePathChild.mjs <空夾> <案名> [src 之夾; 預設本庫之 src]
//  於 <空夾> 下建甲(a)、乙(b)兩夾, 內有同名而內容不同之項目; 於甲夾以相對路徑呼叫, 隨即切到乙夾再使用或等待其完成
//  末列印一列 JSON { bSame: 乙夾之全部檔名與內容是否逐位不變, ...各案所得 }; 期望值在 unit-latePath.test.mjs
let [fdWork, name, fdSrc = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src')] = process.argv.slice(2)
let A = path.join(fdWork, 'a')
let B = path.join(fdWork, 'b')
let load = async (rel) => import(pathToFileURL(path.join(fdSrc, rel)).href)
let put = (fd, rel, text) => {
    fs.mkdirSync(path.dirname(path.join(fd, rel)), { recursive: true })
    fs.writeFileSync(path.join(fd, rel), text)
}
let both = (rel, fn) => {
    put(A, rel, fn('甲'))
    put(B, rel, fn('乙'))
}
let has = (fd, rel) => fs.existsSync(path.join(fd, rel))
let text = (fd, rel) => (has(fd, rel) ? fs.readFileSync(path.join(fd, rel), 'utf8') : null)
//treeOf, 夾內全部檔之相對路徑與內容之雜湊(空夾亦列)
let treeOf = (fd) => {
    let out = []
    let go = (d, pre) => {
        for (let e of fs.readdirSync(d, { withFileTypes: true }).sort((p, q) => (p.name < q.name ? -1 : 1))) {
            if (e.isDirectory()) {
                out.push(`${pre}${e.name}/`)
                go(path.join(d, e.name), `${pre}${e.name}/`)
            }
            else {
                out.push(`${pre}${e.name} ${crypto.createHash('sha1').update(fs.readFileSync(path.join(d, e.name))).digest('hex')}`)
            }
        }
    }
    go(fd, '')
    return out.join('\n')
}
//later, 先於下一個 await 完成之後才回(使被測函數之等待確有跨過切換)
let later = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms))
let msgOf = (fn) => {
    try {
        fn()
        return null
    }
    catch (err) {
        return String(err && err.message)
    }
}
let SECRET = 'zebra-lantern-20481'
let PICK = (mark) => `export const meta = { arms: ['A01_nt'], params: {}, desc: '成品${mark}' }\nexport default function pick(ctx) {\n    return []\n}\n`
//nodeDoc, 有迴圈重跑結果之節點文件(共同儲存區收錄之條件)
let nodeDoc = (id, S) => ({ nodeId: id, round: 1, attempt: 1, status: 'executed', spec: { arms: ['A01_nt'], base: null }, conclusion: { summary: `結論 ${S}` }, harness: { ok: true, summary: [], notes: [], checks: { issues: [] }, score: { S, ladder: 1, flags: { vetoed: false, why: [] } }, raw: null } })

//relSt, 路徑皆為相對者之設定(其餘取本庫之 settings.json)
let relSt = async () => {
    let { getSettings } = await load('cfg.mjs')
    let st = getSettings()
    st.resources = {}
    st.rsi = { ...st.rsi, root: 'rsi', docLimits: false, autoFill: false }
    st.records = { nodeDir: 'rsi/records/nodes', dreamDir: 'rsi/records/dreams', trashDir: 'rsi/records/trash', workDir: 'rsi/work', toolboxDir: 'rsi/toolbox' }
    st.eval = { ...st.eval, ledgerDir: 'led' }
    st.backtest = { privateRoot: 'priv' }
    return st
}

let CASES = {

    //共用工具區: 建立後才切換; 快照、還原(改回、刪除本次新增者)、列出、逐檔檢查與比對基準檔
    toolbox: async (run) => {
        both('tb/README.md', (m) => `${m}之索引 x.txt\n`)
        both('tb/x.txt', (m) => `${m}之工具`)
        put(B, 'tb/only.txt', '乙獨有')
        put(B, 'tb/new.txt', '乙之同名檔')
        put(B, 'st/base.json', '{"乙":1}')
        let { createToolbox } = await load('arsi/toolbox.mjs')
        return run(async () => {
            let abss = []
            let checkFile = ({ abs }) => {
                abss.push(abs)
                return []
            }
            let tb = createToolbox({ dir: 'tb', baselineFile: 'st/base.json', codeOf: ({ src }) => src, checkFile })
            process.chdir(B)
            let names = tb.list().map((f) => f.rel)
            let snap = tb.snapshot()
            put(A, 'tb/x.txt', '改寫')
            put(A, 'tb/new.txt', '本次新增')
            tb.restoreFile(snap, 'x.txt')
            tb.restoreFile(snap, 'new.txt')
            let ins = tb.inspect()
            return { names, x: text(A, 'tb/x.txt'), isNew: has(A, 'tb/new.txt'), isBase: has(A, 'st/base.json'), dir: tb.dir, abss: abss.map((fp) => path.relative(A, fp)), files: ins.files.map((f) => f.rel) }
        })
    },

    //文件儲存: 列出、移入回收夾、寫入; 回傳之路徑維持呼叫端所給之形
    records: async (run) => {
        both('rec/n/n1.json', (m) => JSON.stringify({ nodeId: 'n1', mark: m }))
        both('rec/n/n1.md', (m) => m)
        let { createFileRecords } = await load('arsi/records.mjs')
        return run(async () => {
            let r = createFileRecords({ nodeDir: 'rec/n', dreamDir: 'rec/d', trashDir: 'rec/t' })
            process.chdir(B)
            let marks = r.listNodeDocs().map((d) => d.mark)
            let got = r.getNodeDoc('n1').mark
            let moved = r.removeNodeDoc('n1', '理由')
            r.putDreamDoc({ round: 2, audits: [] })
            return { marks, got, movedHeads: moved.map((fp) => path.dirname(fp)), isMoved: moved.length === 2 && moved.every((fp) => has(A, fp)), isLeft: has(A, 'rec/n/n1.json'), isDream: has(A, 'rec/d/r002.json'), paths: [r.paths.nodeJson('n1'), r.paths.nodeMd('n1'), r.paths.dreamJson(2), r.paths.dreamMd(2)] }
        })
    },

    //執行鎖: 更新心跳與釋放
    lock: async (run) => {
        let { acquireRunLock } = await load('arsi/runner.mjs')
        put(B, 'logs/run.lock', JSON.stringify({ pid: 1, token: '乙' }))
        return run(async () => {
            let lock = acquireRunLock('logs/run.lock')
            let t0 = JSON.parse(text(A, 'logs/run.lock')).beatAt
            process.chdir(B)
            await later()
            lock.beat()
            let t1 = JSON.parse(text(A, 'logs/run.lock')).beatAt
            lock.release()
            return { ok: lock.ok, isBeat: t1 > t0, isLeft: has(A, 'logs/run.lock') }
        })
    },

    //節點與做夢之流程: 工作夾、派工紀錄檔、派工標記; 交給注入函數之路徑為完整路徑, 公開之兩個路徑函數維持原形
    arsi: async (run) => {
        both('w/n1/old.txt', (m) => m)
        let { createArsi } = await load('arsi/arsi.mjs')
        return run(async () => {
            let seen = []
            let docs = {}
            let text0 = () => '文字'
            let dispatch = async (role, o) => {
                await later()
                seen.push(path.relative(A, o.logFile), has(A, 'run/n1.json'))
                fs.writeFileSync(path.join(path.dirname(o.logFile), role === 'node' ? 'node.json' : 'dream.json'), '{}')
                return { ok: true, agent: { kind: 'fake', model: 'm' } }
            }
            let arsi = createArsi({
                records: { getNodeDoc: () => null, putNodeDoc: (d) => d, getDreamDoc: (r) => docs[r] || null, putDreamDoc: (d) => d },
                dispatch,
                verify: async ({ workDir }) => {
                    seen.push(path.relative(A, workDir))
                    return { ok: true, score: { S: 1, ladder: 1, flags: { vetoed: false, why: [] } } }
                },
                texts: { nodeBrief: text0, nodePrompt: text0, nodeTemplate: () => ({}), dreamBrief: text0, dreamPrompt: text0, dreamTemplate: () => ({}) },
                workDir: 'w',
                runningDir: 'run',
            })
            process.chdir(B)
            await arsi.runNode({ nodeId: 'n1', spec: { arms: ['A'] }, round: 1, task: { prepare: (wd) => seen.push(path.relative(A, wd)) } })
            await arsi.runDream({ round: 1, nodeIds: [] })
            return { seen, node: fs.readdirSync(path.join(A, 'w/n1')).sort(), dream: has(A, 'w/dream_r001') ? fs.readdirSync(path.join(A, 'w/dream_r001')).sort() : null, isRunning: has(A, 'run'), dirs: [arsi.nodeWorkDir('n1'), arsi.dreamWorkDir(1)] }
        })
    },

    //派工器: 工作根於建立當下定案、派工紀錄檔於派工當下定案
    dispatch: async (run) => {
        both('log/x.log', (m) => `${m}之舊紀錄\n`)
        both('proj/p.txt', (m) => m)
        let { makeDispatch } = await load('arsi/dispatchers.mjs')
        return run(async () => {
            let cwds = []
            let dispatchClaude = async (prompt, opts) => {
                await later()
                cwds.push(path.relative(A, opts.cwd))
                opts.onStdout('輸出甲')
                return { ok: true, stdout: 'DONE' }
            }
            let wda = { ...wdaPure(), providers: [], readEnvFile: () => ({}), dispatchClaude }
            let d = makeDispatch({ agents: { node: { kind: 'claude', model: 'm' } }, cwd: 'proj', inject: { wda } })
            process.chdir(B)
            process.chdir(A)
            let p = d('node', { prompt: 'p', tag: 't', logFile: 'log/x.log' })
            process.chdir(B)
            let r = await p
            return { ok: r.ok, cwds, isLogged: text(A, 'log/x.log').endsWith('輸出甲') }
        })
    },

    //派工套件與金鑰檔: 相對之技能根可載入; 錯誤訊息之遮罩於建立當下定案(用到才讀)
    dispatchRoot: async (run) => {
        let STUB = `module.exports = { ${WDA_PURE_CJS} providers: [], readEnvFile: (fp) => ({ OPENCODE_GO_KEYS: require('fs').readFileSync(fp, 'utf8').trim() }) }\n`
        both('skills/node_modules/w-dispatch-ai/index.js', () => STUB)
        put(A, '.env', `${SECRET}\n`)
        put(B, '.env', 'other-secret-77\n')
        let { makeDispatch, makeErrText, checkQuota } = await load('arsi/dispatchers.mjs')
        return run(async () => {
            let agents = { node: { kind: 'claude', model: 'm' } }
            let err = msgOf(() => makeDispatch({ agents, skillsRoot: 'skills', envFile: '.env' }))
            let q = await checkQuota({ agents: {}, skillsRoot: 'skills', envFile: '.env' }).catch((e) => String(e && e.message))
            let errText = makeErrText({ skillsRoot: 'skills', envFile: '.env' })
            process.chdir(B)
            return { err, isQuota: q.ok === true, masked: errText(new Error(`失敗 ${SECRET}`)) }
        })
    },

    //等待一次執行結束: 事件檔與鎖檔
    wait: async (run) => {
        both('ev.jsonl', (m) => (m === '甲' ? '' : `${JSON.stringify({ at: new Date().toISOString(), event: 'run-failed', by: '乙' })}\n`))
        let { waitRunEnd } = await load('arsi/waitEnd.mjs')
        return run(async () => {
            let prints = []
            let p = waitRunEnd({ fpEvents: 'ev.jsonl', fpLock: 'run.lock', since: 0, timeoutMs: 20000, pollMs: 10, print: (s) => prints.push(s) })
            process.chdir(B)
            put(A, 'ev.jsonl', `${JSON.stringify({ at: new Date().toISOString(), event: 'run-done', by: '甲' })}\n`)
            return { code: await p, prints: prints.map((s) => JSON.parse(s.slice(4)).by) }
        })
    },

    //建帳本: 策略庫、外部序列夾、輸出夾; 帳本所記與訊息維持原字串
    buildLedger: async (run) => {
        writeSynthLib(path.join(A, 'lib'), { n: 4 })
        put(B, 'lib/ohlc/SYN_1day.json', '[]')
        put(A, 'ser/alpha.json', JSON.stringify([{ time: '2020-03-01T00:00:00', value: 1.5 }]))
        put(B, 'ser/beta.json', '[]')
        put(B, 'out/meta.json', '{"乙":1}')
        let { buildLedger } = await load('eval/ledgerBuild.mjs')
        return run(async () => {
            let logs = []
            let p = buildLedger({ libraryRoot: 'lib', keyOhlc: 'SYN_1day', barHours: 24, endTime: '2021-12-01T00:00:00', outDir: 'out', seriesDir: 'ser', seriesOffGridMax: 1, unit: { rule: { stepSize: 0.001, minQty: 0.001, minNotional: 20 }, buffer: 0.1, uIni: 1e12 }, log: (s) => logs.push(s) })
            process.chdir(B)
            let m = await p.catch((err) => ({ err: String(err && err.message) }))
            return { err: m.err || null, n: m.nStrategies, seriesNames: m.seriesNames, root: m.libraryRoot, isOut: has(A, 'out/meta.json'), tail: logs.length ? logs[logs.length - 1].split(' → ')[1] : null }
        })
    },

    //帳本之延遲讀取之欄(因子、外部序列): 聚合入口之 loadLedger
    loadLedger: async (run) => {
        writeSynthLedger(path.join(A, 'led'), { n: 6, nBars: 300, seed: 3, series: ['alpha'] })
        writeSynthLedger(path.join(B, 'led'), { n: 6, nBars: 300, seed: 4, series: ['alpha'] })
        //bad: meta 之欄型態不合之帳本 —— 其錯誤訊息帶呼叫端所給之資料夾字串
        writeSynthLedger(path.join(A, 'bad'), { n: 6, nBars: 300, seed: 5 })
        let fpMeta = path.join(A, 'bad', 'meta.json')
        fs.writeFileSync(fpMeta, JSON.stringify({ ...JSON.parse(fs.readFileSync(fpMeta, 'utf8')), seriesNames: 'x' }), 'utf8')
        let W = (await load('WTradeAdaptivess.mjs')).default
        let { loadLedger } = await load('eval/ledger.mjs')
        return run(async () => {
            let msgs = [W.loadLedger, loadLedger].map((f) => msgOf(() => f('noLed')))
            let bad = msgOf(() => W.loadLedger('bad'))
            let L = W.loadLedger('led')
            let full = W.loadLedger(path.join(A, 'led'))
            process.chdir(B)
            let err = msgOf(() => L.fac)
            let isSame = (k) => err === null && Buffer.from(L[k].buffer).equals(Buffer.from(full[k].buffer))
            return { err, isFac: isSame('fac'), isSer: isSame('ser'), dir: L.dir, isFull: full.dir === path.join(A, 'led'), isMsg: msgs[0] !== null && msgs[0] === msgs[1], bad }
        })
    },

    //共同儲存區: 節點文件、工作夾、狀態根; 回傳之儲存區路徑維持原形
    pickStore: async (run) => {
        let ids = ['aaaaaaaaaaaaaaa1', 'bbbbbbbbbbbbbbb2']
        ids.forEach((id, i) => {
            put(A, `rsi/records/nodes/${id}.json`, JSON.stringify(nodeDoc(id, 10.5 + i)))
            both(`rsi/work/${id}/pick.mjs`, (m) => PICK(m))
        })
        put(B, `rsi/records/nodes/${ids[1]}.json`, JSON.stringify(nodeDoc(ids[1], -3)))
        both('led/meta.json', (m) => JSON.stringify({ key: m }))
        let st = { ...(await relSt()), FD_ROOT: '.' }
        let { buildPickStore } = await load('domain/pickStore.mjs')
        return run(async () => {
            let p = buildPickStore(st)
            process.chdir(B)
            let r = await p.catch((err) => ({ err: String(err && err.message) }))
            return { err: r.err || null, n: r.n, dir: r.dir, picks: ids.map((id) => text(A, `rsi/picks/${id}/pick.mjs`) === PICK('甲')), desc: ids.map((id) => (has(A, `rsi/picks/${id}/info.json`) ? JSON.parse(text(A, `rsi/picks/${id}/info.json`)).design.desc : null)), file: has(A, 'rsi/picks/index.json') ? JSON.parse(text(A, 'rsi/picks/index.json')).items.map((x) => x.files.pick).sort() : null, doc: has(A, 'rsi/picks/index.json') ? JSON.parse(text(A, 'rsi/picks/index.json')).items.map((x) => x.files.doc).sort() : null }
        })
    },

    //任務書文字: 守則檔、共同儲存區之總表
    texts: async (run) => {
        both('sgud/proc/guide_node.md', (m) => `# t\n\n- ${m}之守則\n`)
        put(A, 'rsi/picks/INDEX.md', '甲')
        let { makeTexts } = await load('domain/texts.mjs')
        let st = await relSt()
        return run(async () => {
            let tx = makeTexts({ st, FD_ROOT: '.' })
            process.chdir(B)
            let arm = { id: 'A04_act', layer: 'A', layerName: 'A 資格', title: '活躍度', desc: '近期有進場者', grid: null }
            let s = tx.nodeBrief({ workDir: path.join(A, 'rsi', 'work', 'nodeX'), task: { goal: 'g', type: 'explore', claim: null, arms: [arm], base: null, refs: [], direction: null, toolbox: null, trial: null }, round: 1, nodeId: 'nodeX', attempt: 1 })
            return { isA: s.includes('- 甲之守則'), isB: s.includes('- 乙之守則'), isStore: s.includes('動手前先看共同儲存區之總表'), isWork: s.includes('rsi/work/nodeX/node.json') }
        })
    },

    //重跑驗證: 專案根與設定內之路徑於建立當下定案、工作夾於呼叫當下定案; 第三次之評估回成功(替身之績效), 走到操作紀錄之掃描(以設定之工作夾之根辨認)
    verify: async (run) => {
        let metrics = { selHash: 'h', op: { eqYr: { mean: 1, min: 1, byPhase: [1] }, monthlyOrders: { mean: 1 }, peakHold: { max: 1 } }, fresh: {}, sel: { sizeMax: 1, longRatio: 0.5, tags: [] }, null: null }
        both('g_eval.mjs', (m) => `import fs from 'fs'\nlet i = process.argv.indexOf('--out')\nlet ok = process.env.LP_EVAL_OK === '1'\nfs.writeFileSync(process.argv[i + 1], JSON.stringify(ok ? { ok, pickMeta: { arms: ['A01_nt'] }, metrics: ${JSON.stringify(metrics)}, score: { S: 1 } } : { ok, error: '評估器${m}' }))\n`)
        put(A, 'w/n1/agent_a1.log', `${JSON.stringify({ type: 'tool_use', part: { state: { input: { command: 'ls rsi/work' } } } })}\n`)
        both('w/n1/pick.mjs', (m) => PICK(m))
        both('w/n1/harness_full.json', (m) => JSON.stringify({ ok: false, error: `舊結果${m}` }))
        let { makeVerify } = await load('domain/verify.mjs')
        let st = await relSt()
        return run(async () => {
            let verify = makeVerify({ st, FD_ROOT: '.', layerOfSpec: () => 'A' })
            process.chdir(B)
            let q = { nodeId: 'n1', spec: { arms: ['A01_nt'], base: null } }
            //專案根
            let r1 = await verify({ ...q, workDir: path.join(A, 'w', 'n1') })
            //工作夾
            process.chdir(A)
            let p = verify({ ...q, workDir: 'w/n1' })
            process.chdir(B)
            let r2 = await p
            //設定內之路徑
            process.env.LP_EVAL_OK = '1'
            let r3 = await verify({ ...q, workDir: path.join(A, 'w', 'n1') })
            return { err1: r1.error, err2: r2.error, scan: (r3.issues || []).filter((s) => s.startsWith('存取其他節點')), evalJson: r3.evalJson || r3.error }
        })
    },

    //總組裝: 狀態根、紀錄夾、帳本夾、生效目錄之寫出位置; 呼叫端之設定物件不改、訊息維持原字串
    project: async (run) => {
        both('led/meta.json', (m) => JSON.stringify({ key: m }))
        put(B, 'rsi/ARMS_BOARD.md', '乙之看板')
        let { makeProject } = await load('domain/domain.mjs')
        let st = await relSt()
        let before = JSON.stringify(st)
        return run(async () => {
            let inject = { dispatch: async () => ({ ok: false }), gate: null, catalogFile: 'cat/catalog.json' }
            let err = msgOf(() => makeProject({ ...st, eval: { ...st.eval, ledgerDir: 'noLed' } }, inject))
            let P = makeProject(st, inject)
            process.chdir(B)
            P.rsi.init()
            P.records.putNodeDoc({ nodeId: 'n1', round: 1 })
            P.writeBoard()
            return { err, isBoard: has(A, 'rsi/ARMS_BOARD.md'), isDoc: has(A, 'rsi/records/nodes/n1.json'), isCat: has(A, 'cat/catalog.json'), isTree: has(A, 'rsi/tree'), isSame: P.st === st && JSON.stringify(st) === before }
        })
    },
}

fs.mkdirSync(A, { recursive: true })
fs.mkdirSync(B, { recursive: true })
let out = await CASES[name](async (fn) => {
    let before = treeOf(B)
    process.chdir(A)
    let r = await fn()
    return { bSame: treeOf(B) === before, ...r }
})
process.chdir(fdWork)
console.log(JSON.stringify(out))
