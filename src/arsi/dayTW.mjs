import genClockTZ from 'wsemi/src/genClockTZ.mjs'
import date2dayTZ from 'wsemi/src/date2dayTZ.mjs'
import istimeTZ from 'wsemi/src/istimeTZ.mjs'
import istimemsTZ from 'wsemi/src/istimemsTZ.mjs'


//本套件寫入或渲染之「日期」一律為台北日期(規則 R-PKG-14): 節點文件之重跑與補算註記、主控補記與做夢文件迴圈註記之日期、指引文件抽出檔之檔名與檔頭 —— 不依執行主機之時區
//  原: 註記取 UTC 日期(toISOString 之前 10 字; 台北凌晨 0 ~ 8 點差一日), 抽出檔取主機本機日期
//  台北日期 = IANA 時區 Asia/Taipei 之日期: 現在取 wsemi genClockTZ, 指定時點取 wsemi date2dayTZ。含該時區之歷史偏移(1895 年以前之地方平時 +08:06; 1937 ~ 1945 年與 1946 ~ 1961、1974、1975、1979 年之部分月份 +09:00); 1980 年起恆 +08:00, 本套件所寫之時刻皆現行年代
//  存檔與日誌之時刻不在此列(照舊為帶 Z 之 ISO 時刻); 資料時間軸(K 線、設定期間、決策時刻)之日期照原字串呈現, 不換時區
const TZ_DOC = 'Asia/Taipei'

/**
 * 現在之台北日期(YYYY-MM-DD)
 *
 * @returns {String} 回傳日期字串
 * @example
 * let day = todayTW()
 */
let todayTW = () => genClockTZ(TZ_DOC).date8()

/**
 * 時點(毫秒)之台北日期;非有限數(含數字字串與 Date 物件)、或台北日期之年份超出 0000～9999 者回傳空字串
 *
 * @param {Number} ms 輸入毫秒數
 * @returns {String} 回傳日期字串(YYYY-MM-DD)或空字串
 * @example
 * dayTWOfMs(Date.parse('2026-12-03T16:30:00.000Z'))
 * // => '2026-12-04'
 */
let dayTWOfMs = (ms) => Number.isFinite(ms) ? date2dayTZ(ms, TZ_DOC) : '' //date2dayTZ 另收數字字串與 Date, 本函數只收毫秒數

/**
 * 已存時刻之台北日期:帶時區之時刻字串(YYYY-MM-DDTHH:mm:ss,可帶恰三位之小數秒;帶 Z 或 ±hh:mm,hh 00～23、mm 00～59;日期與時刻須真實存在)換算為台北日期;其餘(無時區、只有日期、一或二位之小數秒、非時刻)照原字串之前 10 字
 *
 * @param {*} v 輸入已存之時刻(本套件所寫者為 toISOString 之結果)
 * @returns {String} 回傳日期字串
 * @example
 * dayTWOfStored('2026-12-03T16:30:00.000Z')
 * // => '2026-12-04'
 */
let dayTWOfStored = (v) => {
    let s = String(v)
    //istimeTZ 只收無小數秒者、istimemsTZ 只收三位毫秒者(toISOString 之寫法), 兩者合用; 不收者照原字串
    let day = istimeTZ(s) || istimemsTZ(s) ? dayTWOfMs(Date.parse(s)) : ''
    return day || s.slice(0, 10)
}


export { todayTW, dayTWOfMs, dayTWOfStored }
