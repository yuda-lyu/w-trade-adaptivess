//附算與補算之計畫與寫入內容(規則 R-REC-34; 純函數: 不讀寫檔、不起行程、不取時刻 —— 時刻、雜湊與評估之結果皆由呼叫端給)
//  兩種值(皆為佐證, 不改 S、階梯、選集指紋與正本之結果檔 harness_full.json):
//    postfit  求解窗後段之值(評估器之 --period postfit; 規則 R-EV-41): 所留 / 所捨之席、所留之席之組成對照之超額 / z / p、前段 / 後段之超額 / z / p;
//             評估器另帶近期活躍度版之組成對照(afterFit.sideActRecent)者一併帶出(有則帶、無則不帶)
//    ext      擴充診斷(共用工具區 metrics/)之補算(規則 R-REC-27): 只補所缺或已過時之診斷
//    time     組成對照之時間誤差(規則 R-EV-64; 選配 —— planFill 之 time 未給者無此項, 計畫之形不變): 評估於加入本欄之前、或統計之版本較舊之節點, 以完整評估重放所得者補入樹與節點文件; 以樹為準(有現行版本之值即為現行), 不另存補算檔
//    member   成員穩健性(規則 R-REC-51; 選配 —— planFill 之 member 未給者無此項, 計畫、鍵與補算檔之形與未加入本項時相同): 合格之成品以隨機半庫重跑之讀數(判定在 verifyMember.mjs)
//  每個成品之附算 / 補算之結果另存於狀態根之 fill/<節點 id>.json(fillDocOf 之結果; agent 不可寫之處 —— 節點之工作夾內之同名檔一律不讀), 以「快取之鍵」判定是否過時:
//    鍵 = { pick: 成品檔之內容雜湊, evaluator: 評估器之指紋, diag?: 該診斷檔之內容雜湊(ext; member 之讀數依近期活躍度版之診斷者另帶 nullRecentAct 之雜湊), member?: 鹽與虛無抽數(只 member; verifyMember.mjs 之 memberSigOf)} —— 成品重做、評估器改版、診斷改寫、鹽或抽數改變 ⇒ 鍵不同 ⇒ 重算
//  擴充診斷之正本值(完整評估所得之 raw.metrics.ext[名])之是否過時以「診斷之登錄」判定: 登錄 = { <名>: { hash, since } }(since = 迴圈首次見到此雜湊之時刻;
//    第一次建立登錄時 since 為 null = 既有之正本值皆視為現行); 正本之評估時刻早於 since 者視為過時(該診斷於其後被改寫)
//  呼叫端(迴圈之輪末、補算工具)依 planFill 之 tasks 執行評估(以參數注入), 以 fillDocOf 產生補算檔之內容、以 postfitRowOf / postfitLineOf 產生共同儲存區與節點文件之值
import iseint from 'wsemi/src/iseint.mjs'
import isPlainObj from 'wsemi/src/isPlainObj.mjs'
import strTruncate from 'wsemi/src/strTruncate.mjs'

/**
 * 補算檔之結構版本字串
 *
 * @type {String}
 */
let FILL_SCHEMA = 'arsi.fill/1'
/**
 * 補算檔與求解窗後段之完整結果檔所在之夾(狀態根之下;agent 不可寫之處):補算檔 = <夾>/<節點 id>.json、完整結果檔(評估器 --period postfit 之輸出原樣;最近一次成功者)= <夾>/<節點 id>.postfit.json
 * 節點之工作夾內之同名檔一律不讀(工作夾為節點 agent 可寫之處;其內容不得作為迴圈之值之來源)
 *
 * @type {String}
 */
let FILL_DIR = 'fill'
/**
 * 節點文件之摘要列中, 求解窗後段一列之開頭字樣(重算時以此取代舊列)
 *
 * @type {String}
 */
let POSTFIT_HEAD = '求解窗後段(佐證;非正本):'
/**
 * 節點文件之迴圈判讀(harness.notes)中, 成員穩健性一列之開頭字樣(規則 R-REC-51;重算時以此取代舊列)
 *
 * @type {String}
 */
let MEMBER_HEAD = '成員穩健性(佐證;非正本):'
/**
 * 不入待重試之失敗之分類:config(參數或設定不合)、capital(持倉超過研究用本金)、integrity(內建物件被改)、reverify(選集指紋或組成對照之值與正本不同;屬重驗)—— 重跑結果相同,重試無益
 *
 * @type {Array<String>}
 */
let FILL_NO_RETRY_KINDS = ['config', 'capital', 'integrity', 'reverify']
/**
 * 輪末之附算一併處理待補算之總時長之上限(秒)之預設值(規則 R-REC-41;settings.rsi.fillBacklogSec 未給或無效時)
 *
 * @type {Number}
 */
let FILL_BACKLOG_SEC = 1800

//fillBacklogSecOf, 輪末之附算一併處理待補算之總時長之上限(秒; 規則 R-REC-41; 純函數): rsiCfg = settings.rsi;
//  fillBacklogSec 依 wsemi iseint 判定(安全整數之數字或其數字字串; 通過者以其數值為準), 須 ≥ 0; 未給或無效者為 FILL_BACKLOG_SEC(不拋錯; 同附算之併行數 fillParOf 之慣例)
//  0 = 不處理(輪末只算本輪審計之節點與待重試者, 待補算只列於摘要; 與 1.0.35 相同)
/**
 * 輪末之附算一併處理待補算之總時長之上限(秒;0 為不處理)
 *
 * @param {Object|null} rsiCfg 輸入設定之 rsi 物件(讀取 fillBacklogSec)
 * @returns {Number} 回傳上限之秒數;未給或無效(非安全整數、負數)者回 FILL_BACKLOG_SEC
 * @example
 * fillBacklogSecOf({ fillBacklogSec: '600' }) // => 600
 */
let fillBacklogSecOf = (rsiCfg) => {
    let v = rsiCfg && typeof rsiCfg === 'object' ? rsiCfg.fillBacklogSec : undefined
    return iseint(v) && Number(v) >= 0 ? Number(v) : FILL_BACKLOG_SEC
}

//autoFillOf, 輪末之附算(settings.rsi.autoFill)是否開啟(單一來源: 領域層之輪末鉤子與做夢任務書共用): 只有確切為 false 者關閉; 未給或其他值皆開啟
/**
 * 輪末之附算是否開啟(settings.rsi.autoFill 確切為 false 者關閉)
 *
 * @param {Object|null} rsiCfg 輸入設定之 rsi 物件(讀取 autoFill)
 * @returns {Boolean} 回傳是否開啟
 * @example
 * autoFillOf({ autoFill: false }) // => false
 */
