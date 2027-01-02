import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { buildLedger } from '../src/eval/ledgerBuild.mjs'
import { loadLedger } from '../src/eval/ledger.mjs'
import { makeEvaluator } from '../src/eval/evalCore.mjs'
import * as BG from '../src/eval/barGrid.mjs'
import { readEvents, trailingFailures } from '../src/arsi/runner.mjs'
import { waitRunEnd } from '../src/arsi/waitEnd.mjs'
import { makeTmp, writeSynthLedger, makeTrainEvaluator } from './tools/synthLedger.mjs'
import { writeSynthLib, writeSynthSeries, ledgerDigestOf } from './tools/synthLib.mjs'
import { makeSynthProject, runEntry } from './tools/synthProject.mjs'


//範圍與口徑之參數給了而無效一律拋錯(規則 R-EV-65): 建帳本之 endTime、limit、seriesDir、K 線檔、策略檔之 sym / opr; 評估之 fromBar、toBar、accept、fitEnd、L.endBar; 事件檔讀不到時之守門
//  各案標 [紅] 者於改前之 src 失敗(改前: 靜默當成未給或放行); 標 [對照] 者改前改後皆通過(合法輸入之行為不變)

//NOT_INT, 給了而不是非負整數之值(非數字字串、NaN、負數、小數、空字串、陣列、物件、布林、±Infinity、BigInt、函數)
let NOT_INT = ['abc', NaN, -1, '-1', 1.5, '1.5', '', ' ', [], [3], {}, true, false, Infinity, -Infinity, 3n, () => 3]
let nameOf = (v) => `${typeof v} ${typeof v === 'bigint' ? `${v}n` : (typeof v === 'number' ? String(v) : JSON.stringify(v))}`
//throwsMsg, 執行 fn 須拋 Error 而訊息恰為 msg(訊息不帶輸入值)
let throwsMsg = (fn, msg, name) => assert.throws(fn, (err) => {
    assert.equal(err.message, msg, name)
    return true
}, name)
let rejectsMsg = (fn, msg, name) => assert.rejects(fn, (err) => {
    assert.equal(err.message, msg, name)
    return true
}, name)
let quiet = () => {}

