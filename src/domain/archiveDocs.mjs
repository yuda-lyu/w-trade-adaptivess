import fs from 'fs'
import path from 'path'
import mdGetSections from 'wsemi/src/mdGetSections.mjs'
import { objReq, strReq, numOrDef } from '../arsi/inputs.mjs'
import { dayTWOfMs, todayTW } from '../arsi/dayTW.mjs'
import { writeTextReq } from '../arsi/files.mjs'

//ymdOf, 抽出檔之檔名與檔頭所用之日期(YYYYMMDD; 台北日期, 不依主機時區; 規則 R-PKG-14), 只取一次(檢測之值即使用之值):
//  有效之 Date(其台北日期之年份在 0000 ~ 9999)取其時點; 其餘(未給、字串、數字、無效或超出範圍之 Date)取現在(K3)
let ymdOf = (v) => ((v instanceof Date ? dayTWOfMs(v.getTime()) : '') || todayTW()).replaceAll('-', '')

//專案指引文件之自動整理(規則 R-REC-17; 無人值守時文件會逐輪變長, 節點與做夢每輪都要讀):
//  經驗檔、回饋檔逾上限時, 把較舊之內容**原文搬到**同資料夾之 <名>_<年月日>.md(只搬不刪、條號與標題不變), 主檔留索引
//  archiveExperience({ fp, maxBytes, keepBytes, keepSections, date }) → { moved, from, to, file, before, after } 或 null(未逾上限 / 無可搬)
//    經驗檔之結構: 檔頭(第一個「## 」以前)+ 數節(「## 」開頭; 各節內為「N. **〔範圍〕標題**(…): 內文」之條目)
//    自最舊之節起整節搬出, 直到主檔 ≤ keepBytes; 至少保留最後 keepSections 節; 主檔之「## 已抽出之舊經驗」一節列各條之條號與標題(需要時再調閱);
//    主檔原有多個此種索引節者(例: 人工合併兩份檔), 新列續於第一節, 其餘各節原文照留於其後
//  archiveFeedback({ fp, maxBytes, keepRows, date }) → { moved, file, before, after } 或 null
//    回饋檔之結構: 檔頭 + 一張表(表頭兩列 + 各列); 保留最後 keepRows 列, 其餘搬出(搬出之檔帶同一表頭)
let freeName = (dir, base, ymd) => {
    let name = `${base}_${ymd}.md`
    for (let i = 2; fs.existsSync(path.join(dir, name)); i++) {
        name = `${base}_${ymd}_${i}.md`
    }
    return name
}
let bytes = (s) => Buffer.byteLength(s, 'utf8')

//writePair, 先寫抽出檔再寫主檔(皆原子寫入, 失敗拋錯): 主檔寫不成者刪除本次所建之抽出檔(原文仍在主檔, 留著即重複; 下次整理會再抽出)
let writePair = (fpArchive, archive, fp, next) => {
    writeTextReq(fpArchive, archive, 'can not write archive file')
    try {
        writeTextReq(fp, next, 'can not write guide file')
    }
    catch (err) {
        try {
            fs.rmSync(fpArchive, { force: true })
        }
        catch (e2) {}
        throw err
    }
}
let INDEX_TITLE = '## 已抽出之舊經驗(原文在所列之檔;條號與標題不變,需要時再調閱)'
//isSecOf, 一段(mdGetSections 之項)是否為可搬出之節之起點: 行首之二級標題
let isSecOf = (text) => (s) => s.level === 2 && (s.start === 0 || text[s.start - 1] === '\n')

/**
 * 經驗檔逾上限而沒有任何二級標題(行首之「## 」)者之提示:此種檔無從以節搬出,archiveExperience 回傳 null、不動檔,由呼叫端把提示印出(只讀檔、不自行切割內容)
 * 輸入之檢測同 archiveExperience(opt、fp 必給;maxBytes 正整數,無效者用預設)
 *
 * @param {Object} opt 輸入設定物件
 * @param {String} opt.fp 輸入經驗檔路徑
 * @param {Number} [opt.maxBytes=30000] 輸入觸發上限位元組,預設30000
 * @returns {String} 回傳提示文字;無檔、未逾上限或有二級標題者回空字串
 * @example
 * let s = noSectionNoteOf({ fp: './sgud/exp/experience.md' })
 */
let noSectionNoteOf = (opt) => {
    let { fp: fp0, maxBytes: maxBytes0 } = objReq(opt, 'opt')
    let fp = strReq(fp0, 'opt.fp')
    let maxBytes = numOrDef(maxBytes0, 'posInt', 30000)
    if (!fs.existsSync(fp)) {
        return ''
    }
    let text = fs.readFileSync(fp, 'utf8')
    let n = bytes(text)
    if (n <= maxBytes || mdGetSections(text).some(isSecOf(text))) {
        return ''
    }
    return `經驗檔 ${(n / 1024).toFixed(1)} KB 逾上限 ${(maxBytes / 1024).toFixed(1)} KB 而沒有二級標題(行首之「## 」),未整理;請加上分節標題(以節為單位搬出較舊者)`
}

