import strOneline from 'wsemi/src/strOneline.mjs'
import strTruncate from 'wsemi/src/strTruncate.mjs'


//截短外來文字(內部檔; 規則 R-REC-59; 只匯入 wsemi, 不自聚合入口匯出)
//  錯誤訊息、理由、自述、指令等外來文字之截短一律經本函數(評估器之檔直接用 wsemi 之 strTruncate, 見 R-EV-66 ⑤): 逕用 slice 者, 切點落在一對代理碼元中間時留下半個字元, 寫檔後成為無法辨識之字

/**
 * 截短文字,不補刪節號,且不切開代理對(切點落在一對代理碼元中間者該對整個不取,故可能短 1 個碼元)
 *
 * @param {String} s 輸入文字,非字串者回空字串
 * @param {Integer} n 輸入最大長度(UTF-16 碼元數),須為非負整數,否則拋 invalid maxLen: must be a non-negative integer
 * @returns {String} 回傳截短後之文字;未超長者原樣
 * @example
 * cutText('ab😀cd', 3) // => 'ab'
 */
let cutText = (s, n) => strTruncate(s, n, { ellipsis: '' })

/**
 * 壓成單行再截短(指令、自述等可能跨列之外來文字放入一列時用):連續之空白(含換行、Tab 與全形空格)壓成一個半形空格並去頭尾空白,再依 cutText 截短(不補刪節號)
 *
 * @param {String} s 輸入文字,非字串者回空字串
 * @param {Integer} n 輸入最大長度,同 cutText
 * @returns {String} 回傳單行之文字
 * @example
 * cutLine('  ls\n  -la ', 5) // => 'ls -l'
 */
let cutLine = (s, n) => cutText(strOneline(s), n)


export { cutText, cutLine }
