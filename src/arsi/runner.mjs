import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import delay from 'wsemi/src/delay.mjs'
import chkFsResult from 'wsemi/src/chkFsResult.mjs'
import execProcessList from 'wsemi/src/execProcessList.mjs'
import fsGetAbsPath from 'wsemi/src/fsGetAbsPath.mjs'
import fsReadText from 'wsemi/src/fsReadText.mjs'
import fsWriteTextAtomic from 'wsemi/src/fsWriteTextAtomic.mjs'
import isPidAlive from 'wsemi/src/isPidAlive.mjs'
import { rsiNumOf } from './rsiNums.mjs'
import { isPlain, optOf, fnReq, fnOpt, strReq, rdOf, numReq, numOrDef } from './inputs.mjs'


//多輪執行之通用驅動(不含領域用語): 一次執行(run)連跑數輪, 每輪後回報並依條件決定是否續跑
//  「每輪幾個節點、同時幾個、一次跑幾輪」由使用端依自身設備與監督方式給定:
//    resolveRunConfig(cfg, cli) → { nodesPerRound, parallelNodes, roundsPerRun }
//      cfg  設定檔之值(可缺); cli 命令列覆寫(可缺); 皆須為正整數, parallelNodes 不大於 nodesPerRound
//  runRounds({ rounds, runRound, shouldStop, onRoundDone, log }) → { done: [各輪之結果], stopped: 提前停止之原因 | null }
//    runRound({ index })      跑一輪; 回該輪之結果物件; 結果之 halt(字串)非空 ⇒ 該輪後停止(例: 輪末回調失敗, 須人處理後才續跑)
//    shouldStop({ index, done })  每輪開始前詢問; 回非空字串 ⇒ 不再起新輪(例: 停止檔存在、額度不足、資源持續超限)
//    onRoundDone(result, { index, rounds })  每輪結束後之回調(回報、寫摘要)
//  無人值守(由排程器定時觸發同一道起跑指令)所需之三件事 —— 皆以檔案為介面, 不依賴任何常駐服務:
//    acquireRunLock(fpLock, opt)   單一執行之鎖: 同一狀態根同時只允許一次執行; 上一次尚未結束時, 本次即不啟動(鎖檔之協定見規則 R-RUN-20)
//    readEvents(fpEvents)   讀事件檔(每列一個 JSON; 只增): 起跑、每輪結束、整次執行結束、未啟動(及其原因); 附寫一列者為 ../events.mjs 之 appendEvent(須用引擎之協定件, 本層不得匯入引擎)
//      監看端(人、代理、其他程式)只須等待此檔出現新的結束類事件, 不必同時看狀態檔與行程
//    trailingFailures(events)      事件檔末尾連續失敗之輪數(起跑前自檢用: 連續失敗達上限即不再自動起跑, 等人處理)
//posInt: 正整數(數字或其數字字串, 轉為數值後使用; 排程第 595 項, K4、K7: 原 Number.isInteger 使 '4' 被當成未給); 無效回 null(用預設)
let posInt = (v) => rsiNumOf(v, 'posInt')

//停止檔(排程第 545 項; R-RUN-12): 狀態根之直下之空檔 STOP —— g_rsi.mjs 之輪次於每輪開始前(與起跑前自檢)檢查, 補算(domain.mjs 之 fill; --mode fill)之工作者於取下一個成品前檢查; 同一個檔、同一個檢查函數
//  存在 ⇒ 不再取新的(輪 / 成品); 已開始者做完; 下次執行前請刪除(本套件不代刪)
let STOP_FILE = 'STOP'

/**
 * 停止檔之路徑(狀態根之直下之 STOP; 輪次與補算共用)
 *
 * @param {String} stateRoot 輸入狀態根(settings.rsi.root)
 * @returns {String} 回傳停止檔之路徑
 * @example
 * stopFileOf('rsi') // => 'rsi/STOP'(依平台之分隔字元)
 */
let stopFileOf = (stateRoot) => path.join(stateRoot, STOP_FILE)

/**
 * 停止檔是否存在(輪次與補算共用之唯一檢查函數)
 *
 * @param {String} stateRoot 輸入狀態根(settings.rsi.root)
 * @returns {Boolean} 回傳停止檔是否存在
 * @example
 * stopFileExists('rsi') // => false
 */
let stopFileExists = (stateRoot) => fs.existsSync(stopFileOf(stateRoot))

//暫停檔(2026-12-11): 狀態根之直下之空檔 PAUSE = 停在下一個安全點(STOP 之「跑完本輪才停」語意不變):
//  輪次起跑前與每輪開始前(同 STOP)、節點階段之節點之間(不再派新節點; 已派者做完並入樹)、節點已齊而輪末鉤子(附算、做夢)之前; 補算(--mode fill / extfill)之工作者於取下一個成品前(同 STOP)
//  下次起跑(刪除暫停檔後)時接續: 節點未齊 ⇒ 接續該輪之節點(引擎之輪內續跑; 同輪號、已完成之節點不再派); 節點已齊而做夢未做 ⇒ 補做夢(R-RUN-6); 本套件不代刪
let PAUSE_FILE = 'PAUSE'

/**
 * 暫停檔之路徑(狀態根之直下之 PAUSE; 輪次與補算共用)
 *
 * @param {String} stateRoot 輸入狀態根(settings.rsi.root)
 * @returns {String} 回傳暫停檔之路徑
 * @example
 * pauseFileOf('rsi') // => 'rsi/PAUSE'(依平台之分隔字元)
 */
let pauseFileOf = (stateRoot) => path.join(stateRoot, PAUSE_FILE)

