import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { getSettings } from '../src/cfg.mjs'
import { makeProject } from '../src/domain/domain.mjs'
import { specHash } from '../src/engineApi.mjs'
import { makeTmp } from './tools/synthLedger.mjs'


//搜尋地圖之「逐輪趨勢」(規則 R-REC-57): 依輪次建索引、逐輪累積最高者 —— 所選者與「每輪自截至該輪之全部候選作穩定排序取首」相同, 而讀取節點之次數隨節點數成比例
//  節點以 putNode 直接入樹(真 w-recursi 之樹 + 本套件真實之領域); 期望值由本檔以全部候選重選之算法獨立求得
describe('搜尋地圖之逐輪累積(R-REC-57)', function () {
    this.timeout(120000)
    let t
    beforeEach(() => {
        t = makeTmp('smRounds')
    })
    afterEach(() => {
        t.cleanup()
    })
    //rng, 固定種子之亂數(mulberry32)
    let rng = (a) => () => {
        a = (a + 0x6D2B79F5) | 0
        let x = Math.imul(a ^ (a >>> 15), 1 | a)
        x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x
        return ((x ^ (x >>> 14)) >>> 0) / 4294967296
    }
    //mk, 一棵樹: xs = [{ round, S, vetoed, trust, excess, p }]; onRead(欄名): 讀取節點之 evidence、round 欄時呼叫(計次用: 前者為「截至該輪」之候選所讀, 後者為「本輪」之節點所讀)
    let mk = (xs, onRead = null) => {
        let st = getSettings()
        let d = path.join(t.dir, `p${Math.random().toString(36).slice(2, 8)}`)
        st.resources = {}
        st.rsi = { ...st.rsi, root: path.join(d, 'rsi') }
        st.records = { nodeDir: path.join(d, 'rsi/records/nodes'), dreamDir: path.join(d, 'rsi/records/dreams'), trashDir: path.join(d, 'rsi/records/trash'), workDir: path.join(d, 'rsi/work'), toolboxDir: path.join(d, 'rsi/toolbox') }
        st.eval.ledgerDir = path.join(d, 'ledger')
        fs.mkdirSync(st.eval.ledgerDir, { recursive: true })
        fs.writeFileSync(path.join(st.eval.ledgerDir, 'meta.json'), JSON.stringify({ key: 'synthSM' }), 'utf8')
        let P = makeProject(st, { dispatch: async () => ({ ok: false, error: 'fake' }), gate: null, catalogFile: path.join(d, 'catalog.json') })
        P.rsi.init()
        let arms = P.selectable.map((a) => a.id)
        let specs = []
        for (let i = 0; i < arms.length; i++) {
            for (let j = i + 1; j < arms.length; j++) {
                specs.push({ arms: [arms[i], arms[j]], base: null })
            }
        }
        assert.ok(specs.length >= xs.length, `鑑別前提: 規格數 ${specs.length}`)
        xs.forEach((x, i) => {
            let spec = specs[i]
            let metrics = {
                selHash: `sel-${i}`,
                op: { eqYr: { mean: 20, min: -3, byPhase: [1, 2, 3] }, monthlyOrders: { mean: 90 }, peakHold: { max: 25 } },
                null: { mean: -5, excess: 10, z: 2, p: 0.001 },
                nullSideAct: { excess: x.excess, p: x.p, share: 0.3, mean: 4, half: 50, triggered: true },
                ext: {},
            }
            P.rsi.store.putNode({ id: P.idOf(spec), spec, specHash: specHash(spec), status: 'executed', parents: [], round: x.round, raw: { metrics, issues: [] }, score: { S: x.S, ladder: 1, flags: { vetoed: x.vetoed } }, evidence: x.trust === null ? {} : { trust: x.trust } })
        })
        //order, 樹上之次序(同值者之先後依此)
        let order = P.rsi.store.listIndex().map((r) => P.rsi.store.getNode(r.id))
        if (onRead) {
            let get0 = P.rsi.store.getNode
            P.rsi.store.getNode = (id) => {
                let n = get0(id)
                for (let k of n ? ['evidence', 'round'] : []) {
                    let v = n[k]
                    Object.defineProperty(n, k, {
                        enumerable: true,
                        get: () => {
                            onRead(k)
                            return v
                        },
                    })
                }
                return n
            }
        }
        P.writeBoard()
        return { order, map: fs.readFileSync(path.join(st.rsi.root, 'SEARCH_MAP.md'), 'utf8') }
    }
    //rowsOf, 「逐輪趨勢」之各列: { r, 本輪最高、量尺、「有內容」之最高 }(各為該格之全文)
    let rowsOf = (map) => map.split('\n').filter((l) => /^\| r\d+ \|/.test(l)).map((l) => {
        let c = l.split('|').map((s) => s.trim())
        return { r: Number(c[1].slice(1)), top: c[4], gauge: c[5], content: c[6] }
    })
    //gaugeOf, 量尺之格: 節點:S / 起跑年化之最低 / 平均 / 組成對照之超額 / 對照之平均;挑選內容(沒有重放者即正本一抽); 無者「—」; 挑選內容最高者(c)為另一節點時並列
    let gaugeOf = (n, c) => {
        if (n === null) {
            return '—'
        }
        let e = (x) => x.raw.metrics.nullSideAct.excess.toFixed(1)
        let more = c.id === n.id ? '' : `;**挑選內容最高** \`${c.id.slice(0, 8)}\`:${e(c)}(內建組成對照;1 抽之均;S ${c.score.S.toFixed(1)})`
        return `\`${n.id.slice(0, 8)}\`:${n.score.S.toFixed(1)} / -3.0 / 20.0 / ${e(n)} / 4.0;挑選內容 ${e(n)}(內建組成對照;1 抽之均)${more}`
    }

    it('隨機之樹(同分、被否決、未審、不可信、無內容、輪次不連續):各輪所選與自全部候選重選者相同', () => {
        let nTie = 0
        let nRow = 0
        for (let seed = 1; seed <= 6; seed++) {
            let rand = rng(seed)
            let pickOf = (xs) => xs[Math.floor(rand() * xs.length)]
            let xs = Array.from({ length: 45 }, () => ({
                round: pickOf([1, 2, 3, 5, 6, 9, 10]),
                S: pickOf([10, 20, 20, 30, 30.5]),
                vetoed: rand() < 0.15,
                trust: pickOf(['trusted', 'trusted', 'partial', 'untrusted', null]),
                excess: pickOf([-1, 5, 6]),
                p: pickOf([0.01, 0.02, 0.3]),
            }))
            let { order, map } = mk(xs)
            let firstOf = (ns) => {
                let ys = ns.filter((n) => typeof n.score.S === 'number').sort((a, b) => b.score.S - a.score.S)
                nTie += ys.length > 1 && ys[0].score.S === ys[1].score.S ? 1 : 0
                return ys.length ? ys[0] : null
            }
            let topOf = (ns) => {
                let n = firstOf(ns)
                return n ? `${n.score.S.toFixed(1)}(\`${n.id.slice(0, 8)}\`)` : '—'
            }
            let hasContent = (n) => n.raw.metrics.nullSideAct.excess > 0 && n.raw.metrics.nullSideAct.p <= 0.05
            let want = [...new Set(order.map((n) => n.round))].sort((a, b) => a - b).map((r) => {
                let upTo = order.filter((n) => n.round <= r && !n.score.flags.vetoed && n.evidence.trust !== 'untrusted' && hasContent(n))
                let cand = upTo.filter((n) => n.evidence.trust === 'trusted')
                let contentTop = [...cand].sort((a, b) => b.raw.metrics.nullSideAct.excess - a.raw.metrics.nullSideAct.excess)[0]
                return { r, top: topOf(order.filter((n) => n.round === r)), gauge: gaugeOf(firstOf(cand), contentTop), content: topOf(upTo) }
            })
            assert.deepEqual(rowsOf(map), want, `種子 ${seed}`)
            nRow += want.length
        }
        assert.ok(nTie > 20 && nRow > 30, `鑑別前提: 同分 ${nTie} 處、${nRow} 列`)
    })

    it('讀取節點之次數隨節點數成比例(輪數加倍而每輪節點數不變者,次數約加倍)', () => {
        let readsOf = (nRound) => {
            let n = { evidence: 0, round: 0 }
            mk(Array.from({ length: nRound }, (_, i) => ({ round: i + 1, S: 10 + (i % 7), vetoed: false, trust: 'trusted', excess: 5, p: 0.01 })), (k) => {
                n[k]++
            })
            return n
        }
        let a = readsOf(40)
        let b = readsOf(80)
        for (let k of ['evidence', 'round']) {
            assert.ok(a[k] >= 40 && b[k] <= a[k] * 2.2, `${k}: 40 輪 ${a[k]} 次、80 輪 ${b[k]} 次`)
        }
    })
})
