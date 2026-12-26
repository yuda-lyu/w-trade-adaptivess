import fs from 'fs'
import path from 'path'
import { writeSynthLedger } from './synthLedger.mjs'


//測試用(規則 R-EV-64): 時間成塊之合成帳本 —— 已知「無挑選內容」或「有挑選內容」者, 供量誤判率與檢出率
//  做法: 先以 writeSynthLedger 寫出一份帳本(靜態欄、K 線、因子), 再以本檔所生成之訂單覆寫五個逐單欄(off / ent / ext / pnl / mode)
//  writeTimeLedger: 各族之活躍期不同, 固定挑一族(單數與隨機組相近)
//    策略分兩側(偶數 = 做多、奇數 = 做空), 每側 nFam 個族、每族 perFam 隻; 時間分塊(blockDays 日), 每塊有一個行情值 R(平均為 0; 各塊獨立),
//    每族每側於每塊各有「活躍 / 安靜」之狀態(各塊獨立、各半), 活躍者一塊內之進場數多、安靜者少
//    每單損益 = ±R(做多 +、做空 −)+ 個別雜訊 + (第 0 族另加 edge)
//    edge = 0 ⇒ 各族之分布相同: 固定挑第 0 族者「沒有挑選內容」, 而其逐日損益與行情於時間上成塊(同族同時活躍); edge > 0 ⇒ 第 0 族每單多賺 edge, 「有挑選內容」
//    skew > 0 ⇒ 個別雜訊改為偏態(少數大賺、平時小賠; 平均仍為 0)
//  writeDriftLedger: 全部策略之每單期望值相同(沒有挑選內容), 而行情有漂移(做多每單平均 +drift、做空 −drift), 各策略之活躍程度各自 14 日一塊切換
//    ⇒ 挑「近 7 日進場最多者」(busyPick)之單數多於隨機組(約 1.24 倍), 未按單數調整之超額含「多出之單數 × 漂移」

export let WARM_DAYS = 28
let BPD = 6 //4 小時一根

//rngOf, 32 位元之虛擬亂數(mulberry32); 種子相同者序列相同
export let rngOf = (seed) => {
    let a = seed >>> 0
    return () => {
        a = (a + 0x6D2B79F5) >>> 0
        let t = a
        t = Math.imul(t ^ (t >>> 15), t | 1)
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}
//normOf, 標準常態(Box–Muller)
export let normOf = (r) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r())

let writeBin = (fp, arr) => fs.writeFileSync(fp, Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength))

//writeOrders, 覆寫五個逐單欄: 逐策略逐棒以 rateOf(s, b) 之機率進場(同棒至多一單; 持有 1 ~ 6 棒; 出場棒超出帳本者未結, 損益 0), 損益取 pnlOf(s, b)
let writeOrders = (dir, { n, nBars, side, rnd, rateOf, pnlOf, key }) => {
    let off = new Uint32Array(n + 1)
    let ent = []
    let ext = []
    let pnl = []
    for (let s = 0; s < n; s++) {
        off[s] = ent.length
        for (let b = 0; b < nBars; b++) {
            if (rnd() < rateOf(s, b)) {
                let x = b + 1 + Math.floor(rnd() * 6)
                let v = pnlOf(s, b)
                ent.push(b)
                ext.push(x < nBars ? x : -1)
                pnl.push(x < nBars ? v : 0)
            }
        }
    }
    off[n] = ent.length
    writeBin(path.join(dir, 'off.u32'), off)
    writeBin(path.join(dir, 'ent.i32'), Int32Array.from(ent))
    writeBin(path.join(dir, 'ext.i32'), Int32Array.from(ext))
    writeBin(path.join(dir, 'pnl.f32'), Float32Array.from(pnl))
    writeBin(path.join(dir, 'mode.i8'), Int8Array.from(side))
    let fpMeta = path.join(dir, 'meta.json')
    let meta = JSON.parse(fs.readFileSync(fpMeta, 'utf8'))
    fs.writeFileSync(fpMeta, JSON.stringify({ ...meta, key, nOrders: ent.length }), 'utf8')
}

/**
 * 寫出時間成塊之合成帳本(4 小時一根;起點 2022-07-01;前 28 日為暖機,其後 weeks 週)
 *
 * @param {String} dir 輸入帳本資料夾路徑(自建)
 * @param {Object} [opt={}] 輸入選項
 * @param {Integer} [opt.seed=1] 輸入亂數種子
 * @param {Number} [opt.weeks=26] 輸入暖機後之週數(可為小數,其日數須為整數)
 * @param {Integer} [opt.blockDays=14] 輸入一塊之日數
 * @param {Number} [opt.edge=0] 輸入第 0 族每單多賺之損益(0 = 無挑選內容)
 * @param {Number} [opt.skew=0] 輸入個別雜訊之偏態(0 = 常態)
 * @param {Integer} [opt.nFam=6] 輸入每側之族數
 * @param {Integer} [opt.perFam=4] 輸入每族每側之策略數
 * @returns {Object} 回傳 { dir, n, nBars, fam(策略序號 → 族), side(策略序號 → 1 / -1), warmupDays }
 */