/**
 * 暫停檔是否存在(輪次與補算共用之唯一檢查函數)
 *
 * @param {String} stateRoot 輸入狀態根(settings.rsi.root)
 * @returns {Boolean} 回傳暫停檔是否存在
 * @example
 * pauseFileExists('rsi') // => false
 */
let pauseFileExists = (stateRoot) => fs.existsSync(pauseFileOf(stateRoot))

/**
 * 解析每輪節點數、同時節點數與每次執行輪數(命令列優先於設定檔,皆須為正整數〔數字字串轉為數值〕,否則用預設;cfg、cli 為 null 或非物件者視為未給)
 *
 * @param {Object} [cfg={}] 輸入設定檔之值,預設{}
 * @param {Object} [cli={}] 輸入命令列覆寫值,預設{}
 * @returns {Object} 回傳 { nodesPerRound(預設3), parallelNodes(預設為 nodesPerRound,且不大於 nodesPerRound), roundsPerRun(預設1) }
 * @example
 * let c = resolveRunConfig({ nodesPerRound: 4 }, { parallelNodes: 2 })
 * console.log(c)
 * // => { nodesPerRound: 4, parallelNodes: 2, roundsPerRun: 1 }
 */
let resolveRunConfig = (cfg = {}, cli = {}) => {
    //cfg、cli 為選填之物件(跨套件規格 V4、K3): null、非物件視為未給(原: null 於讀鍵時拋原生 TypeError)
    let cfgO = cfg !== null && typeof cfg === 'object' ? cfg : {}
    let cliO = cli !== null && typeof cli === 'object' ? cli : {}
    let pick = (k, def) => posInt(cliO[k]) || posInt(cfgO[k]) || def
    let nodesPerRound = pick('nodesPerRound', 3)
    let parallelNodes = Math.min(nodesPerRound, pick('parallelNodes', nodesPerRound))
    let roundsPerRun = pick('roundsPerRun', 1)
    return { nodesPerRound, parallelNodes, roundsPerRun }
}

/**
 * 多輪執行之通用驅動:連跑數輪,每輪前詢問是否停止、每輪後回調,結果 halt 非空即於該輪後停止
 *
 * @param {Object} opt 輸入設定物件
 * @param {Number|String} [opt.rounds=1] 輸入最多跑幾輪(非負整數或其數字字串),預設1;給了而無效(小數、負數、布林、非數字字串)reject
 * @param {Function} opt.runRound 輸入跑一輪之函數,形式 async ({ index }) → 該輪結果物件,結果之 halt 非空則於該輪後停止;非函數 reject
 * @param {Function} [opt.shouldStop=()=>null] 輸入每輪開始前之詢問函數,形式 async ({ index, done }),回傳非空字串即不再起新輪,預設回傳null;給了而非函數 reject(停止之閘不靜默失效)
 * @param {Function} [opt.onRoundDone=()=>{}] 輸入每輪結束後之回調,形式 async (result, { index, rounds }),預設空函數;非函數視為未給
 * @param {Function} [opt.log=()=>{}] 輸入記錄函數,預設空函數;非函數視為未給
 * @returns {Promise<Object>} 回傳 Promise,resolve 為 { done(各輪結果陣列), stopped(提前停止之原因字串,未提前停止為null) };輸入無效時 reject Error(invalid opt…: must be …,固定訊息、不帶輸入值),先於任何一輪
 * @example
 * let r = await runRounds({ rounds: 3, runRound: async ({ index }) => ({ index, halt: index === 1 ? '停' : null }) })
 * console.log(r)
 * // => { done: [ { index: 0, halt: null }, { index: 1, halt: '停' } ], stopped: '停' }
 */
let runRounds = async (opt) => {
    //輸入之檢測(跨套件規格 V4、§5.1、K3、K5; R-EV-54; 回傳 Promise 者以 reject 通知, 先於任何一輪):
    //  opt 非一般物件、runRound 非函數 ⇒ reject invalid opt / opt.runRound: must be …(原: 原生 TypeError); rounds 為規模(與 --rounds 同一量)⇒ 未給(undefined 或 null)= 1, 給了須為非負整數(數字字串轉為數值),
    //  否則 reject invalid opt.rounds: must be a non-negative integer(原: true ⇒ 1 輪、2.5 ⇒ 3 輪、'abc' ⇒ 0 輪仍成功); shouldStop 為停止之閘(額度不足、資源持續超限)⇒ 給了而非函數即 reject(原: 靜默無閘, null 則 TypeError);
    //  onRoundDone、log 為觀察用 ⇒ 非函數視為未給(K3)
    let o = optOf(opt)
    let runRound = fnReq(o.runRound, 'opt.runRound')
    let rounds = numReq(rdOf(o), 'rounds', 1, 'nonNegInt')
    let shouldStop = fnOpt(o.shouldStop, 'opt.shouldStop') || (() => null)
    let onRoundDone = typeof o.onRoundDone === 'function' ? o.onRoundDone : () => {}
    let log = typeof o.log === 'function' ? o.log : () => {}
    let done = []
    for (let i = 0; i < rounds; i++) {
        let why = await shouldStop({ index: i, done })
        if (why) {
            log(`不再起新輪(已跑 ${done.length} / ${rounds}): ${why}`)
            return { done, stopped: String(why) }
        }
        let r = await runRound({ index: i })
        done.push(r)
        await onRoundDone(r, { index: i, rounds })
        if (r && r.halt) {
            log(`本次執行於第 ${i + 1} / ${rounds} 輪後停止: ${r.halt}`)
            return { done, stopped: String(r.halt) }
        }
    }
    return { done, stopped: null }
}