let autoFillOf = (rsiCfg) => !(rsiCfg && rsiCfg.autoFill === false)

let isObj = isPlainObj
let isStr = (v) => typeof v === 'string' && v.length > 0
let fin = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)

//sameKey, 兩個快取之鍵是否相同(比 pick、evaluator、diag、nulls、member 五鍵; 缺鍵視同 null; nulls = 擴充診斷之補算所用之虛無抽數〔未縮減者無此鍵〕; member = 成員穩健性之鹽與抽數〔只 member 之鍵有〕)
/**
 * 判定兩個快取之鍵是否相同(比對 pick、evaluator、diag、nulls、member 五鍵;缺鍵視同 null)
 *
 * @param {Object} a 輸入快取之鍵
 * @param {Object} b 輸入快取之鍵
 * @returns {Boolean} 回傳是否相同
 * @example
 * sameKey({ pick: 'a', evaluator: 'e' }, { pick: 'a', evaluator: 'e', diag: null }) // => true
 */
let sameKey = (a, b) => {
    if (!isObj(a) || !isObj(b)) {
        return false
    }
    let v = (o, k) => (o[k] === undefined ? null : o[k])
    return v(a, 'pick') === v(b, 'pick') && v(a, 'evaluator') === v(b, 'evaluator') && v(a, 'diag') === v(b, 'diag') && v(a, 'nulls') === v(b, 'nulls') && v(a, 'member') === v(b, 'member')
}

/**
 * 成員穩健性之快取之鍵(計畫與節點文件之補回共用之單一來源)
 *
 * 鍵 = { pick, evaluator, member: 鹽與抽數 }; 讀數依近期活躍度版之診斷者(dep)另帶 diag(該診斷檔之內容雜湊;診斷檔不存在者 null),其餘不帶 diag。
 *
 * @param {Object} o 輸入 { pick(成品檔之雜湊), evaluator(評估器之指紋), sig(verifyMember.mjs 之 memberSigOf), dep(是否依診斷), diag(診斷之雜湊或 null) }
 * @returns {Object} 回傳鍵
 * @example
 * memberKeyOf({ pick: 'p', evaluator: 'e', sig: '0x1|n32', dep: true, diag: 'h' }) // => { pick: 'p', evaluator: 'e', member: '0x1|n32', diag: 'h' }
 */
let memberKeyOf = ({ pick, evaluator, sig, dep = false, diag = null }) => ({ pick, evaluator, member: sig, ...(dep ? { diag: diag === undefined ? null : diag } : {}) })

//fillSigSrcOf, 一個任務之待算之鍵之正規字串(規則 R-REC-41; 呼叫端以之取雜湊為「不重試之失敗之紀錄」之 sig): 求解窗後段之鍵與各診斷之鍵(依名排序; 各鍵取 pick、evaluator、diag、nulls, 缺鍵視同 null)
//  only(選配)= { postfit: 布林, ext: [名], member?: 布林 }: 只取其中之項目(記入時只取該次失敗之項目 ⇒ 其後之計畫只剩這些項目而鍵相同者, 正規字串相同)
//  成員穩健性之鍵(keys.member; 規則 R-REC-51)只在任務帶此鍵、且 only 未給或 only.member === true 時另列 member(取 pick、evaluator、member; 鍵帶 diag〔讀數依近期活躍度版之診斷者〕者另接其值); 其餘之正規字串與未加入本項時逐字相同
/**
 * 一個任務之待算之鍵之正規字串(求解窗後段之鍵、各診斷之鍵與成員穩健性之鍵;同一組項目、同一組鍵者相同)
 *
 * @param {Object} task 輸入 planFill 之 tasks 之一項 { postfit, ext: [名], keys: { postfit, ext: { <名>: 鍵 }, member? } }
 * @param {Object|null} [only=null] 輸入只取之項目 { postfit: Boolean, ext: [名], member?: Boolean },預設null(全部項目)
 * @returns {String} 回傳正規字串
 * @example
 * fillSigSrcOf({ postfit: true, ext: [], keys: { postfit: { pick: 'p', evaluator: 'e' }, ext: {} } }) // => '{"postfit":["p","e",null,null],"ext":[]}'
 */
let fillSigSrcOf = (task, only = null) => {
    let k = isObj(task) && isObj(task.keys) ? task.keys : {}
    let kv = (o) => (isObj(o) ? ['pick', 'evaluator', 'diag', 'nulls'].map((x) => (o[x] === undefined ? null : o[x])) : null)
    let ex = isObj(k.ext) ? k.ext : {}
    let names = Object.keys(ex).filter((nm) => !isObj(only) || (Array.isArray(only.ext) && only.ext.includes(nm))).sort()
    let pf = !isObj(only) || only.postfit === true ? kv(k.postfit) : null
    let mb = isObj(k.member) && (!isObj(only) || only.member === true) ? [...['pick', 'evaluator', 'member'].map((x) => (k.member[x] === undefined ? null : k.member[x])), ...(k.member.diag === undefined ? [] : [k.member.diag])] : null
    return JSON.stringify({ postfit: pf, ext: names.map((nm) => [nm, kv(ex[nm])]), ...(mb ? { member: mb } : {}) })
}

//registryOf, 診斷之登錄之更新: 雜湊相同者沿用其 since; 新增或改寫者 since = now; 前次無登錄(null)⇒ 全部 since 為 null(既有之正本值皆視為現行); 已移除之診斷不留
/**
 * 更新擴充診斷之登錄(各診斷之內容雜湊與首次見到之時刻)
 *
 * @param {Object|null} prev 輸入前次之登錄 { <名>: { hash, since } },第一次為 null
 * @param {Array<Object>} diags 輸入共用工具區現有之診斷 [{ name, hash }]
 * @param {String} now 輸入此刻(ISO 字串)
 * @returns {Object} 回傳新登錄 { <名>: { hash, since } }(依名排序)
 * @example
 * registryOf(null, [{ name: 'a', hash: 'h1' }], '2026-01-01T00:00:00Z') // => { a: { hash: 'h1', since: null } }
 */
