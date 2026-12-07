import fs from 'fs'
import path from 'path'
import crypto from 'crypto'


//策略之側寫與行為群之檔(規則 R-EV-60): 評估帳本夾內之 profile.json(由 src/profile/profileBuild.mjs 之 buildProfile 寫出; node g_build.mjs --profile)
//  本檔在評估器之匯入鏈上(src/cli/eval.mjs、src/cli/backtest.mjs 匯入; 入評估器之指紋): 讀檔、核對與正規化; 計算在 src/profile/(不在指紋內, 其輸出經本檔之 key 併入指紋)
//  檔之內容(format 1): { format, key, ledgerKey, n, settings, design, warmup, sides, cols, nFacSet, phi, builtAt, buildSec }
//    cols(長度 n; 全庫之序號): nIn(設計段之計入單數)、decile(各側內之活躍度十分位 0 ~ 9)、tercile(各側內依 tau14 之三分位 0 / 1 / 2; 無計入單者 -1)、
//      tau14 / tau7 / tauR2(計入單之進場前一根之市況之平均; 無計入單者 null)、tpsl(止盈 ÷ 停損; 不可算者 null)、facSet(因子名集合之序號 0 ~ nFacSet - 1)
//    phi: [{ K, labels(長度 n; 做多 0 ~ K-1、做空 K ~ 2K-1、未分群 -1), long, short(各側之中心與成本等之紀錄) }](K 依設定之次序)
//  key = 內容(format、ledgerKey、n、settings、design、warmup、sides、cols、nFacSet、phi; 不含 key、builtAt、buildSec)之 JSON 之 sha256 前 16 字

/**
 * 側寫檔之格式版本
 *
 * @type {Number}
 */
let PROFILE_FORMAT = 1

/**
 * 側寫檔之檔名(位於帳本夾內)
 *
 * @type {String}
 */
let PROFILE_FILE = 'profile.json'

//PROFILE_MSG, 固定訊息(V19、V20: 不帶輸入值)
let PROFILE_MSG = {
    read: 'invalid profile.json: must be readable JSON (rebuild: node g_build.mjs --profile)',
    shape: 'invalid profile.json: must be a strategy profile of format 1 (rebuild: node g_build.mjs --profile)',
    stale: 'invalid profile.json: must be built for this ledger (meta.key and the number of strategies; rebuild: node g_build.mjs --profile)',
    key: 'invalid profile.json: must match its key (the content was changed; rebuild: node g_build.mjs --profile)',
}

//BODY_KEYS, 入 key 之欄(依此次序組 JSON)
let BODY_KEYS = ['format', 'ledgerKey', 'n', 'settings', 'design', 'warmup', 'sides', 'cols', 'nFacSet', 'phi']

/**
 * 側寫之內容之鍵(BODY_KEYS 依序組成之 JSON 之 sha256 前 16 字;寫出與讀入共用,單一定義)
 *
 * @param {Object} body 輸入側寫之內容(含 BODY_KEYS 各欄;其餘欄不計)
 * @returns {String} 回傳 16 字之十六進位字串
 * @example
 * let key = profileKeyOfBody(body)
 */
let profileKeyOfBody = (body) => {
    let o = {}
    for (let k of BODY_KEYS) {
        o[k] = body[k]
    }
    return crypto.createHash('sha256').update(JSON.stringify(o)).digest('hex').slice(0, 16)
}

//isObj, 一般物件(非陣列、非 null)
let isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

//colOf, 側寫檔之一欄轉為定型陣列: 須為長度 n 之陣列, 各值依 ok 判定(null 只在 nullOk 時收, 轉為 NaN); 不合回 null
let colOf = (a, n, Ctor, ok, nullOk = false) => {
    if (!Array.isArray(a) || a.length !== n) {
        return null
    }
    let out = new Ctor(n)
    for (let i = 0; i < n; i++) {
        let v = a[i]
        if (v === null && nullOk) {
            out[i] = NaN
            continue
        }
        if (typeof v !== 'number' || !ok(v)) {
            return null
        }
        out[i] = v
    }
    return out
}

