import path from 'path'
import { cliGuard, readJson } from '../cfg.mjs'
import { timeFamilyOf, timeFamilyTextOf } from '../domain/timeFamily.mjs'

//命令列之旗標只認 --json(TOOL_FLAGS.timeFamily), 位置引數為結果檔之路徑(個數不限): 等號、未列、重複之旗標一律拒收(離開碼 2; 訊息固定、不帶輸入值)
cliGuard('timeFamily')

//從多個成品挑最好者之校正(唯讀、只印, 不寫任何檔、不讀設定與帳本; 規則 R-EV-64; 合約 §5)
//  node tools/timeFamily.mjs <結果檔> [<結果檔> …] [--json]
//  結果檔 = g_eval.mjs --mode full --out 所寫之檔, 或節點工作夾之 harness_full.json / result_full.json(讀 metrics.nullSideAct.byWeek; 節點文件與樹不存此欄);
//  須為同一評估期間, 且給入參與挑選之全部成品(只給最好的幾個者校正不足)
//  --json: 印 timeFamilyOf 之回傳; 離開碼 0; 未給檔、檔讀不到或無此欄、評估期間不同 ⇒ 2(訊息只帶第幾個檔)
let files = process.argv.slice(2).filter((s) => !s.startsWith('--'))
if (files.length === 0) {
    console.log('用法: node tools/timeFamily.mjs <結果檔> [<結果檔> …] [--json](結果檔 = 完整評估所寫之結果檔)')
    process.exit(2)
}
let items = files.map((f, i) => {
    let o = readJson(path.resolve(f), null)
    let c = o && o.metrics ? o.metrics.nullSideAct : null
    if (!c || !c.byWeek) {
        console.log(`invalid file ${i + 1}: must be a result file of a full evaluation (g_eval.mjs --mode full --out) with metrics.nullSideAct.byWeek`)
        process.exit(2)
    }
    //名稱: 路徑之末兩段(節點工作夾之檔名皆同, 以夾名區別)
    return { name: path.resolve(f).split(path.sep).slice(-2).join('/'), byWeek: c.byWeek }
})
let r = null
try {
    r = timeFamilyOf(items)
}
catch (err) {
    console.log(`ERROR ${err.message}(items 之序號自 0 起, 依命令列之次序)`)
    process.exit(2)
}
console.log(process.argv.includes('--json') ? JSON.stringify(r, null, 2) : timeFamilyTextOf(r))
