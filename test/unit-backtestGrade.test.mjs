import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { spawnSync } from 'child_process'
import { gradeOf, gradeRank, gradeVetoed, gradeLabel, GRADES, pUpper } from '../src/domain/backtestGrade.mjs'
import { backtestCfg } from '../src/domain/backtestCfg.mjs'
import buildLedger from '../src/eval/ledgerBuild.mjs'
import { makeTmp, FD_ROOT } from './tools/synthLedger.mjs'
import { writeSynthLib, entryBarsOf, synthBars, synthFactors, iso, tms } from './tools/synthLib.mjs'


//回測期旗標之分級(src/domain/backtestGrade.mjs 檔頭之定義): 每條斷言對應檔頭之一句
describe('backtestGrade:回測期旗標之分級', function () {
    //各段 z 皆 2 ⇒ 合併 z = 4 ÷ √2 ≈ 2.83(單側 p ≈ 0.002)
    let base = { repsOk: [false, false, false], nOrders: 100, segZ: [2, 2], halves: [3, 2], repsAbove: [true, true, true] }

    it('標準常態之上尾機率:與標準值相差不逾 1e-15;合併門檻 0.05 / 0.95 之分界在 z = ±1.6448536269…(兩側各差 1e-8 者等級不同)', () => {
        //期望值為標準常態分布之標準值(z = 0、1、2、3、6 之上尾機率)
        for (let [z, p] of [[0, 0.5], [1, 0.158655253931457], [2, 0.0227501319481792], [3, 0.00134989803163009], [6, 9.865876450376981e-10]]) {
            assert(Math.abs(pUpper(z) - p) < 1e-15, `z ${z}: ${pUpper(z)}`)
            assert(Math.abs(pUpper(-z) - (1 - p)) < 1e-15, `z ${-z}: ${pUpper(-z)}`)
        }
        assert.strictEqual(pUpper(Infinity), 0)
        assert.strictEqual(pUpper(-Infinity), 1)
        assert(Number.isNaN(pUpper(NaN)))
        //檔頭: above 為單側 p ≤ pAbove(0.05)、below 為單側 p ≥ pBelow(0.95); 0.95 分位 = 1.6448536269514722
        let one = (z) => gradeOf({ ...base, segZ: [z], halves: [Math.sign(z)] })
        assert.deepEqual([1.64485362, 1.64485363, -1.64485362, -1.64485363].map(one), ['level', 'above', 'level', 'below'])
    })

    it('pass:各複製版皆達判準(不看其他輸入)', () => {
        //檔頭: pass 各複製版(換亂數種子)之七相位等效年化皆達判準
        assert.equal(gradeOf({ ...base, repsOk: [true, true, true] }), 'pass')
        assert.equal(gradeOf({ repsOk: [true], nOrders: 0, segZ: [], halves: [], repsAbove: [] }), 'pass')
        //有一個複製版未達即不是 pass; 無複製版資料不得判 pass
        assert.notEqual(gradeOf({ ...base, repsOk: [true, false, true] }), 'pass')
        assert.notEqual(gradeOf({ ...base, repsOk: [] }), 'pass')
    })

    it('above:各段合併後顯著高於參照、各段之超額皆為正、各複製版皆高於參照之平均', () => {
        assert.equal(gradeOf(base), 'above')
        //合併 z = 2.4 ÷ √2 ≈ 1.70(p ≈ 0.045)仍算; 2.2 ÷ √2 ≈ 1.56(p ≈ 0.06)不算
        assert.equal(gradeOf({ ...base, segZ: [1.2, 1.2] }), 'above')
        assert.equal(gradeOf({ ...base, segZ: [1.1, 1.1] }), 'level')
    })

    it('mixed:合併後顯著但分段或複製版不一致;或某一段單獨即明顯較高而合併後不顯著', () => {
        assert.equal(gradeOf({ ...base, segZ: [6, -1], halves: [48, -5] }), 'mixed', '合併顯著、分段超額不同號')
        assert.equal(gradeOf({ ...base, repsAbove: [true, false, true] }), 'mixed', '合併顯著、有一個亂數種子未高於參照')
        assert.equal(gradeOf({ ...base, halves: [0, 5] }), 'mixed', '超額為 0 不算正')
        //只在部分期間成立: 前段明顯較高、後段明顯較低, 合併後不顯著(合併 z ≈ 1.29)
        assert.equal(gradeOf({ ...base, segZ: [5.9, -4.07], halves: [48, -27] }), 'mixed')
        //單一分段只是普通顯著(z 1.97, p ≈ 0.024 > pStrong)而另一段為負 ⇒ 不算 mixed(兩段各看一次, 偶然過 0.05 並不少見)
        assert.equal(gradeOf({ ...base, segZ: [1.97, -0.87], halves: [16, -5] }), 'level')
    })

    it('level:與參照無顯著差異;回測期內沒有下單者亦為 level(不因「不下單勝過虧損之隨機挑」而得高等級)', () => {
        assert.equal(gradeOf({ ...base, segZ: [0.6, 0.6] }), 'level')
        assert.equal(gradeOf({ ...base, segZ: [-0.5, 0.2] }), 'level')
        assert.equal(gradeOf({ ...base, nOrders: 0 }), 'level')
        assert.equal(gradeOf({ ...base, segZ: [], p: null }), 'level')
        assert.equal(gradeOf({ ...base, segZ: [NaN], p: NaN }), 'level')
        assert.equal(gradeOf(), 'level')
    })

    it('below:各段合併後顯著低於參照', () => {
        assert.equal(gradeOf({ ...base, segZ: [-2.5, -3.7], halves: [-8, -27] }), 'below')
        assert.equal(gradeOf({ ...base, segZ: [-1.2, -1.2], halves: [-1, -1] }), 'below')
        assert.equal(gradeOf({ ...base, segZ: [-1.1, -1.1], halves: [-1, -1] }), 'level')
    })

    it('無分段資料時退回全段之單側 p', () => {
        assert.equal(gradeOf({ ...base, segZ: [], p: 0.0154 }), 'above')
        assert.equal(gradeOf({ ...base, segZ: [], p: 0.3 }), 'level')
        assert.equal(gradeOf({ ...base, segZ: [], p: 1 }), 'below')
    })

    it('門檻可由設定給定', () => {
        assert.equal(gradeOf({ ...base, segZ: [1.1, 1.1] }, { pAbove: 0.1, pBelow: 0.9 }), 'above')
        assert.equal(gradeOf({ ...base, segZ: [1.97, -0.87], halves: [16, -5] }, { pStrong: 0.05 }), 'mixed')
    })

    it('等級之序、否決與說明:below < level < mixed < above < pass;level / below / 舊制 fail 否決;說明不含數字', () => {
        assert.deepEqual(GRADES, ['below', 'level', 'mixed', 'above', 'pass'])
        assert.deepEqual(GRADES.map(gradeRank), [0, 1, 2, 3, 4])
        assert.equal(gradeRank('fail'), gradeRank('level'), '舊制之 fail 視同 level')
        assert.equal(gradeRank(null), -1)
        assert.deepEqual(['pass', 'above', 'mixed', 'level', 'below', 'fail'].map(gradeVetoed), [false, false, false, true, true, true])
        for (let g of [...GRADES, 'fail']) {
            assert(gradeLabel(g).startsWith(g), g)
            assert(!/\d/.test(gradeLabel(g)), `說明不得含數字: ${gradeLabel(g)}`)
        }
    })

    it('設定之預設:分級啟用、參照固定做多比例、合併門檻 0.05 / 0.95、單段明顯門檻 0.01、回測期分 2 段;enabled false 即回到二元旗標', () => {
        //backtestCfg 檔頭: grade 分級旗標(預設啟用); matchSides 預設 true
        assert.deepEqual(backtestCfg({}).grade, { enabled: true, pAbove: 0.05, pBelow: 0.95, pStrong: 0.01, splits: 2, matchSides: true })
        assert.equal(backtestCfg({ backtest: { grade: { enabled: false } } }).grade.enabled, false)
        assert.equal(backtestCfg({ backtest: { grade: { splits: 3, matchSides: false } } }).grade.splits, 3)
        assert.equal(backtestCfg({ backtest: { grade: { matchSides: false } } }).grade.matchSides, false)
    })
})

