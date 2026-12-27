import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { acquireRunLock } from '../src/arsi/runner.mjs'
import { roundLockPathOf } from '../src/arsi/roundLock.mjs'
import { makeTmp } from './tools/synthLedger.mjs'
import { makeSynthProject, runEntry } from './tools/synthProject.mjs'


//迴圈命令列之檔名、清單參數與重跑之末步: --mode annotate / dirtype 之 --file 照字面讀、未寫入者離開碼 2; --ext 與 extFill、reverifyAll 之清單給了而無效即拒絕(規則 R-EV-65);
//  --mode reverify 之末步重產共同儲存區(規則 R-REC-25)
//  各案標 [紅] 者於改前之 src 失敗; 標 [對照] 者改前改後皆通過

describe('迴圈命令列: 檔名、清單參數與重跑之末步', function () {
    let t
    before(() => {
        t = makeTmp('rsiCliArgs')
    })
    after(() => {
        t.cleanup()
    })
    let rsi = (root, ...args) => runEntry(root, ['src', 'cli', 'rsi.mjs'], args)
    let all = (r) => r.out.join('\n') + r.err

    //putDream, 於第 1 輪放一份有兩條方向(無任務類型)之做夢文件
    let putDream = (P) => P.records.putDreamDoc({
        round: 1,
        createdAt: '2026-01-01T00:00:00.000Z',
        agent: null,
        scope: { nodes: [], reworked: [] },
        audits: [],
        guidance: { directions: [{ arms: ['A01_nt'], base: null, reason: 'x' }, { arms: ['A02_ntPit'], base: null, reason: 'y' }], avoid: [], openQuestions: [], improvements: [] },
        harness: {},
    })

    it('[紅] --mode annotate: --file 照字面讀(001 不是 1); 註記成功離開碼 0', () => {
        let { root, P } = makeSynthProject(t.dir, 'ann1')
        putDream(P)
        fs.writeFileSync(path.join(root, '1'), '檔名為 1 之內容')
        fs.writeFileSync(path.join(root, '001'), '檔名為 001 之內容\n')
        let r = rsi(root, '--mode', 'annotate', '--round', '1', '--file', '001')
        assert.equal(r.status, 0, all(r))
        assert(r.out.includes('已註記 r001'), all(r))
        assert.deepEqual(P.records.getDreamDoc(1).harness.addendum.map((x) => x.text), ['檔名為 001 之內容'])
    })

    it('[紅] --mode annotate: 檔不存在、為資料夾、該輪無做夢文件 ⇒ 印「未註記」、離開碼 2、不寫檔', () => {
        let { root, P } = makeSynthProject(t.dir, 'ann2')
        putDream(P)
        fs.writeFileSync(path.join(root, 'note.txt'), 'n')
        fs.mkdirSync(path.join(root, 'fd'))
        let before0 = fs.readFileSync(P.records.paths.dreamJson(1), 'utf8')
        for (let args of [['--round', '1', '--file', 'none.txt'], ['--round', '1', '--file', 'fd'], ['--round', '2', '--file', 'note.txt']]) {
            let r = rsi(root, '--mode', 'annotate', ...args)
            assert.equal(r.status, 2, `${args.join(' ')}: ${all(r)}`)
            assert(r.out.some((l) => l.startsWith('未註記(用法: --mode annotate')), all(r))
            assert(!/\n\s+at /.test(all(r)), '不印堆疊')
        }
        //用法之錯(未給 --file、未給 --round)不取鎖: 他人持有鎖時照印用法; 對照: 引數合格者因鎖而不執行
        let lk = acquireRunLock(roundLockPathOf(path.join(root, 'rsi')))
        assert.equal(lk.ok, true)
        try {
            for (let args of [['--round', '1'], ['--file', 'note.txt']]) {
                let r = rsi(root, '--mode', 'annotate', ...args)
                assert.equal(r.status, 2, `${args.join(' ')}: ${all(r)}`)
                assert(r.out.some((l) => l.startsWith('未註記(用法: --mode annotate')), all(r))
            }
            let busy = rsi(root, '--mode', 'annotate', '--round', '1', '--file', 'note.txt')
            assert(busy.out.some((l) => l.startsWith('未執行: 有輪次或另一次重算執行中')), all(busy))
        }
        finally {
            lk.release()
        }
        assert.equal(fs.readFileSync(P.records.paths.dreamJson(1), 'utf8'), before0)
        assert.equal(P.records.getDreamDoc(2), null)
    })

    it('[紅] --mode dirtype: --file 照字面讀; 成功離開碼 0; 檔不合、該輪無做夢文件、內容不合 ⇒ 離開碼 2', () => {
        let { root, P } = makeSynthProject(t.dir, 'dir1')
        putDream(P)
        fs.writeFileSync(path.join(root, '1'), '[{"index":1,"type":"verify","claim":"c"}]')
        fs.writeFileSync(path.join(root, '001'), '[{"index":2,"type":"explore"}]')
        fs.writeFileSync(path.join(root, 'bad.json'), '[{')
        fs.writeFileSync(path.join(root, 'empty.json'), '[]')
        fs.writeFileSync(path.join(root, 'noDir.json'), '[{"index":9,"type":"explore"}]')
        for (let [args, re] of [
            [['--round', '1', '--file', 'none.json'], /^未補記\(用法: --mode dirtype/],
            [['--round', '1', '--file', 'bad.json'], /^未補記\(用法: --mode dirtype/],
            [['--round', '1', '--file', 'empty.json'], /^未補記\(用法: --mode dirtype/],
            [['--round', '1', '--file', 'noDir.json'], /^未補記\(無第 9 條方向\)/],
            [['--round', '2', '--file', '001'], /^未補記\(r002 無做夢文件或無方向\)/],
        ]) {
            let r = rsi(root, '--mode', 'dirtype', ...args)
            assert.equal(r.status, 2, `${args.join(' ')}: ${all(r)}`)
            assert(r.out.some((l) => re.test(l)), all(r))
        }
        assert.deepEqual(P.records.getDreamDoc(1).guidance.directions.map((d) => d.type), [undefined, undefined])
        let r = rsi(root, '--mode', 'dirtype', '--round', '1', '--file', '001')
        assert.equal(r.status, 0, all(r))
        assert.deepEqual(P.records.getDreamDoc(1).guidance.directions.map((d) => d.type), [undefined, 'explore'])
    })

    it('[紅] setDirectionTypes 與 --mode dirtype: 清單不是非空陣列、某一筆不是物件或 index 不是整數 ⇒ { ok: false, why }(指明第幾筆)、離開碼 2、一筆都不寫(原: null 之元素拋 TypeError)', () => {
        let { root, P } = makeSynthProject(t.dir, 'dir2')
        putDream(P)
        let good = { index: 1, type: 'explore' }
        let before0 = fs.readFileSync(P.records.paths.dreamJson(1), 'utf8')
        let LIST = '須為非空陣列 [{ index, type, claim }]'
        let ITEM = (i) => `第 ${i} 筆須為物件 { index, type, claim }`
        let INDEX = (i) => `第 ${i} 筆之 index 須為整數(自 1 起)`
        let cases = [
            [null, LIST], [undefined, LIST], [{}, LIST], ['x', LIST], [3, LIST], [[], LIST], [{ length: 1, 0: good }, LIST],
            [[null], ITEM(1)], [[undefined], ITEM(1)], [[good, null], ITEM(2)], [[good, 1], ITEM(2)], [['x'], ITEM(1)], [[[]], ITEM(1)], [[() => 1], ITEM(1)],
            [[{}], INDEX(1)], [[good, { index: 'mySecret', type: 'explore' }], INDEX(2)], [[{ index: '1', type: 'explore' }], INDEX(1)], [[{ index: 1.5, type: 'explore' }], INDEX(1)],
            [[{ index: 0, type: 'explore' }], '無第 0 條方向'], [[good, { index: 3, type: 'explore' }], '無第 3 條方向'],
            [[{ index: 2, type: 'nope' }], '第 2 條之 type 須為 explore / verify'], [[{ index: 2, type: 'verify', claim: ' ' }], '第 2 條為 verify, 須附 claim'],
        ]
        for (let [items, why] of cases) {
            assert.deepEqual(P.setDirectionTypes(1, items), { ok: false, why }, JSON.stringify(items))
        }
        assert.deepEqual(P.setDirectionTypes(2, [good]), { ok: false, why: 'r002 無做夢文件或無方向' })
        for (let [text, why] of [['[null]', ITEM(1)], ['[{"index":1,"type":"explore"},null]', ITEM(2)], ['[[]]', ITEM(1)], ['[{"type":"explore"}]', INDEX(1)]]) {
            fs.writeFileSync(path.join(root, 'd.json'), text)
            let r = rsi(root, '--mode', 'dirtype', '--round', '1', '--file', 'd.json')
            assert.equal(r.status, 2, `${text}: ${all(r)}`)
            assert(r.out.includes(`未補記(${why})`), `${text}: ${all(r)}`)
            assert(!/\n\s+at /.test(all(r)), '不印堆疊')
        }
        assert.equal(fs.readFileSync(P.records.paths.dreamJson(1), 'utf8'), before0, '一筆都不寫')
        assert.deepEqual(P.setDirectionTypes(1, [good, { index: 2, type: 'verify', claim: ' c ' }]), { ok: true })
        assert.deepEqual(P.records.getDreamDoc(1).guidance.directions.map((d) => [d.type, d.claim]), [['explore', undefined], ['verify', 'c']])
    })

    it('[紅] --ext 給了而無任何名稱(空字串、只有逗號)⇒ 離開碼 2、不取鎖、不寫檔(原: 視同未給而補全部之診斷)', () => {
        let { root } = makeSynthProject(t.dir, 'ext1')
        fs.writeFileSync(path.join(root, 'rsi', 'toolbox', 'metrics', 'dA.mjs'), 'export default () => ({ v: 1 })\n')
        for (let mode of ['extfill', 'fill']) {
            for (let v of ['', ',', ' , ']) {
                let r = rsi(root, '--mode', mode, '--ext', v, ...(mode === 'fill' ? ['--dry'] : []))
                assert.equal(r.status, 2, `${mode} ${JSON.stringify(v)}: ${all(r)}`)
                //空字串由命令列共用之「須帶值」檢查先擋下(改前即有); 只有逗號或空白者為本案之檢查
                assert.equal(r.out.at(-1), v === '' ? 'invalid --ext: must be written as --ext <name>[,<name>…] (a value is required)' : '--ext 須給擴充診斷名(逗號分隔)', all(r))
            }
        }
        assert(!fs.existsSync(path.join(root, 'rsi', 'fill_state.json')))
        //對照: 給了名稱 ⇒ 照常
        let ok = rsi(root, '--mode', 'fill', '--dry', '--ext', ' dA ,')
        assert.equal(ok.status, 0, all(ok))
        assert(ok.out[0].includes('擴充診斷 dA;'), ok.out[0])
    })

    it('[紅] extFill 之 names、only 與 reverifyAll 之 only 給了而不合 ⇒ 拒絕(原: 不是陣列者擴為全部; 不足 6 字者略去)', async () => {
        let { root, P } = makeSynthProject(t.dir, 'api1')
        fs.writeFileSync(path.join(root, 'rsi', 'toolbox', 'metrics', 'dA.mjs'), 'export default () => ({ v: 1 })\n')
        let N = 'invalid opt.names: must be a non-empty array of non-empty strings'
        let O = 'invalid opt.only: must be an array of node ids or id prefixes (at least 6 characters each)'
        for (let v of ['dA', 0, true, false, {}, [], [''], [' '], ['dA', ''], [3], NaN, '']) {
            await assert.rejects(() => P.extFill({ names: v }), (e) => e.message === N, `names ${JSON.stringify(v)}`)
        }
        for (let v of ['abcdef', 0, true, false, {}, ['abcde'], ['abcdef', ' abc '], [123456], [null], NaN, '']) {
            await assert.rejects(() => P.extFill({ only: v }), (e) => e.message === O, `extFill only ${JSON.stringify(v)}`)
            await assert.rejects(() => P.reverifyAll({ why: 'x', only: v }), (e) => e.message === O, `reverifyAll only ${JSON.stringify(v)}`)
        }
        //對照: 未給(undefined、null)⇒ 全部; 空陣列 ⇒ 無節點
        for (let v of [undefined, null]) {
            assert.deepEqual((await P.extFill({ names: v, only: v })).names, ['dA'])
            assert.deepEqual(await P.reverifyAll({ why: 'x', only: v }), [])
        }
        assert.equal((await P.extFill({ only: [] })).nNodes, 0)
        assert.equal((await P.extFill({ only: ['abcdef'] })).nNodes, 0, '恰 6 字為合法之字首(此處無相符之節點)')
        assert.deepEqual(await P.reverifyAll({ why: 'x', only: [] }), [])
    })

    it('[對照] 提案帳損壞 ⇒ armDecide 印原因、離開碼 2(不以空帳處理); 沒有開著之輪 ⇒ --mode add 印「未加派」、離開碼 3', () => {
        let { root, P } = makeSynthProject(t.dir, 'gov1')
        let fp = P.rsi.paths.govProposals
        fs.mkdirSync(path.dirname(fp), { recursive: true })
        fs.writeFileSync(fp, '[{')
        let r = runEntry(root, ['src', 'tools', 'armDecide.mjs'], [])
        assert.equal(r.status, 2, all(r))
        let l1 = r.err.split(/\r?\n/)[0]
        assert(l1.startsWith('提案帳讀取失敗(不以空帳處理): ') && l1.length > '提案帳讀取失敗(不以空帳處理): '.length + 10, all(r))
        assert(!r.out.some((l) => l.startsWith('待審 ')), all(r))
        assert.equal(fs.readFileSync(fp, 'utf8'), '[{')
        fs.writeFileSync(path.join(root, 'req.json'), '{"arms":["A01_nt"],"reason":"x"}')
        let a = rsi(root, '--mode', 'add', '--file', 'req.json')
        assert.equal(a.status, 3, all(a))
        assert(a.out.includes('未加派: 無開著之輪(節點階段已結束,或 --round 所指不是末輪);下一輪請改以前緣之提案'), all(a))
    })

    it('[紅] reverifyAll 之末步重產共同儲存區; 產生失敗 ⇒ 重跑之結果照回、isStoreFailed 為 true, 下一次成功後為 false; 命令列以離開碼 1 結束', async () => {
        let { root, P } = makeSynthProject(t.dir, 'store1')
        let fd = path.join(root, 'rsi', 'picks')
        assert.equal(fs.existsSync(fd), false, '前提: 尚無共同儲存區')
        await P.reverifyAll({ why: 'x' })
        assert(fs.existsSync(path.join(fd, 'INDEX.md')), '已產生總表')
        assert.equal(P.isStoreFailed(), false)
        let ok = rsi(root, '--mode', 'reverify', '--why', 'x')
        assert.equal(ok.status, 0, all(ok))
        assert(ok.out.includes('共同儲存區 已重產'), all(ok))
        //該夾之位置為檔案 ⇒ 產生失敗
        fs.rmSync(fd, { recursive: true, force: true })
        fs.writeFileSync(fd, 'file')
        assert.deepEqual(await P.reverifyAll({ why: 'x' }), [])
        assert.equal(P.isStoreFailed(), true)
        let bad = rsi(root, '--mode', 'reverify', '--why', 'x')
        assert.equal(bad.status, 1, all(bad))
        assert(bad.out.includes('ERROR 共同儲存區重產失敗(原因見上);以上之結果已寫入,排除後執行 node g_rsi.mjs --mode board 重產') && !bad.out.includes('共同儲存區 已重產'), all(bad))
        fs.rmSync(fd)
        await P.reverifyAll({ why: 'x' })
        assert.equal(P.isStoreFailed(), false)
    })
})