let registryOf = (prev, diags, now) => {
    let out = {}
    let first = !isObj(prev)
    for (let x of [...diags].sort((p, q) => (p.name < q.name ? -1 : p.name > q.name ? 1 : 0))) {
        let o = !first && isObj(prev[x.name]) ? prev[x.name] : null
        out[x.name] = o && o.hash === x.hash ? { hash: x.hash, since: o.since === undefined ? null : o.since } : { hash: x.hash, since: first ? null : now }
    }
    return out
}

//extCurrent, 一個成品之某診斷是否為現行: 樹上有其值(extNames; 看板、提示與子集讀此處)且「補算檔有同鍵之值, 或正本之評估時刻不早於該診斷之 since」
//  樹上無其值者一律須補(補算檔有同鍵之值而樹上被移除者亦然: 以樹為準)
let extCurrent = (n, name, key, reg) => {
    if (!(Array.isArray(n.extNames) && n.extNames.includes(name))) {
        return false
    }
    let f = isObj(n.fill) && isObj(n.fill.ext) && isObj(n.fill.ext[name]) ? n.fill.ext[name] : null
    if (f && sameKey(f.key, key) && isObj(f.value)) {
        return true
    }
    let since = reg[name] ? reg[name].since : null
    return since === null || (isStr(n.evaluatedAt) && n.evaluatedAt >= since)
}

//planFill, 待算清單: 各成品之 postfit 是否須算、哪些擴充診斷須補
/**
 * 依樹與工作夾之現況求附算與補算之待算清單(純函數)
 *
 * 每個成品之 postfit 於補算檔無同鍵之值時須算;各擴充診斷於「補算檔無同鍵之值,且正本無現行之值」時須補(見 registryOf)。
 * targets 為 null 者全部成品皆入待算;給陣列者只有其中之成品入待算,其餘之須算者計入 backlog(待補算;不執行)。
 *
 * @param {Object} opt 輸入設定物件
 * @param {Array<Object>} opt.nodes 輸入各成品之現況 [{ id, pickHash, evaluatedAt(正本之評估時刻,ISO 字串或 null), extNames(正本之 raw.metrics.ext 中為物件之診斷名), fill(補算檔之內容或 null), selHash?(正本之選集指紋;補算檔之 postfit.canon.selHash 與之不同者須重算) }]
 * @param {Array<Object>} [opt.diags=[]] 輸入共用工具區現有之擴充診斷 [{ name, hash }]
 * @param {Object|null} [opt.registry=null] 輸入前次之診斷之登錄,第一次為 null
 * @param {String} opt.evaluator 輸入評估器之指紋
 * @param {String} opt.now 輸入此刻(ISO 字串;只用於登錄之 since)
 * @param {Array<String>|null} [opt.targets=null] 輸入本次要執行之成品 id,null 為全部
 * @param {Boolean} [opt.postfit=true] 輸入是否計畫 postfit
 * @param {Boolean|Array<String>} [opt.ext=true] 輸入是否計畫擴充診斷之補算;給陣列者只計畫其中之診斷(須為 diags 內之名)
 * @param {Boolean} [opt.force=false] 輸入是否不論是否現行皆重算(只作用於 targets 內之成品)
 * @param {Object|null} [opt.forced=null] 輸入前次強制重算而失敗、須續為強制重算者 { <節點 id>: { postfit?: true, ext?: [診斷名], time?: true, member?: true } }(狀態檔之待重試所記;只作用於 targets 內之成品與本次所計畫之項目:所列之項目不論是否現行皆重算,直至成功),預設null
 * @param {Integer|null} [opt.nullDraws=null] 輸入擴充診斷之補算所用之虛無抽數(縮減者;正整數),預設null(未縮減)—— 併入擴充診斷之鍵(nulls),與所存之鍵不同者須補
 * @param {Boolean} [opt.time=false] 輸入是否計畫組成對照之時間誤差之補入(規則 R-EV-64;依 opt.nodes 各項之 time:true = 有現行之值、false = 須補、其餘 = 無組成對照而不適用),預設false(任務與待補算之形與未加入本項時相同);給了 opt.nullDraws(縮減抽數)者不執行而列入待補算(抽數不同則與正本之組成對照不同)
 * @param {Object|null} [opt.member=null] 輸入成員穩健性之計畫 { sig(鹽與抽數;verifyMember.mjs 之 memberSigOf), eligible: [合格之成品 id], recent?: [讀數依近期活躍度版之診斷之成品 id(eligible 之子集;verifyMember.mjs 之 memberRecentCapableOf)], diagName?: 該診斷之名(給了 recent 者必給;diagRead.mjs 之 RECENT_DIAG) }(規則 R-REC-51),預設null(不計畫;任務、待補算與鍵之形與未加入本項時相同)—— 合格之成品於補算檔無同鍵之值、或所記之正本之選集指紋與現況不同者須算;
 *   recent 所列者之鍵另帶該診斷之內容雜湊(diag;診斷被改寫 ⇒ 鍵不同 ⇒ 重算;診斷檔不存在者為 null),且該成品之正本之診斷值非現行而本次不補該診斷者延後(不計畫、列入 backlog.member;全庫之值取正本、各半之值取現行之診斷,兩者不同版則讀數無意義 —— 與該診斷之補算同一個任務內才算,先補診斷、後算讀數);未給 recent 者鍵不帶 diag
 * @returns {Object} 回傳 { tasks: [{ nodeId, postfit, ext: [名], keys: { postfit, ext: { <名>: 鍵 }, [member: 鍵] }, [time: true], [member: true], [forced: { postfit, ext: [名], [time: true], [member: true] }] }], backlog: { postfit: [id], ext: { <名>: [id] }, [time: [id]], [member: [id]] }, registry, nCurrent }(forced = 該任務內因強制(force 或 forced)而計畫之項目;無者不帶此鍵;時間誤差與成員穩健性之項目與待補算只在有者才帶)
 * @example
 * let p = planFill({ nodes: [{ id: 'a1', pickHash: 'p', evaluatedAt: null, extNames: [], fill: null }], evaluator: 'e', now: '2026-01-01T00:00:00Z' })
 * p.tasks[0].postfit // => true
 */
