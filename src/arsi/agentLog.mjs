//派工紀錄檔(節點之 agent_aN.log、做夢之 agent.log)之段首(節點之混用; README〈節點之混用〉): 派工器(dispatchers.mjs 之 makeDispatch)每派一個條目, 先寫一列段首, 其後為該條目之輸出(stdout; 格式依 kind)
//  段首之形: `===== <ISO 時刻> dispatch <角色> <條目標籤> tag <tag> =====`
//    條目標籤: opencode = 條目 id、claude = model(既有之形, 逐字不變); codex、antigravity = `<kind>:<model>`(本模組之 entryLabelOf; 操作掃描據之分段)
//  操作掃描(domain/verify.mjs 之 scanTrace)依段首分段: codex 之段解析 `codex exec --json` 之事件流; antigravity 之段為純文字(argv 之提示詞)或不含工具呼叫之事件流(stdin 之提示詞),
//    無從得知其指令與寫檔路徑 ⇒ 列「操作稽核未涵蓋」(不靜默略過); 其他段(opencode、claude)之掃法不變
//  不匯入任何模組(純函數), 供派工器(arsi 層)與操作掃描(領域層)共用同一個段首之定義

/**
 * 段首標籤帶 kind 前綴之條目種類(其操作紀錄之格式與 opencode、claude 不同,操作掃描依段首分辨)
 *
 * @type {Array<String>}
 */
let LABELED_KINDS = ['codex', 'antigravity']

/**
 * 「操作稽核未涵蓋」之問題之開頭(操作掃描 scanTrace 對無從得知其指令與寫檔路徑之段所列; 領域層之重掃、做夢之日誌與輪次摘要、一頁摘要、tools/scanCheck.mjs 據此辨識, 不計為觸及禁區)
 *
 * @type {String}
 */
let UNTRACED_HEAD = '操作稽核未涵蓋'

/**
 * 派工條目之段首標籤:codex、antigravity 為 `<kind>:<model>`;其餘(opencode、claude)為 info.model(既有之形)
 *
 * @param {Object} info 輸入條目資訊 { kind, model }
 * @returns {String} 回傳段首標籤
 * @example
 * entryLabelOf({ kind: 'codex', model: 'gpt-6.2-sol' }) // => 'codex:gpt-6.2-sol'
 * entryLabelOf({ kind: 'opencode', model: 'ocgo:opencode-go/m' }) // => 'ocgo:opencode-go/m'
 */
let entryLabelOf = (info) => (info && LABELED_KINDS.includes(info.kind) ? `${info.kind}:${info.model}` : (info ? info.model : undefined))

/**
 * 一列是否為派工之段首;是者回該段之種類('codex'、'antigravity' 或 'other'),否者回 null
 *
 * @param {String} line 輸入一列(可帶結尾之 \r)
 * @returns {String|null} 回傳 'codex'、'antigravity'、'other' 或 null
 * @example
 * sectionKindOf('===== 2026-12-01T00:00:00.000Z dispatch node antigravity:gemini-4-neon-high tag r001_x_a1 =====') // => 'antigravity'
 */
let sectionKindOf = (line) => {
    let s = String(line).replace(/\r$/, '')
    if (!/^===== \S+ dispatch \S+ .* =====$/.test(s)) {
        return null
    }
    let m = /^===== \S+ dispatch \S+ (codex|antigravity):/.exec(s)
    return m ? m[1] : 'other'
}

/**
 * 段首列之標籤(段首之第四欄起至「 tag 」之前;非段首回 null)
 *
 * @param {String} line 輸入一列
 * @returns {String|null} 回傳標籤或 null
 * @example
 * sectionLabelOf('===== 2026-12-01T00:00:00.000Z dispatch node codex:gpt-6.2-sol tag t =====') // => 'codex:gpt-6.2-sol'
 */
let sectionLabelOf = (line) => {
    let m = /^===== \S+ dispatch \S+ (.*) tag .* =====$/.exec(String(line).replace(/\r$/, ''))
    return m ? m[1] : null
}

export { LABELED_KINDS, UNTRACED_HEAD, entryLabelOf, sectionKindOf, sectionLabelOf }
