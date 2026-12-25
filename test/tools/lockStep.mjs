//測試用之子行程(unit-runLock): 取執行鎖一次, 可停在指定之步驟, 供父行程於該時點起另一個行程觀察互斥(競態以檔案閘重現, 不以延時)
//  環境變數: LS_LOCK 鎖檔; LS_STOP 停留點; LS_SIG 到達停留點時建立之信號檔; LS_GO 出現後才繼續(最長 60 秒, 逾時以離開碼 9 結束)
//    appear  使鎖檔名第一次出現之 fs 呼叫返回之後
//    replace 第一次刪除或取代鎖檔之 fs 呼叫之前
//    guard   建立保護檔之 fs 呼叫之前
//  結束時於標準輸出印一列 JSON { ok, why }; 不釋放鎖(行程結束後鎖檔即為殘留)
import fs from 'fs'

let { LS_LOCK: fpLock, LS_STOP: stop, LS_SIG: sig, LS_GO: go } = process.env
let orig = { ...fs }
let stopped = !stop
let hold = () => {
    stopped = true
    orig.writeFileSync(`${sig}.tmp`, String(process.pid))
    orig.renameSync(`${sig}.tmp`, sig)
    let cell = new Int32Array(new SharedArrayBuffer(4))
    for (let t0 = Date.now(); !orig.existsSync(go);) {
        if (Date.now() - t0 > 60000) {
            process.exit(9)
        }
        Atomics.wait(cell, 0, 0, 20)
    }
}
for (let op of ['openSync', 'writeFileSync', 'linkSync', 'renameSync', 'copyFileSync', 'rmSync', 'unlinkSync']) {
    fs[op] = (...args) => {
        let target = ['linkSync', 'renameSync', 'copyFileSync'].includes(op) ? args[1] : args[0]
        if (!stopped && stop === 'replace' && target === fpLock && ['renameSync', 'rmSync', 'unlinkSync'].includes(op)) {
            hold()
        }
        if (!stopped && stop === 'guard' && /\.takeover\.[0-9a-f]{16}$/.test(String(target))) {
            hold()
        }
        let had = orig.existsSync(fpLock)
        let r = orig[op](...args)
        if (!stopped && stop === 'appear' && !had && orig.existsSync(fpLock)) {
            hold()
        }
        return r
    }
}
let { acquireRunLock } = await import('../../src/arsi/runner.mjs')
let r = acquireRunLock(fpLock)
console.log(JSON.stringify({ ok: r.ok, why: r.why || null }))