//procNameOf, 行程之映像名(小寫); 查不到、逾時或起不來回 null。用於辨認「鎖檔之 pid 已被別的程式重用」(機器重開後常見)
//  列出全部行程約 0.5 ~ 1 秒; 系統管理服務停滯時可能不返回 ⇒ 設時限 10 秒(null 於預設之 isSameProgram 視為仍持有, 不誤接手)
//  Linux 上 Node 24 起之主執行緒名一律為 MainThread: execProcessList 已改取執行檔名; 讀不到執行檔名者(他人之行程)仍為 MainThread, 不能辨認是哪個程式 ⇒ 視同查不到
let PROC_NAME_TIMEOUT_MS = 10000
let procNameOf = (pid) => {
    try {
        let p = execProcessList({ useSync: true, timeout: PROC_NAME_TIMEOUT_MS }).find((x) => x.pid === pid)
        let name = p ? p.name.toLowerCase() : ''
        return name === '' || name === 'mainthread' ? null : name
    }
    catch (err) {
        return null
    }
}

//── 執行鎖(規則 R-RUN-20) ──
//  鎖檔內容 { pid, token, startedAt, beatAt }; token 為取得者之隨機記號, 更新與釋放皆先核對(pid 會重用, 同一行程亦可能再取一次, 不能只憑 pid)
//  鎖檔名一出現即為完整內容(先寫同夾暫存檔再硬連結), 其後之改寫一律先寫暫存檔再改名 ⇒ 他行程不會讀到空檔或半份
//  接手殘留之鎖以保護檔 <鎖檔>.takeover.<殘留原文之雜湊> 互斥: 檔名綁定所判定之那一份內容 ⇒ 各方對同一份殘留只有一方能取代; 鎖檔換新後舊保護檔自然失效
//  以上須各份原文互不相同(鎖檔、保護檔、就地釋放之內容皆帶取得者之記號): 同一份原文再次出現者, 先前之判定會誤為仍有效
let LOCK_WAIT_MS = 50 //各重試之間隔
let LOCK_RETRIES = 3 //讀取(或建立)遇占用之重試次數
let LOCK_EMPTY_MS = 5000 //空檔之寬限: 不支援硬連結之檔案系統上, 建立者可能剛開檔而未寫入
let LOCK_HOLD_MS = 1000 //等待他方之保護檔、重試刪除自己之鎖檔或保護檔之上限
let LOCK_ROUNDS = 20 //取鎖之整體重試上限(每次重試皆因鎖檔或保護檔已被他方換掉或移除)
let LOCK_TMP_MS = 3600000 //暫存檔殘留之判定: 修改時刻逾此者視為其行程已中止(寫暫存檔至就位平時只隔數毫秒); 若仍在使用(機器休眠後恢復), 其就位只會失敗或改走獨占建立, 不影響互斥

//HELD, 本行程仍持有之鎖之記號: 同一行程第二次取同一把鎖須得 running; 鎖檔所記為本行程之 pid 而記號不在其中者, 為前一個同 pid 之行程所留
let HELD = new Set()

//TAKING, 本行程此刻正在進行之接手者之記號: 保護檔所記為本行程之 pid 而記號不在其中者, 為前一個同 pid 之行程中止所留
let TAKING = new Set()

let waitSync = (ms) => delay(ms, { useSync: true })

let hash16 = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 16)

//lockOptOf, 取鎖與查鎖共用之選項(K3: 無效者用預設; K7: 數字類收數字字串)
let lockOptOf = (opt) => {
    let o = optOf(opt)
    return {
        staleMs: numOrDef(o.staleMs, 'posNum', 21600000),
        isSame: typeof o.isSameProgram === 'function' ? o.isSameProgram : (name) => name === null || /^node/.test(name),
        me: numOrDef(o.pid, 'posInt', process.pid),
    }
}

//readLockText, 讀鎖檔或保護檔之原文: { state: 'missing' } 無檔; { state: 'text', text } 讀得(含已逾寬限之空檔); { state: 'busy' } 檔在而讀不到(重試後), 或為寬限內之空檔(建立者可能尚未寫入)
//  修改時刻在將來者亦算寬限內(時鐘調整; 寧可等人處理, 不誤刪他方之鎖)
let readLockText = (fp) => {
    for (let i = 0; ; i++) {
        try {
            let text = fs.readFileSync(fp, 'utf8')
            return text === '' && Date.now() - fs.statSync(fp).mtimeMs < LOCK_EMPTY_MS ? { state: 'busy' } : { state: 'text', text }
        }
        catch (err) {
            if (err && err.code === 'ENOENT') {
                return { state: 'missing' }
            }
            if (i >= LOCK_RETRIES) {
                return { state: 'busy' }
            }
        }
        waitSync(LOCK_WAIT_MS)
    }
}

//parseLock, 鎖檔或保護檔之原文 → 其紀錄; 不可解析、非一般物件或無整數 pid 者回 null(= 無持有者)
let parseLock = (text) => {
    try {
        let j = JSON.parse(text)
        return isPlain(j) && Number.isInteger(j.pid) ? j : null
    }
    catch (err) {
        return null
    }
}

let rmQuiet = (fp) => {
    try {
        fs.rmSync(fp, { force: true })
    }
    catch (err) {}
}

//lookOwn, 重讀鎖檔或保護檔並核對記號: { own } 仍為自己所寫者(其紀錄); { own: null, isBusy } 讀不到(isBusy 為真), 或已移除、已換成他方所寫者
let lookOwn = (fp, token) => {
    let r = readLockText(fp)
    let j = r.state === 'text' ? parseLock(r.text) : null
    return { own: j && j.token === token ? j : null, isBusy: r.state === 'busy' }
}

