import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { spawnSync } from 'child_process'
import { absSettingsOf, getSettings } from '../src/cfg.mjs'
import { FD_ROOT, FD_TEST, makeTmp } from './tools/synthLedger.mjs'


//相對路徑於呼叫當下定案(規則 R-PKG-18): 收路徑而於其後(等待之後、或建立之物件之方法)才讀寫者, 一律以呼叫(工廠為建立)當下之工作目錄定案
//  逐站以子行程(tools/latePathChild.mjs)重現: 於甲夾以相對路徑呼叫, 隨即切到放有同名項目之乙夾 ⇒ 結果在甲夾、乙夾逐位不變(bSame); 回傳值與訊息維持所給之字串
//  時限只防懸置(各案平時數秒; 整機滿載時模組載入即需十餘秒)
describe('相對路徑於呼叫當下定案(R-PKG-18)', function () {
    this.timeout(200000)
    let FP_CHILD = path.join(FD_TEST, 'tools', 'latePathChild.mjs')
    let t
    beforeEach(() => {
        t = makeTmp('latePath')
    })
    afterEach(() => {
        t.cleanup()
    })
    let run = (name) => {
        let r = spawnSync(process.execPath, [FP_CHILD, t.dir, name], { cwd: t.dir, env: { ...process.env, ARSI_ROOT: FD_ROOT }, encoding: 'utf8', windowsHide: true, timeout: 180000 })
        assert.equal(r.status, 0, `${name}: ${String(r.error || r.stderr).slice(0, 800)}`)
        return JSON.parse(r.stdout.trim().split('\n').pop())
    }
    let j = path.join

    it('createToolbox:建立後才切換 ⇒ 列出、快照、還原、逐檔檢查與基準檔皆在建立當下之夾;回傳之 dir 維持所給之字串', () => {
        assert.deepEqual(run('toolbox'), {
            bSame: true,
            names: ['README.md', 'x.txt'],
            x: '甲之工具', //改過者已還原
            isNew: false, //本次新增者已刪除
            isBase: true,
            dir: 'tb',
            abss: [j('tb', 'x.txt')],
            files: ['x.txt'],
        })
    })

    it('createFileRecords:建立後才切換 ⇒ 讀、寫、移走節點文件皆在建立當下之夾;對外之路徑維持所給之形式', () => {
        assert.deepEqual(run('records'), {
            bSame: true,
            marks: ['甲'],
            got: '甲',
            movedHeads: [j('rec', 't'), j('rec', 't')],
            isMoved: true,
            isLeft: false,
            isDream: true,
            paths: [j('rec', 'n', 'n1.json'), j('rec', 'n', 'n1.md'), j('rec', 'd', 'r002.json'), j('rec', 'd', 'r002.md')],
        })
    })

    it('acquireRunLock:取得後才切換 ⇒ 更新與釋放皆為取得時之鎖檔', () => {
        assert.deepEqual(run('lock'), { bSame: true, ok: true, isBeat: true, isLeft: false })
    })

    it('createArsi:建立後才切換 ⇒ 節點與做夢之工作夾、派工紀錄檔、派工標記皆在建立當下之夾;nodeWorkDir、dreamWorkDir 維持所給之形式', () => {
        let wn = j('w', 'n1')
        let wd = j('w', 'dream_r001')
        assert.deepEqual(run('arsi'), {
            bSame: true,
            //依序: prepare 所得之工作夾; 節點派工之紀錄檔與派工標記存在與否; 驗證所得之工作夾; 做夢派工之紀錄檔與(節點之)派工標記存在與否
            seen: [wn, j(wn, 'agent_a1.log'), true, wn, j(wd, 'agent.log'), false],
            node: ['brief.md', 'node.json', 'node.template.json', 'old.txt'],
            dream: ['brief.md', 'dream.json', 'dream.template.json'],
            isRunning: false, //派工標記已清
            dirs: [wn, wd],
        })
    })

    it('makeDispatch:工作根於建立當下、派工紀錄檔於派工當下定案;相對之技能根可載入派工套件,錯誤訊息之遮罩所用之金鑰檔於建立當下定案', () => {
        assert.deepEqual(run('dispatch'), { bSame: true, ok: true, cwds: ['proj'], isLogged: true })
        fs.rmSync(t.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
        fs.mkdirSync(t.dir, { recursive: true })
        assert.deepEqual(run('dispatchRoot'), { bSame: true, err: null, isQuota: true, masked: 'Error: 失敗 ***' })
    })

    it('waitRunEnd:等待期間切換 ⇒ 仍讀呼叫當下之事件檔與鎖檔', () => {
        assert.deepEqual(run('wait'), { bSame: true, code: 0, prints: ['甲'] })
    })

    it('buildLedger:讀取期間切換 ⇒ 策略庫、外部序列與輸出夾皆為呼叫當下之夾;帳本所記之策略庫路徑與訊息內之輸出夾維持所給之字串', () => {
        assert.deepEqual(run('buildLedger'), { bSame: true, err: null, n: 4, seriesNames: ['alpha'], root: 'lib', isOut: true, tail: 'out' })
    })

    it('聚合入口之 loadLedger:載入後切換 ⇒ 第一次用到才讀之因子欄與外部序列欄仍取自載入當下之帳本;回傳之 dir 與錯誤訊息維持所給之字串;給絕對路徑者同 eval/ledger.mjs', () => {
        assert.deepEqual(run('loadLedger'), { bSame: true, err: null, isFac: true, isSer: true, dir: 'led', isFull: true, isMsg: true, bad: '帳本 meta.seriesNames 之格式不合(須為名稱字串陣列; 請重建帳本): bad' })
    })

    it('buildPickStore:讀取期間切換 ⇒ 節點文件、工作夾與儲存區皆為呼叫當下之夾;回傳之 dir 維持所給之形式', () => {
        assert.deepEqual(run('pickStore'), {
            bSame: true,
            err: null,
            n: 2,
            dir: j('rsi', 'picks'),
            picks: [true, true],
            desc: ['成品甲', '成品甲'],
            file: ['rsi/picks/aaaaaaaaaaaaaaa1/pick.mjs', 'rsi/picks/bbbbbbbbbbbbbbb2/pick.mjs'],
            doc: ['rsi/records/nodes/aaaaaaaaaaaaaaa1.md', 'rsi/records/nodes/bbbbbbbbbbbbbbb2.md'], //總表內之相對路徑以呼叫當下之專案根為準
        })
    })

    it('makeTexts:建立後才切換 ⇒ 守則檔與共同儲存區之總表取自建立當下之專案根', () => {
        assert.deepEqual(run('texts'), { bSame: true, isA: true, isB: false, isStore: true, isWork: true })
    })

    it('makeVerify:專案根與設定內之路徑於建立當下、工作夾於呼叫當下定案', () => {
        //前兩次皆起甲夾之評估進入檔(其結果檔之錯誤文字帶「甲」); 第三次走到操作紀錄之掃描: 以設定之工作夾之根認出「列出工作夾之根」
        let msg = '重跑失敗(離開碼 0): 評估器甲'
        assert.deepEqual(run('verify'), { bSame: true, err1: msg, err2: msg, scan: ['存取其他節點之工作夾(列出工作夾之根): ls rsi/work'], evalJson: 'w/n1/harness_full.json' })
    })

    it('makeProject:建立後才切換 ⇒ 臂樹、紀錄夾、看板、生效目錄皆在建立當下之夾;呼叫端之設定物件不改而原樣掛於 st,缺帳本之訊息維持所給之字串', () => {
        assert.deepEqual(run('project'), {
            bSame: true,
            err: '缺訂單帳本 noLed(請先 node g_build.mjs)',
            isBoard: true,
            isDoc: true,
            isCat: true,
            isTree: true,
            isSame: true,
        })
    })

    it('absSettingsOf:只換路徑欄而不改傳入之物件;各路徑皆已為絕對 ⇒ 同一物件;節不是一般物件、欄不是字串或為空字串 ⇒ 原樣', () => {
        let given = { eval: { ledgerDir: 'led', seed: 7 }, rsi: { root: 'rsi', limit: 3 }, records: { nodeDir: 'n', dreamDir: path.resolve('d') }, backtest: { privateRoot: 'priv', minLadder: 0 }, guard: { forbidden: ['x'] } }
        let text = JSON.stringify(given)
        let r = absSettingsOf(given)
        assert.deepEqual(r, {
            eval: { ledgerDir: path.resolve('led'), seed: 7 },
            rsi: { root: path.resolve('rsi'), limit: 3 },
            records: { nodeDir: path.resolve('n'), dreamDir: path.resolve('d') },
            backtest: { privateRoot: path.resolve('priv'), minLadder: 0 },
            guard: { forbidden: ['x'] },
        })
        assert.equal(JSON.stringify(given), text)
        assert.ok(r.guard === given.guard, '未涉路徑之節為同一物件')
        assert.ok(absSettingsOf(r) === r, '皆為絕對者回傳同一物件')
        //getSettings 之回傳: 帳本夾、狀態根與紀錄夾已依專案根轉為絕對 ⇒ 該三節為同一物件(backtest 之路徑欄維持設定檔所寫者, 於此定案)
        let st = getSettings()
        let rs = absSettingsOf(st)
        for (let k of ['eval', 'rsi', 'records']) {
            assert.ok(rs[k] === st[k], k)
        }
        for (let o of [{ rsi: { root: '' } }, { rsi: { root: 5 } }, { rsi: { root: '  ' } }, { rsi: ['root'] }, { eval: 'led' }, {}]) {
            assert.ok(absSettingsOf(o) === o, JSON.stringify(o))
        }
        for (let v of [null, 'rsi', 5]) {
            assert.equal(absSettingsOf(v), v)
        }
    })

    it('src 內不切換行程之工作目錄:各進入檔為單一行程,其旗標之路徑自起跑至結束為同一夾', () => {
        let walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(j(dir, e.name)) : [j(dir, e.name)]))
        //樣式: 取用 process 之 chdir(點、可選鏈、中括號、解構、具名匯入); 掃描他人指令稿之 shell 指令名清單(cd|chdir|pushd)不算
        let isHit = (text) => /process\s*(?:\?\.\s*|\.\s*|(?:\?\.)?\[\s*['"`])chdir\b|\{[^{}]*\bchdir\b[^{}]*\}\s*(?:=\s*process\b|from\s*['"](?:node:)?process['"])/.test(text)
        for (let s of ['process.chdir(dir)', 'process?.chdir(dir)', 'process[\'chdir\'](dir)', 'let { chdir } = process', 'let { cwd, chdir: go } = process', 'import { chdir } from \'process\'']) {
            assert.ok(isHit(s), s)
        }
        assert.ok(!isHit('let RE = /(?:cd|chdir|pushd)/'))
        let files = walk(j(FD_ROOT, 'src')).filter((f) => f.endsWith('.mjs'))
        assert.ok(files.length > 50, `應掃到 src 之全部檔, 實得 ${files.length}`)
        assert.deepEqual(files.filter((f) => isHit(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(FD_ROOT, f)), [])
    })
})