describe('範圍參數: 建帳本(buildLedger)', function () {
    let t
    let lib
    let ser
    let S
    let END = '2021-06-01T00:00:00'
    let base
    before(async () => {
        t = makeTmp('rangeArgsLedger')
        lib = path.join(t.dir, 'lib')
        ser = path.join(t.dir, 'ser')
        S = writeSynthLib(lib, { n: 6 })
        writeSynthSeries(ser, S.bars)
        base = { libraryRoot: lib, keyOhlc: 'SYN_1day', endTime: END, barHours: 24, log: quiet }
    })
    after(() => {
        t.cleanup()
    })
    let k = 0
    let out = () => path.join(t.dir, `out${k++}`)

    it('[紅] endTime 須為 YYYY-MM-DDTHH:mm:ss: 帶毫秒、帶時區、只有日期、不存在之日期、非字串 ⇒ 拋 invalid endTime、不建輸出夾(原: 帶毫秒者以字串比較而多收終點那一根)', async () => {
        let MSG = 'invalid endTime: must be a time string YYYY-MM-DDTHH:mm:ss (no milliseconds and no time zone)'
        for (let v of ['2021-06-01T00:00:00.000', '2021-06-01T00:00:00.5', '2021-06-01T00:00:00Z', '2021-06-01T00:00:00+08:00', '2021-06-01', '2021-06-01 00:00:00', '2021-02-30T00:00:00', '2021-06-01T24:00:00', '', 'abc', NaN, 20210601, null, undefined, [END], {}, true]) {
            let o = out()
            await rejectsMsg(() => buildLedger({ ...base, endTime: v, outDir: o }), MSG, nameOf(v))
            assert.equal(fs.existsSync(o), false, `未建輸出夾 ${nameOf(v)}`)
        }
        //先於讀任何檔: 策略庫不存在者亦得同一訊息
        await rejectsMsg(() => buildLedger({ ...base, libraryRoot: path.join(t.dir, 'nolib'), endTime: '2021-06-01T00:00:00.000', outDir: out() }), MSG, '先於讀檔')
    })

    it('[對照] endTime 恰為某一根之開盤時間 ⇒ 不含該根', async () => {
        let o = out()
        let m = await buildLedger({ ...base, outDir: o })
        let iEnd = S.bars.findIndex((b) => b.time === END)
        assert(iEnd > 100)
        assert.equal(m.nBars, iEnd)
    })

    it('[紅] startTime 帶毫秒 ⇒ 拋 invalid startTime(與 endTime 同一判準), 先於讀任何檔', async () => {
        let MSG = 'invalid startTime: must be the open time of a bar of the K lines (a time string in the same format as the K lines) and earlier than endTime'
        await rejectsMsg(() => buildLedger({ ...base, libraryRoot: path.join(t.dir, 'nolib'), startTime: '2020-02-01T00:00:00.000', outDir: out() }), MSG, '毫秒')
    })

    it('[紅] limit 給了而非非負整數 ⇒ 拋 invalid limit、不建輸出夾(原: 靜默建成全庫)', async () => {
        let MSG = 'invalid limit: must be a non-negative integer (0 for all strategies)'
        for (let v of NOT_INT) {
            let o = out()
            await rejectsMsg(() => buildLedger({ ...base, limit: v, outDir: o }), MSG, nameOf(v))
            assert.equal(fs.existsSync(o), false, `未建輸出夾 ${nameOf(v)}`)
        }
        //讀取即拋錯之屬性: 不當成未給
        let o = out()
        await assert.rejects(async () => buildLedger({
            ...base,
            outDir: o,
            get limit() {
                throw new Error('boom')
            },
        }))
        assert.equal(fs.existsSync(o), false)
    })

    it('[對照] limit 未給(undefined、null)與 0 = 全部; 正整數 = 前 N 隻', async () => {
        let r = []
        for (let v of [undefined, null, 0, 2]) {
            let o = out()
            let m = await buildLedger({ ...base, limit: v, outDir: o })
            r.push([m.nStrategies, ledgerDigestOf(o)])
        }
        assert.deepEqual(r.map((x) => x[0]), [6, 6, 6, 2])
        assert.equal(r[1][1], r[0][1])
        assert.equal(r[2][1], r[0][1])
    })

    it('[對照] limit 為數字字串 ⇒ 轉型後使用(與數字者逐位相同)', async () => {
        let a = out()
        let b = out()
        let m = await buildLedger({ ...base, limit: '2', outDir: a })
        await buildLedger({ ...base, limit: 2, outDir: b })
        assert.equal(m.nStrategies, 2)
        assert.equal(ledgerDigestOf(a), ledgerDigestOf(b))
    })

    it('[紅] seriesDir 給了而非非空字串 ⇒ 拋 invalid seriesDir、不建輸出夾(原: 靜默建出沒有外部序列之帳本)', async () => {
        for (let v of ['', 0, 1, NaN, true, false, [], [ser], {}]) {
            let o = out()
            await rejectsMsg(() => buildLedger({ ...base, seriesDir: v, outDir: o }), 'invalid seriesDir: must be a non-empty string', nameOf(v))
            assert.equal(fs.existsSync(o), false, `未建輸出夾 ${nameOf(v)}`)
        }
    })

    it('[對照] seriesDir 未給(undefined、null)⇒ 不建入; 給了路徑 ⇒ 建入', async () => {
        for (let [v, want] of [[undefined, false], [null, false], [ser, true]]) {
            let o = out()
            await buildLedger({ ...base, seriesDir: v, outDir: o })
            assert.equal(fs.existsSync(path.join(o, 'ser.f64')), want)
        }
    })

    it('[紅] K 線檔: 讀不到、不是 JSON、不是陣列、時間格式與 endTime 不同 ⇒ 固定訊息(不帶路徑)、不建輸出夾', async () => {
        let bars = S.bars
        let F = 'invalid keyOhlc: must be the name of a readable JSON file (an array of bars) in the ohlc folder of libraryRoot'
        let T = 'invalid keyOhlc: must be the name of a K-line file whose bar times are all in the format YYYY-MM-DDTHH:mm:ss'
        let put = (name, text) => {
            fs.writeFileSync(path.join(lib, 'ohlc', `${name}.json`), text)
            return name
        }
        let cases = [
            ['noSuchFile', F],
            [put('bad1', '[{'), F],
            [put('bad2', '{"a":1}'), F],
            [put('bad3', 'null'), F],
            [put('ms', JSON.stringify(bars.map((b) => ({ ...b, time: `${b.time}.000` })))), T],
            [put('one', JSON.stringify(bars.map((b, i) => (i === 700 ? { ...b, time: b.time.replace('T', ' ') } : b)))), T],
            [put('hole', JSON.stringify(bars.map((b, i) => (i === 3 ? null : b)))), T],
        ]
        for (let [key, msg] of cases) {
            let o = out()
            await rejectsMsg(() => buildLedger({ ...base, keyOhlc: key, outDir: o }), msg, key)
            assert.equal(fs.existsSync(o), false, key)
        }
        //其餘之必要檔與資料夾: 因子夾、策略夾、因子檔、策略檔讀不到; 外部序列夾不是資料夾 ⇒ 固定訊息(至多帶檔名)、code 為系統錯誤碼
        let libNo = (name, edit) => {
            let d = path.join(t.dir, name)
            writeSynthLib(d, { n: 6 })
            edit(d)
            return d
        }
        let gone = (rel) => (d) => fs.rmSync(path.join(d, rel), { recursive: true })
        let broken = (rel) => (d) => fs.writeFileSync(path.join(d, rel), '[{')
        let fac = fs.readdirSync(path.join(lib, 'param')).sort()[0]
        let more = [
            [{ libraryRoot: libNo('noParam', gone('param')) }, 'invalid libraryRoot: must have a readable param folder', 'ENOENT'],
            [{ libraryRoot: libNo('noStrategies', gone('strategies')) }, 'invalid libraryRoot: must have a readable strategies folder', 'ENOENT'],
            [{ libraryRoot: libNo('badFactor', broken(`param/${fac}`)) }, `invalid factor file ${fac}: must be a readable JSON file`, null],
            [{ libraryRoot: libNo('badStrategy', broken('strategies/s02.json')) }, 'invalid content of strategy s02.json: must be a readable JSON file', null],
            [{ seriesDir: path.join(lib, 'ohlc', 'bad1.json') }, 'invalid seriesDir: must be a readable folder', 'ENOTDIR'],
        ]
        for (let [over, msg, code] of more) {
            let o = out()
            await assert.rejects(() => buildLedger({ ...base, ...over, outDir: o }), (err) => {
                assert.equal(err.message, msg)
                assert(code === null || err.code === code, `${msg}: ${err.code}`)
                return true
            })
            assert.equal(fs.existsSync(o), false, msg)
        }
    })

    it('[紅] 帳本檔寫不成或舊檔移不掉(該位置為資料夾)⇒ 固定訊息, 只帶檔名、不帶路徑(原: 系統訊息含完整路徑); 失敗者不留下 meta.json', async () => {
        //name 之位置先放一個資料夾; meta.json、ser.f64、unit.f64 於寫出前或未給該項時移除, 其餘為寫入
        for (let [name, what] of [['meta.json', 'remove the old'], ['ser.f64', 'remove the old'], ['unit.f64', 'remove the old'], ['off.u32', 'write the'], ['px.f64', 'write the'], ['ids.json', 'write the']]) {
            let o = out()
            fs.mkdirSync(path.join(o, name, 'x'), { recursive: true })
            await rejectsMsg(() => buildLedger({ ...base, outDir: o }), `failed to ${what} ledger file ${name}`, name)
            assert.equal(fs.existsSync(path.join(o, 'meta.json')), name === 'meta.json', name)
            assert(fs.existsSync(path.join(o, name, 'x')), `${name}: 原有之資料夾未動`)
        }
        let f = out()
        fs.writeFileSync(f, 'x')
        await rejectsMsg(() => buildLedger({ ...base, outDir: f }), 'failed to create the ledger folder', '輸出夾之位置為檔案')
        assert.equal(fs.readFileSync(f, 'utf8'), 'x')
    })

    //libOf, 另建一個策略庫: 第 2 隻(s01.json)之第 1 個條件改以 edit
    let libOf = (name, edit) => {
        let d = path.join(t.dir, name)
        writeSynthLib(d, {
            n: 6,
            edit: (i, s) => {
                if (i === 1) {
                    edit(s)
                }
            },
        })
        return d
    }

    it('[紅] 條件之 sym 只收 > 與 <: 其餘(含 null、>=、數字)⇒ 拋錯並指名策略檔、不建輸出夾(原: 一律當 <)', async () => {
        let j = 0
        for (let v of ['>=', '<=', '=', '==', '', ' >', 'gt', null, 1, true, [], ['>'], {}]) {
            let d = libOf(`sym${j++}`, (s) => {
                s.conds[0].sym = v
            })
            let o = out()
            await rejectsMsg(() => buildLedger({ ...base, libraryRoot: d, outDir: o }), 'invalid conds[0].sym of strategy s01.json: must be one of \'>\', \'<\'', nameOf(v))
            assert.equal(fs.existsSync(o), false, nameOf(v))
        }
    })

    it('[對照] sym 未給 ⇒ 等同 >; 其餘之輸出不變', async () => {
        //s02 為做多(sym 為 '>'); 刪去其 sym 後之帳本與原帳本逐位相同
        let d = path.join(t.dir, 'symNone')
        writeSynthLib(d, {
            n: 6,
            edit: (i, s) => {
                if (i === 2) {
                    assert.equal(s.conds[0].sym, '>')
                    delete s.conds[0].sym
                }
            },
        })
        let a = out()
        let b = out()
        let m = await buildLedger({ ...base, libraryRoot: d, outDir: a })
        await buildLedger({ ...base, outDir: b })
        assert.equal(m.rule.nSymOther, 0)
        assert.equal(ledgerDigestOf(a), ledgerDigestOf(b))
    })

    it('[紅] 條件之 opr 只收 and 與 or(未給或 null 為 and): 其餘 ⇒ 拋錯(原: 一律當 and); settings 與條件之元素不是物件者亦拋', async () => {
        let j = 0
        for (let v of ['AND', 'xor', '', 0, true, [], {}]) {
            let d = libOf(`opr${j++}`, (s) => {
                s.conds[0].opr = v
            })
            await rejectsMsg(() => buildLedger({ ...base, libraryRoot: d, outDir: out() }), 'invalid conds[0].opr of strategy s01.json: must be one of \'and\', \'or\'', nameOf(v))
        }
        let d1 = libOf('stArr', (s) => {
            s.settings = [1]
        })
        await rejectsMsg(() => buildLedger({ ...base, libraryRoot: d1, outDir: out() }), 'invalid settings of strategy s01.json: must be an object', 'settings')
        //每根秒數之宣告: 與 barHours 不符者拋、相符者不拋
        let isecOf = (name, v) => libOf(name, (s) => {
            s.settings.intervalSec = v
        })
        for (let v of [3600, '3600', 'abc', true]) {
            await rejectsMsg(() => buildLedger({ ...base, libraryRoot: isecOf(`isec${j++}`, v), outDir: out() }), 'invalid settings.intervalSec of strategy s01.json: must equal barHours * 3600', nameOf(v))
        }
        for (let v of [86400, '86400', null]) {
            await assert.doesNotReject(() => buildLedger({ ...base, libraryRoot: isecOf(`isec${j++}`, v), outDir: out() }), nameOf(v))
        }
        let d2 = libOf('condStr', (s) => {
            s.conds[0] = 'f_ret3 > 1'
        })
        await rejectsMsg(() => buildLedger({ ...base, libraryRoot: d2, outDir: out() }), 'invalid conds[0] of strategy s01.json: must be an object', 'conds[0]')
    })
})