let intIn = (lo, hi) => (v) => Number.isInteger(v) && v >= lo && v <= hi
//unit01, 0 ~ 1 之平均(位階之平均、決定係數之平均; 決定係數之浮點誤差可略超過 1, 容差 1e-9)
let unit01 = (v) => Number.isFinite(v) && v >= 0 && v <= 1 + 1e-9
let posFin = (v) => Number.isFinite(v) && v > 0

//BRAND, 由 normProfile 建出之側寫(評估器只收此類物件: L.profile)
let BRAND = new WeakSet()

/**
 * 側寫檔之內容之核對與正規化:形狀、與帳本之對應(ledgerKey、策略數)、各欄之值域、key 與內容相符;合格回凍結之側寫物件(評估器之 L.profile 只收此類物件)
 * 不合者拋固定訊息(invalid profile.json: must be …;不帶輸入值):形狀或值域不合 ⇒ shape、帳本不符 ⇒ stale、key 與內容不符 ⇒ key
 *
 * @param {Object} raw 輸入側寫檔之內容(JSON.parse 之結果)
 * @param {Object} want 輸入所屬之帳本 { n: 策略數, ledgerKey: 帳本鍵 meta.key }
 * @returns {Object} 回傳側寫物件 { key, ledgerKey, n, K(Array), nPhi(Array;各 K 之群號個數 = 2K), cols: { nIn, decile, tercile, tau14, tau7, tauR2, tpsl }, phi(Array<Int32Array>), facSet(Int32Array), nFacSet, settings, design, warmup, sides }
 * @example
 * let prof = normProfile(JSON.parse(text), { n: L.n, ledgerKey: L.meta.key })
 */
let normProfile = (raw, want) => {
    if (!isObj(raw) || raw.format !== PROFILE_FORMAT || typeof raw.key !== 'string' || !/^[0-9a-f]{16}$/.test(raw.key) || typeof raw.ledgerKey !== 'string' || !Number.isSafeInteger(raw.n) || raw.n < 0) {
        throw new Error(PROFILE_MSG.shape)
    }
    if (raw.ledgerKey !== want.ledgerKey || raw.n !== want.n) {
        throw new Error(PROFILE_MSG.stale)
    }
    let n = raw.n
    let c = raw.cols
    if (!isObj(c) || !Number.isSafeInteger(raw.nFacSet) || raw.nFacSet < 0 || !Array.isArray(raw.phi) || !isObj(raw.settings) || !isObj(raw.design) || !isObj(raw.warmup) || !isObj(raw.sides)) {
        throw new Error(PROFILE_MSG.shape)
    }
    let cols = {
        nIn: colOf(c.nIn, n, Int32Array, intIn(0, 2147483647)),
        decile: colOf(c.decile, n, Int8Array, intIn(0, 9)),
        tercile: colOf(c.tercile, n, Int8Array, intIn(-1, 2)),
        tau14: colOf(c.tau14, n, Float64Array, unit01, true),
        tau7: colOf(c.tau7, n, Float64Array, unit01, true),
        tauR2: colOf(c.tauR2, n, Float64Array, unit01, true),
        tpsl: colOf(c.tpsl, n, Float64Array, posFin, true),
    }
    let facSet = colOf(c.facSet, n, Int32Array, intIn(0, Math.max(0, raw.nFacSet - 1)))
    if (Object.values(cols).some((v) => v === null) || facSet === null || (n > 0 && raw.nFacSet < 1)) {
        throw new Error(PROFILE_MSG.shape)
    }
    let K = []
    let phi = []
    for (let p of raw.phi) {
        if (!isObj(p) || !Number.isSafeInteger(p.K) || p.K < 1 || K.includes(p.K)) {
            throw new Error(PROFILE_MSG.shape)
        }
        let lab = colOf(p.labels, n, Int32Array, intIn(-1, 2 * p.K - 1))
        if (lab === null) {
            throw new Error(PROFILE_MSG.shape)
        }
        K.push(p.K)
        phi.push(lab)
    }
    //key 與內容相符(內容被改過者拒收: 否則同一個 key 對應不同之側寫, 評估器之指紋與評估環境之鍵皆認不出)
    if (profileKeyOfBody(raw) !== raw.key) {
        throw new Error(PROFILE_MSG.key)
    }
    let out = Object.freeze({
        key: raw.key,
        ledgerKey: raw.ledgerKey,
        n,
        K: Object.freeze(K.slice()),
        nPhi: Object.freeze(K.map((k) => 2 * k)),
        cols: Object.freeze(cols),
        phi: Object.freeze(phi),
        facSet,
        nFacSet: raw.nFacSet,
        settings: raw.settings,
        design: raw.design,
        warmup: raw.warmup,
        sides: raw.sides,
    })
    BRAND.add(out)
    return out
}

