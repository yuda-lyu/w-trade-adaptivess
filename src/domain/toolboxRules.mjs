import path from 'path'
import { spawnSync } from 'child_process'
import mdGetSections from 'wsemi/src/mdGetSections.mjs'
import { scanPick, scanSnippet, stripComments } from '../eval/pickLoader.mjs'
import { contentHits } from './verify.mjs'
import { listsFile } from '../arsi/toolbox.mjs'
import { cutText } from '../arsi/cutText.mjs'
import { FD_ROOT } from '../cfg.mjs'


//共用工具區之專案規則(逐檔之內容檢查、索引之格式與初始內容); 迴圈之機械檢查(src/domain/domain.mjs)與自檢入口(g_toolbox.mjs)共用同一份
//  節點與做夢共用同一區(不分彼此): 節點只讀、只用; 做夢統籌擴建
//  snippets/  可貼入挑選模組之純函數片段(挑選模組不得 import ⇒ 節點複製使用; 須過與挑選模組相同之字樣限制)
//  templates/ 完整之挑選模組樣板(須過挑選模組之靜態檢查)
//  diag/      診斷腳本: 只讀評估結果檔與 .evals.log; 只可匯入 node 內建模組(不得匯入 lib/、不得起子行程 ⇒ 無從自行計算績效或接觸帳本)
//  metrics/   **擴充診斷**(規則 R-EV-21): 每次完整評估由評估器自動載入、結果附於評估輸出之 metrics.ext.<檔名> 與節點文件
//             每檔 `export default function (api) { … return { text, … } }`; 與挑選模組同一組字樣限制; 只拿得到唯讀之 api(見 docs/pick-contract.md §7)
//             ⇒ 改不了 S、階梯、selHash 與任何既有欄。機械檢查另以範例挑選模組實際試跑一次(逾時或拋錯即不合)
//  各檔另查: 語法(node --check)、禁區字樣(與操作掃描同一組)
//  索引: 須有「## 依情境找工具」一節(一列一個情境:「遇到什麼情況 → 用哪個檔」), 且每個工具檔都出現在該節內 —— agent 不必讀程式碼即知何時用哪個工具
//  已發布之檔之改寫: codeOf({ rel, src }) = 檔頭註解以外之本體(bodyOf; 只比對 .mjs; 其餘檔與 metrics/ 第一層之檔回 null 不比對), 由 createToolbox 之規則 ⑤ 使用
//    metrics/ 第一層之擴充診斷例外(評估器只載入第一層; 其子夾之檔照常比對): 成品不得匯入(靜態規則), 同名修正不影響既有成品; 改後由迴圈或補算工具重算
//  makeToolboxRules({ privateRoot }) → { dirs, checkFile({ rel, abs, src }) → [問題字串], checkIndex({ text, files }) → [問題字串], codeOf({ rel, src }) → 字串或 null, indexSeed }
let TB_DIRS = ['snippets', 'templates', 'diag', 'metrics']
let TB_BUILTIN = /^(node:)?(fs|path|url|os|util|crypto|assert)(\/promises)?$/
let TB_TRIGGER = '## 依情境找工具'
//TB_BASELINE, 已發布之檔之比對基準檔(狀態根之下; 迴圈於做夢前之快照時寫入, 自檢入口 g_toolbox.mjs 讀取)
let TB_BASELINE = 'toolbox_baseline.json'
let TB_SEED = [
    '# 共用工具區(索引)',
    '',
    '節點與做夢共用之工具(同一區,不分彼此)。**由做夢 agent 統籌擴建並維護本索引**;節點只讀、只用,不改。',
    '',
    '- `snippets/`:可貼入挑選模組之純函數片段(挑選模組不得 `import`,請**複製**進自己的檔)。',
    '- `templates/`:完整之挑選模組樣板。',
    '- `diag/`:診斷腳本(只讀評估結果檔與 `.evals.log`;用法 `node <腳本> <結果檔…>`)。',
    '- `metrics/`:擴充診斷(每次完整評估由評估器自動算出,列於評估輸出之「擴充診斷」與節點文件;不必自己跑)。',
    '',
    '節點用了哪些,寫入節點文件之 `code.reused`;自己寫了別的節點也可能用到之輔助,寫入 `code.shareable`(做夢會整併)。',
    '',
    TB_TRIGGER,
    '',
    '(一列一個情境:**遇到什麼情況 → 用哪個檔**;每個工具檔都要出現在本節。先看本節,再看下表之用法。)',
    '',
    '## 工具一覽',
    '',
    '| 檔 | 用途 | 用法 | 出處 | 驗證方式 | 加入之輪次 |',
    '|---|---|---|---|---|---|',
    '',
].join('\n')