describe('範圍參數: 評估(evalPolicy 之 opt、cfg.fitEnd、L.endBar)', function () {
    let t
    let L
    let ev
    let CFG = { warmupDays: 60, cadenceDays: 7, phases: [0, 3], horizons: [7], nullDraws: 4, seed: 11 }
    let pick = (ctx) => [1, 2, 3, 4, 5]
    let FROM = 1200
    //valueOf, 評估結果去除耗時之欄(逐值比較用)
    let valueOf = (m) => JSON.stringify(m, (key, v) => (key === 'sec' || key === 'tookSec' || key === 'ms' ? undefined : v))
    before(() => {
        t = makeTmp('rangeArgsEval')
        writeSynthLedger(t.dir, { n: 60, nBars: 2400, seed: 5 })
        L = loadLedger(t.dir)
        ev = makeTrainEvaluator(L, CFG)
    })
    after(() => {
        t.cleanup()
    })

    it('[紅] fromBar、toBar 給了而非非負整數 ⇒ 拋 invalid opt.<鍵>、不執行挑選函數(原: 靜默評估全期)', () => {
        for (let key of ['fromBar', 'toBar']) {
            for (let v of NOT_INT) {
                let n = 0
                throwsMsg(() => ev.evalPolicy((ctx) => {
                    n++
                    return pick(ctx)
                }, { [key]: v }), `invalid opt.${key}: must be a non-negative integer`, `${key} ${nameOf(v)}`)
                assert.equal(n, 0, '未執行挑選函數')
            }
            //讀取即拋錯之屬性: 視為無效(訊息固定)
            let o = {}
            Object.defineProperty(o, key, {
                enumerable: true,
                get: () => {
                    throw new Error('boom')
                },
            })
            throwsMsg(() => ev.evalPolicy(pick, o), `invalid opt.${key}: must be a non-negative integer`, `${key} getter`)
        }
    })

    it('[紅] fromBar、toBar 為數字字串 ⇒ 轉型後使用(與數字者逐值相同); 與全期不同', () => {
        let all = valueOf(ev.evalPolicy(pick, {}))
        for (let key of ['fromBar', 'toBar']) {
            let a = valueOf(ev.evalPolicy(pick, { [key]: String(FROM) }))
            assert.equal(a, valueOf(ev.evalPolicy(pick, { [key]: FROM })), key)
            assert.notEqual(a, all, `${key} 生效`)
        }
    })

    it('[對照] fromBar、toBar 未給(undefined、null)⇒ 全期', () => {
        let all = valueOf(ev.evalPolicy(pick, {}))
        for (let key of ['fromBar', 'toBar']) {
            for (let v of [undefined, null]) {
                assert.equal(valueOf(ev.evalPolicy(pick, { [key]: v })), all, `${key} ${String(v)}`)
            }
        }
    })

    it('[紅] accept 給了而非函數 ⇒ 拋 invalid opt.accept(原: 當成未給而全收); [對照] 未給 = 全收', () => {
        for (let v of [true, false, 0, 1, '', 'yes', {}, [], NaN]) {
            throwsMsg(() => ev.evalPolicy(pick, { accept: v }), 'invalid opt.accept: must be a function (sig, book) => boolean', nameOf(v))
        }
        let all = valueOf(ev.evalPolicy(pick, {}))
        assert.equal(valueOf(ev.evalPolicy(pick, { accept: null })), all)
        assert.notEqual(valueOf(ev.evalPolicy(pick, { accept: (sig, book) => book.open < 1 })), all)
    })

    it('[紅] cfg.fitEnd 之各側為空字串、cfg.fitEnd 有 long / short 以外之鍵 ⇒ 建評估器即拋(原: 當成未給而不設求解窗終點)', () => {
        let G = 'must be a time on the bar grid of the ledger (the open time of a bar, in the same string format as the K lines)'
        for (let side of ['long', 'short']) {
            throwsMsg(() => makeTrainEvaluator(L, { ...CFG, fitEnd: { [side]: '' } }), `invalid cfg.fitEnd.${side}: ${G}`, side)
        }
        throwsMsg(() => makeTrainEvaluator(L, { ...CFG, fitEnd: { lnog: L.meta.time0 } }), 'invalid cfg.fitEnd: must only have keys long, short (unknown key: lnog)', '拼錯')
        for (let v of ['2022-07-01T00:00:00', 1, true, []]) {
            throwsMsg(() => makeTrainEvaluator(L, { ...CFG, fitEnd: v }), 'invalid cfg.fitEnd: must be an object', nameOf(v))
        }
        //物件名稱未給 ⇒ 訊息以 eval 起首(設定檔之鍵名)
        throwsMsg(() => BG.fitEndOf(1, 0, 86400000), 'invalid eval.fitEnd: must be an object', '未給名稱')
        //對照: 只給一側亦生效(只留求解窗後之席之評估照跑, 且兩側所留者不同; 兩側皆未給者拒絕)
        let mk = (fitEnd) => makeTrainEvaluator(L, { ...CFG, fitEnd }).evalPolicy(pick, { afterFitOnly: true })
        let at = '2023-01-17T00:00:00'
        throwsMsg(() => mk(null), 'invalid opt.afterFitOnly: requires cfg.fitEnd (the end of the fitting window of each side)', '兩側皆未給')
        let [long, short] = [mk({ long: at }), mk({ short: at })]
        assert(long.afterFit.orders > 0 && short.afterFit.orders > 0, `${long.afterFit.orders} ${short.afterFit.orders}`)
        assert.notEqual(long.selHash, short.selHash)
    })

    it('[紅] L.endBar 給了而非非負整數 ⇒ 建評估器即拋(原: 靜默評估到帳本之末); [對照] 未給 = 帳本之末、數字 = 該棒為止', () => {
        let mk = (endBar) => makeEvaluator({ ...L, ntStatic: L.ntStatic || Int32Array.from({ length: L.n }, (_, s) => L.off[s + 1] - L.off[s]), endBar }, CFG)
        for (let v of NOT_INT) {
            throwsMsg(() => mk(v), 'invalid L.endBar: must be a non-negative integer', nameOf(v))
        }
        let all = valueOf(mk(undefined).evalPolicy(pick, {}))
        assert.equal(valueOf(mk(null).evalPolicy(pick, {})), all)
        let cut = valueOf(mk(1800).evalPolicy(pick, {}))
        assert.notEqual(cut, all)
        assert.equal(valueOf(mk('1800').evalPolicy(pick, {})), cut, '數字字串')
    })
})