//g_backtest.mjs(子行程)之參照各抽全部相同者(規則 R-BT-15): 標準差恰為 0、z 為 0 —— 平均之捨入殘值(約 1e-15)不當成離散
//  合成策略庫 4 隻(兩多兩空): 前兩隻訊號多、後兩隻訊號極少
//    甲(全選): 隨機挑每抽亦為全庫 ⇒ 參照各抽 = 成品
//    乙(只選前兩隻): 每隻訊號數逾隨機挑之 1.75 倍 ⇒ 訊號量相當之參照每次挑 4 隻 = 全庫 ⇒ 參照各抽相同而不等於成品
describe('回測期旗標之參照各抽全部相同(規則 R-BT-15)', function () {
    this.timeout(180000)
    let BARS = 900
    let t0 = '2020-01-01T00:00:00'
    let isoBar = (b) => iso(tms(t0) + b * 86400000)
    let t
    let dirL
    before(async () => {
        t = makeTmp('backtestSameRef')
        let lib = path.join(t.dir, 'lib')
        let bars = synthBars({ barHours: 24, nBars: BARS, time0: t0, seed: 20261123 })
        let F = synthFactors(bars)
        let vs = F.f_ret3.map((x) => x.param).sort((a, b) => a - b)
        let edit = (i, s) => {
            let p = [0.5, 0.48, 0.975, 0.025][i]
            s.conds = [{ key: 'f_ret3', sym: i % 2 === 0 ? '>' : '<', th: vs[Math.floor(p * (vs.length - 1))], opr: 'and' }]
            s.numTrade = entryBarsOf(s, bars, F).filter((e) => e >= BARS * 0.25 && e <= BARS * 0.6).length
            s.summary.numTrade = s.numTrade
        }
        writeSynthLib(lib, { key: 'SYN_1day', barHours: 24, nBars: BARS, time0: t0, n: 4, seed: 20261123, edit })
        dirL = path.join(t.dir, 'ledger')
        await buildLedger({ libraryRoot: lib, keyOhlc: 'SYN_1day', barHours: 24, log: () => {}, endTime: isoBar(560), outDir: dirL })
    })
    after(() => {
        t.cleanup()
    })

    let flagOf = (name, code, nullDraws = 10) => {
        let root = path.join(t.dir, name)
        fs.mkdirSync(path.join(root, 'rsi'), { recursive: true })
        fs.writeFileSync(path.join(root, 'pick.mjs'), code, 'utf8')
        fs.writeFileSync(path.join(root, 'settings.json'), JSON.stringify({
            periods: { train: { start: t0, end: isoBar(300) }, backtest: { start: isoBar(330), end: isoBar(560) } },
            eval: { ledgerDir: dirL, warmupDays: 60, cadenceDays: 7, phases: [0, 3], horizons: [7], nullDraws: 4, seed: 7, limits: { monthlyOrders: 400, peakHold: 50 } },
            score: { ladder1: { S: 15, nullP: 0.05 }, ladder2: { freshMin: 10, worstPhaseMin: 5 }, ladder3: { monthlyOrders: 300, peakHold: 30 }, freqBands: [100, 250] },
            backtest: { enabled: true, ledgerDir: dirL, resultDir: path.join(root, 'bt_out'), privateRoot: path.join(t.dir, 'private'), replicas: 1, nullDraws },
            rsi: { root: './rsi' },
            records: {},
            dispatch: {},
        }), 'utf8')
        let r = spawnSync(process.execPath, [path.join(FD_ROOT, 'src', 'cli', 'backtest.mjs'), '--pick', path.join(root, 'pick.mjs'), '--name', 'x', '--dir', path.join(root, 'bt_out')], { cwd: root, env: { ...process.env, ARSI_ROOT: root, ARSI_HARNESS: '1' }, windowsHide: true, encoding: 'utf8', timeout: 120000 })
        assert.strictEqual(r.status, 0, `${r.stdout}\n${r.stderr}`.slice(0, 600))
        return JSON.parse(fs.readFileSync(path.join(root, 'bt_out', 'x.json'), 'utf8'))
    }

    it('參照各抽 = 成品(全選):參照與同劑量虛無之 sd、z 皆為 0,各段之超額與 z 皆為 0,等級 level', () => {
        let o = flagOf('all', 'export default function pick(ctx) {\n    return Array.from({ length: ctx.n }, (v, i) => i)\n}\n')
        assert(o.op.nOrders.every((n) => n > 0), '前提: 有下單')
        assert.deepEqual([o.ref.sd, o.ref.z, o.null.sd, o.null.z], [0, 0, 0, 0])
        assert.deepEqual(o.segments.map((s) => [s.excess, s.z]), [[0, 0], [0, 0]])
        assert.strictEqual(o.flag, 'level')
    })

    it('參照各抽相同而不等於成品(訊號量相當之參照挑滿全庫):有超額而無離散 ⇒ z 為 0、不得顯著;等級 level', () => {
        //抽數 3: 本資料之各抽平均會留下捨入殘值(直接取標準差者非 0); 抽數 10: 殘值恰為 0
        for (let nullDraws of [3, 10]) {
            let o = flagOf(`two${nullDraws}`, 'export default function pick() {\n    return [0, 1]\n}\n', nullDraws)
            assert(o.op.nOrders.every((n) => n > 0), '前提: 有下單')
            assert.strictEqual(o.ref.kind, 'side+vol', '前提: 採訊號量相當之參照')
            assert(o.segments.every((s) => s.excess !== 0), `前提: 各段與參照有差: ${JSON.stringify(o.segments)}`)
            assert.deepEqual([o.ref.sd, o.ref.z], [0, 0], `抽數 ${nullDraws}`)
            assert.deepEqual(o.segments.map((s) => s.z), [0, 0], `抽數 ${nullDraws}`)
            assert.strictEqual(o.flag, 'level', `抽數 ${nullDraws}`)
        }
    })

    it('各抽相異(只選一隻, 同劑量隨機挑):標準差大於 0, z =(成品 − 各抽均)÷ 標準差', () => {
        let o = flagOf('one', 'export default function pick() {\n    return [0]\n}\n')
        assert(o.null.sd > 0, `sd ${o.null.sd}`)
        //各欄皆四捨五入至 2 位: 容許差依之
        let diff = o.op.eqYr.mean - o.null.mean
        assert(Math.abs(o.null.z * o.null.sd - diff) <= 0.005 * (Math.abs(o.null.z) + o.null.sd) + 0.02, `z ${o.null.z} sd ${o.null.sd} 差 ${diff}`)
    })
})