/**
 * 經驗檔逾上限時,把較舊之節原文搬到同資料夾之 <名>_<年月日>.md,主檔留索引(會寫檔)
 * 輸入之檢測(R-EV-54):opt 非一般物件、fp 非非空字串 ⇒ 同步拋 invalid opt / opt.fp: must be …(先於任何寫入);maxBytes(正整數)、keepBytes、keepSections(非負整數)無效者(含 null、小數、負數、非數字)用預設(數字字串轉為數值);date 非有效之 Date 者用現在
 * 抽出檔之檔名與檔頭之日期取 date 之台北日期(不依主機時區);台北日期之年份超出 0000～9999 之 Date 亦視為無效
 * 節以行首之「## 」切分,換行為 LF 或 CRLF;只以單獨之 CR 換行之檔不切節(至多算一節),故 keepSections 為 1 以上者不整理:回傳 null、不動檔
 *
 * @param {Object} opt 輸入設定物件
 * @param {String} opt.fp 輸入經驗檔路徑
 * @param {Number} [opt.maxBytes=30000] 輸入觸發上限位元組,預設30000
 * @param {Number} [opt.keepBytes=18000] 輸入主檔保留目標位元組,預設18000
 * @param {Number} [opt.keepSections=2] 輸入至少保留之最後節數,預設2
 * @param {Date} [opt.date=new Date()] 輸入抽出日期,預設現在
 * @returns {Object|null} 回傳 { moved, from, to, file, before, after },未逾上限或無可搬時回傳 null
 * @example
 * let r = archiveExperience({ fp: './sgud/exp/experience.md' })
 */
let archiveExperience = (opt) => {
    //輸入之檢測(跨套件規格 V4、K3、§5.1; R-EV-54; 同步且有副作用者 ⇒ 先於任何副作用拋固定訊息): opt 須為一般物件、fp 須為非空字串;
    //  maxBytes(正整數)、keepBytes、keepSections(非負整數)給了而無效(含 null、小數、負數、非數字)⇒ 視為未給、用預設(K3; 數字字串轉為數值); date 非有效之 Date ⇒ 用現在
    //  原: `maxBytes: null` ⇒ `before <= null` 恆假 ⇒ 小檔也搬; keepSections NaN 或負 ⇒ 空搬或全搬; date 無效 ⇒ 檔名 `NaNNaNNaN`
    let { fp: fp0, maxBytes: maxBytes0, keepBytes: keepBytes0, keepSections: keepSections0, date: date0 } = objReq(opt, 'opt')
    let fp = strReq(fp0, 'opt.fp')
    let maxBytes = numOrDef(maxBytes0, 'posInt', 30000)
    let keepBytes = numOrDef(keepBytes0, 'nonNegInt', 18000)
    let keepSections = numOrDef(keepSections0, 'nonNegInt', 2)
    let ymd = ymdOf(date0)
    if (!fs.existsSync(fp)) {
        return null
    }
    let text = fs.readFileSync(fp, 'utf8')
    let before = bytes(text)
    if (before <= maxBytes) {
        return null
    }
    //切節(各段之 text 相接即原文; 程式碼區塊內之 ## 不算標題): 第一個二級標題以前為檔頭; 其後之一級標題(與以單獨之 CR 換行者)不另成節, 併回前一節 ⇒ 每節皆始於行首之二級標題
    let parts = mdGetSections(text)
    let isSec = isSecOf(text)
    let iFirst = parts.findIndex(isSec)
    if (iFirst < 0) {
        return null
    }
    let secs = []
    for (let s of parts.slice(iFirst)) {
        if (isSec(s)) {
            secs.push({ title: s.title, text: s.text })
        }
        else {
            secs[secs.length - 1].text += s.text
        }
    }
    //linesOf, 一段之各行: 其後另有一節者, 段尾之換行為兩段之分隔, 不另計一行(各行以換行相接即原文)
    let linesOf = (t, isLast) => (isLast ? t : t.slice(0, -1)).split('\n')
    let head = parts[iFirst].start === 0 ? [] : linesOf(text.slice(0, parts[iFirst].start), false)
    secs = secs.map((s, k) => ({ title: s.title, lines: linesOf(s.text, k === secs.length - 1) }))
    //既有之索引節不搬、不計入「至少保留」之節數
    let idx = secs.filter((s) => s.title.startsWith('已抽出之舊經驗'))
    let body = secs.filter((s) => !s.title.startsWith('已抽出之舊經驗'))
    //主檔之位元組數 = 各行之位元組數與其間之換行; 各節只量一次, 每搬出一節即減去該節(不逐次重組全文)
    let sizeOf = (lines) => lines.reduce((a, l) => a + bytes(l) + 1, 0)
    let sizes = body.map((s) => sizeOf(s.lines))
    let size = sizes.reduce((a, b) => a + b, sizeOf(head) + idx.reduce((a, s) => a + sizeOf(s.lines), 0)) - 1
    let nMove = 0
    while (nMove < body.length - keepSections && size > keepBytes) {
        size -= sizes[nMove]
        nMove++
    }
    if (nMove === 0) {
        return null
    }
    let moved = body.slice(0, nMove)
    let kept = body.slice(nMove)
    let entries = moved.flatMap((s) => s.lines).map((l) => l.match(/^(\d+)\. \*\*(.+?)\*\*/)).filter(Boolean).map((m) => ({ n: Number(m[1]), title: m[2] }))
    let dir = path.dirname(fp)
    let base = path.basename(fp, '.md')
    let name = freeName(dir, base, ymd)
    let from = entries.length ? Math.min(...entries.map((e) => e.n)) : null
    let to = entries.length ? Math.max(...entries.map((e) => e.n)) : null
    let archive = [`# ${base}(${ymd} 抽出之舊條目;原文照搬,條號與標題不變)`, '', `> 自 \`${path.basename(fp)}\` 抽出${from === null ? '' : `:第 ${from} ~ ${to} 條`}。主檔留有各條之條號與標題。`, '', ...moved.flatMap((s) => s.lines)].join('\n')
    let idxLines = idx.length ? idx[0].lines.slice() : [INDEX_TITLE, '']
    while (idxLines.length && idxLines[idxLines.length - 1].trim() === '') {
        idxLines.pop()
    }
    idxLines.push('', `- **\`${name}\`**${from === null ? '' : `(第 ${from} ~ ${to} 條)`}:`)
    for (let e of entries) {
        idxLines.push(`  - ${e.n}. ${e.title}`)
    }
    idxLines.push('')
    let next = [...head, ...idxLines, ...idx.slice(1).flatMap((s) => s.lines), ...kept.flatMap((s) => s.lines)].join('\n')
    writePair(path.join(dir, name), archive.endsWith('\n') ? archive : `${archive}\n`, fp, next)
    return { moved: entries.length, from, to, file: name, before, after: bytes(next) }
}

