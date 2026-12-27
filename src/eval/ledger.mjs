import fs from 'fs'
import path from 'path'
import iseint from 'wsemi/src/iseint.mjs'
import { P, bytesAs, assertIntrinsics } from './intrinsics.mjs'
import { normUnit, isNotionalAt } from './unit.mjs'

const { ObjectFreeze, NumberCtor, NumberIsInteger, MathImul, ErrorCtor, TypedArrayPrototypeGetLength, TypedArrayPrototypeGetToStringTag, Int8ArrayCtor, Uint8ArrayCtor, Uint16ArrayCtor, Int32ArrayCtor, Uint32ArrayCtor, Float32ArrayCtor, Float64ArrayCtor } = P


//訂單帳本之載入: 讀 ledgerBuild 產出之二進位欄, 並建「依出場棒排序」之輔助欄(供「某時點以前已結之單」之統計以二分搜尋取得)
//  回傳 L: { meta, n(策略數), nBars, off/ent/ext/pnl(依進場棒升冪之逐單欄), xoff/xExt/xPnlCum/xWinCum(依出場棒升冪之已結單欄; Cum 為策略內前綴和), 靜態欄, fac(因子序列欄; 用到才讀), seriesNames / ser(外部序列之名稱與欄; 欄用到才讀) }
//readBin, 讀檔為定型陣列(規則 R-EV-35 ②): fac / ser 為延遲讀取, 首次讀取發生於挑選函數呼叫 ctx.factor / ctx.series 之期間
//  ⇒ 只用載入時擷取之參照(bytesAs: 擷取之建構子與 set; 不經 ArrayBuffer.prototype.slice 與其 species 建構子); 延遲讀取之兩欄傳入擷取之建構子(不以全域名稱取用)
//  且延遲讀取之前先比對內建物件(lazyCheck): Node 之 fs.readFileSync 本身會經可被改寫之 %TypedArray%.prototype.byteLength 與 Buffer.allocUnsafe 取得讀入用之緩衝區,
//  被改時拒讀(拋 EVAL_INTEGRITY; 未讀入, 下次取用再試)—— 讀檔為同步, 比對通過後至讀完之間不會執行模組之程式
//  其餘各欄於 loadLedger 呼叫當下讀入(命令列於讀帳本前先比對內建物件; 見 src/cli/eval.mjs)
let readBin = (fp, Ctor) => bytesAs(fs.readFileSync(fp), Ctor)
//metaIdOf, 帳本之識別(規則 R-EV-65): meta.json 之檔案編號與修改時刻(取 bigint 之值: 檔案編號逾 2^53 者不失真、修改時刻至奈秒); 讀不到者 null
//  buildLedger 先刪 meta.json、寫完各欄後最後才寫入 meta.json ⇒ 重建中讀不到、重建後與載入時不同
let metaIdOf = (fp) => {
    try {
        let s = fs.statSync(fp, { bigint: true })
        return `${s.ino}|${s.mtimeNs}`
    }
    catch (err) {
        return null
    }
}

/**
 * 載入訂單帳本資料夾(由 buildLedger 產出之 meta.json 與二進位欄), 並建立依出場棒排序之已結單欄
 * K 線欄 px.f64 有此檔者須恰為 5 × K 棒數個 float64(否則拋 invalid px.f64: must be … 之錯誤, 請重建帳本); 無此檔(舊帳本)者 px 為 null
 * 載入後帳本夾被重建或替換者, 其後首次存取 L.fac 或 L.ser 拋 invalid ledger: must not be rebuilt or replaced after it is loaded (請重新載入帳本)(其餘各欄於載入時已讀入)
 * 因子序列欄 fac 為延遲讀取(首次存取 L.fac 才載入; 無檔者為 null); 外部序列欄 ser 同(首次存取 L.ser 才載入; 無檔者為 null), 其名稱 seriesNames 取自 meta.seriesNames(舊帳本無此欄者為空陣列)
 * 基礎單位(規則 R-EV-43; 選配): 帳本有 unit.f64 與 meta.unit 者另帶 unitN(Float64Array(nBars); 每根棒之基礎單位名義, 收盤為缺值之棒為 NaN)與 unit(交易規則、緩衝、研究用本金); 只有其一或不合者拋 invalid unit.f64 / meta.unit… 之錯誤; 無者不帶此二欄
 *
 * @param {String} dir 輸入帳本資料夾路徑
 * @returns {Object} 回傳帳本物件L, 含 dir、meta、n(策略數)、nBars、barsPerDay、逐單欄(off、ent、ext、pnl)、靜態欄(mode、tp、sl、nKeys、lv、fitNt、cls、keyOff、keyIdx、keyNames、px、keySym、keyTh、keyOr; px、keySym、keyTh、keyOr 於無檔時為 null)、依出場棒升冪之已結單欄(xoff、xExt、xPnlCum、xWinCum)、延遲讀取之 fac 與外部序列(seriesNames、延遲讀取之 ser); 帳本帶基礎單位者另含 unitN(Float64Array(nBars))與 unit(meta.unit 之正規化)
 * @example
 * let L = loadLedger('./data/ledger/eval')
 */
