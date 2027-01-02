import os from 'os'
import path from 'path'
import fsGetAbsPath from 'wsemi/src/fsGetAbsPath.mjs'
import fsReadJson from 'wsemi/src/fsReadJson.mjs'
import istime from 'wsemi/src/istime.mjs'
import getErrorMessage from 'wsemi/src/getErrorMessage.mjs'
import { rsiNumOf, RSI_NUM_KINDS } from './arsi/rsiNums.mjs'
import { agentsCheck, isPlain } from './arsi/inputs.mjs'
import { writeTextReq, readJson } from './arsi/files.mjs'
import { evalScoreOf, FREQ_BANDS_ORDER_CODE } from './eval/cfgNum.mjs'
import { settingsKeysCheck } from './cfgKeys.mjs'


//專案根(唯一之路徑錨點)與設定載入; 設定內之相對路徑以專案根解析(backtest 之三個路徑欄與 dispatch 之 envFile、skillsRoot 例外: 以行程之工作目錄解析)
//  專案根 = 環境變數 ARSI_ROOT(專案之進入檔於載入本套件之前, 設為進入檔自身所在之資料夾; 由其起跑之子行程繼承);
//    未設時取行程之工作目錄(於專案根執行測試或工具時)
//  不以本檔之位置推導: 套件安裝後本檔位於 node_modules/<套件>/src, 以其推導會把設定與輸出指到套件夾內
/**
 * 專案根之絕對路徑(取環境變數 ARSI_ROOT, 未設時取行程工作目錄), 為設定與輸出路徑之唯一錨點
 *
 * @type {String}
 */
let FD_ROOT = path.resolve(process.env.ARSI_ROOT || process.cwd())

//P, 專案根下之絕對路徑(已為絕對路徑者原樣)
/**
 * 組出專案根下之絕對路徑(已為絕對路徑之片段則原樣採用)
 *
 * @param {...String} a 輸入路徑片段
 * @returns {String} 回傳絕對路徑字串
 * @example
 * let fp = P('settings.json')
 */
let P = (...a) => path.resolve(FD_ROOT, ...a)

//tms, 無時區之本地時間字串(如 2022-07-01T00:00:00)轉毫秒: 兩端皆以同一假想時區解析, 只用於相減求 K 棒位移(所用之時區須無日光節約)
/**
 * 無時區之本地時間字串轉毫秒(以同一假想時區 Z 解析)
 *
 * @param {String} s 輸入無時區時間字串, 如 2022-07-01T00:00:00
 * @returns {Number} 回傳毫秒數
 * @example
 * let ms = tms('2022-07-01T00:00:00')
 */
let tms = (s) => Date.parse(`${s}Z`)

//isoOf, 毫秒轉回無時區之本地時間字串
/**
 * 毫秒轉回無時區之本地時間字串(與 tms 互逆)
 *
 * @param {Number} ms 輸入毫秒數
 * @returns {String} 回傳無時區時間字串, 如 2022-07-01T00:00:00
 * @example
 * let s = isoOf(tms('2022-07-01T00:00:00'))
 */
let isoOf = (ms) => new Date(ms).toISOString().slice(0, 19)

//getSettings, 讀專案根之 settings.json; 路徑欄(eval.ledgerDir、rsi.root、records.*)轉為絕對路徑
//  dispatch.skillsRoot 未給時取使用者家目錄下之 .claude/skills(派工套件 w-dispatch-ai 之所在; 見 arsi/dispatchers.mjs)
/**
 * 讀取專案根之 settings.json, 並把路徑欄(eval.ledgerDir、rsi.root、records.*)轉為絕對路徑
 * dispatch.skillsRoot 未給時取使用者家目錄下之 .claude/skills; 回傳物件另帶 FD_ROOT 欄
 * 必給之節(eval、rsi、records、dispatch)非一般物件、或路徑欄(eval.ledgerDir、rsi.root、records.*)非字串或空字串者拋 invalid settings.<節或欄>: must be …(固定訊息, 不帶輸入值)
 * 各節及其下各層有不認得之鍵者拋 invalid settings.<節>: must only have keys …(列認得之鍵名, 末尾另指出第一個不認得之鍵〔限 32 字元以內之識別字〕, 不列其值; 最外層、agents、rsi.budget 不檢查; 見 cfgKeys.mjs)
 *
 * @returns {Object} 回傳設定物件
 * @example
 * let st = getSettings()
 */
