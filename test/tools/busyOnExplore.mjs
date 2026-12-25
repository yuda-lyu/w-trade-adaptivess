//測試用之預載(node --import <本檔之 file URL> src/cli/rsi.mjs …; unit-pauseResume 之 D1 案):
//  首次寫入「stage 為 explore 之狀態檔 STATUS.json」(原子寫入: 先寫同夾之 STATUS.json.<…>.tmp 再改名, 故以檔名之開頭認)時(g_rsi.mjs 之 runOne: 問過引擎之 resumableRound() 之後、rsi.auto 之前),
//  把環境變數 QBUSY_ROUND_DIR 所指之輪夾之心跳 .alive.json 改為存活之他行程(QBUSY_PID;紀錄時刻 = 現在 ⇒ 引擎判為存活)
//  ⇒ 重現「兩次詢問之間該輪變為不可接手」(單一執行之鎖之下仍可因存活判定之寬限或程序清單查詢失敗而發生)
//  只改寫一次;未設兩個環境變數者不動作(對其他測試無作用)
import fs from 'fs'
import path from 'path'
import { syncBuiltinESMExports } from 'module'

let fdRound = process.env.QBUSY_ROUND_DIR
let pid = Number(process.env.QBUSY_PID)
if (fdRound && Number.isSafeInteger(pid) && pid > 0) {
    let orig = fs.writeFileSync
    let fired = false
    fs.writeFileSync = function (fp, data, ...rest) {
        let r = orig.call(this, fp, data, ...rest)
        if (!fired && typeof fp === 'string' && path.basename(fp).startsWith('STATUS.json') && typeof data === 'string' && /"stage": "explore"/.test(data)) {
            fired = true
            let now = new Date().toISOString()
            orig(path.join(fdRound, '.alive.json'), JSON.stringify({ pid, pidStartedAt: now, beatAt: now }))
        }
        return r
    }
    syncBuiltinESMExports()
}