let loadLedger = (dir) => {
    //入口比對(規則 R-EV-35 ②): 讀帳本之一般寫法(JSON.parse、push、sort、length 等)須在比對之後; 呼叫端之前可能已載入模組
    assertIntrinsics('ledger-load')
    let fpMeta = path.join(dir, 'meta.json')
    //載入時之識別(先於讀 meta.json: 其間被重建者, 其後之核對為不同而拋錯, 不致把新帳本之識別配上舊內容)
    let metaId = metaIdOf(fpMeta)
    let meta = JSON.parse(fs.readFileSync(fpMeta, 'utf8'))
    //px, K 線欄(開高低收量逐棒五個值; px[i * 5 + 0..4]; 規則 R-EV-36): 有此檔者須恰為 5 × K 棒數個 float64(位元組數 = 5 × 8 × nBars), 否則拋錯請重建帳本
    //  截短之欄使 ctx.market / api.market 於缺尾處回 NaN 而不拋錯; 無此檔(舊帳本)者為 null(取用時拋「帳本無 K 線欄」); 因子欄與外部序列欄為延遲讀取, 其長度於取用時核對(evalCore.mjs 之 factorAt / seriesAt)
    //  核對之位元組數即實際使用之位元組(讀入一次、核對該份、再轉為 Float64Array; 不先 stat 再讀: 兩次之間檔案被重建者核對與使用不同份; 非 8 之倍數者不致由定型陣列建構子拋出不指明欄名之錯誤)
    //  meta.nBars 須為非負整數(小數、數字字串使乘積可通過核對而於其後建評估器時拋不指明欄名之錯誤); 錯誤訊息不帶值與路徑(跨套件規格〈輸入參數之檢測機制〉§6 V19、V20)
    let fpPx = path.join(dir, 'px.f64')
    let px = null
    if (fs.existsSync(fpPx)) {
        let bufPx = fs.readFileSync(fpPx)
        if (!Number.isInteger(meta.nBars) || meta.nBars < 0 || TypedArrayPrototypeGetLength(bufPx) !== 40 * meta.nBars) {
            throw new Error('invalid px.f64: must be 5 * meta.nBars float64 values (請重建帳本)')
        }
        px = bytesAs(bufPx, Float64Array)
    }
    let L = {
        dir,
        meta,
        n: meta.nStrategies,
        nBars: meta.nBars,
        barsPerDay: Math.round(24 / meta.barHours),
        off: readBin(path.join(dir, 'off.u32'), Uint32Array),
        ent: readBin(path.join(dir, 'ent.i32'), Int32Array),
        ext: readBin(path.join(dir, 'ext.i32'), Int32Array),
        pnl: readBin(path.join(dir, 'pnl.f32'), Float32Array),
        mode: readBin(path.join(dir, 'mode.i8'), Int8Array),
        tp: readBin(path.join(dir, 'tp.f32'), Float32Array),
        sl: readBin(path.join(dir, 'sl.f32'), Float32Array),
        nKeys: readBin(path.join(dir, 'nKeys.u8'), Uint8Array),
        lv: readBin(path.join(dir, 'lv.i32'), Int32Array),
        fitNt: readBin(path.join(dir, 'fitNt.i32'), Int32Array),
        cls: readBin(path.join(dir, 'cls.u8'), Uint8Array),
        keyOff: readBin(path.join(dir, 'keyOff.u32'), Uint32Array),
        keyIdx: readBin(path.join(dir, 'keyIdx.u16'), Uint16Array),
        keyNames: meta.keyNames,
        px,
        //進場規則之各條件(與 keyIdx 逐格對齊; 規則 R-EV-29); 舊帳本無此三欄者為 null
        keySym: fs.existsSync(path.join(dir, 'keySym.i8')) ? readBin(path.join(dir, 'keySym.i8'), Int8Array) : null,
        keyTh: fs.existsSync(path.join(dir, 'keyTh.f64')) ? readBin(path.join(dir, 'keyTh.f64'), Float64Array) : null,
        keyOr: fs.existsSync(path.join(dir, 'keyOr.u8')) ? readBin(path.join(dir, 'keyOr.u8'), Uint8Array) : null,
    }
    //readLazy, 延遲讀取之欄之讀入(每欄只做一次): 先比對內建物件; 讀完、交出之前核對帳本仍為載入時之同一份(規則 R-EV-65; 核對在讀取之後 ⇒ 讀取期間才被重建者亦看得出),
    //  不同或讀不到識別者拋錯而不留用(原: 新帳本之因子欄配上舊帳本之訂單欄, 長度相同者看不出來); 讀取本身之失敗若因重建而起亦以此訊息拋出
    let assertSame = () => {
        let id = metaIdOf(fpMeta)
        if (id === null || id !== metaId) {
            throw new ErrorCtor('invalid ledger: must not be rebuilt or replaced after it is loaded (請重新載入帳本)')
        }
    }
    let readLazy = (read) => {
        assertIntrinsics('ledger-read')
        try {
            return read()
        }
        finally {
            assertSame()
        }
    }
    //fac, 因子序列欄(fac[ki * nBars + i]; 約 60 MB): 用到才讀 —— 未呼叫 ctx.factor 之評估不付載入之時間與記憶體; 舊帳本無此欄者為 null
    let fpFac = path.join(dir, 'fac.f64')
    let fac
    Object.defineProperty(L, 'fac', {
        enumerable: false,
        configurable: true,
        get: () => {
            if (fac === undefined) {
                fac = readLazy(() => (fs.existsSync(fpFac) ? readBin(fpFac, Float64ArrayCtor) : null))
            }
            return fac
        },
    })
    //seriesNames / ser, 外部序列(規則 R-EV-34; 選配; ser[si * nBars + i], 缺值 NaN): 名稱取自 meta.seriesNames(舊帳本無此欄者為空陣列), 欄同 fac 用到才讀; 無檔者為 null
    //  存在而型態不合(非字串陣列)者拋錯, 不當成未建入(免得有序列欄而名稱被靜默忽略)
    if (meta.seriesNames !== undefined && meta.seriesNames !== null && !(Array.isArray(meta.seriesNames) && meta.seriesNames.every((x) => typeof x === 'string'))) {
        throw new Error(`帳本 meta.seriesNames 之格式不合(須為名稱字串陣列; 請重建帳本): ${dir}`)
    }
    L.seriesNames = Array.isArray(meta.seriesNames) ? meta.seriesNames : []
    let fpSer = path.join(dir, 'ser.f64')
    let ser
    Object.defineProperty(L, 'ser', {
        enumerable: false,
        configurable: true,
        get: () => {
            if (ser === undefined) {
                ser = readLazy(() => {
                    if (!fs.existsSync(fpSer)) {
                        return null
                    }
                    let sz = fs.statSync(fpSer).size
                    if (sz % 8 !== 0) {
                        throw new Error(`帳本之外部序列欄 ser.f64 之位元組數(${sz})非 8 之倍數(請重建帳本): ${fpSer}`)
                    }
                    return readBin(fpSer, Float64ArrayCtor)
                })
            }
            return ser
        },
    })
    //unitN / unit, 基礎單位(規則 R-EV-43; 選配; buildLedger 給 unit 者才有): 每根棒之基礎單位名義(unit.f64; 恰 nBars 個正有限之 float64; 收盤為缺值之棒為 NaN, 該棒沒有單; 規則 R-EV-63)與 meta.unit(交易規則、緩衝、研究用本金)
    //  兩者須同時有或同時無(只有其一者拋錯請重建帳本; 不靜默當成未啟用); 無者不加此二欄(L 之欄位與未加入本功能時相同 ⇒ 評估器以每單 1 單位計)
    let fpUnit = path.join(dir, 'unit.f64')
    let hasUnitFile = fs.existsSync(fpUnit)
    let hasUnitMeta = meta.unit !== undefined && meta.unit !== null
    if (hasUnitFile !== hasUnitMeta) {
        throw new Error('invalid unit.f64: must exist together with meta.unit (請重建帳本)')
    }
    if (hasUnitFile) {
        let unit = normUnit(meta.unit, 'meta.unit')
        let bufU = fs.readFileSync(fpUnit)
        if (TypedArrayPrototypeGetLength(bufU) !== 8 * meta.nBars) {
            throw new Error('invalid unit.f64: must be meta.nBars positive finite float64 values (請重建帳本)')
        }
        let unitN = bytesAs(bufU, Float64Array)
        for (let i = 0; i < unitN.length; i++) {
            if (!isNotionalAt(unitN[i], i, px)) {
                throw new Error('invalid unit.f64: must be meta.nBars positive finite float64 values (請重建帳本)')
            }
        }
        L.unitN = unitN
        L.unit = unit
    }
    setExitCols(L)
    return L
}