let getSettings = () => {
    let r = fsReadJson(P('settings.json'))
    if (r.error) {
        throw r.error
    }
    let st = r.success
    //必給之節與路徑欄(跨套件規格 §5.1、S4; R-EV-54): 缺節、非一般物件、路徑欄非字串或空字串 ⇒ 拋固定訊息 invalid settings.<節>: must be …(不帶輸入值)
    //  原: 缺節為原生 TypeError(Cannot read properties of undefined)、路徑欄為空字串者靜默取專案根(P('') 即專案根)而把帳本、狀態根等指到專案根本身
    let sect = (o, where) => {
        if (o === null || typeof o !== 'object' || Array.isArray(o)) {
            throw new Error(`invalid ${where}: must be an object`)
        }
        return o
    }
    let relReq = (v, where) => {
        if (typeof v !== 'string' || v === '') {
            throw new Error(`invalid ${where}: must be a non-empty string`)
        }
        return P(v)
    }
    sect(st, 'settings')
    sect(st.eval, 'settings.eval')
    sect(st.rsi, 'settings.rsi')
    sect(st.records, 'settings.records')
    sect(st.dispatch, 'settings.dispatch')
    st.eval.ledgerDir = relReq(st.eval.ledgerDir, 'settings.eval.ledgerDir')
    st.rsi.root = relReq(st.rsi.root, 'settings.rsi.root')
    for (let k of Object.keys(st.records)) {
        st.records[k] = relReq(st.records[k], `settings.records.${/^\w{1,40}$/.test(k) ? k : '<key>'}`)
    }
    if (!st.dispatch.skillsRoot) {
        st.dispatch.skillsRoot = path.join(os.homedir(), '.claude', 'skills')
    }
    //派工之根與各角色之設定(R-EV-54): skillsRoot 給了而非字串、agents 給了而不是一般物件或其角色之 kind、fallback 不合 ⇒ 拋固定訊息(原: 其後於派工器內為原生 TypeError 或靜默走 opencode 分支)
    if (typeof st.dispatch.skillsRoot !== 'string') {
        throw new Error('invalid settings.dispatch.skillsRoot: must be a non-empty string')
    }
    if (st.agents !== undefined && st.agents !== null) {
        agentsCheck(st.agents, 'settings.agents')
    }
    //判讀之門檻之順序(settings.score.freqBands 之 b1 ≤ b2; R-EV-57 ③): 單一來源在評估器之 evalScoreOf(順序顛倒者拋固定訊息、不帶輸入值, 錯誤帶 code = FREQ_BANDS_ORDER_CODE; API 直呼 scoreOf / makeProject 者亦經它)
    //  讀設定處只攔這一種 —— 不評估之入口(g_build、tools 等)凡讀 settings.json 者亦拒(先於任何寫入); 他種之無效(非陣列、非非負數等)不在此處理(留待組裝時之預檢: invalid score.…, 訊息與離開碼不變)
    try {
        evalScoreOf(st.score, 'score')
    }
    catch (err) {
        if (err && err.code === FREQ_BANDS_ORDER_CODE) {
            throw err
        }
    }
    //各節之鍵名(規則 R-EV-65): 不認得之鍵(多為拼錯)⇒ 拒絕; 置於上列各檢查之後(既有之訊息先出)
    settingsKeysCheck(st, 'settings.')
    st.FD_ROOT = FD_ROOT
    return st
}

//absSettingsOf, 設定物件內之路徑欄以呼叫當下之工作目錄定案(規則 R-PKG-18): 供收設定物件之工廠(makeProject、makeTexts、makeVerify、buildPickStore)於建立當下取用; getSettings 之回傳只有 backtest 之三欄可能為相對(其餘已依專案根轉為絕對)
//  dispatch.skillsRoot、dispatch.envFile 由派工器(makeDispatch、checkQuota、makeErrText)於其建立當下定案, 不在此列
/**
 * 設定物件內之相對路徑(eval.ledgerDir、rsi.root、records.*、backtest 之 privateRoot、ledgerDir、resultDir)以呼叫當下之工作目錄轉為絕對路徑
 *
 * 不改動傳入之物件:有相對路徑者回傳淺複本(只換掉路徑欄),各路徑皆已為絕對者回傳原物件;節不是一般物件、欄不是字串或為空字串者原樣保留,由使用處檢查。
 *
 * @param {Object} st 輸入設定物件
 * @returns {Object} 回傳路徑皆為絕對之設定物件
 * @example
 * let st = absSettingsOf({ eval: { ledgerDir: 'data/ledger' }, rsi: { root: 'rsi' }, records: {} })
 * console.log(path.isAbsolute(st.rsi.root))
 * // => true
 */
let absSettingsOf = (st) => {
    if (!isPlain(st)) {
        return st
    }
    let r = st
    let keysOf = { eval: ['ledgerDir'], rsi: ['root'], records: isPlain(st.records) ? Object.keys(st.records) : [], backtest: ['privateRoot', 'ledgerDir', 'resultDir'] }
    for (let [sec, keys] of Object.entries(keysOf)) {
        let o = st[sec]
        if (!isPlain(o)) {
            continue
        }
        let ks = keys.filter((k) => fsGetAbsPath(o[k]) !== o[k])
        if (ks.length) {
            r = { ...r, [sec]: { ...o, ...Object.fromEntries(ks.map((k) => [k, fsGetAbsPath(o[k])])) } }
        }
    }
    return r
}

//argOf, 命令列 --key value(數值自動轉型; 只有旗標無值時回 true)
/**
 * 讀取命令列 --key value 參數; 值符合數字格式者自動轉為數值, 只有旗標無值時回傳 true
 *
 * @param {String} key 輸入參數名稱(不含 --)
 * @param {*} [def=undefined] 輸入未給該參數時之預設回傳值,預設undefined
 * @returns {*} 回傳參數值(Number、String 或 true), 未給則回傳 def
 * @example
 * let root = argOf('root', null)
 */
let argOf = (key, def = undefined) => {
    let i = process.argv.indexOf(`--${key}`)
    if (i < 0) {
        return def
    }
    let v = process.argv[i + 1]
    if (v === undefined || v.startsWith('--')) {
        return true
    }
    return /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v
}

//argStrOf, 命令列 --key value 之原字串(不轉型; id 類參數用 —— 全數字之 id 前綴經 argOf 會被轉成數值)
/**
 * 讀取命令列 --key value 參數之原字串(不做數值轉型);只有旗標無值時回傳 true
 *
 * @param {String} key 輸入參數名稱(不含 --)
 * @param {*} [def=undefined] 輸入未給該參數時之預設回傳值,預設undefined
 * @returns {*} 回傳參數之原字串或 true,未給則回傳 def
 * @example
 * let only = argStrOf('only', null)
 */
let argStrOf = (key, def = undefined) => {
    let i = process.argv.indexOf(`--${key}`)
    if (i < 0) {
        return def
    }
    let v = process.argv[i + 1]
    if (v === undefined || v.startsWith('--')) {
        return true
    }
    return v
}

//argNumOf, 命令列 --key value 之數值(經 cliGuard / cliMsgOf 檢查合格後取; 數字字串轉為數值 —— 檢測之值即使用之值, K4): 未給回 def; 值不合種類(未經檢查而直接呼叫者)亦回 def(不當 0、不回 NaN)
/**
 * 讀取命令列 --key value 之數值: 以 rsiNumOf 轉換(數字或去頭尾空白之十進位數字字串), 須合種類(RSI_NUM_KINDS); 未給或不合者回傳 def
 *
 * @param {String} key 輸入參數名稱(不含 --)
 * @param {String} kind 輸入種類(RSI_NUM_KINDS 之鍵)
 * @param {*} [def=null] 輸入未給或不合時之回傳值,預設null
 * @returns {Number|*} 回傳轉換後之數值, 或 def
 * @example
 * let k = argNumOf('k', 'posInt', 10)
 */
