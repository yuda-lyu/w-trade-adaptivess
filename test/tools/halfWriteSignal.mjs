import fs from 'node:fs'
import path from 'node:path'
import { syncBuiltinESMExports } from 'node:module'


//測試用之預載(node --import; 須列在 holdAtExit.mjs 之前, 使其所取之 writeFileSync 即本檔之包裝): 讓「寫信號檔」停在寫到一半, 供父行程於該時點讀
//  對象: 本行程第一次以 writeFileSync 寫檔名以 signal.json 起首之檔(含同夾之暫存名 signal.json.….tmp)
//  做法: 先寫前半 → 於同夾建 half.mark → 等同夾之 half.resume 出現(最長 60 秒, 防懸置)→ 寫完整內容
let done = false
let orig = fs.writeFileSync
fs.writeFileSync = function (p, data, opt) {
    if (done || typeof p !== 'string' || !path.basename(p).startsWith('signal.json')) {
        return orig.apply(this, arguments)
    }
    done = true
    let s = String(data)
    orig(p, s.slice(0, Math.floor(s.length / 2)), opt)
    let dir = path.dirname(p)
    orig(path.join(dir, 'half.mark'), '', 'utf8')
    let cell = new Int32Array(new SharedArrayBuffer(4))
    let t0 = Date.now()
    while (!fs.existsSync(path.join(dir, 'half.resume')) && Date.now() - t0 < 60000) {
        Atomics.wait(cell, 0, 0, 20)
    }
    orig(p, s, 'utf8')
}
syncBuiltinESMExports()
