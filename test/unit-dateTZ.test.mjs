import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { spawnSync } from 'child_process'
import { pathToFileURL } from 'url'
import { FD_ROOT, makeTmp } from './tools/synthLedger.mjs'
import { fakeClock } from './tools/fakeClock.mjs'
import { todayTW, dayTWOfMs, dayTWOfStored } from '../src/arsi/dayTW.mjs'
import { archiveFeedback } from '../src/domain/archiveDocs.mjs'


//本套件寫入或渲染之「日期」(規則 R-PKG-14): 一律台北日期, 不依執行主機之時區
//  規格: ①dayTWOfMs / dayTWOfStored / todayTW 之換算與邊界(台北日期 = IANA Asia/Taipei, 含歷史偏移; 已存時刻之小數秒恰三位) ②節點文件之主控補記三列與做夢文件之迴圈註記以台北日期渲染
//    ③指引文件抽出檔之檔名與檔頭之日期取台北日期 ④以上在不同主機時區(子行程之 env.TZ)之結果相同; 時間字串之檢查(timeMsOf、設定檔期間所用之 wsemi istime)與期間長度之寫法亦不隨主機時區而變
//  注入時刻 EARLY = 2026-12-03T16:30:00Z = 台北 2026-12-04 00:30(UTC 日期與多數主機之本機日期為 12-03)
const EARLY = '2026-12-03T16:30:00.000Z'
const SRC = pathToFileURL(path.join(FD_ROOT, 'src')).href