let argNumOf = (key, kind, def = null) => {
    let v = argStrOf(key, undefined)
    if (typeof v !== 'string') {
        return def
    }
    let x = rsiNumOf(v, kind)
    return x === null ? def : x
}

//CLI_FLAGS, 各進入檔(src/cli/*.mjs)認得之全部旗標(單一定義): 進入檔名 → { 旗標名(不含 --): 值之格式說明; 布林旗標為 null }
//  各進入檔以 eqFlagMsgOf(CLI_FLAGS.<名>) 拒收帶等號之寫法; 新增旗標須同時加於此表(unit-cliEqFlags 以原始碼之盤點核對: 進入檔讀取之旗標 = 本表之鍵)
//  帶值之旗標之格式說明只用於訊息(程式常數, 不是輸入值)
let CLI_FLAGS = {
    eval: {
        'pick': '<module.mjs>',
        'mode': '<quick|full>',
        'period': '<backtest|train|postfit>',
        'out': '<result.json>',
        'null': '<N>',
        'phases': '<days,days,…>',
        'ref': '<module.mjs>[,<module.mjs>…]',
        'ext-test': '<file.mjs>',
        'ext-only': '<name>[,<name>…]',
        'seed': '<N>',
        'tie-salt': '<N>',
        'member': '<salt>:<half>',
        'subset': '<rule>',
        'no-log': null,
    },
    backtest: { 'pick': '<module.mjs>', 'name': '<result-name>', 'dir': '<result-dir>', 'seed': '<N>', 'match-sides': '<0|1>', 'show': null },
    build: { limit: '<N>', train: null, profile: null },
    rsi: {
        'mode': '<status|init|dry|round|board|validate|reverify|extfill|fill|frontier|annotate|dirtype|add>',
        'nodes': '<N>',
        'arms': '<N>',
        'parallel': '<K>',
        'workers': '<K>',
        'rounds': '<M>',
        'dream-only': null,
        'file': '<file>',
        'force': null,
        'why': '<text>',
        'keep-flags': null,
        'only': '<id-prefix>[,<id-prefix>…]',
        'ext': '<name>[,<name>…]',
        'null': '<N>',
        'par': '<N>',
        'no-postfit': null,
        'no-member': null,
        'dry': null,
        'claim': '<claim-key>',
        'close': '<arm>[+<arm>…]',
        'rearm': '<arm>[+<arm>…]',
        'to': '<arm>[+<arm>…]',
        'base': '<node-id>',
        'round': '<N>',
    },
    toolbox: {},
    launch: {},
}

//eqFlagMsgOf, 命令列只認 --key value(空白分隔): argOf 不識 --key=value(視為旗標未給), 被靜默忽略者會使結果與使用者之意圖不同(例: --period=postfit 退回回測期、被記為正本之評估) ⇒ 各進入檔一律拒收(排程第 590 項)
/**
 * 命令列旗標之等號寫法(--key=value)之檢查: 凡以 -- 起首且含 = 之引數(依 argOf 之解析, 以 -- 起首者必為旗標、不是某旗標之值)皆不合;
 * 回傳固定之訊息(不帶輸入值: 旗標名只在其為 flags 所列者〔程式常數〕才寫出, 其餘寫通稱); 皆合格回傳 null
 *
 * @param {Object} flags 輸入本進入檔認得之旗標: { 旗標名(不含 --): 值之格式說明(如 '<N>'), 布林旗標者為 null }
 * @param {Array<String>} [argv=process.argv.slice(2)] 輸入命令列引數,預設 process.argv.slice(2)
 * @param {Array<String>} [first=[]] 輸入優先檢查之旗標名(多個旗標帶等號時,依此次序先報者;其餘依命令列之次序),預設[]
 * @returns {String|null} 回傳拒收之訊息(單行)或 null
 * @example
 * eqFlagMsgOf({ pick: '<module.mjs>', 'no-log': null }, ['--pick=a.mjs'])
 * // => 'invalid --pick: must be written as --pick <module.mjs> (a space, not =)'
 */
let eqFlagMsgOf = (flags, argv = process.argv.slice(2), first = []) => {
    let eqs = argv.filter((a) => typeof a === 'string' && a.startsWith('--') && a.includes('='))
    if (eqs.length === 0) {
        return null
    }
    let nameOf = (a) => a.slice(2, a.indexOf('='))
    let known = (nm) => Object.prototype.hasOwnProperty.call(flags, nm)
    let pickEq = null
    for (let nm of first) {
        pickEq = eqs.find((a) => nameOf(a) === nm) || null
        if (pickEq !== null) {
            break
        }
    }
    let a = pickEq !== null ? pickEq : eqs[0]
    let nm = nameOf(a)
    if (!known(nm)) {
        return 'invalid option: must be written as --<key> <value> (a space, not =; a flag without a value is written alone)'
    }
    return flags[nm] === null ? `invalid --${nm}: must be written as --${nm} alone (a flag without a value, not =)` : `invalid --${nm}: must be written as --${nm} ${flags[nm]} (a space, not =)`
}

//CLI_ENUMS, 帶值旗標之值為列舉者之集合(單一定義; 進入檔名 → 旗標名 → 允許之值〔字串〕): 值不在集合內(含無值)⇒ 拒收(排程第 547、590 項: 原靜默退回預設或落入他分支)
//  與 CLI_FLAGS 之格式說明相同(unit-cliStrictFlags 核對); rsi 之 mode 與 src/cli/rsi.mjs 之 `mode === '…'` 逐一相同(同測試核對)
let CLI_ENUMS = {
    eval: { mode: ['quick', 'full'], period: ['backtest', 'train', 'postfit'] },
    backtest: { 'match-sides': ['0', '1'] },
    rsi: { mode: ['status', 'init', 'dry', 'round', 'board', 'validate', 'reverify', 'extfill', 'fill', 'frontier', 'annotate', 'dirtype', 'add'] },
}