//setExitCols, 由逐單欄(off / ext / pnl)建「依出場棒排序」之已結單欄(xoff / xExt / xPnlCum / xWinCum; Cum 為策略內前綴和)並掛於 L
//  loadLedger 與 memberLedger(半庫帳本; 規則 R-EV-40)共用同一份寫法; 兩者皆於入口比對內建物件之後同步執行(其間不執行模組之程式)
let setExitCols = (L) => {
    let n = L.n
    let xoff = new Uint32Array(n + 1)
    let nClosed = 0
    for (let j = 0; j < L.ext.length; j++) {
        if (L.ext[j] >= 0) {
            nClosed++
        }
    }
    let xExt = new Int32Array(nClosed)
    let xPnlCum = new Float64Array(nClosed)
    let xWinCum = new Int32Array(nClosed)
    let p = 0
    let tmp = []
    for (let s = 0; s < n; s++) {
        xoff[s] = p
        tmp.length = 0
        for (let j = L.off[s]; j < L.off[s + 1]; j++) {
            if (L.ext[j] >= 0) {
                tmp.push(j)
            }
        }
        tmp.sort((a, b) => L.ext[a] - L.ext[b] || a - b)
        let cp = 0
        let cw = 0
        for (let j of tmp) {
            cp += L.pnl[j]
            cw += L.pnl[j] > 0 ? 1 : 0
            xExt[p] = L.ext[j]
            xPnlCum[p] = cp
            xWinCum[p] = cw
            p++
        }
    }
    xoff[n] = p
    L.xoff = xoff
    L.xExt = xExt
    L.xPnlCum = xPnlCum
    L.xWinCum = xWinCum
}