let planFill = (opt) => {
    if (!isObj(opt)) {
        throw new Error('invalid opt: must be an object')
    }
    let nodes = opt.nodes
    if (!Array.isArray(nodes)) {
        throw new Error('invalid opt.nodes: must be an array')
    }
    let diags = opt.diags === undefined || opt.diags === null ? [] : opt.diags
    if (!Array.isArray(diags) || diags.some((x) => !isObj(x) || !isStr(x.name) || !isStr(x.hash))) {
        throw new Error('invalid opt.diags: must be an array of { name, hash }')
    }
    if (!isStr(opt.evaluator)) {
        throw new Error('invalid opt.evaluator: must be a non-empty string')
    }
    if (!isStr(opt.now)) {
        throw new Error('invalid opt.now: must be a non-empty string')
    }
    let targets = opt.targets === undefined ? null : opt.targets
    if (targets !== null && !Array.isArray(targets)) {
        throw new Error('invalid opt.targets: must be an array or null')
    }
    let wantPf = opt.postfit !== false
    let extOpt = opt.ext === undefined ? true : opt.ext
    let allNames = diags.map((x) => x.name).sort()
    let names
    if (extOpt === true) {
        names = allNames
    }
    else if (extOpt === false) {
        names = []
    }
    else if (Array.isArray(extOpt)) {
        let bad = extOpt.filter((s) => !allNames.includes(s))
        if (bad.length) {
            throw new Error('invalid opt.ext: must name existing diagnostics')
        }
        names = [...new Set(extOpt)].sort()
    }
    else {
        throw new Error('invalid opt.ext: must be a boolean or an array')
    }
    let force = opt.force === true
    let forced = opt.forced === undefined || opt.forced === null ? {} : opt.forced
    if (!isObj(forced)) {
        throw new Error('invalid opt.forced: must be an object or null')
    }
    let nd = opt.nullDraws === undefined || opt.nullDraws === null ? null : opt.nullDraws
    if (nd !== null && !(Number.isInteger(nd) && nd > 0)) {
        throw new Error('invalid opt.nullDraws: must be a positive integer or null')
    }
    let mopt = opt.member === undefined || opt.member === null ? null : opt.member
    if (mopt !== null && !(isObj(mopt) && isStr(mopt.sig) && Array.isArray(mopt.eligible) && (mopt.recent === undefined || (Array.isArray(mopt.recent) && isStr(mopt.diagName))))) {
        throw new Error('invalid opt.member: must be null or { sig, eligible }')
    }
    let mElig = mopt ? new Set(mopt.eligible) : null
    let mRecent = mopt && mopt.recent ? new Set(mopt.recent) : null
    let mDiag = mRecent ? mopt.diagName : null
    let registry = registryOf(opt.registry === undefined ? null : opt.registry, diags, opt.now)
    let hashOf = Object.fromEntries(diags.map((x) => [x.name, x.hash]))
    let tset = targets === null ? null : new Set(targets)
    let tasks = []
    let backlog = { postfit: [], ext: Object.fromEntries(names.map((nm) => [nm, []])) }
    let blMember = []
    let blTime = []
    let nCurrent = 0
    for (let n of [...nodes].sort((p, q) => (p.id < q.id ? -1 : p.id > q.id ? 1 : 0))) {
        if (!isObj(n) || !isStr(n.id) || !isStr(n.pickHash)) {
            throw new Error('invalid opt.nodes: each must have id and pickHash')
        }
        let inT = tset === null || tset.has(n.id)
        let fz = force && inT
        //前次強制重算而失敗者(forced): 所列之項目續為強制重算(只作用於 targets 內之成品; 形狀不合之項視為未列)
        let fo = inT && isObj(forced[n.id]) ? forced[n.id] : null
        let foPf = !!(fo && fo.postfit === true)
        let foExt = fo && Array.isArray(fo.ext) ? fo.ext : []
        let kPf = { pick: n.pickHash, evaluator: opt.evaluator }
        let fPf = isObj(n.fill) && isObj(n.fill.postfit) ? n.fill.postfit : null
        let needPf = wantPf && (fz || foPf || !(fPf && sameKey(fPf.key, kPf) && isObj(fPf.row) && canonOk(fPf, isStr(n.selHash) ? n.selHash : null)))
        let kExt = {}
        let needExt = []
        let forcedExt = []
        for (let nm of names) {
            let k = { pick: n.pickHash, evaluator: opt.evaluator, diag: hashOf[nm], ...(nd !== null ? { nulls: nd } : {}) }
            let fzNm = fz || foExt.includes(nm)
            if (fzNm || !extCurrent(n, nm, k, registry)) {
                needExt.push(nm)
                kExt[nm] = k
                if (fzNm) {
                    forcedExt.push(nm)
                }
            }
        }
        //成員穩健性(規則 R-REC-51; opt.member 給了才計畫): 合格之成品於補算檔無同鍵之值、或所記之正本之選集指紋與現況不同者須算; 強制(force、forced.member)者不論是否現行
        //  讀數依近期活躍度版之診斷者(mRecent; verifyMember.mjs 之 memberRecentCapableOf): 鍵另帶該診斷之內容雜湊(診斷檔不存在者 null)—— 診斷被改寫 ⇒ 鍵不同 ⇒ 重算;
        //  該成品之正本之診斷值非現行(extCurrent 為否)而本次不補該診斷(names 不含)者延後: 全庫之值取正本、各半之值取現行之診斷, 兩者不同版則保持率無意義(且鍵已是新雜湊, 其後不再重算)⇒ 不計畫、列入待補算(blMember),
        //  待與該診斷之補算同一個任務(names 含; 先補診斷、後算讀數)才算; 診斷檔不存在者無「現行」可言(種類恆取內建)⇒ 不延後
        let dep = !!(mElig && mElig.has(n.id) && mRecent && mRecent.has(n.id))
        let dh = dep ? (hashOf[mDiag] === undefined ? null : hashOf[mDiag]) : null
        let kM = mElig && mElig.has(n.id) ? memberKeyOf({ pick: n.pickHash, evaluator: opt.evaluator, sig: mopt.sig, dep, diag: dh }) : null
        let fM = kM && isObj(n.fill) && isObj(n.fill.member) ? n.fill.member : null
        let foM = !!(fo && fo.member === true)
        let needM0 = !!kM && (fz || foM || !(fM && sameKey(fM.key, kM) && isObj(fM.row) && canonOk(fM, isStr(n.selHash) ? n.selHash : null)))
        let deferM = needM0 && dep && dh !== null && !names.includes(mDiag) && !extCurrent(n, mDiag, { pick: n.pickHash, evaluator: opt.evaluator, diag: dh, ...(nd !== null ? { nulls: nd } : {}) }, registry)
        let needM = needM0 && !deferM
        if (needM0 && (deferM || !inT)) {
            blMember.push(n.id)
        }
        //時間誤差(規則 R-EV-64; opt.time 為 true 才計畫): 無現行之值者(強制〔force、forced.time〕者不論)須補; 縮減抽數者不得補(只列)
        let foT = !!(fo && fo.time === true)
        let needT0 = opt.time === true && typeof n.time === 'boolean' && (fz || foT || !n.time)
        let needT = needT0 && nd === null
        if (needT0 && (nd !== null || !inT)) {
            blTime.push(n.id)
        }
        if (!needPf && !needExt.length && !needM && !needT) {
            if (!needM0 && !needT0) {
                nCurrent++
            }
            continue
        }
        if (inT) {
            let forcedPf = needPf && (fz || foPf)
            let forcedM = needM && (fz || foM)
            let forcedT = needT && (fz || foT)
            tasks.push({ nodeId: n.id, postfit: needPf, ext: needExt, keys: { postfit: needPf ? kPf : null, ext: kExt, ...(needM ? { member: kM } : {}) }, ...(needT ? { time: true } : {}), ...(needM ? { member: true } : {}), ...(forcedPf || forcedExt.length || forcedT || forcedM ? { forced: { postfit: forcedPf, ext: forcedExt, ...(forcedT ? { time: true } : {}), ...(forcedM ? { member: true } : {}) } } : {}) })
        }
        else {
            if (needPf) {
                backlog.postfit.push(n.id)
            }
            for (let nm of needExt) {
                backlog.ext[nm].push(n.id)
            }
        }
    }
    return { tasks, backlog: { ...backlog, ...(blTime.length ? { time: blTime } : {}), ...(blMember.length ? { member: blMember } : {}) }, registry, nCurrent }
}