export let writeTimeLedger = (dir, { seed = 1, weeks = 26, blockDays = 14, edge = 0, skew = 0, nFam = 6, perFam = 4 } = {}) => {
    let n = nFam * perFam * 2
    let nDays = WARM_DAYS + Math.round(weeks * 7)
    let nBars = nDays * BPD
    writeSynthLedger(dir, { n, nBars, seed })
    let rnd = rngOf(seed * 7919 + 13)
    let nBlk = Math.ceil(nDays / blockDays)
    let R = Array.from({ length: nBlk }, () => normOf(rnd))
    //busy[塊][族 * 2 + 側]
    let busy = Array.from({ length: nBlk }, () => Array.from({ length: nFam * 2 }, () => rnd() < 0.5))
    let fam = Array.from({ length: n }, (_, s) => Math.floor(s / 2) % nFam)
    let side = Array.from({ length: n }, (_, s) => (s % 2 === 0 ? 1 : -1))
    let blk = (b) => Math.floor(b / BPD / blockDays)
    writeOrders(dir, {
        n,
        nBars,
        side,
        rnd,
        key: `synthTime${seed}`,
        rateOf: (s, b) => (busy[blk(b)][fam[s] * 2 + (s % 2)] ? 0.15 : 0.03),
        //偏態雜訊: 機率 0.1 賺 0.9 × skew、機率 0.9 賠 0.1 × skew(平均 0)
        pnlOf: (s, b) => side[s] * R[blk(b)] + (skew > 0 ? (rnd() < 0.1 ? 0.9 : -0.1) * skew : normOf(rnd)) + (fam[s] === 0 ? edge : 0),
    })
    return { dir, n, nBars, fam, side, warmupDays: WARM_DAYS }
}

/**
 * 寫出「單數多於隨機組而沒有挑選內容」之合成帳本(200 隻策略、偶數做多;4 小時一根;前 28 日為暖機,其後 weeks 週;行情與活躍程度各以 14 日為一塊)
 *
 * @param {String} dir 輸入帳本資料夾路徑(自建)
 * @param {Object} [opt={}] 輸入選項
 * @param {Integer} [opt.seed=1] 輸入亂數種子
 * @param {Integer} [opt.weeks=26] 輸入暖機後之週數
 * @param {Number} [opt.drift=0.2] 輸入做多每單之漂移(做空為其負值;各單個別雜訊之標準差為 1)
 * @returns {Object} 回傳 { dir, n, nBars, warmupDays }
 */
export let writeDriftLedger = (dir, { seed = 1, weeks = 26, drift = 0.2 } = {}) => {
    let n = 200
    let blockBars = 14 * BPD
    let nBars = (WARM_DAYS + weeks * 7) * BPD
    writeSynthLedger(dir, { n, nBars, seed })
    let rnd = rngOf(seed * 131 + 7)
    let nBlk = Math.ceil(nBars / blockBars)
    let R = Array.from({ length: nBlk }, () => 0.3 * normOf(rnd))
    let busy = Array.from({ length: n }, () => Array.from({ length: nBlk }, () => rnd() < 0.5))
    let side = Array.from({ length: n }, (_, s) => (s % 2 === 0 ? 1 : -1))
    let blk = (b) => Math.floor(b / blockBars)
    writeOrders(dir, {
        n,
        nBars,
        side,
        rnd,
        key: `synthDrift${seed}`,
        rateOf: (s, b) => (busy[s][blk(b)] ? 0.12 : 0.04),
        pnlOf: (s, b) => side[s] * (R[blk(b)] + drift) + normOf(rnd),
    })
    return { dir, n, nBars, warmupDays: WARM_DAYS }
}

//busyPick, 挑近 7 日進場最多之 10 隻做多策略(同數者以序號之固定小數區分); 於 writeDriftLedger 之帳本為「沒有挑選內容而單數較多」
export let busyPick = (ctx) => {
    let h = []
    for (let s = 0; s < ctx.n; s += 2) {
        h.push([ctx.entryDays(s, 7).length + (s % 97) / 1000, s])
    }
    return h.sort((a, b) => b[0] - a[0]).slice(0, 10).map((v) => v[1])
}
