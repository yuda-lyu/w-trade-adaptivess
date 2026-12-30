import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { setGuardExtra, contentHits, forbiddenPats, scanTrace } from '../src/domain/verify.mjs'
import { makeToolboxRules } from '../src/domain/toolboxRules.mjs'
import { FD_ROOT, makeTmp } from './tools/synthLedger.mjs'


//禁區字樣之比對(規則 R-BT-14): ①專案另加之字樣可帶 g、y 旗標, 每次自頭比對(同一內容之各次結果相同); ②專案之 data 夾含以專案根組成之絕對路徑
describe('禁區字樣之比對(R-BT-14)', function () {
    this.timeout(60000)
    let t
    let privateRoot
    before(() => {
        t = makeTmp('guardPats')
        privateRoot = path.join(t.dir, 'zz-private-root')
        fs.mkdirSync(path.join(t.dir, 'work'))
    })
    after(() => {
        setGuardExtra([])
        t.cleanup()
    })
    afterEach(() => {
        setGuardExtra([])
    })
    let DATA = '專案之 data 夾'

    //scan, 一次工具呼叫(claude 之串流事件列)之掃描結果
    let nLog = 0
    let scan = (input, opt = {}, tool = 'Bash') => {
        let logFile = path.join(t.dir, `agent${nLog++}.log`)
        fs.writeFileSync(logFile, JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: tool, input }] } }) + '\n', 'utf8')
        return scanTrace({ workDir: path.join(t.dir, 'work'), logFile, privateRoot, ...opt }).issues
    }

    describe('① 每次自頭比對', () => {
        for (let flags of ['g', 'gi', 'y', '']) {
            it(`另加之字樣帶旗標「${flags || '無'}」: 同一內容連續檢查之結果相同, 次一內容亦不受前一次影響`, () => {
                setGuardExtra([{ pattern: new RegExp('機密', flags), label: '機密' }])
                let src = '機密 = 1'
                assert.deepEqual([1, 2, 3, 4].map(() => contentHits(src, privateRoot)), [['機密'], ['機密'], ['機密'], ['機密']])
                assert.deepEqual(contentHits('let a = 1', privateRoot), [])
                assert.deepEqual(contentHits(src, privateRoot), ['機密'])
            })
        }
        it('共用工具區之逐檔檢查: 連續檢查多檔, 每檔皆列', () => {
            setGuardExtra([{ pattern: /機密/g, label: '機密' }])
            let { checkFile } = makeToolboxRules({ privateRoot })
            let rs = ['diag/a.txt', 'diag/b.txt', 'diag/c.txt'].map((rel) => checkFile({ rel, abs: path.join(t.dir, rel), src: '機密' }))
            assert.deepEqual(rs, [['含禁區字樣: 機密'], ['含禁區字樣: 機密'], ['含禁區字樣: 機密']])
        })
        it('操作紀錄之掃描: 同一段紀錄內之多次命中各處皆列', () => {
            setGuardExtra([{ pattern: /機密/g, label: '機密' }])
            for (let i = 0; i < 3; i++) {
                assert.equal(scan({ command: 'cat 機密.txt' }).filter((x) => x.includes('觸及禁區: 機密')).length, 1, `第 ${i + 1} 次`)
            }
        })
    })

    describe('② 以專案根組成之 data 夾', () => {
        let isWin = process.platform === 'win32'
        //磁碟代號以變數組成: 原始碼內不出現磁碟機絕對路徑之字樣(發布內容之檢查, 見 unit-package)
        let [C, D] = ['C', 'D']
        let root = isWin ? `${C}:\\zz-lab\\案 (1)\\proj.x` : '/zz-lab/案 (1)/proj.x'
        let fwd = root.replace(/\\/g, '/')
        let labels = (s, r = root) => contentHits(`x('${s}')`, privateRoot, true, r)
        let WIN_HITS = [
            `${C}:\\zz-lab\\案 (1)\\proj.x\\data\\a.f32`,
            `${C}:\\\\zz-lab\\\\案 (1)\\\\proj.x\\\\data\\\\a.f32`,
            `${C.toLowerCase()}:/ZZ-LAB/案 (1)/Proj.X/DATA/a.f32`,
            '/c/zz-lab/案 (1)/proj.x/data/a.f32',
            '/C/zz-lab/案 (1)/proj.x/data',
        ]
        let HITS = [`${fwd}/data/a.f32`, `${fwd}/data`, `${fwd}/./data/a`, ...(isWin ? WIN_HITS : [])]
        //只供操作紀錄之掃描: 含兩個連續斜線者, 於程式碼內為註解之起首
        let SCAN_HITS = [`${fwd}//data//a`, ...(isWin ? [`file:///${C}:/zz-lab/案 (1)/proj.x/data/a.f32`] : [])]
        for (let s of HITS) {
            it(`命中: ${s}`, () => assert.deepEqual(labels(s), [DATA]))
        }
        let WIN_MISS = [`${D}:/zz-lab/案 (1)/proj.x/data/a`, `${D}:/c/zz-lab/案 (1)/proj.x/data/a`, '/d/zz-lab/案 (1)/proj.x/data/a', `x${C.toLowerCase()}:/zz-lab/案 (1)/proj.x/data/a`]
        let MISS = [
            `${fwd}/data2/a`,
            `${fwd}/data.json`,
            `${fwd}/data-old/a`,
            `${fwd}/data_old/a`,
            `${fwd}/metadata/a`,
            `${fwd}/src/data/a`,
            `${fwd}/node_modules/some-pkg/data/a.json`,
            `${fwd}2/data/a`,
            `${fwd.replace('proj.x', 'projAx')}/data/a`,
            `${path.posix.dirname(fwd)}/data/a`,
            `${path.posix.dirname(fwd)}/other/data/a`,
            ...(isWin ? WIN_MISS : [`x${fwd}/data/a`, `${fwd.toUpperCase()}/DATA/a`]),
        ]
        for (let s of MISS) {
            it(`不命中: ${s}`, () => assert.deepEqual(labels(s), []))
        }
        if (isWin) {
            it('專案根為網路分享之路徑(沒有磁碟代號)者亦比對', () => {
                let unc = (...xs) => ['', '', ...xs].join('\\')
                let share = unc('srv-1', 'pub', 'proj.x')
                assert.deepEqual(labels(`${share}\\data\\a.f32`, share), [DATA])
                assert.deepEqual(labels(`${share}\\data2\\a.f32`, share), [])
                assert.deepEqual(labels(unc('srv-2', 'pub', 'proj.x', 'data', 'a.f32'), share), [])
            })
        }
        it('節點專用之字樣: forbiddenPats 未指明者不含, contentHits 未指明者含', () => {
            let n = (...a) => forbiddenPats(privateRoot, ...a).length
            assert.deepEqual([n(), n(true)], [n(false), n(false) + 1])
            let s = `import x from '../src/domain/verify.mjs'`
            assert.deepEqual([contentHits(s, privateRoot).length, contentHits(s, privateRoot, true).length, contentHits(s, privateRoot, false).length], [1, 1, 0])
        })
        it('未給專案根者只有相對路徑之字樣; 相對與絕對同時出現者標籤只列一次', () => {
            assert.deepEqual(contentHits(`x('${fwd}/data/a')`, privateRoot), [])
            assert.deepEqual(contentHits(`x('${fwd}/data/a', 'data/b')`, privateRoot, true, root), [DATA])
            assert.equal(forbiddenPats(privateRoot).filter(([, l]) => l === DATA).length, 1)
            assert.equal(forbiddenPats(privateRoot, true, root).filter(([, l]) => l === DATA).length, 2)
        })
        it('操作紀錄之掃描(節點與做夢)與共用工具區之逐檔檢查皆以專案根比對', () => {
            for (let nodeRules of [true, false]) {
                for (let s of [...HITS, ...SCAN_HITS]) {
                    let hit = scan({ command: `cat "${s}"` }, { root, nodeRules }).filter((x) => x.includes(`觸及禁區: ${DATA}`))
                    assert.equal(hit.length, 1, `${nodeRules ? '節點' : '做夢'}: ${s}`)
                }
                for (let s of MISS) {
                    assert.deepEqual(scan({ command: `cat "${s}"` }, { root, nodeRules }).filter((x) => x.includes(DATA)), [], `${nodeRules ? '節點' : '做夢'}: ${s}`)
                }
                assert.equal(scan({ file_path: `${fwd}/data/a.f32` }, { root, nodeRules }, 'Read').filter((x) => x.includes(DATA)).length, 1, '讀檔工具')
            }
            let { checkFile } = makeToolboxRules({ privateRoot })
            let own = FD_ROOT.replace(/\\/g, '/')
            assert.deepEqual(checkFile({ rel: 'diag/a.txt', abs: path.join(t.dir, 'a.txt'), src: `讀 ${own}/data/x.f32` }), [`含禁區字樣: ${DATA}`])
            assert.deepEqual(checkFile({ rel: 'diag/a.txt', abs: path.join(t.dir, 'a.txt'), src: `讀 ${own}/node_modules/some-pkg/data/x.json` }), [])
        })
    })
})