//dropOwn, 移除自己之鎖檔(釋放)或保護檔(放棄接手); 先核對記號, 不是自己所寫者不動; 不拋錯
//  讀不到(他程式獨占開著)或刪不掉(他程式以不允許刪除之方式開著)者依經過時間重試; 單次失敗本身即可能耗時約 100 毫秒, 故不以次數計
//  讀得而仍刪不掉 ⇒ 就地改寫為無持有者之內容(此時刪除與改名不成而寫入可成), 他程式關閉該檔後他行程即可接手; 只留原內容者, 他行程會被擋到本行程結束
//  內容帶記號: 固定之字串會使同一份原文再次出現, 他方對前一份所作之判定即誤為仍有效
let dropOwn = (fp, token) => {
    let s = null
    for (let t0 = performance.now(); performance.now() - t0 < LOCK_HOLD_MS;) {
        s = lookOwn(fp, token)
        if (!s.own && !s.isBusy) {
            return
        }
        if (s.own) {
            try {
                fs.rmSync(fp, { force: true })
                return
            }
            catch (err) {}
        }
        waitSync(LOCK_WAIT_MS)
    }
    if (s && s.own) {
        try {
            fs.writeFileSync(fp, JSON.stringify({ released: token }))
        }
        catch (err) {}
    }
}

//putNew, 以完整內容建立 fp: 成功回 true, 已存在回 false; 其他錯誤於占用類重試後拋原錯誤。暫存檔一律移除(未取得者不在日誌夾留檔)
//  不能硬連結者(檔案系統不支援)退為獨占建立; Windows 上同名檔正在刪除時兩者皆得占用類錯誤 ⇒ 短重試
let putNew = (fp, text) => {
    let fpTmp = `${fp}.${crypto.randomUUID()}.tmp`
    try {
        fs.writeFileSync(fpTmp, text, { flag: 'wx' })
        for (let i = 0; ; i++) {
            try {
                fs.linkSync(fpTmp, fp)
                return true
            }
            catch (err) {
                if (err && err.code === 'EEXIST') {
                    return false
                }
            }
            try {
                fs.writeFileSync(fp, text, { flag: 'wx' })
                return true
            }
            catch (err) {
                if (err && err.code === 'EEXIST') {
                    return false
                }
                if (i >= LOCK_RETRIES || !(err && ['EPERM', 'EACCES', 'EBUSY'].includes(err.code))) {
                    throw err
                }
            }
            waitSync(LOCK_WAIT_MS)
        }
    }
    finally {
        rmQuiet(fpTmp)
    }
}

//rmLeft, 接手成功後清除本鎖之殘留; 檔名去掉 <鎖檔名>. 後須整段符合下列之一(只比對開頭會誤刪他檔)
//  保護檔 takeover.<16 位十六進位>: 其鍵綁定舊內容, 鎖檔換新後皆已失效 ⇒ 一律移除
//  暫存檔(建立鎖檔與保護檔者〔putNew〕、改寫鎖檔者〔wsemi fsWriteTextAtomic: <pid>-<時刻>-<隨機碼>〕): 他方可能正在使用 ⇒ 只移除修改時刻逾 1 小時者
let RE_GUARD = /^takeover\.[0-9a-f]{16}$/
let RE_TMP = /^((takeover\.[0-9a-f]{16}\.)?[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}|\d+-[0-9a-z]{8,9}-[0-9a-z]{0,4})\.tmp$/
let rmLeft = (fpLock) => {
    let fd = path.dirname(fpLock)
    let head = `${path.basename(fpLock)}.`
    let names = []
    try {
        names = fs.readdirSync(fd).filter((f) => f.startsWith(head))
    }
    catch (err) {}
    for (let f of names) {
        let tail = f.slice(head.length)
        try {
            if (RE_GUARD.test(tail) || (RE_TMP.test(tail) && Date.now() - fs.statSync(path.join(fd, f)).mtimeMs > LOCK_TMP_MS)) {
                rmQuiet(path.join(fd, f))
            }
        }
        catch (err) {}
    }
}

//writeOver, 蓋上鎖檔, 回是否成功。唯讀屬性之檔於 Windows 上不能被取代 ⇒ 解除後再試一次(只在失敗而確為唯讀時; 占用所致之失敗已於寫入時重試, 不再重來)
let writeOver = (fpLock, text) => {
    let r = fsWriteTextAtomic(fpLock, text, { retries: 10 })
    if (r.error && ['EPERM', 'EACCES'].includes(r.error.code)) {
        try {
            let mode = fs.statSync(fpLock).mode
            if (!(mode & 0o200)) {
                fs.chmodSync(fpLock, mode | 0o200)
                r = fsWriteTextAtomic(fpLock, text, { retries: 10 })
            }
        }
        catch (err) {}
    }
    return !r.error
}