describe('設定之時間(期間之界線與求解窗)須為 YYYY-MM-DDTHH:mm:ss', function () {
    //BAD_TIMES, 不是該格式而 Date.parse 收受、且換算後恰在棒格線上之寫法(每根 1 日之帳本): 不存在之日期(滾動為 3 月 2 日)、帶毫秒、24 時、無秒、只有日期、以空白分隔
    let BAD_TIMES = ['2023-02-30T00:00:00', '2023-01-17T00:00:00.000', '2023-01-16T24:00:00', '2023-01-17T00:00', '2023-01-17', '2023-01-17 00:00:00']
    let META = { time0: '2022-07-01T00:00:00', barHours: 24 }
    let T0 = Date.parse(`${META.time0}Z`)
    let DAY = 86400000
    let GRID = 'must be a time on the bar grid of the ledger'
    let STR = 'must be a time string (the same format as the K lines)'
    let stOf = () => ({ periods: { train: { start: '2022-07-01T00:00:00', end: '2024-01-01T00:00:00' }, backtest: { start: '2024-01-01T00:00:00', end: '2025-01-01T00:00:00' } }, eval: { fitEnd: { long: '2023-06-01T00:00:00', short: '2023-07-01T00:00:00' } } })

    it('[對照] 前提: 各無效寫法皆可由 Date.parse 解析且落在棒格線上(故只有格式之檢查才擋得下); 合法之寫法照收', () => {
        for (let v of BAD_TIMES) {
            let ms = Date.parse(`${v}Z`)
            assert.equal(Number.isFinite(ms) && (ms - T0) % DAY === 0, true, v)
        }
        for (let v of ['2022-07-01T00:00:00', '2023-01-17T00:00:00', '2022-06-01T00:00:00', '2024-02-29T00:00:00']) {
            assert.equal(BG.onBarGrid(v, T0, DAY), true, v)
        }
        assert.equal(BG.onBarGrid('2023-01-17T04:00:00', T0, DAY), false, '不在格線上')
        assert.doesNotThrow(() => BG.checkEvalSettings(stOf(), META))
        assert.deepEqual(BG.fitEndOf({ long: '2023-06-01T00:00:00' }, T0, DAY), { long: '2023-06-01T00:00:00', short: null })
    })

    it('[紅] onBarGrid、gridCheck、fitEndOf: 不是該格式者不算在格線上(原: 2023-02-30 滾動為 3 月 2 日而通過, 求解窗以另一日計)', () => {
        for (let v of BAD_TIMES) {
            assert.equal(BG.onBarGrid(v, T0, DAY), false, v)
            throwsMsg(() => BG.gridCheck(v, META, 'x'), `invalid x: ${GRID}`, v)
            for (let side of ['long', 'short']) {
                throwsMsg(() => BG.fitEndOf({ [side]: v }, T0, DAY), `invalid eval.fitEnd.${side}: ${GRID} (the open time of a bar, in the same string format as the K lines)`, `${side} ${v}`)
            }
        }
    })

    it('[紅] checkEvalSettings(組裝專案、g_eval.mjs、g_backtest.mjs、側寫共用): 期間之四個界線與求解窗之兩側', () => {
        for (let [seg, end, msg] of [['train', 'start', STR], ['train', 'end', GRID], ['backtest', 'start', GRID], ['backtest', 'end', STR]]) {
            for (let v of BAD_TIMES) {
                let st = stOf()
                st.periods[seg][end] = v
                throwsMsg(() => BG.checkEvalSettings(st, META), `invalid periods.${seg}.${end}: ${msg}`, `${seg}.${end} ${v}`)
            }
        }
        for (let side of ['long', 'short']) {
            let st = stOf()
            st.eval.fitEnd[side] = BAD_TIMES[0]
            throwsMsg(() => BG.checkEvalSettings(st, META), `invalid eval.fitEnd.${side}: ${GRID} (the open time of a bar, in the same string format as the K lines)`, side)
        }
        //以訓練期起點為計數下界者(eval.trainFromStart)直接呼叫 trainFromBarOf 亦同
        let st = stOf()
        st.eval.trainFromStart = true
        assert.equal(BG.trainFromBarOf(st, META, 549), 0)
        st.periods.train.start = '2022-07-02T00:00:00.000'
        throwsMsg(() => BG.trainFromBarOf(st, META, 549), `invalid periods.train.start: ${GRID} (required by eval.trainFromStart)`, 'trainFromStart')
    })

    it('[紅] 命令列(g_eval.mjs、g_rsi.mjs): 期間之界線為不存在之日期或帶毫秒 ⇒ 印 ERROR、離開碼 2、不回顯輸入值; [對照] 合法之設定照常', () => {
        let t = makeTmp('rangeArgsTimes')
        try {
            let { root } = makeSynthProject(t.dir, 'pj')
            let fp = path.join(root, 'settings.json')
            let st = JSON.parse(fs.readFileSync(fp, 'utf8'))
            fs.writeFileSync(path.join(root, 'p.mjs'), 'export default () => [1, 2, 3]\n')
            let evalArgs = ['--pick', 'p.mjs', '--mode', 'quick', '--out', 'o.json']
            for (let [seg, end, v, msg] of [['train', 'start', '2022-02-30T00:00:00', STR], ['backtest', 'start', '2023-02-01T00:00:00.000', GRID]]) {
                let s = JSON.parse(JSON.stringify(st))
                s.periods[seg][end] = v
                fs.writeFileSync(fp, JSON.stringify(s), 'utf8')
                for (let [cli, args] of [['eval.mjs', evalArgs], ['rsi.mjs', ['--mode', 'status']]]) {
                    let r = runEntry(root, ['src', 'cli', cli], args)
                    assert.equal(r.status, 2, `${cli} ${v}: ${r.out.join('\n')}${r.err}`)
                    assert(r.out.includes(`ERROR invalid periods.${seg}.${end}: ${msg}`), `${cli}: ${r.out.join('\n')}`)
                    assert(!(r.out.join('\n') + r.err).includes(v), '不回顯輸入值')
                }
            }
            fs.writeFileSync(fp, JSON.stringify(st), 'utf8')
            for (let [cli, args] of [['eval.mjs', evalArgs], ['rsi.mjs', ['--mode', 'status']]]) {
                let ok = runEntry(root, ['src', 'cli', cli], args)
                assert.equal(ok.status, 0, `${cli}: ${ok.out.join('\n')}${ok.err}`)
            }
        }
        finally {
            t.cleanup()
        }
    })
})

