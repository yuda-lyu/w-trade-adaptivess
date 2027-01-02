import path from 'path'
import chkFsResult from 'wsemi/src/chkFsResult.mjs'
import fsReadJson from 'wsemi/src/fsReadJson.mjs'
import fsWriteTextAtomic from 'wsemi/src/fsWriteTextAtomic.mjs'
import isPlainObj from 'wsemi/src/isPlainObj.mjs'


//狀態檔與文件之讀寫(內部檔; 規則 R-PKG-16; 只匯入 wsemi, 不自聚合入口匯出)
//  寫入一律先寫同夾暫存檔再改名: 中途失敗或行程中止時, 原檔內容不變、不留半份
//  失敗之處置依檔之性質二分: 正本(遺失即無法復原者)用 writeTextReq(拋錯); 僅供顯示者用 tryWriteText(記錄後續行, 不得中斷整輪)

/**
 * 原子寫入文字檔,失敗拋錯(正本用;目標被占用時重試至多 10 次,持續占用約 2.8 秒後失敗)
 *
 * @param {String} fp 輸入檔案路徑,上層資料夾不存在時自動建立
 * @param {String} text 輸入文字內容
 * @param {String} msg 輸入失敗時之固定訊息
 * @returns {undefined} 無回傳值;失敗拋 Error(msg),並帶 code(目標為資料夾者 EISDIR,為連結者 EINVAL)
 * @example
 * writeTextReq('./data/a.json', '{}', 'can not write json file')
 */
let writeTextReq = (fp, text, msg) => {
    chkFsResult(fsWriteTextAtomic(fp, text, { retries: 10 }), msg)
}

/**
 * 原子寫入文字檔,失敗不拋錯(僅供顯示之檔用)
 *
 * @param {String} fp 輸入檔案路徑,上層資料夾不存在時自動建立
 * @param {String} text 輸入文字內容
 * @param {Function} onFail 輸入失敗時呼叫之函數,形式 (code) → void,code 為系統錯誤碼,無者為空字串
 * @returns {Boolean} 回傳是否寫入成功
 * @example
 * tryWriteText('./data/a.md', '# a', (code) => console.log(code)) // => true
 */
let tryWriteText = (fp, text, onFail) => {
    let r = fsWriteTextAtomic(fp, text)
    if (r.error) {
        onFail(r.error.code || '')
        return false
    }
    return true
}

/**
 * 讀取 JSON 檔(檔首之 BOM 略過); 檔案不存在或解析失敗時回傳預設值(單一定義; 須分辨兩者之處用 readJsonState)
 *
 * @param {String} fp 輸入 JSON 檔路徑
 * @param {*} [def=null] 輸入讀取失敗時之回傳值,預設null
 * @returns {*} 回傳解析後之內容, 失敗則回傳 def
 * @example
 * let o = readJson('./data/state.json', {})
 */
let readJson = (fp, def = null) => {
    let r = fsReadJson(fp)
    return r.error ? def : r.success
}

/**
 * 讀取狀態檔(JSON;檔首之 BOM 略過),分辨「沒有檔」與「檔在而讀不成」:後者不得當成沒有資料,否則下一次存檔會覆寫原內容
 *
 * @param {String} fp 輸入 JSON 檔路徑
 * @returns {Object} 回傳 { state: 'ok', value }、{ state: 'missing' }(無檔;上層不是資料夾者同)或 { state: 'broken' }(讀不到或非 JSON)
 * @example
 * readJsonState('./data/none.json') // => { state: 'missing' }
 */
let readJsonState = (fp) => {
    let r = fsReadJson(fp)
    if (r.error) {
        return { state: r.state === 'missing' ? 'missing' : 'broken' }
    }
    return { state: 'ok', value: r.success }
}

/**
 * 讀取一份文件(內容須為 JSON 物件;檔首之 BOM 略過),供彙整多份文件而可略過壞檔之處用:讀不成者以檔名告知呼叫端,不得靜默少列
 *
 * @param {String} fp 輸入 JSON 檔路徑
 * @param {Function} onBroken 輸入檔在而讀不成(讀不到、非 JSON 或內容不是物件)時呼叫之函數,形式 (name) → void,name 為檔名(不含路徑)
 * @returns {Object|null} 回傳文件物件;無檔(不呼叫 onBroken)或讀不成者回 null
 * @example
 * readDocOrNull('./data/a.json', (name) => console.log(name))
 */
let readDocOrNull = (fp, onBroken) => {
    let r = readJsonState(fp)
    if (r.state === 'ok' && isPlainObj(r.value)) {
        return r.value
    }
    if (r.state !== 'missing') {
        onBroken(path.basename(fp))
    }
    return null
}

/**
 * 讀取一份文件(內容須為 JSON 物件;檔首之 BOM 略過),讀不成即中止之工具用:先於標準錯誤印一列檔名(不含路徑),再拋固定訊息
 *
 * @param {String} fp 輸入 JSON 檔路徑
 * @param {String} msg 輸入失敗時之固定訊息
 * @returns {Object} 回傳文件物件;讀不成拋 Error(msg),系統錯誤者帶 code
 * @example
 * readDocReq('./data/a.json', 'can not read node document')
 */
let readDocReq = (fp, msg) => {
    let r = fsReadJson(fp)
    if (!r.error && isPlainObj(r.success)) {
        return r.success
    }
    console.error(`文件讀不到或非 JSON: ${path.basename(fp)}`)
    chkFsResult(r, msg)
    throw new Error(msg)
}


export { writeTextReq, tryWriteText, readJson, readJsonState, readDocOrNull, readDocReq }