describe('文件日期取台北日期,不依主機時區(規則 R-PKG-14)', function () {
    this.timeout(120000)

    describe('① 換算與邊界', function () {
        it('台北 00:00 = 前一日 UTC 16:00;跨月、跨年、閏年;年份 0000 / 9999 之界', () => {
            let cases = [
                ['2026-12-03T15:59:59.999Z', '2026-12-03'],
                ['2026-12-03T16:00:00.000Z', '2026-12-04'],
                ['2026-11-30T16:00:00.000Z', '2026-12-01'],
                ['2026-12-31T15:59:59.999Z', '2026-12-31'],
                ['2026-12-31T16:00:00.000Z', '2027-01-01'],
                ['2028-02-28T16:00:00.000Z', '2028-02-29'],
                ['2027-02-28T16:00:00.000Z', '2027-03-01'],
                ['0000-01-01T00:00:00.000Z', '0000-01-01'],
                ['0050-03-04T16:00:00.000Z', '0050-03-05'],
                ['9999-12-31T15:59:59.999Z', '9999-12-31'],
                ['9999-12-31T16:00:00.000Z', ''],
            ]
            for (let [t, day] of cases) {
                assert.strictEqual(dayTWOfMs(Date.parse(t)), day, t)
            }
        })

        it('非有限數之毫秒(含數字字串與 Date 物件) ⇒ 空字串', () => {
            for (let v of [NaN, Infinity, -Infinity, undefined, null, '1', new Date(0), 8.64e15 + 1]) {
                assert.strictEqual(dayTWOfMs(v), '', String(v))
            }
        })

        //台北日期 = IANA Asia/Taipei 之日期(非固定 +08:00): 地方平時 +08:06(1895 年以前)、+09:00(1937-10 ~ 1945-09 與戰後數年之夏令)之台北午夜前後
        it('歷史偏移之年代取台北當時之曆(非固定 +08:00);1980 年起同 +08:00', () => {
            let cases = [
                ['1890-03-01T15:53:59.999Z', '1890-03-01'],
                ['1890-03-01T15:54:00.000Z', '1890-03-02'], //地方平時 +08:06
                ['1940-06-01T15:00:00.000Z', '1940-06-02'],
                ['1946-07-01T15:00:00.000Z', '1946-07-02'],
                ['1975-06-01T14:59:59.999Z', '1975-06-01'],
                ['1975-06-01T15:00:00.000Z', '1975-06-02'],
                ['1975-10-01T15:00:00.000Z', '1975-10-01'], //該年之夏令已結束
                ['1979-08-01T15:00:00.000Z', '1979-08-02'],
                ['1980-07-01T15:59:59.999Z', '1980-07-01'],
                ['1980-07-01T16:00:00.000Z', '1980-07-02'],
            ]
            for (let [t, day] of cases) {
                assert.strictEqual(dayTWOfMs(Date.parse(t)), day, t)
                assert.strictEqual(dayTWOfStored(t), day, t)
            }
            assert.strictEqual(dayTWOfStored('1975-06-01T23:00:00+08:00'), '1975-06-02', '以 +08:00 寫之時刻亦依台北當時之偏移換算')
            //年份 0000 之下界: 該年代為地方平時 +08:06, 台北 0000-01-01 00:00 = 前一年 UTC 15:54
            assert.strictEqual(dayTWOfMs(Date.parse('-000001-12-31T15:54:00.000Z')), '0000-01-01')
            assert.strictEqual(dayTWOfMs(Date.parse('-000001-12-31T15:53:59.999Z')), '')
        })

        it('已存時刻:帶時區者換算(Z、±hh:mm〔hh 00～23、mm 00～59〕、無小數秒或三位毫秒);無時區、只有日期、非時刻、時差寫法無效者照原字串前 10 字', () => {
            assert.strictEqual(dayTWOfStored(EARLY), '2026-12-04')
            assert.strictEqual(dayTWOfStored('2026-12-03T16:00:00Z'), '2026-12-04')
            assert.strictEqual(dayTWOfStored('2026-12-03T23:59:59+08:00'), '2026-12-03', '台北時區者即其日期')
            assert.strictEqual(dayTWOfStored('2026-12-03T11:00:00-05:00'), '2026-12-04')
            assert.strictEqual(dayTWOfStored('2026-12-04T05:59:59.999+14:00'), '2026-12-03')
            //非整點之時差、-00:00 照換算; 時差之上限 ±23:59
            for (let v of ['2026-12-03T21:30:00+05:30', '2026-12-03T12:30:00-03:30', '2026-12-03T16:30:00-00:00']) {
                assert.strictEqual(dayTWOfStored(v), '2026-12-04', v)
            }
            assert.strictEqual(dayTWOfStored('2026-12-05T10:00:00+23:59'), '2026-12-04')
            assert.strictEqual(dayTWOfStored('2026-12-03T17:00:00.000-23:59'), '2026-12-05')
            //照原字串. 小寫 z、無冒號之時差、2 月 30 日、24 時: Date.parse 收之且換算後為另一日, 故收錄與否可分辨
            for (let v of ['2026-12-03T23:00:00', '2026-12-03', '2026-12-03T23:00:00z', '2026-12-03T23:00:00-0500', '2026-12-03T23:00:00|08:00', '2026-12-03T23:00:00+99:99', '2026-12-03T23:00:00+24:00', '2026-12-03T23:00:00+08:60', '2026-02-30T23:00:00Z', '2026-12-03T24:00:00Z', '9999-12-31T16:00:00Z', ' 2026-12-03T23:00:00Z', 'abc', '']) {
                assert.strictEqual(dayTWOfStored(v), v.slice(0, 10), v)
            }
            //三位毫秒者之檢查同上(toISOString 之寫法走另一分支): 不存在之日期、24 時、小寫 z、無冒號之時差
            for (let v of ['2026-02-30T23:00:00.000Z', '2026-12-03T24:00:00.000Z', '2026-12-03T23:00:00.000z', '2026-12-03T23:00:00.000-0500']) {
                assert.strictEqual(dayTWOfStored(v), v.slice(0, 10), v)
            }
            assert.strictEqual(dayTWOfStored(123), '123')
        })

        //小數秒之寫法以 wsemi istimemsTZ 為準(恰三位; toISOString 之寫法); 下列照原字串之各例若被換算皆為次日
        it('小數秒只收恰三位;一、二、四位照原字串前 10 字', () => {
            assert.strictEqual(dayTWOfStored('2026-12-03T16:30:00.500Z'), '2026-12-04')
            assert.strictEqual(dayTWOfStored('2026-12-04T00:30:00.000+08:00'), '2026-12-04')
            for (let v of ['2026-12-03T16:30:00.5Z', '2026-12-03T16:30:00.12Z', '2026-12-03T16:30:00.1234Z', '2026-12-03T16:30:00.12-05:00']) {
                assert.strictEqual(dayTWOfStored(v), v.slice(0, 10), v)
            }
        })

        it('抽出檔之日期只取一次: 逐次回傳不同時點之 Date ⇒ 檔名與檔頭同一日(檢測之值即使用之值)', () => {
            let tt = makeTmp('dateTZonce')
            try {
                let n = 0
                class Shifting extends Date {
                    getTime() {
                        return Date.parse('2026-12-03T00:00:00Z') + (n++) * 86400000
                    }
                }
                let fp = path.join(tt.dir, 'feedback.md')
                fs.writeFileSync(fp, ['# 回饋', '', '| a | b |', '|---|---|', '| 1 | x |', '| 2 | y |', ''].join('\n'), 'utf8')
                let r = archiveFeedback({ fp, maxBytes: 1, keepRows: 1, date: new Shifting() })
                assert.deepEqual([r.file, fs.readFileSync(path.join(tt.dir, r.file), 'utf8').split('\n')[0]], ['feedback_20261203.md', '# feedback(20261203 抽出之舊列;原文照搬)'])
            }
            finally {
                tt.cleanup()
            }
        })

        it('todayTW 取現在之台北日期(注入時刻於台北凌晨與前一刻)', () => {
            for (let [at, day] of [[EARLY, '2026-12-04'], ['2026-12-03T15:59:00.000Z', '2026-12-03']]) {
                let restore = fakeClock(at)
                try {
                    assert.strictEqual(todayTW(), day, at)
                }
                finally {
                    restore()
                }
            }
        })
    })

    //②③④ 於子行程跑: 各主機時區之結果須相同(以 env.TZ 指定; 子行程回報實際生效之時差以核對)
    describe('②③④ 各主機時區(子行程 env.TZ)', function () {
        let ZONES = [['UTC', 0], ['Asia/Taipei', -480], ['America/New_York', 300], ['Pacific/Kiritimati', -840], ['Pacific/Pago_Pago', 660]]
        let t
        let results = {}
        before(() => {
            t = makeTmp('dateTZ')
            let nd = { nodeId: 'n1aaaaaaaaaaaaaa', round: 2, attempt: 1, status: 'verified', spec: { arms: ['A04_act'], base: null }, task: { goal: 'g' }, agent: null, plan: { target: 't', approach: 'a', hypotheses: [] }, code: { artifact: 'p.mjs' }, results: { claimed: {}, experiments: [] }, conclusion: { outcome: 'neutral', summary: '摘要甲', findings: [], limitations: [], nextIdeas: [] }, harness: { ok: true, score: { S: 1, ladder: 0, flags: {} } }, audit: { round: 2, by: 'm', trust: 'trusted', action: 'accept', evidence: ['e'], issues: [], reworkBrief: null, deleteWhy: null }, control: { inactiveArms: { arms: ['A04_act'], offDef: [], why: 'w', at: EARLY }, exposureRelease: { selHash: 'x', why: 'w2', at: EARLY }, form: { form: 'mechanism', why: 'w3', at: EARLY } } }
            let dd = { round: 2, audits: [], harness: { addendum: [{ at: EARLY, text: '更正甲' }] }, scope: { nodes: [], reworked: [] }, synthesis: { summary: 's' } }
            let child = path.join(t.dir, 'child.mjs')
            fs.writeFileSync(child, `import fs from 'fs'
import path from 'path'
import { fakeClock } from ${JSON.stringify(pathToFileURL(path.join(FD_ROOT, 'test', 'tools', 'fakeClock.mjs')).href)}
let restore = fakeClock(${JSON.stringify(EARLY)})
let SRC = ${JSON.stringify(SRC)}
let { archiveExperience, archiveFeedback } = await import(SRC + '/domain/archiveDocs.mjs')
let { renderNodeMd, renderDreamMd } = await import(SRC + '/arsi/records.mjs')
let { todayTW, dayTWOfStored } = await import(SRC + '/arsi/dayTW.mjs')
let { timeMsOf, tms, isoOf } = await import(SRC + '/cfg.mjs')
let { default: istime } = await import('wsemi/src/istime.mjs')
let { periodLenText } = await import(SRC + '/domain/factsText.mjs')
let dir = process.argv[2]
let sec = (i) => ['## 節' + i, '', i + '. **〔通用〕標題' + i + '**: ' + 'x'.repeat(200), ''].join('\\n')
let expText = ['# 經驗', '', sec(1), sec(2), sec(3)].join('\\n')
let fbText = ['# 回饋', '', '| a | b |', '|---|---|', ...[1, 2, 3, 4].map((i) => '| ' + i + ' | ' + 'y'.repeat(200) + ' |'), ''].join('\\n')
let arch = (name, date) => {
    let d = path.join(dir, name)
    fs.mkdirSync(d, { recursive: true })
    let fp = path.join(d, 'experience.md')
    fs.writeFileSync(fp, expText, 'utf8')
    let fb = path.join(d, 'feedback.md')
    fs.writeFileSync(fb, fbText, 'utf8')
    let r = archiveExperience({ fp, maxBytes: 100, keepBytes: 100, keepSections: 1, ...(date ? { date } : {}) })
    let f = archiveFeedback({ fp: fb, maxBytes: 100, keepRows: 1, ...(date ? { date } : {}) })
    return [r.file, fs.readFileSync(path.join(d, r.file), 'utf8').split('\\n')[0], f.file, fs.readFileSync(path.join(d, f.file), 'utf8').split('\\n')[0]]
}
let md = renderNodeMd(${JSON.stringify(nd)}).split('\\n').filter((l) => /^- (未作用之臂\\(主控補記|側別曝險之放行|形式\\(主控補記)/.test(l))
let dm = renderDreamMd(${JSON.stringify(dd)}).split('\\n').filter((l) => l.endsWith('更正甲'))
let now = new Date()
let out = {
    offset: new Date('2026-01-15T00:00:00Z').getTimezoneOffset(),
    localDay: [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((x) => String(x).padStart(2, '0')).join('-'),
    today: todayTW(),
    stored: ['2026-12-03T23:00:00', '2026-12-03', ' 2026-12-03T23:00:00Z'].map((v) => dayTWOfStored(v)),
    hist: ['1890-03-01T15:54:00Z', '1940-06-01T15:00:00Z', '1975-06-01T15:00:00.000Z', '1980-07-01T15:00:00.000Z', '2026-12-03T16:30:00.5Z'].map((v) => dayTWOfStored(v)),
    archHist: arch('hist', new Date('1975-06-01T15:00:00.000Z')),
    archNow: arch('now'),
    archAt: arch('at', new Date('2026-12-03T15:59:59.999Z')),
    archBad: arch('bad', new Date(NaN)),
    archFar: arch('far', new Date(8.64e15)),
    md,
    dm,
    time: ['2026-02-30T00:00:00Z', '2025-02-29T00:00:00', '2024-02-29T00:00:00+08:00', '2026-03-08T02:30:00Z', '0000-02-29T00:00:00Z', '2026-11-23T24:00:00Z'].map((v) => timeMsOf(v)),
    local: ['2026-02-30T00:00:00', '2024-02-29T00:00:00', '2026-03-08T02:30:00', '0099-12-31T23:59:59.5'].map((v) => istime(v)),
    gap: isoOf(tms('2026-03-08T02:30:00')),
    //末一案跨紐約夏令切換: 以本機時間解析者得 11 小時而成「約 0 日」
    len: [periodLenText('2026-03-01T00:00:00', '2026-06-01T00:00:00'), periodLenText('2026-03-08T00:00:00', '2026-03-09T00:00:00'), periodLenText('2026-03-08T00:00:00', '2026-03-08T12:00:00')],
    //不帶時區之時間字串(waitEvent --since 之寫法)依本機時區
    naive: timeMsOf('2026-01-15T10:00:00'),
}
restore()
console.log('OUT ' + JSON.stringify(out))
`, 'utf8')
            for (let [zone] of ZONES) {
                let r = spawnSync(process.execPath, [child, path.join(t.dir, zone.replace('/', '_'))], { cwd: t.dir, encoding: 'utf8', windowsHide: true, timeout: 60000, env: { ...process.env, TZ: zone, ARSI_ROOT: t.dir } })
                let line = String(r.stdout).split('\n').find((l) => l.startsWith('OUT '))
                assert.ok(line, `${zone}: ${r.status} ${String(r.stderr).slice(0, 800)}`)
                results[zone] = JSON.parse(line.slice(4))
            }
        })
        after(() => {
            t.cleanup()
        })

        it('子行程之時區確已生效(鑑別前提);西側時區之本機日期為前一日', () => {
            for (let [zone, offset] of ZONES) {
                assert.strictEqual(results[zone].offset, offset, zone)
            }
            assert.deepEqual(ZONES.map(([z]) => results[z].localDay), ['2026-12-03', '2026-12-04', '2026-12-03', '2026-12-04', '2026-12-03'])
        })

        it('節點文件之主控補記三列、做夢文件之迴圈註記、現在之日期:各主機時區皆為台北日期', () => {
            for (let [zone] of ZONES) {
                let o = results[zone]
                assert.strictEqual(o.today, '2026-12-04', zone)
                //無時區、只有日期、非時刻之已存值照原字串前 10 字(不依主機時區解析)
                assert.deepEqual(o.stored, ['2026-12-03', '2026-12-03', ' 2026-12-0'], zone)
                //歷史偏移之年代與一位小數秒之處置亦不隨主機時區而變
                assert.deepEqual(o.hist, ['1890-03-02', '1940-06-02', '1975-06-02', '1980-07-01', '2026-12-03'], zone)
                assert.deepEqual(o.md, [
                    '- 未作用之臂(主控補記;2026-12-04;以此為準): A04_act —— w',
                    '- 側別曝險之放行(主控;2026-12-04;綁定之指紋 —): w2',
                    '- 形式(主控補記;2026-12-04;以此為準): 〔機制〕 —— w3',
                ], zone)
                assert.deepEqual(o.dm, ['- (2026-12-04)更正甲'], zone)
            }
        })

        it('抽出檔之檔名與檔頭:未給日期 ⇒ 台北之今日;給時點 ⇒ 該時點之台北日期;無效之 Date 與超出年份範圍者 ⇒ 台北之今日', () => {
            let want = (ymd) => [`experience_${ymd}.md`, `# experience(${ymd} 抽出之舊條目;原文照搬,條號與標題不變)`, `feedback_${ymd}.md`, `# feedback(${ymd} 抽出之舊列;原文照搬)`]
            for (let [zone] of ZONES) {
                let o = results[zone]
                assert.deepEqual(o.archNow, want('20261204'), zone)
                assert.deepEqual(o.archAt, want('20261203'), zone)
                assert.deepEqual(o.archHist, want('19750602'), zone)
                assert.deepEqual(o.archBad, want('20261204'), zone)
                assert.deepEqual(o.archFar, want('20261204'), zone)
            }
        })

        it('時間字串之檢查與期間長度之寫法不隨主機時區而變(帶時區者、無時區之設定時刻、日光節約空窗之時刻)', () => {
            let ref = results.UTC
            assert.deepEqual(ref.time, [null, null, Date.parse('2024-02-28T16:00:00Z'), Date.parse('2026-03-08T02:30:00Z'), Date.parse('0000-02-29T00:00:00Z'), null])
            assert.deepEqual(ref.local, [false, true, true, false], '帶小數秒者不收')
            assert.strictEqual(ref.gap, '2026-03-08T02:30:00')
            assert.deepEqual(ref.len, ['約 3 個月', '約 1 日', '約 1 日'])
            for (let [zone, offset] of ZONES) {
                let o = results[zone]
                assert.deepEqual([o.time, o.local, o.gap, o.len], [ref.time, ref.local, ref.gap, ref.len], zone)
                //不帶時區者依本機時區(1 月之時差; offset = getTimezoneOffset)
                assert.strictEqual(o.naive, Date.UTC(2026, 0, 15, 10) + offset * 60000, zone)
            }
        })
    })
})