//CLI_VALUES, 帶值旗標之「值」之種類(單一定義; 進入檔名或工具名 → 旗標名 → 種類; 排程第 607 項、R-EV-54): 值給了而無效 ⇒ 拒收(同 cliMsgOf 之檢查點、離開碼 2、固定訊息 `invalid --<旗標>: must be <描述>`、不帶輸入值)
//  數字之種類 = RSI_NUM_KINDS 之鍵(rsiNumOf: 數字字串〔去頭尾空白之十進位寫法〕轉為數值, 其後一律用轉換值 —— 讀取處以 argNumOf; K4、K7); 'time' = 時間字串(T2: YYYY-MM-DDTHH:mm:ss, 可帶 .SSS、可帶 Z 或 ±hh:mm; timeMsOf)
//  分類: 規模旗標(--nodes、--arms、--parallel、--workers、--rounds、--par)給了而無效即拒收(與 --null、--limit 一致; 原: 靜默退回設定之值); 計時值(waitEvent 之 --timeout-min、--poll-sec)依 §3.7(原: 無效 ⇒ NaN ⇒ 永不結束);
//  其餘(--k、--max、--since、--round)為輸入之值(原: 靜默用預設或視為未給)
//  eval 與 backtest 之數值旗標(--null、--phases、--seed、--tie-salt)不在本表: 評估器之進入檔另有固定訊息(`invalid --seed: must be an integer` 等; 1.0.48 起 --seed、--tie-salt 不合者亦拒收)
let CLI_VALUES = {
    rsi: { nodes: 'posInt', arms: 'posInt', parallel: 'posInt', workers: 'posInt', rounds: 'posInt', par: 'posInt', round: 'posInt' },
    rankCompare: { k: 'posInt' },
    quota: { max: 'num' },
    waitEvent: { 'timeout-min': 'timerMin', 'poll-sec': 'timerSec', 'since': 'time' },
    //--selectable: 布林(B2 之字串寫法; K5: 0、1 與其他字串皆非布林 ⇒ 原: `--selectable 0` 取 true、`abc` 取 true)
    armDecide: { selectable: { enum: ['true', 'false'] } },
    //--form: 成品之形式之補記(規則 R-REC-53; none = 清除)
    formSet: { form: { enum: ['mechanism', 'clue', 'none'] } },
}

//timeMsOf, 時間字串(T2)之毫秒數: 原字串(不去空白)須為 YYYY-MM-DDTHH:mm:ss(可帶 .SSS、可帶 Z 或 ±hh:mm)且為真實存在之時刻; 無效回 null(單一定義: cliMsgOf 之檢查與 tools/waitEvent.mjs 之取值共用)
/**
 * 時間字串(T2: YYYY-MM-DDTHH:mm:ss, 可帶 .SSS、可帶 Z 或 ±hh:mm)轉毫秒; 非字串、其他寫法(空格分隔、尾空白、日期不存在)回傳 null
 *
 * @param {*} v 輸入時間字串
 * @returns {Number|null} 回傳毫秒數或 null
 * @example
 * timeMsOf('2026-11-23T10:00:00Z') // => 1795428000000
 */
//  年月日時分秒是否真實存在以 wsemi 之 istime 核對(前 19 字): V8 之 Date.parse 會把 2026-02-30 滾成 3 月 2 日、T24:00:00 接受 ⇒ 不能只靠 Date.parse
let timeMsOf = (v) => {
    if (!(typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})?$/.test(v) && istime(v.slice(0, 19)))) {
        return null
    }
    //帶時差者之時差須為 00:00 ~ 23:59(以下之 Date.parse 對 +99:99 之類回 NaN, 一併擋)
    let ms = Date.parse(v)
    return Number.isFinite(ms) ? ms : null
}

//CLI_VALUE_DESC, 'time' 之描述(其餘數字種類之描述取 RSI_NUM_KINDS)
let CLI_TIME_DESC = 'a time string YYYY-MM-DDTHH:mm:ss (optionally with .SSS and Z or ±hh:mm)'

//valueMsgOf, 帶值旗標之值之檢查(CLI_VALUES): 合格回 null
let valueMsgOf = (nm, kind, v) => {
    if (kind !== null && typeof kind === 'object') {
        //列舉(布林之 'true' / 'false' 等; B2: 去頭尾空白後比對, 讀取處同; 大小寫須相符)
        return kind.enum.includes(v.trim()) ? null : `invalid --${nm}: must be one of ${kind.enum.join(', ')}`
    }
    if (kind === 'time') {
        return timeMsOf(v) === null ? `invalid --${nm}: must be ${CLI_TIME_DESC}` : null
    }
    return rsiNumOf(v, kind) === null ? `invalid --${nm}: must be ${RSI_NUM_KINDS[kind][0]}` : null
}

//posMsgOf, 位置引數之值之檢查(TOOL_FLAGS.<工具>.pos: 依位置之次序, 不限個數者以最後一項涵蓋其後各個): 合格回 null
//  { name, kind: 'posInt' } = 正整數(輪次); { name, kind: 'idList' } = 逗號分隔之節點 id 前綴(各為 1 ~ 64 個英數、底線、連字號); { name, enum: [...] } = 列舉
let posMsgOf = (entry, idx, token) => {
    let spec = Object.prototype.hasOwnProperty.call(TOOL_FLAGS, entry) ? TOOL_FLAGS[entry].pos : null
    if (!Array.isArray(spec) || spec.length === 0) {
        return null
    }
    let s = spec[Math.min(idx, spec.length - 1)]
    if (s.enum) {
        return s.enum.includes(token) ? null : `invalid ${s.name}: must be one of ${s.enum.join(', ')}`
    }
    if (s.kind === 'posInt') {
        return rsiNumOf(token, 'posInt') === null ? `invalid ${s.name}: must be ${RSI_NUM_KINDS.posInt[0]}` : null
    }
    if (s.kind === 'idList') {
        return token.split(',').every((x) => /^[A-Za-z0-9_-]{1,64}$/.test(x)) ? null : `invalid ${s.name}: must be a comma-separated list of node id prefixes`
    }
    return null
}

