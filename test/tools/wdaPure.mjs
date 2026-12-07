import path from 'path'
import { createRequire } from 'module'


//wdaPure, w-dispatch-ai(devDependency, ^1.0.145)之主入口匯出之三個純函數(orderGoKeys、agyGroupsOf、splitKeys; Gitea #319、#320; 規則 R-RUN-18)
//  派工器(src/arsi/dispatchers.mjs)改用這三個函數(刪自寫之 monthlyResetOf、betterKey、agyGroupsOf 與 keysOf 之拆法), 並於起首核對三者皆為函數(缺 ⇒ 固定訊息)
//  ⇒ 測試之派工套件替身以「真實之三個純函數 + 替身之 I/O 函數」組成(本檔), 使測試對真實規則跑; 不在 test/ 內另寫一份排序或分組規則
//  取法同正式之載入: 以 require 取套件之主入口(派工器以 createRequire 載入技能根之 w-dispatch-ai 之主入口); 取不到或缺函數 ⇒ 載入本檔即拋(測試失敗, 不略過)
let req = createRequire(import.meta.url)
let WDA_MAIN = req.resolve('w-dispatch-ai')
let real = req(WDA_MAIN)
let WDA_PURE_NAMES = ['orderGoKeys', 'agyGroupsOf', 'splitKeys']
for (let k of WDA_PURE_NAMES) {
    if (typeof real[k] !== 'function') {
        throw new Error(`test/tools/wdaPure.mjs: w-dispatch-ai (devDependency) must be >= 1.0.145 and export ${k}; run npm i`)
    }
}

/**
 * 真實之三個純函數(每次回新物件;展開於派工套件之替身內:`{ ...wdaPure(), providers, readEnvFile, … }`)
 *
 * @returns {Object} 回傳 { orderGoKeys, agyGroupsOf, splitKeys }(皆為 w-dispatch-ai 主入口之同一函數)
 */
let wdaPure = () => ({ orderGoKeys: real.orderGoKeys, agyGroupsOf: real.agyGroupsOf, splitKeys: real.splitKeys })

//WDA_PURE_CJS, 寫入假技能根之 CJS 替身(index.cjs)用之片段: 置於 module.exports 之物件字面值之首(以絕對路徑 require 真實之主入口, 取三個純函數), 例
//  `module.exports = { ${WDA_PURE_CJS} providers: [], readEnvFile: () => ({}) }`
let WDA_PURE_CJS = `...(({ orderGoKeys, agyGroupsOf, splitKeys }) => ({ orderGoKeys, agyGroupsOf, splitKeys }))(require(${JSON.stringify(WDA_MAIN)})),`

//WDA_DIR, 開發相依之 w-dispatch-ai 之套件夾(真實套件之接線測試複製之, 見 unit-agentDispatchEnv)
let WDA_DIR = path.dirname(req.resolve('w-dispatch-ai/package.json'))


export { wdaPure, WDA_PURE_CJS, WDA_MAIN, WDA_DIR, WDA_PURE_NAMES }