/**
 * 各策略固定之亂數(同分次鍵之基底): 由「策略於全庫之序號」經雜湊而得之無號 32 位元整數, 與策略之任何屬性無關(規則 R-EV-40)
 * 評估器之 ctx.meta.tie(同分次序為正本時)即此值; 半庫帳本(memberLedger)之策略沿用其於全庫之序號(L.srcIdx), 故其值不因重新編號而變
 * 單一來源: 評估器(makeEvaluator)與半庫之切法(memberLedger)皆經此函數, 其值一變, 既有成品之同分次序與選集皆變
 *
 * @param {Integer} idx 輸入策略於全庫之序號(0 以上之整數)
 * @returns {Integer} 回傳無號 32 位元整數
 * @example
 * let t = tieBaseOf(0)
 */
let tieBaseOf = (idx) => {
    let x = MathImul(idx + 0x9E3779B9, 0x85EBCA6B)
    x = MathImul(x ^ (x >>> 13), 0xC2B2AE35)
    return (x ^ (x >>> 16)) >>> 0
}

//memberUOf, 策略之同分次鍵之基底與鹽之雜湊所得之 [0, 1) 之值(成員重抽與子庫之 rand / siderand 共用; 規則 R-EV-40、R-EV-47)
//  = (Math.imul(tie ^ salt, 2654435761) >>> 0) / 4294967296; 換鹽 = 換一種切法
let memberUOf = (tieBase, salt) => (MathImul(tieBase ^ salt, 2654435761) >>> 0) / 4294967296
//memberOf, 策略是否屬於某一半(成員重抽; 規則 R-EV-40): memberUOf < 0.5 者為甲半(half 0), 其餘為乙半(half 1)
let memberOf = (tieBase, salt, half) => (memberUOf(tieBase, salt) < 0.5) === (half === 0)
//nFullOf, 帳本所出自之全庫之隻數: 半庫帳本(member)或子庫帳本(subset)取其所記者, 全庫取 n
let nFullOf = (L) => (L.member ? L.member.nFull : (L.subset ? L.subset.nFull : L.n))

/**
 * 半庫帳本之 srcIdx(各策略於全庫之序號)是否合格: 型別以內部槽判定為 Int32Array(不看原型鏈; 同 L.ntStatic)、長度 n、全為 0 以上
 * 評估器(makeEvaluator)與半庫帳本(memberLedger)共用
 *
 * @param {*} srcIdx 輸入待檢查之值
 * @param {Integer} n 輸入策略數(L.n)
 * @returns {Boolean} 回傳是否合格
 * @example
 * let ok = isSrcIdx(new Int32Array(3), 3)
 */
let isSrcIdx = (srcIdx, n) => {
    if (TypedArrayPrototypeGetToStringTag(srcIdx) !== 'Int32Array' || TypedArrayPrototypeGetLength(srcIdx) !== n) {
        return false
    }
    for (let s = 0; s < n; s++) {
        if (!(srcIdx[s] >= 0)) {
            return false
        }
    }
    return true
}

//isLedgerShape, memberLedger 與 subsetLedger 之入口檢查: 帳本物件之逐策略欄、逐單欄、進場規則之各條件之型別(內部槽)與長度須相符(讀取之區段不得超出)
//  型別對照 loadLedger 之讀入; keySym / keyTh / keyOr 於舊帳本為 null(皆可); 起訖欄(off、keyOff)自 0 起且不遞減; 逐單與條件欄之長度不得短於其起訖欄之終點
//  帳本為評估器自己之資料(loadLedger 之回傳; 挑選模組與擴充診斷碰不到): 本檢查為防呆(手組或損毀之帳本), 不處理「呼叫端以存取子在檢查後改內建物件」之情形(同 loadLedger / makeEvaluator 對呼叫端之信任)
let isLedgerShape = (L) => {
    if (L === null || typeof L !== 'object' || !NumberIsInteger(L.n) || L.n < 0) {
        return false
    }
    let n = L.n
    let colOk = (a, tag, len) => TypedArrayPrototypeGetToStringTag(a) === tag && TypedArrayPrototypeGetLength(a) === len
    let atLeast = (a, tag, len) => TypedArrayPrototypeGetToStringTag(a) === tag && TypedArrayPrototypeGetLength(a) >= len
    if (!colOk(L.off, 'Uint32Array', n + 1) || !colOk(L.keyOff, 'Uint32Array', n + 1)) {
        return false
    }
    //起訖欄須自 0 起且不遞減(各段之端點才不越界; 損毀之帳本不得靜默產生假資料)
    let mono = (a) => {
        if (a[0] !== 0) {
            return false
        }
        for (let s = 0; s < n; s++) {
            if (!(a[s] <= a[s + 1])) {
                return false
            }
        }
        return true
    }
    if (!mono(L.off) || !mono(L.keyOff)) {
        return false
    }
    let nOrd = L.off[n]
    let nKey = L.keyOff[n]
    return colOk(L.mode, 'Int8Array', n) && colOk(L.tp, 'Float32Array', n) && colOk(L.sl, 'Float32Array', n) && colOk(L.nKeys, 'Uint8Array', n) && colOk(L.lv, 'Int32Array', n) && colOk(L.fitNt, 'Int32Array', n) && colOk(L.cls, 'Uint8Array', 3 * n) &&
        atLeast(L.ent, 'Int32Array', nOrd) && atLeast(L.ext, 'Int32Array', nOrd) && atLeast(L.pnl, 'Float32Array', nOrd) &&
        atLeast(L.keyIdx, 'Uint16Array', nKey) &&
        (L.keySym === null || atLeast(L.keySym, 'Int8Array', nKey)) && (L.keyTh === null || atLeast(L.keyTh, 'Float64Array', nKey)) && (L.keyOr === null || atLeast(L.keyOr, 'Uint8Array', nKey)) &&
        (L.srcIdx === undefined || L.srcIdx === null || isSrcIdx(L.srcIdx, n)) &&
        //基礎單位(規則 R-EV-43): unitN 與 unit 須同時有或同時無(只有其一者, 全庫建評估器即拒絕, 半庫亦不得靜默以每單 1 單位評估)
        ((L.unitN === undefined || L.unitN === null) === (L.unit === undefined || L.unit === null)) &&
        (L.unitN === undefined || L.unitN === null || colOk(L.unitN, 'Float64Array', L.nBars)) &&
        (L.member === undefined || L.member === null || (typeof L.member === 'object' && NumberIsInteger(L.member.nFull) && L.member.nFull >= n)) &&
        (L.subset === undefined || L.subset === null || (typeof L.subset === 'object' && NumberIsInteger(L.subset.nFull) && L.subset.nFull >= n))
}