//CLI_OWN, 旗標之無值或重複由進入檔自己之解析處理(其訊息沿用既有之固定訊息, 且於本檢查之後): 進入檔名 → { noValue: [旗標名], dup: [旗標名] }
//  eval: --null 之值(含無值)不合 ⇒ invalid --null: must be a non-negative integer; --member、--subset 之無值、重複與格式不合 ⇒ 各自之固定訊息(1.0.42 起)
//  rsi: --file 於只做夢輪次(--dream-only)之無值 ⇒ invalid --file: must be the path of a readable, non-empty UTF-8 text file
let CLI_OWN = {
    eval: { noValue: ['null', 'member', 'subset'], dup: ['member', 'subset'] },
    rsi: { noValue: ['file'], dup: [] },
}

//CLI_MODE_FLAGS, 進入檔之「模式 × 旗標」(單一定義; 排程第 595 項之接續: 原 `--mode status --rounds 3`、`--mode validate --only <id>`、`--mode reverify --null 4`、`--mode frontier --base X`〔無 --close / --rearm〕等不屬該模式之旗標被靜默忽略):
//  進入檔名 → { 模式名: [該模式讀取之旗標(不含 mode 本身)] }; 命令列給了不屬所選模式之旗標 ⇒ 拒收(同一檢查點、離開碼 2、固定訊息、不帶輸入值)
//  模式名 = CLI_ENUMS.rsi.mode 之集合(unit-cliModeFlags 核對); 各模式所列之旗標 = src/cli/rsi.mjs 該模式區塊內讀取者(同測試以原始碼盤點核對); 每個 CLI_FLAGS.rsi 之旗標至少屬一個模式
let CLI_MODE_FLAGS = {
    rsi: {
        status: [],
        init: [],
        board: [],
        dry: ['nodes', 'arms', 'parallel', 'workers', 'rounds'],
        round: ['nodes', 'arms', 'parallel', 'workers', 'rounds', 'dream-only', 'file', 'force'],
        validate: ['force'],
        reverify: ['why', 'keep-flags', 'only'],
        extfill: ['ext', 'only', 'force', 'null'],
        fill: ['dry', 'only', 'force', 'no-postfit', 'ext', 'null', 'par', 'no-member'],
        frontier: ['close', 'rearm', 'to', 'why', 'base', 'claim'],
        annotate: ['round', 'file'],
        dirtype: ['round', 'file'],
        //加派(2026-12-11; R4): --file <請求.json>(必給)、--round N(省略 = 末輪)
        add: ['round', 'file'],
    },
}

//CLI_MODE_OWN, 模式相容由進入檔自己檢查(其訊息沿用既有之固定訊息; 取決於他旗標〔--file 於 round 須帶 --dream-only〕): 不入本表之通用檢查
let CLI_MODE_OWN = {
    rsi: ['file'],
}

//CLI_MODE_NEEDS, 模式內旗標之相依: 進入檔名 → 模式 → { 旗標: [至少須同時給其一之旗標] }; 不合 ⇒ 拒收(同上)
//  frontier: 列出前緣不帶任何寫出之旗標; --to 只隨 --rearm(改掛); --base、--why、--claim 只隨 --close 或 --rearm(原: 單獨給之 --base、--to、--why、--claim 被靜默忽略;
//    排程第 481 項之核實: --base 原只隨 --rearm、與 --close 並用被拒收 ⇒ 結案無從以起點指明, 同臂之提案不論起點全部結案; 今 --close 亦收 --base,與 --rearm 對稱);
//    --close 須隨 --why(排程第 614 項 ③ X3: 結案須記理由; 原 --close 缺 --why 不拒、理由記為空字串 —— 與 --rearm 之「--why 必給」對稱; 訊息 invalid --close: must be used with --why)
let CLI_MODE_NEEDS = {
    rsi: {
        frontier: { to: ['rearm'], base: ['close', 'rearm'], why: ['close', 'rearm'], claim: ['close', 'rearm'], close: ['why'] },
    },
}