//pick3, 一組對照之 { excess, z, p }(缺者 null)
let pick3 = (o) => (isObj(o) ? { excess: fin(o.excess), z: fin(o.z), p: fin(o.p) } : null)

//postfitRowOf, 評估器 --period postfit 之結果檔 → 共同儲存區與節點文件之值(原值, 不改寫); 不是求解窗後段之結果者拋錯
/**
 * 由評估器 --period postfit 之結果檔取出求解窗後段之值(原值;只取所列之鍵)
 *
 * @param {Object} o 輸入結果檔之內容(讀取 ok、period、metrics.afterFit、metrics.nullSideAct、metrics.selHash)
 * @returns {Object} 回傳 { from, to, seatsKept, seatsDropped, comp: { excess, z, p }, halves: [{ from, to, excess, z, p }] | null, selHash, [recent: { comp, halves }] }
 * @example
 * let row = postfitRowOf(JSON.parse(fs.readFileSync('pf.json', 'utf8')))
 */
let postfitRowOf = (o) => {
    if (!isObj(o) || o.ok !== true || !isObj(o.metrics) || !isObj(o.metrics.afterFit) || !isObj(o.period) || o.period.name !== 'postfit') {
        throw new Error('invalid result: must be an ok result of --period postfit')
    }
    let af = o.metrics.afterFit
    let halves = Array.isArray(af.halves) ? af.halves.map((h) => ({ from: isStr(h.from) ? h.from : null, to: isStr(h.to) ? h.to : null, ...(pick3(h.sideAct) || { excess: null, z: null, p: null }) })) : null
    let row = {
        from: isStr(o.period.start) ? o.period.start : null,
        to: isStr(o.period.end) ? o.period.end : null,
        seatsKept: fin(af.seatsKept),
        seatsDropped: fin(af.seatsDropped),
        comp: pick3(o.metrics.nullSideAct),
        halves,
        selHash: isStr(o.metrics.selHash) ? o.metrics.selHash : null,
    }
    //近期活躍度版之組成對照(評估器有此欄者; 有則帶、無則不帶)
    let hasRecent = af.sideActRecent !== undefined || (Array.isArray(af.halves) && af.halves.some((h) => isObj(h) && h.sideActRecent !== undefined))
    if (hasRecent) {
        row.recent = { comp: pick3(af.sideActRecent), halves: Array.isArray(af.halves) ? af.halves.map((h) => pick3(h.sideActRecent)) : null }
    }
    return row
}

