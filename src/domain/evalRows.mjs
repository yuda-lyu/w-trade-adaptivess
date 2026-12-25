//評估紀錄(.evals.log)之逐列解析(規則 R-RUN-20): 壞列(寫到一半而中止者)只略過該列並計數, 不使整份失效; 篩選與計法由各呼叫端自理
//  與 verifyEvalHints.mjs 之 fullRowsOf 不同: 該函數另濾掉訓練期、成員、子庫與參考檔之列(只供兩條提示), 不得用於計次

/**
 * 逐列解析評估紀錄:只取以 { 起首之列(空行與其他文字不計為壞列),無法解析者略過並計數
 *
 * @param {Array<String>} lines 輸入各列之文字
 * @returns {Object} 回傳 { rows(解析後之物件陣列,依原次序), nBad(無法解析之列數) }
 * @example
 * parseEvalRows(['{"ok":true}', '', '{"ok":']) // => { rows: [{ ok: true }], nBad: 1 }
 */
let parseEvalRows = (lines) => {
    let rows = []
    let nBad = 0
    for (let l of lines) {
        if (!l.trim().startsWith('{')) {
            continue
        }
        try {
            rows.push(JSON.parse(l))
        }
        catch (err) {
            nBad++
        }
    }
    return { rows, nBad }
}


export { parseEvalRows }
export default parseEvalRows