describe('事件檔讀不到時之守門(readEvents、waitRunEnd、起跑前自檢)', function () {
    let t
    before(() => {
        t = makeTmp('rangeArgsEvents')
    })
    after(() => {
        t.cleanup()
    })

    it('[紅] readEvents: 檔在而讀不到(此處為資料夾)⇒ 拋固定訊息、不帶路徑、code 為系統錯誤碼; [對照] 檔案不存在 ⇒ []', () => {
        let fd = path.join(t.dir, 'events_dir.jsonl')
        fs.mkdirSync(fd)
        assert.throws(() => readEvents(fd), (err) => {
            assert.equal(err.message, 'can not read the events file')
            assert.equal(typeof err.code, 'string')
            assert(err.code.length > 0 && err.code !== 'ENOENT', err.code)
            return true
        })
        assert.deepEqual(readEvents(path.join(t.dir, 'none.jsonl')), [])
        assert.deepEqual(readEvents(path.join(t.dir, 'no_dir', 'none.jsonl')), [], '上層夾亦不存在')
        let fp = path.join(t.dir, 'ok.jsonl')
        fs.writeFileSync(fp, '{"event":"round-done","ok":false}\nbroken\n\n{"event":"run-failed"}\n')
        assert.equal(trailingFailures(readEvents(fp)), 2, '壞列照舊略過')
    })

    //waitOf, 以替身執行等待: reads 為各次讀事件檔之結果(陣列或 'busy'); locks 為各次鎖之狀態
    let waitOf = async (reads, locks, over = {}) => {
        let clock = 0
        let printed = []
        let nR = 0
        let nL = 0
        let code = await waitRunEnd({
            fpEvents: 'x',
            fpLock: 'y',
            since: 0,
            timeoutMs: 10000,
            pollMs: 1000,
            now: () => clock,
            sleep: async (ms) => {
                clock += ms
            },
            existsSync: () => false,
            print: (s) => printed.push(s),
            readEvents: () => {
                let r = reads[Math.min(nR++, reads.length - 1)]
                if (r === 'busy') {
                    throw Object.assign(new Error('can not read the events file'), { code: 'EBUSY' })
                }
                if (r === 'bad') {
                    throw new Error('invalid fpEvents: must be a non-empty string')
                }
                return r
            },
            peekRunLock: () => ({ running: locks[Math.min(nL++, locks.length - 1)], pid: 1 }),
            ...over,
        })
        return { code, printed }
    }
    let E = (event, extra = {}) => ({ at: '2026-01-01T00:00:00Z', event, ...extra })

    it('[紅] waitRunEnd: 事件檔暫時讀不到 ⇒ 續等; 已印之輪次不重印; 恢復後照常得結束事件', async () => {
        let r1 = E('round-done', { round: 1 })
        let r2 = E('round-done', { round: 2 })
        let r = await waitOf([[r1], 'busy', [r1, r2], [r1, r2, E('run-done')]], [true])
        assert.equal(r.code, 0)
        assert.deepEqual(r.printed, [`ROUND ${JSON.stringify(r1)}`, `ROUND ${JSON.stringify(r2)}`, `END ${JSON.stringify(E('run-done'))}`])
        //起點之事件: 時刻恰等於 since 者計入, 早於 since 者不計(對照)
        let at = Date.parse(E('x').at)
        assert.equal((await waitOf([[E('run-done')]], [true], { since: at })).code, 0)
        assert.equal((await waitOf([[E('run-done')]], [true], { since: at + 1 })).code, 4)
    })

    it('[紅] waitRunEnd: 鎖已釋放而復查時讀不到 ⇒ 不判為異常結束(vanished), 續等至讀得到; 至逾時仍讀不到 ⇒ 離開碼 4 並註明', async () => {
        //第 1 次: 執行中; 第 2 次: 鎖已不在而復查讀不到; 其後讀得到結束事件
        let r = await waitOf([[], [], 'busy', [E('run-failed')]], [true, false])
        assert.equal(r.code, 1)
        let z = await waitOf(['busy'], [true, false])
        assert.equal(z.code, 4)
        assert.deepEqual(JSON.parse(z.printed.at(-1).slice(4)), { event: 'timeout', running: false, pid: 1, detail: '事件檔讀不到' })
        //對照: 讀得到而無結束事件 ⇒ 仍判為異常結束
        assert.equal((await waitOf([[]], [true, false])).code, 5)
        //對照: 不帶系統錯誤碼者(參數不合)照拋
        await assert.rejects(() => waitOf(['bad'], [true]), /^Error: invalid fpEvents/)
    })

    it('[紅] 起跑前自檢(--mode round): 事件檔讀不到 ⇒ 不啟動(離開碼 3)、不建輪次; [對照] 上限為 0(不設)者不因此擋下', () => {
        let { root } = makeSynthProject(t.dir, 'pj')
        let fd = path.join(root, 'rsi', 'logs', 'events.jsonl')
        fs.mkdirSync(fd, { recursive: true })
        let fpSt = path.join(root, 'settings.json')
        let st = JSON.parse(fs.readFileSync(fpSt, 'utf8'))
        st.rsi.preflight = { ...st.rsi.preflight, quota: false }
        fs.writeFileSync(fpSt, JSON.stringify(st), 'utf8')
        let roundsOf = () => (fs.existsSync(path.join(root, 'rsi', 'rounds')) ? fs.readdirSync(path.join(root, 'rsi', 'rounds')).length : 0)
        let n0 = roundsOf()
        let r = runEntry(root, ['src', 'cli', 'rsi.mjs'], ['--mode', 'round', '--rounds', '1'])
        assert.equal(r.status, 3, r.out.join('\n') + r.err)
        assert(r.out.includes('本次不啟動: 事件檔 rsi/logs/events.jsonl 讀不到,無從得知連續失敗之輪數;查明後再起,或加 --force 起跑一次'), r.out.join('\n'))
        assert.equal(roundsOf(), n0, '未起輪')
        //上限為 0 ⇒ 不讀事件檔(以停止於其後之派工失敗為證: 訊息不含上句)
        st.rsi.preflight.maxConsecutiveFailures = 0
        fs.writeFileSync(fpSt, JSON.stringify(st), 'utf8')
        let r2 = runEntry(root, ['src', 'cli', 'rsi.mjs'], ['--mode', 'round', '--rounds', '1'])
        assert(!r2.out.join('\n').includes('無從得知連續失敗'), r2.out.join('\n'))
    })
})