/**
 * 成員重抽之半庫帳本: 把策略庫依各策略之同分次鍵之基底(tieBaseOf)與鹽之雜湊切成兩半, 回傳只含其中一半、且重新編號之帳本物件(不改動傳入之帳本; 規則 R-EV-40)
 * 半庫帳本之各逐策略欄(逐單欄、靜態欄、進場規則之各條件、依出場棒排序之已結單欄)皆只含該半之策略、序號為半庫內之 0 ~ n-1(保持原先後), 內容與其於全庫時逐位相同(皆為新建之複本);
 * 逐棒之欄(K 線、因子序列、外部序列)與原帳本共用; 另帶 srcIdx(Int32Array; 各策略於全庫之序號)—— 評估器以之產生同分次鍵, 使半庫內各策略之 ctx.meta.tie 與其於全庫時相同
 * 用途: 以同一個挑選模組(不必改寫)在「換一批策略」之半庫上重跑, 檢驗其內容是否依賴特定成員; 訓練期之進場數須於其後另給(L.ntStatic = ntStaticOf(半庫帳本, 訓練期之終點棒序))
 * dir 與 meta 沿用來源帳本(全庫之資訊: meta.nStrategies、nOrders 等為全庫之值; loadIds(dir) 之序號為全庫序號 —— 半庫內第 i 隻之策略檔名為 loadIds(dir)[srcIdx[i]])
 * 入口先比對受保護之內建物件; 複製只用定型陣列之索引存取(不經可被改寫之方法); 參數不合者拋錯(訊息不帶輸入值)
 * salt 與 half 依 wsemi iseint 判定(安全整數之數字或其數字字串, 通過者轉為數字); 十六進位之寫法(0x…)只於命令列解析, 此處只收整數
 *
 * @param {Object} L 輸入由 loadLedger 取得之帳本物件(亦可為另一個半庫帳本: 於其內再切, srcIdx 與 member.nFull 仍指全庫)
 * @param {Integer} salt 輸入切半之鹽(0 ~ 4294967295 之整數; 換鹽 = 換一種切法)
 * @param {Integer} half 輸入取哪一半(0 = 甲半、1 = 乙半)
 * @returns {Object} 回傳半庫帳本物件, 欄位同 loadLedger 之回傳(不含 ntStatic), 另含 srcIdx 與 member({ salt, half, nFull }; 凍結)
 * @example
 * let st = getSettings()
 * let L = loadLedger(st.eval.ledgerDir)
 * //甲半(half = 0); 換鹽 = 換一種切法
 * let La = memberLedger(L, 0x5bd1e995, 0)
 * //訓練期之界線須明給(同 ntStaticOf: 依帳本之 time0 與每棒小時數自設定之訓練期終點換算)
 * let trainEndBar = Math.round((Date.parse(`${st.periods.train.end}Z`) - Date.parse(`${La.meta.time0}Z`)) / (La.meta.barHours * 3600000))
 * La.ntStatic = ntStaticOf(La, trainEndBar)
 * let ev = makeEvaluator(La, { warmupDays: 180, cadenceDays: 7 })
 * console.log(La.n, La.member.half) //半庫之策略數(依鹽而異, 約為全庫之一半)與所取之半
 */
