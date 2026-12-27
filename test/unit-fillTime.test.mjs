import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { pathToFileURL } from 'url'
import { getSettings } from '../src/cfg.mjs'
import { makeProject } from '../src/domain/domain.mjs'
import { TIME_HEAD, timeNoteOf, sideActNoteOf } from '../src/domain/verify.mjs'
import { TIME_STAT_VERSION } from '../src/eval/timeStat.mjs'
import { specHash } from '../src/engineApi.mjs'
import * as FP from '../src/domain/fillPlan.mjs'
import * as FK from '../src/domain/fillKeys.mjs'
import { makeTmp, FD_ROOT } from './tools/synthLedger.mjs'
import { makeSynthProject, runEntry } from './tools/synthProject.mjs'


//時間誤差之補入(規則 R-EV-64): 評估於加入時間誤差之前(或統計之版本較舊)之節點, 以 g_rsi.mjs --mode fill 補入 nullSideAct.time 與 nullSideGeo.time
//  規格之句: 只有 --mode fill 計畫本項(輪末之附算與 extFill 不計畫, 其計畫之形不變); 與擴充診斷之補算共用同一次完整評估;
//    選集指紋與組成對照之各值與正本逐一相同才併入; 其餘數字、分數、正本之結果檔不動; 節點文件之補充說明之該列換成本次之值; 以樹為準、不寫補算檔
describe('時間誤差之補入:--mode fill(規則 R-EV-64)', function () {
    this.timeout(300000)
    let t
    beforeEach(() => {
        t = makeTmp('fillTime')
    })
    afterEach(() => {
        t.cleanup()
    })
    let argOfA = (args, k) => {
        let i = args.indexOf(k)
        return i >= 0 ? args[i + 1] : null
    }
    let NOW = '2026-01-01T00:00:00Z'

    describe('計畫(planFill)與摘要(fillLinesOf)', () => {
        let node = (id, time) => ({ id, pickHash: `p-${id}`, evaluatedAt: null, extNames: ['dA'], fill: null, selHash: null, ...(time === undefined ? {} : { time }) })
        let base = { diags: [{ name: 'dA', hash: 'h' }], evaluator: 'e', now: NOW, postfit: false }
        let NODES = [node('a', false), node('b', true), node('c', null), node('d')]

        it('未給 time 者計畫之形不變(無 time 之鍵、全部現行); time:true 者只有「無現行之值」之節點入待算, 有現行之值、無組成對照(null)與未給者皆為現行', () => {
            let p0 = FP.planFill({ ...base, nodes: NODES })
            assert.deepEqual([p0.tasks, p0.backlog, p0.nCurrent], [[], { postfit: [], ext: { dA: [] } }, 4])
            let p1 = FP.planFill({ ...base, nodes: NODES, time: true })
            assert.deepEqual(p1.tasks, [{ nodeId: 'a', postfit: false, ext: [], keys: { postfit: null, ext: {} }, time: true }])
            assert.deepEqual([p1.backlog, p1.nCurrent], [{ postfit: [], ext: { dA: [] } }, 3])
        })

        it('--force: 有組成對照者皆重算(含已有現行之值者), 無組成對照者不算; 範圍(targets)以外者入待補算、不算現行', () => {
            let p = FP.planFill({ ...base, ext: false, nodes: NODES, time: true, force: true })
            assert.deepEqual(p.tasks.map((x) => [x.nodeId, x.time]), [['a', true], ['b', true]])
            let q = FP.planFill({ ...base, nodes: NODES, time: true, targets: ['b'] })
            assert.deepEqual([q.tasks, q.backlog, q.nCurrent], [[], { postfit: [], ext: { dA: [] }, time: ['a'] }, 3])
            //任務之 forced 帶 time(強制重算失敗者據以留在待重試); 未強制者不帶 forced
            assert.deepEqual(p.tasks.map((x) => x.forced), [{ postfit: false, ext: [], time: true }, { postfit: false, ext: [], time: true }])
        })

        it('forced(前次強制重算而失敗者)之 time: 有現行之值者亦重算且續為強制; 只作用於 targets 內之成品與本次有計畫此項者; 無組成對照者不算', () => {
            let forced = { b: { time: true }, c: { time: true } }
            let p = FP.planFill({ ...base, nodes: NODES, time: true, forced })
            assert.deepEqual(p.tasks, [{ nodeId: 'a', postfit: false, ext: [], keys: { postfit: null, ext: {} }, time: true }, { nodeId: 'b', postfit: false, ext: [], keys: { postfit: null, ext: {} }, time: true, forced: { postfit: false, ext: [], time: true } }])
            assert.equal(p.nCurrent, 2)
            assert.deepEqual(FP.planFill({ ...base, nodes: NODES, forced }).tasks, [], '未計畫時間誤差者不算')
            let q = FP.planFill({ ...base, nodes: NODES, time: true, targets: ['a'], forced })
            assert.deepEqual([q.tasks.map((x) => x.nodeId), q.backlog], [['a'], { postfit: [], ext: { dA: [] } }], '範圍以外者不算')
            for (let v of [1, 'true', null]) {
                assert.deepEqual(FP.planFill({ ...base, nodes: [node('b', true)], time: true, forced: { b: { time: v } } }).tasks, [], '不是 true 者視為未列')
            }
        })

        it('縮減虛無抽數(--null)者不得補入(抽數不同則組成對照不同): 只列入待補算, 其餘項目照常計畫', () => {
            let p = FP.planFill({ ...base, nodes: [{ ...node('a', false), extNames: [] }], time: true, nullDraws: 3 })
            assert.deepEqual(p.tasks.map((x) => [x.ext, 'time' in x]), [[['dA'], false]])
            assert.deepEqual(p.backlog.time, ['a'])
            //其餘項目皆現行者: 仍只列入待補算, 不計為現行
            let q = FP.planFill({ ...base, nodes: NODES, time: true, nullDraws: 3 })
            assert.deepEqual([q.tasks, q.backlog, q.nCurrent], [[], { postfit: [], ext: { dA: [] }, time: ['a'] }, 3])
        })

        it('摘要: 補入與失敗之個數、待補算之個數; 未計畫者(結果不帶 time)逐字不變', () => {
            let r0 = { results: [{ nodeId: 'a', postfit: 'ok', ext: { ok: [], failed: [] }, error: null }], backlog: { postfit: [], ext: {} }, sec: 1 }
            let l0 = FP.fillLinesOf(r0)
            assert(l0.length >= 1 && !l0.join('\n').includes('時間誤差'), l0.join('\n'))
            let l1 = FP.fillLinesOf({ ...r0, results: [{ ...r0.results[0], time: 'ok' }, { nodeId: 'b', postfit: null, ext: { ok: [], failed: [] }, time: 'failed', kind: 'reverify', error: 'x' }] })
            assert(l1[0].includes(';時間誤差 補入 1 個、**失敗 1 個**;'), l1[0])
            let l2 = FP.fillLinesOf({ ...r0, results: [{ ...r0.results[0], time: 'ok' }] })
            assert.equal(l2[0].replace(';時間誤差 補入 1 個', ''), l0[0], '只多此一段')
            let l3 = FP.fillLinesOf({ ...r0, backlog: { postfit: [], ext: {}, time: ['a', 'b'] } })
            assert(l3.some((s) => s.includes('時間誤差 2 個')), l3.join('\n'))
        })
    })

    describe('執行(fill; 評估之執行本身為替身)', () => {
        //sideOf, 一側之時間誤差之值(各節點、各側皆不同, 使錯位可被看出)
        let sideOf = (v) => ({ excess: v, ratio: 1 + v / 100, seTime: 2, zTime: v / 2, pTime: 0.2 + v / 1000, block: 14, df: 5, nWeeks: 27, nActive: 25, blocks: [] })
        let timeOf = (k, ver = TIME_STAT_VERSION) => ({ both: sideOf(10 + k), long: sideOf(20 + k), short: sideOf(30 + k), ver })
        let actOf = (k) => ({ draws: 8, half: 10, mean: 1 + k, sd: 2 + k, p: 0.02 + k / 100, z: 2.5 + k, excess: 12 + k, sigPerPick: 1 })
        let geoOf = (k) => ({ ...actOf(k + 50), nTp: 3, nSl: 2 })
        //各節點之現況: 0 缺時間誤差且缺診斷 dB; 1 只缺時間誤差; 2 有現行之值; 3 統計之版本較舊; 4 無組成對照
        let mk = () => {
            let st = getSettings()
            let d = path.join(t.dir, 'proj')
            st.resources = {}
            st.rsi = { ...st.rsi, fillParallel: 1, memberCheck: false, root: path.join(d, 'rsi'), docLimits: false }
            st.records = { nodeDir: path.join(d, 'rsi/records/nodes'), dreamDir: path.join(d, 'rsi/records/dreams'), trashDir: path.join(d, 'rsi/records/trash'), workDir: path.join(d, 'rsi/work'), toolboxDir: path.join(d, 'rsi/toolbox') }
            st.eval.ledgerDir = path.join(d, 'ledger')
            fs.mkdirSync(st.eval.ledgerDir, { recursive: true })
            fs.writeFileSync(path.join(st.eval.ledgerDir, 'meta.json'), JSON.stringify({ key: 'synthT' }), 'utf8')
            fs.mkdirSync(path.join(st.records.toolboxDir, 'metrics'), { recursive: true })
            for (let nm of ['dA', 'dB']) {
                fs.writeFileSync(path.join(st.records.toolboxDir, 'metrics', `${nm}.mjs`), `export default { v: '${nm}' }\n`, 'utf8')
            }
            let P = makeProject(st, { dispatch: async () => ({ ok: false, error: 'fake' }), gate: null, catalogFile: path.join(d, 'catalog.json') })
            P.rsi.init()
            let ids = [['A01_nt'], ['A01_nt', 'B14_pitKey'], ['B14_pitKey'], ['A02_ntPit'], ['A02_ntPit', 'B14_pitKey']].map((arms, k) => {
                let spec = { arms, base: null }
                let id = P.idOf(spec)
                let wd = path.join(st.records.workDir, id)
                fs.mkdirSync(wd, { recursive: true })
                fs.writeFileSync(path.join(wd, 'pick.mjs'), `export default function pick(ctx) {\n    return [${k}]\n}\n`, 'utf8')
                fs.writeFileSync(path.join(wd, 'harness_full.json'), JSON.stringify({ ok: true, at: `2026-01-0${k + 1}T00:00:00.000Z`, metrics: { selHash: `sel-${k}` } }), 'utf8')
                let metrics = {
                    selHash: `sel-${k}`,
                    ext: k === 0 ? { dA: { board: 1 } } : { dA: { board: 1 }, dB: { board: 2 } },
                    op: { eqYr: { mean: 12.5 + k, min: -1.5, byPhase: [1, 2] }, monthlyOrders: { mean: 90 }, peakHold: { max: 30 }, winRate: 0.4 },
                    ...(k === 4 ? {} : { nullSideAct: { ...actOf(k), ...(k === 2 ? { time: timeOf(k) } : (k === 3 ? { time: timeOf(99, TIME_STAT_VERSION - 1) } : {})) }, nullSideGeo: geoOf(k) }),
                }
                P.rsi.store.putNode({ id, spec, specHash: specHash(spec), status: 'executed', parents: [], round: 1, raw: { metrics, issues: [] }, score: { S: 10 + k, ladder: 3, flags: { vetoed: false, why: [] } } })
                let notes = ['第一列', '同側同活躍度虛無(組成對照;每隻換成…): z 2', ...(k === 3 ? [`${TIME_HEAD}(舊): 舊值`] : []), '末列']
                P.records.putNodeDoc({ nodeId: id, round: 1, attempt: 1, status: 'verified', spec, task: { goal: 'g', type: 'explore' }, plan: {}, code: {}, results: { claimed: {} }, conclusion: { outcome: 'improved', summary: `摘要 ${k}` }, harness: { ok: true, summary: ['s'], notes, fingerprint: `sel-${k}`, raw: { metrics, selHash: `sel-${k}` }, checks: { issues: [] } } })
                return id
            })
            let calls = []
            //change: (k, metrics) ⇒ 就地改寫某節點之重放結果(造不合之情形)
            let runEvalOf = (change = () => {}) => async ({ nodeId, kind, args }) => {
                calls.push({ nodeId, kind, args })
                let k = ids.indexOf(nodeId)
                let names = argOfA(args, '--ext-only') === 'none' ? [] : argOfA(args, '--ext-only').split(',')
                let m = { selHash: `sel-${k}`, ext: Object.fromEntries(names.map((nm) => [nm, { board: `${nm}-${k}` }])), nullSideAct: { ...actOf(k), time: timeOf(k), byWeek: { days: [7], long: [1], short: [2] } }, nullSideGeo: { ...geoOf(k), time: timeOf(k + 50) } }
                let code = change(k, m)
                if (Number.isInteger(code)) {
                    return { code, timeout: false }
                }
                fs.writeFileSync(argOfA(args, '--out'), JSON.stringify({ ok: true, metrics: m }), 'utf8')
                return { code: 0, timeout: false }
            }
            return { P, st, ids, calls, runEvalOf }
        }
        let metricsOf = (P, id) => P.rsi.store.getNode(id).raw.metrics

        it('只補無現行之值者(缺值、版本較舊); 與所缺之診斷共用同一次評估, 只缺時間誤差者不載入任何診斷; 樹與節點文件之兩個對照皆補入而無逐週值, 其餘數字、分數、正本之結果檔不動; 不寫補算檔; 再跑一次不重算', async () => {
            let { P, st, ids, calls, runEvalOf } = mk()
            let before = ids.map((id) => JSON.parse(JSON.stringify(P.rsi.store.getNode(id))))
            let full0 = ids.map((id) => fs.readFileSync(path.join(st.records.workDir, id, 'harness_full.json'), 'utf8'))
            let r = await P.fill({ runEval: runEvalOf(), postfit: false, time: true })
            assert.deepEqual(ids.map((id) => calls.filter((c) => c.nodeId === id).map((c) => `${c.kind}:${argOfA(c.args, '--ext-only')}`)), [['ext:dB'], ['time:none'], [], ['time:none'], []])
            assert(calls.every((c) => argOfA(c.args, '--mode') === 'full' && c.args.includes('--no-log') && !c.args.includes('--null')))
            assert.deepEqual(r.results.map((x) => [ids.indexOf(x.nodeId), x.time, x.error]).sort(), [[0, 'ok', null], [1, 'ok', null], [3, 'ok', null]])
            for (let [k, id] of ids.entries()) {
                let n1 = P.rsi.store.getNode(id)
                let want = JSON.parse(JSON.stringify(before[k]))
                if ([0, 1, 3].includes(k)) {
                    want.raw.metrics.nullSideAct.time = timeOf(k)
                    want.raw.metrics.nullSideGeo.time = timeOf(k + 50)
                }
                if (k === 0) {
                    want.raw.metrics.ext.dB = { board: 'dB-0' }
                }
                assert.deepEqual([n1.raw.metrics, n1.score], [want.raw.metrics, want.score], `節點 ${k}: 樹`)
                let d = P.records.getNodeDoc(id)
                assert.deepEqual(d.harness.raw.metrics.nullSideAct, want.raw.metrics.nullSideAct, `節點 ${k}: 節點文件`)
                assert.deepEqual(d.harness.raw.metrics.nullSideGeo, want.raw.metrics.nullSideGeo)
                let rows = d.harness.notes.filter((s) => s.startsWith(TIME_HEAD))
                if ([0, 1, 3].includes(k)) {
                    assert.deepEqual(rows, [timeNoteOf(timeOf(k))], '該列恰一列且為本次之值')
                    assert.equal(d.harness.notes.indexOf(rows[0]), 2, '緊接組成對照一列之後')
                    assert.deepEqual([d.harness.notes[0], d.harness.notes[3]], ['第一列', '末列'])
                    assert.equal(d.harness.notes[1], sideActNoteOf(want.raw.metrics), '組成對照一列換成現行之說明語句(各值仍為正本者)')
                    assert(d.harness.notes[1].includes('再看下列之時間誤差') && d.harness.notes[1].includes(`超額 ${(12 + k).toFixed(1)} 個百分點`), d.harness.notes[1])
                    assert.equal(d.harness.notes.filter((s) => s.includes('補入組成對照之時間誤差:')).length, 1)
                }
                else {
                    assert.deepEqual([rows, d.harness.notes.length], [[], 3], '未補者之說明不動')
                }
                assert.equal(fs.readFileSync(path.join(st.records.workDir, id, 'harness_full.json'), 'utf8'), full0[k], '正本之結果檔不動')
                assert.equal(fs.existsSync(FK.fillFileOf(st.rsi.root, id)), k === 0, '只補時間誤差者不寫補算檔')
            }
            let again = await P.fill({ runEval: runEvalOf(), postfit: false, time: true })
            assert.deepEqual([again.plan, calls.length], [{ nTasks: 0, nCurrent: 5 }, 3])
            //強制重算: 補充說明之兩列就地取代、不累加
            await P.fill({ runEval: runEvalOf(), postfit: false, ext: false, time: true, force: true, targets: [ids[1]] })
            assert.equal(calls.length, 4)
            let d1 = P.records.getNodeDoc(ids[1])
            assert.deepEqual([d1.harness.notes.length, d1.harness.notes.filter((s) => s.startsWith(TIME_HEAD)).length], [5, 1])
        })

        it('未給 time 者(輪末之附算、extFill 與既有之呼叫)不計畫、不補入, 結果不帶 time', async () => {
            let { P, ids, calls, runEvalOf } = mk()
            let r = await P.fill({ runEval: runEvalOf(), postfit: false })
            assert.deepEqual([r.results.length, 'time' in r.results[0], calls.map((c) => c.kind)], [1, false, ['ext']])
            assert.equal(metricsOf(P, ids[0]).nullSideAct.time, undefined, '同一次評估雖有其值, 未計畫者不併入')
            assert.equal('time' in P.fillPlanOf({ postfit: false }).backlog, false)
        })

        it('選集指紋不同、組成對照之任一值不同、重放無此值、評估失敗 ⇒ 不併入(樹與節點文件不動)、記為失敗並附理由; 下一次 --mode fill 照樣列入計畫', async () => {
            let { P, ids, runEvalOf } = mk()
            let CASES = [
                ['選集指紋', (k, m) => {
                    m.selHash = 'other'
                }, /選集指紋與正本不同/],
                ...['draws', 'half', 'mean', 'sd', 'p', 'z', 'excess', 'sigPerPick'].map((key) => [key, (k, m) => {
                    m.nullSideAct[key] += 1e-9
                }, /時間誤差:組成對照之值與正本不同/]),
                ['無此值', (k, m) => {
                    delete m.nullSideAct.time
                }, /時間誤差:重放之輸出無時間誤差之值/],
                ['評估失敗', () => 1, /時間誤差:/],
            ]
            let tree0 = JSON.stringify(P.rsi.store.getNode(ids[1]))
            let doc0 = JSON.stringify(P.records.getNodeDoc(ids[1]))
            for (let [name, change, re] of CASES) {
                let r = await P.fill({ runEval: runEvalOf(change), postfit: false, time: true, targets: [ids[1]], storeAfter: false })
                assert.deepEqual([r.results.length, r.results[0].time], [1, 'failed'], name)
                assert.match(r.results[0].error, re, name)
                //值不同者另列於「不重試」, 理由含組成對照之值(不只選集指紋); 評估失敗者(離開碼 1)為暫時性
                assert.equal(r.lines.some((s) => s.startsWith('附算之失敗而不重試:') && s.includes(`${ids[1].slice(0, 8)}(須重驗:選集指紋或組成對照之值與正本不同)`)), name !== '評估失敗', name)
                assert.equal(JSON.stringify(P.rsi.store.getNode(ids[1])), tree0, `${name}: 樹不動`)
                assert.equal(JSON.stringify(P.records.getNodeDoc(ids[1])), doc0, `${name}: 節點文件不動`)
                assert.deepEqual(P.fillPlanOf({ postfit: false, time: true, targets: [ids[1]] }).tasks.map((x) => [x.nodeId, x.time]), [[ids[1], true]], `${name}: 仍列入計畫`)
            }
            //對照: 不改寫者成功
            let ok = await P.fill({ runEval: runEvalOf(), postfit: false, time: true, targets: [ids[1]], storeAfter: false })
            assert.deepEqual([ok.results[0].time, ok.results[0].error, 'timeNote' in ok.results[0]], ['ok', null, false])
        })

        it('幾何對照之任一值或等分數(nTp、nSl)與正本不同 ⇒ 只補組成對照之時間誤差(成功), 幾何對照不動, 於該節點之結果、日誌與節點文件註明; 下一次不重算', async () => {
            let CASES = ['draws', 'half', 'mean', 'sd', 'p', 'z', 'excess', 'sigPerPick', 'nTp', 'nSl']
            let MSG = '幾何對照之設定或值已變,未補其時間誤差'
            let { P, st, ids, calls, runEvalOf } = mk()
            let id = ids[1]
            let base = JSON.stringify(P.rsi.store.getNode(id))
            let doc0 = JSON.stringify(P.records.getNodeDoc(id))
            for (let key of CASES) {
                P.rsi.store.updateNode(id, (x) => Object.assign(x, JSON.parse(base)))
                P.records.putNodeDoc(JSON.parse(doc0))
                let runEval = runEvalOf((k, m) => {
                    m.nullSideGeo[key] += 1
                })
                let r = await P.fill({ runEval, postfit: false, time: true, targets: [id], storeAfter: false })
                assert.deepEqual([r.results[0].time, r.results[0].error, r.results[0].timeNote, r.retry, r.blocked], ['ok', null, MSG, [], []], key)
                for (let m of [metricsOf(P, id), P.records.getNodeDoc(id).harness.raw.metrics]) {
                    assert.deepEqual([m.nullSideAct, m.nullSideGeo], [{ ...actOf(1), time: timeOf(1) }, geoOf(1)], key)
                }
                assert.equal(P.records.getNodeDoc(id).harness.notes.filter((s) => s.includes('補入組成對照之時間誤差:') && s.includes(MSG)).length, 1, key)
            }
            let lines = fs.readFileSync(path.join(st.rsi.root, 'logs', 'arsi.log'), 'utf8').split('\n').filter((s) => s.includes(MSG))
            assert.equal(lines.length, CASES.length)
            assert(lines.every((s) => s.includes(`附算 ${id.slice(0, 8)}: 時間誤差 補入(${MSG})`)), lines[0])
            let n = calls.length
            await P.fill({ runEval: runEvalOf(), postfit: false, time: true, targets: [id], storeAfter: false })
            assert.equal(calls.length, n, '已有現行之值者不重算')
            //正本原無幾何對照者(更早之節點): 無從核對亦無從補, 不註明
            P.rsi.store.updateNode(id, (x) => {
                let o = JSON.parse(base)
                delete o.raw.metrics.nullSideGeo
                Object.assign(x, o)
            })
            let q = await P.fill({ runEval: runEvalOf(), postfit: false, time: true, targets: [id], storeAfter: false })
            assert.deepEqual([q.results[0].time, 'timeNote' in q.results[0], metricsOf(P, id).nullSideGeo], ['ok', false, undefined])
        })

        //── 失敗者之待重試(規則 R-REC-34、R-EV-64)──
        let retryIn = (st) => JSON.parse(fs.readFileSync(path.join(st.rsi.root, 'fill_state.json'), 'utf8')).retry
        let slim = (xs) => xs.map(({ last, ...x }) => x)
        //pfEval, 求解窗後段之評估替身
        let pfEval = async ({ args }) => {
            let c = { excess: 1, z: 1, p: 0.1 }
            fs.writeFileSync(argOfA(args, '--out'), JSON.stringify({ ok: true, period: { name: 'postfit', start: 'a', end: 'b' }, metrics: { selHash: 'pf', nullSideAct: c, afterFit: { seatsKept: 2, seatsDropped: 1, halves: null } } }), 'utf8')
            return { code: 0, timeout: false }
        }
        //pfReady, 先補齊所指節點之求解窗後段(待重試以完整選項重算其是否仍有待算: 缺此值者會為其他理由而留, 看不出時間誤差之去留)
        let pfReady = (P, targets) => P.fill({ ext: false, targets, storeAfter: false, runEval: pfEval })

        it('強制重算(--force)而失敗者: 待重試帶 force.time, 其後不給 --force 之補算仍重算有現行之值者, 直到成功; 其間未計畫時間誤差之執行(輪末之附算)不重算亦不移除', async () => {
            let { P, st, ids, calls, runEvalOf } = mk()
            let id = ids[2] //有現行之值
            await pfReady(P, [id])
            let o = { postfit: false, ext: false, time: true, targets: [id], storeAfter: false }
            let r1 = await P.fill({ ...o, force: true, runEval: async () => ({ code: null, timeout: true }) })
            assert.deepEqual([r1.results[0].time, r1.results[0].kind, r1.retry], ['failed', 'transient', [id]])
            assert.deepEqual(slim(retryIn(st)), [{ id, n: 1, source: 'cli', force: { time: true } }])
            assert.deepEqual(P.fillPlanOf(o).tasks.map((x) => [x.nodeId, x.time, x.forced]), [[id, true, { postfit: false, ext: [], time: true }]])
            //輪末之附算: 不計畫時間誤差 ⇒ 不評估; 待重試照留(仍帶 force.time)
            let r2 = await P.fill({ source: 'round', postfit: false, ext: false, targets: [], storeAfter: false, runEval: runEvalOf() })
            assert.deepEqual([calls.length, r2.retry], [0, [id]])
            assert.deepEqual(slim(retryIn(st)), [{ id, n: 1, source: 'cli', force: { time: true } }])
            //再失敗: 次數累計、仍為強制
            await P.fill({ ...o, runEval: async () => ({ code: 1, timeout: false }) })
            assert.deepEqual(slim(retryIn(st)), [{ id, n: 2, source: 'cli', force: { time: true } }])
            //成功: 移除; 樹與節點文件皆為本次之值
            let runEval3 = runEvalOf((k, m) => {
                m.nullSideAct.time = timeOf(70)
            })
            let r3 = await P.fill({ ...o, runEval: runEval3 })
            assert.deepEqual([r3.results[0].time, r3.retry, retryIn(st)], ['ok', [], []])
            assert.deepEqual([metricsOf(P, id).nullSideAct.time, P.records.getNodeDoc(id).harness.raw.metrics.nullSideAct.time], [timeOf(70), timeOf(70)])
            let r4 = await P.fill({ ...o, runEval: runEvalOf() })
            assert.deepEqual(r4.plan, { nTasks: 0, nCurrent: 2 }, '本成品與無組成對照者')
        })

        it('強制重算時節點文件已寫而樹未寫成(樹仍為舊值、判為現行)⇒ 留在待重試且續為強制; 下一次補算後兩處相同', async () => {
            let { P, st, ids, runEvalOf } = mk()
            let id = ids[2]
            await pfReady(P, [id])
            let o = { postfit: false, ext: false, time: true, targets: [id], storeAfter: false }
            let change = (k, m) => {
                m.nullSideAct.time = timeOf(80)
            }
            let upd = P.rsi.store.updateNode
            P.rsi.store.updateNode = () => {
                throw new Error('disk full')
            }
            let r1
            try {
                r1 = await P.fill({ ...o, force: true, runEval: runEvalOf(change) })
            }
            finally {
                P.rsi.store.updateNode = upd
            }
            assert.deepEqual([r1.results[0].time, r1.retry], ['failed', [id]])
            let two = () => [metricsOf(P, id).nullSideAct.time, P.records.getNodeDoc(id).harness.raw.metrics.nullSideAct.time]
            assert.deepEqual(two(), [timeOf(2), timeOf(80)], '鑑別前提: 節點文件已寫、樹為舊值')
            assert.deepEqual(slim(retryIn(st)), [{ id, n: 1, source: 'cli', force: { time: true } }])
            await P.fill({ ...o, runEval: runEvalOf(change) })
            assert.deepEqual([two(), retryIn(st)], [[timeOf(80), timeOf(80)], []])
        })

        it('未強制而失敗者亦入待重試(不帶 force), 成功即移除; 其他項目失敗之成品不因樹上無時間誤差之值而永留待重試(未計畫時間誤差之執行)', async () => {
            let { P, st, ids, runEvalOf } = mk()
            await pfReady(P, [ids[0], ids[1]])
            let o = { postfit: false, time: true, targets: [ids[1]], storeAfter: false }
            let r1 = await P.fill({ ...o, runEval: async () => ({ code: null, timeout: true }) })
            assert.deepEqual([r1.results[0].time, slim(retryIn(st))], ['failed', [{ id: ids[1], n: 1, source: 'cli' }]])
            let r2 = await P.fill({ ...o, runEval: runEvalOf() })
            assert.deepEqual([r2.results[0].time, retryIn(st)], ['ok', []])
            //節點 0 缺診斷 dB 亦缺時間誤差: 輪末之附算先失敗(入待重試)、再成功 ⇒ 診斷補入後即移除
            let q = { source: 'round', postfit: false, targets: [ids[0]], storeAfter: false }
            await P.fill({ ...q, runEval: async () => ({ code: null, timeout: true }) })
            assert.deepEqual(slim(retryIn(st)), [{ id: ids[0], n: 1, source: 'round' }])
            await P.fill({ ...q, runEval: runEvalOf() })
            assert.deepEqual([retryIn(st), metricsOf(P, ids[0]).nullSideAct.time], [[], undefined])
        })

        it('同一輪分兩次執行(派做夢之前之結果以 prior 併入)者: 前一次強制重算時間誤差之失敗同樣記入待重試之 force.time', async () => {
            let { P, st, ids, runEvalOf } = mk()
            let id = ids[2]
            await pfReady(P, [id])
            let a = await P.fill({ stage: 'preDream', postfit: false, ext: false, time: true, force: true, targets: [id], storeAfter: false, runEval: async () => ({ code: null, timeout: true }) })
            assert.equal(a.results[0].time, 'failed')
            //同一成品於第二次另有待算之診斷(兩次之任務與結果合併)
            let b = await P.fill({ postfit: false, ext: ['dA'], force: true, targets: [id], storeAfter: false, runEval: runEvalOf(), prior: a })
            assert.deepEqual([b.results[0].ext.ok, slim(retryIn(st))], [['dA'], [{ id, n: 1, source: 'cli', force: { time: true } }]])
        })
    })

    let CLI = ['src', 'cli', 'rsi.mjs']
    //cliProject, 供命令列實跑之合成專案: 評估入口(同 initProject 所產生者之作用)與一個已執行之節點(隔一隻取一隻); edit(選配)就地改寫 settings.json 之內容
    let cliProject = (name, edit = null) => {
        let { root, P, st } = makeSynthProject(t.dir, name)
        //評估入口: 設專案根後載入本套件之評估器
        fs.writeFileSync(path.join(root, 'g_eval.mjs'), `process.env.ARSI_ROOT = ${JSON.stringify(root)}\nawait import(${JSON.stringify(pathToFileURL(path.join(FD_ROOT, 'src', 'cli', 'eval.mjs')).href)})\n`, 'utf8')
        if (edit) {
            editSettings(root, edit)
        }
        let spec = { arms: ['A01_nt'], base: null }
        let id = P.idOf(spec)
        let wd = path.join(st.records.workDir, id)
        fs.mkdirSync(wd, { recursive: true })
        fs.writeFileSync(path.join(wd, 'pick.mjs'), 'export default function pick(ctx) {\n    let ids = []\n    for (let s = 0; s < ctx.n; s += 2) {\n        ids.push(s)\n    }\n    return ids\n}\n', 'utf8')
        P.rsi.store.putNode({ id, spec, specHash: specHash(spec), status: 'executed', parents: [], round: 1, raw: { metrics: { selHash: 'x', ext: {}, op: { eqYr: { mean: 1, min: 0, byPhase: [1, 1] }, monthlyOrders: { mean: 9 }, peakHold: { max: 3 }, winRate: 0.5 } }, issues: [] }, score: { S: 3, ladder: 1, flags: { vetoed: false, why: [] } } })
        P.records.putNodeDoc({ nodeId: id, round: 1, attempt: 1, status: 'verified', spec, task: { goal: 'g', type: 'explore' }, plan: {}, code: {}, results: { claimed: {} }, conclusion: { outcome: 'neutral', summary: '合成' }, harness: { ok: true, summary: ['x'], notes: [], raw: { metrics: { selHash: 'x' } }, checks: { issues: [] } } })
        return { root, P, st, id, wd }
    }
    let editSettings = (root, edit) => {
        let fp = path.join(root, 'settings.json')
        let s = JSON.parse(fs.readFileSync(fp, 'utf8'))
        edit(s)
        fs.writeFileSync(fp, JSON.stringify(s, null, 1), 'utf8')
        return s
    }
    //runOk, 執行 g_rsi.mjs 之一個模式, 須離開碼 0
    let runOk = (root, args) => {
        let r = runEntry(root, CLI, args)
        assert.equal(r.status, 0, `${args.join(' ')}\n${r.out.join('\n')}\n${r.err}`.slice(0, 1500))
        return r
    }
    //stripTime, 去掉兩個對照之時間誤差(= 升版前之節點)
    let stripTime = (m) => {
        for (let k of ['nullSideAct', 'nullSideGeo']) {
            if (m[k]) {
                delete m[k].time
            }
        }
    }

    it('依升版說明設 ladder1.timeP: 補算 → 設門檻並改寫近期活躍度版之診斷 → reverify → board ⇒ 樹、節點文件、看板、共同儲存區總表四處之階梯一致且為新門檻之結果; 只重產看板者四處仍為舊階梯, reverify 後之總表至 board 才更新', () => {
        //其餘門檻放寬(未給 timeP 時恆過階梯 1): 階梯之變化只來自 timeP
        let { root, P, st, id } = cliProject('tp', (s) => {
            s.score.ladder1 = { S: -1e6, nullP: 1 }
            s.score.ladder2 = { freshMin: -1e6, worstPhaseMin: -1e6 }
            s.score.ladder3 = { monthlyOrders: 1e6, peakHold: 1e6 }
            s.eval.limits = { monthlyOrders: 1e6, peakHold: 1e6 }
        })
        let diag = path.join(st.records.toolboxDir, 'metrics', 'nullRecentAct.mjs')
        let diagOf = (withTime) => `export default function (api) {\n    let r = api.replaceNull({ actDays: 90${withTime ? ', time: true' : ''} })\n    return { text: '近期', side: { excess: r.excess, p: r.p, z: r.z${withTime ? ', time: r.time' : ''} } }\n}\n`
        fs.writeFileSync(diag, diagOf(false), 'utf8')
        runOk(root, ['--mode', 'reverify', '--why', 'setup'])
        P.rsi.store.updateNode(id, (x) => stripTime(x.raw.metrics))
        let d = P.records.getNodeDoc(id)
        stripTime(d.harness.raw.metrics)
        P.records.putNodeDoc(d)
        //ladders, 四處之階梯(看板與總表依欄名取該節點之列)
        let cellOf = (fp, head, key) => {
            let ls = fs.readFileSync(fp, 'utf8').split('\n')
            let row = ls.findIndex((l) => l.startsWith('| ') && l.includes(key))
            assert(row > 0, `${fp}: 該節點之列`)
            let h = row
            while (!/^\|( --- \|)+$/.test(ls[h])) {
                h--
            }
            let i = ls[h - 1].slice(2, -2).split(' | ').indexOf(head)
            assert(i >= 0, ls[h - 1])
            return ls[row].slice(2, -2).split(' | ')[i]
        }
        let ladders = () => [
            P.rsi.store.getNode(id).score.ladder,
            P.records.getNodeDoc(id).harness.score.ladder,
            Number(cellOf(path.join(st.rsi.root, 'ARMS_BOARD.md'), '階梯', id)),
            Number(cellOf(path.join(st.rsi.root, 'picks', 'INDEX.md'), '回測期 S / 階梯', id.slice(0, 8)).split(' / ')[1]),
        ]
        let S0 = P.rsi.store.getNode(id).score.S
        //①補算
        runOk(root, ['--mode', 'fill'])
        let before = ladders()
        assert(before[0] >= 1 && before.every((x) => x === before[0]), `鑑別前提: 未給 timeP 時四處一致且過階梯 1 ${before} ${P.rsi.store.getNode(id).score.flags.why}`)
        let p = P.rsi.store.getNode(id).raw.metrics.nullSideAct.time.both.pTime
        assert(p > 0.001, `鑑別前提: 時間誤差之 p ${p} 大於所設之門檻`)
        //②設門檻並改寫診斷
        editSettings(root, (s) => {
            s.score.ladder1.timeP = 0.001
        })
        fs.writeFileSync(diag, diagOf(true), 'utf8')
        //只重產看板: 階梯存於樹, 不重算
        runOk(root, ['--mode', 'board'])
        assert.deepEqual(ladders(), before, '只重產看板者')
        //③: 重驗重算階梯並寫樹、節點文件、看板, 末步重產共同儲存區(1.0.113 以前須另跑 --mode board)
        runOk(root, ['--mode', 'reverify', '--why', '設 timeP'])
        assert.deepEqual(ladders(), [0, 0, 0, 0], 'reverify')
        runOk(root, ['--mode', 'board'])
        assert.deepEqual(ladders(), [0, 0, 0, 0], 'board: 再重產不變')
        let n = P.rsi.store.getNode(id)
        assert.equal(n.score.S, S0, 'S 不變')
        assert(n.score.flags.why.some((s) => s.includes('時間誤差')), JSON.stringify(n.score.flags.why))
        assert.equal(n.raw.metrics.ext.nullRecentAct.side.time.ver, TIME_STAT_VERSION, '改寫後之診斷之值已在樹上')
    })

    //命令列之實跑(真之評估入口、真之樹與節點文件): 評估所得之值去掉後以補算補回, 與評估所得者相同; 並量落檔前後之大小
    it('命令列實跑: --mode reverify 所得之時間誤差去掉(= 升版前之節點)後, --mode fill 補回同一值、分數不變; --dry 列出; 樹與節點文件皆無逐週值; 每節點增加之位元組有上限; 說明列所用之門檻取自設定(驗證、補入、下單流量之補算三處)', () => {
        let { root, P, st, id, wd } = cliProject('cli')
        runOk(root, ['--mode', 'reverify', '--why', 'setup'])
        let docFile = () => {
            let hit = []
            let walk = (d) => {
                for (let x of fs.readdirSync(d, { withFileTypes: true })) {
                    let fp = path.join(d, x.name)
                    if (x.isDirectory()) {
                        walk(fp)
                    }
                    else if (x.name.endsWith('.json') && fs.readFileSync(fp, 'utf8').includes(`"${id}"`)) {
                        hit.push(fp)
                    }
                }
            }
            walk(st.records.nodeDir)
            return hit
        }
        let sizeOf = () => ({ doc: docFile().reduce((s, f) => s + fs.statSync(f).size, 0), node: Buffer.byteLength(JSON.stringify(P.rsi.store.getNode(id))) })
        let n0 = P.rsi.store.getNode(id)
        let t0 = n0.raw.metrics.nullSideAct.time
        assert.equal(t0.ver, TIME_STAT_VERSION)
        assert(Number.isFinite(t0.both.pTime), '鑑別前提: 合成帳本之訓練期足以估計')
        assert.equal(JSON.stringify([n0, P.records.getNodeDoc(id)]).includes('byWeek'), false, '逐週值不落樹與節點文件')
        assert(fs.readFileSync(path.join(wd, 'harness_full.json'), 'utf8').includes('"byWeek"'), '結果檔保留逐週值')
        //升版前之節點: 去掉時間誤差之值與說明列
        P.rsi.store.updateNode(id, (x) => stripTime(x.raw.metrics))
        let d = P.records.getNodeDoc(id)
        stripTime(d.harness.raw.metrics)
        d.harness.notes = d.harness.notes.filter((s) => !s.startsWith(TIME_HEAD))
        P.records.putNodeDoc(d)
        let small = sizeOf()
        let dry = runEntry(root, CLI, ['--mode', 'fill', '--no-postfit', '--dry'])
        assert.equal(dry.status, 0, dry.err.slice(0, 600))
        assert(dry.out.some((s) => s.includes('、時間誤差 1')) && dry.out.includes(`- ${id.slice(0, 8)}:時間誤差`), dry.out.join('\n'))
        let r = runOk(root, ['--mode', 'fill', '--no-postfit'])
        assert(r.out.join('\n').includes('時間誤差 補入 1 個'), r.out.join('\n'))
        let n1 = P.rsi.store.getNode(id)
        assert.deepEqual(n1.raw.metrics, n0.raw.metrics, '補回者與評估所得相同, 其餘數字不動')
        assert.deepEqual(n1.score, n0.score)
        assert.deepEqual(P.records.getNodeDoc(id).harness.raw.metrics.nullSideAct.time, t0)
        let big = sizeOf()
        let add = { doc: big.doc - small.doc, node: big.node - small.node }
        if (process.env.PRINT_FILL_SIZE === '1') {
            console.log(JSON.stringify({ small, big, add }))
        }
        assert(add.node > 0 && add.node < 6000 && add.doc > 0 && add.doc < 16000, JSON.stringify({ small, big, add }))
        let dry2 = runEntry(root, CLI, ['--mode', 'fill', '--no-postfit', '--dry'])
        assert(dry2.out.some((s) => s.includes('待算 0 個成品')), dry2.out.join('\n'))
        //說明列所用之門檻 = 設定之 ladder1.timeP(未給者 nullP): 取落在合計三種塊長之 p 之間之值 ⇒ 該列寫明「以 <門檻> 判定之結論隨塊長改變」
        let ps = t0.both.blocks.map((b) => b.pTime).sort((a, b) => a - b)
        let v = Math.round((ps[0] + ps[2]) / 2 * 1e4) / 1e4
        assert(ps[0] < v && v < ps[2] && v !== st.score.ladder1.nullP, `鑑別前提: 三種塊長之 p 分居門檻兩側 ${JSON.stringify(ps)}`)
        let s1 = editSettings(root, (s) => {
            s.score.ladder1.timeP = v
        })
        let want = timeNoteOf(t0, v)
        assert(want.includes(`以 ${v} 判定之結論隨塊長改變`), want)
        let noteOf = () => P.records.getNodeDoc(id).harness.notes.filter((s) => s.startsWith(TIME_HEAD))
        assert.notDeepEqual(noteOf(), [want], '鑑別前提: 未給門檻時之列不同')
        runOk(root, ['--mode', 'reverify', '--why', 'setup'])
        assert.deepEqual(noteOf(), [want], '迴圈之驗證')
        P.rsi.store.updateNode(id, (x) => stripTime(x.raw.metrics))
        let d2 = P.records.getNodeDoc(id)
        d2.harness.notes = d2.harness.notes.filter((s) => !s.startsWith(TIME_HEAD))
        P.records.putNodeDoc(d2)
        runOk(root, ['--mode', 'fill', '--no-postfit'])
        assert.deepEqual(noteOf(), [want], '補入')
        //下單流量之補算: 樹上之讀數改成他值使其判為有變動, 補充列整段重產
        let P2 = makeProject({ ...st, score: s1.score }, { dispatch: async () => ({ ok: false, error: 'fake' }), gate: null })
        P2.rsi.store.updateNode(id, (x) => {
            x.raw.train = { ...x.raw.train, shortShare: -1 }
        })
        let d3 = P.records.getNodeDoc(id)
        d3.harness.notes = []
        P.records.putNodeDoc(d3)
        assert.equal(P2.rescanSideFlow(), 1)
        assert.deepEqual(noteOf(), [want], '下單流量之補算')
    })
})
