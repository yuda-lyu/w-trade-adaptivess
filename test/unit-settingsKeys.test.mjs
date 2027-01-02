import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { SETTINGS_KEYS, settingsKeysCheck } from '../src/cfgKeys.mjs'
import { backtestCfg } from '../src/domain/backtestCfg.mjs'
import { makeProject } from '../src/domain/domain.mjs'
import { checkEvalSettings } from '../src/eval/barGrid.mjs'
import { evalScoreOf, evalLimitsOf, evalCfgNumsOf } from '../src/eval/cfgNum.mjs'
import { loadLedger } from '../src/eval/ledger.mjs'
import { scoreOf } from '../src/eval/score.mjs'
import { normUnit } from '../src/eval/unit.mjs'
import { initProject, renderContract } from '../src/tools/initProject.mjs'
import { makeTmp, writeSynthLedger, makeTrainEvaluator, FD_ROOT } from './tools/synthLedger.mjs'
import { makeSynthProject, runEntry } from './tools/synthProject.mjs'


//設定檔之鍵名與初始化(規則 R-EV-65): 各節有不認得之鍵 ⇒ 拒絕(訊息列認得之鍵名, 並指出第一個不認得之鍵〔限 32 字元以內之識別字〕, 不帶值); 初始化遇壞掉之設定檔 ⇒ 拒絕、不寫任何檔; 只有換行不同之檔不改寫
//  各案標 [紅] 者於改前之 src 失敗; 標 [對照] 者改前改後皆通過

//SECRET, 不認得之鍵(識別字 ⇒ 訊息指出); VALUE, 其值(一律不出現於訊息)
let SECRET = 'mySecretKey9x7'
let VALUE = 'valueText5q8'
//keysMsg, 不認得之鍵之訊息(ks 為認得之鍵名; key 為所指出之鍵, null = 不指出)
let keysMsg = (where, ks, key = SECRET) => `invalid ${where}: must only have keys ${ks}${key === null ? '' : ` (unknown key: ${key})`}`
let clone = (o) => JSON.parse(JSON.stringify(o))
let refSt = () => JSON.parse(fs.readFileSync(path.join(FD_ROOT, 'settings.json'), 'utf8'))
let throwsMsg = (fn, msg, name) => assert.throws(fn, (err) => {
    assert.equal(err.message, msg, name)
    return true
}, name)

//KEYS_WANT, 各節認得之鍵(由文件與 src 之取用處人工列出, 不取自 SETTINGS_KEYS; 兩者不一致即紅): 節之路徑 → 鍵名
let KEYS_WANT = {
    'source': 'libraryRoot, keyOhlc, barHours, seriesDir, seriesOffGridMax, startTime, unit',
    'source.unit': 'rule, buffer, uIni',
    'source.unit.rule': 'stepSize, minQty, minNotional, asOf, source',
    'eval': 'ledgerDir, warmupDays, cadenceDays, nullDraws, actBins, sideActHalf, seed, tieSalt, replicaSeeds, replicaNullDraws, timeoutSec, geoTp, geoSl, phases, horizons, trainFromStart, capital, uPerOrder, fitEnd, limits',
    'eval.fitEnd': 'long, short',
    'eval.limits': 'monthlyOrders, peakHold',
    'periods': 'train, backtest, holdoutFrom',
    'periods.train': 'start, end',
    'periods.backtest': 'start, end',
    'score': 'ladder1, ladder2, ladder3, freqBands, sideFlow',
    'score.ladder1': 'S, nullP, timeP',
    'score.ladder2': 'freshMin, worstPhaseMin',
    'score.ladder3': 'monthlyOrders, peakHold',
    'score.sideFlow': 'baseShort, hi, lo',
    'score.sideFlow.baseShort': 'backtest, train',
    'backtest': 'enabled, privateRoot, ledgerDir, resultDir, minLadder, rule, replicas, nullDraws, grade, timeoutSec',
    'backtest.rule': 'meanMin, worstPhaseMin',
    'backtest.grade': 'enabled, pAbove, pBelow, pStrong, splits, matchSides',
    'rsi': 'root, nodesPerRound, parallelNodes, roundsPerRun, maxArmsPerNode, mechanicalDream, refDreams, refTopNodes, reverifyParallel, docLimits, preflight, sideRead, exposure, memberCheck, backfill, formGate, rankBy, autoFill, fillBacklogSec, fillParallel, replicaExt, guides, budget',
    'rsi.docLimits': 'maxBytes, keepBytes, keepRows',
    'rsi.preflight': 'lockStaleHours, quotaMaxPercent, maxConsecutiveFailures, quota',
    'rsi.sideRead': 'minNodes, top, corrAbs, lo, hi',
    'rsi.exposure': 'flags, minShift',
    'rsi.memberCheck': 'salts, nullDraws, minLadder, minRetention, maxNegHalves',
    'records': 'nodeDir, dreamDir, trashDir, workDir, toolboxDir',
    'dispatch': 'skillsRoot, envFile',
    'resources': 'cpuMax, ramUsedMaxGB, cpuStart, ramStartGB, sampleSec, pollSec, maxWaitMin, evalCpuStart, evalMaxWaitSec',
    'guard': 'forbidden',
}