//replaceLock, 已建成保護檔者取代殘留之鎖: 由第 1 層起逐一重讀其下各層(below: 各層之 { fp, text }), 最後重讀鎖檔, 皆逐字仍為所判定之原文才蓋上(不先刪, 鎖檔名不出現空窗)
//  其下各層須全部核對: 保護檔之持有者寫不進鎖檔時會自行移除其保護檔再結束, 讀得其原文之後才判定其已死者, 該層可能已空出而由第三方重建; 只核對前一層, 會漏掉前一層之死者建成時尚未核對更下一層者
//  核對通過後即不再變動: 已死者不會再移除或改寫自己之保護檔, 除取得者外無人移除他人之保護檔, 而取得者移除之前鎖檔已換成其內容(故鎖檔最後讀)
//  放棄者之保護檔須移除或改寫為無持有者之內容(dropOwn): 留著原內容者, 本行程仍在執行之期間他行程恆得 running
//  回 'taken' 取得; 'busy' 讀不到或寫不進(視為占用); 'changed' 已非該原文或已不在(他方已處理)
let replaceLock = (fpLock, text, below, fpGuard, rec) => {
    for (let x of [...below, { fp: fpLock, text }]) {
        let r = readLockText(x.fp)
        if (r.state !== 'text' || r.text !== x.text) {
            dropOwn(fpGuard, rec.token)
            return r.state === 'busy' ? 'busy' : 'changed'
        }
    }
    if (!writeOver(fpLock, JSON.stringify(rec))) {
        dropOwn(fpGuard, rec.token)
        return 'busy'
    }
    rmLeft(fpLock)
    return 'taken'
}

//waitGuard, 他方之保護檔已在時之等待: 回 { dead: 原文 } 持有者已不在(由下一層接手); { out: 'changed' } 鎖檔已非所判定之原文或保護檔已移除; { out: 'busy' } 持有者仍在
//  所記為本方之 pid 者只看記號(同鎖檔之規則): 不屬本行程此刻正在進行之接手者, 即為前一個同 pid 之行程所留
//  映像名只於逾時後查一次(查詢約 0.5 ~ 1 秒; 且此時本方未持有任何保護檔)
let waitGuard = (fpLock, text, fpGuard, { isSame, me }) => {
    for (let t0 = performance.now(); ;) {
        let g = readLockText(fpGuard)
        if (g.state === 'missing') {
            return { out: 'changed' }
        }
        let j = g.state === 'text' ? parseLock(g.text) : null
        if (g.state === 'text' && !(j && (TAKING.has(j.token) || (j.pid !== me && isPidAlive(j.pid))))) {
            return { dead: g.text }
        }
        let r = readLockText(fpLock)
        if (r.state === 'missing' || (r.state === 'text' && r.text !== text)) {
            return { out: 'changed' }
        }
        if (performance.now() - t0 >= LOCK_HOLD_MS) {
            return j && !isSame(procNameOf(j.pid)) ? { dead: g.text } : { out: 'busy' }
        }
        waitSync(LOCK_WAIT_MS)
    }
}

//takeOver, 接手殘留之鎖(text 為判定時讀得之原文); 回值同 replaceLock
//  持有保護檔者亦可能中止: 其保護檔不得刪除或改名(兩方同時清除時會清到對方剛建者), 改以其原文之雜湊為鍵再建一層 ⇒ 每一層同樣只有一方能建成
//  保護檔無持有者紀錄時(不能硬連結處寫到一半, 或放棄者就地改寫), 其原文不足以區別各層 ⇒ 以前一層之鍵再取雜湊
let takeOver = (fpLock, text, rec, o) => {
    let guard = JSON.stringify({ pid: rec.pid, token: rec.token })
    let below = []
    TAKING.add(rec.token)
    try {
        for (let key = hash16(text); ;) {
            let fpGuard = `${fpLock}.takeover.${key}`
            if (putNew(fpGuard, guard)) {
                return replaceLock(fpLock, text, below, fpGuard, rec)
            }
            let w = waitGuard(fpLock, text, fpGuard, o)
            if (w.out) {
                return w.out
            }
            below.push({ fp: fpGuard, text: w.dead })
            key = hash16(parseLock(w.dead) ? w.dead : key)
        }
    }
    finally {
        TAKING.delete(rec.token)
    }
}

//holderOf, 由鎖檔之原文判定持有者: 仍持有 ⇒ 未取得之結果; 殘留(行程已不在、pid 已被別的程式重用、內容損壞、逾寬限之空檔、前一個同 pid 之行程所留)⇒ null
let holderOf = (text, { staleMs, isSame, me }) => {
    let j = parseLock(text)
    if (!j) {
        return null
    }
    let isHeld = HELD.has(j.token)
    if (!isHeld && (j.pid === me || !isPidAlive(j.pid) || !isSame(procNameOf(j.pid)))) {
        return null
    }
    let beat = Date.parse(j.beatAt || j.startedAt || '')
    let why = !isHeld && Number.isFinite(beat) && Date.now() - beat > staleMs ? 'stale' : 'running'
    return { ok: false, why, pid: j.pid, startedAt: j.startedAt || null, beatAt: j.beatAt || null }
}

//heldLock, 取得後之 { ok, release, beat }: 兩者皆先重讀並核對記號, 不符(已被移除或換成他方之鎖)即不動檔
let heldLock = (fpLock, token) => {
    HELD.add(token)
    return {
        ok: true,
        release: () => {
            HELD.delete(token)
            dropOwn(fpLock, token)
        },
        beat: () => {
            let { own } = lookOwn(fpLock, token)
            if (own) {
                fsWriteTextAtomic(fpLock, JSON.stringify({ ...own, beatAt: new Date().toISOString() }))
            }
        },
    }
}

