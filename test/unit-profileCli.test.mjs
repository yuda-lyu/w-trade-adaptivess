import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { spawnSync } from 'child_process'
import { loadLedger, memberLedger } from '../src/eval/ledger.mjs'
import { buildLedger } from '../src/eval/ledgerBuild.mjs'
import { PROFILE_FILE, PROFILE_MSG, profileKeyOfBody } from '../src/eval/profile.mjs'
import { computeProfile, profileSettingsOf, buildProfile } from '../src/profile/profileBuild.mjs'
import { makeTmp, FD_ROOT } from './tools/synthLedger.mjs'
import { writeSynthLib } from './tools/synthLib.mjs'


//命令列之策略側寫(規則 R-EV-60): g_build.mjs --profile(建側寫)、g_build.mjs(重建帳本後之提示)、g_eval.mjs(掛 ctx.meta.profile / groups; 側寫不合即拒)、g_backtest.mjs(沿用評估帳本之側寫)
//  合成策略庫(test/tools/synthLib.mjs; 每根 1 日、760 根、自 2020-01-01)以真實之入口建帳本(source.startTime = 2020-07-01 ⇒ K 線檔於帳本起點前有 182 根可作暖機)
//  側寫之 oracle: 以測試自己之 K 線(合成策略庫之回傳值)為暖機、手算之設計段, 呼叫 computeProfile —— 與入口寫出之檔逐欄相同(核對入口之接線: 讀設定、設計段、暖機之取法)
let quiet = () => {}
let ENDF = '2022-01-20T00:00:00'
describe('命令列之策略側寫(規則 R-EV-60):g_build.mjs --profile、g_eval.mjs、g_backtest.mjs', function () {
    this.timeout(180000)
    let t
    let lib
    let L1
    before(() => {
        t = makeTmp('profileCli')
        lib = path.join(t.dir, 'lib')
        L1 = writeSynthLib(lib, { key: 'SYN_1day', barHours: 24, nBars: 760, window: { start: 182, end: 425 }, intervalSec: true })
    })
    after(() => {
        t.cleanup()
    })
    let settingsOf = (extra = {}) => ({
        source: { libraryRoot: lib, keyOhlc: 'SYN_1day', barHours: 24, startTime: '2020-07-01T00:00:00' },
        periods: { train: { start: '2020-07-01T00:00:00', end: '2021-03-01T00:00:00' }, backtest: { start: '2021-03-01T00:00:00', end: '2021-12-01T00:00:00' }, holdoutFrom: '2021-12-15T00:00:00' },
        eval: { ledgerDir: './ledger/eval', warmupDays: 10, cadenceDays: 7, phases: [0], horizons: [7], nullDraws: 4, seed: 1, limits: { monthlyOrders: 400, peakHold: 50 }, fitEnd: { long: '2021-01-01T00:00:00' } },
        score: { ladder1: { S: 15, nullP: 0.05 }, ladder2: { freshMin: 10, worstPhaseMin: 5 }, ladder3: { monthlyOrders: 300, peakHold: 30 }, freqBands: [100, 250] },
        rsi: { root: './rsi' },
        records: {},
        dispatch: {},
        profile: { K: [2, 3], minN: 3, nSamples: 2, sampleSize: 6, seed: 3 },
        ...extra,
    })
    let mkProj = (name, extra = {}) => {
        let root = path.join(t.dir, name)
        fs.mkdirSync(root, { recursive: true })
        fs.writeFileSync(path.join(root, 'settings.json'), JSON.stringify(settingsOf(extra)), 'utf8')
        //挑選模組: 以錯誤訊息帶出 ctx.meta.profile.nIn、ctx.meta.groups.phi[1] 與 ctx.n(無側寫者 NOPF)
        fs.writeFileSync(path.join(root, 'pick_pf.mjs'), 'export default function pick(ctx) { let p = ctx.meta.profile; if (!p) { throw new Error("NOPF " + Object.keys(ctx.meta).join(",")) } throw new Error("PF " + Array.from(p.nIn).join(",") + " G " + Array.from(ctx.meta.groups.phi[1]).join(",") + " N " + ctx.n) }\n', 'utf8')
        return root
    }
    let run = (root, cli, args = [], env = {}) => {
        let e = { ...process.env, ARSI_ROOT: root, ...env }
        for (let k of ['ARSI_HARNESS', 'ARSI_LEDGER_DIR', 'ARSI_EVAL_FROM']) {
            if (!(k in env)) {
                delete e[k]
            }
        }
        let r = spawnSync(process.execPath, [path.join(FD_ROOT, 'src', 'cli', cli), ...args], { cwd: root, env: e, windowsHide: true, encoding: 'utf8', timeout: 150000 })
        return { status: r.status, stdout: `${r.stdout}`, out: `${r.stdout}\n${r.stderr}` }
    }
    let pfOf = (out) => {
        let m = /Error: PF ([-0-9,]+) G ([-0-9,]+) N (\d+)/.exec(out)
        return m ? { nIn: m[1].split(',').map(Number), g: m[2].split(',').map(Number), n: Number(m[3]) } : null
    }
    let evalPf = (root, args = [], env = {}) => run(root, 'eval.mjs', ['--pick', path.join(root, 'pick_pf.mjs'), '--mode', 'quick', ...args], env)
    let rawOf = (root, sub = 'eval') => JSON.parse(fs.readFileSync(path.join(root, 'ledger', sub, PROFILE_FILE), 'utf8'))

    it('g_build.mjs → g_eval.mjs(無側寫 ⇒ ctx.meta 無 profile)→ g_build.mjs --profile(寫出側寫;與 oracle 逐欄相同)→ g_eval.mjs(ctx.meta.profile / groups = 檔之值;--member 之半庫依 srcIdx 取值)', () => {
        let root = mkProj('flow')
        let rb = run(root, 'build.mjs')
        assert.equal(rb.status, 0, rb.out.slice(0, 600))
        assert(!/策略側寫|profile\.json/.test(rb.stdout), '未建側寫者建帳本之輸出不提側寫')
        let r0 = evalPf(root)
        assert.equal(r0.status, 3, r0.out.slice(0, 600))
        assert(/Error: NOPF n,barsPerDay,/.test(r0.out) && !/NOPF [^\n]*profile/.test(r0.out), r0.out.slice(0, 600))
        let rp = run(root, 'build.mjs', ['--profile'])
        assert.equal(rp.status, 0, rp.out.slice(0, 600))
        let raw = rawOf(root)
        let line = JSON.parse(rp.stdout.split('\n').find((x) => x.startsWith('{')))
        assert.equal(line.key, raw.key)
        assert.equal(profileKeyOfBody(raw), raw.key)
        //設計段: 做多 = 求解窗終點(2021-01-01 = 帳本第 184 根)、做空 = 訓練期終點(2021-03-01 = 第 243 根); 暖機 = K 線檔於帳本起點(2020-07-01)前之 182 根
        assert.deepEqual(raw.design, { long: { fromBar: 0, endBar: 184 }, short: { fromBar: 0, endBar: 243 } })
        assert.deepEqual(raw.warmup, { bars: 182, from: '2020-01-01T00:00:00', compared: 5 * 243, file: 'ohlc/SYN_1day.json' })
        let L = loadLedger(path.join(root, 'ledger', 'eval'))
        let warm = Float64Array.from(L1.bars.slice(0, 182).map((b) => b.Close))
        let body = computeProfile(L, { warm, design: raw.design, settings: profileSettingsOf(settingsOf().profile) })
        assert.deepEqual(raw.cols, JSON.parse(JSON.stringify(body.cols)))
        assert.deepEqual(raw.phi, JSON.parse(JSON.stringify(body.phi)))
        assert(raw.phi[1].labels.some((v) => v >= 0 && v < 3) && raw.phi[1].labels.some((v) => v >= 3), '兩側皆有合格者(鑑別前提)')
        assert(new Set(raw.cols.nIn).size >= 4)
        let r1 = evalPf(root)
        assert.equal(r1.status, 3, r1.out.slice(0, 600))
        let pf = pfOf(r1.out)
        assert(pf, r1.out.slice(0, 600))
        assert.deepEqual(pf.nIn, raw.cols.nIn)
        assert.deepEqual(pf.g, raw.phi[1].labels)
        //--member: 半庫之 ctx.meta.profile 依 srcIdx
        let Lm = memberLedger(L, 7, 1)
        let src = Array.from(Lm.srcIdx)
        assert(src.some((v, i) => v !== i))
        let r2 = evalPf(root, ['--member', '7:1'])
        assert.equal(r2.status, 3, r2.out.slice(0, 600))
        let pm = pfOf(r2.out)
        assert.equal(pm.n, Lm.n)
        assert.deepEqual(pm.nIn, src.map((s) => raw.cols.nIn[s]))
        assert.deepEqual(pm.g, src.map((s) => raw.phi[1].labels[s]))
    })

    it('重建帳本(帳本鍵改變)⇒ g_build.mjs 印一行 WARN(離開碼 0)、g_eval.mjs 拒跑(離開碼 2;--out 寫 { ok: false, code: PROFILE_INVALID });重建側寫後恢復;側寫被改 ⇒ 拒跑', () => {
        let root = mkProj('stale')
        assert.equal(run(root, 'build.mjs').status, 0)
        assert.equal(run(root, 'build.mjs', ['--profile']).status, 0)
        let fpS = path.join(root, 'settings.json')
        let s = JSON.parse(fs.readFileSync(fpS, 'utf8'))
        s.periods.backtest.end = '2021-11-30T00:00:00'
        fs.writeFileSync(fpS, JSON.stringify(s), 'utf8')
        let rb = run(root, 'build.mjs')
        assert.equal(rb.status, 0, rb.out.slice(0, 600))
        assert(rb.stdout.split('\n').includes('WARN 帳本夾內之策略側寫(profile.json)屬於重建前之帳本;請重建側寫: node g_build.mjs --profile(未重建前評估一律拒跑)'), rb.stdout.slice(-600))
        let out = path.join(root, 'res.json')
        let re = evalPf(root, ['--out', out])
        assert.equal(re.status, 2, re.out.slice(0, 600))
        assert(re.stdout.split('\n').includes(PROFILE_MSG.stale), re.out.slice(0, 600))
        let res = JSON.parse(fs.readFileSync(out, 'utf8'))
        assert.equal(res.ok, false)
        assert.equal(res.code, 'PROFILE_INVALID')
        assert.equal(res.error, PROFILE_MSG.stale)
        //重建側寫 ⇒ 恢復; 其後建帳本(帳本鍵不變)不印 WARN
        assert.equal(run(root, 'build.mjs', ['--profile']).status, 0)
        assert(!/WARN 帳本夾內之策略側寫/.test(run(root, 'build.mjs').stdout))
        //側寫檔之檔首帶 BOM 者照讀 ⇒ 不誤印 WARN(規則 R-PKG-16)
        let fpProf = path.join(root, 'ledger', 'eval', PROFILE_FILE)
        let textProf = fs.readFileSync(fpProf, 'utf8')
        fs.writeFileSync(fpProf, String.fromCharCode(0xFEFF) + textProf, 'utf8')
        let rBom = run(root, 'build.mjs')
        fs.writeFileSync(fpProf, textProf, 'utf8')
        assert.equal(rBom.status, 0, rBom.out.slice(0, 600))
        assert(!/WARN 帳本夾內之策略側寫/.test(rBom.stdout), rBom.stdout.slice(-600))
        assert(pfOf(evalPf(root).out))
        //側寫之內容被改(key 未改)⇒ 拒跑
        let fp = path.join(root, 'ledger', 'eval', PROFILE_FILE)
        let raw = JSON.parse(fs.readFileSync(fp, 'utf8'))
        raw.cols.nIn[0] += 1
        fs.writeFileSync(fp, JSON.stringify(raw), 'utf8')
        let rk = evalPf(root)
        assert.equal(rk.status, 2)
        assert(rk.stdout.split('\n').includes(PROFILE_MSG.key), rk.out.slice(0, 600))
    })

    it('profile.json 非 JSON:組裝專案之入口(g_rsi.mjs)與 g_eval.mjs 皆印固定訊息、離開碼 2、不印堆疊', () => {
        //組裝專案(makeProject)另需紀錄與狀態根之設定(取套件根之 settings.json 之值; 資源閘關閉: 成敗不隨機器之負載而變)
        let pkg = JSON.parse(fs.readFileSync(path.join(FD_ROOT, 'settings.json'), 'utf8'))
        let root = mkProj('broken', { rsi: pkg.rsi, records: pkg.records, resources: {} })
        //組裝專案先讀專案根之臂目錄, 再讀帳本夾之側寫
        fs.mkdirSync(path.join(root, 'arms'), { recursive: true })
        fs.copyFileSync(path.join(FD_ROOT, 'arms', 'base.json'), path.join(root, 'arms', 'base.json'))
        assert.equal(run(root, 'build.mjs').status, 0)
        let status = () => run(root, 'rsi.mjs', ['--mode', 'status'])
        let r0 = status()
        assert.equal(r0.status, 0, r0.out.slice(0, 600)) //對照: 無側寫者照常
        fs.writeFileSync(path.join(root, 'ledger', 'eval', PROFILE_FILE), '{"format":1,', 'utf8')
        let r1 = status()
        assert.equal(r1.status, 2, r1.out.slice(0, 600))
        assert(r1.stdout.split('\n').includes(`ERROR ${PROFILE_MSG.read}`), r1.out.slice(0, 600))
        assert(!/^\s+at /m.test(r1.out), r1.out.slice(0, 600))
        let r2 = evalPf(root)
        assert.equal(r2.status, 2, r2.out.slice(0, 600))
        assert(r2.stdout.split('\n').includes(PROFILE_MSG.read), r2.out.slice(0, 600))
    })

    it('g_build.mjs --profile 之拒絕:與 --train / --limit 併用(離開碼 2)、帳本未建(離開碼 2)、settings.profile 不合(離開碼 2、不寫檔)', () => {
        let root = mkProj('args')
        for (let args of [['--profile', '--train'], ['--profile', '--limit', '3'], ['--train', '--profile']]) {
            let r = run(root, 'build.mjs', args)
            assert.equal(r.status, 2, args.join(' '))
            assert(r.stdout.split('\n').includes('invalid --profile: must not be used with --limit or --train'), r.out.slice(0, 400))
        }
        let r0 = run(root, 'build.mjs', ['--profile'])
        assert.equal(r0.status, 2)
        assert(r0.stdout.split('\n').includes('ERROR 評估帳本未建(缺 meta.json);請先 node g_build.mjs'), r0.out.slice(0, 400))
        let bad = mkProj('args_bad', { profile: { K: [3], sampleSize: 2 } })
        assert.equal(run(bad, 'build.mjs').status, 0)
        let rb = run(bad, 'build.mjs', ['--profile'])
        assert.equal(rb.status, 2)
        assert(rb.stdout.split('\n').includes('ERROR invalid profile.sampleSize: must not be smaller than the largest profile.K'), rb.out.slice(0, 400))
        assert(!fs.existsSync(path.join(bad, 'ledger', 'eval', PROFILE_FILE)))
    })

    it('迴圈之重放改用他份帳本(ARSI_HARNESS=1 + ARSI_LEDGER_DIR):評估帳本有側寫而該帳本無 ⇒ 拒跑(PROFILE_MISSING);該帳本有自己之側寫 ⇒ 用它', () => {
        let root = mkProj('other')
        assert.equal(run(root, 'build.mjs').status, 0)
        assert.equal(run(root, 'build.mjs', ['--profile']).status, 0)
        let other = path.join(t.dir, 'other_ledger')
        fs.cpSync(path.join(root, 'ledger', 'eval'), other, { recursive: true })
        fs.rmSync(path.join(other, PROFILE_FILE))
        let env = { ARSI_HARNESS: '1', ARSI_LEDGER_DIR: other }
        let out = path.join(root, 'res_o.json')
        let r = evalPf(root, ['--out', out], env)
        assert.equal(r.status, 2, r.out.slice(0, 600))
        assert(r.stdout.split('\n').includes('invalid ledger: must have a strategy profile (profile.json) like the evaluation ledger (ledger of ARSI_LEDGER_DIR; build it with buildProfile)'), r.out.slice(0, 600))
        assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).code, 'PROFILE_MISSING')
        //該帳本自建側寫(聚合入口之 buildProfile)⇒ 用它(此處以不同之設定建出, 與評估帳本之側寫可區分)
        let st = settingsOf({ profile: { K: [2, 3], minN: 4, nSamples: 1, sampleSize: 5, seed: 11 } })
        buildProfile({ ledgerDir: other, settings: st })
        let rawO = JSON.parse(fs.readFileSync(path.join(other, PROFILE_FILE), 'utf8'))
        assert.notDeepEqual(rawO.phi, rawOf(root).phi)
        let r2 = evalPf(root, [], env)
        assert.equal(r2.status, 3, r2.out.slice(0, 600))
        assert.deepEqual(pfOf(r2.out).g, rawO.phi[1].labels)
        //無 ARSI_HARNESS 者不讀 ARSI_LEDGER_DIR(用評估帳本之側寫)
        assert.deepEqual(pfOf(evalPf(root, [], { ARSI_LEDGER_DIR: other }).out).g, rawOf(root).phi[1].labels)
    })

    it('g_backtest.mjs:沿用評估帳本之側寫(全期帳本之 ctx.meta.profile = 評估帳本之側寫檔之值);側寫不合 ⇒ 離開碼 5;無側寫者 ctx.meta 無 profile', async () => {
        let root = mkProj('bt')
        assert.equal(run(root, 'build.mjs').status, 0)
        let full = path.join(root, 'ledger', 'full')
        await buildLedger({ libraryRoot: lib, keyOhlc: 'SYN_1day', endTime: ENDF, barHours: 24, outDir: full, log: quiet, startTime: '2020-07-01T00:00:00' })
        let fpS = path.join(root, 'settings.json')
        let s = JSON.parse(fs.readFileSync(fpS, 'utf8'))
        s.backtest = { ledgerDir: full, resultDir: path.join(root, 'bt_out'), privateRoot: path.join(t.dir, 'bt_private'), replicas: 1 }
        fs.writeFileSync(fpS, JSON.stringify(s), 'utf8')
        let runBt = () => run(root, 'backtest.mjs', ['--pick', path.join(root, 'pick_pf.mjs'), '--name', 'x', '--dir', path.join(root, 'bt_out')], { ARSI_HARNESS: '1' })
        let r0 = runBt()
        assert.equal(r0.status, 3, r0.out.slice(0, 600))
        assert(/Error: NOPF n,/.test(r0.out), r0.out.slice(0, 600))
        assert.equal(run(root, 'build.mjs', ['--profile']).status, 0)
        let raw = rawOf(root)
        let r1 = runBt()
        assert.equal(r1.status, 3, r1.out.slice(0, 600))
        let pf = pfOf(r1.out)
        assert(pf, r1.out.slice(0, 600))
        assert.deepEqual(pf.nIn, raw.cols.nIn)
        assert.deepEqual(pf.g, raw.phi[1].labels)
        //側寫不合(帳本鍵不符; key 照內容重算)⇒ 離開碼 5
        let fp = path.join(root, 'ledger', 'eval', PROFILE_FILE)
        let bad = { ...raw, ledgerKey: 'other' }
        bad.key = profileKeyOfBody(bad)
        fs.writeFileSync(fp, JSON.stringify(bad), 'utf8')
        let r2 = runBt()
        assert.equal(r2.status, 5, r2.out.slice(0, 600))
        assert(r2.stdout.split('\n').includes(`ERROR ${PROFILE_MSG.stale}`), r2.out.slice(0, 600))
    })
})