//setAt, 於設定物件之某節(路徑)加一鍵(缺之節補空物件)
let setAt = (st, at, key, v) => {
    let o = st
    for (let k of at.split('.')) {
        if (o[k] === null || typeof o[k] !== 'object') {
            o[k] = {}
        }
        o = o[k]
    }
    o[key] = v
    return st
}

describe('設定檔各節不認得之鍵', function () {
    let t
    before(() => {
        t = makeTmp('settingsKeys')
    })
    after(() => {
        t.cleanup()
    })

    it('[紅] settingsKeysCheck: 每一節放入不認得之鍵 ⇒ 拋 invalid settings.<節>: must only have keys <認得之鍵> (unknown key: <該鍵>)(只指出第一個 32 字元以內之識別字, 不含值); 各節之鍵表與人工所列者相同', () => {
        for (let [at, ks] of Object.entries(KEYS_WANT)) {
            throwsMsg(() => settingsKeysCheck(setAt({}, at, SECRET, VALUE), 'settings.'), keysMsg(`settings.${at}`, ks), at)
            //認得之鍵(值任意; 值由各取用處檢查)⇒ 不拋
            for (let k of ks.split(', ')) {
                assert.doesNotThrow(() => settingsKeysCheck(setAt({}, at, k, null), 'settings.'), `${at}.${k}`)
            }
        }
        //前綴未給 ⇒ 節名不帶前綴
        throwsMsg(() => settingsKeysCheck({ dispatch: { zz: 1 } }), keysMsg('dispatch', 'skillsRoot, envFile', 'zz'), '未給前綴')
        //鑑別前提: 鍵表之每一個有下一層之節皆已列於上表
        let nested = []
        let walk = (tree, at) => {
            for (let [k, sub] of Object.entries(tree)) {
                if (sub !== null) {
                    nested.push([...at, k].join('.'))
                    walk(sub, [...at, k])
                }
            }
        }
        walk(SETTINGS_KEYS, [])
        assert.deepEqual(nested.sort(), Object.keys(KEYS_WANT).sort())
    })

    it('不認得之鍵逾 32 字元或含識別字以外之字元 ⇒ 鍵名不出現於訊息; 值一律不出現; 有多個者只看第一個(其後者不指出)', () => {
        let long = 'k'.repeat(33)
        let hidden = [long, 'sk-live-5q8', 'my key 5q8', 'https://u:pw5q8@host', 'a/dir5q8', '5q8abc', '鍵名5q8', 'a\u{1b}[31m5q8', '']
        let value = { inner: VALUE, [VALUE]: 1 }
        for (let [at, ks] of Object.entries(KEYS_WANT)) {
            for (let k of hidden) {
                throwsMsg(() => settingsKeysCheck(setAt({}, at, k, value), 'settings.'), keysMsg(`settings.${at}`, ks, null), `${at} ${JSON.stringify(k)}`)
            }
        }
        //邊界: 恰 32 字元之識別字 ⇒ 指出; 首字元為 $ 或底線者亦為識別字
        for (let k of ['k'.repeat(32), '$a5', '_a5']) {
            throwsMsg(() => settingsKeysCheck(setAt({}, 'records', k, VALUE), 'settings.'), keysMsg('settings.records', KEYS_WANT.records, k), k)
        }
        //多個: 依物件之鍵序取第一個不認得者(認得之鍵不計); 第一個不可指出 ⇒ 不改指其後者
        let dis = (o) => () => settingsKeysCheck({ dispatch: o }, 'settings.')
        throwsMsg(dis({ envFile: '.env', zz: 1, yy: 2 }), keysMsg('settings.dispatch', KEYS_WANT.dispatch, 'zz'), '第一個')
        throwsMsg(dis({ 'sk-live-5q8': 1, 'zz': 2 }), keysMsg('settings.dispatch', KEYS_WANT.dispatch, null), '第一個不可指出')
        //直接給設定物件之入口(訊息同出一處): 各走一次
        throwsMsg(() => evalScoreOf({ [long]: VALUE }, 'score'), keysMsg('score', KEYS_WANT.score, null), 'evalScoreOf')
        throwsMsg(() => backtestCfg({ backtest: { grade: { 'sk-live-5q8': VALUE } } }), keysMsg('backtest.grade', KEYS_WANT['backtest.grade'], null), 'backtestCfg')
        throwsMsg(() => normUnit({ rule: { stepSize: 0.001, minQty: 0.001, minNotional: 5 }, buffer: 0.1, uIni: 1000, [long]: VALUE }, 'unit'), keysMsg('unit', KEYS_WANT['source.unit'], null), 'normUnit')
    })

    it('[對照] 參考設定、最外層之自有欄、agents 與 rsi.budget 之內容、不是物件之節 ⇒ 不拋', () => {
        assert.doesNotThrow(() => settingsKeysCheck(refSt(), 'settings.'))
        assert.doesNotThrow(() => settingsKeysCheck({ name: 'x', myNote: { a: 1 }, agents: { node: { kind: 'opencode', anyKey: 1 } }, rsi: { budget: { anyKey: 1 }, exposure: false, memberCheck: false }, source: null, score: undefined }, 'settings.'))
    })

    it('[紅] 命令列入口: settings.json 之某節有不認得之鍵 ⇒ 印 ERROR、離開碼 2、不改寫任何檔; 去除後照常', () => {
        let { root } = makeSynthProject(t.dir, 'pjKeys')
        let fp = path.join(root, 'settings.json')
        let st = JSON.parse(fs.readFileSync(fp, 'utf8'))
        for (let [at, key] of [['eval', 'cadenceDay'], ['backtest.grade', 'pabove'], ['rsi.preflight', 'maxFailures']]) {
            fs.writeFileSync(fp, JSON.stringify(setAt(clone(st), at, key, 987654)), 'utf8')
            let r = runEntry(root, ['src', 'cli', 'rsi.mjs'], ['--mode', 'board'])
            assert.equal(r.status, 2, r.out.join('\n') + r.err)
            assert.deepEqual(r.out, [`ERROR ${keysMsg(`settings.${at}`, KEYS_WANT[at], key)}`])
            assert(!(r.out.join('') + r.err).includes('987654'), '不回顯輸入之值')
            assert.equal(fs.existsSync(path.join(root, 'rsi', 'ARMS_BOARD.md')), false, '未寫看板')
        }
        fs.writeFileSync(fp, JSON.stringify(st), 'utf8')
        let ok = runEntry(root, ['src', 'cli', 'rsi.mjs'], ['--mode', 'board'])
        assert.equal(ok.status, 0, ok.out.join('\n') + ok.err)
        assert(fs.existsSync(path.join(root, 'rsi', 'ARMS_BOARD.md')))
    })

    it('[紅] 直接給設定物件之入口(makeProject、checkEvalSettings、evalScoreOf、evalLimitsOf、backtestCfg、makeEvaluator、normUnit)同樣拒絕', () => {
        let { root, st } = makeSynthProject(t.dir, 'pjApi')
        assert(root)
        let inj = () => ({ dispatch: async () => ({ ok: false }), gate: null, catalogFile: path.join(root, 'cx.json') })
        throwsMsg(() => makeProject(setAt({ ...st, rsi: { ...st.rsi } }, 'rsi', SECRET, 1), inj()), keysMsg('settings.rsi', KEYS_WANT.rsi), 'makeProject rsi')
        throwsMsg(() => makeProject({ ...st, eval: { ...st.eval, [SECRET]: 1 } }, inj()), keysMsg('settings.eval', KEYS_WANT.eval), 'makeProject eval')
        assert.doesNotThrow(() => makeProject(st, inj()), '對照')
        //checkEvalSettings: 帳本之 meta 無效者亦檢鍵名
        for (let meta of [null, { time0: '2020-01-01T00:00:00', barHours: 4 }]) {
            throwsMsg(() => checkEvalSettings({ ...st, periods: { ...st.periods, [SECRET]: 1 } }, meta), keysMsg('periods', KEYS_WANT.periods), 'checkEvalSettings')
        }
        //對照: 設定沒有 eval 與 score 節 ⇒ 各值取預設, 不拋(亦非原生 TypeError)
        let periods = { train: { start: '2020-01-01T00:00:00', end: '2020-07-01T00:00:00' }, backtest: { start: '2020-07-01T00:00:00', end: '2021-01-01T00:00:00' } }
        assert.doesNotThrow(() => checkEvalSettings({ periods }, { time0: '2020-01-01T00:00:00', barHours: 24 }), '沒有 eval 節')
        throwsMsg(() => evalScoreOf({ [SECRET]: 1 }, 'score'), keysMsg('score', KEYS_WANT.score), 'evalScoreOf')
        throwsMsg(() => evalScoreOf({ ladder1: { [SECRET]: 1 } }, 'score'), keysMsg('score.ladder1', KEYS_WANT['score.ladder1']), 'evalScoreOf ladder1')
        throwsMsg(() => evalLimitsOf({ limits: { [SECRET]: 1 } }, 'eval'), keysMsg('eval.limits', KEYS_WANT['eval.limits']), 'evalLimitsOf')
        for (let at of ['backtest', 'backtest.rule', 'backtest.grade']) {
            throwsMsg(() => backtestCfg(setAt({}, at, SECRET, 1)), keysMsg(at, KEYS_WANT[at]), at)
        }
        let dir = path.join(t.dir, 'led')
        writeSynthLedger(dir, { n: 20, nBars: 1200, seed: 3 })
        throwsMsg(() => makeTrainEvaluator(loadLedger(dir), { cadenceDays: 7, [SECRET]: 1 }), keysMsg('cfg', KEYS_WANT.eval), 'makeEvaluator')
        let unit = { rule: { stepSize: 0.001, minQty: 0.001, minNotional: 5 }, buffer: 0.1, uIni: 1000 }
        assert.doesNotThrow(() => normUnit(unit, 'unit'), '對照')
        throwsMsg(() => normUnit({ ...unit, [SECRET]: 1 }, 'unit'), keysMsg('unit', KEYS_WANT['source.unit']), 'unit')
        throwsMsg(() => normUnit({ ...unit, rule: { ...unit.rule, [SECRET]: 1 } }, 'unit'), keysMsg('unit.rule', KEYS_WANT['source.unit.rule']), 'unit.rule')
    })

    it('[紅] 直接呼叫 makeEvaluator、evalScoreOf、scoreOf: eval 與 score 之每一層有不認得之鍵 ⇒ 拒絕(原: eval.limits、score.sideFlow 及其下層之未知鍵不檢查, 拼錯者以預設執行); scoreOf 無評估結果者亦同', () => {
        let dir = path.join(t.dir, 'ledNest')
        writeSynthLedger(dir, { n: 20, nBars: 1200, seed: 3 })
        let L = loadLedger(dir)
        let nOf = { eval: 0, score: 0 }
        for (let [at, ks] of Object.entries(KEYS_WANT)) {
            let [sec, ...rest] = at.split('.')
            if (sec !== 'eval' && sec !== 'score') {
                continue
            }
            nOf[sec]++
            //sub, 該節之物件(只含一個不認得之鍵); under, 訊息之節名(以呼叫端之物件名稱起首)
            let sub = setAt({}, at, SECRET, VALUE)[sec]
            let msg = (who) => keysMsg([who, ...rest].join('.'), ks)
            if (sec === 'eval') {
                throwsMsg(() => evalCfgNumsOf(sub), msg('eval'), `evalCfgNumsOf ${at}`)
                throwsMsg(() => makeTrainEvaluator(L, { cadenceDays: 7, ...sub }), msg('cfg'), `makeEvaluator ${at}`)
            }
            else {
                throwsMsg(() => evalScoreOf(sub), msg('score'), `evalScoreOf ${at}`)
                for (let raw of [null, undefined, {}, { metrics: null }]) {
                    throwsMsg(() => scoreOf(raw, { score: sub }), msg('score'), `scoreOf ${JSON.stringify(raw)} ${at}`)
                }
            }
        }
        assert.deepEqual(nOf, { eval: 3, score: 6 }, '鑑別前提: 兩節之各層皆走到')
        //硬上限之未知鍵與無效值: 無評估結果者亦先檢查(原: 先回傳而不看設定)
        throwsMsg(() => scoreOf(null, { limits: { [SECRET]: 1 } }), keysMsg('eval.limits', KEYS_WANT['eval.limits']), 'limits 未知鍵')
        throwsMsg(() => scoreOf(null, { limits: { peakHold: 'x' } }), 'invalid eval.limits.peakHold: must be a non-negative number', 'limits 無效值')
        throwsMsg(() => scoreOf(null, { score: { ladder1: { S: 'x' } } }), 'invalid score.ladder1.S: must be a finite number', 'score 無效值')
    })

    it('[對照] 合法設定(參考設定、合成專案之設定)經上述各入口皆不拋; 無評估結果之判讀照舊(S 0、階梯 0、否決); 不是物件之下層由其取值處處理', () => {
        let st = refSt()
        st.score.sideFlow = { hi: 1.5, lo: 0.5, baseShort: { backtest: 0.16, train: 0.22 } }
        assert(st.eval.limits && st.eval.fitEnd, '鑑別前提: 參考設定帶 eval 之兩個下層')
        assert.doesNotThrow(() => evalCfgNumsOf(st.eval))
        assert.doesNotThrow(() => evalScoreOf(st.score))
        for (let opt of [{ limits: st.eval.limits, score: st.score }, { score: { ...st.score, sideFlow: null } }, {}, undefined]) {
            assert.deepEqual(scoreOf(null, opt), { S: 0, ladder: 0, flags: { vetoed: true, why: ['無評估結果'], backtest: null, trainLadder: 0 }, cell: '?|none', evaluator: 1 })
        }
        for (let v of [null, undefined, false, 3, 'x', []]) {
            assert.doesNotThrow(() => evalScoreOf({ sideFlow: v }), `sideFlow ${JSON.stringify(v)}`)
            assert.doesNotThrow(() => evalCfgNumsOf({ limits: v }), `limits ${JSON.stringify(v)}`)
        }
    })

    it('[紅] 節之讀取即拋錯(存取子)⇒ 拋 invalid <節>: must be an object, 不當成未給(backtestCfg 之 rule、grade; 合約之期間; 原: 以預設之門檻與日期照跑)', () => {
        let boom = (key) => Object.defineProperty({}, key, {
            enumerable: true,
            get: () => {
                throw new Error(SECRET)
            },
        })
        for (let key of ['rule', 'grade']) {
            throwsMsg(() => backtestCfg({ backtest: boom(key) }), `invalid backtest.${key}: must be an object`, key)
        }
        let ref = fs.readFileSync(path.join(FD_ROOT, 'contract', 'pick-contract.md'), 'utf8')
        for (let key of ['train', 'backtest']) {
            throwsMsg(() => renderContract(ref, { settings: { ...refSt(), periods: boom(key) } }), `invalid periods.${key}: must be an object`, key)
        }
    })

    it('[對照] backtestCfg: 合法輸入之回傳(各鍵與次序)與改前相同', () => {
        let r = backtestCfg({ backtest: { enabled: false, privateRoot: '/p', rule: { worstPhaseMin: '1' }, grade: { matchSides: false, splits: 3 } } })
        assert.equal(JSON.stringify(r), JSON.stringify({
            enabled: false,
            privateRoot: path.resolve('/p'),
            ledgerDir: path.join(path.resolve('/p'), 'ledger', 'full'),
            resultDir: path.join(path.resolve('/p'), 'backtest'),
            minLadder: 0,
            rule: { meanMin: 0, worstPhaseMin: 1 },
            replicas: 3,
            nullDraws: 64,
            grade: { enabled: true, pAbove: 0.05, pBelow: 0.95, pStrong: 0.01, splits: 3, matchSides: false },
            timeoutSec: 1200,
        }))
    })
})