/**
 * 取得單一執行之鎖(同一狀態根同時只允許一次執行)
 *
 * 鎖檔內容為 { pid, token, startedAt, beatAt },token 為取得者之隨機記號:更新與釋放皆先核對記號,只動自己之鎖。同一行程於持有期間再取同一把鎖者得 running。
 * 鎖檔之行程已不在、其 pid 已被別的程式重用、或內容損壞時視為殘留而接手(唯讀者解除唯讀);鎖檔所記為本方 pid 而記號不屬本行程者亦同。接手以同夾之保護檔 <鎖檔>.takeover.<雜湊> 互斥,同時接手者只有一方取得;完成後移除保護檔與同一鎖檔逾 1 小時之暫存檔。
 * 空檔於 5 秒內視為建立中(running),逾時才視為殘留;鎖檔存在而讀不到或寫不進者(重試後)亦為 running,pid 等為 null。
 * 釋放時之鎖檔、放棄接手時自己之保護檔,被他程式開著而讀不到或刪不掉者重試至多 1 秒;仍刪不掉則就地改寫為無持有者之內容,他程式關閉該檔後他行程即可接手,不必等本行程結束。
 * fpLock 非非空字串、opt 非一般物件(null、undefined 視為未給)⇒ 同步拋 invalid fpLock / opt: must be …(固定訊息;先於任何副作用);鎖檔夾無法建立或寫入者拋原錯誤。
 *
 * @param {String} fpLock 輸入鎖檔路徑,資料夾不存在時自動建立;相對路徑以取鎖當下之工作目錄定案,其後之 release、beat 仍動同一檔
 * @param {Object} [opt={}] 輸入設定物件,預設{}
 * @param {Number|String} [opt.staleMs=21600000] 輸入心跳逾此毫秒視為疑似卡住,正數或其數字字串,無效者用預設,預設21600000(6 小時)
 * @param {Function} [opt.isSameProgram] 輸入判斷鎖檔 pid 是否仍為本程式之函數,形式 (name) → Boolean,預設為映像名為null或以 node 開頭
 * @param {Number|String} [opt.pid] 輸入本方 pid(測試用),正整數或其數字字串,無效者用預設,預設process.pid
 * @returns {Object} 取得時回傳 { ok: true, release(只刪自己的鎖,不拋錯), beat(更新心跳,不拋錯) };未取得回傳 { ok: false, why: 'running'(仍在執行)或 'stale'(行程仍在而心跳逾時,不接手), pid, startedAt, beatAt }
 * @example
 * let lock = acquireRunLock('./state/run.lock')
 * if (lock.ok) {
 *     lock.beat()
 *     lock.release()
 * }
 */
let acquireRunLock = (fpLock, opt = {}) => {
    //輸入之檢測(§5.1、V4; 同步且有副作用者 ⇒ 先於任何副作用拋固定訊息): fpLock 須為非空字串(原: 非字串於 mkdirSync 前之 path.dirname 拋原生 TypeError)、opt 本身須為一般物件(null、undefined 視為未給)
    strReq(fpLock, 'fpLock')
    let o = lockOptOf(opt)
    //相對路徑以取鎖當下之工作目錄定案(規則 R-PKG-18): release、beat 於其後才動鎖檔, 行程改變工作目錄不影響去處
    fpLock = fsGetAbsPath(fpLock)
    let busy = { ok: false, why: 'running', pid: null, startedAt: null, beatAt: null }
    fs.mkdirSync(path.dirname(fpLock), { recursive: true })
    let now = new Date().toISOString()
    let rec = { pid: o.me, token: crypto.randomUUID(), startedAt: now, beatAt: now }
    for (let i = 0; i < LOCK_ROUNDS; i++) {
        if (putNew(fpLock, JSON.stringify(rec))) {
            return heldLock(fpLock, rec.token)
        }
        let r = readLockText(fpLock)
        if (r.state === 'busy') {
            return busy
        }
        if (r.state === 'missing') {
            continue
        }
        let holder = holderOf(r.text, o)
        if (holder) {
            return holder
        }
        let t = takeOver(fpLock, r.text, rec, o)
        if (t === 'taken') {
            return heldLock(fpLock, rec.token)
        }
        if (t === 'busy') {
            return busy
        }
    }
    return busy
}

/**
 * 只看不動:鎖檔所記之執行是否仍在進行(供起跑包裝在產生子行程之前先判斷,以免覆寫進行中那一次之 pid 檔與日誌路徑)
 *
 * 鎖檔存在而讀不到(重試後)、或為 5 秒內之空檔(建立者可能尚未寫入)者,無法證明未執行 ⇒ running 為 true 而 pid、startedAt、beatAt 為 null。
 * fpLock 非非空字串、opt 非一般物件(null、undefined 視為未給)⇒ 同步拋 invalid fpLock / opt: must be …(原: 無效之路徑回 running 為 false, 使守門靜默放行)。
 *
 * @param {String} fpLock 輸入鎖檔路徑
 * @param {Object} [opt={}] 輸入設定物件,預設{}
 * @param {Number|String} [opt.staleMs=21600000] 輸入心跳逾此毫秒視為疑似卡住,正數或其數字字串,無效者用預設,預設21600000(6 小時)
 * @param {Function} [opt.isSameProgram] 輸入判斷鎖檔 pid 是否仍為本程式之函數,形式 (name) → Boolean,預設為映像名為null或以 node 開頭
 * @returns {Object} 回傳 { running, stale, pid, startedAt, beatAt };無鎖檔、內容損壞、行程已不在或 pid 已被別的程式重用時 running 為 false
 * @example
 * let s = peekRunLock('./state/run.lock')
 * console.log(s.running)
 */