//TOOL_FLAGS, 工具(src/tools/*.mjs)認得之旗標(單一定義; 每工具一張表; 排程第 595 項之接續): 工具名 → { flags: { 旗標名(不含 --): 值之格式說明; 布林旗標為 null }, positional: 位置引數之個數上限(Infinity = 不限), own?: [旗標名] }
//  與 CLI_FLAGS 同一組規則(cliMsgOf / cliGuard): 等號寫法、未列之旗標、單值旗標重複、帶值旗標無值、多餘之值與位置引數一律於工具之開頭(讀設定、組裝專案與任何寫入之前)拒收(離開碼 2、固定訊息、不帶輸入值)
//  own = 該旗標之無值由工具自己之解析處理(沿用既有之固定訊息; 同 CLI_OWN.noValue)
//  pos = 位置引數之值之種類(依位置之次序; R-EV-54; 原: 值不驗 —— `roundDigest r003` 靜默改為最近一輪、`dreamProfile abc` 讀不到檔、`scanCheck zzz` 無節點而印「與節點文件不同者 0 份」、`smokeDispatch abc` 派一個不存在之角色): { name(訊息用), kind: 'posInt' | 'idList' } 或 { name, enum: [值] }
//  帶值旗標之值之種類見 CLI_VALUES
//  新增旗標須同時加於本表(unit-toolFlags 以原始碼之盤點核對: 工具讀取之旗標 = 本表之鍵)
let TOOL_FLAGS = {
    archiveDocs: { flags: {}, positional: 0 },
    armDecide: {
        flags: {
            'id': '<proposal-id>',
            'accept': null,
            'reject': null,
            'why': '<text>',
            'why-file': '<file>',
            'name': '<name>',
            'layer': '<layer>',
            'arm-id': '<arm-id>',
            'title': '<text>',
            'title-file': '<file>',
            'desc': '<text>',
            'desc-file': '<file>',
            'selectable': '<true|false>',
            'no-grid': null,
        },
        positional: 0,
    },
    armInactive: { flags: { node: '<id-prefix>', arms: '<arm>[,<arm>…]|none', why: '<text>', offdef: '<arm>[,<arm>…]' }, positional: 0 },
    briefPreview: { flags: { out: '<dir>' }, positional: 0 },
    buildCatalog: { flags: { out: '<file>' }, positional: 0 },
    dreamProfile: { flags: {}, positional: 1, pos: [{ name: 'round', kind: 'posInt' }] },
    exposure: { flags: { node: '<id-prefix>', why: '<text>', undo: null }, positional: 0 },
    fakeRound: { flags: { two: null, redream: null }, positional: 0 },
    formSet: { flags: { node: '<id-prefix>', form: '<mechanism|clue|none>', why: '<text>' }, positional: 0 },
    improveTrend: { flags: { json: null }, positional: 0 },
    initProject: { flags: { 'root': '<dir>', 'bar-hours': '<h>', 'dry': null, 'force': null }, positional: 0, own: ['bar-hours'] },
    libCheck: { flags: { 'json': null, 'dir-hi': '<0 ~ 1>', 'dir-lo': '<0 ~ 1>' }, positional: 0, own: ['dir-hi', 'dir-lo'] },
    nodeAudit: { flags: { nodes: null, shape: null }, positional: 0 },
    pickStore: { flags: {}, positional: 0 },
    quota: { flags: { max: '<N>', all: null, probe: null }, positional: 0 },
    rankCompare: { flags: { k: '<N>' }, positional: 0 },
    replayCheck: { flags: {}, positional: Infinity },
    roundDigest: { flags: { out: null }, positional: 1, pos: [{ name: 'round', kind: 'posInt' }] },
    scanCheck: { flags: {}, positional: 1, pos: [{ name: 'node', kind: 'idList' }] },
    searchMap: { flags: { quiet: null }, positional: 0 },
    smokeDispatch: { flags: {}, positional: 1, pos: [{ name: 'target', enum: ['node', 'dream', 'both', 'deny'] }] },
    timeFamily: { flags: { json: null }, positional: Infinity },
    waitEvent: { flags: { 'timeout-min': '<N>', 'since': '<ISO-time>', 'poll-sec': '<N>' }, positional: 0 },
}

//cliMsgOf, 命令列之嚴格檢查(排程第 547、590 項): 一律只認 --key value(空白分隔)與列表內之旗標; 其餘 ⇒ 回固定之單行訊息(不帶輸入值; 旗標名只在其為表所列者〔程式常數〕才寫出), 皆合格回 null;
//  檢查之次序: ① 帶等號之 --key=value(eqFlagMsgOf) ② 自左至右掃描: 未列之旗標(含拼錯、--period:postfit 之冒號寫法、單獨之 --)、單值旗標重複、帶值旗標無值、列舉旗標之值不在集合、
//  多餘之值(布林旗標之後接非旗標之值、帶值旗標之值之後再接一個值,如 --phases 0 3)、多餘之位置引數; 帶值旗標之值為空字串或只有空白者視同無值(own 所列者除外)
//  原: argOf 不識以上各種寫法而視為旗標未給或只取第一個 —— 靜默退回預設或誤跑(--perod、--mode ful、--phases 0 3、--ref a.mjs b.mjs、重複之 --pick)
//  ③ 結構之錯皆合格後, 另查「值之種類」(排程第 607 項; R-EV-54): 帶值旗標之值屬 CLI_VALUES 者(規模旗標、--k、--max、waitEvent 之三個旗標、--selectable)、位置引數屬 TOOL_FLAGS.<工具>.pos 者(輪次、節點 id 前綴、smokeDispatch 之目標)給了而無效 ⇒ 回 `invalid --<旗標>: must be …` / `invalid <名>: must be …`
//    (結構之錯優先: 模式 × 旗標、重複等先於值之種類; 多個值皆無效者報命令列次序之第一個)
/**
 * 命令列之嚴格檢查: 帶等號之寫法、未列之旗標、單值旗標重複、帶值旗標無值、列舉旗標之值不在集合內、多餘之值或位置引數、模式 × 旗標、帶值旗標或位置引數之值之種類(CLI_VALUES、TOOL_FLAGS.pos)不合者皆回固定之訊息(不帶輸入值); 全部合格回傳 null
 *
 * @param {String} entry 輸入進入檔名(CLI_FLAGS 之鍵: eval、backtest、build、rsi、toolbox、launch)或工具名(TOOL_FLAGS 之鍵: src/tools/ 內之各工具; 其旗標與位置引數之個數取自該表)
 * @param {Array<String>} [argv=process.argv.slice(2)] 輸入命令列引數,預設 process.argv.slice(2)
 * @param {Object} [opt={}] 輸入選項
 * @param {Array<String>} [opt.first=[]] 輸入帶等號時優先報告之旗標名(同 eqFlagMsgOf 之 first),預設[]
 * @param {Integer} [opt.positional] 輸入允許之位置引數個數(不屬任何旗標之值者;如 g_launch.mjs 之日誌名為 1; 工具未給時取 TOOL_FLAGS 之 positional),進入檔預設0
 * @returns {String|null} 回傳拒收之訊息(單行)或 null
 * @example
 * cliMsgOf('eval', ['--pick', 'a.mjs', '--mode', 'ful'])
 * // => 'invalid --mode: must be one of quick, full'
 */