//fmt, 數字 → 字串(超額帶號、一位小數; z 兩位; p 四位); null → —
let sgn = (v) => (v === null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(1)}`)
let f2 = (v) => (v === null ? '—' : v.toFixed(2))
let f4 = (v) => (v === null ? '—' : String(Number(v.toFixed(4))))
let cmp3 = (c) => (c ? `${sgn(c.excess)}(z ${f2(c.z)}、p ${f4(c.p)})` : '未算')

//postfitLineOf, 求解窗後段之值 → 節點文件之摘要列(以 POSTFIT_HEAD 開頭)
/**
 * 求解窗後段之值轉為節點文件之摘要列
 *
 * @param {Object} row 輸入 postfitRowOf 之結果
 * @returns {String} 回傳以 POSTFIT_HEAD 開頭之一列
 * @example
 * postfitLineOf(row) // => '求解窗後段(佐證;非正本):所留之席 27 / 所捨 13;…'
 */
let postfitLineOf = (row) => {
    let hv = Array.isArray(row.halves) && row.halves.length === 2 ? `;前段 ${cmp3(row.halves[0])} / 後段 ${cmp3(row.halves[1])}` : ';不分段'
    let rc = row.recent ? `;近 90 日活躍度版 ${cmp3(row.recent.comp)}${Array.isArray(row.recent.halves) && row.recent.halves.length === 2 ? `(前段 ${cmp3(row.recent.halves[0])} / 後段 ${cmp3(row.recent.halves[1])})` : ''}` : ''
    let seats = (v) => (v === null ? '—' : String(Number(v.toFixed(2))))
    return `${POSTFIT_HEAD}所留之席 ${seats(row.seatsKept)} / 所捨 ${seats(row.seatsDropped)}(每次決策之平均);所留之席之組成對照之超額 ${cmp3(row.comp)}${hv}${rc};不入 S、階梯與看板之排序`
}

//fillDocOf, 補算檔之新內容: 前次之內容(或 null)+ 本次之結果(postfit: { key, row }; ext: { <名>: { key, value } }); 同名者以本次取代, 其餘照留
/**
 * 產生補算檔(狀態根之 fill/<節點 id>.json)之新內容(純函數)
 *
 * @param {Object|null} prev 輸入前次之內容,無則 null(結構版本不同者視同 null)
 * @param {Object} opt 輸入本次之結果
 * @param {String} opt.nodeId 輸入節點 id
 * @param {String} opt.at 輸入此刻(ISO 字串)
 * @param {Object} [opt.postfit] 輸入 { key, row }
 * @param {Object} [opt.ext] 輸入 { <名>: { key, value } }
 * @param {Object} [opt.member] 輸入成員穩健性之 { key, row, canon }(規則 R-REC-51)
 * @returns {Object} 回傳 { schema, nodeId, postfit: { key, at, row } | null, ext: { <名>: { key, at, value } }, [member: { key, at, row, canon }] }(ext 依名排序;member 只在本次或前次有其值時才帶)
 * @example
 * fillDocOf(null, { nodeId: 'a1', at: '2026-01-01T00:00:00Z', postfit: { key, row } })
 */
let fillDocOf = (prev, { nodeId, at, postfit = undefined, ext = undefined, member = undefined }) => {
    let p = isObj(prev) && prev.schema === FILL_SCHEMA && prev.nodeId === nodeId ? prev : null
    let ex = { ...(p && isObj(p.ext) ? p.ext : {}) }
    if (isObj(ext)) {
        for (let nm of Object.keys(ext)) {
            ex[nm] = { key: ext[nm].key, at, value: ext[nm].value }
        }
    }
    let exSorted = Object.fromEntries(Object.keys(ex).sort().map((k) => [k, ex[k]]))
    return {
        schema: FILL_SCHEMA,
        nodeId,
        postfit: isObj(postfit) ? { key: postfit.key, at, row: postfit.row, ...(isObj(postfit.canon) ? { canon: postfit.canon } : {}) } : (p && isObj(p.postfit) ? p.postfit : null),
        ext: exSorted,
        //成員穩健性(規則 R-REC-51): 本次有其值者取代, 否則沿用前次之值; 兩者皆無者不帶此鍵(補算檔與未加入本項時逐位相同)
        ...(isObj(member) ? { member: { key: member.key, at, row: member.row, ...(isObj(member.canon) ? { canon: member.canon } : {}) } } : (p && isObj(p.member) ? { member: p.member } : {})),
    }
}

//canonOk, 補算檔之求解窗後段之值所記之正本之選集指紋(canon.selHash)與現況之正本之選集指紋是否相容: 兩者皆有而不同 ⇒ 否(此段之值與正本出自不同代之評估); 任一缺(較早之補算檔、無正本之指紋)⇒ 是
let canonOk = (f, canonSel) => !(isObj(f.canon) && isStr(f.canon.selHash) && isStr(canonSel) && f.canon.selHash !== canonSel)

//postfitOfFill, 補算檔 → 現行之求解窗後段之值(鍵與現況相同、且所記之正本之選集指紋與現況相容者; 否則 null)
/**
 * 由補算檔取出現行之求解窗後段之值(鍵與現況相同、且所記之正本之選集指紋與現況相容者才回傳)
 *
 * @param {Object|null} fill 輸入補算檔之內容
 * @param {Object} key 輸入現況之鍵 { pick, evaluator }
 * @param {String|null} [canonSel=null] 輸入現況之正本之選集指紋,預設null(不核)
 * @returns {Object|null} 回傳 { at, row } 或 null
 * @example
 * postfitOfFill(fill, { pick: 'p', evaluator: 'e' })
 */
let postfitOfFill = (fill, key, canonSel = null) => {
    let f = isObj(fill) && fill.schema === FILL_SCHEMA && isObj(fill.postfit) ? fill.postfit : null
    return f && sameKey(f.key, key) && isObj(f.row) && canonOk(f, canonSel) ? { at: f.at, row: f.row } : null
}

//postfitInfoOf, 補算檔 → 共同儲存區之 postfit 欄: 成品之雜湊相符者取其值(原值)另帶 at 與 current(評估器之指紋亦相符、且所記之正本之選集指紋與現況相容 = 現行;
//  不符 = 評估器改版後或正本重算後尚未重算); 成品之雜湊不符(成品已重做)、無值者為 null
/**
 * 由補算檔取出共同儲存區之 postfit 欄(成品之雜湊相符者才有;另帶 at 與 current)
 *
 * @param {Object|null} fill 輸入補算檔之內容
 * @param {Object} key 輸入現況之鍵 { pick, evaluator }
 * @param {String|null} [canonSel=null] 輸入現況之正本之選集指紋,預設null(不核)
 * @returns {Object|null} 回傳 { ...row, at, current } 或 null
 * @example
 * postfitInfoOf(fill, { pick: 'p', evaluator: 'e' })
 */
let postfitInfoOf = (fill, key, canonSel = null) => {
    let f = isObj(fill) && fill.schema === FILL_SCHEMA && isObj(fill.postfit) ? fill.postfit : null
    if (!f || !isObj(f.key) || !isObj(f.row) || !isObj(key) || f.key.pick !== key.pick) {
        return null
    }
    return { ...f.row, at: isStr(f.at) ? f.at : null, current: f.key.evaluator === key.evaluator && canonOk(f, canonSel) }
}

//memberOfFill, 補算檔 → 現行之成員穩健性之值(規則 R-REC-51; 鍵〔成品、評估器、鹽與抽數〕與現況相同、且所記之正本之選集指紋與現況相容者; 否則 null)
/**
 * 由補算檔取出現行之成員穩健性之值(鍵與現況相同、且所記之正本之選集指紋與現況相容者才回傳)
 *
 * @param {Object|null} fill 輸入補算檔之內容
 * @param {Object} key 輸入現況之鍵 { pick, evaluator, member }
 * @param {String|null} [canonSel=null] 輸入現況之正本之選集指紋,預設null(不核)
 * @returns {Object|null} 回傳 { at, row, canon } 或 null
 * @example
 * memberOfFill(fill, { pick: 'p', evaluator: 'e', member: '0x1,0x2|n32' })
 */
let memberOfFill = (fill, key, canonSel = null) => {
    let f = isObj(fill) && fill.schema === FILL_SCHEMA && isObj(fill.member) ? fill.member : null
    return f && sameKey(f.key, key) && isObj(f.row) && canonOk(f, canonSel) ? { at: f.at, row: f.row, canon: isObj(f.canon) ? f.canon : null } : null
}

//memberInfoOf, 補算檔 → 共同儲存區之 member 欄(規則 R-REC-51; 同 postfitInfoOf: 成品之雜湊相符者取其值另帶 at 與 current〔評估器之指紋相符、且所記之正本之選集指紋與現況相容〕; 其餘 null)
/**
 * 由補算檔取出共同儲存區之 member 欄(成品之雜湊相符者才有;另帶 at 與 current)
 *
 * @param {Object|null} fill 輸入補算檔之內容
 * @param {Object} key 輸入現況之鍵 { pick, evaluator }
 * @param {String|null} [canonSel=null] 輸入現況之正本之選集指紋,預設null(不核)
 * @returns {Object|null} 回傳 { ...row, at, current } 或 null
 * @example
 * memberInfoOf(fill, { pick: 'p', evaluator: 'e' })
 */
let memberInfoOf = (fill, key, canonSel = null) => {
    let f = isObj(fill) && fill.schema === FILL_SCHEMA && isObj(fill.member) ? fill.member : null
    if (!f || !isObj(f.key) || !isObj(f.row) || !isObj(key) || f.key.pick !== key.pick) {
        return null
    }
    return { ...f.row, at: isStr(f.at) ? f.at : null, current: f.key.evaluator === key.evaluator && canonOk(f, canonSel) }
}

//memberLineOf, 成員穩健性之值 → 節點文件之迴圈判讀之一列(以 MEMBER_HEAD 開頭; 規則 R-REC-51; 不列門檻之值)
/**
 * 成員穩健性之值轉為節點文件之迴圈判讀之一列
 *
 * @param {Object} row 輸入 verifyMember.mjs 之 memberRowOf 之結果
 * @returns {String} 回傳以 MEMBER_HEAD 開頭之一列
 * @example
 * memberLineOf(row) // => '成員穩健性(佐證;非正本):隨機半庫 6 個(3 種切法 × 兩半)之內容保持率 中位 0.82、最小 0.41(…'
 */
let memberLineOf = (row) => {
    let hs = Array.isArray(row.halves) ? row.halves : []
    let ret = row.applicable === true && isObj(row.retention) ? `中位 ${f2(fin(row.retention.median))}、最小 ${f2(fin(row.retention.min))}` : '不適用(全庫之內容 ≤ 0 或無值)'
    let f1 = (v) => (fin(v) === null ? '—' : v.toFixed(1))
    return `${MEMBER_HEAD}隨機半庫 ${row.K} 個(${row.K / 2} 種切法 × 兩半)之內容保持率 ${ret}(${row.kind === 'recent' ? '近期活躍度版' : '內建組成對照'}之超額;全庫之內容 ${sgn(fin(row.full))});各半之相位平均 ${hs.map((h) => f1(h.eqYrMean)).join(' / ') || '—'}(為負者 ${row.nNeg} 個);不入 S、階梯與看板之排序`
}

//fillLinesOf, 一次附算 / 補算之結果 → 一頁摘要之列(輪末)與命令列之輸出
/**
 * 一次附算或補算之結果轉為摘要之列
 *
 * @param {Object} r 輸入 { tasks(計畫之 tasks), results: [{ nodeId, postfit: 'ok' | 'failed' | null, ext: { ok: [名], failed: [名] }, error, kind }], backlog, sec, skipped: [字串], source('round' = 輪末之附算;其餘 = 命令列之補算), retryInfo(執行後之待重試 [{ id, n, last, source, [force] }]; 輪末之摘要據以列「來源為命令列之待重試」之個數), [backlogRun](輪末一併處理待補算者 { n: 本次處理之成品數, rest: 尚餘之成品數, capSec: 總時長之上限, [skipped]: 前次失敗而不重試、原因未變而未取之成品數(有者才帶), [failed]: 本次取用之待補算中失敗者之個數(有者才帶) }; 規則 R-REC-41) }
 * @param {Object} [opt={}] 輸入設定物件
 * @param {String} [opt.cmd='node g_rsi.mjs --mode fill'] 輸入補齊待補算之指令(列於待補算之後)
 * @param {String|null} [opt.stage=null] 輸入 'preDream' = 輪末之派做夢之前之一次(規則 R-REC-51:本輪之節點之求解窗後段與成員穩健性;首列標「派做夢之前」、不列擴充診斷之項,待補算與來源為命令列之待重試之列不列 —— 由做夢之後之一次列出),預設null
 * @param {String|null} [opt.retryAt=null] 輸入失敗者之重試時機之字樣(括號內)之取代,預設null(依 source:輪末為「下一次輪末重試」,其餘為「再執行補算工具時重試」);
 *   輪末之派做夢之前之一次而做夢未交付者,其失敗未記入待重試(補做夢時依計畫重算),領域層以此改為與處置相符之字樣(規則 R-REC-51)
 * @returns {Array<String>} 回傳摘要之列(0 ~ 5 列;無待算亦無待補算者為空陣列)
 * @example
 * fillLinesOf({ tasks: [], results: [], backlog: { postfit: [], ext: {} }, sec: 0 }) // => []
 */
let fillLinesOf = (r, { cmd = 'node g_rsi.mjs --mode fill', stage = null, retryAt = null } = {}) => {
    let out = []
    let all = Array.isArray(r.results) ? r.results : []
    let pre = stage === 'preDream'
    let retryText = typeof retryAt === 'string' && retryAt !== '' ? retryAt : (r.source === 'round' ? '下一次輪末重試' : '再執行補算工具時重試')
    //成員穩健性(規則 R-REC-51): 結果帶 member 者另列一列; 只有成員穩健性之項目之成品不計入首列(未計畫成員穩健性者之結果不帶 member ⇒ 首列與未加入本項時逐字相同)
    let extN = (x) => (x.ext && Array.isArray(x.ext.ok) ? x.ext.ok.length : 0) + (x.ext && Array.isArray(x.ext.failed) ? x.ext.failed.length : 0)
    //時間誤差(規則 R-EV-64): 結果帶 time 者於首列另列補入與失敗之個數(未計畫者不帶 time ⇒ 首列逐字不變)
    let res = all.filter((x) => !(x.member !== undefined && x.time === undefined && x.postfit === null && extN(x) === 0))
    if (res.length) {
        let pfOk = res.filter((x) => x.postfit === 'ok').length
        let pfBad = res.filter((x) => x.postfit === 'failed').length
        let exOk = res.reduce((s, x) => s + (x.ext && Array.isArray(x.ext.ok) ? x.ext.ok.length : 0), 0)
        let exBad = res.reduce((s, x) => s + (x.ext && Array.isArray(x.ext.failed) ? x.ext.failed.length : 0), 0)
        //重試之列只列暫時性之失敗(重跑結果相同之失敗與須重驗者不入待重試, 呼叫端另列); 重試之時機依本次之來源: 輪末之失敗 ⇒ 下一次輪末, 命令列之失敗 ⇒ 再執行補算工具時
        let tOk = res.filter((x) => x.time === 'ok').length
        let tBad = res.filter((x) => x.time === 'failed').length
        let bad = res.filter((x) => (x.postfit === 'failed' || x.time === 'failed' || (x.ext && Array.isArray(x.ext.failed) && x.ext.failed.length)) && !FILL_NO_RETRY_KINDS.includes(x.kind))
        out.push(`${pre ? '附算(派做夢之前;求解窗後段;佐證,不改 S)' : '附算(求解窗後段與擴充診斷;佐證,不改 S)'}:${res.length} 個成品;求解窗後段 成功 ${pfOk}${pfBad ? `、**失敗 ${pfBad}**` : ''}${pre && !exOk && !exBad ? '' : `;擴充診斷 補入 ${exOk} 項${exBad ? `、**失敗 ${exBad} 項**` : ''}`}${tOk || tBad ? `;時間誤差 補入 ${tOk} 個${tBad ? `、**失敗 ${tBad} 個**` : ''}` : ''};${Math.round(r.sec || 0)} 秒${bad.length ? `;失敗者(${retryText}):${strTruncate(bad.map((x) => `${String(x.nodeId).slice(0, 8)}${x.error ? `(${strTruncate(String(x.error).split('\n')[0], 80, { ellipsis: '' })})` : ''}`).join('、'), 300, { ellipsis: '' })}` : ''}`)
    }
    let mres = all.filter((x) => x.member === 'ok' || x.member === 'failed')
    if (mres.length) {
        let mOk = mres.filter((x) => x.member === 'ok').length
        let mBad = mres.length - mOk
        let nHit = mres.filter((x) => x.member === 'ok' && x.memberHit === true).length
        let badM = mres.filter((x) => x.member === 'failed' && !FILL_NO_RETRY_KINDS.includes(x.kind))
        out.push(`附算(${pre ? '派做夢之前;' : ''}成員穩健性;佐證,不改 S):${mres.length} 個成品;成功 ${mOk}${mBad ? `、**失敗 ${mBad}**` : ''};其中命中「提示(成員依賴)」${nHit} 個${res.length ? '' : `;${Math.round(r.sec || 0)} 秒`}${badM.length ? `;失敗者(${retryText}):${strTruncate(badM.map((x) => `${String(x.nodeId).slice(0, 8)}${x.error ? `(${strTruncate(String(x.error).split('\n')[0], 80, { ellipsis: '' })})` : ''}`).join('、'), 300, { ellipsis: '' })}` : ''}`)
    }
    if (pre) {
        return out
    }
    //輪末之附算一併處理待補算(規則 R-REC-41; 有 backlogRun 才列 = 本次有待補算且上限 > 0): 本次處理之成品數(含於上列之個數)與尚餘之個數; 尚餘者之各項照列於下一列之「待補算之成品」
    //  skipped(選配)= 前次失敗而不重試、原因未變而未取之成品數: 有者另註, 且不寫「已補齊」(其仍待算, 照列於「待補算之成品」); 無者不帶此鍵、該列與無此欄時逐字相同
    //  failed(選配)= 本次取用之待補算中失敗者(求解窗後段或任一診斷失敗;暫時性與重跑結果相同者皆計; 本次之範圍內之成品之失敗不計)之個數: 有者不寫「已補齊」、改註此數(失敗之內容見「附算」與「附算之失敗而不重試」之列); 無者不帶此鍵、該列與無此欄時逐字相同
    let br = r.backlogRun
    if (br && typeof br === 'object') {
        let nSk = Number.isInteger(br.skipped) && br.skipped > 0 ? br.skipped : 0
        let nFail = Number.isInteger(br.failed) && br.failed > 0 ? br.failed : 0
        out.push(`附算一併處理待補算(樹上既有之成品,依成品之先後;總時長上限 ${br.capSec} 秒):本次 ${br.n} 個成品${br.rest ? `;**尚餘 ${br.rest} 個成品**(已達上限,留待下一次輪末)` : (nSk || nFail ? '' : ';已補齊')}${nFail ? `;本次取用者中 **${nFail} 個失敗**(失敗者見「附算」與「附算之失敗而不重試」之列)` : ''}${nSk ? `;另 ${nSk} 個前次失敗而不重試、原因未變,未取(以 \`${cmd} --only <id>\` 個別處理)` : ''}`)
    }
    let bl = r.backlog || { postfit: [], ext: {} }
    let nPf = Array.isArray(bl.postfit) ? bl.postfit.length : 0
    let exParts = Object.keys(bl.ext || {}).filter((nm) => bl.ext[nm].length).map((nm) => `${nm} ${bl.ext[nm].length} 個`)
    //成員穩健性之待補算(規則 R-REC-51; 輪末之一併處理待補算不取, 只列)
    let nMem = Array.isArray(bl.member) ? bl.member.length : 0
    let nTime = Array.isArray(bl.time) ? bl.time.length : 0
    if (nPf || exParts.length || nMem || nTime) {
        out.push(`待補算之成品(不在本次之範圍;以 \`${cmd}\` 補齊,可中斷續跑):求解窗後段 ${nPf} 個${exParts.length ? `;擴充診斷 ${exParts.join('、')}` : ''}${nTime ? `;時間誤差 ${nTime} 個` : ''}${nMem ? `;成員穩健性 ${nMem} 個` : ''}`)
    }
    //輪末(source 'round')另列「來源為命令列之待重試」之個數: 輪末只自動重試來源為輪末者, 命令列之補算所留者須再執行補算工具才會重試(其中帶強制者重試時仍為強制重算); 升版前之待重試紀錄(無來源欄)一律視為命令列
    if (r.source === 'round' && Array.isArray(r.retryInfo)) {
        let nCli = r.retryInfo.filter((x) => x && x.source !== 'round').length
        if (nCli) {
            out.push(`待重試而來源為命令列者 ${nCli} 個(輪末不自動重試;以 \`${cmd}\` 重試)`)
        }
    }
    return out
}

export { planFill, registryOf, sameKey, fillSigSrcOf, postfitRowOf, postfitLineOf, fillDocOf, postfitOfFill, postfitInfoOf, memberOfFill, memberInfoOf, memberLineOf, memberKeyOf, fillLinesOf, fillBacklogSecOf, autoFillOf, FILL_SCHEMA, FILL_DIR, POSTFIT_HEAD, MEMBER_HEAD, FILL_NO_RETRY_KINDS, FILL_BACKLOG_SEC }