let peekRunLock = (fpLock, opt = {}) => {
    //輸入之檢測(§5.1、V4): fpLock 須為非空字串、opt 須為一般物件(null、undefined 視為未給); 原: 非字串者於讀檔時拋錯而被吞 ⇒ 回 running = false(「輪次進行中不得執行」之守門於無效之路徑下靜默放行)
    strReq(fpLock, 'fpLock')
    let { staleMs, isSame } = lockOptOf(opt)
    let r = readLockText(fpLock)
    if (r.state !== 'text') {
        return { running: r.state === 'busy', stale: false, pid: null, startedAt: null, beatAt: null }
    }
    let j = parseLock(r.text)
    if (!j) {
        return { running: false, stale: false, pid: null, startedAt: null, beatAt: null }
    }
    let info = { pid: j.pid, startedAt: j.startedAt || null, beatAt: j.beatAt || null }
    if (!isPidAlive(j.pid) || !isSame(procNameOf(j.pid))) {
        return { running: false, stale: false, ...info }
    }
    let beat = Date.parse(j.beatAt || j.startedAt || '')
    return { running: true, stale: Number.isFinite(beat) && Date.now() - beat > staleMs, ...info }
}

//readEvents, 讀事件檔(檔案不存在為空陣列; 壞列略過; 存在而讀不到者拋錯)
/**
 * 讀事件檔(檔首之 BOM 略過;壞列與非一般物件之列〔null、數字、字串、陣列〕略過;fpEvents 非非空字串者同步拋 invalid fpEvents: must be a non-empty string)
 *
 * 檔案不存在者回傳空陣列;存在而讀不到者(無權限、被占用、為資料夾等)拋 can not read the events file(固定訊息、不帶路徑;系統錯誤碼在 code)
 *
 * @param {String} fpEvents 輸入事件檔路徑
 * @returns {Array} 回傳事件物件陣列
 * @example
 * let events = readEvents('./state/events.jsonl')
 */
let readEvents = (fpEvents) => {
    //輸入之檢測(§5.1): fpEvents 須為非空字串(原: 非字串者於讀檔時拋錯而被吞 ⇒ 回 [] ⇒ trailingFailures 為 0 ⇒ 「連續失敗達上限不再自動起跑」之守門靜默放行)
    strReq(fpEvents, 'fpEvents')
    //只有檔案不存在才是「沒有事件」; 其餘之讀取失敗拋錯(規則 R-EV-65; 原: 一律回 [] ⇒ 連續失敗數為 0 ⇒ 同一守門於事件檔讀不到時靜默放行)
    let r = fsReadText(fpEvents)
    if (r.error && r.error.code === 'ENOENT') {
        return []
    }
    let out = []
    //檔首之 BOM(以他程式編輯過之事件檔)去除, 否則第一列不是有效之 JSON 而被當成壞列略過
    for (let l of chkFsResult(r, 'can not read the events file').replace(/^\u{FEFF}/u, '').split('\n')) {
        if (!l.trim()) {
            continue
        }
        try {
            let e = JSON.parse(l)
            //非一般物件之列(`null`、數字、字串、陣列)視為壞列略過(原: 照收 ⇒ trailingFailures 讀 `e.event` 時 null 拋原生 TypeError)
            if (isPlain(e)) {
                out.push(e)
            }
        }
        catch (err) {}
    }
    return out
}

//trailingFailures, 事件檔末尾連續失敗之輪數: 自末尾往前數 event === 'round-done' 且 ok === false(或 'run-failed')者, 遇成功之一輪即止
//  'skipped'、'run-start'、'run-done' 不計也不打斷(未啟動不是失敗)
/**
 * 計算事件檔末尾連續失敗之輪數
 *
 * 自末尾往前數 event 為 'round-done' 且 ok 為 false(或 event 為 'run-failed')者,遇成功之一輪即止。events 非陣列者拋 invalid events: must be an array of event objects;非一般物件之元素略過。
 *
 * @param {Array} events 輸入事件物件陣列(如 readEvents 之回傳)
 * @returns {Number} 回傳連續失敗數
 * @example
 * let n = trailingFailures([{ event: 'round-done', ok: false }, { event: 'round-done', ok: false }])
 * console.log(n)
 * // => 2
 */
let trailingFailures = (events) => {
    //輸入之檢測(§5.1): events 須為陣列(原: 非陣列者 `events.length` 為 undefined ⇒ 迴圈不進入 ⇒ 回 0 ⇒ 「連續失敗達上限即不再自動起跑」之守門靜默放行; null 則原生 TypeError); 非一般物件之元素視為壞列略過
    if (!Array.isArray(events)) {
        throw new Error('invalid events: must be an array of event objects')
    }
    let n = 0
    for (let i = events.length - 1; i >= 0; i--) {
        let e = events[i]
        if (!isPlain(e)) {
            continue
        }
        if (e.event === 'round-done') {
            if (e.ok === false) {
                n++
            }
            else {
                break
            }
        }
        else if (e.event === 'run-failed') {
            n++
        }
    }
    return n
}