/**
 * 回饋檔逾上限時,保留最後若干列,其餘列原文搬到同資料夾之 <名>_<年月日>.md(會寫檔)
 * 輸入之檢測同 archiveExperience(opt、fp 必給;maxBytes 正整數、keepRows 非負整數、date 有效之 Date,無效者用預設)
 *
 * @param {Object} opt 輸入設定物件
 * @param {String} opt.fp 輸入回饋檔路徑
 * @param {Number} [opt.maxBytes=30000] 輸入觸發上限位元組,預設30000
 * @param {Number} [opt.keepRows=14] 輸入保留之列數,預設14
 * @param {Date} [opt.date=new Date()] 輸入抽出日期,預設現在
 * @returns {Object|null} 回傳 { moved, file, before, after },未逾上限或無可搬時回傳 null
 * @example
 * let r = archiveFeedback({ fp: './sgud/feedback/feedback.md' })
 */
let archiveFeedback = (opt) => {
    //輸入之檢測: 同 archiveExperience(opt、fp 必給; maxBytes 正整數、keepRows 非負整數、date 有效之 Date, 無效者用預設)
    let { fp: fp0, maxBytes: maxBytes0, keepRows: keepRows0, date: date0 } = objReq(opt, 'opt')
    let fp = strReq(fp0, 'opt.fp')
    let maxBytes = numOrDef(maxBytes0, 'posInt', 30000)
    let keepRows = numOrDef(keepRows0, 'nonNegInt', 14)
    let ymd = ymdOf(date0)
    if (!fs.existsSync(fp)) {
        return null
    }
    let text = fs.readFileSync(fp, 'utf8')
    let before = bytes(text)
    if (before <= maxBytes) {
        return null
    }
    let lines = text.split('\n')
    let iSep = lines.findIndex((l) => /^\|\s*-{3}/.test(l))
    if (iSep < 1) {
        return null
    }
    let head = lines.slice(0, iSep - 1)
    let th = lines.slice(iSep - 1, iSep + 1)
    let rows = lines.slice(iSep + 1).filter((l) => /^\|/.test(l))
    let tail = lines.slice(iSep + 1).filter((l) => !/^\|/.test(l) && l.trim() !== '')
    if (rows.length <= keepRows) {
        return null
    }
    let moved = rows.slice(0, rows.length - keepRows)
    let kept = rows.slice(rows.length - keepRows)
    let dir = path.dirname(fp)
    let base = path.basename(fp, '.md')
    let name = freeName(dir, base, ymd)
    let archive = [`# ${base}(${ymd} 抽出之舊列;原文照搬)`, '', `> 自 \`${path.basename(fp)}\` 抽出 ${moved.length} 列。`, '', ...th, ...moved, ''].join('\n')
    let note = `> 較早之 ${moved.length} 列已抽出至 \`${name}\`(原文照搬;需要時再調閱)。`
    while (head.length && head[head.length - 1].trim() === '') {
        head.pop()
    }
    let next = [...head, note, '', ...th, ...kept, ...tail, ''].join('\n')
    writePair(path.join(dir, name), archive, fp, next)
    return { moved: moved.length, file: name, before, after: bytes(next) }
}


export { archiveExperience, archiveFeedback, noSectionNoteOf }
