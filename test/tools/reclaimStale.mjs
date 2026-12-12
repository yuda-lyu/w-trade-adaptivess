//測試用(unit-pauseResume 之「接續前已有人回收」案): 以引擎之 store.reclaimStale() 回收遺留認領(模擬他行程之探索或回收先於本次接續)
//  專案根 = 環境變數 ARSI_ROOT(由呼叫端之 spawn 給;已有 settings.json);標準輸出之末列 = JSON { reclaimed: [節點 id] }
import { makeProject } from '../../src/domain/domain.mjs'

let P = makeProject(undefined, { gate: null })
let out = P.rsi.store.reclaimStale()
console.log(JSON.stringify({ reclaimed: out }))
