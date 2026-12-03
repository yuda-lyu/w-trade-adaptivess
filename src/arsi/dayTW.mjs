import genClockTZ from 'wsemi/src/genClockTZ.mjs'
import istime from 'wsemi/src/istime.mjs'


//本套件寫入或渲染之「日期」一律為台北日期(規則 R-PKG-14): 節點文件之重跑與補算註記、主控補記與做夢文件迴圈註記之日期、指引文件抽出檔之檔名與檔頭 —— 不依執行主機之時區
//  原: 註記取 UTC 日期(toISOString 之前 10 字; 台北凌晨 0 ~ 8 點差一日), 抽出檔取主機本機日期
//  現在之日期取 wsemi genClockTZ; 指定時點之日期以固定 +08:00 換算(wsemi 無「指定時點 → 指定時區之日期」之函數; 台北自 1980 年起無日光節約, 本套件所寫之時點皆為現行年代)
//  存檔與日誌之時刻不在此列(照舊為帶 Z 之 ISO 時刻); 資料時間軸(K 線、設定期間、決策時刻)之日期照原字串呈現, 不換時區
const TZ_DOC = 'Asia/Taipei'
const OFFSET_MS = 8 * 3600000
//帶時區之時刻字串(YYYY-MM-DDTHH:mm:ss, 可帶 1 ~ 3 位之小數秒, 帶 Z 或 ±hh:mm)
const RE_TIME_TZ = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/

/**
 * 現在之台北日期(YYYY-MM-DD)
 *
 * @returns {String} 回傳日期字串
 * @example
 * let day = todayTW()
 */
let todayTW = () => genClockTZ(TZ_DOC).date8()

/**
 * 時點(毫秒)之台北日期;非有限數、或台北日期之年份超出 0000～9999 者回傳空字串
 *
 * @param {Number} ms 輸入毫秒數
 * @returns {String} 回傳日期字串(YYYY-MM-DD)或空字串
 * @example
 * dayTWOfMs(Date.parse('2026-12-03T16:30:00.000Z'))
 * // => '2026-12-04'
 */
let dayTWOfMs = (ms) => {
    if (!Number.isFinite(ms)) {
        return ''
    }
    let d = new Date(ms + OFFSET_MS)
    let y = d.getUTCFullYear()
    return y >= 0 && y <= 9999 ? d.toISOString().slice(0, 10) : ''
}

/**
 * 已存時刻之台北日期:帶時區之時刻字串(YYYY-MM-DDTHH:mm:ss,可帶 1～3 位小數秒,帶 Z 或 ±hh:mm)換算為台北日期;其餘(無時區、只有日期、非時刻)照原字串之前 10 字
 *
 * @param {*} v 輸入已存之時刻(本套件所寫者為 toISOString 之結果)
 * @returns {String} 回傳日期字串
 * @example
 * dayTWOfStored('2026-12-03T16:30:00.000Z')
 * // => '2026-12-04'
 */
let dayTWOfStored = (v) => {
    let s = String(v)
    //年月日時分秒須真實存在(istime; Date.parse 會滾動 2 月 30 日、收 24 時); 時差超出範圍者(如 +99:99)Date.parse 回 NaN ⇒ 照原字串
    let day = RE_TIME_TZ.test(s) && istime(s.slice(0, 19)) ? dayTWOfMs(Date.parse(s)) : ''
    return day || s.slice(0, 10)
}


export { todayTW, dayTWOfMs, dayTWOfStored }