let cliMsgOf = (entry, argv = process.argv.slice(2), opt = {}) => {
    //命令列進入檔(CLI_FLAGS)或工具(TOOL_FLAGS; 每工具一張表)
    let isTool = !Object.prototype.hasOwnProperty.call(CLI_FLAGS, entry) && Object.prototype.hasOwnProperty.call(TOOL_FLAGS, entry)
    let flags = isTool ? TOOL_FLAGS[entry].flags : CLI_FLAGS[entry]
    let first = opt && Array.isArray(opt.first) ? opt.first : []
    let nPos = opt && Number.isInteger(opt.positional) ? opt.positional : (isTool ? TOOL_FLAGS[entry].positional : 0)
    let eq = eqFlagMsgOf(flags, argv, first)
    if (eq !== null) {
        return eq
    }
    let enums = CLI_ENUMS[entry] || {}
    let vals = Object.prototype.hasOwnProperty.call(CLI_VALUES, entry) ? CLI_VALUES[entry] : {}
    let own = isTool ? { noValue: TOOL_FLAGS[entry].own || [], dup: [] } : (CLI_OWN[entry] || { noValue: [], dup: [] })
    let names = Object.keys(flags)
    let known = (nm) => Object.prototype.hasOwnProperty.call(flags, nm)
    let seen = new Set()
    let nSeen = 0
    //valMsg, 值之種類(CLI_VALUES、TOOL_FLAGS.pos)不合之第一個訊息(命令列次序): 結構之錯(等號、未列、重複、無值、多餘之值、列舉、模式 × 旗標與相依)優先, 本項最後才回(R-EV-54; 使既有之訊息與次序不變)
    let valMsg = null
    for (let i = 0; i < argv.length; i++) {
        let a = argv[i]
        if (typeof a !== 'string' || !a.startsWith('--')) {
            //位置引數(不屬任何旗標之值): 只在允許之個數內
            if (nSeen < nPos && typeof a === 'string') {
                let pm = isTool ? posMsgOf(entry, nSeen, a) : null
                if (pm !== null && valMsg === null) {
                    valMsg = pm
                }
                nSeen++
                continue
            }
            return 'invalid argument: must be the value of the preceding option (--<key> <value>; a flag without a value is written alone)'
        }
        let nm = a.slice(2)
        if (!known(nm)) {
            return names.length > 0 ? `invalid option: must be one of ${names.map((x) => `--${x}`).join(', ')}` : 'invalid option: must be none (this command takes no options)'
        }
        if (seen.has(nm) && !own.dup.includes(nm)) {
            return `invalid --${nm}: must be given at most once`
        }
        seen.add(nm)
        let v = argv[i + 1]
        let hasVal = typeof v === 'string' && !v.startsWith('--')
        if (flags[nm] === null) {
            //布林旗標: 其後不得接值(允許位置引數者〔工具之 `[輪次] [--out]` 等〕: 其後之值算位置引數, 限其個數)
            if (hasVal) {
                if (nSeen < nPos) {
                    let pm = isTool ? posMsgOf(entry, nSeen, v) : null
                    if (pm !== null && valMsg === null) {
                        valMsg = pm
                    }
                    nSeen++
                    i++
                    continue
                }
                return 'invalid argument: must be the value of the preceding option (--<key> <value>; a flag without a value is written alone)'
            }
            continue
        }
        if (Object.prototype.hasOwnProperty.call(enums, nm)) {
            if (!(hasVal && enums[nm].includes(v))) {
                return `invalid --${nm}: must be one of ${enums[nm].join(', ')}`
            }
            i++
            continue
        }
        //空字串或只有空白之值(`--out ""`)視同無值(原: 被當成值而下游靜默忽略, 如 `--dir ""` 落入正式之結果夾); own 所列者由進入檔自己之解析處理其值, 此處只消耗該值
        if (!hasVal || v.trim() === '') {
            if (own.noValue.includes(nm)) {
                if (hasVal) {
                    i++
                }
                continue
            }
            return `invalid --${nm}: must be written as --${nm} ${flags[nm]} (a value is required)`
        }
        //值之種類(CLI_VALUES; 排程第 607 項): 值給了而無效 ⇒ 拒收(訊息最後才回, 見 valMsg)
        if (Object.prototype.hasOwnProperty.call(vals, nm) && valMsg === null) {
            valMsg = valueMsgOf(nm, vals[nm], v)
        }
        i++
    }
    //模式 × 旗標(CLI_MODE_FLAGS): 所選之模式(--mode 之值已於上列舉檢查; 未給 = status)不讀取之旗標 ⇒ 拒收(命令列次序之第一個); 其後依 CLI_MODE_NEEDS 檢查模式內旗標之相依
    let modeTbl = CLI_MODE_FLAGS[entry]
    if (modeTbl) {
        let im = argv.indexOf('--mode')
        let md = im >= 0 ? argv[im + 1] : 'status'
        if (Object.prototype.hasOwnProperty.call(modeTbl, md)) {
            let skip = CLI_MODE_OWN[entry] || []
            let said = (arr) => arr.map((x) => `--${x}`).join(' or ')
            for (let nm of seen) {
                if (nm === 'mode' || skip.includes(nm) || modeTbl[md].includes(nm)) {
                    continue
                }
                let ms = Object.keys(modeTbl).filter((k) => modeTbl[k].includes(nm))
                return `invalid --${nm}: must be used with --mode ${ms.length > 1 ? `${ms.slice(0, -1).join(', ')} or ${ms[ms.length - 1]}` : ms[0]}`
            }
            let needs = (CLI_MODE_NEEDS[entry] || {})[md] || {}
            for (let nm of seen) {
                if (Object.prototype.hasOwnProperty.call(needs, nm) && !needs[nm].some((x) => seen.has(x))) {
                    return `invalid --${nm}: must be used with ${said(needs[nm])}`
                }
            }
        }
    }
    return valMsg
}