//planGateOf, 起一輪之前依乾跑之計畫判斷是否起跑(規則 R-RUN-9; 不含領域用語: 只看數目)
//  一般輪次: 計畫 0 個節點、無閘門拒絕、無待重審之節點、無認領中之節點 ⇒ 不起(reason 'frontier-empty'): 起了只得一個空輪(耗一個輪號、輪末鉤子無可審計而略過做夢、記為失敗輪)
//  只做夢輪次(主控明示要求): 計畫須為 0 個節點且無待重審之節點、無認領中之節點(否則 reason 'dream-only-busy': 有節點可執行、待重審或待回收時起一般輪次即可, 做夢照常)
//    只做夢輪次之計畫不含補位之載體(呼叫端以不排補位之專案求乾跑與正式起輪之計畫; 規則 R-RUN-9 ④)⇒ nItems 只計前緣之方向; 本函數不辨計畫項之來源
//  認領中之節點(planned / running): 乾跑之計畫視之為已占用, 而正式之探索於開始時先回收遺留(認領者行程已死)之認領、使其可重新計畫 ⇒ 一般輪次須照起(讓正式之探索回收), 否則遺留之認領永遠不被回收
/**
 * 起一輪之前,依乾跑之計畫判斷是否起跑
 *
 * 一般輪次於「計畫 0 個節點、無閘門拒絕、無待重審之節點、無認領中之節點」時不起(前緣為空);只做夢輪次(明示要求)只在「計畫 0 個節點、無待重審之節點、無認領中之節點」時起(只做夢輪次之計畫由呼叫端以不排補位之專案求得,故只含前緣之方向)。
 * opt 非物件者視為 {}(依跨套件規格 K3),其各數目欄非正整數者視為 0。
 *
 * @param {Object} [opt={}] 輸入設定物件,預設{}
 * @param {Boolean} [opt.dreamOnly=false] 輸入是否為明示要求之只做夢輪次,須嚴格為 true,預設false
 * @param {Number} [opt.nItems=0] 輸入乾跑之計畫之節點數,非正整數視為 0,預設0
 * @param {Number} [opt.nRejected=0] 輸入乾跑時被閘門拒絕之計畫項數,非正整數視為 0,預設0
 * @param {Number} [opt.nReaudit=0] 輸入待重審(上一輪判重做後之新交付)之節點數,非正整數視為 0,預設0
 * @param {Number} [opt.nClaimed=0] 輸入認領中(planned / running)之節點數,非正整數視為 0,預設0
 * @param {Number} [opt.nResume=0] 輸入可接續之輪數(引擎之輪內續跑:已開而未完成之輪,含節點皆已完成而未結輪者),非正整數視為 0,預設0;一般輪次有者照起(接續該輪),只做夢輪次不受理
 * @returns {Object} 可起跑回傳 { go: true };不起回傳 { go: false, reason: 'frontier-empty' 或 'dream-only-busy', detail: 說明文字 }
 * @example
 * let g = planGateOf({ nItems: 0 })
 * console.log(g.go, g.reason)
 * // => false frontier-empty
 * console.log(planGateOf({ dreamOnly: true, nItems: 0 }))
 * // => { go: true }
 */
let planGateOf = (opt = {}) => {
    let o = opt && typeof opt === 'object' ? opt : {}
    let cnt = (v) => (Number.isInteger(v) && v > 0 ? v : 0)
    let nItems = cnt(o.nItems)
    let nRejected = cnt(o.nRejected)
    let nReaudit = cnt(o.nReaudit)
    let nClaimed = cnt(o.nClaimed)
    //可接續之輪(2026-12-11; 未給 = 0 ⇒ 判定與改前逐字相同): 一般輪次照起(由正式之探索接續該輪); 只做夢輪次不受理(先接續)
    let nResume = cnt(o.nResume)
    if (o.dreamOnly === true) {
        if (nResume > 0) {
            return { go: false, reason: 'dream-only-busy', detail: `不受理只做夢輪次:有 ${nResume} 個已開而未完成之輪(暫停或中斷)—— 先起一般輪次接續之` }
        }
        if (nItems > 0 || nReaudit > 0 || nClaimed > 0) {
            return { go: false, reason: 'dream-only-busy', detail: `不受理只做夢輪次:下一輪之計畫有 ${nItems} 個節點、待重審之節點 ${nReaudit} 個、認領中之節點 ${nClaimed} 個 —— 起一般輪次即可(做夢照常;認領中者由正式之探索先回收);要先讓做夢重新彙整者,先把前緣之提案結案` }
        }
        return { go: true }
    }
    if (nItems === 0 && nRejected === 0 && nReaudit === 0 && nClaimed === 0 && nResume === 0) {
        return { go: false, reason: 'frontier-empty', detail: '前緣為空:下一輪之計畫為 0 個節點,亦無待重審之節點、認領中之節點' }
    }
    return { go: true }
}

//roundOkOf, 一輪是否算成功(事件 round-done 之 ok; 事件檔末尾之連續失敗計數據此):
//  一般輪次: 有節點執行成功且輪末回調未失敗(原判定)
//  只做夢輪次: 做夢已交付且輪末回調未失敗(本來就沒有節點, 不以節點數判)
/**
 * 判定一輪是否算成功(事件 round-done 之 ok)
 *
 * @param {Object} [opt={}] 輸入設定物件,預設{}
 * @param {Boolean} [opt.dreamOnly=false] 輸入是否為只做夢輪次,預設false
 * @param {Number} [opt.nExecuted=0] 輸入本輪執行成功之節點數,預設0
 * @param {Boolean} [opt.hookFailed=false] 輸入輪末回調是否失敗,預設false
 * @param {Boolean} [opt.delivered=false] 輸入做夢是否已交付(只做夢輪次才看),預設false
 * @returns {Boolean} 回傳該輪是否算成功
 * @example
 * console.log(roundOkOf({ nExecuted: 3, hookFailed: false }))
 * // => true
 * console.log(roundOkOf({ dreamOnly: true, nExecuted: 0, delivered: true }))
 * // => true
 */
let roundOkOf = (opt = {}) => {
    let o = opt && typeof opt === 'object' ? opt : {}
    if (o.hookFailed === true) {
        return false
    }
    if (o.dreamOnly === true) {
        return o.delivered === true
    }
    return Number.isInteger(o.nExecuted) && o.nExecuted > 0
}


export { runRounds, resolveRunConfig, acquireRunLock, peekRunLock, readEvents, trailingFailures, planGateOf, roundOkOf, STOP_FILE, stopFileOf, stopFileExists, PAUSE_FILE, pauseFileOf, pauseFileExists }
export default runRounds