let memberLedger = (L, salt, half) => {
    assertIntrinsics('ledger-load')
    if (!isLedgerShape(L)) {
        throw new ErrorCtor('invalid L: must be a ledger object (see loadLedger and memberLedger)')
    }
    let saltV = iseint(salt) ? NumberCtor(salt) : NaN
    if (!(saltV >= 0 && saltV <= 0xFFFFFFFF)) {
        throw new ErrorCtor('invalid salt: must be an integer from 0 to 4294967295')
    }
    let halfV = iseint(half) ? NumberCtor(half) : NaN
    if (halfV !== 0 && halfV !== 1) {
        throw new ErrorCtor('invalid half: must be 0 or 1')
    }
    saltV = saltV === 0 ? 0 : saltV //-0 正規化
    halfV = halfV === 0 ? 0 : 1
    let n0 = L.n
    let src0 = L.srcIdx === undefined || L.srcIdx === null ? null : L.srcIdx
    //成員: 依各策略於全庫之序號(已是半庫者取其 srcIdx)之同分次鍵之基底切半
    let sel = new Uint8ArrayCtor(n0)
    for (let s = 0; s < n0; s++) {
        if (memberOf(tieBaseOf(src0 === null ? s : src0[s]), saltV, halfV)) {
            sel[s] = 1
        }
    }
    return gatherLedger(L, sel, { member: ObjectFreeze({ salt: saltV, half: halfV, nFull: nFullOf(L) }) })
}

//gatherLedger, 依遮罩(sel[s] === 1 者留)重組帳本(半庫帳本 memberLedger 與子庫帳本 subsetLedger 共用; 規則 R-EV-40、R-EV-47)
//  呼叫端已於入口比對內建物件並檢查 L 之形; 其後同步執行, 複製只以索引讀寫定型陣列與擷取之建構子
//  tag = 標記之欄({ member } 或 { subset }; 置於 srcIdx 之後)
let gatherLedger = (L, sel, tag) => {
    let n0 = L.n
    let src0 = L.srcIdx === undefined || L.srcIdx === null ? null : L.srcIdx
    let n = 0
    for (let s = 0; s < n0; s++) {
        if (sel[s] === 1) {
            n++
        }
    }
    let keep = new Int32ArrayCtor(n)
    for (let s = 0, i = 0; s < n0; s++) {
        if (sel[s] === 1) {
            keep[i++] = s
        }
    }
    //gather, 逐策略 k 值之欄(第 s 隻策略之值在 [s * k, s * k + k); 只以索引讀寫定型陣列): 一般之靜態欄 k = 1; cls(各因子類別之條件數)k = 3(ledgerBuild.mjs 之 cls[si * 3 + 類別])
    let gather = (a, Ctor, k = 1) => {
        let out = new Ctor(n * k)
        for (let i = 0; i < n; i++) {
            for (let j = 0; j < k; j++) {
                out[i * k + j] = a[keep[i] * k + j]
            }
        }
        return out
    }
    //gatherRanges, 以起訖欄(長度 n0 + 1)分段之欄: 回新之起訖欄與各欄(cols 之元素為 [欄, 建構子]; 欄為 null 者照舊為 null); 段內之先後不變
    let gatherRanges = (offs, cols) => {
        let off = new Uint32ArrayCtor(n + 1)
        let tot = 0
        for (let i = 0; i < n; i++) {
            off[i] = tot
            tot += offs[keep[i] + 1] - offs[keep[i]]
        }
        off[n] = tot
        let outs = []
        for (let c = 0; c < cols.length; c++) {
            outs[c] = cols[c][0] === null ? null : new cols[c][1](tot)
        }
        for (let i = 0; i < n; i++) {
            let a0 = offs[keep[i]]
            let len = offs[keep[i] + 1] - a0
            let p = off[i]
            for (let c = 0; c < cols.length; c++) {
                let src = cols[c][0]
                if (src !== null) {
                    let dst = outs[c]
                    for (let j = 0; j < len; j++) {
                        dst[p + j] = src[a0 + j]
                    }
                }
            }
        }
        return { off, outs }
    }
    let ord = gatherRanges(L.off, [[L.ent, Int32ArrayCtor], [L.ext, Int32ArrayCtor], [L.pnl, Float32ArrayCtor]])
    let key = gatherRanges(L.keyOff, [[L.keyIdx, Uint16ArrayCtor], [L.keySym, Int8ArrayCtor], [L.keyTh, Float64ArrayCtor], [L.keyOr, Uint8ArrayCtor]])
    let srcIdx = new Int32ArrayCtor(n)
    for (let i = 0; i < n; i++) {
        srcIdx[i] = src0 === null ? keep[i] : src0[keep[i]]
    }
    let M = {
        dir: L.dir,
        meta: L.meta,
        n,
        nBars: L.nBars,
        barsPerDay: L.barsPerDay,
        off: ord.off,
        ent: ord.outs[0],
        ext: ord.outs[1],
        pnl: ord.outs[2],
        mode: gather(L.mode, Int8ArrayCtor),
        tp: gather(L.tp, Float32ArrayCtor),
        sl: gather(L.sl, Float32ArrayCtor),
        nKeys: gather(L.nKeys, Uint8ArrayCtor),
        lv: gather(L.lv, Int32ArrayCtor),
        fitNt: gather(L.fitNt, Int32ArrayCtor),
        cls: gather(L.cls, Uint8ArrayCtor, 3),
        keyOff: key.off,
        keyIdx: key.outs[0],
        keyNames: L.keyNames,
        px: L.px,
        keySym: key.outs[1],
        keyTh: key.outs[2],
        keyOr: key.outs[3],
        seriesNames: L.seriesNames,
        srcIdx,
        ...tag,
    }
    //逐棒之欄與原帳本共用(延遲讀取者仍於首次取用時才由原帳本載入, 其載入前之內建物件比對亦在原帳本內)
    //  基礎單位之每根棒之名義(規則 R-EV-43; 有者才帶)亦為逐棒之欄 ⇒ 共用
    if (L.unitN !== undefined && L.unitN !== null) {
        M.unitN = L.unitN
        M.unit = L.unit
    }
    //endBar(clipLedger 所設之決策視窗終點; 規則 R-EV-52)亦沿用: 先 clipLedger 再切半 / 子庫者與先切半再 clipLedger 者逐位相同(原: 丟掉 endBar 而回到全期之決策視窗)
    if (L.endBar !== undefined && L.endBar !== null) {
        M.endBar = L.endBar
    }
    Object.defineProperty(M, 'fac', { enumerable: false, configurable: true, get: () => L.fac })
    Object.defineProperty(M, 'ser', { enumerable: false, configurable: true, get: () => L.ser })
    setExitCols(M)
    return M
}