/**
 * 取得檔頭註解以外之本體(比對「已發布之檔是否被改寫」用;本體逐字比對,不解析字串或正規式)
 * 檔頭 = 檔案開頭連續之整行,每行須為空行、以 // 起首之行,或區塊註解之行(區塊註解須起於行首、以其後第一個結束符為止,且結束符之後至行尾只有空白;跨多行者中間各行皆屬檔頭);第一個不合之行起至檔尾皆為本體(shebang 與 'use strict' 屬本體)
 * 正規化只做:去 BOM;CRLF、單獨之 CR、U+2028、U+2029 視為換行;各行去行尾空白;去檔尾之空行
 *
 * @param {String} src 輸入原始碼
 * @returns {String} 回傳正規化後之本體
 * @example
 * bodyOf('// 說明\n\nlet a = 1  \r\n\n')
 * // => 'let a = 1'
 */
let bodyOf = (src) => {
    let lines = String(src).replace(/^\uFEFF/, '').split(/\r\n|[\r\n\u2028\u2029]/)
    let i = 0
    while (i < lines.length) {
        let t = lines[i].trim()
        if (t === '' || t.startsWith('//')) {
            i++
            continue
        }
        if (!t.startsWith('/*')) {
            break
        }
        //區塊註解: 找其後第一個結束符(可跨行); 找不到、或結束符之後還有內容 ⇒ 此行起為本體
        let k = i
        let e = lines[k].indexOf('*/', lines[k].indexOf('/*') + 2)
        while (e < 0 && k + 1 < lines.length) {
            k++
            e = lines[k].indexOf('*/')
        }
        if (e < 0 || lines[k].slice(e + 2).trim() !== '') {
            break
        }
        i = k + 1
    }
    let body = lines.slice(i).map((l) => l.replace(/\s+$/, ''))
    while (body.length > 0 && body[body.length - 1] === '') {
        body.pop()
    }
    return body.join('\n')
}

/**
 * 建立共用工具區之專案規則(逐檔內容檢查、索引格式與初始內容)
 *
 * checkFile 會以子行程執行 node --check,metrics 類另會以範例挑選模組試跑。
 *
 * @param {Object} opt 輸入設定物件
 * @param {String} opt.privateRoot 輸入私有根路徑,供禁區字樣檢查
 * @returns {Object} 回傳 { dirs, checkFile, checkIndex, codeOf, indexSeed }:dirs 為工具區子夾名;checkFile({ rel, abs, src }) 與 checkIndex({ text, files }) 回傳問題字串陣列;codeOf({ rel, src }) 回傳已發布之檔之比對內容(不比對者為 null);indexSeed 為索引初始文字
 * @example
 * let rules = makeToolboxRules({ privateRoot: './private' })
 * let issues = rules.checkIndex({ text: rules.indexSeed, files: [] })
 */
