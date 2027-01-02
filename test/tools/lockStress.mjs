//執行鎖之多行程探測(規則 R-RUN-20; 改了鎖之協定後執行; 不在 npm test 內, 結果為 0 者離開碼 0):
//  node test/tools/lockStress.mjs [--procs 8] [--rounds 200] [--beat-ms 3000]
//    ① 各回放一個殘留鎖(持有者已不存在), 全部行程同時取鎖 ⇒ 恰一個 ok, 夾內只剩鎖檔
//    ② 同 ①, 另放持有者已不存在之保護檔(前一次接手者中止於取代鎖檔之前)
//    ③ 一個行程連續更新心跳, 他行程連續讀取 ⇒ 無一次不可解析
//  工作行程設最低優先權, 並以替身使行程名稱之查詢立即失敗(視為仍持有; 查詢約 0.5 ~ 1 秒, 與互斥無關)
import fs from 'fs'
import os from 'os'
import path from 'path'
import crypto from 'crypto'
import { fork } from 'child_process'
import { syncBuiltinESMExports } from 'module'
import { fileURLToPath } from 'url'
import { acquireRunLock } from '../../src/arsi/runner.mjs'
import { NO_PID, makeTmp } from './synthLedger.mjs'

let numArg = (k, def) => {
    let i = process.argv.indexOf(`--${k}`)
    return i > 0 ? Number(process.argv[i + 1]) : def
}

if (process.send) {
    //工作行程: 'take' 取鎖並回報; 'drop' 釋放; 'beat' 於時限內連續更新心跳
    let fpLock = process.argv[2]
    let lock = null
    //查名稱之共用函數於呼叫時才取 child_process 之 spawnSync ⇒ 換掉模組物件之方法即可
    process.getBuiltinModule('child_process').spawnSync = () => ({ status: null, error: Object.assign(new Error('stand-in'), { code: 'ENOENT' }) })
    syncBuiltinESMExports()
    process.on('message', (m) => {
        if (m.cmd === 'take') {
            lock = acquireRunLock(fpLock)
            process.send({ ok: lock.ok })
        }
        else if (m.cmd === 'drop') {
            if (lock.ok) {
                lock.release()
            }
            process.send({ ok: true })
        }
        else {
            let n = 0
            for (let t0 = Date.now(); Date.now() - t0 < m.ms; n++) {
                lock.beat()
            }
            process.send({ ok: true, n })
        }
    })
    process.on('disconnect', () => process.exit(0))
}
else {
    let nProc = numArg('procs', 8)
    let nRound = numArg('rounds', 200)
    let beatMs = numArg('beat-ms', 3000)
    let t = makeTmp('lockStress')
    let fpLock = path.join(t.dir, 'round.lock')
    let kids = Array.from({ length: nProc }, () => fork(fileURLToPath(import.meta.url), [fpLock], { windowsHide: true }))
    for (let k of kids) {
        os.setPriority(k.pid, os.constants.priority.PRIORITY_LOW)
    }
    let ask = (k, m) => new Promise((resolve, reject) => {
        let onExit = (code) => reject(new Error(`工作行程提前結束(${code})`))
        k.once('exit', onExit)
        k.once('message', (r) => {
            k.off('exit', onExit)
            resolve(r)
        })
        k.send(m)
    })
    let askAll = (m) => Promise.all(kids.map((k) => ask(k, m)))
    let nBad = 0
    try {
        for (let withGuard of [false, true]) {
            let hist = {}
            let nLeft = 0
            for (let i = 0; i < nRound; i++) {
                let text = JSON.stringify({ pid: NO_PID, token: crypto.randomUUID(), startedAt: '2026-01-01T00:00:00.000Z', beatAt: '2026-01-01T00:00:00.000Z' })
                fs.writeFileSync(fpLock, text)
                if (withGuard) {
                    let key = crypto.createHash('sha256').update(text).digest('hex').slice(0, 16)
                    fs.writeFileSync(`${fpLock}.takeover.${key}`, JSON.stringify({ pid: NO_PID, token: crypto.randomUUID() }))
                }
                let nOk = (await askAll({ cmd: 'take' })).filter((r) => r.ok).length
                hist[nOk] = (hist[nOk] || 0) + 1
                nLeft += fs.readdirSync(t.dir).length === 1 ? 0 : 1
                await askAll({ cmd: 'drop' })
            }
            nBad += nRound - (hist[1] || 0) + nLeft
            console.log(`${withGuard ? '② 殘留鎖加殘留之保護檔' : '① 殘留鎖'}: ${nProc} 個行程、${nRound} 回;每回取得者數 → 回數 ${JSON.stringify(hist)};夾內另有他檔者 ${nLeft} 回`)
        }
        await ask(kids[0], { cmd: 'take' })
        let beat = { n: null }
        let beating = ask(kids[0], { cmd: 'beat', ms: beatMs }).then((r) => {
            beat.n = r.n
        })
        let nRead = 0
        let nBroken = 0
        let codes = {}
        while (beat.n === null) {
            for (let i = 0; i < 50; i++) {
                nRead++
                try {
                    JSON.parse(fs.readFileSync(fpLock, 'utf8'))
                }
                catch (err) {
                    let c = err.code || 'unparsable'
                    codes[c] = (codes[c] || 0) + 1
                    nBroken += err.code ? 0 : 1
                }
            }
            await new Promise((resolve) => setImmediate(resolve))
        }
        await beating
        nBad += nBroken
        console.log(`③ 心跳 ${beatMs} 毫秒: 更新 ${beat.n} 次、讀取 ${nRead} 次、不可解析 ${nBroken} 次、讀取錯誤 ${JSON.stringify(codes)}`)
    }
    finally {
        await Promise.all(kids.map((k) => new Promise((resolve) => {
            k.once('exit', resolve)
            k.disconnect()
        })))
        t.cleanup()
    }
    console.log(nBad ? `不合 ${nBad} 次` : '全部符合')
    process.exitCode = nBad ? 1 : 0
}