/**
 * 子庫帳本: 依遮罩只留一部分之策略, 回傳重新編號之帳本物件(不改動傳入之帳本; 規則 R-EV-47; 命令列 g_eval.mjs --subset 之帳本)
 * 各逐策略欄、逐棒之欄、srcIdx 之作法同 memberLedger(同一段重組; 半庫帳本即遮罩為「切半之該半」之子庫); 另帶凍結之 subset{ rule, nFull }
 * 遮罩由 src/eval/subsetRule.mjs 之 subsetMaskOf 依規則求得; 訓練期之進場數須於其後另給(L.ntStatic = ntStaticOf(子庫帳本, 訓練期之終點棒序))
 * 入口先比對受保護之內建物件; 參數不合者拋錯(訊息不帶輸入值)
 *
 * @param {Object} L 輸入由 loadLedger 取得之帳本物件(亦可為半庫或子庫帳本: 於其內再取, srcIdx 與 subset.nFull 仍指全庫)
 * @param {Uint8Array} sel 輸入遮罩(長度 L.n; 1 = 留、0 = 去)
 * @param {String} rule 輸入所用之規則之字串(記於 subset.rule; 非空字串)
 * @returns {Object} 回傳子庫帳本物件, 欄位同 loadLedger 之回傳(不含 ntStatic), 另含 srcIdx 與 subset({ rule, nFull }; 凍結)
 * @example
 * let L = loadLedger('./data/ledger/eval')
 * let sel = new Uint8Array(L.n).fill(1)
 * sel[0] = 0
 * let S = subsetLedger(L, sel, 'side:long')
 * console.log(S.n, S.subset.nFull)
 */
let subsetLedger = (L, sel, rule) => {
    assertIntrinsics('ledger-load')
    if (!isLedgerShape(L)) {
        throw new ErrorCtor('invalid L: must be a ledger object (see loadLedger and memberLedger)')
    }
    if (TypedArrayPrototypeGetToStringTag(sel) !== 'Uint8Array' || TypedArrayPrototypeGetLength(sel) !== L.n) {
        throw new ErrorCtor('invalid sel: must be a Uint8Array of length L.n with values 0 or 1')
    }
    for (let s = 0; s < L.n; s++) {
        if (sel[s] !== 0 && sel[s] !== 1) {
            throw new ErrorCtor('invalid sel: must be a Uint8Array of length L.n with values 0 or 1')
        }
    }
    if (typeof rule !== 'string' || rule.length === 0) {
        throw new ErrorCtor('invalid rule: must be a non-empty string')
    }
    return gatherLedger(L, sel, { subset: ObjectFreeze({ rule, nFull: nFullOf(L) }) })
}