let makeToolboxRules = ({ privateRoot }) => {
    let checkFile = ({ rel: r, abs, src }) => {
        let e = []
        let top = r.includes('/') ? r.split('/')[0] : ''
        if (!TB_DIRS.includes(top)) {
            e.push(`檔須放在 ${TB_DIRS.map((d) => `${d}/`).join('、')} 之一`)
            return e
        }
        let hits = contentHits(src, privateRoot, true, FD_ROOT)
        if (hits.length) {
            e.push(`含禁區字樣: ${hits.join('、')}`)
        }
        if (!/\.mjs$/i.test(r)) {
            return e
        }
        let ck = spawnSync(process.execPath, ['--check', path.resolve(abs)], { windowsHide: true, timeout: 30000, encoding: 'utf8' })
        if (ck.status !== 0) {
            e.push(cutText(`語法錯誤: ${String(ck.stderr || ck.error || '').split('\n').filter((l) => /Error/.test(l))[0] || '(node --check 未通過)'}`, 200))
        }
        if (top === 'snippets') {
            let s = scanSnippet(src)
            if (s.length) {
                e.push(`片段不合挑選模組之限制: ${s.join('、')}`)
            }
        }
        else if (top === 'templates') {
            let s = scanPick(src)
            if (s.length) {
                e.push(`樣板不是合法之挑選模組: ${s.join('、')}`)
            }
        }
        else if (top === 'metrics') {
            let s = scanSnippet(src)
            if (s.length) {
                e.push(`擴充診斷不合限制(同挑選模組): ${s.join('、')}`)
            }
            if (!/export\s+default\b/.test(stripComments(src))) {
                e.push('擴充診斷須 export default 一個函數')
            }
            if (e.length === 0) {
                //實際試跑(小規模: 相位 0,3、8 抽; 以範例挑選模組為對象): 拋錯、輸出過大或逾時即不合
                let t = spawnSync(process.execPath, [path.join(FD_ROOT, 'g_eval.mjs'), '--pick', path.join(FD_ROOT, 'examples', 'pick_example.mjs'), '--ext-test', path.resolve(abs), '--no-log'], { cwd: FD_ROOT, windowsHide: true, timeout: 300000, encoding: 'utf8', env: { ...process.env, ARSI_HARNESS: '1' } })
                let line = String(t.stdout || '').split('\n').filter((l) => /^EXT_(OK|FAIL)/.test(l)).slice(-1)[0] || ''
                if (t.status !== 0 || !/^EXT_OK/.test(line)) {
                    e.push(cutText(`擴充診斷試跑未過: ${line || (t.error ? `逾時或無法執行(${cutText(String(t.error.message || t.error), 80)})` : `離開碼 ${t.status}`)}`, 300))
                }
            }
        }
        else {
            let bad = [...src.matchAll(/(?:^|\n)\s*import\s+(?:[^'"\n]*?\sfrom\s+)?['"]([^'"]+)['"]/g)].map((m) => m[1]).filter((spec) => !TB_BUILTIN.test(spec))
            if (bad.length) {
                e.push(`診斷腳本只可匯入 node 內建模組(fs、path 等): ${[...new Set(bad)].join('、')}`)
            }
            if (/\bimport\s*\(|\brequire\s*\(|child_process|\bWorker\b/.test(src)) {
                e.push('診斷腳本不得動態匯入或起子行程 / 執行緒')
            }
        }
        return e
    }
    //checkIndex, 索引須有「依情境找工具」一節, 且每個工具檔都出現在該節內(至下一個同級或更高級之標題為止; 程式碼區塊內之 # 與內文提到之節名不算標題)
    let checkIndex = ({ text, files }) => {
        let sec = mdGetSections(text).find((s) => s.level === 2 && `## ${s.title}`.startsWith(TB_TRIGGER))
        if (!sec) {
            return [`索引缺「${TB_TRIGGER}」一節(一列一個情境:遇到什麼情況 → 用哪個檔)`]
        }
        let miss = files.filter((f) => !listsFile(sec.text, f))
        return miss.length ? [`「依情境找工具」一節未涵蓋 ${miss.length} 個檔: ${miss.slice(0, 6).join('、')}${miss.length > 6 ? ' …' : ''}`] : []
    }
    //codeOf, 已發布之檔之改寫之比對內容(只比對 .mjs; 文件、資料檔與 metrics/ 第一層之擴充診斷不比對)
    let codeOf = ({ rel: r, src }) => (/\.mjs$/i.test(r) && !/^metrics\/[^/]+$/.test(r) ? bodyOf(src) : null)
    return { dirs: TB_DIRS, checkFile, checkIndex, codeOf, indexSeed: TB_SEED }
}


export { makeToolboxRules, bodyOf, TB_DIRS, TB_SEED, TB_TRIGGER, TB_BASELINE }
