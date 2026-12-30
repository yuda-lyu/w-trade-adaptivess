import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { initProject } from '../src/tools/initProject.mjs'
import { makeTmp } from './tools/synthLedger.mjs'


//把套件接到專案根之寫檔(規則 R-PKG-17): ①各檔以原子寫入(寫到一半而中止者不留半份; 失敗拋固定訊息); ②0 位元組之既有檔視為沒有該檔而重新產生
describe('initProject 之寫檔(R-PKG-17)', function () {
    this.timeout(60000)
    let t
    before(() => {
        t = makeTmp('initProject')
    })
    after(() => {
        t.cleanup()
    })
    let nRoot = 0
    let mkRoot = () => {
        let root = path.join(t.dir, `p${nRoot++}`)
        fs.mkdirSync(root, { recursive: true })
        return root
    }
    let read = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8')
    let filesOf = (root) => fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter((d) => d.isFile()).map((d) => path.relative(root, path.join(d.parentPath, d.name)).replace(/\\/g, '/')).sort()

    it('0 位元組之既有檔(進入檔、工具、臂目錄、合約、範例)皆重新產生,內容同全新專案根;其他檔不動', () => {
        let ref = mkRoot()
        initProject({ root: ref })
        let names = filesOf(ref)
        for (let rel of ['g_eval.mjs', 'g_rsi.mjs', 'settings.json', 'arms/base.json', 'docs/pick-contract.md', 'examples/pick_example.mjs']) {
            assert.ok(names.includes(rel), `鑑別前提: ${rel}`)
        }
        let root = mkRoot()
        let blank = names.filter((x) => x !== 'settings.json')
        for (let rel of blank) {
            fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
            fs.writeFileSync(path.join(root, rel), '')
        }
        //--dry: 只列出, 不寫
        let d = initProject({ root, dry: true })
        assert.deepEqual([d.written.slice().sort(), d.kept, d.skipped, d.differs], [names, [], [], []])
        assert.ok(blank.every((rel) => fs.statSync(path.join(root, rel)).size === 0))
        let r = initProject({ root })
        assert.deepEqual([r.written.slice().sort(), r.kept, r.skipped, r.differs], [names, [], [], []])
        assert.deepEqual(filesOf(root), names, '不留暫存檔、不多寫參考版')
        for (let rel of names) {
            assert.ok(read(root, rel) === read(ref, rel), rel)
        }
        //再執行一次為冪等
        assert.deepEqual(initProject({ root }).skipped, [])
        assert.deepEqual(filesOf(root), names)
    })

    it('有內容而首行沒有標記之進入檔仍略過並列出(只有空白或換行者亦然);--force 才覆寫', () => {
        let root = mkRoot()
        fs.writeFileSync(path.join(root, 'g_eval.mjs'), 'export default 1\n')
        fs.writeFileSync(path.join(root, 'g_rsi.mjs'), '\n')
        let r = initProject({ root })
        assert.deepEqual(r.skipped, ['g_eval.mjs', 'g_rsi.mjs'])
        assert.deepEqual([read(root, 'g_eval.mjs'), read(root, 'g_rsi.mjs')], ['export default 1\n', '\n'])
        let f = initProject({ root, force: true })
        assert.deepEqual(f.skipped, [])
        assert.ok(read(root, 'g_eval.mjs').length > 50)
    })

    it('既有之 settings.json 照讀照驗:不是合法之 JSON(含 0 位元組)或不是物件 ⇒ 拋固定訊息、不寫任何檔', () => {
        for (let text of ['{', '[]', '\n', '']) {
            let root = mkRoot()
            fs.writeFileSync(path.join(root, 'settings.json'), text)
            assert.throws(() => initProject({ root }), { message: 'invalid settings.json: must be a readable JSON file with an object (fix or remove settings.json in the project root)' }, JSON.stringify(text))
            assert.deepEqual(filesOf(root), ['settings.json'])
        }
    })

    it('改寫既有之檔為取代而非就地覆寫(同一份內容之另一個硬連結不變)', () => {
        let root = mkRoot()
        initProject({ root })
        let fp = path.join(root, 'examples', 'pick_example.mjs')
        fs.writeFileSync(fp, '//舊版之範例\n')
        fs.linkSync(fp, path.join(t.dir, 'link.mjs'))
        assert.deepEqual(initProject({ root }).written, ['examples/pick_example.mjs'])
        assert.equal(fs.readFileSync(path.join(t.dir, 'link.mjs'), 'utf8'), '//舊版之範例\n')
        assert.ok(read(root, 'examples/pick_example.mjs').length > 50)
    })

    it('寫不成(目標之上層為檔案)⇒ 拋固定訊息(只含專案內之相對檔名)並帶 code', () => {
        let root = mkRoot()
        fs.writeFileSync(path.join(root, 'arms'), 'x')
        let err = null
        try {
            initProject({ root })
        }
        catch (e) {
            err = e
        }
        assert.ok(err !== null)
        assert.equal(err.message, 'can not write arms/base.json')
        assert.equal(typeof err.code, 'string')
    })
})