/**
 * 截至某棒之帳本視圖(規則 R-EV-52; 排程第 510 項; g_backtest.mjs 之全期帳本長於回測期終點者用): 回傳與「帳本於 endBar 截止」同一語意之帳本物件 ——
 * 進場棒 ≥ endBar 之單去除; 出場棒 ≥ endBar 之單(終點之後才出場者)改為未結(出場棒 -1、損益 0; 與 buildLedger 於帳本終點截止時之未結單相同: 帳本終點之後之資訊不可得);
 * 其餘單之各欄逐位相同。逐棒之欄(K 線、因子、外部序列、基礎單位名義)與逐策略之靜態欄與原帳本共用(nBars 不變, 其長度之核對照常); 依出場棒排序之已結單欄重建。
 * 另帶 endBar(= endBar 參數; 評估器之決策與新鮮度之視窗以之為界: 挑選函數照常自帳本起點連續執行, 但只執行至「其後一個決策間隔落在 endBar 之內」之決策 —— 同評估帳本止於 endBar 時 decisionBars 之 b + W ≤ nBars)。
 * endBar 不小於 L.nBars(無須截)者回傳原帳本物件本身(同一物件、逐位不變); 已截至不晚於 endBar 者(L 為本函數之結果)亦回原物件, 較早者再截(終點取較小者); 半庫與子庫帳本(memberLedger、subsetLedger)沿用 endBar(先截再切 = 先切再截)。入口先比對受保護之內建物件; 參數不合者拋錯(訊息不帶輸入值)
 *
 * @param {Object} L 輸入由 loadLedger 取得之帳本物件(亦可為半庫或子庫帳本)
 * @param {Integer} endBar 輸入帳本之終點棒序(0 以上之整數; 棒序 < endBar 者保留; 回測期終點之棒序)
 * @returns {Object} 回傳帳本物件(欄位同 loadLedger 之回傳; 已給之 ntStatic 一併帶入)
 * @example
 * let L = loadLedger('./data/ledger/full')
 * let Lc = clipLedger(L, 2400)
 */
let clipLedger = (L, endBar) => {
    assertIntrinsics('ledger-load')
    if (!isLedgerShape(L)) {
        throw new ErrorCtor('invalid L: must be a ledger object (see loadLedger and memberLedger)')
    }
    let endV = iseint(endBar) ? NumberCtor(endBar) : NaN
    if (!(endV >= 0)) {
        throw new ErrorCtor('invalid endBar: must be a non-negative integer')
    }
    if (endV >= L.nBars) {
        return L
    }
    //已截至不晚於 endBar 者(L 為 clipLedger 之結果; 其 endBar ≤ endV)回原物件; 更晚之 endBar 者以較早之終點再截(取較小者; 原: 再 clip 於較晚之終點會把 endBar 放寬而與已截去之單不一致)
    if (typeof L.endBar === 'number' && L.endBar <= endV) {
        return L
    }
    let n = L.n
    let off = new Uint32ArrayCtor(n + 1)
    let tot = 0
    for (let s = 0; s < n; s++) {
        off[s] = tot
        for (let j = L.off[s]; j < L.off[s + 1]; j++) {
            if (L.ent[j] < endV) {
                tot++
            }
        }
    }
    off[n] = tot
    let ent = new Int32ArrayCtor(tot)
    let ext = new Int32ArrayCtor(tot)
    let pnl = new Float32ArrayCtor(tot)
    let p = 0
    for (let s = 0; s < n; s++) {
        for (let j = L.off[s]; j < L.off[s + 1]; j++) {
            if (L.ent[j] < endV) {
                ent[p] = L.ent[j]
                if (L.ext[j] >= 0 && L.ext[j] < endV) {
                    ext[p] = L.ext[j]
                    pnl[p] = L.pnl[j]
                }
                else {
                    ext[p] = -1
                    pnl[p] = 0
                }
                p++
            }
        }
    }
    let M = {
        dir: L.dir,
        meta: L.meta,
        n,
        nBars: L.nBars,
        barsPerDay: L.barsPerDay,
        off,
        ent,
        ext,
        pnl,
        mode: L.mode,
        tp: L.tp,
        sl: L.sl,
        nKeys: L.nKeys,
        lv: L.lv,
        fitNt: L.fitNt,
        cls: L.cls,
        keyOff: L.keyOff,
        keyIdx: L.keyIdx,
        keyNames: L.keyNames,
        px: L.px,
        keySym: L.keySym,
        keyTh: L.keyTh,
        keyOr: L.keyOr,
        seriesNames: L.seriesNames,
        //endBar: 決策視窗之終點棒(評估器之 nEnd; makeEvaluator 之 decisionBars 與新鮮度之視窗以之為界 ⇒ 挑選函數所見之 ctx.nDecisions 與其後之決策皆與止於終點之帳本相同)
        endBar: endV,
    }
    for (let k of ['srcIdx', 'member', 'subset', 'ntStatic']) {
        if (L[k] !== undefined && L[k] !== null) {
            M[k] = L[k]
        }
    }
    if (L.unitN !== undefined && L.unitN !== null) {
        M.unitN = L.unitN
        M.unit = L.unit
    }
    Object.defineProperty(M, 'fac', { enumerable: false, configurable: true, get: () => L.fac })
    Object.defineProperty(M, 'ser', { enumerable: false, configurable: true, get: () => L.ser })
    setExitCols(M)
    return M
}

//ids, 策略序號 → 策略檔名(需要時才讀)
/**
 * 讀取帳本資料夾內之 ids.json, 取得策略序號對應之策略檔名陣列
 *
 * @param {String} dir 輸入帳本資料夾路徑
 * @returns {Array} 回傳策略檔名陣列, 以策略序號為索引
 * @example
 * let ids = loadIds('./data/ledger/eval')
 */
let loadIds = (dir) => {
    assertIntrinsics('ledger-load')
    return JSON.parse(fs.readFileSync(path.join(dir, 'ids.json'), 'utf8'))
}


export { loadLedger, loadIds, tieBaseOf, isSrcIdx, memberLedger, memberUOf, subsetLedger, clipLedger }
export default loadLedger