/**
 * 工具(src/tools/*.mjs)與命令列進入檔之開頭呼叫: 命令列依 cliMsgOf 檢查, 不合 ⇒ 印一行固定訊息(不帶輸入值)並以離開碼 2 結束(於讀設定、組裝專案與任何寫入之前); 合格則不做任何事
 *
 * @param {String} entry 輸入工具名(TOOL_FLAGS 之鍵)或進入檔名(CLI_FLAGS 之鍵)
 * @param {Object} [opt={}] 輸入選項,同 cliMsgOf 之 opt
 * @param {Array<String>} [opt.argv=process.argv.slice(2)] 輸入命令列引數,預設 process.argv.slice(2)
 * @returns {undefined} 無回傳值
 * @example
 * cliGuard('exposure')
 */
let cliGuard = (entry, opt = {}) => {
    let argv = opt && Array.isArray(opt.argv) ? opt.argv : process.argv.slice(2)
    let msg = cliMsgOf(entry, argv, opt)
    if (msg !== null) {
        console.log(msg)
        process.exit(2)
    }
}

//inputMsgOf, 設定之輸入不合之錯誤之訊息(R-EV-54): 屬 settings.guard / source.libraryRoot / rsi.rankBy / rsi.formGate / rsi.backfill(R-REC-54、R-RUN-13) / 設定檔之節、路徑欄與派工設定(getSettings)/ settings.backtest 本身(invalid backtest: must be an object; 其下之鍵為 invalid backtest.<鍵>, 由 configMsgOf 認得)/ settings.score.freqBands 之順序(R-EV-57; getSettings 攔下 evalScoreOf 之 FREQ_BANDS_ORDER_CODE)者回其固定訊息(invalid guard.…、invalid source.libraryRoot、invalid rsi.rankBy、invalid settings.…、invalid backtest:、invalid score.freqBands:), 其餘回 null(照舊拋出)
//  與 eval/barGrid.mjs 之 configMsgOf(評估器; 認得 invalid eval. / periods. / backtest. 等)分開(configMsgOf 亦認 invalid score.): 本檔之前綴屬設定檔之節與路徑欄、禁區字樣之來源、rsi.rankBy、派工設定等, 不屬評估器之預檢; 入口以 `configMsgOf(err) || inputMsgOf(err)` 判定
/**
 * 設定之輸入不合之錯誤之訊息: invalid guard.…、invalid source.libraryRoot、invalid rsi.rankBy / formGate / backfill、invalid settings.… 回其訊息(單行), 其餘回傳 null
 *
 * @param {*} err 輸入錯誤
 * @returns {String|null} 回傳訊息或 null
 * @example
 * inputMsgOf(new Error('invalid guard.forbidden: must be an array')) // => 'invalid guard.forbidden: must be an array'
 */
let inputMsgOf = (err) => {
    let msg = getErrorMessage(err).split('\n')[0]
    //rsi.formGate / rsi.backfill(規則 R-REC-54、R-RUN-13): 同 rsi.rankBy(組裝時拋 invalid rsi.<鍵>: must be boolean; 不帶輸入值)
    return /^invalid (guard[.:]|source\.libraryRoot|rsi\.(?:rankBy|formGate|backfill)|settings[.:]|backtest:|score\.freqBands:)/.test(msg) ? msg : null
}

//settingsOrExit, 命令列與工具之入口讀設定之唯一入口(排程第 611 項 ①; R-EV-54): 各進入檔(src/cli/*.mjs)與工具(src/tools/*.mjs)一律以它取設定, 不直接呼叫 getSettings(unit-settingsOrExit 以原始碼之盤點守門)
//  設定不合(inputMsgOf 認得者: invalid settings.<節或欄>: must be …)⇒ 印 `ERROR <固定訊息>`、離開碼 2(不印堆疊; 訊息不帶輸入值);
//  設定讀不到(settings.json 不存在、不可讀、不是合法之 JSON)⇒ 印 `ERROR 無法讀取專案設定(…)` 一句固定之訊息(只帶 settings.json 之路徑, 不帶原錯誤之內容: JSON 之解析錯誤會回顯檔案之內容)、離開碼 2
//  原: 不合者以未捕捉之例外結束(堆疊、離開碼 1; libCheck 為唯一例外, 其「讀不到」之字樣沿用於此)
/**
 * 讀取專案根之 settings.json(同 getSettings), 不合時印固定之單行訊息並以離開碼 2 結束(命令列與工具之入口用)
 *
 * @returns {Object} 回傳設定物件(同 getSettings)
 * @example
 * let st = settingsOrExit()
 */
let settingsOrExit = () => {
    try {
        return getSettings()
    }
    catch (err) {
        let msg = inputMsgOf(err)
        console.log(msg !== null ? `ERROR ${msg}` : `ERROR 無法讀取專案設定(settings.json 不存在、不可讀或內容不合; ${P('settings.json')});請於專案根執行, 或設定 ARSI_ROOT`)
        process.exit(2)
    }
}


/**
 * 寫出 JSON 檔(縮排 2 空白, UTF-8), 上層資料夾不存在時自動建立
 * 先寫同夾暫存檔再改名, 失敗時原檔內容不變; 寫入失敗(含目標為資料夾或連結)拋 can not write json file(固定訊息, 系統錯誤者帶 code)
 *
 * @param {String} fp 輸入輸出檔路徑
 * @param {*} obj 輸入要寫出之可序列化內容
 * @returns {undefined} 無回傳值
 * @example
 * writeJson('./data/state.json', { a: 1 })
 */
let writeJson = (fp, obj) => {
    writeTextReq(fp, JSON.stringify(obj, null, 2), 'can not write json file')
}


export { FD_ROOT, P, tms, isoOf, getSettings, absSettingsOf, argOf, argStrOf, argNumOf, CLI_FLAGS, CLI_ENUMS, CLI_VALUES, CLI_OWN, CLI_MODE_FLAGS, CLI_MODE_OWN, CLI_MODE_NEEDS, TOOL_FLAGS, timeMsOf, valueMsgOf, posMsgOf, eqFlagMsgOf, cliMsgOf, cliGuard, inputMsgOf, settingsOrExit, readJson, writeJson }
