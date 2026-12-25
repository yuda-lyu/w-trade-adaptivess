import fs from 'fs'
import path from 'path'
import { appendLine } from './engineProtocol.mjs'
import { isPlain } from './arsi/inputs.mjs'


//事件檔之附寫(規則 R-RUN-20; 讀取端 readEvents、trailingFailures 在 arsi/runner.mjs): 獨立成檔, 因附寫用引擎之協定件而 src/arsi/ 不得匯入引擎
//  前一次寫入中止而檔尾缺換行者, appendLine 先補換行再寫 ⇒ 半列只失去自己, 不使新列一併不可讀(原: 新列接在半列之後, 連續失敗之計數因此歸零)
/**
 * 於事件檔追加一列 JSON(自動帶 at 時間戳;檔尾缺換行者先補;寫入失敗不拋錯;fpEvents 非非空字串或 obj 非一般物件者回 false、不寫任何檔)
 *
 * @param {String} fpEvents 輸入事件檔路徑,資料夾不存在時自動建立
 * @param {Object} obj 輸入事件物件(其欄位置於 at 之後,同名欄位會覆蓋 at)
 * @returns {Boolean} 回傳是否寫入成功
 * @example
 * appendEvent('./state/events.jsonl', { event: 'round-done', ok: true })
 * // => true
 */
let appendEvent = (fpEvents, obj) => {
    //輸入之檢測(§5.1: 回傳結果者回失敗之結果; 本函數之結果為 Boolean): fpEvents 非非空字串、obj 非一般物件 ⇒ 回 false、不寫任何檔(原: `appendEvent(path, 'abc')` 把字串展開成 { 0: 'a', 1: 'b', 2: 'c' } 寫入並回 true)
    if (typeof fpEvents !== 'string' || fpEvents === '' || !isPlain(obj)) {
        return false
    }
    try {
        fs.mkdirSync(path.dirname(fpEvents), { recursive: true })
        appendLine(fpEvents, JSON.stringify({ at: new Date().toISOString(), ...obj }))
        return true
    }
    catch (err) {
        return false
    }
}


export { appendEvent }
export default appendEvent