describe('初始化(initProject)與既有之設定檔', function () {
    let t
    let MSG = 'invalid settings.json: must be a readable JSON file with an object (fix or remove settings.json in the project root)'
    before(() => {
        t = makeTmp('initSettings')
    })
    after(() => {
        t.cleanup()
    })
    let treeOf = (d) => fs.readdirSync(d, { recursive: true }).map(String).sort()

    it('[紅] settings.json 壞掉(不是 JSON、空檔、不是物件、為資料夾)⇒ 拋錯並指名該檔、不寫任何檔、原檔不變(原: 當成沒有設定而以預設產出)', () => {
        let j = 0
        for (let text of ['{"source":', '', ' ', 'null', '[]', '3', '"x"', '{"a":1}}']) {
            let root = path.join(t.dir, `bad${j++}`)
            fs.mkdirSync(root)
            fs.writeFileSync(path.join(root, 'settings.json'), text)
            for (let opt of [{ root }, { root, dry: true }, { root, force: true }, { root, barHours: 24 }]) {
                throwsMsg(() => initProject(opt), MSG, JSON.stringify([text, Object.keys(opt)]))
            }
            assert.deepEqual(treeOf(root), ['settings.json'], JSON.stringify(text))
            assert.equal(fs.readFileSync(path.join(root, 'settings.json'), 'utf8'), text)
        }
        let rootD = path.join(t.dir, 'badDir')
        fs.mkdirSync(path.join(rootD, 'settings.json'), { recursive: true })
        throwsMsg(() => initProject({ root: rootD }), MSG, '資料夾')
        assert.deepEqual(treeOf(rootD), ['settings.json'])
        assert(!MSG.includes(t.dir), '不帶路徑')
    })

    it('[紅] 命令列: 設定檔壞掉 ⇒ 印「未執行: …」、離開碼 2、不寫任何檔', () => {
        let root = path.join(t.dir, 'cli')
        fs.mkdirSync(root)
        fs.writeFileSync(path.join(root, 'settings.json'), '{"source":')
        let r = runEntry(root, ['src', 'tools', 'initProject.mjs'], ['--root', root])
        assert.equal(r.status, 2, r.out.join('\n') + r.err)
        assert.deepEqual(r.out, [`未執行: ${MSG}`])
        assert.deepEqual(treeOf(root), ['settings.json'])
    })

    it('[紅] 既有設定有不認得之鍵、期間或求解窗給了而不是時間字串 ⇒ 拋錯、不寫任何檔(原: 靜默改寫參考版之日期或略去日期)', () => {
        let T = 'must be a time string YYYY-MM-DDTHH:mm:ss (no milliseconds and no time zone)'
        let cases = [
            [(s) => setAt(s, 'eval', SECRET, 1), keysMsg('settings.eval', KEYS_WANT.eval)],
            ...[['periods.train', 'start'], ['periods.train', 'end'], ['periods.backtest', 'start'], ['periods.backtest', 'end'], ['periods', 'holdoutFrom'], ['eval.fitEnd', 'long'], ['eval.fitEnd', 'short']]
                .flatMap(([at, k]) => ['', 20220701, '2022-07-01', '2022-07-01T00:00:00.000'].map((v) => [(s) => setAt(s, at, k, v), `invalid ${at}.${k}: ${T}`])),
        ]
        let j = 0
        for (let [edit, msg] of cases) {
            let root = path.join(t.dir, `per${j++}`)
            fs.mkdirSync(root)
            fs.writeFileSync(path.join(root, 'settings.json'), JSON.stringify({ ...edit(refSt()), resources: {} }))
            throwsMsg(() => initProject({ root }), msg, msg)
            assert.deepEqual(treeOf(root), ['settings.json'], msg)
        }
        //對照: 未給(null)⇒ 取參考版所寫之日期 / 不寫日期
        let ref = fs.readFileSync(path.join(FD_ROOT, 'contract', 'pick-contract.md'), 'utf8')
        assert.equal(renderContract(ref, { settings: setAt(refSt(), 'periods.train', 'start', null) }), ref)
        assert.doesNotThrow(() => renderContract(ref, { settings: setAt(refSt(), 'periods', 'holdoutFrom', null) }))
    })

    it('[對照] 合約之每根時長、期間、回測期、保留期起點與求解窗取自專案之設定; 未給者照參考版(期間)或不寫日期(保留期、求解窗)', () => {
        let read = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8')
        let hasAll = (text, ss) => ss.forEach((s) => assert(text.includes(s), s))
        let root = path.join(t.dir, 'facts')
        fs.mkdirSync(root)
        let st = refSt()
        st.source.barHours = 24
        st.periods = {
            train: { start: '2021-01-02T00:00:00', end: '2023-03-04T00:00:00' },
            backtest: { start: '2023-03-05T00:00:00', end: '2024-05-06T00:00:00' },
            holdoutFrom: '2024-07-08T00:00:00',
        }
        st.eval.fitEnd = { long: '2022-09-10T00:00:00', short: '2022-11-12T00:00:00' }
        let text = JSON.stringify(st)
        fs.writeFileSync(path.join(root, 'settings.json'), text)
        assert.deepEqual(initProject({ root, dry: true }).written.length > 0, true)
        assert.deepEqual(treeOf(root), ['settings.json'], 'dry 不寫檔')
        initProject({ root })
        hasAll(read(root, 'docs/pick-contract.md'), ['決策棒序號(24 小時一根)', '訓練期(2021-01-02 ~ 2023-03-04)', '**回測期(2023-03-05 ~ 2024-05-06)= 評估期**', '2024-07-08 以後之資料不提供', '(做多策略之求解窗止於 2022-09-10,做空止於 2022-11-12)'])
        assert.equal(read(root, 'settings.json'), text, '既有之設定不改寫')
        //全新專案根: 每根時長取自 opt.barHours, 期間照參考設定
        let root2 = path.join(t.dir, 'factsNew')
        initProject({ root: root2, barHours: 24 })
        assert.equal(JSON.parse(read(root2, 'settings.json')).source.barHours, 24)
        hasAll(read(root2, 'docs/pick-contract.md'), ['決策棒序號(24 小時一根)', '訓練期(2022-07-01 ~ 2025-10-06)', '2026-08-01 以後之資料不提供'])
        //設定未給期間與求解窗
        let none = renderContract(fs.readFileSync(path.join(FD_ROOT, 'contract', 'pick-contract.md'), 'utf8'), { settings: {} })
        hasAll(none, ['訓練期(2022-07-01 ~ 2025-10-06)', '**回測期(2025-10-06 ~ 2026-07-31)= 評估期**', '回測期以後之資料不提供'])
        assert(!none.includes('求解窗止於'))
    })

    it('[紅] 檔內容相同而只有換行格式不同(版控檢出為 CRLF)⇒ 視為相同、不改寫; [對照] 內容不同者照寫', () => {
        let root = path.join(t.dir, 'crlf')
        let r1 = initProject({ root })
        assert(r1.written.includes('g_rsi.mjs') && r1.written.includes('examples/pick_example.mjs'))
        let rels = ['g_rsi.mjs', 'tools/fakeRound.mjs', 'examples/pick_example.mjs', 'docs/pick-contract.md']
        let toCrlf = (rel) => {
            let fp = path.join(root, rel)
            let s = fs.readFileSync(fp, 'utf8').replace(/\r\n/g, '\n').replace(/\n/g, '\r\n')
            fs.writeFileSync(fp, s)
            return s
        }
        let texts = rels.map(toCrlf)
        for (let opt of [{ root }, { root, dry: true }]) {
            let r = initProject(opt)
            assert.deepEqual([r.written, r.differs, r.skipped], [[], [], []])
            assert(rels.every((x) => r.kept.includes(x)))
        }
        assert.deepEqual(rels.map((x) => fs.readFileSync(path.join(root, x), 'utf8')), texts, '未改寫')
        fs.appendFileSync(path.join(root, 'g_rsi.mjs'), '//改\r\n')
        assert.deepEqual(initProject({ root }).written, ['g_rsi.mjs'])
    })
})