/**
 * 是否為 normProfile 建出之側寫物件(評估器之 L.profile 之型別核對)
 *
 * @param {*} p 輸入物件
 * @returns {Boolean} 回傳是否為側寫物件
 * @example
 * isProfile(loadProfile(dir, L)) // => true(有側寫檔者)
 */
let isProfile = (p) => p !== null && typeof p === 'object' && BRAND.has(p)

/**
 * 讀帳本夾內之側寫檔(profile.json)並核對其屬於該帳本;無此檔回 null(評估器之行為與未加入本功能時相同)
 * 兩參數皆必給:dir 非非空字串、含 NUL 字元,或 L 非物件者拋 invalid dir: must be … / invalid L: must be a ledger object …(不當成無檔而回 null)
 * 讀不到或非 JSON、形狀不合、帳本不符(帳本已重建)、內容與 key 不符者拋固定訊息 invalid profile.json: must be …(不帶輸入值)
 * 回傳之物件掛到「最終交給 makeEvaluator 之帳本」之 L.profile:memberLedger 等衍生之帳本不帶 L.profile(須於衍生之後才掛;依其 srcIdx 取全庫之值);帳本鍵之核對只在本函數,makeEvaluator 只核對策略數
 *
 * @param {String} dir 輸入帳本夾
 * @param {Object} L 輸入該夾之帳本(loadLedger 之回傳;讀 L.n 與 L.meta.key)
 * @returns {Object|null} 回傳側寫物件(見 normProfile)或 null
 * @example
 * let prof = loadProfile(st.eval.ledgerDir, Lfull)
 */
let loadProfile = (dir, L) => {
    if (typeof dir !== 'string' || dir === '') {
        throw new Error('invalid dir: must be a non-empty string')
    }
    if (dir.includes('\0')) {
        throw new Error('invalid dir: must be a path without a NUL character')
    }
    if (!isObj(L)) {
        throw new Error('invalid L: must be a ledger object (see loadLedger)')
    }
    let fp = path.join(dir, PROFILE_FILE)
    if (!fs.existsSync(fp)) {
        return null
    }
    let raw
    try {
        raw = JSON.parse(fs.readFileSync(fp, 'utf8'))
    }
    catch (err) {
        throw new Error(PROFILE_MSG.read)
    }
    return normProfile(raw, { n: L.n, ledgerKey: L.meta && L.meta.key })
}

/**
 * 帳本夾內之側寫檔之 key(評估器之指紋與評估環境之鍵用;不核對內容 —— 核對由評估時之 loadProfile 為之);無此檔回 null
 * 有檔而讀不到或非 JSON 者拋 invalid profile.json: must be readable JSON …;key 欄非字串者回 'invalid'(使指紋改變;評估時另被拒)
 *
 * @param {String} dir 輸入帳本夾
 * @returns {String|null} 回傳 key 或 null
 * @example
 * profileKeyOf(st.eval.ledgerDir) // => '0123456789abcdef' 或 null
 */
let profileKeyOf = (dir) => {
    let fp = path.join(dir, PROFILE_FILE)
    if (!fs.existsSync(fp)) {
        return null
    }
    let raw
    try {
        raw = JSON.parse(fs.readFileSync(fp, 'utf8'))
    }
    catch (err) {
        throw new Error(PROFILE_MSG.read)
    }
    return isObj(raw) && typeof raw.key === 'string' ? raw.key : 'invalid'
}

export { PROFILE_FORMAT, PROFILE_FILE, PROFILE_MSG, profileKeyOfBody, normProfile, isProfile, loadProfile, profileKeyOf }
