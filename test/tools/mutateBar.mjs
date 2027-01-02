/* eslint-disable quotes, no-template-curly-in-string -- 本檔之字串多為「原始碼之片段」(含單引號與 ${…}), 以雙引號書寫以免逐一跳脫 */
import fs from 'fs'
import path from 'path'
import { spawnSync } from 'child_process'
import { FD_ROOT, FD_TMP } from './synthLedger.mjs'
import { dupIdsOf } from './mutateIds.mjs'


//變異檢查(規則 R-EV-44、R-REC-36、R-REC-34 之守門之鑑別力; Gitea #184; Q 系列為 R-EV-46 之 api.fillRandom; M 系列為 R-REC-38、R 系列為 R-BT-6; G、H 系列為 R-RUN-11、N、O 系列為 R-BT-7、U 系列為 R-REC-39; Y 系列為搜尋樣式取自檔(verifyCmdScan.mjs 之 patFileOf)、J 系列為近期版之超額之取值(domain.mjs 之 recentDiagOf / recentExcessOf)、Z 系列為迴圈專用之環境變數(verify.mjs 之 forbiddenPats; 皆為 Gitea #198 之主控另加之三項); SK 系列為 R-REC-40(排序鍵)、BL 系列為 R-REC-41(輪末之附算一併處理待補算; BL17 起為不重試之失敗之紀錄)、RX 系列為 R-REC-42(迴圈之重放一併載入擴充診斷); DR 系列為 R-REC-38 ⑦(近期活躍度版之診斷之「有值」之唯一判準; diagRead.mjs 之 recentDiagOf 與驗證、共同儲存區之讀取點)、UQ 系列為 R-PKG-9(變異工具之 --check 另核編號唯一; 皆為 Gitea #199 之主控另加); EH 系列為 R-REC-43、R-REC-44(迴圈檢查之提示「單峰交付」「選集與他節點相同」; 判定在 verifyEvalHints.mjs, EH37 之錨點在 verify.mjs 之 dirNodeIdsOf); VZ 系列為 R-BT-10(節點之禁區涵蓋 verify* / backtest* 與任務書之檔名樣式一致)、AW 系列為 R-BT-9(可讀之他節點工作夾三處共用 verify.mjs 之 allowWorkOf; 皆為 Gitea #200 之主控另加); SD 系列為 R-REC-47(任務書之「可疑方向」、資訊來源之三級、量尺句、審組成之一句與合約之判讀名詞; 錨點在 texts.mjs 與 contract/pick-contract.md); SB 系列為 R-EV-47(子庫之規則與 --subset)與 R-EV-48(庫況體檢與其拒跑);EX 系列為 R-REC-48(側別曝險之判定、效果與放行)、SR 系列為 R-REC-50(全樹之側別讀數)、GD 系列為 R-REC-49(量尺之並列與選配之主鍵); MC 系列為 R-REC-51(成員穩健性之附算與「成員依賴」之提示)、PD 系列為 R-REC-51 ⑤(附算之時點: 求解窗後段與成員穩健性移到派做夢之前、同一項每輪至多一次、紀錄每輪記一次)、HC 系列為 R-REC-49 ⑤(「有內容」之單一定義: 並列、主鍵、補位之底、估法之候選)、VZ08 為 R-BT-10 ⑥(成員依賴之判定與門檻在禁區內之檔); FM 系列為 R-REC-53(成品之形式之紀錄)、FG 系列為 R-REC-54(只計〔機制〕)、BK 系列為 R-RUN-9 ④ 與 R-RUN-13(補位之開關)、NE 系列為 R-REC-55(任務書之舊預設與側別曝險之句)、MX 系列為 R-RUN-16 與 R-BT-13(節點之混用與新 kind、codex 之事件流之稽核)、MK 系列為 R-RUN-17(OpenCode Go 之多把金鑰依月額度之重置時刻選用; 1.0.84 起排序經 w-dispatch-ai 之 orderGoKeys)、WP、KS、AG 系列為 R-RUN-18(w-dispatch-ai 之純函數: 起首之核對、金鑰清單之拆分、antigravity 之群組候選); 指令解析已自 verify.mjs 搬入 verifyCmdScan.mjs[原 cmdScan.mjs], 錨點之檔隨之): 於 test/_tmp/ 之複本逐一植入一處變異(把新檢測或新接線改回舊行為, 或改成錯的寫法), 跑守門之測試, 須轉紅(被殺)
//  用法(測試以 quiet-run --lock 執行): node test/tools/mutateBar.mjs [--list] [--check] [--control-only] [--only <id,id…>] [--from <序> --to <序>] [--files <檔,…>] [--out <結果.json>]
//    --files 只跑錨點在所列檔(相對套件根, 逗號分隔)之變異, 供只跑本輪改動檔; 與 --only / --from / --to 取交集; 缺值、檔不存在、篩後 0 項 ⇒ 離開碼 2
//    --check 只核對各變異之錨點(須恰出現一次; all 者至少一次), 不跑測試; 另核全部變異之編號唯一(重複者列出並以非 0 離開; R-PKG-9);未被殺者(survived)為測試之缺口 —— 補測試,不是補斷言(見 sgud/exp 之變異作法)
//    --control-only 只跑對照(守門之測試與所選變異之優先測試, 不植入變異)並列出所選變異中「無法判定」者, 供不重跑全部變異而盤點分類
//  對照 = 無變異之複本跑守門之測試(GUARDS; 須全綠, 否則中止)與所選變異之優先測試(不在 GUARDS 內者, 各單獨跑一次):
//    優先測試於對照即失敗者(複本內之失敗與變異無關, 例: 測試內之規則運算式不合複本之路徑), 其變異記為 UNDECIDABLE(無法判定): 不植入、不記為被殺(否則該測試之無關失敗會被誤記為變異被殺)
//  複本不含 node_modules(由上層 node_modules 解析); 每個變異跑完還原; 結束刪複本
let GUARDS = ['unit-evalNums', 'unit-factsResidue', 'unit-evalFingerprint', 'unit-barHours']

//M, [編號, 檔(相對套件根), 變異之編輯 [[找, 換, 全部?]…], 優先跑之測試(其餘於其後)]
let M = [
    //── barGrid.mjs ──
    ['B01', 'src/eval/barGrid.mjs', [['Math.abs(m - mi) < 1e-9 && 1440 % mi === 0', 'Math.abs(m - mi) < 1e-9']], ['unit-barHours']],
    ['B02', 'src/eval/barGrid.mjs', [['- time0Ms) % barMs === 0', '- time0Ms) % 86400000 === 0']], ['unit-barHours']],
    ['B03', 'src/eval/barGrid.mjs', [['    if (v !== true) {', '    if (false) {']], ['unit-barHours']],
    ['B04', 'src/eval/barGrid.mjs', [['    if (!(f <= trainEndBar)) {', '    if (false) {']], ['unit-barHours']],
    ['B05', 'src/eval/barGrid.mjs', [['throw new Error(`invalid ${where}: must be a time on the bar grid of the ledger`)', 'return']], ['unit-evalNums']],
    ['B06', 'src/eval/barGrid.mjs', [["    gridCheck(tr.end, meta, 'periods.train.end')", '    void 0']], ['unit-evalNums']],
    ['B07', 'src/eval/barGrid.mjs', [["    gridCheck(periodAt(st, 'backtest', 'start'), meta, 'periods.backtest.start')", '    void 0']], ['unit-evalNums']],
    ['B08', 'src/eval/barGrid.mjs', [["(t) => onBarGrid(t, time0Ms, barMs)", "(t) => typeof t === 'string'"]], ['unit-barHours']],
    ['B09', 'src/eval/barGrid.mjs', [['    trainFromBarOf(st, meta, Math.round((Date.parse(`${tr.end}Z`) - time0Ms) / barMs))', '    void 0']], ['unit-barHours']],
    ['B10', 'src/eval/barGrid.mjs', [["    evalNumsOf(st && st.eval, bpd, 'eval')", '    void 0']], ['unit-evalNums']],
    ['B11', 'src/eval/barGrid.mjs', [['        if (!Number.isInteger(out[k] * bpd)) {', '        if (false) {']], ['unit-evalNums']],
    ['B12', 'src/eval/barGrid.mjs', [['Number.isInteger(out[k] * bpd)', 'Number.isInteger(out[k])']], ['unit-evalNums']],
    ['B13', 'src/eval/barGrid.mjs', [[".replace(/^invalid cfg\\./, 'invalid eval.')", ".replace(/^invalid cfg\\./, 'invalid cfg.')"]], ['unit-evalNums']],
    ['B14', 'src/eval/barGrid.mjs', [['|opt\\.nullDraws|--null)', '|opt\\.nullDraws)']], ['unit-evalNums']],
    ['B15', 'src/eval/barGrid.mjs', [['let periodAt = (st, seg, end) => objOf(periodsOf(st)[seg])[end]', 'let periodAt = (st, seg, end) => periodsOf(st)[seg][end]']], ['unit-evalNums']],
    ['B16', 'src/eval/barGrid.mjs', [['    let tr = objOf(periodsOf(st).train)', '    let tr = periodsOf(st).train']], ['unit-evalNums']],
    //── cfgNum.mjs ──
    ['C01', 'src/eval/cfgNum.mjs', [["    return k[2] ? rd.strictInt(key, def, k[1], k[0]) : rd.strictNum(key, def, k[1], k[0])\n", "    return k[2] ? rd.strictInt(key, def, {}, k[0]) : rd.strictNum(key, def, {}, k[0])\n"]], ['unit-evalNums']],
    ['C02', 'src/eval/cfgNum.mjs', [["    return k[2] ? rd.strictInt(key, def, k[1], k[0]) : rd.strictNum(key, def, k[1], k[0])\n", "    if (rd.read(key) === null) {\n        throw new Error('null')\n    }\n    return k[2] ? rd.strictInt(key, def, k[1], k[0]) : rd.strictNum(key, def, k[1], k[0])\n"]], ['unit-evalNums']],
    ['C03', 'src/eval/cfgNum.mjs', [["    return k[2] ? rd.strictInt(key, def, k[1], k[0]) : rd.strictNum(key, def, k[1], k[0])\n", "    let x = k[2] ? rd.strictInt(key, def, k[1], k[0]) : rd.strictNum(key, def, k[1], k[0])\n    return rd.read(key) === undefined || rd.read(key) === null ? x : rd.read(key)\n"]], ['unit-evalNums']],
    ['C04', 'src/eval/cfgNum.mjs', [["    return k[2] ? rd.strictInt(key, def, k[1], k[0]) : rd.strictNum(key, def, k[1], k[0])\n", "    if (typeof rd.read(key) === 'boolean') {\n        return Number(rd.read(key))\n    }\n    return k[2] ? rd.strictInt(key, def, k[1], k[0]) : rd.strictNum(key, def, k[1], k[0])\n"]], ['unit-evalNums']],
    ['C05', 'src/eval/cfgNum.mjs', [["nullDraws: [64, 'nonNegInt']", "nullDraws: [32, 'nonNegInt']"]], ['unit-evalNums']],
    ['C06', 'src/eval/cfgNum.mjs', [["actBins: [10, 'binCount']", "actBins: [10, 'posInt']"]], ['unit-evalNums']],
    ['C12', 'src/eval/cfgNum.mjs', [["{ min: 1, max: 256 }", "{ min: 1, max: 257 }"]], ['unit-evalNums']],
    ['C13', 'src/eval/cfgNum.mjs', [["{ min: 1, max: 256 }", "{ min: 1, max: 255 }"]], ['unit-evalNums']],
    ['B17', 'src/eval/barGrid.mjs', [["    for (let [seg, end] of [['train', 'start'], ['backtest', 'end']]) {", "    for (let [seg, end] of [['train', 'start']]) {"]], ['unit-evalNums']],
    ['B18', 'src/eval/barGrid.mjs', [["if (!istime(periodAt(st, seg, end))) {", "if (typeof periodAt(st, seg, end) !== 'string') {"]], ['unit-evalNums']],
    ['C07', 'src/eval/cfgNum.mjs', [["sideActHalf: [50, 'nonNegInt']", "sideActHalf: [50, 'nonNegNum']"]], ['unit-evalNums']],
    ['C08', 'src/eval/cfgNum.mjs', [["cadenceDays: [7, 'posNum']", "cadenceDays: [7, 'nonNegNum']"]], ['unit-evalNums']],
    ['C09', 'src/eval/cfgNum.mjs', [["warmupDays: [180, 'nonNegNum']", "warmupDays: [180, 'posNum']"]], ['unit-evalNums']],
    ['C10', 'src/eval/cfgNum.mjs', [["    return k[2] ? rd.strictInt(key, def, k[1], k[0]) : rd.strictNum(key, def, k[1], k[0])\n", "    if (typeof rd.read(key) === 'string') {\n        return Number(rd.read(key))\n    }\n    return k[2] ? rd.strictInt(key, def, k[1], k[0]) : rd.strictNum(key, def, k[1], k[0])\n"]], ['unit-evalNums']],
    ['C11', 'src/eval/cfgNum.mjs', [["let rd = sectOf(ev, who)\n", "let rd = sectOf(ev, 'eval')\n"]], ['unit-evalNums']],
    //── evalCore.mjs ──
    ['E01', 'src/eval/evalCore.mjs', [["let cfgNums = evalNumsOf(cfg, bpd, 'cfg')", "let cfgNums = evalNumsOf(cfg, 1, 'cfg')"]], ['unit-evalNums']],
    ['E02', 'src/eval/evalCore.mjs', [["let nullDraws = cfgKeyOf(rdOpt, 'nullDraws', cfgNums.nullDraws, 'nonNegInt')", "let nullDraws = opt.nullDraws === undefined || opt.nullDraws === null ? cfgNums.nullDraws : opt.nullDraws"]], ['unit-evalNums']],
    ['E03', 'src/eval/evalCore.mjs', [['let nBins = cfgNums.actBins', 'let nBins = 10']], ['unit-barHours']],
    ['E04', 'src/eval/evalCore.mjs', [['let half = cfgNums.sideActHalf', 'let half = 50']], ['unit-barHours']],
    ['E05', 'src/eval/evalCore.mjs', [['let halfSA = cfgNums.sideActHalf', 'let halfSA = 50']], ['unit-barHours']],
    ['E06', 'src/eval/evalCore.mjs', [['let warmupDays = cfgNums.warmupDays', 'let warmupDays = cfg.warmupDays === undefined ? 180 : cfg.warmupDays']], ['unit-barHours']],
    ['E07', 'src/eval/evalCore.mjs', [['let cadenceDays = cfgNums.cadenceDays', 'let cadenceDays = cfg.cadenceDays === undefined ? 7 : cfg.cadenceDays']], ['unit-barHours']],
    ['E08', 'src/eval/evalCore.mjs', [["let fe = fitEndOf(cfg.fitEnd, time0Ms, barMs, 'cfg')", "let fe = cfg.fitEnd || {}"]], ['unit-barHours']],
    ['E09', 'src/eval/evalCore.mjs', [['(f > 0 ? lowerBound(L.ent, L.off[s], L.off[s + 1], f) : L.off[s])', 'L.off[s]']], ['unit-barHours']],
    ['E10', 'src/eval/evalCore.mjs', [['        if (!(f >= 0 && f <= b)) {', '        if (false) {']], ['unit-barHours']],
    //── cli/eval.mjs ──
    ['V01', 'src/cli/eval.mjs', [[': { phases: [0, 3], horizons: [evNums.cadenceDays], nullDraws: 0 }', ': { phases: [0, 3], horizons: [st.eval.cadenceDays], nullDraws: 0 }']], ['unit-evalNums']],
    //V02 為等價變異(第 5 欄 'equiv'): 完整評估之 opt.nullDraws 取設定之原值時, evalPolicy 自身亦以 cfgNumOf 檢測並轉型 ⇒ 結果相同; 保留此項以記錄「兩層各自檢測」之設計
    ['V02', 'src/cli/eval.mjs', [['horizons: evLists.horizons, nullDraws: evNums.nullDraws }', 'horizons: evLists.horizons, nullDraws: st.eval.nullDraws }']], ['unit-evalNums'], 'equiv'],
    ['V03', 'src/cli/eval.mjs', [["if (nullArg !== null && !(typeof nullArg === 'number' && Number.isSafeInteger(nullArg) && nullArg >= 0)) {", 'if (false) {']], ['unit-evalNums']],
    ['V04', 'src/cli/eval.mjs', [['if (nullArg !== null) {', "if (typeof nullArg === 'number' && false) {"]], ['unit-evalNums']],
    ['V05', 'src/cli/eval.mjs', [["writeJson(path.resolve(fpOut), { ok: false, ...memberInfo(), error: msg, code: 'CONFIG_INVALID' })", 'void 0']], ['unit-evalNums']],
    ['V06', 'src/cli/eval.mjs', [['    checkEvalSettings(st, L.meta)', '    void 0']], ['unit-evalNums']],
    ['V07', 'src/cli/eval.mjs', [["    gridCheck(evalFrom, L.meta, harnessEnv && process.env.ARSI_EVAL_FROM ? 'ARSI_EVAL_FROM' : 'periods.backtest.start')", '    void 0']], ['unit-barHours']],
    ['V08', 'src/cli/eval.mjs', [["process.env.ARSI_EVAL_FROM : periodAt(st, 'backtest', 'start')", 'process.env.ARSI_EVAL_FROM : st.periods.backtest.start']], ['unit-evalNums']],
    ['V09', 'src/cli/eval.mjs', [['    trainFrom = trainFromBarOf(st, L.meta, trainEndBar)', '    trainFrom = null']], ['unit-barHours']],
    ['V10', 'src/cli/eval.mjs', [["if (periodArg === 'train' && trainFrom !== null) {", 'if (false) {']], ['unit-barHours']],
    ['V11', 'src/cli/eval.mjs', [["(mode === 'full' ? cfgNumOf(st.eval && st.eval.nullDraws, 64, 'eval.nullDraws', 'nonNegInt') : 0)", "(mode === 'full' ? (st.eval.nullDraws === undefined ? 64 : st.eval.nullDraws) : 0)"]], ['unit-evalNums']],
    ['V12', 'src/cli/eval.mjs', [['    let msg = configMsgOf(err)', '    let msg = null']], ['unit-evalNums']],
    //V13 為等價變異: --ext-test 之試跑不寫結果檔且 api 不暴露地平線(只印 EXT_OK 與診斷之 text), 地平線之型別觀察不到
    ['V13', 'src/cli/eval.mjs', [['opt = { phases: [0, 3], horizons: [evNums.cadenceDays], nullDraws: 8 }', 'opt = { phases: [0, 3], horizons: [st.eval.cadenceDays], nullDraws: 8 }']], ['unit-evalCli'], 'equiv'],
    //── cli/backtest.mjs ──
    ['K01', 'src/cli/backtest.mjs', [['    checkEvalSettings(st, L.meta)', '    void 0']], ['unit-evalNums']],
    ['K02', 'src/cli/backtest.mjs', [["let trainEndBar = barOf(periodAt(st, 'train', 'end'))", 'let trainEndBar = barOf(st.periods.train.end)']], ['unit-evalNums']],
    ['K03', 'src/cli/backtest.mjs', [["        gridCheck(periodAt(st, 'train', 'end'), Le.meta, 'periods.train.end')", '        void 0']], ['unit-barHours']],
    ['K04', 'src/cli/backtest.mjs', [['        fromE = trainFromBarOf(st, Le.meta, trainEndE)', '        fromE = trainFromBarOf(st, L.meta, trainEndE)']], ['unit-barHours']],
    ['K05', 'src/cli/backtest.mjs', [['        fromL = trainFromBarOf(st, L.meta, trainEndBar)', '        fromL = null']], ['unit-barHours']],
    ['K06', 'src/cli/backtest.mjs', [["        gridCheck(periodAt(st, 'backtest', 'end'), L.meta, 'periods.backtest.end')", '        void 0']], ['unit-barHours', 'unit-backtestEnd']],
    //K07 為等價變異(縱深防禦): makeEvaluator 對同一帳本 L 之設定檢查已由上方之預檢 checkEvalSettings(st, L.meta) 涵蓋; 預檢略過者(L.meta 之 time0 或 barHours 無效)於其後之離開碼 5 路徑先結束 ⇒ 此 catch 於正常路徑不可達
    ['K07', 'src/cli/backtest.mjs', [["    let msg = configMsgOf(err)\n    if (msg !== null) {\n        console.log(`ERROR ${msg}`)\n        process.exit(2)\n    }\n    throw err", '    throw err']], ['unit-barHours'], 'equiv'],
    ['K08', 'src/cli/backtest.mjs', [["    let trainEndE = Math.round((Date.parse(`${periodAt(st, 'train', 'end')}Z`)", "    let trainEndE = Math.round((Date.parse(`${st.periods.train.end}Z`)"]], ['unit-evalNums']],
    //── domain.mjs ──
    ['D01', 'src/domain/domain.mjs', [['    checkEvalSettings(st, ledgerMeta)', '    void 0']], ['unit-barHours']],
    ['D02', 'src/domain/domain.mjs', [['        let msg = configMsgOf(err)', '        let msg = null']], ['unit-barHours']],
    ['D03', 'src/domain/domain.mjs', [['${nullDrawsOf(st.eval)} 抽之下限為 ${nullFloorText(nullDrawsOf(st.eval))}。', '64 抽之下限為 0.0154。']], ['unit-barHours']],
    ['D04', 'src/domain/domain.mjs', [['let sfBase = sideFlowCfgOf(st.score && st.score.sideFlow).baseShort', 'let sfBase = { train: 0.22, backtest: 0.16 }']], ['unit-barHours']],
    ['D05', 'src/domain/domain.mjs', [['notesOf(n.raw.metrics, n.raw.seedS, train, n.raw.replays, isHalfOf(hf.pickMeta), st.score && st.score.sideFlow, timeMaxOf(st.score))', 'notesOf(n.raw.metrics, n.raw.seedS, train, n.raw.replays, isHalfOf(hf.pickMeta))']], ['unit-barHours']],
    //  D07: 補算之半庫判定改取 harness_train.json 之 pickMeta(須取 harness_full.json 者 —— 迴圈所判之同一份資料)
    ['D07', 'src/domain/domain.mjs', [['n.raw.replays, isHalfOf(hf.pickMeta), st.score && st.score.sideFlow, timeMaxOf(st.score))', 'n.raw.replays, isHalfOf(ht.pickMeta), st.score && st.score.sideFlow, timeMaxOf(st.score))']], ['unit-barHours']],
    ['D06', 'src/domain/domain.mjs', [['notesOf(n.raw.metrics, n.raw.seedS, train, n.raw.replays, isHalfOf(hf.pickMeta), st.score && st.score.sideFlow, timeMaxOf(st.score))', 'notesOf(n.raw.metrics, n.raw.seedS, train, n.raw.replays, false, st.score && st.score.sideFlow, timeMaxOf(st.score))']], ['unit-barHours']],
    //── texts.mjs ──
    ['T01', 'src/domain/texts.mjs', [["let ph = (tail) => phaseText(phaseCountOf(ev0), tail)", "let ph = (tail) => phaseText(7, tail)"]], ['unit-factsResidue']],
    ['T02', 'src/domain/texts.mjs', [['let nDraws = nullDrawsOf(ev0)', 'let nDraws = 64']], ['unit-factsResidue']],
    ['T03', 'src/domain/texts.mjs', [["或其 p > ' + sc.ladder1.nullP + ' 者", '或其 p > 0.05 者']], ['unit-factsResidue']],
    ['T04', 'src/domain/texts.mjs', [["單抽即可能過 p ≤ ' + sc.ladder1.nullP + '。')", "單抽即可能過 p ≤ 0.05。')"]], ['unit-factsResidue']],
    ['T05', 'src/domain/texts.mjs', [['let cadDays = cadenceOf(ev0)', 'let cadDays = 7']], ['unit-factsResidue']],
    ['T06', 'src/domain/texts.mjs', [['let btLenText = periodLenText(st.periods.backtest.start, st.periods.backtest.end)', "let btLenText = '約 10 個月'"]], ['unit-factsResidue']],
    ['T07', 'src/domain/texts.mjs', [["let hzText = horizonsOf(ev0).join(' / ')", "let hzText = '1 / 3 / 7 / 14 / 30'"]], ['unit-factsResidue']],
    ['T08', 'src/domain/texts.mjs', [['let libText = () => libSizeText(nStrategiesOf(nStrategies, st))', "let libText = () => '約 7 萬隻'"]], ['unit-factsResidue']],
    ['T09', 'src/domain/texts.mjs', [["let pfRef = hasStore() ? ", "let pfRef = !hasStore() ? "]], ['unit-dreamOnly']],
    ['T10', 'src/domain/texts.mjs', [["let fe = ev0.fitEnd && typeof ev0.fitEnd === 'object' ? ev0.fitEnd : {}", "let fe = { long: '2025-04-08', short: '2025-10-06' }"]], ['unit-factsResidue']],
    ['T11', 'src/domain/texts.mjs', [["等效年化之${ph('相位')}平均 + 0.3 × 最差相位(**回測期** ${pBt};以最大同時持倉正規化)", '等效年化之七相位平均 + 0.3 × 最差相位(**回測期** ${pBt};以最大同時持倉正規化)']], ['unit-factsResidue']],
    ['T12', 'src/domain/texts.mjs', [["等效年化之${ph('相位')}平均 + 0.3 × 最差相位。**你的目標", '等效年化之七相位平均 + 0.3 × 最差相位。**你的目標']], ['unit-factsResidue']],
    ['T13', 'src/domain/texts.mjs', [["日新鮮度之${ph('相位')}平均皆", '日新鮮度之七相位平均皆']], ['unit-factsResidue']],
    ['T14', 'src/domain/texts.mjs', [["鄰近之參數、${ph('個相位')}都同向", '鄰近之參數、七個相位都同向']], ['unit-factsResidue']],
    ['T15', 'src/domain/texts.mjs', [["${ph('個相位')}同向比平均高更重要", '七個相位同向比平均高更重要']], ['unit-factsResidue']],
    ['T16', 'src/domain/texts.mjs', [["完整評估(回測期;${ph('相位')} + 虛無", '完整評估(回測期;七相位 + 虛無']], ['unit-factsResidue']],
    ['T17', 'src/domain/texts.mjs', [["${ph('個相位')}同向比平均高更重要", "七個相位同向比平均高更重要"]], ['unit-factsResidue']],
    ['T18', 'src/domain/texts.mjs', [["**評估期 = 回測期 ${pBt}**;${ph('相位')};挑選函數", '**評估期 = 回測期 ${pBt}**;七相位;挑選函數']], ['unit-factsResidue']],
    ['T19', 'src/domain/texts.mjs', [["' + ph('個相位') + '是否同向(節點文件", '七個相位是否同向(節點文件']], ['unit-factsResidue']],
    ['T20', 'src/domain/texts.mjs', [["例:鄰點之' + ph('相位') + '平均", '例:鄰點之七相位平均']], ['unit-factsResidue']],
    ['T21', 'src/domain/texts.mjs', [["回測期 S、' + ph('相位') + '、挑選內容", '回測期 S、七相位、挑選內容']], ['unit-factsResidue']],
    ['T22', 'src/domain/texts.mjs', [["幾何對照(' + nDraws + ' 抽)為準", '幾何對照(64 抽)為準']], ['unit-factsResidue']],
    //── factsText.mjs ──
    ['F01', 'src/eval/cfgNum.mjs', [["n >= 1 && n <= 10 ? '一二三四五六七八九十'[n - 1]", "n >= 1 && n <= 7 ? '一二三四五六七八九十'[n - 1]"]], ['unit-factsResidue']],
    ['F02', 'src/domain/factsText.mjs', [['(1 / (1 + draws))', '(1 / draws)']], ['unit-factsResidue']],
    ['F03', 'src/eval/cfgNum.mjs', [['ev.phases.length > 0 ? ev.phases.length : 7', 'ev.phases.length > 0 ? 7 : 7']], ['unit-factsResidue']],
    //F04、F05 單獨為等價變異(互相遮蔽): cadenceOf 與 nullDrawsOf 皆經 evalCfgNumsOf 檢測「全部五個鍵」, 任務書同時呼叫兩者, 改壞其一時另一個仍拋; F06 為兩者同時改壞
    ['F04', 'src/domain/factsText.mjs', [["let cadenceOf = (ev) => evalCfgNumsOf(ev, 'eval').cadenceDays", 'let cadenceOf = (ev) => (ev && Number(ev.cadenceDays)) || 7']], ['unit-factsResidue'], 'equiv'],
    ['F05', 'src/domain/factsText.mjs', [["let nullDrawsOf = (ev) => evalCfgNumsOf(ev, 'eval').nullDraws", 'let nullDrawsOf = (ev) => (ev && Number(ev.nullDraws)) || 64']], ['unit-factsResidue'], 'equiv'],
    ['F07', 'src/domain/factsText.mjs', [["let cadenceOf = (ev) => evalCfgNumsOf(ev, 'eval').cadenceDays", 'let cadenceOf = (ev) => (ev && Number(ev.cadenceDays)) || 7'], ["let nullDrawsOf = (ev) => evalCfgNumsOf(ev, 'eval').nullDraws", 'let nullDrawsOf = (ev) => (ev && Number(ev.nullDraws)) || 64']], ['unit-factsResidue']],
    ['F06', 'src/eval/cfgNum.mjs', [['`${n} `) + tail', '`${n}`) + tail']], ['unit-factsResidue']],
    //── initProject.mjs ──
    ['I01', 'src/tools/initProject.mjs', [["['七個起始相位', 1, (v) => v.ph('個起始相位')]", "['七個起始相位', 1, (v) => '七個起始相位']"]], ['unit-factsResidue']],
    ['I02', 'src/tools/initProject.mjs', [["['七個相位', 1, (v) => v.ph('個相位')]", "['七個相位', 1, (v) => '七個相位']"]], ['unit-factsResidue']],
    ['I03', 'src/tools/initProject.mjs', [["['七相位', 6, (v) => v.ph('相位')]", "['七相位', 6, (v) => '七相位']"]], ['unit-factsResidue']],
    ['I04', 'src/tools/initProject.mjs', [["['- 每 7 日決策一次;', 1, (v) => `- 每 ${v.cad} 日決策一次;`]", "['- 每 7 日決策一次;', 1, (v) => '- 每 7 日決策一次;']"]], ['unit-factsResidue']],
    ['I05', 'src/tools/initProject.mjs', [['第一個決策日在數據起點後 ${v.warm} 日(暖機)。`]', '第一個決策日在數據起點後 180 日(暖機)。`]']], ['unit-factsResidue']],
    ['I06', 'src/tools/initProject.mjs', [["['p ≤ 0.05', 5, (v) => `p ≤ ${v.sc.nullP}`]", "['p ≤ 0.05', 5, (v) => 'p ≤ 0.05']"]], ['unit-factsResidue']],
    ['I07', 'src/tools/initProject.mjs', [["['重複 64 次', 1, (v) => `重複 ${v.draws} 次`]", "['重複 64 次', 1, (v) => '重複 64 次']"]], ['unit-factsResidue']],
    ['I08', 'src/tools/initProject.mjs', [["['分為 10 層', 1, (v) => `分為 ${v.bins} 層`]", "['分為 10 層', 1, (v) => '分為 10 層']"]], ['unit-factsResidue']],
    ['I09', 'src/tools/initProject.mjs', [["['名次 ±50 名內', 1, (v) => `名次 ±${v.half} 名內`]", "['名次 ±50 名內', 1, (v) => '名次 ±50 名內']"]], ['unit-factsResidue']],
    ['I10', 'src/tools/initProject.mjs', [["['至多約 90 秒', 1, (v) => `至多約 ${v.wait} 秒`]", "['至多約 90 秒', 1, (v) => '至多約 90 秒']"]], ['unit-factsResidue']],
    ['I11', 'src/tools/initProject.mjs', [["let en = evalCfgNumsOf(ev, 'eval')", 'let en = { warmupDays: 180, cadenceDays: 7, nullDraws: 64, actBins: 10, sideActHalf: 50 }']], ['unit-factsResidue']],
    ['I12', 'src/tools/initProject.mjs', [['ph: (tail) => phaseText(phaseCountOf(ev), tail),', 'ph: (tail) => phaseText(7, tail),']], ['unit-factsResidue']],
    ['I13', 'src/tools/initProject.mjs', [["let stForContract = projSt || JSON.parse(refSettingsText)", "let stForContract = null"]], ['unit-barHours']],
    //I14 為等價變異: 兩處皆給時須相同(不同即拋, I16 檢查之), 優先順序之互換於兩處皆給時結果相同、只給一處時亦相同
    ['I14', 'src/tools/initProject.mjs', [['let h = hOpt !== null ? hOpt : (hSt !== null ? hSt : 4)', 'let h = hSt !== null ? hSt : (hOpt !== null ? hOpt : 4)']], ['unit-barHours'], 'equiv'],
    ['I15', 'src/tools/initProject.mjs', [['    if (h === 4) {\n        return text', '    if (true) {\n        return text']], ['unit-barHours']],
    ['I16', 'src/tools/initProject.mjs', [['    if (hOpt !== null && hSt !== null && hOpt !== hSt) {', '    if (false) {']], ['unit-barHours']],
    ['I17', 'src/tools/initProject.mjs', [["barHours: bv === undefined || bv.startsWith('--') ? '' : bv", "barHours: bv === undefined || bv.startsWith('--') ? undefined : bv"]], ['unit-barHours']],
    ['I18', 'src/tools/initProject.mjs', [['    let bpd = Math.round(24 / h)', '    let bpd = Math.round(24 / h) + 1']], ['unit-barHours']],
    //── fillKeys.mjs ──
    ['X01', 'src/domain/fillKeys.mjs', [["let EVAL_FP_SKIP = ['ledgerBuild.mjs', 'unitNotional.mjs']", 'let EVAL_FP_SKIP = []']], ['unit-evalFingerprint']],
    ['X02', 'src/domain/fillKeys.mjs', [["let EVAL_FP_SKIP = ['ledgerBuild.mjs', 'unitNotional.mjs']", "let EVAL_FP_SKIP = ['ledgerBuild.mjs', 'unitNotional.mjs', 'evalCore.mjs']"]], ['unit-evalFingerprint']],
    ['X03', 'src/domain/fillKeys.mjs', [['&& !EVAL_FP_SKIP.includes(f))', '&& EVAL_FP_SKIP.includes(f))']], ['unit-evalFingerprint']],
    ['X04', 'src/domain/fillKeys.mjs', [["let EVAL_FP_SKIP = ['ledgerBuild.mjs', 'unitNotional.mjs']", "let EVAL_FP_SKIP = ['ledgerBuild.mjs', 'unitNotional.mjs', 'barGrid.mjs']"]], ['unit-evalFingerprint']],
    //── ledgerBuild.mjs / build.mjs ──
    ['L01', 'src/eval/ledgerBuild.mjs', [["barHours = normBarHours(barHours, 'barHours')", 'barHours = Number(barHours)']], ['unit-barHours']],
    ['L02', 'src/eval/ledgerBuild.mjs', [['if (isec !== undefined && isec !== null && !(isenum(isec) && Number(isec) === barSec)) {', 'if (false) {']], ['unit-barHours']],
    ['L03', 'src/eval/ledgerBuild.mjs', [['if (s.offGrid / den > offGridMax) {', 'if (s.offGrid / den >= offGridMax) {']], ['unit-barHours']],
    ['L04', 'src/eval/ledgerBuild.mjs', [['                    if (den === 0) {', '                    if (false) {']], ['unit-barHours']],
    ['L05', 'src/eval/ledgerBuild.mjs', [['let barSec = Math.round(barHours * 3600)', 'let barSec = Math.round(barHours * 3600) + 1']], ['unit-barHours']],
    ['L06', 'src/eval/ledgerBuild.mjs', [['        if (!(offGridMax >= 0 && offGridMax <= 1)) {', '        if (false) {']], ['unit-barHours']],
    ['L07', 'src/cli/build.mjs', [["if (/^invalid (barHours|seriesOffGridMax|seriesDir|startTime|keyOhlc|libraryRoot|factor file |series |settings( of |\\.(intervalSec|rTakeProfit|rStopLoss|rFee) )|content of |mode of |conds( of |\\[))/.test(m)) {", "if (false) {"]], ['unit-barHours']],
    ['L08', 'src/cli/build.mjs', [["settings( of |\\.(intervalSec|rTakeProfit|rStopLoss|rFee) )", "settings( of |\\.(intervalSec|rFee) )"]], ['unit-barHours']], //止盈、止損無效者不以離開碼 2 結束
    //── pickStore / verify ──
    ['P01', 'src/domain/pickStore.mjs', [['${hoFrom ? `(${hoFrom} 起)` : \'\'}', '(2026-08-01 起)']], ['unit-barHours']],
    ['P02', 'src/domain/pickStore.mjs', [["st.periods && typeof st.periods.holdoutFrom === 'string' && st.periods.holdoutFrom ? st.periods.holdoutFrom.slice(0, 10) : null", "'2026-08-01'"]], ['unit-barHours']],
    ['W01', 'src/domain/verify.mjs', [['let sideFlowCfgOf = (cfg = null) => {\n    let c = sideObjOf(cfg)\n', 'let sideFlowCfgOf = (cfg = null) => {\n    return { ...SIDE_FLOW }\n    let c = sideObjOf(cfg)\n']], ['unit-barHours']], //錨點隨排程第 612 項 ②(取值改經 sideNumOf)而改: 判讀不採 settings.score.sideFlow
    ['W02', 'src/domain/verify.mjs', [['let sfBase = sideFlowCfgOf(sideFlow).baseShort', 'let sfBase = SIDE_FLOW.baseShort']], ['unit-barHours']],
    ['W03', 'src/domain/verify.mjs', [['notes: notesOf(out.metrics, seedS, train, replays, isHalf, st.score && st.score.sideFlow, timeMaxOf(st.score)),', 'notes: notesOf(out.metrics, seedS, train, replays, isHalf),']], ['unit-barHours']],
    //半庫版之判定(迴圈之驗證與補算取同一函數 isHalfOf; Gitea #196 之併入項): W04 只認 0、W05 把 0 與 1 以外之值也當半庫版、W06 迴圈之驗證不帶半庫判定、W07 notesOf 不列半庫版之說明列
    ['W04', 'src/domain/verify.mjs', [['(pickMeta.params.half === 0 || pickMeta.params.half === 1)', '(pickMeta.params.half === 0)']], ['unit-barHours']],
    ['W05', 'src/domain/verify.mjs', [['(pickMeta.params.half === 0 || pickMeta.params.half === 1)', '(pickMeta.params.half !== undefined)']], ['unit-barHours']],
    ['W06', 'src/domain/verify.mjs', [['let isHalf = isHalfOf(out.pickMeta)', 'let isHalf = false']], ['unit-barHours']],
    ['W07', 'src/domain/verify.mjs', [['        if (half) {\n            out.push(\'半庫版(', '        if (false) {\n            out.push(\'半庫版(']], ['unit-barHours']],
    //  W08 以寬鬆相等判定(字串 '0'、true 也成半庫版); W09 「下單之做空比例」一列之「——」後少一個空格(改前之原文為「—— 席次…」)
    ['W08', 'src/domain/verify.mjs', [['(pickMeta.params.half === 0 || pickMeta.params.half === 1)', '(pickMeta.params.half == 0 || pickMeta.params.half == 1)']], ['unit-barHours']],
    ['W09', 'src/domain/verify.mjs', [['${sfBase.backtest} —— 席次之做多比例正常', '${sfBase.backtest} ——席次之做多比例正常']], ['unit-barHours']],
    //── 命令列與工具之接線(改回直接組裝專案) ──
    ['A01', 'src/tools/searchMap.mjs', [['makeProjectOrExit', 'makeProject', true]], ['unit-barHours']],
    ['A02', 'src/tools/briefPreview.mjs', [['makeProjectOrExit', 'makeProject', true]], ['unit-barHours']],
    ['A03', 'src/tools/armInactive.mjs', [['makeProjectOrExit', 'makeProject', true]], ['unit-barHours']],
    ['A04', 'src/tools/armDecide.mjs', [['makeProjectOrExit', 'makeProject', true]], ['unit-barHours']],
    ['A05', 'src/tools/fakeRound.mjs', [['makeProjectOrExit', 'makeProject', true]], ['unit-barHours']],
    ['A06', 'src/cli/rsi.mjs', [['makeProjectOrExit', 'makeProject', true]], ['unit-barHours']],
    //── evalCore.mjs: 擴充診斷之 api.fillRandom(規則 R-EV-46)──
    //  抽法: 側別、名次之匹配(目標取自池)、池之界(只取第 0 ~ k 個決策; 含第 k 個)、決策棒之界(< 與 ≤)、不重複、actDays 之分支、組內名次之基準、鄰域之寬與限同側、池為空之後備、該側無策略之防護、
    //    鄰域用盡之依序找、逐抽之亂數、排序、從缺之截斷、每決策之標記、方向之分組之建立
    ['Q01', 'src/eval/evalCore.mjs', [['cn[k * 2 + (j === 0 ? 1 : 0)] = c', 'cn[k * 2 + (j === 0 ? 0 : 1)] = c']], ['unit-extFillRandom']],
    ['Q02', 'src/eval/evalCore.mjs', [['let t = pn > 0 ? pool[g][Math.floor(rng() * pn)] : Math.floor(rng() * sz)', 'let t = Math.floor(rng() * sz)']], ['unit-extFillRandom']],
    ['Q03', 'src/eval/evalCore.mjs', [['let pn = wholePool ? poolN[g] : poolEnd[k * nGrp + g]', 'let pn = wholePool ? poolN[g] : poolN[g]']], ['unit-extFillRandom']],
    ['Q04', 'src/eval/evalCore.mjs', [["            while (e < eh && L.ent[e] < b) {\n                e++\n            }\n            ce[s] = e\n            if (skip) {", "            while (e < eh && L.ent[e] <= b) {\n                e++\n            }\n            ce[s] = e\n            if (skip) {"]], ['unit-extFillRandom']],
    ['Q05', 'src/eval/evalCore.mjs', [['                            stamp[v] = tick\n                            o[m++] = v', '                            o[m++] = v']], ['unit-extFillRandom']],
    ['Q06', 'src/eval/evalCore.mjs', [['FILL_HALF, sideGrp, 2, act, ', 'FILL_HALF, sideGrp, 2, 0, ']], ['unit-extFillRandom']],
    ['Q07', 'src/eval/evalCore.mjs', [['pool[g][poolN[g]++] = pos[sel[i]] - gStart[g]', 'pool[g][poolN[g]++] = pos[sel[i]]']], ['unit-extFillRandom']],
    ['Q08', 'src/eval/evalCore.mjs', [['let lo = Math.max(g0, g0 + t - half)', 'let lo = Math.max(g0, g0 + t - 3 * half)']], ['unit-extFillRandom']],
    ['Q09', 'src/eval/evalCore.mjs', [['let hi = Math.min(g0 + sz - 1, g0 + t + half)', 'let hi = g0 + t + half']], ['unit-extFillRandom']],
    ['Q10', 'src/eval/evalCore.mjs', [[': Math.floor(rng() * sz)', ': sz - 1']], ['unit-extFillRandom']],
    ['Q11', 'src/eval/evalCore.mjs', [['                        if (sz === 0) {\n                            continue\n                        }\n', '']], ['unit-extFillRandom']],
    ['Q12', 'src/eval/evalCore.mjs', [['        if (stamp[v] === tick) {\n            //鄰域內多數已被取用: 依序找第一個未用者; 全部用盡則此席從缺\n            v = -1', '        if (false) {\n            //鄰域內多數已被取用: 依序找第一個未用者; 全部用盡則此席從缺\n            v = -1']], ['unit-extFillRandom']],
    ['Q13', 'src/eval/evalCore.mjs', [['let rng = mulberry32(seed + (d + 1) * 7919 + ri * 104723)\n                let rs = new Array(nd)\n                for (let k = 0; k < nd; k++) {\n                    let ord = ords[k]\n                    let tot = 0', 'let rng = mulberry32(seed + ri * 104723)\n                let rs = new Array(nd)\n                for (let k = 0; k < nd; k++) {\n                    let ord = ords[k]\n                    let tot = 0']], ['unit-extFillRandom']],
    ['Q14', 'src/eval/evalCore.mjs', [['rs[k] = (m === tot ? o : o.slice(0, m)).sort()', 'rs[k] = (m === tot ? o : o.slice(0, m))']], ['unit-extFillRandom']],
    ['Q15', 'src/eval/evalCore.mjs', [['rs[k] = (m === tot ? o : o.slice(0, m)).sort()', 'rs[k] = o.sort()']], ['unit-extFillRandom']],
    ['Q16', 'src/eval/evalCore.mjs', [['                    let m = 0\n                    tick++\n                    for (let g = 0; g < nGrp; g++) {', '                    let m = 0\n                    for (let g = 0; g < nGrp; g++) {']], ['unit-extFillRandom']],
    ['Q17', 'src/eval/evalCore.mjs', [['                nullSideActOf([], null, 0, 0)\n                return fillGroupActOf', '                return fillGroupActOf']], ['unit-extFillRandom']],
    ['Q18', 'src/eval/evalCore.mjs', [['let cnt = actBars > 0 ? e - lowerBound(L.ent, L.off[s], e, b - actBars) : e - L.off[s]', 'let cnt = e - L.off[s]']], ['unit-extFillRandom']],
    ['Q19', 'src/eval/evalCore.mjs', [['                for (let i = 0; i < sel.length; i++) {\n                    let g = grp[sel[i]]\n                    pool[g][poolN[g]++] = pos[sel[i]] - gStart[g]\n                }\n                for (let g = 0; g < nGrp; g++) {\n                    poolEnd[k * nGrp + g] = poolN[g]\n                }', '                for (let g = 0; g < nGrp; g++) {\n                    poolEnd[k * nGrp + g] = poolN[g]\n                }\n                for (let i = 0; i < sel.length; i++) {\n                    let g = grp[sel[i]]\n                    pool[g][poolN[g]++] = pos[sel[i]] - gStart[g]\n                }']], ['unit-extFillRandom']],
    //  檢測: 外層 / 相位之長度、元素之種類(null、陣列)、opt 之種類(null、原始值)、席數之上下界、iseint、actDays、draws 之上下界與預設、比對之先後、讀取之寫法、複本不經迭代器、
    //    包裝與凍結、訊息之欄名、發現形狀不合後不再讀
    ['Q20', 'src/eval/evalCore.mjs', [['if (outer === null || outer.length !== runs.length) {', 'if (outer === null) {']], ['unit-extFillRandom']],
    ['Q21', 'src/eval/evalCore.mjs', [['                    if (items === null || items.length !== nd) {\n                        bad = `invalid statesByPhase[', '                    if (items === null) {\n                        bad = `invalid statesByPhase[']], ['unit-extFillRandom']],
    ['Q22', 'src/eval/evalCore.mjs', [["if (x === null || typeof x !== 'object' || isArr(x)) {", "if (x === null || typeof x !== 'object') {"]], ['unit-extFillRandom']],
    ['Q23', 'src/eval/evalCore.mjs', [["if (x === null || typeof x !== 'object' || isArr(x)) {", "if (typeof x !== 'object' || isArr(x)) {"]], ['unit-extFillRandom']],
    ['Q24', 'src/eval/evalCore.mjs', [["if (o === null || typeof o !== 'object') {", 'if (o === null) {']], ['unit-extFillRandom']],
    ['Q25', 'src/eval/evalCore.mjs', [['if (!(c >= 0 && c <= n)) {', 'if (!(c >= 0)) {']], ['unit-extFillRandom']],
    ['Q26', 'src/eval/evalCore.mjs', [['if (!(c >= 0 && c <= n)) {', 'if (!(c <= n)) {']], ['unit-extFillRandom']],
    ['Q27', 'src/eval/evalCore.mjs', [['let c = iseint(v) ? NumberCtor(v) : NaN', 'let c = Number.isInteger(v) ? v : NaN']], ['unit-extFillRandom']],
    ['Q28', 'src/eval/evalCore.mjs', [['                    if (!(act >= 0)) {', '                    if (false) {']], ['unit-extFillRandom']],
    ['Q29', 'src/eval/evalCore.mjs', [['if (!(d >= 1 && d <= FILL_DRAWS_MAX)) {', 'if (!(d >= 1)) {']], ['unit-extFillRandom']],
    ['Q30', 'src/eval/evalCore.mjs', [['if (!(d >= 1 && d <= FILL_DRAWS_MAX)) {', 'if (!(d <= FILL_DRAWS_MAX)) {']], ['unit-extFillRandom']],
    ['Q31', 'src/eval/evalCore.mjs', [['let d = Math.max(1, Math.min(FILL_DRAWS_MAX, nullDraws || 16))', 'let d = 16']], ['unit-extFillRandom']],
    ['Q32', 'src/eval/evalCore.mjs', [['                guardExt(\'ext\')\n                if (bad !== null) {\n                    throw new ErrorCtor(bad)\n                }\n                if (optBad) {', '                if (bad !== null) {\n                    throw new ErrorCtor(bad)\n                }\n                if (optBad) {'], ['                nullSideActOf([], null, 0, 0)\n                return fillGroupActOf', "                guardExt('ext')\n                nullSideActOf([], null, 0, 0)\n                return fillGroupActOf"]], ['unit-extFillRandom']],
    ['Q33', 'src/eval/evalCore.mjs', [["pushOwn(row, readOpt(x, 'short'))", 'pushOwn(row, x.short)']], ['unit-extFillRandom']],
    ['Q34', 'src/eval/evalCore.mjs', [['let outer = listOf(statesByPhase, runs.length, true)', 'let outer = isArr(statesByPhase) ? Array.from(statesByPhase) : null']], ['unit-extFillRandom']],
    ['Q35', 'src/eval/evalCore.mjs', [['fillRandom: ObjectFreeze(apiFn(fillRandom)),', 'fillRandom: ObjectFreeze(fillRandom),']], ['unit-extFillRandom']],
    ['Q36', 'src/eval/evalCore.mjs', [['fillRandom: ObjectFreeze(apiFn(fillRandom)),', 'fillRandom: apiFn(fillRandom),']], ['unit-extFillRandom']],
    ['Q37', 'src/eval/evalCore.mjs', [["if (o === null || typeof o !== 'object') {", "if (typeof o !== 'object') {"]], ['unit-extFillRandom']],
    ['Q38', 'src/eval/evalCore.mjs', [["${j === 0 ? 'short' : 'long'}", "${j === 0 ? 'long' : 'short'}"]], ['unit-extFillRandom']],
    ['Q39', 'src/eval/evalCore.mjs', [['for (let i = 0; bad === null && i < runs.length; i++) {\n                    let nd = runs[i].bars.length\n                    let items = listOf(outer[i], nd, true)', 'for (let i = 0; outer !== null && i < runs.length; i++) {\n                    let nd = runs[i].bars.length\n                    let items = listOf(outer[i], nd, true)']], ['unit-extFillRandom']],
    ['Q40', 'src/domain/texts.mjs', [['`fillRandom` 依各決策之兩側席數以活躍度匹配隨機填席(回可直接交給 `simulate` 之選集;同比例、隨機時機之安慰劑等用)、', '']], ['unit-texts']],
    //  opt.pool(目標名次之池): 池之選擇(不分、顛倒、對應之字串)、'phase' 之池界(只到其後一個決策)、檢測之條件(拿掉、只收其一、null、大小寫)、讀取之寫法、檢測之先後、訊息
    ['Q41', 'src/eval/evalCore.mjs', [['let pn = wholePool ? poolN[g] : poolEnd[k * nGrp + g]', 'let pn = poolEnd[k * nGrp + g]']], ['unit-extFillRandom']],
    ['Q42', 'src/eval/evalCore.mjs', [['let pn = wholePool ? poolN[g] : poolEnd[k * nGrp + g]', 'let pn = !wholePool ? poolN[g] : poolEnd[k * nGrp + g]']], ['unit-extFillRandom']],
    ['Q43', 'src/eval/evalCore.mjs', [['let pn = wholePool ? poolN[g] : poolEnd[k * nGrp + g]', 'let pn = wholePool ? poolEnd[Math.min(nd - 1, k + 1) * nGrp + g] : poolEnd[k * nGrp + g]']], ['unit-extFillRandom']],
    ['Q44', 'src/eval/evalCore.mjs', [["FILL_HALF, sideGrp, 2, act, oPool === 'phase')", "FILL_HALF, sideGrp, 2, act, oPool === 'toDate')"]], ['unit-extFillRandom']],
    ['Q45', 'src/eval/evalCore.mjs', [["if (oPool !== undefined && oPool !== null && oPool !== 'toDate' && oPool !== 'phase') {", 'if (false) {']], ['unit-extFillRandom']],
    ['Q46', 'src/eval/evalCore.mjs', [["oPool !== 'toDate' && oPool !== 'phase') {", "oPool !== 'toDate') {"]], ['unit-extFillRandom']],
    ['Q47', 'src/eval/evalCore.mjs', [["oPool !== 'toDate' && oPool !== 'phase') {", "oPool !== 'phase') {"]], ['unit-extFillRandom']],
    ['Q48', 'src/eval/evalCore.mjs', [["if (oPool !== undefined && oPool !== null && oPool !== 'toDate'", "if (oPool !== undefined && oPool !== 'toDate'"]], ['unit-extFillRandom']],
    ['Q49', 'src/eval/evalCore.mjs', [["oPool !== 'toDate' && oPool !== 'phase') {", "oPool !== 'toDate' && String(oPool).toLowerCase() !== 'phase') {"]], ['unit-extFillRandom']],
    ['Q50', 'src/eval/evalCore.mjs', [["oPool = readOpt(o, 'pool')", 'oPool = o.pool']], ['unit-extFillRandom']],
    ['Q51', 'src/eval/evalCore.mjs', [["                //opt.pool(目標名次之池): 'toDate'(預設)或 'phase'; 只收此二字串(不轉型、不呼叫其方法; 讀取拋錯之哨兵亦不合)\n                if (oPool !== undefined && oPool !== null && oPool !== 'toDate' && oPool !== 'phase') {\n                    throw new ErrorCtor('invalid opt.pool: must be \\'toDate\\' or \\'phase\\'')\n                }\n", ''], ['                let d = Math.max(1, Math.min(FILL_DRAWS_MAX, nullDraws || 16))', "                if (oPool !== undefined && oPool !== null && oPool !== 'toDate' && oPool !== 'phase') {\n                    throw new ErrorCtor('invalid opt.pool: must be \\'toDate\\' or \\'phase\\'')\n                }\n                let d = Math.max(1, Math.min(FILL_DRAWS_MAX, nullDraws || 16))"]], ['unit-extFillRandom']],
    ['Q52', 'src/eval/evalCore.mjs', [["throw new ErrorCtor('invalid opt.pool: must be \\'toDate\\' or \\'phase\\'')", "throw new ErrorCtor('invalid opt.pool: must be a string')"]], ['unit-extFillRandom']],
    //  nullGroupActOf(replaceNull 等)端對共用函數(actRankPrep / actRankAt / drawNear)之接線(規則 R-EV-46; Gitea #197 之本庫補強): 優先測試只列「既有」之測試(不含 unit-extFillRandom), 證明抽成共用函數後該端之接線仍有既有測試守門
    ['Q53', 'src/eval/evalCore.mjs', [['        let rp = actRankPrep(grp, nGrp, actDays)\n        let gStart = rp.gStart\n        let pos = rp.pos\n        let stamp = new Int32Array(n)\n        let tick = 0\n        let acc = new Float64Array(draws)', '        let rp = actRankPrep(grp, nGrp, 0)\n        let gStart = rp.gStart\n        let pos = rp.pos\n        let stamp = new Int32Array(n)\n        let tick = 0\n        let acc = new Float64Array(draws)']], ['unit-extReplacePart', 'unit-evalCore', 'unit-evalPostfitRecent']],
    ['Q54', 'src/eval/evalCore.mjs', [['let hi = Math.min(gStart[g + 1] - 1, p + half)\n                        let v = drawNear(ord, lo, hi, rng, stamp, tick)', 'let hi = Math.min(gStart[g + 1] - 1, p + half)\n                        let v = drawNear(ord, lo, lo, rng, stamp, tick)']], ['unit-extReplacePart', 'unit-evalCore', 'unit-evalPostfitRecent']],
    ['Q55', 'src/eval/evalCore.mjs', [['        let gStart = rp.gStart\n        let pos = rp.pos\n        let stamp = new Int32Array(n)\n        let tick = 0\n        let acc = new Float64Array(draws)', '        let gStart = rp.gStart\n        let pos = new Int32Array(n)\n        let stamp = new Int32Array(n)\n        let tick = 0\n        let acc = new Float64Array(draws)']], ['unit-extReplacePart', 'unit-evalCore', 'unit-evalPostfitRecent']],
    ['Q56', 'src/eval/evalCore.mjs', [['let ord = actRankAt(rp, grp, ce, r.bars[k], skip)', 'let ord = actRankAt(rp, grp, ce, r.bars[k] + 1, skip)']], ['unit-extReplacePart', 'unit-evalCore', 'unit-evalPostfitRecent']],
    //── 搜尋地圖之「有內容」與近期活躍度版之組成對照(規則 R-REC-38; domain.mjs)──
    //  M01 不看近期版、M19 兩版任一過即計; M02 ~ M04 近期版之條件之比較與且 / 或; M05 不一致之判定(一過一不過); M06 ~ M08 「有值」之判定(error、excess、p)
    //  M09 notContent 者亦標; M10 / M18 說明之新增句之出現條件與計數; M11 / M12 看板之表前一段與欄內之標記; M13 譜系之標記; M14 門檻不取設定; M15 ~ M17 內建版之條件之邊界(搬移之原式)
    ['M01', 'src/domain/domain.mjs', [['return s.builtin && s.recentOk !== false && extSurfaceOf(m).notContent.length === 0', 'return s.builtin && extSurfaceOf(m).notContent.length === 0']], ['unit-searchMapRecent']], //錨點隨「有內容」上提為模組層之單一定義(R-REC-49 ⑤; hasContentOf)而改; 語意不變
    ['M02', 'src/domain/domain.mjs', [['let recentOk = recent ? recent.excess > 0 && recent.p <= pMax : null', 'let recentOk = recent ? recent.excess >= 0 && recent.p <= pMax : null']], ['unit-searchMapRecent']],
    ['M03', 'src/domain/domain.mjs', [['let recentOk = recent ? recent.excess > 0 && recent.p <= pMax : null', 'let recentOk = recent ? recent.excess > 0 && recent.p < pMax : null']], ['unit-searchMapRecent']],
    ['M04', 'src/domain/domain.mjs', [['let recentOk = recent ? recent.excess > 0 && recent.p <= pMax : null', 'let recentOk = recent ? recent.excess > 0 || recent.p <= pMax : null']], ['unit-searchMapRecent']],
    ['M05', 'src/domain/domain.mjs', [['split: recent !== null && builtin !== recentOk }', 'split: recent !== null }']], ['unit-searchMapRecent']],
    ['M06', 'src/domain/diagRead.mjs', [["let s = e && typeof e === 'object' && !e.error ? e.side : null", "let s = e && typeof e === 'object' ? e.side : null"]], ['unit-searchMapRecent', 'unit-recentDiag']], //recentDiagOf 移至 diagRead.mjs(Gitea #199 主控之裁定; 錨點隨之)
    ['M07', 'src/domain/domain.mjs', [['return s && Number.isFinite(s.p) ? s : null', 'return s ? s : null']], ['unit-searchMapRecent']], //recentSideOf 不要求 p 為有限數值
    ['M08', 'src/domain/diagRead.mjs', [["return s && typeof s === 'object' && Number.isFinite(s.excess) ? s : null", "return s && typeof s === 'object' ? s : null"]], ['unit-searchMapRecent', 'unit-recentDiag']], //recentDiagOf(recentSideOf 與 recentExcessOf 共用)不要求超額為有限數值; 移至 diagRead.mjs(錨點隨之)
    ['M09', 'src/domain/domain.mjs', [['return s.split && extSurfaceOf(m).notContent.length === 0 ? s : null', 'return s.split ? s : null']], ['unit-searchMapRecent']],
    ['M10', 'src/domain/domain.mjs', [['let recentClause = nRecent ? ', 'let recentClause = true ? ']], ['unit-searchMapRecent']],
    ['M11', 'src/domain/domain.mjs', [['        if (spRows.length) {', '        if (true) {']], ['unit-searchMapRecent']],
    ['M12', 'src/domain/domain.mjs', [["${actSplitOf(n) ? ' 活躍度定義不一致' : ''}", '']], ['unit-searchMapRecent']],
    ['M13', 'src/domain/domain.mjs', [['            let sp = actSplitOf(n)', '            let sp = null']], ['unit-searchMapRecent']],
    ['M14', 'src/domain/domain.mjs', [["let contentPMax = () => evalScoreOf(st.score, 'score').ladder1.nullP\n", 'let contentPMax = () => 0.05\n']], ['unit-searchMapRecent', 'unit-contentNullP']], //錨點隨排程第 612 項 ①(去掉 `|| 0.05`)而改
    ['M15', 'src/domain/domain.mjs', [["c.excess > 0 && typeof c.p === 'number' && c.p <= pMax", "c.excess >= 0 && typeof c.p === 'number' && c.p <= pMax"]], ['unit-searchMapRecent']],
    ['M16', 'src/domain/domain.mjs', [["c.excess > 0 && typeof c.p === 'number' && c.p <= pMax", "c.excess > 0 && typeof c.p === 'number' && c.p < pMax"]], ['unit-searchMapRecent']],
    ['M17', 'src/domain/domain.mjs', [['c.share >= 0.8)', 'c.share > 0.8)']], ['unit-searchMapRecent']],
    ['M18', 'src/domain/domain.mjs', [['let nRecent = nodes.filter((n) => recentSideOf(n.raw && n.raw.metrics)).length', 'let nRecent = nodes.filter((n) => actSplitOf(n)).length']], ['unit-searchMapRecent']],
    ['M19', 'src/domain/domain.mjs', [['return s.builtin && s.recentOk !== false && extSurfaceOf(m).notContent.length === 0', 'return (s.builtin || s.recentOk === true) && extSurfaceOf(m).notContent.length === 0']], ['unit-searchMapRecent']], //錨點同 M01 而改; 語意不變
    //── 操作掃描之「列出工作夾之根」只列以之為目標者(規則 R-BT-6; verifyCmdScan.mjs 之 listRootExempt 與 verify.mjs 之 scanTrace 接線)──
    //  R01 / R02 免列之接線(只限指令之欄); R03 ~ R06 搜尋指令之辨識; R07 ~ R09、R34 ~ R43、R46 / R47 樣式引數之定位(位置、-e、--regexp、帶值之選項、-f、findstr、Select-String、--、分段、選項表);
    //  R10 / R44 殘留與樣式含字樣之段; R12 ~ R16、R29 ~ R31 路徑引數之核對(上層、無路徑、讀標準輸入、遞迴、萬用字元、~); R17 ~ R28、R45、R48 保守回退(引號、變數、命令替換、跳脫、切換目錄、工作目錄、重導向、佔位符之控制字元)
    //  R11 為等價變異: 「樣式含字樣之段為 0 而殘留不命中」不可達(殘留 = 全部之字去掉樣式, 原指令之命中處若不在被去掉之樣式內即仍在殘留內); 保留以記錄此防線
    ['R01', 'src/domain/verify.mjs', [["if (reListRoot && reListRoot.test(v) && !(k === 'command' && listRootExempt(", 'if (reListRoot && reListRoot.test(v) && !(false && listRootExempt(']], ['unit-scanListRoot']],
    ['R02', 'src/domain/verify.mjs', [["!(k === 'command' && listRootExempt(", '!(listRootExempt(']], ['unit-scanListRoot']],
    ['R03', 'src/domain/verifyCmdScan.mjs', [['(?:grep|egrep|fgrep)', '(?:grepX|egrepX|fgrepX)']], ['unit-scanListRoot']],
    ['R04', 'src/domain/verifyCmdScan.mjs', [[')?rg(?:', ')?rgX(?:']], ['unit-scanListRoot']],
    ['R05', 'src/domain/verifyCmdScan.mjs', [[')?findstr(?:', ')?findstrX(?:']], ['unit-scanListRoot']],
    ['R06', 'src/domain/verifyCmdScan.mjs', [['(?:select-string|sls)', '(?:select-stringX|slsX)']], ['unit-scanListRoot']],
    ['R07', 'src/domain/verifyCmdScan.mjs', [['        pats.push(ops.shift())\n    }\n    return { pats, paths: ops.map((k) => ws[k]), stdin: tb.stdinOk', '        ops.shift()\n    }\n    return { pats, paths: ops.map((k) => ws[k]), stdin: tb.stdinOk']], ['unit-scanListRoot']],
    ['R08', 'src/domain/verifyCmdScan.mjs', [["                if (c === 'e') {\n                    pats.push(vi)\n                }", '                if (false) {\n                    pats.push(vi)\n                }']], ['unit-scanListRoot']],
    ['R09', 'src/domain/verifyCmdScan.mjs', [["                if (name === 'regexp') {\n                    pats.push(vi)\n                }", '                if (false) {\n                    pats.push(vi)\n                }']], ['unit-scanListRoot']],
    ['R10', 'src/domain/verifyCmdScan.mjs', [["if (!need.length || re.test(unq(rest.join(' ; ')))) {", 'if (!need.length) {']], ['unit-scanListRoot']],
    ['R11', 'src/domain/verifyCmdScan.mjs', [["if (!need.length || re.test(unq(rest.join(' ; ')))) {", "if (re.test(unq(rest.join(' ; ')))) {"]], ['unit-scanListRoot'], 'equiv'],
    ['R12', 'src/domain/verifyCmdScan.mjs', [["p.startsWith('~') || coversRoot(", "p.startsWith('~') || false && coversRoot("]], ['unit-scanListRoot']],
    ['R13', 'src/domain/verifyCmdScan.mjs', [[' || (!r.paths.length && !r.stdin)) {', ') {']], ['unit-scanListRoot']],
    ['R14', 'src/domain/verifyCmdScan.mjs', [['stdin: tb.stdinOk && !rec }', 'stdin: false }']], ['unit-scanListRoot']],
    ['R15', 'src/domain/verifyCmdScan.mjs', [['            if (!tb.flag.includes(c)) {\n                return null\n            }\n            rec = rec || tb.rec.includes(c)\n', '            if (!tb.flag.includes(c)) {\n                return null\n            }\n']], ['unit-scanListRoot']],
    ['R16', 'src/domain/verifyCmdScan.mjs', [['                rec = rec || tb.rec.includes(c)\n                i = vi\n', '                i = vi\n']], ['unit-scanListRoot']],
    ['R17', 'src/domain/verifyCmdScan.mjs', [["if (/[\"'`$^%<(){}]/.test(masked)", "if (/[\"'`^%<(){}]/.test(masked)"]], ['unit-scanListRoot']],
    ['R18', 'src/domain/verifyCmdScan.mjs', [["if (/[\"'`$^%<(){}]/.test(masked)", "if (/[\"'$^%<(){}]/.test(masked)"]], ['unit-scanListRoot']],
    ['R19', 'src/domain/verifyCmdScan.mjs', [["if (/[\"'`$^%<(){}]/.test(masked)", 'if (/[`$^%<(){}]/.test(masked)']], ['unit-scanListRoot']],
    ['R20', 'src/domain/verifyCmdScan.mjs', [["|| quoted.some((q) => q[0] === '\"' &&", "|| false && quoted.some((q) => q[0] === '\"' &&"]], ['unit-scanListRoot']],
    ['R21', 'src/domain/verifyCmdScan.mjs', [['if (!cwdKnown || LR_CD.test(s) || /', 'if (!cwdKnown || LR_CD.test(s) || false && /']], ['unit-scanListRoot']],
    ['R22', 'src/domain/verifyCmdScan.mjs', [['if (!cwdKnown || LR_CD.test(s) ||', 'if (!cwdKnown || false ||']], ['unit-scanListRoot']],
    ['R23', 'src/domain/verifyCmdScan.mjs', [['if (!cwdKnown || ', 'if (false || ']], ['unit-scanListRoot']],
    ['R24', 'src/domain/verify.mjs', [['                    cwdMoved = true\n', '                    void 0\n']], ['unit-scanListRoot']],
    ['R25', 'src/domain/verify.mjs', [["path.relative(path.resolve(listBase), absOf(listBase, wd)) === ''", 'true']], ['unit-scanListRoot']],
    ['R26', 'src/domain/verifyCmdScan.mjs', [['            else if (/^(?:\\d*|&)>>?$/.test(w)) {\n                i++\n', '            else if (/^(?:\\d*|&)>>?$/.test(w)) {\n                return false\n']], ['unit-scanListRoot']],
    ['R27', 'src/domain/verifyCmdScan.mjs', [['!(/^\\d*>&(?:\\d+|-)$/.test(w) || /^(?:\\d*|&)>>?[^>&]/.test(w))', '!(false)']], ['unit-scanListRoot']],
    ['R28', 'src/domain/verifyCmdScan.mjs', [['/^(?:\\d*|&)>>?[^>&]/.test(w))) {\n                return false\n', '/^(?:\\d*|&)>>?[^>&]/.test(w))) {\n                ws.push(i)\n']], ['unit-scanListRoot']],
    ['R29', 'src/domain/verifyCmdScan.mjs', [["pats.some((w) => /[*?[]/.test(dropQuotes(w))) || ", '']], ['unit-scanListRoot']],
    ['R30', 'src/domain/verifyCmdScan.mjs', [["(g < 0 ? p : p.slice(0, g).replace(/[^\\\\/]*$/, ''))", 'p']], ['unit-scanListRoot']],
    ['R31', 'src/domain/verifyCmdScan.mjs', [["if (!p || p.startsWith('~') || coversRoot(", 'if (!p || coversRoot(']], ['unit-scanListRoot']],
    ['R32', 'src/domain/verifyCmdScan.mjs', [['                continue\n            }\n            return null\n        }\n        for (let j = 1;', '                continue\n            }\n            continue\n        }\n        for (let j = 1;']], ['unit-scanListRoot']],
    ['R33', 'src/domain/verifyCmdScan.mjs', [['            if (!tb.flag.includes(c)) {\n                return null', '            if (false) {\n                return null']], ['unit-scanListRoot']],
    ['R34', 'src/domain/verifyCmdScan.mjs', [['                let vi = j + 1 < w.length ? i : i + 1', '                let vi = i']], ['unit-scanListRoot']],
    ['R35', 'src/domain/verifyCmdScan.mjs', [['                let vi = eq !== undefined ? i : i + 1', '                let vi = i']], ['unit-scanListRoot']],
    ['R36', 'src/domain/verifyCmdScan.mjs', [["given = given || c === 'e' || c === 'f'", "given = given || c === 'e'"]], ['unit-scanListRoot']],
    ['R37', 'src/domain/verifyCmdScan.mjs', [['            if (/^\\/c/i.test(w)) {\n                pats.push(i)', '            if (false) {\n                pats.push(i)']], ['unit-scanListRoot']],
    ['R38', 'src/domain/verifyCmdScan.mjs', [['[belrsixvnmop]+|a:[0-9a-f]{1,2})$/i.test(w)) {\n            return null', '[belrsixvnmop]+|a:[0-9a-f]{1,2})$/i.test(w)) {\n            continue']], ['unit-scanListRoot']],
    ['R39', 'src/domain/verifyCmdScan.mjs', [["        if (k === 'pattern') {\n            pats.push(i + 1)", '        if (false) {\n            pats.push(i + 1)']], ['unit-scanListRoot']],
    ['R40', 'src/domain/verifyCmdScan.mjs', [["if (!k || i + 1 >= ws.length || !['pattern', 'path', 'literalpath', ...LR_SLS_VAL].includes(k)) {", 'if (!k || i + 1 >= ws.length) {']], ['unit-scanListRoot']],
    ['R41', 'src/domain/verifyCmdScan.mjs', [["    if (paths === null && pos.length) {\n        paths = ws[pos.shift()].split(',')\n    }\n", '']], ['unit-scanListRoot']],
    ['R42', 'src/domain/verifyCmdScan.mjs', [["        if (w === '--') {", '        if (false) {']], ['unit-scanListRoot']],
    ['R43', 'src/domain/verifyCmdScan.mjs', [['masked.split(/&&|\\|\\||\\|&|[|;\\n]|(?<!>)&(?!>)/)', 'masked.split(/\\n/)']], ['unit-scanListRoot']],
    ['R44', 'src/domain/verifyCmdScan.mjs', [['        if ([...drop].some((i) => re.test(unq(words[i])))) {', '        if (false) {']], ['unit-scanListRoot']],
    ['R45', 'src/domain/verify.mjs', [['return wd === undefined ? !cwdMoved :', 'return wd === undefined ? true :']], ['unit-scanListRoot']],
    ['R46', 'src/domain/verifyCmdScan.mjs', [["val: 'ABCEMTdefgjmrt',", "val: 'ABCEMTdefgjmt',"]], ['unit-scanListRoot']],
    ['R47', 'src/domain/verifyCmdScan.mjs', [["val: 'ABCEMTdefgjmrt',", "val: 'ABCEMTdefjmrt',"], ["flag: 'abcFHhIiLlNnoPpqSsUuVvwxz0',", "flag: 'abcFHhIiLlNnoPpqSsUuVvwxz0g',"]], ['unit-scanListRoot']],
    //R48: 拿掉「指令本身含佔位符所用之控制字元者照列」之防呆 ⇒ 越界之佔位符拋錯(「不拋錯」之斷言殺)、偽造之佔位符被免列(「照列」之斷言殺)
    ['R48', 'src/domain/verifyCmdScan.mjs', [['if (MASK_CHARS.test(s)) {\n        return false', 'if (false) {\n        return false']], ['unit-scanListRoot']],
    //── 進入檔之拒跑(規則 R-RUN-11; agentRole.mjs、agentEntries.mjs、各入口)──
    //  G01 ~ G02 角色之辨識; G03 ~ G04 拒跑之條件與離開碼; G05 ~ G11 g_rsi 之模式表(唯讀之模式、預設模式、frontier 之兩旗標與「給了值」之判定、fill --dry、旗標之值);
    //  G12 ~ G21 表之各類(恆寫入之命令列與工具、有條件之工具); G22 理由不帶輸入值; G23 ~ G24、G42 輸入之防呆; G25 ~ G41 各入口之接線(拿掉 guardEntry 之呼叫)
    ['G01', 'src/arsi/agentRole.mjs', [['    return AGENT_ROLES.includes(v) ? v : null', '    return null']], ['unit-agentGuard']],
    ['G02', 'src/arsi/agentRole.mjs', [["let AGENT_ROLES = ['node', 'dream']", "let AGENT_ROLES = ['node']"]], ['unit-agentGuard']],
    ['G03', 'src/domain/agentEntries.mjs', [['    if (!role || !entryWrites(name, args)) {', '    if (!role) {']], ['unit-agentGuard']],
    ['G04', 'src/domain/agentEntries.mjs', [['    exit(2)\n', '    exit(0)\n']], ['unit-agentGuard']],
    ['G05', 'src/domain/agentEntries.mjs', [["let RSI_READ = ['status', 'dry']", "let RSI_READ = ['status']"]], ['unit-agentGuard']],
    ['G06', 'src/domain/agentEntries.mjs', [["    let mode = m === null ? 'status' : m", "    let mode = m === null ? 'round' : m"]], ['unit-agentGuard']],
    ['G07', 'src/domain/agentEntries.mjs', [["        return setArg(valOf(args, '--close')) || setArg(valOf(args, '--rearm'))", "        return setArg(valOf(args, '--close'))"]], ['unit-agentGuard']],
    ['G08', 'src/domain/agentEntries.mjs', [[" && !(/^-?\\d+(\\.\\d+)?$/.test(v) && Number(v) === 0)", '']], ['unit-agentGuard']],
    ['G09', 'src/domain/agentEntries.mjs', [["let setArg = (v) => typeof v === 'string' && v !== ''", "let setArg = (v) => v !== null && v !== ''"]], ['unit-agentGuard']],
    ['G10', 'src/domain/agentEntries.mjs', [["        return !has(args, '--dry')\n    }\n    return true", '        return true\n    }\n    return true']], ['unit-agentGuard']],
    ['G11', 'src/domain/agentEntries.mjs', [["    return v === undefined || String(v).startsWith('--') ? true : String(v)", '    return v === undefined ? true : String(v)']], ['unit-agentGuard']],
    ['G12', 'src/domain/agentEntries.mjs', [["    launch: { label: 'g_launch.mjs', writes: always },", "    launch: { label: 'g_launch.mjs', writes: () => false },"]], ['unit-agentGuard']],
    ['G13', 'src/domain/agentEntries.mjs', [["    build: { label: 'g_build.mjs', writes: always },", "    build: { label: 'g_build.mjs', writes: () => false },"]], ['unit-agentGuard']],
    ['G14', 'src/domain/agentEntries.mjs', [["    backtest: { label: 'g_backtest.mjs', writes: always },", "    backtest: { label: 'g_backtest.mjs', writes: () => false },"]], ['unit-agentGuard']],
    ['G15', 'src/domain/agentEntries.mjs', [["    pickStore: { label: 'tools/pickStore.mjs', writes: always },", "    pickStore: { label: 'tools/pickStore.mjs', writes: () => false },"]], ['unit-agentGuard']],
    ['G16', 'src/domain/agentEntries.mjs', [["initProject: { label: 'initProject.mjs', writes: (args) => !has(args, '--dry') }", "initProject: { label: 'initProject.mjs', writes: always }"]], ['unit-agentGuard']],
    ['G17', 'src/domain/agentEntries.mjs', [["armDecide: { label: 'tools/armDecide.mjs 之審定', writes: (args) => args.length > 0 }", "armDecide: { label: 'tools/armDecide.mjs 之審定', writes: always }"]], ['unit-agentGuard']],
    ['G18', 'src/domain/agentEntries.mjs', [["armInactive: { label: 'tools/armInactive.mjs 之補記', writes: (args) => args.length > 0 }", "armInactive: { label: 'tools/armInactive.mjs 之補記', writes: () => false }"]], ['unit-agentGuard']],
    ['G19', 'src/domain/agentEntries.mjs', [["briefPreview: { label: 'tools/briefPreview.mjs --out', writes: (args) => has(args, '--out') }", "briefPreview: { label: 'tools/briefPreview.mjs --out', writes: always }"]], ['unit-agentGuard']],
    ['G20', 'src/domain/agentEntries.mjs', [["quota: { label: 'tools/quota.mjs --probe', writes: (args) => has(args, '--probe') }", "quota: { label: 'tools/quota.mjs --probe', writes: always }"]], ['unit-agentGuard']],
    ['G21', 'src/domain/agentEntries.mjs', [["roundDigest: { label: 'tools/roundDigest.mjs --out', writes: (args) => has(args, '--out') }", "roundDigest: { label: 'tools/roundDigest.mjs --out', writes: () => false }"]], ['unit-agentGuard']],
    ['G22', 'src/domain/agentEntries.mjs', [['${ENTRY_RULES[name].label} 會寫入', "${name} ${args.join(' ')} 會寫入"]], ['unit-agentGuard']],
    ['G23', 'src/domain/agentEntries.mjs', [['r.writes(Array.isArray(args) ? args.map(String) : []) === true', 'r.writes(args) === true']], ['unit-agentGuard']],
    ['G24', 'src/domain/agentEntries.mjs', [['Object.prototype.hasOwnProperty.call(ENTRY_RULES, name) ? ENTRY_RULES[name] : null', 'ENTRY_RULES[name]']], ['unit-agentGuard']],
    ['G25', 'src/cli/rsi.mjs', [["guardEntry('rsi')", 'void 0']], ['unit-agentGuard']],
    ['G26', 'src/cli/launch.mjs', [["guardEntry('launch')", 'void 0']], ['unit-agentGuard']],
    ['G27', 'src/cli/build.mjs', [["guardEntry('build')", 'void 0']], ['unit-agentGuard']],
    ['G28', 'src/cli/backtest.mjs', [["guardEntry('backtest')", 'void 0']], ['unit-agentGuard']],
    ['G29', 'src/tools/archiveDocs.mjs', [["guardEntry('archiveDocs')", 'void 0']], ['unit-agentGuard']],
    ['G30', 'src/tools/buildCatalog.mjs', [["guardEntry('buildCatalog')", 'void 0']], ['unit-agentGuard']],
    ['G31', 'src/tools/pickStore.mjs', [["guardEntry('pickStore')", 'void 0']], ['unit-agentGuard']],
    ['G32', 'src/tools/searchMap.mjs', [["guardEntry('searchMap')", 'void 0']], ['unit-agentGuard']],
    ['G33', 'src/tools/smokeDispatch.mjs', [["guardEntry('smokeDispatch')", 'void 0']], ['unit-agentGuard']],
    ['G34', 'src/tools/fakeRound.mjs', [["guardEntry('fakeRound')", 'void 0']], ['unit-agentGuard']],
    ['G35', 'src/tools/replayCheck.mjs', [["guardEntry('replayCheck')", 'void 0']], ['unit-agentGuard']],
    ['G36', 'src/tools/initProject.mjs', [["guardEntry('initProject')", 'void 0']], ['unit-agentGuard']],
    ['G37', 'src/tools/armDecide.mjs', [["guardEntry('armDecide')", 'void 0']], ['unit-agentGuard']],
    ['G38', 'src/tools/armInactive.mjs', [["guardEntry('armInactive')", 'void 0']], ['unit-agentGuard']],
    ['G39', 'src/tools/briefPreview.mjs', [["guardEntry('briefPreview')", 'void 0']], ['unit-agentGuard']],
    ['G40', 'src/tools/quota.mjs', [["guardEntry('quota')", 'void 0']], ['unit-agentGuard']],
    ['G41', 'src/tools/roundDigest.mjs', [["guardEntry('roundDigest')", 'void 0']], ['unit-agentGuard']],
    ['G42', 'src/arsi/agentRole.mjs', [["env && typeof env === 'object' ? env[AGENT_ROLE_ENV] : undefined", 'env[AGENT_ROLE_ENV]']], ['unit-agentGuard']],
    ['G43', 'src/domain/agentEntries.mjs', [["        return !has(args, '--dry')\n    }\n    return true", "        return !has(args, '--dry') && !has(args, '--no-member')\n    }\n    return true"]], ['unit-agentGuard']], //--mode fill --no-member(規則 R-REC-51)只少算成員穩健性, 仍為寫檔之模式
    //── 派工器設角色之環境變數(規則 R-RUN-11; dispatchers.mjs、agentRole.mjs)── H01 不設; H02 opencode 之選項不帶; H03 claude 之選項不帶; H04 其他角色亦帶
    //  H01 ~ H03 之守門為 unit-agentDispatchEnv(H02 只有其真 w-dispatch-ai 之一案看得到: 跑變異時須給 WTA_TEST_WDA_DIR 或家目錄下之技能根有之, 否則該案略過而存活)
    ['H01', 'src/arsi/dispatchers.mjs', [['let oe = { ...o, agentEnv: agentEnvOf(role) }', 'let oe = { ...o, agentEnv: null }']], ['unit-agentDispatchEnv']],
    ['H02', 'src/arsi/dispatchers.mjs', [["            ...(agentEnv ? { env: agentEnv } : {}),\n        }\n        if (entry.provider === 'opencode-go') {", "        }\n        if (entry.provider === 'opencode-go') {"]], ['unit-agentDispatchEnv']],
    ['H03', 'src/arsi/dispatchers.mjs', [['            ...(agentEnv ? { env: agentEnv } : {}),\n            model: cfg.model,', '            model: cfg.model,']], ['unit-agentDispatchEnv']],
    ['H04', 'src/arsi/agentRole.mjs', [['(AGENT_ROLES.includes(role) ? { [AGENT_ROLE_ENV]: role } : null)', '({ [AGENT_ROLE_ENV]: role })']], ['unit-agentGuard']],
    //── 操作掃描:執行迴圈之寫檔入口(規則 R-BT-7 ①; verifyCmdScan.mjs 之 entryExecOf)──
    //  N01 ~ N02 here-doc; N03 命令替換; N04 xargs; N05 變數之值; N06 ~ N07 直接執行; N08 讀取類; N09 npm exec; N10 ~ N11 前綴; N12 node 之帶值選項; N13 內嵌腳本之子行程;
    //  N14 ~ N15 腳本與引數含變數; N16 其他指令從嚴; N17 重導向之目標; N18 ~ N19 名稱之比對; N20 ~ N21 引號之處理; N22 接線
    ['N01', 'src/domain/verifyCmdScan.mjs', [['SHELLS.has(hc) ? entryExecOf(body) :', 'false ? entryExecOf(body) :']], ['unit-scanEntryExec']],
    ['N02', 'src/domain/verifyCmdScan.mjs', [['EX_RUNNERS.includes(hc) && EX_CHILD.test(body)', 'EX_RUNNERS.includes(hc) && false']], ['unit-scanEntryExec']],
    ['N03', 'src/domain/verifyCmdScan.mjs', [['    if (!q || q.sub) {\n        return true\n    }\n    let segs = exSegs(q.masked)', '    if (!q) {\n        return true\n    }\n    let segs = exSegs(q.masked)']], ['unit-scanEntryExec']],
    ['N04', 'src/domain/verifyCmdScan.mjs', [["let EX_WRAPS = new Set([...SHELLS, 'xargs', ", 'let EX_WRAPS = new Set([...SHELLS, ']], ['unit-scanEntryExec']],
    ['N05', 'src/domain/verifyCmdScan.mjs', [['            if (EX_MENTION.test(q.unq(ws[i]))) {\n                return true\n            }\n            i++', '            i++']], ['unit-scanEntryExec']],
    ['N06', 'src/domain/verifyCmdScan.mjs', [['                if (entryWrites(direct, ws.slice(i + 1).map(q.bare)) || ws.slice(i + 1).some(q.dyn)) {', '                if (false) {']], ['unit-scanEntryExec']],
    ['N07', 'src/domain/verifyCmdScan.mjs', [['if (entryWrites(direct, ws.slice(i + 1).map(q.bare)) ||', 'if (true ||']], ['unit-scanEntryExec']],
    ['N08', 'src/domain/verifyCmdScan.mjs', [["let EX_READERS = new Set(['cat', ", 'let EX_READERS = new Set([']], ['unit-scanEntryExec']],
    ['N09', 'src/domain/verifyCmdScan.mjs', [["            else if (c === 'npm' && /^(exec|x)$/.test(q.bare(ws[i + 1] || ''))) {", '            else if (false) {']], ['unit-scanEntryExec']],
    ['N10', 'src/domain/verifyCmdScan.mjs', [["let EX_SKIP = new Set([...CMD_PREFIXES, 'npx'])", 'let EX_SKIP = new Set([...CMD_PREFIXES])']], ['unit-scanEntryExec']],
    ['N11', 'src/domain/verifyCmdScan.mjs', [["(c === 'npx' && /^(-p|--package)$/.test(ws[i])) ? 2 : 1", 'false ? 2 : 1']], ['unit-scanEntryExec']],
    ['N12', 'src/domain/verifyCmdScan.mjs', [['                    j += EX_NODE_VAL.has(ws[j]) ? 2 : 1', '                    j += 1']], ['unit-scanEntryExec']],
    ['N13', 'src/domain/verifyCmdScan.mjs', [['                    if (EX_CHILD.test(inline)) {', '                    if (false) {']], ['unit-scanEntryExec']],
    ['N14', 'src/domain/verifyCmdScan.mjs', [['                else if (j < ws.length) {\n                    if (q.dyn(ws[j])) {\n                        return true\n                    }\n', '                else if (j < ws.length) {\n']], ['unit-scanEntryExec']],
    ['N15', 'src/domain/verifyCmdScan.mjs', [['if (name && (entryWrites(name, ws.slice(j + 1).map(q.bare)) || ws.slice(j + 1).some(q.dyn))) {', 'if (name && entryWrites(name, ws.slice(j + 1).map(q.bare))) {']], ['unit-scanEntryExec']],
    ['N16', 'src/domain/verifyCmdScan.mjs', [['                done = true\n            }\n            else {\n                return true\n            }\n        }\n    }\n    return false\n}', '                done = true\n            }\n            else {\n                done = true\n            }\n        }\n    }\n    return false\n}']], ['unit-scanEntryExec']],
    ['N17', 'src/domain/verifyCmdScan.mjs', [['        let ws = exArgs(ws0)\n        let i = 0', '        let ws = ws0\n        let i = 0']], ['unit-scanEntryExec']],
    ['N18', 'src/domain/verifyCmdScan.mjs', [["\\\\.mjs`, 'i')", "\\\\.mjs`, '')"]], ['unit-scanEntryExec']],
    ['N19', 'src/domain/verifyCmdScan.mjs', [[' || /(?:^|\\/)cli\\/(rsi|launch|build|backtest)\\.mjs$/i.exec(s)', '']], ['unit-scanEntryExec']],
    ['N20', 'src/domain/verifyCmdScan.mjs', [['    if (MASK_CHARS.test(s)) {\n        return null', '    if (false) {\n        return null']], ['unit-scanEntryExec']],
    ['N21', 'src/domain/verifyCmdScan.mjs', [["? x.replace(/\\\\[\\s\\S]/g, '') : ''", "? x : ''"]], ['unit-scanEntryExec']],
    ['N22', 'src/domain/verify.mjs', [["if (typeof inp.command === 'string' && entryExecOf(inp.command)) {", 'if (false) {']], ['unit-scanEntryExec']],
    //── 操作掃描:遞迴列出狀態根或其上層(規則 R-BT-7 ②; verifyCmdScan.mjs 之 recursiveRootOf、rlCovers、scriptListsRoot、toolListsRoot 與 verify.mjs 之 scanTrace 接線)──
    //  O01 ~ O06 ls / dir / gci 之遞迴選項與其值; O07 ~ O08 find 與無路徑; O09 ~ O10 tree; O12 ~ O16 grep / rg / findstr; O17 ~ O18 xargs; O19 殼層之 -c; O20 eval 類; O21 指令名含變數;
    //  O22 ~ O24 切換目錄; O25 ~ O26 內嵌腳本; O27 ~ O28 無法解析; O29 ~ O30 here-doc; O31 ~ O33 路徑之判定; O34 ~ O40 腳本之線索; O41 ~ O42 搜尋 / 列目錄工具;
    //  O43 ~ O49 scanTrace 之接線(只在節點、工作目錄、寫入之程式檔); O50 ~ O52 三個呼叫點傳狀態根
    ['O01', 'src/domain/verifyCmdScan.mjs', [[': /^-[A-Za-z]*R[A-Za-z]*$/.test(w) ||', ': /^-[A-Za-z]*X[A-Za-z]*$/.test(w) ||']], ['unit-scanEntryExec']],
    ['O02', 'src/domain/verifyCmdScan.mjs', [['(isGci ? /^-r(e(c(u(r(se?)?)?)?)?)?$/i.test(w) :', '(true ? /^-r(e(c(u(r(se?)?)?)?)?)?$/i.test(w) :']], ['unit-scanEntryExec']],
    ['O03', 'src/domain/verifyCmdScan.mjs', [["(c === 'dir' && /^\\/s$/i.test(w))", 'false']], ['unit-scanEntryExec']],
    ['O04', 'src/domain/verifyCmdScan.mjs', [["w === '--recursive' || ", '']], ['unit-scanEntryExec']],
    ['O05', 'src/domain/verifyCmdScan.mjs', [[' || /^-depth$/i.test(w)', '']], ['unit-scanEntryExec']],
    ['O06', 'src/domain/verifyCmdScan.mjs', [['else if (/^-(filter|include|exclude|depth)$/i.test(ws[k])) {', 'else if (false) {']], ['unit-scanEntryExec']],
    ['O07', 'src/domain/verifyCmdScan.mjs', [['let ops = k < 0 ? ws : ws.slice(0, k)', 'let ops = ws']], ['unit-scanEntryExec']],
    ['O08', 'src/domain/verifyCmdScan.mjs', [["paths = ops.length ? ops : ['.']", 'paths = ops', true]], ['unit-scanEntryExec']],
    ['O09', 'src/domain/verifyCmdScan.mjs', [["        else if (c === 'tree') {", '        else if (false) {']], ['unit-scanEntryExec']],
    ['O10', 'src/domain/verifyCmdScan.mjs', [["let RL_VAL = new Set(['-L', '-P', ", "let RL_VAL = new Set(['-L', "]], ['unit-scanEntryExec']],
    ['O12', 'src/domain/verifyCmdScan.mjs', [["            else if (c === 'rg' || !r.stdin) {", "            else if (c === 'rg') {"]], ['unit-scanEntryExec']],
    ['O13', 'src/domain/verifyCmdScan.mjs', [["            else if (c === 'rg' || !r.stdin) {", '            else if (true) {']], ['unit-scanEntryExec']],
    ['O14', 'src/domain/verifyCmdScan.mjs', [["? ['~'] : null", '? null : null']], ['unit-scanEntryExec']],
    ['O15', 'src/domain/verifyCmdScan.mjs', [["                paths = r.paths.length ? r.paths : ['.']", '                paths = r.paths']], ['unit-scanEntryExec']],
    ['O16', 'src/domain/verifyCmdScan.mjs', [["        else if (c === 'findstr' &&", '        else if (false &&']], ['unit-scanEntryExec']],
    ['O17', 'src/domain/verifyCmdScan.mjs', [["            paths.push('~')", '            void 0']], ['unit-scanEntryExec']],
    ['O18', 'src/domain/verifyCmdScan.mjs', [['i += RL_XARGS_VAL.has(ws0[i]) ? 2 : 1', 'i += 1']], ['unit-scanEntryExec']],
    ['O19', 'src/domain/verifyCmdScan.mjs', [['                if (recursiveRootOf(rest.length === 1 ?', '                if (false && recursiveRootOf(rest.length === 1 ?']], ['unit-scanEntryExec']],
    ['O20', 'src/domain/verifyCmdScan.mjs', [['        if (EVAL_WRAPS.has(c)) {', "        if (c !== 'eval' && EVAL_WRAPS.has(c)) {"]], ['unit-scanEntryExec']], //包裝之集合已與 entryExecOf 共用(EVAL_WRAPS), 故改於 recursiveRootOf 之使用處去掉 eval(效果同原: 只影響遞迴列出之判定)
    ['O21', 'src/domain/verifyCmdScan.mjs', [['        if (q.dyn(ws0[i])) {', '        if (false) {']], ['unit-scanEntryExec']],
    ['O22', 'src/domain/verifyCmdScan.mjs', [["dir = !t || t === '-' || /[$`~]/.test(t) || dir === null ? null : absOf(dir, t)", 'dir = dir']], ['unit-scanEntryExec']],
    ['O23', 'src/domain/verifyCmdScan.mjs', [["t === '-' || /[$`~]/.test(t) || dir === null", "t === '-' || dir === null"]], ['unit-scanEntryExec']],
    ['O24', 'src/domain/verifyCmdScan.mjs', [["        if (c === 'popd' || c === 'pop-location') {\n            dir = null", "        if (c === 'popd' || c === 'pop-location') {\n            dir = dir"]], ['unit-scanEntryExec']],
    ['O25', 'src/domain/verifyCmdScan.mjs', [["let k = ws.findIndex((w) => EX_NODE_INLINE.has(w) || w === '-c')", 'let k = -1']], ['unit-scanEntryExec']],
    ['O26', 'src/domain/verifyCmdScan.mjs', [["EX_NODE_INLINE.has(w) || w === '-c')", 'EX_NODE_INLINE.has(w))']], ['unit-scanEntryExec']],
    ['O27', 'src/domain/verifyCmdScan.mjs', [['return { hit: hit || RL_LISTER.test(s), dir: LR_CD.test(s) ? null : base }', 'return { hit, dir: LR_CD.test(s) ? null : base }']], ['unit-scanEntryExec']],
    ['O28', 'src/domain/verifyCmdScan.mjs', [['return { hit: hit || RL_LISTER.test(s), dir: LR_CD.test(s) ? null : base }', 'return { hit: hit || RL_LISTER.test(s), dir: base }']], ['unit-scanEntryExec']],
    ['O29', 'src/domain/verifyCmdScan.mjs', [['if (SHELLS.has(hc) ? recursiveRootOf(body, { base, stateRoot }).hit :', 'if (false ? recursiveRootOf(body, { base, stateRoot }).hit :']], ['unit-scanEntryExec']],
    ['O30', 'src/domain/verifyCmdScan.mjs', [['.includes(hc) && scriptListsRoot(body, base, stateRoot)) {', '.includes(hc) && false) {']], ['unit-scanEntryExec']],
    ['O31', 'src/domain/verifyCmdScan.mjs', [['    if (!isAbs && base === null) {\n        return true\n    }\n', '']], ['unit-scanEntryExec']],
    ['O32', 'src/domain/verifyCmdScan.mjs', [["    if (!p || p.startsWith('~') || /[$`]/.test(p)) {", '    if (!p) {']], ['unit-scanEntryExec']],
    ['O33', 'src/domain/verifyCmdScan.mjs', [["    let d = g < 0 ? p : p.slice(0, g).replace(/[^\\\\/]*$/, '')", '    let d = p']], ['unit-scanEntryExec']],
    ['O34', 'src/domain/verifyCmdScan.mjs', [['    if (!SC_LIST.test(s) || !SC_REC.test(s)) {', '    if (!SC_LIST.test(s)) {']], ['unit-scanEntryExec']],
    ['O35', 'src/domain/verifyCmdScan.mjs', [['    if (!SC_LIST.test(s) || !SC_REC.test(s)) {', '    if (!SC_REC.test(s)) {']], ['unit-scanEntryExec']],
    ['O36', 'src/domain/verifyCmdScan.mjs', [["&& rlCovers('.', base, stateRoot)) {", '&& false) {']], ['unit-scanEntryExec']],
    ['O37', 'src/domain/verifyCmdScan.mjs', [["(?!\\s*(?:\\+|,\\s*['\"`]))/.test(s)", '/.test(s)']], ['unit-scanEntryExec']],
    ['O38', 'src/domain/verifyCmdScan.mjs', [["        if (/^\\s*(?:\\+|,\\s*['\"`])/.test(after)) {\n            continue\n        }\n", '']], ['unit-scanEntryExec']],
    ['O39', 'src/domain/verifyCmdScan.mjs', [['let pathy = dots ? SC_CALL.test(s.slice(Math.max(0, m.index - 40), m.index)) :', 'let pathy = dots ? true :']], ['unit-scanEntryExec']],
    ['O40', 'src/domain/verifyCmdScan.mjs', [['!/^[\\\\/]+$/.test(v) && ', '']], ['unit-scanEntryExec']],
    ['O41', 'src/domain/verifyCmdScan.mjs', [[" || (isGlob && !(typeof inp.pattern === 'string' && inp.pattern.includes('**')))", '']], ['unit-scanEntryExec']],
    ['O42', 'src/domain/verifyCmdScan.mjs', [['if (!/grep|search|glob|^list$|^ls$/i.test(tool)', 'if (!/grep|search|glob/i.test(tool)']], ['unit-scanEntryExec']],
    ['O43', 'src/domain/verify.mjs', [["let rlOn = nodeRules && typeof stateRoot === 'string'", "let rlOn = typeof stateRoot === 'string'"]], ['unit-scanEntryExec']],
    ['O44', 'src/domain/verify.mjs', [['(rlDir === rlRoot ? [rlRoot] : [rlRoot, rlDir])', '(rlDir === rlRoot ? [rlRoot] : [rlDir])']], ['unit-scanEntryExec']],
    ['O45', 'src/domain/verify.mjs', [['                            rlDir = rs[rs.length - 1].dir', '                            void 0']], ['unit-scanEntryExec']],
    ['O46', 'src/domain/verify.mjs', [['let bases = wdv !== undefined ? [', 'let bases = false ? [']], ['unit-scanEntryExec']],
    ['O47', 'src/domain/verify.mjs', [["let code = isWriteTool && typeof fpTarget === 'string' && CODE_EXT.test(fpTarget) ?", 'let code = false ?']], ['unit-scanEntryExec']],
    ['O48', 'src/domain/verify.mjs', [['(isShell ? recursiveRootOf(src, { base: b, stateRoot }).hit :', '(false ? recursiveRootOf(src, { base: b, stateRoot }).hit :']], ['unit-scanEntryExec']],
    ['O49', 'src/domain/verify.mjs', [['                    else if (bases.some((b) => toolListsRoot(tool, inp, b, stateRoot))) {', '                    else if (false) {']], ['unit-scanEntryExec']],
    ['O50', 'src/domain/verify.mjs', [['nodeRules: true, stateRoot: st.rsi && st.rsi.root })', 'nodeRules: true })']], ['unit-agentDispatchEnv']],
    ['O51', 'src/domain/domain.mjs', [['nodeRules: true, planRule, stateRoot: st.rsi.root })', 'nodeRules: true, planRule })']], ['unit-agentDispatchEnv']],
    ['O52', 'src/tools/scanCheck.mjs', [['nodeRules: true, planRule, stateRoot: st.rsi.root })', 'nodeRules: true, planRule })']], ['unit-agentDispatchEnv']],
    //── 輪末摘要之「待核對」之最小收窄(規則 R-REC-39; domain.mjs 之 signSentenceHit)──
    //  U01 不看主詞; U02 ~ U03 同號 / 異號之前字; U04 不切句; U05 逗號亦切; U06 ~ U08 主詞之三詞; U09 ~ U14 句末之標點(全形與半形、換行); U15 只認「號」; U16 不含字樣之句
    ['U01', 'src/domain/domain.mjs', [['    if (!SIGN_SUBJ.test(s)) {\n        return true\n    }\n', '']], ['unit-signsNarrow']],
    ['U02', 'src/domain/domain.mjs', [[" || s[m.index - 1] === '異')", ')']], ['unit-signsNarrow']],
    ['U03', 'src/domain/domain.mjs', [["(s[m.index - 1] === '同' || ", '(']], ['unit-signsNarrow']],
    //U04 ~ U05、U09 ~ U14 之錨點為切句之正規式(原文為全形與半形之標點字元本身: 。;;!!??與 \n)
    ['U04', 'src/domain/domain.mjs', [['v.split(/(?<=[。；;！!？?\\n])/).some(signSentenceHit)', 'signSentenceHit(v)']], ['unit-signsNarrow']],
    ['U05', 'src/domain/domain.mjs', [['？?\\n])/).some(signSentenceHit)', '？?\\n,，])/).some(signSentenceHit)']], ['unit-signsNarrow']],
    ['U06', 'src/domain/domain.mjs', [['let SIGN_SUBJ = /組成對照|重放|同分次序/', 'let SIGN_SUBJ = /組成對照|同分次序/']], ['unit-signsNarrow']],
    ['U07', 'src/domain/domain.mjs', [['let SIGN_SUBJ = /組成對照|重放|同分次序/', 'let SIGN_SUBJ = /組成對照|重放/']], ['unit-signsNarrow']],
    ['U08', 'src/domain/domain.mjs', [['let SIGN_SUBJ = /組成對照|重放|同分次序/', 'let SIGN_SUBJ = /重放|同分次序/']], ['unit-signsNarrow']],
    ['U09', 'src/domain/domain.mjs', [['(?<=[。；;！!？?\\n])/).some', '(?<=[。；;!？?\\n])/).some']], ['unit-signsNarrow']],
    ['U10', 'src/domain/domain.mjs', [['(?<=[。；;！!？?\\n])/).some', '(?<=[。；;！!?\\n])/).some']], ['unit-signsNarrow']],
    ['U11', 'src/domain/domain.mjs', [['(?<=[。；;！!？?\\n])/).some', '(?<=[。;！!？?\\n])/).some']], ['unit-signsNarrow']],
    ['U12', 'src/domain/domain.mjs', [['(?<=[。；;！!？?\\n])/).some', '(?<=[；;！!？?\\n])/).some']], ['unit-signsNarrow']],
    ['U13', 'src/domain/domain.mjs', [['(?<=[。；;！!？?\\n])/).some', '(?<=[。；;！!？?])/).some']], ['unit-signsNarrow']],
    ['U14', 'src/domain/domain.mjs', [['(?<=[。；;！!？?\\n])/).some', '(?<=[。；！!？?\\n])/).some']], ['unit-signsNarrow']],
    ['U15', 'src/domain/domain.mjs', [["!(m[0] === '號' && (s[m.index - 1]", '!((s[m.index - 1]']], ['unit-signsNarrow']],
    ['U16', 'src/domain/domain.mjs', [['    let ms = [...s.matchAll(SIGN_ALL)]\n    if (!ms.length) {\n        return false\n    }\n', '    let ms = [...s.matchAll(SIGN_ALL)]\n']], ['unit-signsNarrow']],
    //── 搜尋樣式取自檔或無位置樣式(Y 系列; verifyCmdScan.mjs 之 patFileOf 與 stripSearchPatterns; Gitea #198 之另見 2)──
    ['Y01', 'src/domain/verifyCmdScan.mjs', [['            if (pf) {\n                removed = true', '            if (false) {\n                removed = true']], ['unit-cmdScan']],
    ['Y02', 'src/domain/verifyCmdScan.mjs', [['                skipNext = pf === 2\n', '                skipNext = false\n']], ['unit-cmdScan']],
    ['Y03', 'src/domain/verifyCmdScan.mjs', [["        return fam === 'rg' ? 3 : 0", '        return 3']], ['unit-cmdScan']],
    ['Y04', 'src/domain/verifyCmdScan.mjs', [["    if (t === '--file') {\n        return 2\n    }\n", '']], ['unit-cmdScan']],
    ['Y05', 'src/domain/verifyCmdScan.mjs', [["    if (t.startsWith('--file=')) {\n        return 1\n    }\n", '']], ['unit-cmdScan']],
    ['Y06', 'src/domain/verifyCmdScan.mjs', [["    if (/^-[A-Za-z0-9]/.test(t)) {\n        for (let j = 1; j < t.length; j++) {\n            if (LR_GNU[fam].val.includes(t[j])) {\n                return t[j] === 'f'", "    if (/^-[A-Za-z0-9]+$/.test(t)) {\n        for (let j = 1; j < t.length; j++) {\n            if (LR_GNU[fam].val.includes(t[j])) {\n                return t[j] === 'f'"]], ['unit-cmdScan']],
    ['Y07', 'src/domain/verifyCmdScan.mjs', [["return t[j] === 'f' ? (j === t.length - 1 ? 2 : 1) : 0", "return t[j] === 'f' ? 2 : 0"]], ['unit-cmdScan']],
    ['Y08', 'src/domain/verifyCmdScan.mjs', [["return t[j] === 'f' ? (j === t.length - 1 ? 2 : 1) : 0", "return t[j] === 'f' ? 1 : 0"]], ['unit-cmdScan']],
    ['Y09', 'src/domain/verifyCmdScan.mjs', [["if (LR_GNU[fam].val.includes(t[j])) {\n                return t[j] === 'f'", "if ((fam === 'grep' ? 'ABCDdem' : LR_GNU.rg.val).includes(t[j])) {\n                return t[j] === 'f'"]], ['unit-cmdScan']],
    ['Y10', 'src/domain/verifyCmdScan.mjs', [["if (LR_GNU[fam].val.includes(t[j])) {\n                return t[j] === 'f'", "if ((fam === 'rg' ? 'ABCEMTdegjmrt' : LR_GNU.grep.val).includes(t[j])) {\n                return t[j] === 'f'"]], ['unit-cmdScan']],
    ['Y11', 'src/domain/verifyCmdScan.mjs', [["/(?:^|[\\\\/])rg(?:\\.exe)?$/i.test(head) ? 'rg'", "/(?:^|[\\\\/])rg$/i.test(head) ? 'rg'"]], ['unit-cmdScan']],
    ['Y12', 'src/domain/verifyCmdScan.mjs', [["(/grep(?:\\.exe)?$/i.test(head) ? 'grep' : null)", "(/grep$/i.test(head) ? 'grep' : null)"]], ['unit-cmdScan']],
    ['Y13', 'src/domain/verifyCmdScan.mjs', [['                else if (/^\\/G:/i.test(t)) {', '                else if (false) {']], ['unit-cmdScan']],
    ['Y14', 'src/domain/verifyCmdScan.mjs', [['                else if (/^\\/G:/i.test(t)) {', '                else if (/^\\/G:/.test(t)) {']], ['unit-cmdScan']],
    ['Y15', 'src/domain/verifyCmdScan.mjs', [['            if (pf) {\n                removed = true\n', '            if (pf) {\n']], ['unit-cmdScan']],
    ['Y16', 'src/domain/verifyCmdScan.mjs', [["    if (t === '--files') {\n        return fam === 'rg' ? 3 : 0\n    }\n", '']], ['unit-cmdScan']],
    ['Y17', 'src/domain/verifyCmdScan.mjs', [["k < toks.length && toks[k] !== '--'; k++) {", 'k < toks.length; k++) {']], ['unit-cmdScan']],
    ['Y18', 'src/domain/verifyCmdScan.mjs', [['                        later = true\n                        break', '                        later = false\n                        break']], ['unit-cmdScan']],
    ['Y19', 'src/domain/verifyCmdScan.mjs', [['|| (isFindstr && /^\\/[CG]:/i.test(toks[k])))) {', ')) {']], ['unit-cmdScan']],
    ['Y20', 'src/domain/verifyCmdScan.mjs', [['(patFileOf(m0[0], toks[k]) || eOf(m0[0], toks[k]) ||', '(eOf(m0[0], toks[k]) ||']], ['unit-cmdScan']],
    //── 近期版之超額之取值(J 系列; domain.mjs 之 recentDiagOf / recentExcessOf; contentOf 與 avgOf 與「有內容」共用; Gitea #198 之另見 1)──
    ['J01', 'src/domain/domain.mjs', [['    return s ? s.excess : null\n}', '    return s ? s.excess : 0\n}']], ['unit-searchMapRecent']],
    ['J02', 'src/domain/domain.mjs', [['            let r0 = recentExcessOf(m)\n            return `${mean(', "            let r0 = m.ext && m.ext.nullRecentAct && m.ext.nullRecentAct.side ? m.ext.nullRecentAct.side.excess : null\n            return `${mean("]], ['unit-searchMapRecent']],
    ['J03', 'src/domain/domain.mjs', [['    let r0 = recentExcessOf(m)\n    let useRecent', "    let r0 = m.ext && m.ext.nullRecentAct && m.ext.nullRecentAct.side ? m.ext.nullRecentAct.side.excess : null\n    let useRecent"]], ['unit-searchMapRecent']],
    ['J04', 'src/domain/domain.mjs', [['let recentExcessOf = (m) => {\n    let s = recentDiagOf(m)', 'let recentExcessOf = (m) => {\n    let s = recentSideOf(m)']], ['unit-searchMapRecent']],
    ['J05', 'src/domain/diagRead.mjs', [["let e = m && m.ext && typeof m.ext === 'object' ? m.ext[RECENT_DIAG] : null\n    let s = e && typeof e === 'object' && !e.error ? e.side : null\n    return s && typeof s === 'object' && Number.isFinite(s.excess)", "let e = m && m.ext && typeof m.ext === 'object' ? m.ext[RECENT_DIAG] : null\n    let s = e && typeof e === 'object' ? e.side : null\n    return s && typeof s === 'object' && Number.isFinite(s.excess)"]], ['unit-searchMapRecent', 'unit-recentDiag']], //移至 diagRead.mjs(錨點隨之)
    //── 迴圈專用之環境變數(Z 系列; verify.mjs 之 forbiddenPats; 規則 R-RUN-11 之清除角色變數)──
    ['Z01', 'src/domain/verify.mjs', [['[/ARSI_HARNESS|ARSI_AGENT_ROLE/, ', '[/ARSI_HARNESS/, ']], ['unit-cmdScan']],
    ['Z02', 'src/domain/verify.mjs', [['[/ARSI_HARNESS|ARSI_AGENT_ROLE/, ', '[/ARSI_AGENT_ROLE/, ']], ['unit-cmdScan']],
    ['Z03', 'src/domain/verify.mjs', [["[/ARSI_HARNESS|ARSI_AGENT_ROLE/, '迴圈專用之環境變數']", "[/ARSI_HARNESS|ARSI_AGENT_ROLE/, '迴圈專用之環境變數(角色)']"]], ['unit-cmdScan']],
    ['Z04', 'src/domain/verify.mjs', [['[/ARSI_HARNESS|ARSI_AGENT_ROLE/, ', '[/ARSI_HARNESS|ARSI_AGENT/, ']], ['unit-cmdScan']],
    //── 排序鍵(SK 系列; 規則 R-REC-40; domain.mjs 之 neutralDeltaOf / rankKeyOf 與各用鍵處、fakeRound.mjs 之補位核對)──
    //  SK01 ~ SK08 鍵之定義之各分支; SK09 ~ SK10 補位之底; SK11 ~ SK14 參考節點; SK15 ~ SK21 看板(SK21 為等價: 臂之最佳因鍵而變者必使節點一覽之次序亦變); SK22 ~ SK26、SK28 搜尋地圖; SK27 假輪次
    ['SK01', 'src/domain/diagRead.mjs', [['!Array.isArray(e) && !e.error && Number.isFinite(e.delta) ? e.delta : null', '!Array.isArray(e) && Number.isFinite(e.delta) ? e.delta : null']], ['unit-rankKey']],
    ['SK02', 'src/domain/diagRead.mjs', [['&& !e.error && Number.isFinite(e.delta) ? e.delta : null', "&& !e.error && typeof e.delta === 'number' ? e.delta : null"]], ['unit-rankKey']],
    ['SK03', 'src/domain/domain.mjs', [['for (let x of Array.isArray(raw.replays) ? raw.replays : []) {', 'for (let x of []) {']], ['unit-rankKey']],
    ['SK04', 'src/domain/domain.mjs', [['let vs = [d0 === null ? S : S - d0]', 'let vs = [S]']], ['unit-rankKey']],
    ['SK05', 'src/domain/domain.mjs', [['let d = dx === null ? d0 : dx', 'let d = d0']], ['unit-rankKey']],
    ['SK06', 'src/domain/domain.mjs', [['vs.push(d === null ? x.S : x.S - d)', 'vs.push(x.S)']], ['unit-rankKey']],
    ['SK07', 'src/domain/domain.mjs', [['if (x && Number.isFinite(x.S)) {\n            let dx', "if (x && typeof x.S === 'number') {\n            let dx"]], ['unit-rankKey']],
    ['SK08', 'src/domain/domain.mjs', [['let dx = d0 === null ? null : neutralDeltaOf(x)', 'let dx = neutralDeltaOf(x)']], ['unit-rankKey']],
    ['SK09', 'src/domain/domain.mjs', [['.sort((a, b) => rankKeyOf(b) - rankKeyOf(a) || (a.id < b.id ? -1 : 1))\n        if (!cands.length) {', '.sort((a, b) => b.score.S - a.score.S || (a.id < b.id ? -1 : 1))\n        if (!cands.length) {']], ['unit-rankKey']],
    ['SK10', 'src/domain/domain.mjs', [['rankKeyOf(b) - rankKeyOf(a) || (a.id < b.id ? -1 : 1))\n        if (!cands.length) {', 'rankKeyOf(b) - rankKeyOf(a))\n        if (!cands.length) {']], ['unit-rankKey']],
    ['SK11', 'src/domain/domain.mjs', [['(kvOf(b) - kvOf(a))).slice(0, refCounts.refTopNodes)', '(b.score.S - a.score.S)).slice(0, refCounts.refTopNodes)']], ['unit-rankKey']],
    ['SK12', 'src/domain/domain.mjs', [['let refByKey = topK.some((n, i) => n !== topS[i])', 'let refByKey = false']], ['unit-rankKey']],
    ['SK13', 'src/domain/domain.mjs', [['let refByKey = topK.some((n, i) => n !== topS[i])', 'let refByKey = true']], ['unit-rankKey']],
    ['SK14', 'src/domain/domain.mjs', [["',以中性執行之 S 計'", "''"]], ['unit-rankKey']],
    ['SK15', 'src/domain/domain.mjs', [['let sorted = byKey ? sortedK : sortedS', 'let sorted = sortedS']], ['unit-rankKey']],
    ['SK16', 'src/domain/domain.mjs', [['let byKey = sortedK.some((n, i) => n !== sortedS[i])', 'let byKey = true']], ['unit-rankKey']],
    ['SK17', 'src/domain/domain.mjs', [['let keyNoteOf = (n) => (byKey && n.score', 'let keyNoteOf = (n) => (n.score']], ['unit-rankKey']],
    ['SK18', 'src/domain/domain.mjs', [['Math.round(rankKeyOf(n) * 100) !== Math.round(n.score.S * 100)', 'rankKeyOf(n) !== n.score.S']], ['unit-rankKey']],
    ['SK19', 'src/domain/domain.mjs', [['let kbHit = !!kb && ss.length > 0 && kb.score.S !== Math.max(...ss)', 'let kbHit = false']], ['unit-rankKey']],
    ['SK20', 'src/domain/domain.mjs', [['kvOf(n) > kvOf(b) ? n : b', 'kvOf(n) < kvOf(b) ? n : b']], ['unit-rankKey']],
    ['SK21', 'src/domain/domain.mjs', [['if (byKey || armHit) {', 'if (byKey) {']], ['unit-rankKey'], 'equiv'],
    ['SK22', 'src/domain/domain.mjs', [['let best = (xs) => xs.filter((n) => sOf(n) !== null).sort((a, b) => kvOf(b) - kvOf(a))[0] || null', 'let best = (xs) => xs.filter((n) => sOf(n) !== null).sort((a, b) => sOf(b) - sOf(a))[0] || null']], ['unit-rankKey']],
    ['SK23', 'src/domain/domain.mjs', [['let hit = !!n && n !== nS', 'let hit = false']], ['unit-rankKey']],
    ['SK24', 'src/domain/domain.mjs', [['        if (keyHits) {', '        if (false) {']], ['unit-rankKey']],
    ['SK25', 'src/domain/domain.mjs', [["keyHitOf(top, tops.bestS()) ? keyMark(top) : ''", "''"]], ['unit-rankKey']],
    ['SK26', 'src/domain/domain.mjs', [["kHit ? '排序鍵最高' : 'S 最高'", "'S 最高'"]], ['unit-rankKey']],
    ['SK27', 'src/tools/fakeRound.mjs', [['.sort((a, b) => rankKeyOf(b) - rankKeyOf(a) || (a.id < b.id ? -1 : 1))[0] || null', '.sort((a, b) => b.score.S - a.score.S)[0] || null']], ['unit-fakeRound']],
    ['SK28', 'src/domain/domain.mjs', [['let keyMark = (n) => `〔依排序鍵 ${f1(kvOf(n))}〕`', "let keyMark = (n) => ''"]], ['unit-rankKey']],
    ['SK29', 'src/domain/domain.mjs', [['return vs.every((v) => v === vs[0]) ? vs[0] : vs.reduce(', 'return vs.reduce(']], ['unit-rankKey']], //各抽全相同時取該值本身(複審所見;不留和除以抽數之 1 ULP 尾差)
    //── 輪末之附算一併處理待補算(BL 系列; 規則 R-REC-41; domain.mjs 之 fill / afterRound、fillPlan.mjs、texts.mjs)──
    ['BL01', 'src/domain/domain.mjs', [['if (Number.isFinite(backlogSec) && backlogSec > 0 && Array.isArray(targets)) {', 'if (false) {']], ['unit-fillBacklog']],
    ['BL02', 'src/domain/domain.mjs', [['.filter((id) => !inRetry.has(id)))', ')']], ['unit-fillBacklog']],
    ['BL03', 'src/domain/domain.mjs', [['let order = nodes.map((n) => n.id).filter((id) => blIds.has(id))', 'let order = [...blIds].sort()']], ['unit-fillBacklog']],
    ['BL04', 'src/domain/domain.mjs', [['let capped0 = () => next >= nMain && clockOf() - tCap0 >= backlogSec * 1000', 'let capped0 = () => false']], ['unit-fillBacklog']],
    ['BL05', 'src/domain/domain.mjs', [["let clockOf = typeof inject.clock === 'function' ? inject.clock : () => Date.now()", 'let clockOf = () => Date.now()']], ['unit-fillBacklog']],
    ['BL06', 'src/domain/domain.mjs', [['let blDone = new Set(tasks.slice(nMain, Math.max(nMain, Math.min(next, tasks.length))).map((x) => x.nodeId))', 'let blDone = new Set()']], ['unit-fillBacklog']],
    ['BL07', 'src/domain/domain.mjs', [['...(blTasks.length || nSkipBl ? { backlogRun:', '...(false ? { backlogRun:']], ['unit-fillBacklog']],
    ['BL08', 'src/domain/domain.mjs', [['backlogSec: fillBacklogSecOf(st.rsi), ', '']], ['unit-fillBacklog']],
    ['BL09', 'src/domain/fillPlan.mjs', [['iseint(v) && Number(v) >= 0 ? Number(v) : FILL_BACKLOG_SEC', 'iseint(v) ? Number(v) : FILL_BACKLOG_SEC']], ['unit-fillBacklog']],
    ['BL10', 'src/domain/fillPlan.mjs', [['let FILL_BACKLOG_SEC = 1800', 'let FILL_BACKLOG_SEC = 0']], ['unit-fillBacklog']],
    ['BL11', 'src/domain/fillPlan.mjs', [["    if (br && typeof br === 'object') {", '    if (false) {']], ['unit-fillBacklog']],
    ['BL12', 'src/domain/texts.mjs', [['let backlogOn = fillBacklogSecOf(st.rsi) > 0 && autoFillOn', 'let backlogOn = fillBacklogSecOf(st.rsi) > 0']], ['unit-fillBacklog']],
    ['BL13', 'src/domain/texts.mjs', [['(backlogOn ? FILL_BACKLOG_ON : FILL_BACKLOG_OFF)', '(FILL_BACKLOG_OFF)']], ['unit-fillBacklog', 'unit-dreamOnly']],
    ['BL14', 'src/domain/domain.mjs', [['if (next >= tasks.length || capped0()) {', 'if (next >= tasks.length) {']], ['unit-fillBacklog']],
    ['BL15', 'src/domain/domain.mjs', [['while (next < tasks.length && !capped0()) {', 'while (next < tasks.length) {']], ['unit-fillBacklog']],
    ['BL16', 'src/domain/domain.mjs', [['let tasks = blTasks.length ? [...plan.tasks, ...blTasks] : plan.tasks', 'let tasks = plan.tasks']], ['unit-fillBacklog']],
    //不重試之失敗之紀錄(R-REC-41 之補充): 略過之判定、記入、移除、只限輪末之一併處理、狀態檔之比較與寫法、摘要
    ['BL17', 'src/domain/domain.mjs', [['if (blRec.has(tk.nodeId) && blRec.get(tk.nodeId) === fillSigOf(tk)) {', 'if (false) {']], ['unit-fillBacklog']],
    ['BL18', 'src/domain/domain.mjs', [['if (blRec.has(tk.nodeId) && blRec.get(tk.nodeId) === fillSigOf(tk)) {', 'if (blRec.has(tk.nodeId)) {']], ['unit-fillBacklog']],
    ['BL19', 'src/domain/domain.mjs', [['for (let x of resB.filter((r) => FILL_NO_RETRY_KINDS.includes(r.kind))) {', 'for (let x of []) {']], ['unit-fillBacklog']], //錨點隨同一輪兩次之結果之合併(R-REC-51; results → resB)而改; 語意不變
    ['BL20', 'src/domain/domain.mjs', [["sig: fillSigOf(tk, { postfit: x.postfit === 'failed', ext: x.ext.failed, member: x.member === 'failed' })", 'sig: fillSigOf(tk)']], ['unit-fillBacklog']], //錨點隨成員穩健性(R-REC-51)之項目併入而改; 語意不變
    ['BL21', 'src/domain/domain.mjs', [['                    if (!still.has(id)) {', '                    if (false) {']], ['unit-fillBacklog']],
    ['BL22', 'src/domain/domain.mjs', [['let tasks = blTasks.length ? [...plan.tasks, ...blTasks] : plan.tasks', 'let tasks = [...plan.tasks.filter((t) => !fsr.blocked.some((b) => b.id === t.nodeId && b.sig === fillSigOf(t))), ...blTasks]']], ['unit-fillBacklog']],
    ['BL23', 'src/domain/domain.mjs', [['retryInfo, blockedInfo])', 'retryInfo, stOld.blocked === undefined ? [] : stOld.blocked])']], ['unit-fillBacklog']],
    ['BL24', 'src/domain/domain.mjs', [['...(blockedInfo.length ? { blocked: blockedInfo } : {})', 'blocked: blockedInfo']], ['unit-fillBacklog']],
    ['BL25', 'src/domain/domain.mjs', [['blocked: blockedOf(o.blocked), note: null', 'blocked: [], note: null']], ['unit-fillBacklog']],
    ['BL26', 'src/domain/domain.mjs', [['...(nSkipBl ? { skipped: nSkipBl } : {})', '']], ['unit-fillBacklog']],
    ['BL27', 'src/domain/fillPlan.mjs', [["(nSk || nFail ? '' : ';已補齊')", "';已補齊'"]], ['unit-fillBacklog']], //本輪(tad199b)隨「已補齊」之條件加 nFail 而錨點隨之
    ['BL28', 'src/domain/fillPlan.mjs', [["['pick', 'evaluator', 'diag', 'nulls'].map(", "['pick', 'evaluator', 'nulls'].map("]], ['unit-fillBacklog']],
    //── 迴圈之重放一併載入擴充診斷(RX 系列; 規則 R-REC-42; verify.mjs 之 replicaExtOf / replicaExtArgsOf / replayExtOf / boardMeanOf / extBoardMeansOf / makeVerify / notesOf、domain.mjs 之看板)──
    ['RX01', 'src/domain/verify.mjs', [["v.every((s) => typeof s === 'string' && s.length > 0 && !/[,\\s]/.test(s))", "v.every((s) => typeof s === 'string')"]], ['unit-replayExt']],
    ['RX02', 'src/domain/verify.mjs', [["let REPLICA_EXT = 'board'", "let REPLICA_EXT = 'none'"]], ['unit-replayExt']],
    ['RX03', 'src/domain/verify.mjs', [["    if (scope === 'all') {\n        return []\n    }", '    if (false) {\n        return []\n    }']], ['unit-replayExt']],
    ['RX04', 'src/domain/verify.mjs', [["let names = scope === 'board' ? [...extSurfaceOf(m).cells.map((c) => c.name),", "let names = scope === 'board' ? [...Object.keys((m && m.ext) || {}),"]], ['unit-replayExt']],
    ['RX05', 'src/domain/verify.mjs', [[".filter((nm) => nm !== 'nullRecentAct' && !/[,\\s]/.test(nm))", ".filter((nm) => nm !== 'nullRecentAct')"]], ['unit-replayExt']],
    ['RX06', 'src/domain/verify.mjs', [[".filter((nm) => nm !== 'nullRecentAct' && !/[,\\s]/.test(nm))", '.filter((nm) => !/[,\\s]/.test(nm))']], ['unit-replayExt']],
    ['RX07', 'src/domain/verify.mjs', [['if (delta !== null) {', 'if (false) {']], ['unit-replayExt']], //replayExtOf 改取 neutralDeltaOf(diagRead.mjs; Gitea #199 主控之裁定 1; 錨點隨之)
    ['RX08', 'src/domain/diagRead.mjs', [['!Array.isArray(e) && !e.error && Number.isFinite(e.delta)', '!Array.isArray(e) && Number.isFinite(e.delta)']], ['unit-replayExt']], //neutralDeltaOf 之 error 判定(重放之紀錄經 replayExtOf 取之)
    ['RX09', 'src/domain/verify.mjs', [['parts.some((p) => p.tpl !== parts[0].tpl)', 'false']], ['unit-replayExt']],
    ['RX10', 'src/domain/verify.mjs', [["let dec = Math.max(...parts.map((p) => (p.nums[i].split('.')[1] || '').length))", 'let dec = 1']], ['unit-replayExt']],
    ['RX11', 'src/domain/verify.mjs', [['return /^-0(\\.0*)?$/.test(s) ? s.slice(1) : s', 'return s']], ['unit-replayExt']],
    ['RX12', 'src/domain/verify.mjs', [["let rx = rxScope === 'none' ? null : replayExtOf(o.metrics)", 'let rx = replayExtOf(o.metrics)']], ['unit-replayExt']],
    ['RX13', 'src/domain/verify.mjs', [["&& extArgs.join(' ') !== extArgs0.join(' ')) {", '&& false) {']], ['unit-replayExt']],
    ['RX14', 'src/domain/verify.mjs', [['let rs = await replayOf(i, fpS, extArgs)', 'let rs = await replayOf(i, fpS, extArgs0)']], ['unit-replayExt']],
    ['RX15', 'src/domain/verify.mjs', [['${rp}${xmText} ——', '${rp} ——']], ['unit-replayExt']],
    ['RX16', 'src/domain/domain.mjs', [['/ ${mean([r0, ...rp.map((x) => x.recent)])}${xm ? `;${xm}` : \'\'}`', '/ ${mean([r0, ...rp.map((x) => x.recent)])}`']], ['unit-replayExt']],
    ['RX17', 'src/domain/domain.mjs', [["${anyXm ? ';擴充診斷之看板值之均' : ''}", '']], ['unit-replayExt']],
    ['RX18', 'src/domain/domain.mjs', [["${x.n < 1 + rp.length ? `(${x.n} 抽)` : ''}", '']], ['unit-replayExt']],
    ['RX19', 'src/domain/verify.mjs', [['out[c.name] = { board: c.value }', 'out[c.name] = { board: m.ext[c.name].board }']], ['unit-replayExt']],
    ['RX20', 'src/domain/verify.mjs', [['if (parts[0].nums.length === 0 || ', 'if (']], ['unit-replayExt']],
    ['RX21', 'src/domain/verify.mjs', [["let rp = Array.isArray(replays) ? replays.filter((x) => x && x.ext && typeof x.ext === 'object') : []", 'let rp = Array.isArray(replays) ? replays.filter(Boolean) : []']], ['unit-replayExt']],
    ['RX22', 'src/domain/domain.mjs', [['        if (anyXm) {', '        if (false) {']], ['unit-replayExt']],
    ['RX23', 'src/domain/verify.mjs', [["        if (v === null) {\n            v = boardMeanOf([boardPlainOf(", "        if (false) {\n            v = boardMeanOf([boardPlainOf("]], ['unit-replayExt']], //較早版本所存之重放之看板值不轉為同一寫法(既有節點之多抽均值消失)
    ['RX24', 'src/domain/verify.mjs', [["boardPlainOf(s.length > 32 && s.endsWith('...') ? s.slice(0, -3) : s)", "boardPlainOf(s)"]], ['unit-replayExt']], //新舊之紀錄併存時不去掉截短所補之 ...
    ['RX25', 'src/domain/verify.mjs', [["replace(/[|\\s]+/g, ' ').trim().slice(0, 32).trim()", "replace(/\\s+/g, ' ').trim().slice(0, 32).trim()"]], ['unit-replayExt']], //豎線不視同空白
    ['RX26', 'src/domain/verify.mjs', [["boardPlainOf(m.ext[c.name].board)", "storedPlainOf(c.value)"]], ['unit-replayExt']], //正本之值取自已截短者
    //── 近期活躍度版之診斷之「有值」之唯一判準(DR 系列; R-REC-38 ⑦; recentDiagOf 於 diagRead.mjs; 驗證之兩處與共同儲存區之一處共用; Gitea #199 之主控另加; 既有之 M06、M08、J05 之錨點隨函數移至 diagRead.mjs)──
    ['DR01', 'src/domain/diagRead.mjs', [['Number.isFinite(s.excess) ? s : null', "typeof s.excess === 'number' ? s : null"]], ['unit-recentDiag', 'unit-searchMapRecent']], //NaN / ±Infinity 之超額亦視為有值
    ['DR02', 'src/domain/verify.mjs', [["${recentDiagOf(m) ? `(正本 ${f1(recentDiagOf(m).excess)})` : ''}", "${m.ext && m.ext.nullRecentAct && m.ext.nullRecentAct.side && typeof m.ext.nullRecentAct.side.excess === 'number' ? `(正本 ${f1(m.ext.nullRecentAct.side.excess)})` : ''}"]], ['unit-recentDiag']], //節點文件之重放一列改回內嵌之舊判準
    ['DR03', 'src/domain/verify.mjs', [['let nr = recentDiagOf(o.metrics) //', 'let nr = o.metrics.ext && o.metrics.ext.nullRecentAct && o.metrics.ext.nullRecentAct.side //'], ['recent: nr ? nr.excess : null', "recent: nr && typeof nr.excess === 'number' ? nr.excess : null"]], ['unit-replayExt']], //重放之紀錄改回內嵌之舊判準
    ['DR04', 'src/domain/pickStore.mjs', [['let nr = recentDiagOf(m) || {} //', 'let nr = (m.ext && m.ext.nullRecentAct && m.ext.nullRecentAct.side) || {} //']], ['unit-recentDiag']], //共同儲存區改回內嵌之舊判準
    ['DR05', 'src/domain/pickStore.mjs', [['let nr = recentDiagOf(m) || {} //', 'let nr = (recentDiagOf(m) && Number.isFinite(recentDiagOf(m).p) ? recentDiagOf(m) : null) || {} //']], ['unit-recentDiag']], //共同儲存區另要求 p 為有限數值(只讀超額之處不要求 p)
    ['DR06', 'src/domain/verify.mjs', [['${recentDiagOf(m) ? `(正本', '${recentDiagOf(m) && Number.isFinite(recentDiagOf(m).p) ? `(正本']], ['unit-recentDiag', 'unit-replayExt']], //節點文件之重放一列另要求 p 為有限數值
    ['DR07', 'src/domain/verify.mjs', [['recent: nr ? nr.excess : null', 'recent: nr && Number.isFinite(nr.p) ? nr.excess : null']], ['unit-replayExt']], //重放之紀錄另要求 p 為有限數值
    //── 變異工具之編號唯一(UQ 系列; R-PKG-9; --check 另核編號唯一; Gitea #199 之主控另加; 錨點含換行以免與本表之列自身相符)──
    ['UQ01', 'test/tools/mutateIds.mjs', [['if (seen.has(id) && !dup.includes(id)) {', 'if (false) {']], ['unit-mutateIds']],
    ['UQ02', 'test/tools/mutateIds.mjs', [['if (seen.has(id) && !dup.includes(id)) {', 'if (seen.has(id)) {']], ['unit-mutateIds']], //三次出現者列兩次
    ['UQ03', 'test/tools/mutateBar.mjs', [['    let dup = dupIdsOf(M)\n    if (dup.length) {', '    let dup = []\n    if (dup.length) {']], ['unit-mutateIds']],
    ['UQ04', 'test/tools/mutateBar.mjs', [["${dup.join('、')}`)\n        process.exit(1)", "${dup.join('、')}`)\n        process.exit(0)"]], ['unit-mutateIds']],
    ['UQ05', 'test/tools/mutateBar.mjs', [["${dup.join('、')}`)\n        process.exit(1)", '`)\n        process.exit(1)']], ['unit-mutateIds']], //不列重複之編號
    ['UQ06', 'test/tools/mutateBar.mjs', [['    console.log(`編號唯一: ${M.length} 項`)\n}', '}']], ['unit-mutateIds']],
    ['UQ07', 'test/tools/mutateStart.mjs', [['    let dup = dupIdsOf(M)\n    if (dup.length) {', '    let dup = []\n    if (dup.length) {']], ['unit-mutateIds']],
    ['UQ08', 'test/tools/mutateStart.mjs', [["${dup.join('、')}`)\n        process.exit(1)", "${dup.join('、')}`)\n        process.exit(0)"]], ['unit-mutateIds']],
    ['UQ09', 'test/tools/mutateStart.mjs', [["${dup.join('、')}`)\n        process.exit(1)", '`)\n        process.exit(1)']], ['unit-mutateIds']],
    ['UQ10', 'test/tools/mutateStart.mjs', [['    console.log(`編號唯一: ${M.length} 項`)\n}', '}']], ['unit-mutateIds']],
    ['UQ11', 'test/tools/mutateBar.mjs', [['if (check) {\n    let dup', 'if (false) {\n    let dup']], ['unit-mutateIds']], //只在 --check 之外才核(此處改為從不核)
    //── --files(只跑錨點在所列檔之變異; R-PKG-9)──
    ['FL01', 'test/tools/mutateBar.mjs', [['.filter((x) => inFiles(x.m))\nemptyExit(sel)', '\nemptyExit(sel)']], ['unit-mutateIds']], //執行之選取不依 --files
    ['FL02', 'test/tools/mutateBar.mjs', [['let rows = M.filter(inFiles)\n    emptyExit(rows)', 'let rows = M\n    emptyExit(rows)']], ['unit-mutateIds']], //--list 不依 --files
    ['FL03', 'test/tools/mutateBar.mjs', [['if (onlyFiles !== null && rows.length === 0) {\n', 'if (false) {\n']], ['unit-mutateIds']], //篩後 0 項不拒(跑 0 項而離開碼 0)
    ['FL04', 'test/tools/mutateBar.mjs', [['if (none.length) {\n', 'if (false) {\n']], ['unit-mutateIds']], //所列之檔不存在不拒
    ['FL05', 'test/tools/mutateBar.mjs', [['if (n !== 1 || eq || !fl.length) {\n', 'if (!fl.length) {\n']], ['unit-mutateIds']], //重複給與等號寫法不拒
    ['FL06', 'test/tools/mutateBar.mjs', [["}\nprocess.exit(st('SURVIVED') + st('ANCHOR-ERROR') + st('UNDECIDABLE') > 0 ? 1 : 0)", '}\nprocess.exit(1)']], ['unit-mutateIds']], //跑完之離開碼不依結果(全合仍非 0)
    //── 本次取用之待補算中有失敗者不寫「已補齊」(BF 系列; R-REC-41 ⑧; Gitea #199 主控之裁定 2)──
    ['BF01', 'src/domain/fillPlan.mjs', [["(nSk || nFail ? '' : ';已補齊')", "(nSk ? '' : ';已補齊')"]], ['unit-fillBacklog']], //有失敗者仍寫「已補齊」
    ['BF02', 'src/domain/fillPlan.mjs', [["${nFail ? `;本次取用者中 **${nFail} 個失敗**(失敗者見「附算」與「附算之失敗而不重試」之列)` : ''}", '']], ['unit-fillBacklog']], //不註失敗之個數
    ['BF03', 'src/domain/fillPlan.mjs', [['let nFail = Number.isInteger(br.failed) && br.failed > 0 ? br.failed : 0', 'let nFail = br.failed || 0']], ['unit-fillBacklog']], //非正整數者亦採
    ['BF04', 'src/domain/domain.mjs', [['results.filter((x) => blDone.has(x.nodeId) && (x.postfit', 'results.filter((x) => (x.postfit']], ['unit-fillBacklog']], //本次之範圍內之成品之失敗亦計
    ['BF05', 'src/domain/domain.mjs', [["(x.postfit === 'failed' || (x.ext && x.ext.failed.length > 0))).length", '(x.ext && x.ext.failed.length > 0)).length']], ['unit-fillBacklog']], //不計求解窗後段之失敗
    ['BF06', 'src/domain/domain.mjs', [["(x.postfit === 'failed' || (x.ext && x.ext.failed.length > 0))).length", "x.postfit === 'failed').length"]], ['unit-fillBacklog']], //不計擴充診斷之失敗
    ['BF07', 'src/domain/domain.mjs', [['...(nFailBl ? { failed: nFailBl } : {})', 'failed: nFailBl']], ['unit-fillBacklog']], //無失敗者亦帶 failed(0)
    //── 重放另載入正本之 neutralExec(NX 系列; R-REC-42 ①; Gitea #199 主控之裁定 1)──
    ['NX01', 'src/domain/verify.mjs', [["...(neutralDeltaOf(m) !== null ? ['neutralExec'] : [])", '...[]']], ['unit-replayExt']], //board 不另加 neutralExec
    ['NX02', 'src/domain/verify.mjs', [["...(neutralDeltaOf(m) !== null ? ['neutralExec'] : [])", "...['neutralExec']"]], ['unit-replayExt']], //不論正本有無值皆加
    ['NX03', 'src/domain/verify.mjs', [['(Array.isArray(scope) ? scope : [])', "(Array.isArray(scope) ? [...scope, ...(neutralDeltaOf(m) !== null ? ['neutralExec'] : [])] : [])"]], ['unit-replayExt']], //名之陣列亦自動加
    ['NX04', 'src/domain/verify.mjs', [["let names = scope === 'board' ?", "let names = scope === 'board' || scope === 'none' ?"]], ['unit-replayExt']], //none 亦載入看板值之診斷與 neutralExec
    ['NX05', 'src/domain/verify.mjs', [['out.neutralExec = { ...(out.neutralExec || {}), delta }', 'out.neutralExec = { delta }']], ['unit-replayExt']], //紀錄之 neutralExec 丟掉看板值
    ['NX06', 'src/domain/verify.mjs', [["let ns = [...new Set(names.filter((nm) => nm !== 'nullRecentAct' && !/[,\\s]/.test(nm)))].sort()", "let ns = names.filter((nm) => nm !== 'nullRecentAct' && !/[,\\s]/.test(nm)).sort()"]], ['unit-replayExt']], //不去重(有看板值又有 delta 之 neutralExec 列兩次)
    //── 迴圈檢查之兩條機械提示(EH 系列; R-REC-43 單峰交付、R-REC-44 選集與他節點相同)──
    //  參考檔之定義(兩條共用之單一來源)與所計之列
    ['EH01', 'src/domain/verifyEvalHints.mjs', [["let REF_PICK = /^(?:control|base_pick|ref_.*)\\.mjs$/i", "let REF_PICK = /^(?:base_pick|ref_.*)\\.mjs$/i"]], ['unit-evalHints']], //不排除 control.mjs
    ['EH02', 'src/domain/verifyEvalHints.mjs', [["let REF_PICK = /^(?:control|base_pick|ref_.*)\\.mjs$/i", "let REF_PICK = /^(?:control|ref_.*)\\.mjs$/i"]], ['unit-evalHints']], //不排除 base_pick.mjs
    ['EH03', 'src/domain/verifyEvalHints.mjs', [["let REF_PICK = /^(?:control|base_pick|ref_.*)\\.mjs$/i", "let REF_PICK = /^(?:control|base_pick)\\.mjs$/i"]], ['unit-evalHints']], //不排除 ref_*.mjs
    ['EH04', 'src/domain/verifyEvalHints.mjs', [["let REF_PICK = /^(?:control|base_pick|ref_.*)\\.mjs$/i", "let REF_PICK = /^(?:control|base_pick|ref_.*)\\.mjs$/"]], ['unit-evalHints']], //分大小寫
    ['EH05', 'src/domain/verifyEvalHints.mjs', [["if (!j || j.ok !== true || j.mode !== 'full' ||", "if (!j || j.mode !== 'full' ||"]], ['unit-evalHints']], //計失敗之列
    ['EH06', 'src/domain/verifyEvalHints.mjs', [["j.mode !== 'full' || (j.period && j.period !== 'backtest') || (j.member", "(j.period && j.period !== 'backtest') || (j.member"]], ['unit-evalHints']], //計快速評估之列
    ['EH07', 'src/domain/verifyEvalHints.mjs', [["|| (j.period && j.period !== 'backtest') || (j.member !== undefined", "|| (j.member !== undefined"]], ['unit-evalHints']], //計其他期間之列
    ['EH08', 'src/domain/verifyEvalHints.mjs', [["(j.member !== undefined && j.member !== null) || typeof j.selHash", "typeof j.selHash"]], ['unit-evalHints']], //計帶成員抽樣之列
    ['EH09', 'src/domain/verifyEvalHints.mjs', [["typeof j.selHash !== 'string' || !j.selHash || isRefPick(j.pick)) {", "typeof j.selHash !== 'string' || isRefPick(j.pick)) {"]], ['unit-evalHints']], //計空之選集指紋
    ['EH10', 'src/domain/verifyEvalHints.mjs', [["typeof j.selHash !== 'string' || !j.selHash || isRefPick(j.pick)) {", "typeof j.selHash !== 'string' || !j.selHash) {"]], ['unit-evalHints']], //計參考檔之列
    ['EH11', 'src/domain/verifyEvalHints.mjs', [["S: typeof j.S === 'number' && Number.isFinite(j.S) ? j.S : null })", "S: j.S })"]], ['unit-evalHints']], //S 不檢數值
    //  單峰交付之四個條件、同一指紋多列之取法、中位
    ['EH12', 'src/domain/verifyEvalHints.mjs', [["Object.freeze({ peakMinSel: 6,", "Object.freeze({ peakMinSel: 5,"]], ['unit-evalHints']], //相異之指紋之下限 5
    ['EH13', 'src/domain/verifyEvalHints.mjs', [["bySel.size < EVAL_HINT.peakMinSel", "bySel.size <= EVAL_HINT.peakMinSel"]], ['unit-evalHints']], //恰 6 個不提示
    ['EH14', 'src/domain/verifyEvalHints.mjs', [["if (!(dS > 0) ||", "if (!(dS >= 0) ||"]], ['unit-evalHints']], //S 為 0 亦提示
    ['EH15', 'src/domain/verifyEvalHints.mjs', [["rest.some((v) => v > dS)", "rest.some((v) => v >= dS)"]], ['unit-evalHints']], //同分不算最高
    ['EH16', 'src/domain/verifyEvalHints.mjs', [["if (!(dS > 0) || rest.some((v) => v > dS)) {", "if (!(dS > 0)) {"]], ['unit-evalHints']], //不查是否最高
    ['EH17', 'src/domain/verifyEvalHints.mjs', [["if (!(med < dS * EVAL_HINT.peakRatio)) {", "if (!(med <= dS * EVAL_HINT.peakRatio)) {"]], ['unit-evalHints']], //中位恰為一半亦提示
    ['EH18', 'src/domain/verifyEvalHints.mjs', [["peakRatio: 0.5,", "peakRatio: 0.6,"]], ['unit-evalHints']], //倍數 0.6
    ['EH19', 'src/domain/verifyEvalHints.mjs', [["            bySel.set(r.selHash, r.S)", "            if (!bySel.has(r.selHash)) {\n                bySel.set(r.selHash, r.S)\n            }"]], ['unit-evalHints']], //同一指紋取第一列
    ['EH20', 'src/domain/verifyEvalHints.mjs', [["return k % 2 ? s[(k - 1) / 2] : (s[k / 2 - 1] + s[k / 2]) / 2", "return s[Math.floor((k - 1) / 2)]"]], ['unit-evalHints']], //偶數個取中間偏低之一數
    ['EH21', 'src/domain/verifyEvalHints.mjs', [["let med = medianOf(rest)", "let med = rest.reduce((a, b) => a + b, 0) / rest.length"]], ['unit-evalHints']], //以平均代中位
    //  選集與他節點相同: 不比之對象、句式、所列之檔、次序與上限
    ['EH22', 'src/domain/verifyEvalHints.mjs', [["let pairExcluded = (a, b) => (a.type", "let pairExcluded = (a, b) => false && (a.type"]], ['unit-evalHints']], //驗證類之指名不排除
    ['EH23', 'src/domain/verifyEvalHints.mjs', [["(a.type === 'verify' && (a.targets || []).includes(b.id)) || (b.type", "(b.type"]], ['unit-evalHints']], //只排除一個方向(對方為驗證類)
    ['EH24', 'src/domain/verifyEvalHints.mjs', [[" || (b.type === 'verify' && (b.targets || []).includes(a.id))", '']], ['unit-evalHints']], //只排除一個方向(本節點為驗證類)
    ['EH25', 'src/domain/verifyEvalHints.mjs', [["if (oid === self.id || pairExcluded(self, h.o)) {", "if (pairExcluded(self, h.o)) {"]], ['unit-evalHints']], //自身之列亦命中
    ['EH26', 'src/domain/verifyEvalHints.mjs', [["        if (mine.length === 0 && theirs.length > 0) {\n            continue\n        }\n", '']], ['unit-evalHints']], //本節點為真子集者亦列
    ['EH27', 'src/domain/verifyEvalHints.mjs', [["let pick = h.o.fingerprint === self.fingerprint && h.picks.includes('pick.mjs') ? 'pick.mjs' : h.picks[h.picks.length - 1]", "let pick = h.picks[h.picks.length - 1]"]], ['unit-evalHints']], //不以交付檔之列優先
    ['EH28', 'src/domain/verifyEvalHints.mjs', [["? 'pick.mjs' : h.picks[h.picks.length - 1]", "? 'pick.mjs' : h.picks[0]"]], ['unit-evalHints']], //取第一列
    ['EH29', 'src/domain/verifyEvalHints.mjs', [["${h.nPick > 1 ? `(另 ${h.nPick - 1} 個檔亦同)` : ''}", '']], ['unit-evalHints']], //不註多個檔
    ['EH30', 'src/domain/verifyEvalHints.mjs', [["(Number(a.same) - Number(b.same))", "(Number(b.same) - Number(a.same))"]], ['unit-evalHints']], //臂組合相同者在前
    ['EH31', 'src/domain/verifyEvalHints.mjs', [["twinMaxList: 3 })", "twinMaxList: 2 })"]], ['unit-evalHints']], //列至 2 個
    ['EH32', 'src/domain/verifyEvalHints.mjs', [["more.slice(0, 10)", "more.slice(0, 11)"]], ['unit-evalHints']], //其餘之 id 列至 11 個
    //  讀各節點之工作夾: agent 結束之時刻、驗證類之辨識與其指名、未通過之節點、兩條之次序、看板用之內容
    ['EH33', 'src/domain/verifyEvalHints.mjs', [["d.agent && typeof d.agent.endedAt === 'string' ? d.agent.endedAt : null))", 'null))']], ['unit-evalHints']], //不限 agent 結束之前
    ['EH34', 'src/domain/verifyEvalHints.mjs', [["let type = d.task && d.task.type === 'verify' ? 'verify' : 'explore'", "let type = 'explore'"]], ['unit-evalHints']], //不辨識驗證類
    ['EH35', 'src/domain/verifyEvalHints.mjs', [["...(d.spec && d.spec.base ? [d.spec.base] : []), ...namedOf", '...namedOf']], ['unit-evalHints']], //起點不算指名
    ['EH36', 'src/domain/verifyEvalHints.mjs', [[", ...namedOf(d.task && d.task.direction)] : []", '] : []']], ['unit-evalHints']], //方向內之節點不算指名
    ['EH37', 'src/domain/verify.mjs', [["        if (hit.length === 1 && !out.includes(hit[0])) {\n            out.push(hit[0])", "        if (hit.length >= 1 && !out.includes(hit[0])) {\n            out.push(hit[0])"]], ['unit-evalHints']], //前綴對應多個亦算指名(方向內指名之節點之共用求法 dirNodeIdsOf; 兩條提示之 namedOf 經之)
    ['EH38', 'src/domain/verifyEvalHints.mjs', [["fingerprint: d.harness && d.harness.ok === true && typeof d.harness.fingerprint", "fingerprint: d.harness && typeof d.harness.fingerprint"]], ['unit-evalHints']], //未通過之節點亦提示
    ['EH39', 'src/domain/verifyEvalHints.mjs', [["[peakHintOf(o.rows, o.fingerprint), twinHintOf(o, ix)]", "[twinHintOf(o, ix), peakHintOf(o.rows, o.fingerprint)]"]], ['unit-evalHints']], //兩條之次序
    ['EH40', 'src/domain/verifyEvalHints.mjs', [["return t.endsWith(HINT_TAIL) ? t.slice(0, t.length - HINT_TAIL.length) : t", 'return t']], ['unit-evalHints']], //看板之一段留「不否決」之註
    ['EH41', 'src/domain/verifyEvalHints.mjs', [["let isEvalHint = (s) => String(s).startsWith(PEAK_HEAD) || String(s).startsWith(TWIN_HEAD)", "let isEvalHint = (s) => String(s).startsWith(PEAK_HEAD)"]], ['unit-evalHints']], //舊之「選集與他節點相同」不被認出(重產時重複)
    //  領域之接線(各呼叫點)與看板、唯讀之對照
    ['EH42', 'src/domain/domain.mjs', [["        try {\n            refreshEvalHints(nodeIds)\n", "        try {\n            void 0\n"]], ['unit-evalHints']], //派做夢之前不重產
    ['EH43', 'src/domain/domain.mjs', [['refreshEvalHints([...nodeIds, ...pending])', 'void 0']], ['unit-evalHints']], //處置之後不重產
    ['EH44', 'src/domain/domain.mjs', [['refreshEvalHints([...nodeIds, ...pending])', 'refreshEvalHints(pending)']], ['unit-evalHints']], //處置之後只重產重做者
    ['EH45', 'src/domain/domain.mjs', [['            refreshEvalHints(rows.map((r) => r.id))\n', '']], ['unit-evalHints']], //reverify 之後不重產
    ['EH46', 'src/domain/domain.mjs', [['let next = [...old.filter((s) => !isScan(s) && !isEvalHint(s)), ...tr.issues, ...hs]', 'let next = [...old.filter((s) => !isScan(s) && !isEvalHint(s)), ...tr.issues]']], ['unit-evalHints']], //重掃不補提示(節點文件)
    ['EH47', 'src/domain/domain.mjs', [['let next = [...old.filter((s) => !isScan(s) && !isEvalHint(s)), ...tr.issues, ...hs]', 'let next = [...old.filter((s) => !isScan(s)), ...tr.issues, ...hs]']], ['unit-evalHints']], //重掃不移除舊之提示
    ['EH48', 'src/domain/domain.mjs', [['...tr.issues, ...(hm ? hs : (x.raw.issues || []).filter(isEvalHint))]', '...tr.issues]']], ['unit-evalHints']], //重掃不補提示(樹)
    ['EH49', 'src/domain/domain.mjs', [['x.raw.issues = withHints(x.raw.issues, hm.get(id))', 'void 0']], ['unit-evalHints']], //輪末之重產不更新樹
    ['EH50', 'src/domain/domain.mjs', [['let withHints = (issues, hs) => [...(issues || []).filter((s) => !isEvalHint(s)), ...(hs || [])]', 'let withHints = (issues, hs) => [...(issues || []), ...(hs || [])]']], ['unit-evalHints']], //不移除舊之提示(重複)
    ['EH51', 'src/domain/domain.mjs', [["${hintOf(n, PEAK_HEAD) ? ' 單峰交付' : ''}", '']], ['unit-evalHints']], //看板之 S 一欄不標
    ['EH52', 'src/domain/domain.mjs', [["${hintOf(n, TWIN_HEAD) ? ' 選集與他節點相同' : ''}", '']], ['unit-evalHints']], //看板之臂一欄不標
    ['EH53', 'src/domain/domain.mjs', [['        if (peakRows.length) {', '        if (false) {']], ['unit-evalHints']], //看板之表前不列單峰交付之一段
    ['EH54', 'src/domain/domain.mjs', [['        if (twinRows.length) {', '        if (false) {']], ['unit-evalHints']], //看板之表前不列選集與他節點相同之一段
    ['EH55', 'src/domain/domain.mjs', [['            if (!docChanged && !treeChanged) {\n                continue\n            }\n            if (docChanged) {\n', '            if (true) {\n'], ['            if (treeChanged) {\n                rsi.store.updateNode', '            if (true) {\n                rsi.store.updateNode']], ['unit-evalHints']], //無變動者亦重寫(文件與樹)
    ['EH56', 'src/tools/scanCheck.mjs', [['let now = [...tr.issues, ...(hints.get(d.nodeId) || [])]', 'let now = [...tr.issues]']], ['unit-evalHints']], //唯讀之對照不含提示
    ['EH57', 'src/tools/scanCheck.mjs', [['.filter((s) => isScan(s) || isEvalHint(s))', '.filter(isScan)']], ['unit-evalHints']], //唯讀之對照不讀節點文件內之提示
    //  兩方皆為驗證類而臂組合相同者不列(主控之裁定)
    ['EH58', 'src/domain/verifyEvalHints.mjs', [["        if (self.type === 'verify' && h.o.type === 'verify' && mine.length === 0 && theirs.length === 0) {\n            continue\n        }\n", '']], ['unit-evalHints']], //兩方皆驗證類而同臂者亦列
    ['EH59', 'src/domain/verifyEvalHints.mjs', [["if (self.type === 'verify' && h.o.type === 'verify' && mine.length === 0", "if (self.type === 'verify' && mine.length === 0"]], ['unit-evalHints']], //只看本節點之類型
    ['EH60', 'src/domain/verifyEvalHints.mjs', [["if (self.type === 'verify' && h.o.type === 'verify' && mine.length === 0", "if (h.o.type === 'verify' && mine.length === 0"]], ['unit-evalHints']], //只看對方之類型
    ['EH61', 'src/domain/verifyEvalHints.mjs', [["h.o.type === 'verify' && mine.length === 0 && theirs.length === 0) {", "h.o.type === 'verify') {"]], ['unit-evalHints']], //兩方皆驗證類者不論臂組合皆不列
    //  提示之字串與看板之文字不列門檻之值
    ['EH62', 'src/domain/verifyEvalHints.mjs', [['(遠低於交付版)⇒', '(不到交付版之 S 之 ${EVAL_HINT.peakRatio} 倍)⇒']], ['unit-evalHints']], //提示之字串列出倍數
    ['EH63', 'src/domain/domain.mjs', [['交付版之 S 為多次完整評估中之孤立高點(只提示、不否決;', '交付版之 S 為多次完整評估中之孤立高點(完整評估之相異選集 ≥ 6 個;只提示、不否決;']], ['unit-evalHints']], //看板之段落列出個數之門檻
    //  判定拋錯時之各呼叫點(只記錄、主流程照常)與重掃之保留
    ['EH64', 'src/domain/domain.mjs', [['        try {\n            refreshEvalHints(rows.map((r) => r.id))\n        }\n        catch (err) {', '        {\n            refreshEvalHints(rows.map((r) => r.id))\n        }\n        if (false) {']], ['unit-evalHints']], //reverify 之後之失敗中斷主流程
    ['EH65', 'src/domain/domain.mjs', [['        try {\n            hm = evalHintsAll(records.listNodeDocs(), st.records.workDir)\n        }\n        catch (err) {', '        {\n            hm = evalHintsAll(records.listNodeDocs(), st.records.workDir)\n        }\n        if (false) {']], ['unit-evalHints']], //重掃之失敗中斷重掃
    ['EH66', 'src/domain/domain.mjs', [['let hs = hm ? (hm.get(d.nodeId) || []) : old.filter(isEvalHint)', 'let hs = hm ? (hm.get(d.nodeId) || []) : []']], ['unit-evalHints']], //重掃失敗時丟掉既有之提示(節點文件)
    ['EH67', 'src/domain/domain.mjs', [['...(hm ? hs : (x.raw.issues || []).filter(isEvalHint))]', '...(hm ? hs : [])]']], ['unit-evalHints']], //重掃失敗時丟掉既有之提示(樹)
    ['EH68', 'src/domain/domain.mjs', [['        try {\n            refreshEvalHints(nodeIds)\n        }\n        catch (err) {', '        {\n            refreshEvalHints(nodeIds)\n        }\n        if (false) {']], ['unit-evalHints']], //派做夢之前之失敗中斷輪末鉤子
    ['EH69', 'src/domain/domain.mjs', [['        try {\n            refreshEvalHints([...nodeIds, ...pending])\n        }\n        catch (err) {', '        {\n            refreshEvalHints([...nodeIds, ...pending])\n        }\n        if (false) {']], ['unit-evalHints']], //處置之後之失敗中斷輪末鉤子
    ['EH70', 'src/domain/domain.mjs', [["let evalHintsAll = typeof inject.evalHints === 'function' ? inject.evalHints : evalHintsOfDocs", 'let evalHintsAll = evalHintsOfDocs']], ['unit-evalHints']], //不採注入之判定
    //── 節點之禁區涵蓋迴圈驗證之全部原始碼(VZ 系列; 規則 R-BT-10; Gitea #200 之主控另加 2、4): 禁區字樣之 verify 起首之涵蓋、任務書之檔名樣式與之一致 ──
    ['VZ01', 'src/domain/verify.mjs', [["(?:backtest|verify|libStats)|tools", "(?:backtest|verify\\.mjs|libStats)|tools"]], ['unit-verifyZone']], //禁區只涵蓋 verify.mjs 單檔(verifyCmdScan.mjs、verifyEvalHints.mjs 不涵蓋; 錨點隨 R-BT-10 ④ 併入庫況體檢之程式而更新, 語意不變)
    ['VZ02', 'src/domain/verify.mjs', [["(?:backtest|verify|libStats)|tools", "(?:backtest|libStats)|tools"]], ['unit-verifyZone']], //禁區不含 verify 起首者
    ['VZ03', 'src/domain/verify.mjs', [["(?:backtest|verify|libStats)|tools", "(?:verify|libStats)|tools"]], ['unit-verifyZone']], //禁區不含 backtest 起首者
    ['VZ04', 'src/domain/texts.mjs', [["codeRel + '/verify*.mjs`", "codeRel + '/verify.mjs`"]], ['unit-verifyZone']], //任務書只寫 verify.mjs 單檔(與禁區字樣不一致)
    ['VZ05', 'src/domain/texts.mjs', [["'/backtest*.mjs`、`' + codeRel", "'/backtest.mjs`、`' + codeRel"]], ['unit-verifyZone']], //任務書之 backtest 樣式改為單檔
    ['VZ06', 'src/domain/texts.mjs', [["codeRel + '/verify*.mjs` —— 評估時", "codeRel + '/verify*.mjs`、`' + codeRel + '/cmdScan.mjs` —— 評估時"]], ['unit-verifyZone']], //任務書另列禁區字樣未涵蓋之檔名
    ['VZ07', 'src/domain/agentEntries.mjs', [["exposure: { label: 'tools/exposure.mjs 之放行', writes: (args) => args.length > 0 },", "exposure: { label: 'tools/exposure.mjs 之放行', writes: () => false },"]], ['unit-verifyZone']], //節點執行放行之工具不列「執行迴圈之寫檔入口」(排程第 591 項之主控另加; 側別曝險之判定之檔在禁區內、放行之工具之執行亦列)
    //── 可讀之他節點工作夾(AW 系列; 規則 R-BT-9; Gitea #200 之主控另加 5): 迴圈驗證、重掃與 scanCheck 共用 verify.mjs 之三函數 ──
    ['AW01', 'src/domain/verify.mjs', [[', ...dirNodeIdsOf(d.task && d.task.direction, ids)]', ']']], ['unit-scanAllowWork']], //可讀之列不含方向指名之節點
    ['AW02', 'src/domain/verify.mjs', [['...dirWorkIdsOf(d.task && d.task.direction, workRel), ', '']], ['unit-scanAllowWork']], //可讀之列不含方向內提到之工作夾
    ['AW03', 'src/domain/verify.mjs', [['let allowWorkOf = (d, { workRel, ids }) => [...(d.spec && d.spec.base ? [d.spec.base] : []), ', 'let allowWorkOf = (d, { workRel, ids }) => [']], ['unit-scanAllowWork']], //可讀之列不含起點
    ['AW04', 'src/domain/verify.mjs', [['...(((d.task && d.task.refs) || []).filter((r) => r.nodeId).map((r) => r.nodeId)), ', '']], ['unit-scanAllowWork']], //可讀之列不含任務書列為參考之節點
    ['AW05', 'src/domain/verify.mjs', [['if (hit.length === 1 && !out.includes(hit[0])) {', 'if (hit.length >= 1 && !out.includes(hit[0])) {']], ['unit-scanAllowWork']], //前綴對應不唯一者亦算指名
    ['AW06', 'src/domain/verify.mjs', [['.matchAll(/\\b[0-9a-f]{8,16}\\b/g)) {\n        let hit = (ids || [])', '.matchAll(/\\b[0-9a-f]{6,16}\\b/g)) {\n        let hit = (ids || [])']], ['unit-scanAllowWork']], //前綴少至 6 碼即算指名
    ['AW07', 'src/domain/verify.mjs', [['.matchAll(/\\b[0-9a-f]{8,16}\\b/g)) {\n        let hit = (ids || [])', '.matchAll(/\\b[0-9a-f]{8,12}\\b/g)) {\n        let hit = (ids || [])']], ['unit-scanAllowWork']], //完整 id(16 碼)不算指名
    ['AW08', 'src/domain/verify.mjs', [["`${direction.claim || ''} ${direction.rationale || ''} ${direction.expect || ''}`.matchAll(/\\b", "`${direction.rationale || ''} ${direction.expect || ''}`.matchAll(/\\b"]], ['unit-scanAllowWork']], //指名只看依據與預期(不看主張)
    ['AW09', 'src/domain/verify.mjs', [["`${direction.rationale || ''} ${direction.expect || ''}`.matchAll(new RegExp(", "`${direction.claim || ''} ${direction.rationale || ''} ${direction.expect || ''}`.matchAll(new RegExp("]], ['unit-scanAllowWork']], //方向內之工作夾亦看主張
    ['AW10', 'src/domain/verify.mjs', [['let base = escRe(workRel)', 'let base = String(workRel)']], ['unit-scanAllowWork']], //工作夾之根之字元不當字面(「.」當萬用字元)
    ['AW11', 'src/tools/scanCheck.mjs', [['let allowWork = allowWorkOf(d, { workRel, ids })', 'let allowWork = allowWorkOf(d, { workRel, ids: [] })']], ['unit-scanAllowWork']], //scanCheck 不認方向指名之節點(修前之現象)
    ['AW12', 'src/tools/scanCheck.mjs', [["let workRel = path.relative(root, workRoot).replace(/\\\\/g, '/')", 'let workRel = path.relative(root, workRoot)']], ['unit-scanAllowWork']], //scanCheck 之工作夾之根不轉為 /
    ['AW13', 'src/domain/domain.mjs', [['let allowWork = allowWorkOf(d, { workRel, ids })', 'let allowWork = allowWorkOf(d, { workRel, ids: [] })']], ['unit-scanAllowWork']], //重掃不認方向指名之節點
    ['AW14', 'src/domain/domain.mjs', [['dirNodeIdsOf(direction, executedIds())', 'dirNodeIdsOf(direction, [])']], ['unit-scanAllowWork']], //任務書之參考不列方向指名之節點
    ['AW15', 'src/domain/domain.mjs', [["let dirWorkIds = (direction) => dirWorkIdsOf(direction, workRelOf())", "let dirWorkIds = (direction) => dirWorkIdsOf(direction, '')"]], ['unit-scanAllowWork']], //迴圈驗證之 refsOf 之工作夾之根為空(只由結構之案守: 該路徑於單元測試中無法不跑評估而觸及)
    //── 兩條提示之寫入: 文件與樹各自比對(R-REC-44 ⑦; Gitea #200 之複審所見)──
    ['EH71', 'src/domain/domain.mjs', [['let treeChanged = treeOld !== null && JSON.stringify(treeOld) !== JSON.stringify(withHints(treeOld, hm.get(id)))', 'let treeChanged = docChanged']], ['unit-evalHints']], //樹只隨文件之變動而更新(文件已寫、樹之更新拋錯者不補)
    //── 起點為別名(選集與較早之節點相同)時之一致處理(AB 系列; 規則 R-REC-45; domain.mjs 之 aliasIdMap / carrierBase / gates.pre / proposeOne / proposeDirection / directionOf、rebasedNoteOf 與輪末摘要、fakeRound.mjs 之補位核對)──
    ['AB01', 'src/domain/domain.mjs', [["return cands.find((n) => !alias.has(n.id)) || null", "return cands[0] || null"]], ['unit-aliasBase']], //補位之底不排除別名
    ['AB02', 'src/domain/domain.mjs', [["        if (!cands.length) {\n            return null\n        }\n        let alias = aliasIdMap()", "        let alias = aliasIdMap()\n        if (!cands.length) {\n            return null\n        }"]], ['unit-aliasBase']], //無候選(冷啟動)亦求別名表(讀樹)
    ['AB03', 'src/domain/domain.mjs', [["        catch (err) {\n            return new Map()\n        }\n    }\n    //carrierBase,", "        catch (err) {\n            throw err\n        }\n    }\n    //carrierBase,"]], ['unit-aliasBase']], //別名表拋錯時中斷出計畫
    ['AB04', 'src/domain/domain.mjs', [["return m instanceof Map ? m : new Map()", "return m || new Map()"]], ['unit-aliasBase']], //別名表非 Map 時不視同無別名
    ['AB05', 'src/domain/domain.mjs', [["                    let canon = aliasIdMap().get(spec.base)\n                    if (typeof canon === 'string' && canon && canon !== spec.base) {", "                    let canon = aliasIdMap().get(spec.base)\n                    if (false) {"]], ['unit-aliasBase']], //閘門不辨別名(訊息回「不存在或未執行」)
    ['AB06', 'src/domain/domain.mjs', [["之別名(選集相同);請以 ${canon.slice(0, 8)} 為起點` }", "之別名(選集相同);請以 ${String(spec.base).slice(0, 8)} 為起點` }"]], ['unit-aliasBase']], //閘門訊息之「請以 X 為起點」寫成別名自己
    ['AB07', 'src/domain/domain.mjs', [["為 ${canon.slice(0, 8)} 之別名(選集相同);請以", "為 ${String(spec.base).slice(0, 8)} 之別名(選集相同);請以"]], ['unit-aliasBase']], //閘門訊息之正本寫成別名自己
    ['AB08', 'src/domain/domain.mjs', [["if (cn && cn.status === 'executed') {", "if (false) {"]], ['unit-aliasBase']], //方向之起點為別名者不改掛
    ['AB09', 'src/domain/domain.mjs', [["                    spec = { ...spec, base: canon }\n                    b = cn", "                    b = cn"]], ['unit-aliasBase']], //記為改掛而規格之起點仍為別名
    ['AB10', 'src/domain/domain.mjs', [["                    spec = { ...spec, base: canon }\n                    b = cn", "                    spec = { ...spec, base: canon }"]], ['unit-aliasBase']], //改掛後之否決檢查仍看別名
    ['AB11', 'src/domain/domain.mjs', [[", baseUsed: track.rebased.to }", " }"]], ['unit-aliasBase']], //回傳不帶 baseUsed
    ['AB12', 'src/domain/domain.mjs', [["已改以 ${to} 為起點)`, baseUsed", "已改以 ${from} 為起點)`, baseUsed"]], ['unit-aliasBase']], //note 之「已改以 X」寫成別名
    ['AB13', 'src/domain/domain.mjs', [["if (r.ok === true && dd && !((dd.harness && dd.harness.addendum) || []).some((a) => a && a.text === text)) {", "if (r.ok === true && dd) {"]], ['unit-aliasBase']], //迴圈註記不去重
    ['AB14', 'src/domain/domain.mjs', [["                records.putDreamDoc(dd)\n            }\n        }\n        catch (err) {}\n        return { ...r, note", "                void dd\n            }\n        }\n        catch (err) {}\n        return { ...r, note"]], ['unit-aliasBase']], //迴圈註記不寫入做夢文件
    ['AB15', 'src/domain/domain.mjs', [["((x.base || null) === (spec.base || null) || (spec.base && baseUsedAt(d, k) === spec.base))", "((x.base || null) === (spec.base || null))"]], ['unit-aliasBase']], //節點之來源方向不認 baseUsed
    ['AB16', 'src/domain/domain.mjs', [["((x.base || null) === (spec.base || null) || (spec.base && baseUsedAt(d, k) === spec.base))", "((x.base || null) === (spec.base || null) || baseUsedAt(d, k) === (spec.base || null))"]], ['unit-aliasBase']], //無記錄與起點 null 視為相符
    ['AB17', 'src/domain/domain.mjs', [["x.ok ? '已入前緣' : '未入前緣'", "x.ok ? '未入前緣' : '已入前緣'"]], ['unit-aliasBase']], //摘要之入前緣與否顛倒
    ['AB18', 'src/domain/domain.mjs', [["        lines.push(...rebasedNoteOf(a.proposals))\n", ""]], ['unit-aliasBase']], //輪末摘要不列改掛一段
    ['AB19', 'src/domain/domain.mjs', [["note: `${r.note}(起點 ${from} 為 ${to} 之別名", "note: `${r.note}(起點 ${to} 為 ${to} 之別名"]], ['unit-aliasBase']], //note 之別名寫成正本
    ['AB21', 'src/domain/domain.mjs', [["if (r.ok === true && dd && !((dd.harness && dd.harness.addendum) || []).some((a) => a && a.text === text)) {", "if (dd && !((dd.harness && dd.harness.addendum) || []).some((a) => a && a.text === text)) {"]], ['unit-aliasBase']], //未入前緣者(正本被否決等)亦加迴圈註記(註記陳述「入前緣」而與事實不符)
    ['AB20', 'src/tools/fakeRound.mjs', [[" && !al.has(n.id))", ")"]], ['unit-fakeRound'], 'equiv'], //fakeRound 之補位核對不排除別名(假審計之樹無別名 ⇒ 此變異於該樹等價, 預期存活; 排除別名之行為由 unit-aliasBase 之真樹案覆蓋; 見 state §5)
    //── 測試不得改寫入版控之文件(TI 系列; 規則 R-PKG-10; test/tools/sgudGuard.mjs 之判定與快照差異; 動態守門之 root hook 不在變異之列)──
    ['TI01', 'test/tools/sgudGuard.mjs', [["/afterRound|redream\\(/.test(text)", "/afterRound/.test(text)"]], ['unit-sgudUntouched']], //只認 afterRound(redream 之路徑漏掃)
    ['TI02', 'test/tools/sgudGuard.mjs', [["/afterRound|redream\\(/.test(text)", "/redream\\(/.test(text)"]], ['unit-sgudUntouched']], //只認 redream(afterRound 漏掃)
    ['TI03', 'test/tools/sgudGuard.mjs', [["docLimits\\s*[:=]\\s*false", "docLimits\\s*[:=]\\s*\\w+"]], ['unit-sgudUntouched']], //docLimits 設為其他值亦視為已關閉
    ['TI04', 'test/tools/sgudGuard.mjs', [["!hasDocLimitsOff(text) && !allow.includes(f)", "!hasDocLimitsOff(text)"]], ['unit-sgudUntouched']], //子行程隔離者不豁免
    ['TI05', 'test/tools/sgudGuard.mjs', [["x !== self", "true"]], ['unit-sgudUntouched']], //守門自身亦被掃描
    ['TI06', 'test/tools/sgudGuard.mjs', [["/\\.test\\.mjs$/.test(x)", "/\\.mjs$/.test(x)"]], ['unit-sgudUntouched']], //非測試檔亦被掃描
    ['TI07', 'test/tools/sgudGuard.mjs', [["else if (a[k] !== b[k]) {", "else if (false) {"]], ['unit-sgudUntouched']], //快照差異不報變動
    ['TI08', 'test/tools/sgudGuard.mjs', [["`${s.size}:${Math.floor(s.mtimeMs)}`", "`${s.size}`"]], ['unit-sgudUntouched']], //快照只比大小(同大小之改寫偵不出)
    ['TI09', 'test/tools/sgudGuard.mjs', [["                walk(q)\n", "                void q\n"]], ['unit-sgudUntouched']], //快照不進子夾
    //── 向外飽和之標示(SL 系列; 規則 R-REC-46; 輪末摘要之一行、一頁摘要之「一眼看完」、事件 run-done 與狀態檔之 run)──
    ['SL01', 'src/domain/domain.mjs', [["    if (saturated !== true) {", "    if (true) {"]], ['unit-outwardSaturated']], //已宣告亦回空字串
    ['SL02', 'src/domain/domain.mjs', [["            if (satLine) {", "            if (false) {"]], ['unit-outwardSaturated']], //輪末鉤子不列該行
    ['SL03', 'src/tools/roundDigest.mjs', [["/^向外飽和/, ", ""]], ['unit-dreamOnly']], //一頁摘要之「一眼看完」不列該行
    ['SL04', 'src/cli/rsi.mjs', [["let satKey = satInfo ? { outwardSaturated: satInfo } : {}", "let satKey = {}"]], ['unit-dreamOnly']], //事件與狀態檔不帶標示
    ['SL05', 'src/cli/rsi.mjs', [["let lastDream = dreamDocs[dreamDocs.length - 1]", "let lastDream = dreamDocs[0]"]], ['unit-dreamOnly']], //取最早而非最近一份做夢文件(其後未重申者仍帶)
    ['SL06', 'src/cli/rsi.mjs', [["    catch (err) {}\n    let satKey", "    catch (err) { throw err }\n    let satKey"]], ['unit-dreamOnly']], //讀取做夢文件失敗時拋出(不視同未宣告; 執行之結束被拖垮)
    ['SL07', 'src/cli/rsi.mjs', [["let dreamDocs = fs.existsSync(st.records.dreamDir) ? P.records.listDreamDocs() : []", "let dreamDocs = P.records.listDreamDocs()"]], ['unit-dreamOnly']], //做夢文件夾不存在者亦讀(listDreamDocs 建夾 ⇒ 未曾有輪次之專案多出 records 夾)
    ['SL08', 'src/cli/rsi.mjs', [["    if (satInfo) {", "    if (false) {"]], ['unit-dreamOnly']], //已宣告而不記結束段之日誌句
    //── 任務書之「可疑方向」與資訊來源之三級(SD 系列; 規則 R-REC-47; 做夢任務書 §3 一段、量尺句、審計規程第 8 點之一句; 節點任務書 §6 第 7 條; 合約 §5 之判讀名詞)──
    ['SD01', 'src/domain/texts.mjs', [["L.push('- **可疑方向**(彙整與寫方向之前先過一遍;", "void ('- **可疑方向**(彙整與寫方向之前先過一遍;"]], ['unit-texts']], //不列「可疑方向」之標題列
    ['SD02', 'src/domain/texts.mjs', [["L.push('  - **資訊來源分三級**", "void ('  - **資訊來源分三級**"]], ['unit-texts']], //不列資訊來源三級之子條
    //  SD03 / SD06: 規則 R-REC-55 ③ 起第 1 項與第 4 項依 rsi.exposure 取原句或關閉時之句(錨點改為新寫法之 L.push; 變異同為「缺該項」); SD07 / SD08 之序號固定(錨點同改前)
    ['SD03', 'src/domain/texts.mjs', [["L.push(exposureOn\n            ? '  - **1. 側別曝險冒充挑選**", "void (exposureOn\n            ? '  - **1. 側別曝險冒充挑選**"]], ['unit-texts']], //缺第 1 項
    ['SD04', 'src/domain/texts.mjs', [["L.push('  - **2. 以庫彙總量定側別或席次**", "void ('  - **2. 以庫彙總量定側別或席次**"]], ['unit-texts']], //缺第 2 項
    ['SD05', 'src/domain/texts.mjs', [["L.push('  - **3. 以落後之延續規則定側別**", "void ('  - **3. 以落後之延續規則定側別**"]], ['unit-texts']], //缺第 3 項
    ['SD06', 'src/domain/texts.mjs', [["L.push(exposureOn\n            ? '  - **4. 同一個底之連續疊加**", "void (exposureOn\n            ? '  - **4. 同一個底之連續疊加**"]], ['unit-texts']], //缺第 4 項
    ['SD07', 'src/domain/texts.mjs', [["L.push('  - **5. 成員依賴**", "void ('  - **5. 成員依賴**"]], ['unit-texts']], //缺第 5 項
    ['SD08', 'src/domain/texts.mjs', [["L.push('  - **6. 內容只在庫之某一類成員成立**", "void ('  - **6. 內容只在庫之某一類成員成立**"]], ['unit-texts']], //缺第 6 項
    ['SD09', 'src/domain/texts.mjs', [["隨機半庫(至少 6 個;", "隨機半庫(至少 2 個;"]], ['unit-texts']], //第 3 級之重算只要 2 個半庫
    ['SD10', 'src/domain/texts.mjs', [["須有兩種以上行情段(", "須有一種以上行情段("]], ['unit-texts']], //落後之延續規則只要一種行情段之證據
    ['SD11', 'src/domain/texts.mjs', [["**探索類之方向與預先核對至少一半改用側別中性之底**", "**探索類之方向與預先核對至少一個改用側別中性之底**"]], ['unit-texts']], //連續疊加之處置由至少一半放寬為至少一個
    ['SD12', 'src/domain/texts.mjs', [["隨機半庫之內容保持率之中位 < 0.5,", "隨機半庫之內容保持率之中位 < 0.9,"]], ['unit-texts']], //成員依賴之門檻改變
    ['SD13', 'src/domain/texts.mjs', [["**不列為已驗證之最高、不作為其後方向與預先核對之起點**", "**不作為其後方向與預先核對之起點**"]], ['unit-texts']], //側別曝險仍可列為已驗證之最高
    //  SD14: 規則 R-REC-54 起量尺句為樣板字串(反引號跳脫); 錨點取未開 rsi.formGate 之一支
    ['SD14', 'src/domain/texts.mjs', [["每輪在 \\`summary\\` **並列**寫明**目前樹上「內容", "每輪在 \\`summary\\` 寫明**目前樹上「內容"]], ['unit-texts']], //量尺句不並列
    ['SD15', 'src/domain/texts.mjs', [["、後者是否命中下述「可疑方向」第 1 項(命中者只是側別曝險,不是進度)", ""]], ['unit-texts']], //量尺句不寫後者是否命中第 1 項
    ['SD16', 'src/domain/texts.mjs', [[" **迴圈檢查列「下單流量偏一側」、或擴充診斷之提示指出成品等同某一個固定狀態(例:`fixedState`)、同比例隨機時機之安慰劑(`placeboTiming`)無內容者,其優勢歸為側別曝險:彙整時不列 `worked`、不作為方向之起點;要保留其側內之機制者,於方向內指明以兩側席次固定之版本重做**(見 §3「可疑方向」)。", ""]], ['unit-texts']], //審計規程第 8 點不加該句
    ['SD17', 'src/domain/texts.mjs', [["彙整時不列 `worked`、不作為方向之起點;要保留其側內之機制者", "彙整時不列 `worked`;要保留其側內之機制者"]], ['unit-texts']], //審計規程之新句缺「不作為方向之起點」
    ['SD18', 'src/domain/texts.mjs', [["L.push('7. **資訊來源**:成品用到庫彙總量", "void ('7. **資訊來源**:成品用到庫彙總量"]], ['unit-texts']], //節點任務書不列第 7 條
    ['SD19', 'src/domain/texts.mjs', [["(isVerify ? '驗證類不另交對照版。' :", "(!isVerify ? '驗證類不另交對照版。' :"]], ['unit-texts']], //探索與驗證之後半句對調
    ['SD20', 'src/domain/texts.mjs', [["成品用到庫彙總量(第 3 級,見合約 §5)者", "成品用到庫彙總量(第 2 級,見合約 §5)者"]], ['unit-texts']], //庫彙總量之級別寫錯
    ['SD21', 'src/domain/texts.mjs', [["完整評估一次,計入評估次數),並寫出兩者之組成對照之超額。", "完整評估一次),並寫出兩者之組成對照之超額。"]], ['unit-texts']], //另存之對照版不寫計入評估次數
    ['SD22', 'src/domain/texts.mjs', [[",計入評估次數),並寫出兩者之組成對照之超額。", ",計入評估次數)。"]], ['unit-texts']], //不要求寫出兩者之組成對照之超額
    ['SD23', 'src/domain/texts.mjs', [["自報「資訊來源:第 3 級(用到之彙總量是什麼)」", "自報「資訊來源」"]], ['unit-texts']], //自報句不寫級別與彙總量
    ['SD24', 'contract/pick-contract.md', [["  - **內容保持率**:", "  - 內容保持率:"]], ['unit-texts']], //合約缺內容保持率之名詞
    ['SD25', 'contract/pick-contract.md', [["建議至少 6 個", "建議至少 2 個"]], ['unit-texts']], //合約與任務書之半庫個數不一致
    ['SD26', 'contract/pick-contract.md', [["中位 < 0.5、或任一半庫之相位平均為負者", "中位 < 0.9、或任一半庫之相位平均為負者"]], ['unit-texts']], //合約與任務書之門檻不一致
    ['SD27', 'contract/pick-contract.md', [["或任一半庫之相位平均為負者,視為成員依賴", "或任一半庫之七相位平均為負者,視為成員依賴"]], ['unit-texts']], //新增字句含 renderContract 之錨點字樣(七相位之出現次數不符 ⇒ 改寫拋錯)
    ['SD28', 'contract/pick-contract.md', [["  - **側別中性(兩側席次固定)**:", "  - **側別中性**:"]], ['unit-texts']], //合約之名詞與任務書之稱呼不同名
    ['SD29', 'src/domain/texts.mjs', [["(迴圈會同時換兩者重放)。${isVerify", "(迴圈會同時換兩者重放。${isVerify"]], ['unit-texts']], //節點任務書之他處一字之差(只有釘死之雜湊抓得到)
    ['SD30', 'src/domain/texts.mjs', [["你的做夢文件是未來節點 agent 的主要參考,品質直接決定下一輪之探索品質。", "你的做夢文件是未來節點 agent 的主要參考,品質直接決定下一輪之探索品質"]], ['unit-dreamOnly']], //做夢任務書之他處一字之差(只有釘死之雜湊抓得到)
    ['SD31', 'src/domain/texts.mjs', [["先排驗證,再疊加機制。')", "先排驗證,再疊加機制')"]], ['unit-dreamOnly']], //新段鄰近之 guidance.directions 條目一字之差(還原步驟不得吞掉鄰近之改動)
    //  SD32 ~ SD41: 新段與合約判讀名詞之語意字句(釘死之雜湊只守「其餘逐字不變」, 不守新增文字之內部; 複審所列之語意反轉 / 刪句形狀)
    ['SD32', 'src/domain/texts.mjs', [["命中者依下列各項處置,處置優先於該成品之分數;", "命中者依下列各項處置;"]], ['unit-texts']], //標題列不寫處置優先於分數
    ['SD33', 'src/domain/texts.mjs', [["最依賴庫之組成", "不依賴庫之組成"]], ['unit-texts']], //第 3 級之語意反轉(不依賴庫之組成)
    ['SD34', 'src/domain/texts.mjs', [["依整側之彙總損益或全庫之做多比例配兩側之席次", "依整側之彙總損益配兩側之席次"]], ['unit-texts']], //第 2 項之例缺全庫之做多比例
    ['SD35', 'src/domain/texts.mjs', [["依近期已實現損益之好壞", "依近期成交量之大小"]], ['unit-texts']], //第 3 項改指另一種量
    ['SD36', 'src/domain/texts.mjs', [["各半庫內之 p 皆小只說明各半內有超額,不說明超額之量級仍在;", ""]], ['unit-texts']], //第 5 項缺「顯著不等於穩健」之說明句
    ['SD37', 'src/domain/texts.mjs', [["(`placeboTiming`)無內容 ⇒ 記為側別曝險", "(`placeboTiming`)有內容 ⇒ 記為側別曝險"]], ['unit-texts']], //第 1 項之語意反轉(安慰劑有內容亦記為側別曝險)
    ['SD38', 'contract/pick-contract.md', [["須經下列之組成位移重算仍在,才可稱挑選內容", "不必經下列之組成位移重算,即可稱挑選內容"]], ['unit-texts']], //合約之第 3 級不要求組成位移
    ['SD39', 'contract/pick-contract.md', [["內容 = 組成對照之超額;同一個模組、同一種對照", "內容 = S;同一個模組、同一種對照"]], ['unit-texts']], //合約之內容定義改為 S
    ['SD40', 'contract/pick-contract.md', [["它與「同比例、隨機時機之安慰劑」不同 —— 後者保留成品之狀態比例、只打亂時機。", ""]], ['unit-texts']], //合約缺側別中性與安慰劑之區分句
    ['SD41', 'contract/pick-contract.md', [["換一批成員重算同一個模組", "換一批參數重算同一個模組"]], ['unit-texts']], //合約之組成位移不是換成員
    //── 子庫之規則(規則 R-EV-47; subsetRule.mjs、ledger.mjs、cli/eval.mjs、verifyEvalHints.mjs)與庫況體檢(規則 R-EV-48; libStats.mjs、agentEntries.mjs、tools/libCheck.mjs)──
    ['SB01', 'src/eval/subsetRule.mjs', [["uOf(s, r.salt) >= 1 - r.p))", "uOf(s, r.salt) >= r.p))"]], ['unit-subsetLedger']], //rand 之乙側取 u ≥ p(p ≠ 0.5 時與 1 − p 不同)
    ['SB02', 'src/eval/subsetRule.mjs', [["r.lo === null ? null : Math.fround(r.lo)", "r.lo === null ? null : r.lo"]], ['unit-subsetLedger']], //下界不取 fround(漏掉存成 float32 之界值)
    ['SB03', 'src/eval/subsetRule.mjs', [["let inBand = (v, lo, hi) => (lo === null || v >= lo) && (hi === null || v <= hi)", "let inBand = (v, lo, hi) => (lo === null || v > lo) && (hi === null || v <= hi)"]], ['unit-subsetLedger']], //下界不含
    ['SB04', 'src/eval/subsetRule.mjs', [["if (L.ent[j] >= fromBar && L.ext[j] >= 0 && L.ext[j] < toBar) {", "if (L.ent[j] >= fromBar && L.ext[j] >= 0 && L.ent[j] < toBar) {"]], ['unit-subsetLedger']], //hold 計入出場在訓練期終點之後之單(只看進場)
    ['SB05', 'src/eval/subsetRule.mjs', [["if (L.ent[j] >= fromBar && L.ext[j] >= 0 && L.ext[j] < toBar) {", "if (L.ext[j] >= 0 && L.ext[j] < toBar) {"]], ['unit-subsetLedger']], //hold 不看訓練期之下界
    ['SB06', 'src/eval/subsetRule.mjs', [["return k % 2 ? ds[(k - 1) / 2] : (ds[k / 2 - 1] + ds[k / 2]) / 2", "return ds[Math.floor(k / 2)]"]], ['unit-subsetLedger']], //偶數筆取中間偏高之一數
    ['SB07', 'src/eval/subsetRule.mjs', [["return d !== null && inBand(d, r.lo, r.hi)", "return d === null || inBand(d, r.lo, r.hi)"]], ['unit-subsetLedger']], //無單者留下
    ['SB08', 'src/eval/subsetRule.mjs', [["(isLong(s) !== (r.side === 'long') ? true : uOf(s, r.salt) < r.p)", "(isLong(s) !== (r.side === 'long') ? false : uOf(s, r.salt) < r.p)"]], ['unit-subsetLedger']], //siderand 去除另一側
    ['SB09', 'src/eval/subsetRule.mjs', [["return segs.length > N ? segs.slice(N).join('_') : ''", "return segs.length > N ? segs.slice(N + 1).join('_') : ''"]], ['unit-subsetLedger']], //家族多去一段
    ['SB10', 'src/eval/subsetRule.mjs', [["let order = [...cnt.entries()].sort((a, b) => (b[1] - a[1]) ||", "let order = [...cnt.entries()].sort((a, b) => (a[1] - b[1]) ||"]], ['unit-subsetLedger']], //nofam:top 由少到多
    ['SB11', 'src/eval/subsetRule.mjs', [["if (n === 0 || nRem / n >= r.ratio) {", "if (n === 0) {"]], ['unit-subsetLedger']], //nofam:top 不停(去除全部家族)
    ['SB12', 'src/eval/subsetRule.mjs', [["return `rand:${String(r.p)}:0x${r.salt.toString(16)}:${r.half}`", "return `rand:${String(r.p)}:0x${r.salt.toString(16)}`"]], ['unit-subsetLedger']], //正規化不補半
    ['SB13', 'src/eval/subsetRule.mjs', [["if ((lo === null && hi === null) || (lo !== null && hi !== null && lo > hi)) {", "if (lo !== null && hi !== null && lo > hi) {"]], ['unit-subsetLedger']], //兩端皆空亦收
    ['SB14', 'src/eval/subsetRule.mjs', [["let famsOf = (N) => {", "let famsOf = (N0) => {\n        let N = N0 === 0 ? 0 : 3"]], ['unit-subsetLedger']], //nofam 之 N 不依所給(恆為 3)
    ['SB15', 'src/eval/ledger.mjs', [["return gatherLedger(L, sel, { subset: ObjectFreeze({ rule, nFull: nFullOf(L) }) })", "return gatherLedger(L, sel, { subset: ObjectFreeze({ rule, nFull: L.n }) })"]], ['unit-subsetLedger']], //半庫內再取之 nFull 取半庫之隻數
    ['SB16', 'src/eval/ledger.mjs', [["        if (sel[s] !== 0 && sel[s] !== 1) {", "        if (false) {"]], ['unit-subsetLedger']], //遮罩之值不檢
    ['SB17', 'src/eval/ledger.mjs', [["let nFullOf = (L) => (L.member ? L.member.nFull : (L.subset ? L.subset.nFull : L.n))", "let nFullOf = (L) => (L.member ? L.member.nFull : L.n)"]], ['unit-subsetLedger']], //子庫之 nFull 不沿用
    ['SB18', 'src/cli/eval.mjs', [["    if (memberArg !== null) {", "    if (false) {"]], ['unit-subsetLedger']], //與 --member 併用不拒
    ['SB19', 'src/cli/eval.mjs', [["process.argv.filter((a) => a === '--subset').length > 1 || subsetArg === true ? null", "subsetArg === true ? null"]], ['unit-subsetLedger']], //旗標重複不拒
    ['SB20', 'src/cli/eval.mjs', [["...(subset ? { subset: subset.rule } : {}), ...(waitedSec", "...(waitedSec"]], ['unit-subsetLedger']], //評估紀錄不帶 subset
    ['SB21', 'src/cli/eval.mjs', [["...(subset ? { subset: { rule: subset.rule } } : {}) })", "})"]], ['unit-subsetLedger']], //失敗之結果檔不帶 subset
    ['SB22', 'src/cli/eval.mjs', [["    L = subsetLedger(Lfull, sm.sel, subset.rule)", "    void sm"]], ['unit-subsetLedger']], //不套用子庫(以全庫評估)
    ['SB23', 'src/domain/verifyEvalHints.mjs', [["        if (j.subset !== undefined && j.subset !== null) {", "        if (false) {"]], ['unit-subsetLedger']], //機械提示計入子庫之列
    ['SB24', 'src/domain/agentEntries.mjs', [["    libCheck: { label: 'tools/libCheck.mjs', writes: always, hindsight: true },", "    libCheck: { label: 'tools/libCheck.mjs', writes: always },"]], ['unit-libCheck']], //拒跑之理由用寫檔之一句
    ['SB25', 'src/domain/agentEntries.mjs', [["    libCheck: { label: 'tools/libCheck.mjs', writes: always, hindsight: true },", "    libCheck: { label: 'tools/libCheck.mjs', writes: () => false, hindsight: true },"]], ['unit-libCheck']], //agent 不拒跑
    ['SB26', 'src/domain/libStats.mjs', [["((wl >= hi && ws <= lo) || (ws >= hi && wl <= lo))", "(wl >= hi && ws <= lo)"]], ['unit-libCheck']], //只認做多側高
    ['SB27', 'src/domain/libStats.mjs', [["((wl >= hi && ws <= lo) ||", "((wl > hi && ws <= lo) ||"]], ['unit-libCheck']], //高側之門檻不含
    ['SB28', 'src/domain/libStats.mjs', [["let cuts = [evFrom, evFrom + Math.floor(len / 3),", "let cuts = [evFrom, evFrom + Math.floor(len / 4),"]], ['unit-libCheck']], //三等分之界錯
    ['SB29', 'src/domain/libStats.mjs', [["if (L.ent[j] < w.fromBar || L.ent[j] >= w.toBar) {", "if (L.ent[j] < w.fromBar || L.ent[j] > w.toBar) {"]], ['unit-libCheck']], //期之終點含
    ['SB30', 'src/domain/libStats.mjs', [["winRate: o[k].closed ? r4(o[k].wins / o[k].closed) : null", "winRate: o[k].closed ? r4(o[k].wins / o[k].orders) : null"]], ['unit-libCheck']], //勝率之分母含未結之單
    ['SB31', 'src/domain/libStats.mjs', [["profitFactor: o[k].neg > 0 ? r4(o[k].pos / o[k].neg) : null", "profitFactor: o[k].neg > 0 ? r4(o[k].pos / (o[k].pos + o[k].neg)) : null"]], ['unit-libCheck']], //獲利因子之分母錯
    ['SB32', 'src/domain/libStats.mjs', [["out[isLong(s) ? 'long' : 'short'].push((c / days) * 30)", "out[isLong(s) ? 'long' : 'short'].push((c / days) * 7)"]], ['unit-libCheck']], //進場頻率以 7 日計
    ['SB33', 'src/domain/libStats.mjs', [["let xs = [...m.values()].sort((a, b) => a.value - b.value)", "let xs = [...m.values()].sort((a, b) => b.value - a.value)"]], ['unit-libCheck']], //候選值由大到小
    ['SB34', 'src/domain/libStats.mjs', [["let d = holdMedianOf(L, s, trainFrom, trainEnd)", "let d = holdMedianOf(L, s, 0, trainEnd)"]], ['unit-libCheck']], //各策略之中位不看訓練期之下界
    ['SB35', 'src/tools/libCheck.mjs', [["    if (!(x >= 0 && x <= 1)) {", "    if (!(x >= 0)) {"]], ['unit-libCheck']], //門檻之參數不檢上界
    ['SB36', 'src/tools/libCheck.mjs', [["    trainFrom = f === null ? 0 : f", "    trainFrom = 300"]], ['unit-libCheck']], //訓練期之下界不取設定
    ['SB37', 'src/eval/ledger.mjs', [["return gatherLedger(L, sel, { member: ObjectFreeze({ salt: saltV, half: halfV, nFull: nFullOf(L) }) })", "return gatherLedger(L, sel, { member: ObjectFreeze({ salt: saltV, half: halfV, nFull: L.n }) })"]], ['unit-memberLedger', 'unit-subsetLedger']], //半庫之重組改經 gatherLedger 後: 半庫內再切之 nFull 取半庫之隻數
    ['SB38', 'src/eval/subsetRule.mjs', [["        let N = nOf(a[1])", "        let N = 3"]], ['unit-subsetLedger']], //nofam 之 N 不依所給(回到寫死之預設)
    ['SB39', 'src/eval/subsetRule.mjs', [["return `nofam:${r.N}:${r.family}`", "return `nofam:${r.family}:${r.N}`"]], ['unit-subsetLedger']], //正規化之字串之 N 與家族之次序錯
    ['SB40', 'src/domain/libStats.mjs', [["let d = holdMedianOf(L, s, trainFrom, trainEnd)", "let d = holdMedianOf(L, s, trainFrom, L.nBars)"]], ['unit-libCheck']], //各策略之中位計入出場在訓練期之後之單
    ['SB41', 'src/domain/texts.mjs', [["分層者以 `g_eval.mjs --subset <規則>` 評估;隨機半庫照舊可用 `--member`,或 `--subset rand:…`", "`--member` 只切隨機半庫,分層者以模組內排除該類成員之版本另評估"]], ['unit-texts']], //做夢任務書之分層子庫回到改前之句(不指向 --subset)
    ['SB42', 'contract/pick-contract.md', [["分層者以 `g_eval.mjs --subset <規則>` 評估;隨機半庫照舊可用 `--member`,或 `--subset rand:…`", "`--member` 只切隨機半庫,分層者以模組內排除該類成員之版本另評估"]], ['unit-texts']], //合約之組成位移回到改前之句
    //── 節點之禁區涵蓋庫況體檢之程式(R-BT-10 ④; 排程第 589 項之主控另加)──
    ['SB43', 'src/domain/verify.mjs', [["(?:backtest|verify|libStats)|tools", "(?:backtest|verify)|tools"]], ['unit-verifyZone']], //禁區不含 src/domain/libStats.mjs(節點可讀取或匯入庫況體檢之計算)
    ['SB44', 'src/domain/verify.mjs', [["tools[\\\\\\\\/]+libCheck)|node_modules", "tools[\\\\\\\\/]+libCheckX)|node_modules"]], ['unit-verifyZone']], //禁區不含 src/tools/libCheck.mjs
    //── 排程第 589 項之接續輪(主控另加): 帶等號之 --subset= / --member= 拒收、空子庫之警示、libCheck 之設定讀不到(R-EV-47、R-EV-48)──
    //  排程第 590 項後: 帶等號之旗標統一由 cfg.mjs 之 eqFlagMsgOf(CLI_FLAGS.<進入檔>)檢查(原 eval.mjs 內之兩處 some(startsWith) 已併入; 以下四項改植於其接線與表)
    ['SB45', 'src/cfg.mjs', [["        'member': '<salt>:<half>',\n        'subset': '<rule>',\n", "        'member': '<salt>:<half>',\n"]], ['unit-subsetLedger']], //表內無 subset ⇒ --subset= 之訊息為通稱(不指明須寫成 --subset <規則>)
    ['SB46', 'src/cfg.mjs', [["        'member': '<salt>:<half>',\n        'subset': '<rule>',\n", "        'subset': '<rule>',\n"]], ['unit-subsetLedger']], //表內無 member ⇒ --member= 之訊息為通稱
    ['SB47', 'src/cli/eval.mjs', [["process.argv.slice(2), { first: ['member', 'subset'] })", "process.argv.slice(2), { first: ['subset', 'member'] })"]], ['unit-subsetLedger', 'unit-cliEqFlags']], //同時帶 --member= 與 --subset= 時先報 --subset(沿用 1.0.42 者為先報 --member)
    ['SB48', 'src/cli/eval.mjs', [["process.argv.slice(2), { first: ['member', 'subset'] })", 'process.argv.slice(2))']], ['unit-cliEqFlags', 'unit-subsetLedger']], //不給優先序 ⇒ 依命令列之次序(--subset= 在前者先報 --subset)
    ['SB49', 'src/cli/eval.mjs', [["    if (subset.n === 0) {", "    if (subset.n === 1) {"]], ['unit-subsetLedger']], //空子庫不警示而留 1 隻者警示
    ['SB50', 'src/cli/eval.mjs', [["    if (subset.n === 0) {", "    if (subset.n >= 0) {"]], ['unit-subsetLedger']], //留 ≥ 1 隻者亦警示
    ['SB51', 'src/cli/eval.mjs', [["    if (subset.n === 0) {", "    if (false) {"]], ['unit-subsetLedger']], //空子庫不警示
    //  設定讀不到之處理已移至 src/cfg.mjs 之 settingsOrExit(排程第 611 項 ①; 各進入檔與工具同一入口); libCheck 之案(unit-libCheck)與 unit-settingsOrExit 皆須抓到
    ['SB52', 'src/cfg.mjs', [["或設定 ARSI_ROOT`)\n        process.exit(2)", "或設定 ARSI_ROOT`)\n        process.exit(1)"]], ['unit-libCheck', 'unit-settingsOrExit']], //設定讀不到之離開碼不為 2
    ['SB53', 'src/cfg.mjs', [["    catch (err) {\n        let msg = inputMsgOf(err)\n        console.log(msg !== null ?", "    catch (err) {\n        throw err\n        let msg = inputMsgOf(err)\n        console.log(msg !== null ?"]], ['unit-libCheck', 'unit-settingsOrExit']], //設定讀不到不捕捉(未捕捉之例外,離開碼 1)
    ['SB54', 'src/cfg.mjs', [["    catch (err) {\n        let msg = inputMsgOf(err)\n        console.log(msg !== null ?", "    catch (err) {\n        if (!(err && err.code === 'ENOENT')) {\n            throw err\n        }\n        let msg = inputMsgOf(err)\n        console.log(msg !== null ?"]], ['unit-libCheck', 'unit-settingsOrExit']], //只捕捉檔案不存在(資料夾、不合法之 JSON、缺欄位仍為未捕捉之例外)
    ['SB55', 'src/cfg.mjs', [["${P('settings.json')});請於", "${String((err && err.message) || err).split('\\n')[0]});請於"]], ['unit-libCheck', 'unit-settingsOrExit']], //訊息改帶原錯誤之內容(JSON 之解析錯誤會回顯檔案之內容)
    ['SB56', 'src/cfg.mjs', [["${P('settings.json')});請於", "settings.json);請於"]], ['unit-libCheck', 'unit-settingsOrExit']], //訊息不帶 settings.json 之路徑
    ['EX01', 'src/domain/verifyExposure.mjs', [["let hit = fs || (shift && (sf || fl.length > 0))", "let hit = fs || shift || sf || fl.length > 0"]], ['unit-exposure']], //三條任一即曝險(不以席次之側別隨期改變為前提)
    ['EX02', 'src/domain/verifyExposure.mjs', [["let hit = fs || (shift && (sf || fl.length > 0))", "let hit = fs || (shift && sf && fl.length > 0)"]], ['unit-exposure']], //須三者並存
    ['EX03', 'src/domain/verifyExposure.mjs', [["Math.round(Math.abs(a - b) * 1e9) / 1e9 >= cfg.minShift", "Math.abs(a - b) >= cfg.minShift"]], ['unit-exposure']], //差不取整(恰為門檻者因浮點之尾差不成立)
    ['EX04', 'src/domain/verifyExposure.mjs', [["/ 1e9 >= cfg.minShift", "/ 1e9 > cfg.minShift"]], ['unit-exposure']], //恰為門檻者不成立
    ['EX05', 'src/domain/verifyExposure.mjs', [["rel.selHash === raw.selHash", "true"]], ['unit-exposure']], //放行不綁選集指紋
    ['EX06', 'src/domain/verifyExposure.mjs', [["let sf = !!tr && sideFlowIssue(", "let sf = sideFlowIssue("]], ['unit-exposure']], //訓練期之診斷缺者仍取其做空單比例
    ['EX07', 'src/domain/verifyExposure.mjs', [["filter((f) => cfg.flags.includes(f.name))", "filter((f) => true)"]], ['unit-exposure']], //採計全部之擴充診斷之旗標
    ['EX08', 'src/domain/verifyExposure.mjs', [["if (v === false) {", "if (v === null) {"]], ['unit-exposure']], //false 不關閉
    ['EX09', 'src/domain/verify.mjs', [["let fixedSideOf = (a, b, sizeMax) => sizeMax > 0 && ", "let fixedSideOf = (a, b, sizeMax) => "]], ['unit-exposure']], //固定側別不要求選集非空
    ['EX10', 'src/domain/domain.mjs', [["cands = cands.filter((n) => !exposureOfNode(n).blocked)", "void 0"]], ['unit-exposure']], //補位之底取曝險者
    ['EX11', 'src/domain/domain.mjs', [["if (ex && ex.blocked) {", "if (false) {"]], ['unit-exposure']], //前置閘門不拒曝險之起點
    ['EX12', 'src/domain/domain.mjs', [["if (ex.blocked) {", "if (false) {"]], ['unit-exposure']], //方向之提出不拒曝險之起點
    ['EX13', 'src/domain/domain.mjs', [["if (xh) {", "if (false) {"]], ['unit-exposure']], //提示之重產不含側別曝險
    ['EX14', 'src/domain/domain.mjs', [["let isEvalHint = (s) => isTwoHint(s) || isExposureHint(s)", "let isEvalHint = (s) => isTwoHint(s)"]], ['unit-exposure']], //舊之曝險提示不被替換(放行後仍留)
    ['EX15', 'src/domain/domain.mjs', [["return e.hit ? (e.released ? ' 曝險(已放行)' : ' 曝險') : ''", "return ''"]], ['unit-exposure']], //看板之「S」一欄不標
    ['EX16', 'src/domain/domain.mjs', [["${xMark(n) ? `;**${xMark(n).slice(1, -1)}**` : ''}", ""]], ['unit-exposure']], //搜尋地圖之譜系不標
    ['EX17', 'src/domain/domain.mjs', [["let xNote = ex.hit ? (ex.released ? ';側別曝險(已放行)' : ';側別曝險(不作為起點)') : ''", "let xNote = ''"]], ['unit-exposure']], //任務書之參考節點不註明
    ['EX18', 'src/tools/exposure.mjs', [["if (!undo && !e.hit) {", "if (false) {"]], ['unit-exposure']], //非曝險者亦放行
    ['EX19', 'src/tools/exposure.mjs', [["takeRoundLockOrExit(st.rsi.root, (lock) => {", "if (false) takeRoundLockOrExit(st.rsi.root, (lock) => {"]], ['unit-exposure']], //輪次進行中不拒(錨點隨 peekRunLock 改為 takeRoundLockOrExit 而更新; 排程第 622 項)
    ['EX20', 'src/tools/exposure.mjs', [["doc.control = { ...(doc.control || {}), exposureRelease: rec ? { fingerprint: rec.selHash, why: rec.why, at: rec.at } : null }", "void 0"]], ['unit-exposure']], //節點文件不同步
    ['EX21', 'src/tools/exposure.mjs', [["P.refreshEvalHints([n.id])", "void 0"]], ['unit-exposure']], //提示不即時改寫
    ['EX22', 'src/arsi/records.mjs', [["if (isObj(d.control) && isObj(d.control.exposureRelease)) {", "if (false) {"]], ['unit-exposure']], //節點文件不渲染放行
    ['EX23', 'src/domain/agentEntries.mjs', [["exposure: { label: 'tools/exposure.mjs 之放行', writes: (args) => args.length > 0 },", "exposure: { label: 'tools/exposure.mjs 之放行', writes: () => false },"]], ['unit-agentGuard']], //agent 帶引數者不拒
    ['EX24', 'src/tools/fakeRound.mjs', [[".filter((n) => !Pj.exposureOf(n).blocked)", ""]], ['unit-fakeRound'], 'equiv'], //假輪次之預期之底不排除曝險者(假審計之樹無曝險之成品 ⇒ 此變異於該樹等價, 預期存活; 補位之底排除曝險者由 unit-exposure 之真樹案覆蓋)
    ['EX25', 'src/domain/domain.mjs', [["            hm = evalHintsAll(records.listNodeDocs(), st.records.workDir)", "            hm = evalHintsTwo(records.listNodeDocs(), st.records.workDir)"]], ['unit-exposure']], //--mode validate 之重掃不含側別曝險之一條(排程第 591 項之主控另加之專用案; 與兩條提示同一個判定之入口)
    ['EX26', 'src/domain/domain.mjs', [["let hs = hm ? (hm.get(d.nodeId) || []) : old.filter(isEvalHint)", "let hs = hm ? (hm.get(d.nodeId) || []) : old.filter(isTwoHint)"]], ['unit-exposure']], //重掃時判定之入口拋錯 ⇒ 既有之曝險提示被清掉(排程第 591 項之主控另加)
    ['SR01', 'src/domain/sideRead.mjs', [["let r = Number.isNaN(rw) ? null : rw", "let r = rw"]], ['unit-sideRead']], //任一欄全部相同者不回 null
    ['SR02', 'src/domain/sideRead.mjs', [["if (seen.has(k)) {", "if (false) {"]], ['unit-sideRead']], //同選集指紋者重複計
    ['SR03', 'src/domain/sideRead.mjs', [["if (xs.length < cfg.minNodes) {", "if (xs.length <= cfg.minNodes) {"]], ['unit-sideRead']], //恰為下限者不列
    ['SR04', 'src/domain/sideRead.mjs', [["Math.abs(r) >= cfg.corrAbs", "Math.abs(r) > cfg.corrAbs"]], ['unit-sideRead']], //相關恰為門檻者不警示
    ['SR05', 'src/domain/sideRead.mjs', [["short: topHi <= cfg.lo", "short: topHi < cfg.lo"]], ['unit-sideRead']], //恰為 lo 者不警示
    ['SR06', 'src/domain/sideRead.mjs', [["long: topLo >= cfg.hi", "long: topLo > cfg.hi"]], ['unit-sideRead']], //恰為 hi 者不警示
    ['SR07', 'src/domain/sideRead.mjs', [["sort((a, b) => (kv(b) - kv(a)) ||", "sort((a, b) => (kv(a) - kv(b)) ||"]], ['unit-sideRead']], //前幾名取排序鍵最低者
    ['SR08', 'src/domain/sideRead.mjs', [["if (!(c.lo < c.hi)) {", "if (false) {"]], ['unit-sideRead']], //lo ≥ hi 不回預設
    ['SR09', 'src/domain/domain.mjs', [["let ok = srCfg ? nodes.filter((n) => n.score && Number.isFinite(n.score.S) && !(n.score.flags && n.score.flags.vetoed) && n.raw && n.raw.metrics) : []", "let ok = srCfg ? nodes.filter((n) => n.score && Number.isFinite(n.score.S) && n.raw && n.raw.metrics) : []"]], ['unit-sideRead']], //被否決者亦計
    ['SR10', 'src/domain/domain.mjs', [["let rows = ok.filter((n) => !alias.has(n.id))", "let rows = ok.filter((n) => true)"]], ['unit-sideRead']], //別名亦計
    ['SR11', 'src/domain/domain.mjs', [["        if (srT.line) {", "        if (false) {"]], ['unit-sideRead']], //搜尋地圖不列讀數
    ['SR12', 'src/domain/domain.mjs', [["                lines.push(srT.warn)", "                void 0"]], ['unit-sideRead']], //輪末摘要不列警示
    ['SR13', 'src/tools/roundDigest.mjs', [["/^側別讀數之警示/", "/^側別讀數之警示X/"]], ['unit-exposure']], //一頁摘要不取警示之列
    ['GD01', 'src/domain/domain.mjs', [["show: !!key && ((!!content && content.id !== key.id) || keyEx.hit)", "show: !!key && (!!content && content.id !== key.id)"]], ['unit-gaugeDual']], //排序鍵最高者為曝險而與內容最高者相同時不列
    ['GD02', 'src/domain/domain.mjs', [["content.id !== key.id) || keyEx.hit)", "content.id === key.id) || keyEx.hit)"]], ['unit-gaugeDual']], //出現之條件反轉
    ['GD03', 'src/domain/domain.mjs', [["let cands = nodes.filter((n) => n.score && Number.isFinite(n.score.S) && !(n.score.flags && n.score.flags.vetoed) && n.evidence && n.evidence.trust === 'trusted')", "let cands = nodes.filter((n) => n.score && Number.isFinite(n.score.S) && !(n.score.flags && n.score.flags.vetoed))"]], ['unit-gaugeDual']], //非可信者亦為候選
    ['GD04', 'src/domain/domain.mjs', [["L.push(`**量尺(並列)**:${gaugeDualText(gd)}", "L.push(`**量尺**:${gaugeDualText(gd)}"]], ['unit-gaugeDual']], //看板之段落之字樣
    ['GD05', 'src/domain/domain.mjs', [["lines.push(`量尺(並列;樹上可信者):${gaugeDualText(gd)}`)", "void 0"]], ['unit-gaugeDual']], //輪末摘要不列並列
    ['GD06', 'src/domain/domain.mjs', [["return (ca === null ? 0 : cb - ca) || (kv(b) - kv(a))", "return (ca === null ? 0 : ca - cb) || (kv(b) - kv(a))"]], ['unit-gaugeDual']], //主鍵取內容最低者
    ['GD07', 'src/domain/domain.mjs', [["return ca === null ? 1 : -1", "return ca === null ? -1 : 1"]], ['unit-gaugeDual']], //無內容之值者排在前
    ['GD08', 'src/domain/domain.mjs', [["cands.sort((a, b) => byContent(rankKeyOf)(a, b) || (a.id < b.id ? -1 : 1))", "void 0"]], ['unit-gaugeDual']], //補位之底不依主鍵
    ['GD09', 'src/domain/domain.mjs', [["let rankBy = rankByRaw === 'content' ? 'content' : 'key'", "let rankBy = rankByRaw ? 'content' : 'key'"]], ['unit-gaugeDual']], //key 亦改主鍵(R-EV-54: 不認之值已於上拒絕)
    ['GD10', 'src/domain/domain.mjs', [["contentValOf(n) === null ? 1 : 0, -(contentValOf(n) === null ? 0 : contentValOf(n)), -kvOf(n)]", "-kvOf(n)]"]], ['unit-gaugeDual']], //看板之次序不依主鍵
    ['GD11', 'src/domain/domain.mjs', [["return ra.reduce((d, x, i) => d || (x - rb[i]), 0)", "return (ra[0] - rb[0]) || (ra[1] - rb[1])"]], ['unit-gaugeDual']], //次序只比前兩項(主鍵之值與次鍵不比)
    ['GD12', 'src/domain/domain.mjs', [["reduce((b, n) => (b === null || byContent(kvOf)(n, b) < 0 ? n : b), null)", "reduce((b, n) => (b === null || kvOf(n) > kvOf(b) ? n : b), null)"]], ['unit-gaugeDual']], //各臂之最佳不依主鍵
    ['GD13', 'src/domain/domain.mjs', [[".sort(byContent(kvOf))[0] || null", ".sort((a, b) => kvOf(b) - kvOf(a))[0] || null"]], ['unit-gaugeDual']], //搜尋地圖之最高不依主鍵
    //  GD14: 規則 R-REC-54 起該句依 rsi.formGate 分兩支(錨點取未開之一支)
    ['GD14', 'src/domain/domain.mjs', [["'**目前「挑選內容(組成對照之超額)最高且可信」之成品與「回測期 S 最高且可信」之成品(並列;同一個者寫一次並註明)**') + '(各列 id、", "'**目前回測期 S 最高且可信之成品**') + '(id、"]], ['unit-gaugeDual']], //做夢更新 state 之句回到改前
    ['GD15', 'src/tools/roundDigest.mjs', [["/^量尺\\(並列/", "/^量尺\\(並列X/"]], ['unit-exposure']], //一頁摘要不取並列之列
    ['GD16', 'src/domain/rankCompare.mjs', [["let den = Math.sqrt((c + d + tx) * (c + d + ty))", "let den = Math.sqrt((c + d) * (c + d))"]], ['unit-gaugeDual']], //τ-b 之分母不計同值之對
    ['GD17', 'src/domain/rankCompare.mjs', [["r[idx[j].i] = (s + e) / 2 + 1", "r[idx[j].i] = s + 1"]], ['unit-gaugeDual']], //同值不取平均名次
    ['GD18', 'src/domain/rankCompare.mjs', [["overlap: topK.filter((x) => inC.has(x.id)).length", "overlap: topK.length"]], ['unit-gaugeDual']], //交集之個數
    //── 成員穩健性之附算與「成員依賴」之提示(MC 系列; 規則 R-REC-51): 判定(verifyMember.mjs)、計畫與寫入(fillPlan.mjs)、執行與併入(domain.mjs)、呈現、命令列與任務書之一句 ──
    ['MC01', 'src/domain/verifyMember.mjs', [["let hit = (md !== null && md < cfg.minRetention) || row.nNeg > cfg.maxNegHalves", "let hit = (md !== null && md <= cfg.minRetention) || row.nNeg > cfg.maxNegHalves"]], ['unit-memberCheck']], //中位恰為門檻者命中
    ['MC02', 'src/domain/verifyMember.mjs', [["let hit = (md !== null && md < cfg.minRetention) || row.nNeg > cfg.maxNegHalves", "let hit = (md !== null && md < cfg.minRetention) || row.nNeg >= cfg.maxNegHalves"]], ['unit-memberCheck']], //負之半庫數恰為上限者命中
    ['MC03', 'src/domain/verifyMember.mjs', [["if (!cfg || !isObj(row) || row.applicable !== true || !isObj(row.retention)) {", "if (!cfg || !isObj(row) || !isObj(row.retention)) {"]], ['unit-memberCheck']], //不適用者仍判
    ['MC04', 'src/domain/verifyMember.mjs', [["let applicable = full !== null && full > 0", "let applicable = full !== null && full >= 0"]], ['unit-memberCheck']], //全庫之內容為 0 者適用
    ['MC05', 'src/domain/verifyMember.mjs', [["let kindOf = (m) => (activeOf(m) && recentDiagOf(m) ? 'recent' : 'builtin')", "let kindOf = (m) => 'builtin'"]], ['unit-memberCheck']], //內容之種類恆為內建
    ['MC06', 'src/domain/verifyMember.mjs', [["nNeg: hs.filter((h) => h.eqYrMean !== null && h.eqYrMean < 0).length", "nNeg: hs.filter((h) => h.eqYrMean !== null && h.eqYrMean <= 0).length"]], ['unit-memberCheck']], //相位平均恰為 0 者計為負
    ['MC07', 'src/domain/verifyMember.mjs', [["(s[k / 2 - 1] + s[k / 2]) / 2", "s[k / 2]"]], ['unit-memberCheck']], //偶數個之中位取上中位
    ['MC08', 'src/domain/verifyMember.mjs', [["min: rs.length ? Math.min(...rs) : null", "min: rs.length ? Math.max(...rs) : null"]], ['unit-memberCheck']], //最小取最大
    ['MC09', 'src/domain/verifyMember.mjs', [["        if (o.salts.length === 0) {", "        if (false) {"]], ['unit-memberCheck']], //鹽為空陣列不關閉
    ['MC10', 'src/domain/verifyMember.mjs', [["nullDraws: nd !== null ? nd : (rd !== null ? rd : 32),", "nullDraws: nd !== null ? nd : 32,"]], ['unit-memberCheck']], //抽數不取 replicaNullDraws
    ['MC11', 'src/domain/verifyMember.mjs', [["salts = [...new Set(xs)]", "salts = xs"]], ['unit-memberCheck']], //鹽不去重
    ['MC12', 'src/domain/verifyMember.mjs', [["let ld = sc.flags && typeof sc.flags.trainLadder === 'number' ? sc.flags.trainLadder : sc.ladder", "let ld = sc.ladder"]], ['unit-memberCheck']], //合格不看評估期之階梯
    ['MC13', 'src/domain/verifyMember.mjs', [["if (!cfg || !sc || (sc.flags && sc.flags.vetoed)) {", "if (!cfg || !sc) {"]], ['unit-memberCheck']], //被否決者亦合格
    ['MC14', 'src/domain/verifyMember.mjs', [["typeof mb.selHash === 'string' && mb.selHash === sel ? mb.row : null", "typeof mb.selHash === 'string' ? mb.row : null"]], ['unit-memberCheck']], //樹上之讀數不核正本之選集指紋
    ['MC15', 'src/domain/fillPlan.mjs', [[" && v(a, 'member') === v(b, 'member')", ""]], ['unit-memberCheck']], //快取之鍵不比 member
    ['MC16', 'src/domain/fillPlan.mjs', [["&& isObj(fM.row) && canonOk(fM, isStr(n.selHash) ? n.selHash : null)", "&& isObj(fM.row)"]], ['unit-memberCheck']], //不核正本之選集指紋
    ['MC17', 'src/domain/fillPlan.mjs', [["let kM = mElig && mElig.has(n.id) ?", "let kM = mElig ?"]], ['unit-memberCheck']], //不合格者亦計畫
    ['MC18', 'src/domain/fillPlan.mjs', [["    if (needM0 && (deferM || !inT)) {\n            blMember.push(n.id)", "    if (needM0 && deferM) {\n            blMember.push(n.id)"]], ['unit-memberCheck']], //範圍外者不入待補算
    ['MC19', 'src/domain/fillPlan.mjs', [["isObj(k.member) && (!isObj(only) || only.member === true)", "isObj(k.member)"]], ['unit-memberCheck']], //只取之項目不及 member
    ['MC20', 'src/domain/fillPlan.mjs', [[": (p && isObj(p.member) ? { member: p.member } : {})),", ": {}),"]], ['unit-memberCheck']], //補算檔不沿用前次之成員穩健性
    ['MC21', 'src/domain/fillPlan.mjs', [["return f && sameKey(f.key, key) && isObj(f.row) && canonOk(f, canonSel) ? { at: f.at, row: f.row, canon:", "return f && isObj(f.row) && canonOk(f, canonSel) ? { at: f.at, row: f.row, canon:"]], ['unit-memberCheck']], //現行之值不核鍵(鹽改變仍補回)
    ['MC22', 'src/domain/fillPlan.mjs', [["let res = all.filter((x) => !(x.member !== undefined && x.time === undefined && x.postfit === null && extN(x) === 0))", "let res = all"]], ['unit-memberCheck']], //只有成員穩健性者計入首列
    ['MC23', 'src/domain/fillPlan.mjs', [["    if (pre) {\n        return out\n    }", "    if (false) {\n        return out\n    }"]], ['unit-memberCheck']], //派做夢之前之一次照列待補算
    ['MC24', 'src/domain/fillPlan.mjs', [["if (nPf || exParts.length || nMem || nTime) {", "if (nPf || exParts.length || nTime) {"]], ['unit-memberCheck']], //只有成員穩健性之待補算者不列
    ['MC25', 'src/domain/domain.mjs', [["let isEvalHint = (s) => isTwoHint(s) || isExposureHint(s) || isMemberHint(s)", "let isEvalHint = (s) => isTwoHint(s) || isExposureHint(s)"]], ['unit-memberCheck']], //重掃與重產不替換成員依賴之提示
    ['MC26', 'src/domain/domain.mjs', [["let mh = n && n.status === 'executed' ? memberHintOfNode(n) : null", "let mh = null"]], ['unit-memberCheck']], //判定之入口不併成員依賴之提示
    ['MC27', 'src/domain/domain.mjs', [["let hint = selAt !== null && selAt === selNow ? memberHintOf(mb.row, mcfg) : null", "let hint = null"]], ['unit-memberCheck']], //併入時不寫提示
    ['MC28', 'src/domain/domain.mjs', [["d.harness.notes : []).filter((s) => !String(s).startsWith(MEMBER_HEAD))", "d.harness.notes : [])"]], ['unit-memberCheck']], //迴圈判讀之舊列不取代
    ['MC29', 'src/domain/domain.mjs', [["member: { at: mb.at, row: mb.row, selHash: selAt }", "member: { at: mb.at, row: mb.row, selHash: null }"]], ['unit-memberCheck']], //樹之讀數不記選集指紋
    ['MC30', 'src/domain/domain.mjs', [["                    if (!okDoc || !okTree) {", "                    if (false) {"]], ['unit-memberCheck']], //不補回
    ['MC31', 'src/domain/domain.mjs', [["!isObjF(o.member) || o.member.tag !== tag)", "!isObjF(o.member))"]], ['unit-memberCheck']], //不核半庫之標記
    ['MC32', 'src/domain/domain.mjs', [["                        break\n                    }\n                    halves.push({ tag, n: o.member.n, metrics: o.metrics })", "                    }\n                    halves.push({ tag, n: o.member.n, metrics: o.metrics })"]], ['unit-memberCheck']], //失敗不即止
    ['MC33', 'src/domain/domain.mjs', [["'--ext-only', RECENT_DIAG, '--member', tag,", "'--member', tag,"]], ['unit-memberCheck']], //半庫之評估不限載入之診斷
    ['MC34', 'src/domain/domain.mjs', [["cur.member = fo.member === true && x.member === 'failed'", "cur.member = false"]], ['unit-memberCheck']], //強制重算之失敗不續為強制
    ['MC35', 'src/domain/domain.mjs', [["...(v.time === true ? { time: true } : {}), ...(v.member === true ? { member: true } : {}) }\n        return Object", "...(v.time === true ? { time: true } : {}) }\n        return Object"]], ['unit-memberCheck']], //待重試之 force 不帶 member
    ['MC36', 'src/domain/domain.mjs', [["let eligible = nodes.map((x) => x.id).filter((id) => memberEligibleOf(rsi.store.getNode(id), mcfg))", "let eligible = nodes.map((x) => x.id)"]], ['unit-memberCheck']], //不篩合格者
    ['MC37', 'src/domain/domain.mjs', [["let anyMember = nodes.some((n) => memberRowOfTree(n) !== null)", "let anyMember = true"]], ['unit-memberCheck']], //看板無讀數者亦加欄
    ['MC38', 'src/domain/domain.mjs', [["return `;成員保持率 ${v}", "return '' && `;成員保持率 ${v}"]], ['unit-memberCheck']], //搜尋地圖不註記
    ['MC39', 'src/domain/pickStore.mjs', [["let memberOn = fillOn && [...fills.values()].some(", "let memberOn = fillOn || [...fills.values()].some("]], ['unit-memberCheck']], //補算檔皆無此項亦帶 member 之鍵
    ['MC40', 'src/cli/rsi.mjs', [["member: !process.argv.includes('--no-member'), time: true }", "member: true, time: true }"]], ['unit-memberCheck']], //--no-member 無作用
    ['MC41', 'src/domain/texts.mjs', [["迴圈之讀數:合格之新成品於派做夢之前已以隨機半庫重跑 —— 命中者 §1 之「迴圈檢查」列「提示(成員依賴)」,其餘見節點文件之迴圈判讀之「成員穩健性」一列;無迴圈之讀數者以 `--member` 自行核對。", ""]], ['unit-memberCheck']], //任務書之一句不指向迴圈之讀數
    ['MC42', 'src/domain/domain.mjs', [["memberHit = memberHintOf(mrow, mcfg) !== null", "memberHit = false"]], ['unit-memberCheck']], //摘要之命中數
    //── 附算之時點(PD 系列; 規則 R-REC-51 ⑤): 求解窗後段與成員穩健性於派做夢之前、同一項每輪至多一次、待重試與不重試之失敗之紀錄每輪記一次 ──
    ['PD01', 'src/domain/domain.mjs', [["if (autoFillOf(st.rsi) && nodeIds.length) {", "if (false) {"]], ['unit-memberCheck']], //不於派做夢之前附算
    ['PD02', 'src/domain/domain.mjs', [["...(skip ? { skip, prior: preFill } : {}),", ""]], ['unit-memberCheck']], //做夢之後重做同一項
    ['PD03', 'src/domain/domain.mjs', [["...(skip ? { skip, prior: preFill } : {}),", "...(skip ? { skip } : {}),"]], ['unit-memberCheck']], //派做夢之前之失敗不入紀錄
    ['PD04', 'src/domain/domain.mjs', [["let resB = preRun ? [] : (pr ? mergeRes(results, pr.results) : results)", "let resB = pr ? mergeRes(results, pr.results) : results"]], ['unit-memberCheck']], //派做夢之前之一次亦記 ⇒ 一輪記兩次
    ['PD05', 'src/domain/domain.mjs', [["postfit: x.postfit !== null ? x.postfit : p.postfit,", "postfit: x.postfit,"]], ['unit-fillBacklog']], //合併不取派做夢之前之求解窗後段之結果(不重試之失敗之指紋缺該項)
    ['PD06', 'src/domain/fillPlan.mjs', [["${pre ? '附算(派做夢之前;求解窗後段;佐證,不改 S)' : '附算(求解窗後段與擴充診斷;佐證,不改 S)'}", "${'附算(求解窗後段與擴充診斷;佐證,不改 S)'}"]], ['unit-memberCheck']], //派做夢之前之一次之首列之字樣
    ['PD07', 'src/domain/domain.mjs', [["...(preSum ? { fill: { preDream: preSum, ...(msF ? { member: msF } : {}) } } : {})", ""]], ['unit-fillRevise']], //做夢未交付時不回傳派做夢之前之附算
    ['PD08', 'src/domain/domain.mjs', [["...(preSum ? { preDream: preSum } : {}), ...(ms ? { member: ms } : {})", "...(ms ? { member: ms } : {})"]], ['unit-fillRun']], //fill 不帶 preDream
    ['PD09', 'src/domain/domain.mjs', [["let pf = t.postfit && !(skipPf && skipPf.has(t.nodeId))", "let pf = t.postfit"]], ['unit-memberCheck']], //skip 不作用於求解窗後段
    ['PD10', 'src/domain/domain.mjs', [["postfit: true, ext: false, member: true, storeAfter: false, source: 'round', stage: 'preDream'", "postfit: true, ext: true, member: true, storeAfter: false, source: 'round', stage: 'preDream'"]], ['unit-memberCheck']], //擴充診斷亦移到派做夢之前
    ['PD11', 'src/domain/domain.mjs', [["let keepPr = (x) => liveIds.has(x.nodeId) && (carriedIds === null || carriedIds.has(x.nodeId))", "let keepPr = (x) => liveIds.has(x.nodeId)"]], ['unit-memberCheck']], //prior 之併入不限於 skip 所列者(重做者之舊失敗併入新成品)
    ['PD12', 'src/domain/domain.mjs', [["let keepPr = (x) => liveIds.has(x.nodeId) && (carriedIds === null || carriedIds.has(x.nodeId))", "let keepPr = (x) => carriedIds === null || carriedIds.has(x.nodeId)"]], ['unit-memberCheck']], //prior 之併入不核仍在樹上(做夢刪除者之舊失敗併入)
    //── 「有內容」之單一定義(HC 系列; 規則 R-REC-49 ⑤): 並列、主鍵、補位之底、估法之候選 ──
    ['HC01', 'src/domain/domain.mjs', [["let c = contentOf(n); return c && hasContentNode(n) ? c.v : null", "let c = contentOf(n); return c ? c.v : null"]], ['unit-gaugeContent']], //主鍵與並列不看「有內容」(改前)
    ['HC02', 'src/domain/domain.mjs', [["anyValue: !content && cands.some((n) => contentOf(n) !== null)", "anyValue: false"]], ['unit-gaugeContent']], //並列之註記不分兩種情形
    ['HC03', 'src/domain/domain.mjs', [["let hasContent = (n) => hasContentOf(n, pMax, contentTimeP())", "let hasContent = (n) => contentOf(n) !== null"]], ['unit-gaugeContent']], //搜尋地圖之「有內容」與單一定義不同
    ['HC04', 'src/domain/domain.mjs', [["let noValueWhy = (n) => (contentOf(n) ? '不符「有內容」' : '無其值')", "let noValueWhy = () => '無其值'"]], ['unit-gaugeContent']], //註記不分「不符」
    ['HC05', 'src/tools/rankCompare.mjs', [["    .filter((n) => Pk.hasContent(n))", "    .filter(() => true)"]], ['unit-gaugeContent']], //估法之候選不看「有內容」
    ['VZ08', 'src/domain/domain.mjs', [["let mcfg = memberCfgOfSt(st)", "let mcfg = memberCfgOfSt(st) //minRetention"]], ['unit-verifyZone']], //領域內嵌成員依賴之門檻之名(判定與門檻須只在禁區內之檔)
    //── 排程第 593 項之修正輪(tad206b; 主控之裁定): 快取之鍵併近期活躍度版之診斷之雜湊、做夢未交付之字樣、任務書之一句隨設定、實數鍵收數字字串(MD 系列; 規則 R-REC-51)──
    ['MD01', 'src/domain/fillPlan.mjs', [[", ...(dep ? { diag: diag === undefined ? null : diag } : {}) })", " })"]], ['unit-memberCheck']], //讀數依診斷者之鍵不帶診斷之雜湊(診斷改寫不重算)
    ['MD02', 'src/domain/fillPlan.mjs', [["&& mRecent && mRecent.has(n.id))", "&& mRecent)"]], ['unit-memberCheck']], //recent 所列者與否皆帶診斷之雜湊(不依者亦因診斷改寫而重算)
    ['MD03', 'src/domain/fillPlan.mjs', [["let deferM = needM0 && dep", "let deferM = false && needM0 && dep"]], ['unit-memberCheck']], //正本之診斷值過時者不延後(全庫之值與各半之值不同版而照算)
    ['MD04', 'src/domain/fillPlan.mjs', [["dh !== null && !names.includes(mDiag) && !extCurrent(n, mDiag,", "dh !== null && !extCurrent(n, mDiag,"]], ['unit-memberCheck']], //本次補該診斷者亦延後(不與診斷之補算同一任務)
    ['MD05', 'src/domain/fillPlan.mjs', [["&& !extCurrent(n, mDiag, {", "&& extCurrent(n, mDiag, {"]], ['unit-memberCheck']], //延後之判準反向(現行者延後、過時者照算)
    ['MD06', 'src/domain/fillPlan.mjs', [["if (needM0 && (deferM || !inT)) {", "if (needM0 && !inT) {"]], ['unit-memberCheck']], //延後者不列入待補算
    ['MD07', 'src/domain/fillPlan.mjs', [["if (!needM0 && !needT0) {\n                nCurrent++\n            }\n            continue", "nCurrent++\n            continue"]], ['unit-memberCheck']], //延後者計為現行
    ['MD08', 'src/domain/fillPlan.mjs', [[", ...(k.member.diag === undefined ? [] : [k.member.diag])]", "]"]], ['unit-memberCheck']], //待算之鍵之正規字串不含診斷之雜湊(診斷改寫後之同一失敗被當成重跑結果相同)
    ['MD09', 'src/domain/verifyMember.mjs', [["m.sel.sigPerPick >= 2 * m.null.sigPerPick", "m.sel.sigPerPick > 2 * m.null.sigPerPick"]], ['unit-memberCheck']], //依診斷之判準之邊界(恰為 2 倍亦是)
    ['MD10', 'src/domain/domain.mjs', [["recent: eligible.filter((id) => memberRecentCapableOf(rsi.store.getNode(id))), diagName: RECENT_DIAG }", "recent: [], diagName: RECENT_DIAG }"]], ['unit-memberCheck']], //計畫不給依診斷者(鍵恆不帶診斷之雜湊)
    ['MD11', 'src/domain/domain.mjs', [["mrow = memberRowOf(diagNew ? { ...cm, ext: { ...(isObjF(cm.ext) ? cm.ext : {}), [RECENT_DIAG]: diagNew } } : cm, halves, mcfg)", "mrow = memberRowOf(cm, halves, mcfg)"]], ['unit-memberCheck']], //全庫之值取樹上之舊版診斷值(與各半之現行診斷不同版)
    ['MD12', 'src/domain/domain.mjs', [["if (memberDep && task.ext.includes(RECENT_DIAG) && !diagNew) {", "if (false) {"]], ['unit-memberCheck']], //同任務之診斷補算失敗仍算讀數
    ['MD13', 'src/domain/domain.mjs', [["dep: memberRecentCapableOf(rsi.store.getNode(n.id)), diag: dgHash === undefined ? null : dgHash }", "dep: false }"]], ['unit-memberCheck']], //節點文件之補回之鍵不帶診斷之雜湊(與計畫之鍵不同 ⇒ 補回不成)
    ['MD14', 'src/domain/verifyMember.mjs', [["let numOf = (v) => (isenum(v) ? Number(v) : null)", "let numOf = fin"]], ['unit-memberCheck']], //實數鍵不收數字字串(改前)
    ['MD15', 'src/domain/verifyMember.mjs', [["let numOf = (v) => (isenum(v) ? Number(v) : null)", "let numOf = (v) => (isenum(v) ? v : null)"]], ['unit-memberCheck']], //實數鍵通過後仍用原字串(跨套件規格 K4)
    ['MD16', 'src/domain/verifyExposure.mjs', [["isenum(o.minShift, { gt: 0, max: 1 }) ? Number(o.minShift) : EXPOSURE_DEFAULT.minShift", "typeof o.minShift === 'number' && Number.isFinite(o.minShift) && o.minShift > 0 && o.minShift <= 1 ? o.minShift : EXPOSURE_DEFAULT.minShift"]], ['unit-exposure']], //minShift 不收數字字串(改前)
    ['MD17', 'src/domain/verifyExposure.mjs', [["? Number(o.minShift) :", "? o.minShift :"]], ['unit-exposure']], //minShift 通過後仍用原字串
    ['MD18', 'src/domain/verifyExposure.mjs', [["{ gt: 0, max: 1 }", "{ max: 1 }"]], ['unit-exposure']], //minShift 之下界不排除 0
    ['MD19', 'src/domain/verifyExposure.mjs', [["{ gt: 0, max: 1 }", "{ gt: 0 }"]], ['unit-exposure']], //minShift 之上界不限 1
    ['MD20', 'src/domain/texts.mjs', [["let memberOn = autoFillOn && memberCfgOfSt(st) !== null", "let memberOn = true"]], ['unit-memberCheck']], //任務書之一句不隨設定(改前)
    ['MD21', 'src/domain/texts.mjs', [["let memberOn = autoFillOn && memberCfgOfSt(st) !== null", "let memberOn = memberCfgOfSt(st) !== null"]], ['unit-memberCheck']], //一句不隨 autoFill 關閉而略去
    ['MD22', 'src/domain/texts.mjs', [["let memberOn = autoFillOn && memberCfgOfSt(st) !== null", "let memberOn = autoFillOn"]], ['unit-memberCheck']], //一句不隨 memberCheck 關閉而略去
    ['MD23', 'src/domain/fillPlan.mjs', [["!(rsiCfg && rsiCfg.autoFill === false)", "!(rsiCfg && rsiCfg.autoFill == false)"]], ['unit-memberCheck']], //autoFill 之判定寬鬆(0、空字串亦視為關閉)
    ['MD24', 'src/domain/fillPlan.mjs', [["let retryText = typeof retryAt === 'string' && retryAt !== '' ? retryAt :", "let retryText = false ? retryAt :"]], ['unit-memberCheck']], //重試時機之字樣不可取代
    ['MD25', 'src/domain/fillPlan.mjs', [[";失敗者(${retryText}):${strTruncate(badM.map(", ";失敗者(${r.source === 'round' ? '下一次輪末重試' : '再執行補算工具時重試'}):${strTruncate(badM.map("]], ['unit-memberCheck']], //成員穩健性一列之重試時機字樣不可取代
    ['MD26', 'src/domain/domain.mjs', [["{ stage: 'preDream', retryAt: '做夢未交付,未記入待重試;補做夢時重算' }", "{ stage: 'preDream' }"]], ['unit-memberCheck']], //做夢未交付時摘要列之字樣不改
    ['MD27', 'src/domain/domain.mjs', [["if (autoFillOf(st.rsi)) {", "if (true) {"]], ['unit-memberCheck']], //做夢之後之附算不隨 autoFill 關閉而略去
    ['MD28', 'src/domain/domain.mjs', [["task.keys.member.diag !== undefined)", "false)"]], ['unit-memberCheck']], //不辨讀數依診斷之任務(同任務之診斷值不取用、補算失敗不攔)
    //── 命令列旗標之等號寫法(排程第 590 項; cfg.mjs 之 eqFlagMsgOf 與 CLI_FLAGS、各進入檔之接線) ──
    ['TQ01', 'src/cfg.mjs', [["a.startsWith('--') && a.includes('='))", "a.startsWith('--'))"]], ['unit-cliEqFlags']], //凡 -- 起首者皆拒(不論有無等號)
    ['TQ02', 'src/cfg.mjs', [["a.startsWith('--') && a.includes('='))", "a.includes('='))"]], ['unit-cliEqFlags']], //凡含等號者皆拒(含值內含等號、單橫線之引數)
    ['TQ03', 'src/cfg.mjs', [["typeof a === 'string' && a.startsWith('--')", "a.startsWith('--')"]], ['unit-cliEqFlags']], //非字串之元素致 TypeError
    ['TQ04', 'src/cfg.mjs', [["    let nm = nameOf(a)\n    if (!known(nm)) {", "    let nm = nameOf(a)\n    if (false) {"]], ['unit-cliEqFlags']], //未列之旗標(含原型之名稱)亦以其名稱寫入訊息(回顯輸入)
    ['TQ05', 'src/cfg.mjs', [["    return flags[nm] === null ? ", "    return flags[nm] !== null ? "]], ['unit-cliEqFlags']], //布林旗標與帶值旗標之訊息互換
    ['TQ06', 'src/cfg.mjs', [["        if (pickEq !== null) {\n            break\n        }", "        if (false) {\n            break\n        }"]], ['unit-cliEqFlags']], //優先序之旗標: 最後一個所列者勝(而非第一個)
    ['TQ07', 'src/cfg.mjs', [["    let nameOf = (a) => a.slice(2, a.indexOf('='))\n    let known = (nm) => Object.prototype.hasOwnProperty.call(flags, nm)", "    let nameOf = (a) => a.slice(2, a.indexOf('='))\n    let known = (nm) => (nm in flags)"]], ['unit-cliEqFlags']], //原型之名稱(constructor、__proto__…)被當作已列之旗標
    ['TQ08', 'src/cfg.mjs', [["let a = pickEq !== null ? pickEq : eqs[0]", "let a = eqs[0]"]], ['unit-cliEqFlags']], //不採優先序
    ['TQ09', 'src/cfg.mjs', [["a.slice(2, a.indexOf('='))", "a.slice(2)"]], ['unit-cliEqFlags']], //旗標名含 =值(皆被當作未列之旗標)
    ['TQ10', 'src/cli/eval.mjs', [["    if (argMsg !== null) {", "    if (false) {"]], ['unit-cliEqFlags']], //g_eval.mjs 不檢查
    ['TQ11', 'src/cli/backtest.mjs', [["    if (argMsg !== null) {", "    if (false) {"]], ['unit-cliEqFlags']], //g_backtest.mjs 不檢查
    ['TQ12', 'src/cli/build.mjs', [["    if (argMsg !== null) {", "    if (false) {"]], ['unit-cliEqFlags']], //g_build.mjs 不檢查
    ['TQ13', 'src/cli/rsi.mjs', [["    if (argMsg !== null) {", "    if (false) {"]], ['unit-cliEqFlags']], //g_rsi.mjs 不檢查
    ['TQ14', 'src/cli/toolbox.mjs', [["    if (argMsg !== null) {", "    if (false) {"]], ['unit-cliEqFlags']], //g_toolbox.mjs 不檢查
    ['TQ15', 'src/cli/launch.mjs', [["    if (argMsg !== null) {", "    if (false) {"]], ['unit-cliEqFlags']], //g_launch.mjs 不檢查
    ['TQ16', 'src/cfg.mjs', [["        'tie-salt': '<N>',\n", ""]], ['unit-cliEqFlags']], //表內缺旗標(盤點與訊息皆不合)
    ['TQ17', 'src/cfg.mjs', [["        'no-log': null,\n", "        'no-log': '<x>',\n"]], ['unit-cliEqFlags']], //布林旗標被當作帶值者(訊息不合)
    ['TQ18', 'src/cli/eval.mjs', [["phasesList = cfgListOf(String(phasesArg).split(','), null, '--phases', 'nonNegNum')", "phasesList = String(phasesArg).split(',').map((x) => Number(x))"]], ['unit-cliEqFlags']], //--phases 回到 Number(x) 之隱式轉換(非數字為 NaN)
    ['TQ19', 'src/cli/eval.mjs', [["        wholeBarsOf(phasesList, L.barsPerDay, '--phases', 'a non-negative')", "        void 0"]], ['unit-cliEqFlags']], //--phases 不核對與每日棒數之積
    ['TQ20', 'src/cli/eval.mjs', [["Number.isSafeInteger(seedArg)", "Number.isFinite(seedArg)"]], ['unit-cliEqFlags']], //--seed 收小數(評估器之種子須為整數 ⇒ 於評估中才拋)
    ['TQ21', 'src/cli/eval.mjs', [["Number.isSafeInteger(tieArg)", "Number.isFinite(tieArg)"]], ['unit-cliEqFlags']], //--tie-salt 收小數
    ['TQ22', 'src/cli/eval.mjs', [["    evRun = evalRunNumsOf(st.eval, 'eval')\n", "    evRun = { seed: 1 }\n"]], ['unit-cliEqFlags']], //命令列不用設定之種子(字串之種子 / 設定之種子失效)
    ['TQ23', 'src/cli/backtest.mjs', [["    evRun = evalRunNumsOf(st.eval, 'eval')\n", "    evRun = { seed: st.eval.seed }\n"]], ['unit-evalRunNums']], //g_backtest.mjs 之種子取設定之原值(字串之種子 + i 為字串相接)
    //── settings.eval 之執行面之數字、硬上限、相位與地平線(排程第 595 項; cfgNum.mjs、barGrid.mjs、evalCore.mjs、score.mjs 與各使用處) ──
    ['VN01', 'src/eval/cfgNum.mjs', [["int: ['an integer', {}, true],", "int: ['an integer', {}, false],"]], ['unit-evalRunNums']], //種子與鹽收小數
    ['VN02', 'src/eval/cfgNum.mjs', [["    seed: [1, 'int'],", "    seed: [2, 'int'],"]], ['unit-evalRunNums']], //種子之預設
    ['VN03', 'src/eval/cfgNum.mjs', [["    tieSalt: [0, 'int'],", "    tieSalt: [1, 'int'],"]], ['unit-evalRunNums']], //同分次序之鹽之預設
    ['VN04', 'src/eval/cfgNum.mjs', [["    replicaNullDraws: [32, 'nonNegInt'],", "    replicaNullDraws: [16, 'nonNegInt'],"]], ['unit-evalRunNums']], //重放之虛無抽數之預設
    ['VN05', 'src/eval/cfgNum.mjs', [["    timeoutSec: [900, 'timerSec'],", "    timeoutSec: [900, 'nonNegNum'],"]], ['unit-evalRunNums']], //逾時收 0 且無上限
    ['VN06', 'src/eval/cfgNum.mjs', [["    geoTp: [3, 'posInt'],", "    geoTp: [3, 'nonNegInt'],"]], ['unit-evalRunNums']], //止盈等分數收 0
    ['VN07', 'src/eval/cfgNum.mjs', [["    geoSl: [3, 'posInt'],", "    geoSl: [4, 'posInt'],"]], ['unit-evalRunNums']], //止損等分數之預設
    ['VN08', 'src/eval/cfgNum.mjs', [["    replicaSeeds: [0, 'nonNegInt'],", "    replicaSeeds: [0, 'posInt'],"]], ['unit-evalRunNums']], //重放次數不收 0
    ['VN09', 'src/eval/cfgNum.mjs', [["    if (!Array.isArray(spec)) {", "    if (false) {"]], ['unit-evalRunNums']], //單一鍵之取值不核對鍵名(原型之名稱)
    ['VN10', 'src/eval/cfgNum.mjs', [["let EVAL_LIMITS = { monthlyOrders: 400, peakHold: 50 }", "let EVAL_LIMITS = { monthlyOrders: 400, peakHold: 60 }"]], ['unit-evalRunNums']], //硬上限之預設
    ['VN11', 'src/eval/cfgNum.mjs', [["let rd = subOf(sectOf(ev, who), who, 'limits', Object.keys(EVAL_LIMITS))", "let rd = Array.isArray(ev && ev.limits) ? sectOf({}, who) : subOf(sectOf(ev, who), who, 'limits', Object.keys(EVAL_LIMITS))"]], ['unit-evalRunNums']], //eval.limits 收陣列
    ['VN12', 'src/eval/cfgNum.mjs', [["cfgKeyOf(rd, k, def, 'nonNegNum')", "cfgKeyOf(rd, k, def, 'posNum')"]], ['unit-evalRunNums']], //硬上限不收 0
    ['VN13', 'src/eval/cfgNum.mjs', [["(v.length === 0 && allowEmpty !== true)", "(v.length === 0 && false)"]], ['unit-evalRunNums']], //相位之清單收空陣列
    ['VN14', 'src/eval/cfgNum.mjs', [["        if (x === undefined || x === null) {\n            throw new Error(`invalid ${where}[${i}]", "        if (x === undefined) {\n            throw new Error(`invalid ${where}[${i}]"]], ['unit-evalRunNums']], //清單之元素為 null 者當作 0
    ['VN15', 'src/eval/barGrid.mjs', [["    if (phases !== null) {", "    if (false) {"]], ['unit-evalRunNums']], //相位不核對與每日棒數之積
    ['VN16', 'src/eval/barGrid.mjs', [["    if (horizons !== null) {", "    if (false) {"]], ['unit-evalRunNums']], //地平線不核對與每日棒數之積
    ['VN17', 'src/eval/barGrid.mjs', [["    evalRunNumsOf(st && st.eval, 'eval')\n", "    void 0\n"]], ['unit-evalRunNums']], //組裝時之預檢不檢執行面之數字
    ['VN18', 'src/eval/barGrid.mjs', [["    evalLimitsOf(st && st.eval, 'eval')\n", "    void 0\n"]], ['unit-evalRunNums']], //組裝時之預檢不檢硬上限
    ['VN19', 'src/eval/barGrid.mjs', [["    evalListsOf(st && st.eval, bpd, 'eval')\n", "    void 0\n"]], ['unit-evalRunNums']], //組裝時之預檢不檢相位與地平線
    ['VN20', 'src/eval/evalCore.mjs', [["let seed = cfgKeyOf(rdOpt, 'seed', cfgRun.seed, 'int')", "let seed = opt.seed === undefined ? cfg.seed : opt.seed"]], ['unit-evalRunNums']], //種子取原值(字串相接)
    ['VN21', 'src/eval/evalCore.mjs', [["let tieSalt = cfgRun.tieSalt", "let tieSalt = Number.isInteger(cfg.tieSalt) ? cfg.tieSalt : 0"]], ['unit-evalRunNums']], //同分次序之鹽取原值(字串之鹽失效)
    ['VN22', 'src/eval/evalCore.mjs', [["let nTp = cfgRun.geoTp", "let nTp = cfg.geoTp === undefined ? 3 : cfg.geoTp"]], ['unit-evalRunNums']], //止盈等分數取原值
    ['VN23', 'src/eval/evalCore.mjs', [["let nSl = cfgRun.geoSl", "let nSl = cfg.geoSl === undefined ? 3 : cfg.geoSl"]], ['unit-evalRunNums']], //止損等分數取原值
    ['VN24', 'src/eval/evalCore.mjs', [["phases = cfgLists.phases || [0, 1, 2, 3, 4, 5, 6]", "phases = cfg.phases || [0, 1, 2, 3, 4, 5, 6]"]], ['unit-evalRunNums']], //設定之相位取原值
    ['VN25', 'src/eval/evalCore.mjs', [["horizons = cfgLists.horizons || [1, 3, 7, 14, 30]", "horizons = cfg.horizons || [1, 3, 7, 14, 30]"]], ['unit-evalRunNums']], //設定之地平線取原值
    ['VN26', 'src/eval/evalCore.mjs', [["            wholeBarsOf(phases, bpd, 'opt.phases', 'a non-negative')", "            void 0"]], ['unit-evalRunNums']], //opt.phases 不核對與每日棒數之積
    ['VN27', 'src/eval/evalCore.mjs', [["            wholeBarsOf(horizons, bpd, 'opt.horizons', 'a positive')", "            void 0"]], ['unit-evalRunNums']], //opt.horizons 不核對與每日棒數之積
    ['VN28', 'src/eval/evalCore.mjs', [["let cfgRun = evalRunNumsOf(cfg, 'cfg')", "let cfgRun = evalRunNumsOf({}, 'cfg')"]], ['unit-evalRunNums']], //評估器不讀設定之執行面之數字
    ['VN29', 'src/eval/evalCore.mjs', [["let cfgLists = evalListsOf(cfg, bpd, 'cfg')", "let cfgLists = evalListsOf({}, bpd, 'cfg')"]], ['unit-evalRunNums']], //評估器不讀設定之相位與地平線
    ['VN30', 'src/eval/score.mjs', [["    let lim = evalLimitsOf({ limits }, 'eval')", "    let lim = limits"]], ['unit-evalRunNums']], //判讀取硬上限之原值(缺鍵永不否決)
    ['VN31', 'src/domain/texts.mjs', [["    let lim = evalLimitsOf(st.eval, 'eval')", "    let lim = st.eval.limits"]], ['unit-evalRunNums']], //任務書取硬上限之原值
    ['VN32', 'src/tools/initProject.mjs', [["    let lim = evalLimitsOf(ev, 'eval')", "    let lim = ev.limits && typeof ev.limits === 'object' ? ev.limits : {}"]], ['unit-evalRunNums']], //合約之參考版取硬上限之原值(缺鍵寫 undefined)
    ['VN33', 'src/domain/verifyMember.mjs', [["let rd = rdv !== null && rdv >= 1 ? rdv : null", "let rd = rdv"]], ['unit-memberCheck']], //成員穩健性之附算收 0 抽
    ['VN34', 'src/domain/verifyMember.mjs', [["evalRunNumOf(evalCfg, 'replicaNullDraws', 'eval')", "evalRunNumOf(evalCfg, 'replicaSeeds', 'eval')"]], ['unit-memberCheck']], //成員穩健性之附算讀錯鍵
    ['VN35', 'src/domain/verify.mjs', [["        let nRep = evRun.replicaSeeds", "        let nRep = Number.isInteger(st.eval.replicaSeeds) ? st.eval.replicaSeeds : 0"]], ['unit-evalRunNums']], //迴圈之重放次數取原值(字串者不重放)
    ['VN36', 'src/domain/verify.mjs', [["            let seed0 = evRun.seed", "            let seed0 = st.eval.seed === undefined ? 1 : st.eval.seed"]], ['unit-evalRunNums']], //迴圈之重放之種子取原值(seed + i 為字串相接)
    ['VN37', 'src/domain/verify.mjs', [["            let nDraw = evRun.replicaNullDraws", "            let nDraw = Number.isInteger(st.eval.replicaNullDraws) ? st.eval.replicaNullDraws : 32"]], ['unit-evalRunNums']], //迴圈之重放之虛無抽數取原值(字串者用預設)
    ['VN39', 'src/eval/cfgNum.mjs', [["{ gt: 0, max: 2147483 }", "{ gt: 0 }"]], ['unit-evalRunNums']], //逾時無上限(超過 Node 計時器之上限者立即觸發)
    ['VN40', 'src/eval/cfgNum.mjs', [["{ gt: 0, max: 2147483 }", "{ gt: 0, max: 2147482 }"]], ['unit-evalRunNums']], //逾時之上限之邊界(恰 2147483 秒)不收
    ['VN41', 'src/eval/cfgNum.mjs', [["{ gt: 0, max: 2147483 }", "{ min: 0, max: 2147483 }"]], ['unit-evalRunNums']], //逾時收 0(0 毫秒 ⇒ 立即逾時)
    ['VN42', 'src/cli/backtest.mjs', [["typeof seedArg0 === 'number' && Number.isSafeInteger(seedArg0)", "typeof seedArg0 === 'number' && Number.isFinite(seedArg0)"]], ['unit-cliModeFlags']], //g_backtest.mjs 之 --seed 收小數(排程第 595 項之接續: 不合者改為拒收, 檢查移至檔首)
    ['VN43', 'src/cli/backtest.mjs', [["console.log('invalid --seed: must be an integer')\n        process.exit(2)", "console.log('invalid --seed: must be an integer')\n        process.exit(0)"]], ['unit-cliModeFlags']], //g_backtest.mjs 之 --seed 不合者印訊息而離開碼 0(原: 說明後忽略)
    //  VN44、VN45(排程第 606 項改寫: 不合之 --seed / --tie-salt 改為拒收, 原「已忽略」之分支已移除): 檢查不作用 ⇒ 不合者不拒收
    ['VN44', 'src/cli/eval.mjs', [["if (seedArg !== null && !(typeof seedArg === 'number' && Number.isSafeInteger(seedArg))) {", 'if (false) {']], ['unit-cliEqFlags']], //--seed 不合者不拒收
    ['VN45', 'src/cli/eval.mjs', [["if (tieArg !== null && !(typeof tieArg === 'number' && Number.isSafeInteger(tieArg))) {", 'if (false) {']], ['unit-cliEqFlags']], //--tie-salt 不合者不拒收
    ['VN38', 'src/domain/verify.mjs', [["timeoutMs: evRun.timeoutSec * 1000, env: { ...process.env, ARSI_HARNESS: '1' } })\n        let out = readJson(fpOut)", "timeoutMs: evRun.timeoutSec * 100000, env: { ...process.env, ARSI_HARNESS: '1' } })\n        let out = readJson(fpOut)"]], ['unit-evalRunNums']], //重跑之逾時之單位錯
    //── 擴充診斷 api.replaceNull 之 actDays、draws、half(排程第 574 項; 與 fillRandom 同一口徑) ──
    ['AR01', 'src/eval/evalCore.mjs', [["actUse = iseint(oAct) ? NumberCtor(oAct) : NaN", "actUse = Number.isFinite(oAct) ? oAct : 0"]], ['unit-evalRunNums']], //actDays 回到 isFinite 之篩(數字字串被當 0、不合者不拋)
    ['AR02', 'src/eval/evalCore.mjs', [["                    if (!(actUse >= 0)) {", "                    if (false) {"]], ['unit-evalRunNums']], //actDays 收負數
    ['AR03', 'src/eval/evalCore.mjs', [["if (!(drawsUse >= 1 && drawsUse <= REPLACE_DRAWS_MAX)) {", "if (!(drawsUse >= 1)) {"]], ['unit-evalRunNums']], //draws 無上限
    ['AR04', 'src/eval/evalCore.mjs', [["if (!(drawsUse >= 1 && drawsUse <= REPLACE_DRAWS_MAX)) {", "if (!(drawsUse <= REPLACE_DRAWS_MAX)) {"]], ['unit-evalRunNums']], //draws 收 0 與負數
    ['AR05', 'src/eval/evalCore.mjs', [["let drawsUse = Math.max(1, Math.min(REPLACE_DRAWS_MAX, nullDraws || 16))", "let drawsUse = 16"]], ['unit-evalRunNums']], //draws 未給之預設不隨評估之虛無抽數
    ['AR06', 'src/eval/evalCore.mjs', [["const REPLACE_DRAWS_MAX = 64", "const REPLACE_DRAWS_MAX = 63"]], ['unit-evalRunNums']], //draws 之上限少 1
    ['AR07', 'src/eval/evalCore.mjs', [["iseint(oHalf) && NumberCtor(oHalf) >= 0) {", "iseint(oHalf)) {"]], ['unit-evalRunNums']], //half 收負數
    ['AR08', 'src/eval/evalCore.mjs', [["                    halfUse = NumberCtor(oHalf)", "                    halfUse = oHalf"]], ['unit-evalRunNums']], //half 取原值(數字字串於 p + half 為字串相接)
    ['AR09', 'src/eval/evalCore.mjs', [["                let halfUse = 50", "                let halfUse = 40"]], ['unit-evalRunNums']], //half 之預設
    ['AR10', 'src/eval/evalCore.mjs', [["halfUse, g.grp, g.nGroups, actUse, more, withTime ? dayAx : null)", "halfUse, g.grp, g.nGroups, 0, more, withTime ? dayAx : null)"]], ['unit-evalRunNums']], //actDays 未傳入抽樣
    ['AR11', 'src/eval/evalCore.mjs', [["halfUse, g.grp, g.nGroups, actUse, more, withTime ? dayAx : null)", "50, g.grp, g.nGroups, actUse, more, withTime ? dayAx : null)"]], ['unit-evalRunNums']], //half 未傳入抽樣
    //── 命令列旗標之嚴格檢查(排程第 547、590 項之接續; unit-cliStrictFlags): cliMsgOf ──
    ['FS01', 'src/cfg.mjs', [["        if (typeof a !== 'string' || !a.startsWith('--')) {", "        if (false) {"]], ['unit-cliStrictFlags']], //多餘之位置引數 / 值不被偵測(落入未列之旗標)
    ['FS02', 'src/cfg.mjs', [["        if (!known(nm)) {\n            return names.length", "        if (false) {\n            return names.length"]], ['unit-cliStrictFlags']], //未列之旗標不拒
    ['FS03', 'src/cfg.mjs', [["        if (seen.has(nm) && !own.dup.includes(nm)) {", "        if (false) {"]], ['unit-cliStrictFlags']], //單值旗標重複不拒
    ['FS04', 'src/cfg.mjs', [["        if (seen.has(nm) && !own.dup.includes(nm)) {", "        if (seen.has(nm)) {"]], ['unit-cliStrictFlags', 'unit-memberLedger']], //進入檔自己處理重複者(--member、--subset)亦拒為通用之訊息
    ['FS05', 'src/cfg.mjs', [["            if (hasVal) {\n                if (nSeen < nPos) {", "            if (false) {\n                if (nSeen < nPos) {"]], ['unit-cliStrictFlags'], 'equiv'], //布林旗標之後接值不拒(等價變異: 無此分支時該值於下一輪被當成位置引數〔個數已用盡者回同一訊息; 未用盡者算位置引數, 與本分支之結果相同〕)
    ['FS06', 'src/cfg.mjs', [["            if (!(hasVal && enums[nm].includes(v))) {", "            if (false) {"]], ['unit-cliStrictFlags']], //列舉之值不檢
    ['FS07', 'src/cfg.mjs', [["            if (!(hasVal && enums[nm].includes(v))) {", "            if (!hasVal) {"]], ['unit-cliStrictFlags']], //列舉之值只檢有無(集合外之值不拒)
    ['FS08', 'src/cfg.mjs', [["            if (own.noValue.includes(nm)) {\n                if (hasVal) {", "            if (false) {\n                if (hasVal) {"]], ['unit-cliStrictFlags', 'unit-evalNums']], //進入檔自己處理無值者(--null、--member、--subset)亦拒為通用之訊息
    ['FS09', 'src/cfg.mjs', [["        let hasVal = typeof v === 'string' && !v.startsWith('--')", "        let hasVal = typeof v === 'string'"]], ['unit-cliStrictFlags']], //其後之旗標被當成值
    ['FS10', 'src/cfg.mjs', [["            i++\n            continue\n        }\n        //空字串或只有空白之值", "            continue\n        }\n        //空字串或只有空白之值"]], ['unit-cliStrictFlags']], //列舉旗標之值不被吃掉(再被掃為多餘之值)
    ['FS11', 'src/cfg.mjs', [["        i++\n    }\n    //模式 × 旗標(CLI_MODE_FLAGS)", "    }\n    //模式 × 旗標(CLI_MODE_FLAGS)"]], ['unit-cliStrictFlags']], //帶值旗標之值不被吃掉
    ['FS12', 'src/cfg.mjs', [["            if (nSeen < nPos && typeof a === 'string') {", "            if (typeof a === 'string') {"]], ['unit-cliStrictFlags']], //位置引數不限個數
    ['FS13', 'src/cfg.mjs', [["    let eq = eqFlagMsgOf(flags, argv, first)\n    if (eq !== null) {", "    let eq = null\n    if (eq !== null) {"]], ['unit-cliStrictFlags', 'unit-cliEqFlags']], //帶等號者不先檢(落入未列之旗標之通稱)
    ['FS14', 'src/cfg.mjs', [["    eval: { mode: ['quick', 'full'], period: ['backtest', 'train', 'postfit'] },", "    eval: { mode: ['quick', 'full', 'extra'], period: ['backtest', 'train', 'postfit'] },"]], ['unit-cliStrictFlags']], //列舉之集合與格式說明不一致
    ['FS15', 'src/cfg.mjs', [["    rsi: { noValue: ['file'], dup: [] },", "    rsi: { noValue: [], dup: [] },"]], ['unit-cliStrictFlags', 'unit-dreamOnly']], //--file 無值(只做夢輪次)之固定訊息被通用之訊息取代
    ['FS16', 'src/cfg.mjs', [["    eval: { noValue: ['null', 'member', 'subset'], dup: ['member', 'subset'] },", "    eval: { noValue: ['null', 'member', 'subset'], dup: [] },"]], ['unit-cliStrictFlags', 'unit-memberLedger']], //--member、--subset 之重複之固定訊息被通用之訊息取代
    ['FS17', 'src/cfg.mjs', [["'annotate', 'dirtype', 'add'] },\n}", "'annotate', 'add'] },\n}"]], ['unit-cliStrictFlags']], //rsi 之模式少一個(dirtype 被拒)
    ['FS18', 'src/cfg.mjs', [["    backtest: { 'match-sides': ['0', '1'] },", "    backtest: {},"]], ['unit-cliStrictFlags']], //--match-sides 之值不檢
    ['FS20', 'src/cli/build.mjs', [["Number.isSafeInteger(limitArg) && limitArg >= 1)", "Number.isSafeInteger(limitArg) && limitArg >= 0)"]], ['unit-cliStrictFlags']], //--limit 0 收
    ['FS21', 'src/cli/build.mjs', [["typeof limitArg === 'number' && Number.isSafeInteger(limitArg)", "typeof limitArg === 'number' && Number.isFinite(limitArg)"]], ['unit-cliStrictFlags']], //--limit 2.5 收
    ['FS22', 'src/cli/build.mjs', [["if (limitArg !== null && !(typeof", "if (false && !(typeof"]], ['unit-cliStrictFlags']], //--limit 不檢
    ['FS23', 'src/cli/rsi.mjs', [["Number.isSafeInteger(nullArg0) && nullArg0 >= 1)", "Number.isSafeInteger(nullArg0) && nullArg0 >= 0)"]], ['unit-cliStrictFlags']], //--null 0 收
    ['FS24', 'src/cli/rsi.mjs', [["    if ((md === 'fill' || md === 'extfill') && nullArg0 !== null", "    if (md === 'fill' && nullArg0 !== null"]], ['unit-cliStrictFlags']], //extfill 之 --null 不檢
    ['FS25', 'src/cli/rsi.mjs', [["    if ((md === 'fill' || md === 'extfill') && nullArg0 !== null", "    if (md === 'extfill' && nullArg0 !== null"]], ['unit-cliStrictFlags']], //fill 之 --null 不檢
    ['FS26', 'src/cli/rsi.mjs', [["typeof nullArg0 === 'number' && Number.isSafeInteger(nullArg0)", "typeof nullArg0 === 'number' && Number.isFinite(nullArg0)"]], ['unit-cliStrictFlags']], //--null 2.5 收
    ['FS27', 'src/cli/launch.mjs', [["{ positional: 1 }", "{ positional: 2 }"]], ['unit-cliStrictFlags']], //日誌名之後之多餘引數收
    ['FS28', 'src/cli/launch.mjs', [["{ positional: 1 }", "{ positional: 0 }"]], ['unit-cliStrictFlags', 'unit-cliEqFlags']], //日誌名亦拒
    //── 補算之虛無抽數(排程第 547 項①; unit-fillCli): fillDrawsOf ──
    ['ND01', 'src/domain/domain.mjs', [["let fillDrawsOf = (v) => cfgNumOf(v, null, 'opt.nullDraws', 'posInt')", "let fillDrawsOf = (v) => cfgNumOf(v, null, 'opt.nullDraws', 'nonNegInt')"]], ['unit-fillCli']], //0 收(其後之 planFill 以另一訊息拒)
    ['ND02', 'src/domain/domain.mjs', [["let fillDrawsOf = (v) => cfgNumOf(v, null, 'opt.nullDraws', 'posInt')", "let fillDrawsOf = (v) => (Number.isInteger(v) && v > 0 ? v : null)"]], ['unit-fillCli']], //回到原寫法(無效靜默當成未給; 數字字串不收)
    ['ND03', 'src/domain/domain.mjs', [["        nullDraws = fillDrawsOf(nullDraws)\n        let { nodes, skipped } = fillNodesOf()", "        let { nodes, skipped } = fillNodesOf()"]], ['unit-fillCli']], //fillPlanOf 不檢
    ['ND04', 'src/domain/domain.mjs', [["        nullDraws = fillDrawsOf(nullDraws)\n        let t0 = Date.now()", "        let t0 = Date.now()"]], ['unit-fillCli']], //fill 不檢
    ['ND05', 'src/domain/domain.mjs', [["        nullDraws = fillDrawsOf(nullDraws)\n        let all = diagsOf(toolboxDir).map((x) => x.name)", "        let all = diagsOf(toolboxDir).map((x) => x.name)"]], ['unit-fillCli']], //extFill 不檢
    //── settings.backtest 之數值鍵(排程第 547 項①; unit-backtestCfg): backtestCfg ──
    ['BC01', 'src/domain/backtestCfg.mjs', [["cfgKeyOf(b, 'minLadder', 0, 'nonNegInt')", "(Number.isInteger(b.read('minLadder')) ? b.read('minLadder') : 0)"]], ['unit-backtestCfg']], //minLadder 回到原寫法
    ['BC02', 'src/domain/backtestCfg.mjs', [["cfgKeyOf(b, 'replicas', 3, 'posInt')", "(Number.isInteger(b.read('replicas')) && b.read('replicas') >= 1 ? b.read('replicas') : 3)"]], ['unit-backtestCfg']], //replicas 回到原寫法
    ['BC03', 'src/domain/backtestCfg.mjs', [["cfgKeyOf(b, 'nullDraws', 64, 'nonNegInt')", "(Number.isInteger(b.read('nullDraws')) ? b.read('nullDraws') : 64)"]], ['unit-backtestCfg']], //nullDraws 回到原寫法
    ['BC04', 'src/domain/backtestCfg.mjs', [["cfgKeyOf(b, 'timeoutSec', 1200, 'timerSec')", "(b.read('timeoutSec') || 1200)"]], ['unit-backtestCfg']], //timeoutSec 回到原寫法
    ['BC05', 'src/domain/backtestCfg.mjs', [["cfgKeyOf(b, 'replicas', 3, 'posInt')", "cfgKeyOf(b, 'replicas', 3, 'nonNegInt')"]], ['unit-backtestCfg']], //replicas 收 0
    ['BC06', 'src/domain/backtestCfg.mjs', [["cfgKeyOf(b, 'nullDraws', 64, 'nonNegInt')", "cfgKeyOf(b, 'nullDraws', 64, 'posInt')"]], ['unit-backtestCfg']], //nullDraws 不收 0
    ['BC07', 'src/domain/backtestCfg.mjs', [["cfgKeyOf(b, 'timeoutSec', 1200, 'timerSec')", "cfgKeyOf(b, 'timeoutSec', 1200, 'posNum')"]], ['unit-backtestCfg']], //timeoutSec 無上限
    ['BC08', 'src/domain/backtestCfg.mjs', [["cfgKeyOf(b, 'minLadder', 0, 'nonNegInt')", "cfgKeyOf(b, 'minLadder', 0, 'nonNegNum')"]], ['unit-backtestCfg']], //minLadder 收小數
    ['BC10', 'src/cli/backtest.mjs', [["    console.log(`ERROR ${msg}`)\n    process.exit(2)\n}\nlet fpPick = argOf('pick', '')", "    console.log(`ERROR ${msg}`)\n    process.exit(1)\n}\nlet fpPick = argOf('pick', '')"]], ['unit-backtestCfg']], //設定無效之離開碼
    ['BC11', 'src/eval/barGrid.mjs', [["|periods[.:]|backtest[.:]|score[.:]|", "|periods[.:]|score[.:]|"]], ['unit-backtestCfg', 'unit-fillCli']], //configMsgOf 不認 invalid backtest.…
    ['BC12', 'src/cli/toolbox.mjs', [["    console.log(`ERROR ${msg}`)\n    process.exit(2)\n}\nlet rules", "    console.log(`ERROR ${msg}`)\n    process.exit(1)\n}\nlet rules"]], ['unit-backtestCfg']], //g_toolbox.mjs 設定無效之離開碼
    //── 相位數之寫法(排程第 547 項②; unit-phaseText、unit-fillCli、unit-pickStore): phaseCountOf / phaseText 之各輸出處 ──
    ['PT01', 'src/domain/domain.mjs', [["let phT = (tail, ns) => phaseText(ns ? nPhOf(ns) : phaseCountOf(st.eval), tail)", "let phT = (tail, ns) => phaseText(7, tail)"]], ['unit-fillCli']], //看板與搜尋地圖寫死七相位
    ['PT02', 'src/domain/pickStore.mjs', [["    let nPh = phaseCountOf(st.eval)", "    let nPh = 7"]], ['unit-pickStore']], //共同儲存區寫死七相位
    ['PT03', 'src/domain/pickStore.mjs', [["let phSub = (s, nPh) => s.replace(/七相位/g, phaseText(nPh, '相位'))", "let phSub = (s, nPh) => s"]], ['unit-pickStore']], //共同儲存區不替換
    ['PT04', 'src/eval/score.mjs', [[".replace(/七相位/g, phaseText(nPh, '相位'))", ""]], ['unit-phaseText']], //判讀之說明不替換
    ['PT05', 'src/domain/sideRead.mjs', [["做多比例與${phaseText(nPh, '相位')}平均之相關 ", "做多比例與七相位平均之相關 "]], ['unit-phaseText']], //側別讀數寫死
    ['PT06', 'src/domain/verify.mjs', [["let phaseCountOfDoc = (m) => phaseCountOfAll([phaseCountOfMetrics(m)], null)", "let phaseCountOfDoc = (m) => 7"]], ['unit-phaseText']], //節點文件之欄標與新鮮度一列寫死
    ['PT07', 'src/cli/eval.mjs', [["新鮮度(${phaseText(phaseCountOfAll([phaseCountOfMetrics(m)], st.eval), '相位')}均 %)", "新鮮度(七相位均 %)"]], ['unit-phaseText']], //命令列之新鮮度一列寫死
    ['PT08', 'src/cli/rsi.mjs', [["(${phaseText(bestPh, '相位')}均 ${best.eqYrMean}", "(七相位均 ${best.eqYrMean}"]], ['unit-phaseActual']], //輪末摘要寫死
    ['PT09', 'src/tools/roundDigest.mjs', [["${phaseText(phaseCountOfAll(rows.map((d) => phaseCountOfMetrics(d.harness && d.harness.raw && d.harness.raw.metrics)), st.eval), '相位')}平均 / 最差相位", "七相位平均 / 最差相位"]], ['unit-phaseActual']], //輪末摘要之表頭寫死
    ['PT10', 'src/domain/domain.mjs', [["sideReadTextOf(sideReadOfTree(nodes), nPhOf(nodes))", "sideReadTextOf(sideReadOfTree(nodes))"]], ['unit-phaseActual']], //搜尋地圖之側別讀數寫死
    ['PT11', 'src/domain/domain.mjs', [["sideReadTextOf(sideReadOfTree(ns), nPhOf(ns))", "sideReadTextOf(sideReadOfTree(ns))"]], ['unit-phaseText']], //輪末摘要之側別讀數寫死
    ['PT12', 'src/domain/domain.mjs', [["layer: node && node.spec ? layerOfSpec(node.spec) : null, evidence: ev, nPh: phaseCountOf(st.eval) })", "layer: node && node.spec ? layerOfSpec(node.spec) : null, evidence: ev })"]], ['unit-phaseText']], //判讀(domain)之說明寫死
    ['PT13', 'src/domain/verify.mjs', [["evidence: { backtest: b.flag }, nPh: phaseCountOf(st.eval) })", "evidence: { backtest: b.flag } })"]], ['unit-phaseText']], //判讀(verify)之說明寫死
    //── 相位數取實算(排程第 547 項②之接續; unit-phaseActual、unit-phaseText、unit-pickStore): phaseCountOfMetrics / phaseCountOfAll 與各輸出處之接線 ──
    ['PA01', 'src/eval/cfgNum.mjs', [["    if (m && Array.isArray(m.phases) && m.phases.length > 0) {", "    if (false) {"]], ['unit-phaseActual']], //phases 不採(只看 byPhase)
    ['PA02', 'src/eval/cfgNum.mjs', [["    return Array.isArray(bp) && bp.length > 0 ? bp.length : null", "    return null"]], ['unit-phaseActual']], //不取 byPhase 之長度
    ['PA03', 'src/eval/cfgNum.mjs', [["xs.length > 0 && xs.every((n) => n === xs[0]) ? xs[0] : phaseCountOf(ev)", "xs.length > 0 ? xs[0] : phaseCountOf(ev)"]], ['unit-phaseActual']], //各列不同仍取第一列(不退回設定)
    ['PA04', 'src/eval/cfgNum.mjs', [["Number.isInteger(n) && n > 0) : []", "Number.isInteger(n)) : []"]], ['unit-phaseActual']], //0 與負數之列計入
    ['PA05', 'src/eval/cfgNum.mjs', [["xs.length > 0 && xs.every((n) => n === xs[0]) ? xs[0] : phaseCountOf(ev)", "xs.every((n) => n === xs[0]) ? xs[0] : phaseCountOf(ev)"]], ['unit-phaseActual']], //無列時回 undefined
    ['PA06', 'src/eval/cfgNum.mjs', [["xs.every((n) => n === xs[0]) ? xs[0] : phaseCountOf(ev)", "xs.every((n) => n === xs[0]) ? xs[0] : 7"]], ['unit-phaseActual']], //後備取預設 7(不取設定)
    ['PA07', 'src/eval/cfgNum.mjs', [["    if (m && Array.isArray(m.phases) && m.phases.length > 0) {", "    if (m && Array.isArray(m.phases) && m.phases.length >= 0) {"]], ['unit-phaseActual']], //空之 phases 回 0
    ['PA08', 'src/cli/eval.mjs', [["phaseText(phaseCountOfAll([phaseCountOfMetrics(m)], st.eval), '相位')}均 %)", "phaseText(phaseCountOf(st.eval), '相位')}均 %)"]], ['unit-phaseActual']], //畫面取設定之長度(原寫法)
    ['PA09', 'src/cli/rsi.mjs', [["bestPh = phaseCountOfAll([phaseCountOfMetrics(m)], st.eval)", "bestPh = phaseCountOfAll([], st.eval)"]], ['unit-phaseActual']], //輪末摘要不取該節點之結果
    ['PA10', 'src/domain/domain.mjs', [["let nPhOf = (ns) => phaseCountOfAll(ns.map((n) => phaseCountOfMetrics(n.raw && n.raw.metrics)), st.eval)", "let nPhOf = (ns) => phaseCountOfAll(ns.map((n) => null), st.eval)"]], ['unit-phaseActual']], //彙整輸出不取各節點之結果
    ['PA11', 'src/domain/domain.mjs', [["等效年化之${phT('相位', nodes)}平均 + 0.3", "等效年化之${phT('相位')}平均 + 0.3"]], ['unit-phaseActual']], //看板之 S 定義句取設定
    ['PA12', 'src/domain/domain.mjs', [["等效年化之' + phT('相位', nodes) + '平均", "等效年化之' + phT('相位') + '平均"]], ['unit-phaseActual']], //看板之超額說明取設定
    ['PA13', 'src/domain/domain.mjs', [["'最差相位', `${phT('相位', nodes)}平均`, '階梯'", "'最差相位', `${phT('相位')}平均`, '階梯'"]], ['unit-phaseActual']], //看板之節點一覽欄標取設定
    ['PA14', 'src/domain/domain.mjs', [["列其 S / 最差相位 / ' + phT('相位', nodes) + '平均 / 對組成對照之超額", "列其 S / 最差相位 / ' + phT('相位') + '平均 / 對組成對照之超額"]], ['unit-phaseActual']], //搜尋地圖之量尺說明取設定
    ['PA15', 'src/domain/domain.mjs', [["最差相位 / ${phT('相位', nodes)}平均 / 超額 / 組成之水準", "最差相位 / ${phT('相位')}平均 / 超額 / 組成之水準"]], ['unit-phaseActual']], //搜尋地圖之表頭取設定
    ['PA16', 'src/domain/pickStore.mjs', [["note: phSub(note, /^backtest\\./.test(key) ? nPhBt : nPh)", "note: phSub(note, nPh)"]], ['unit-pickStore']], //共同儲存區之回測期欄說明取設定
    ['PA17', 'src/domain/pickStore.mjs', [["note: phSub(note, /^backtest\\./.test(key) ? nPhBt : nPh)", "note: phSub(note, nPhBt)"]], ['unit-pickStore']], //共同儲存區之保留期欄說明取各策略之長度
    ['PA18', 'src/domain/pickStore.mjs', [["[phSub(t, nPhBt), fn]", "[phSub(t, nPh), fn]"]], ['unit-pickStore']], //總表之欄標取設定
    ['PA19', 'src/domain/pickStore.mjs', [["x.backtest.eqYrByPhase.length : null)), st.eval)", "x.backtest.eqYrByPhase.length : null)).concat([1]), st.eval)"]], ['unit-pickStore']], //各策略之長度另混入一列(必不同)
    ['PA20', 'src/domain/verify.mjs', [["let phaseCountOfDoc = (m) => phaseCountOfAll([phaseCountOfMetrics(m)], null)", "let phaseCountOfDoc = (m) => phaseCountOfAll([], null)"]], ['unit-phaseActual']], //節點文件不取結果之相位數    //── 第 510 項②: 回測期旗標之重放以回測期終點為界(unit-backtestEnd): clipLedger 與 g_backtest.mjs ──
    ['BE01', 'src/eval/ledger.mjs', [["            if (L.ent[j] < endV) {\n                tot++", "            if (L.ent[j] <= endV) {\n                tot++"]], ['unit-backtestEnd']], //進場棒 = 終點之單亦留(計數與填入不一致)
    ['BE03', 'src/eval/ledger.mjs', [["if (L.ext[j] >= 0 && L.ext[j] < endV) {", "if (L.ext[j] >= 0 && L.ext[j] <= endV) {"]], ['unit-backtestEnd']], //出場棒 = 終點者視為已結
    ['BE04', 'src/eval/ledger.mjs', [["                    ext[p] = -1\n                    pnl[p] = 0\n", "                    ext[p] = L.ext[j]\n                    pnl[p] = L.pnl[j]\n"]], ['unit-backtestEnd']], //終點之後才出場之單不改為未結
    ['BE05', 'src/eval/ledger.mjs', [["                    ext[p] = -1\n                    pnl[p] = 0\n", "                    ext[p] = -1\n                    pnl[p] = L.pnl[j]\n"]], ['unit-backtestEnd']], //改為未結而損益不歸零
    ['BE06', 'src/eval/ledger.mjs', [["    if (endV >= L.nBars) {\n        return L\n    }", "    if (endV > L.nBars) {\n        return L\n    }"]], ['unit-backtestEnd']], //終點 = nBars 者不回原物件
    ['BE07', 'src/eval/ledger.mjs', [["    setExitCols(M)\n    return M\n}\n\n//ids,", "    return M\n}\n\n//ids,"]], ['unit-backtestEnd']], //依出場棒排序之已結單欄不重建
    ['BE08', 'src/cli/backtest.mjs', [["L = clipLedger(L, btEndBar)", "void 0"]], ['unit-backtestEnd']], //不截帳本
    ['BE09', 'src/eval/ledger.mjs', [["        endBar: endV,\n", ""]], ['unit-backtestEnd']], //帳本視圖不帶 endBar(決策不以終點為界)
    ['BE10', 'src/eval/ledger.mjs', [["        endBar: endV,\n", "        endBar: endV + 1,\n"]], ['unit-backtestEnd']], //endBar 多 1(視窗恰止於終點之決策外之一個決策被計入)
    ['BE11', 'src/eval/evalCore.mjs', [["        for (let b = warm + phase * bpd; b + W <= nEnd; b += cad) {", "        for (let b = warm + phase * bpd; b + W <= nBars; b += cad) {"]], ['unit-backtestEnd']], //決策不以 endBar 為界
    ['BE12', 'src/eval/evalCore.mjs', [["            if (b + W > nEnd) {", "            if (b + W > nBars) {"]], ['unit-backtestEnd']], //新鮮度之視窗不以 endBar 為界
    ['BE13', 'src/eval/evalCore.mjs', [["cfgNumOf(L.endBar, nBars, 'L.endBar', 'nonNegInt'), nBars)", "cfgNumOf(L.endBar, nBars, 'L.endBar', 'nonNegInt') + 1, nBars)"]], ['unit-backtestEnd']], //nEnd 多 1
    ['BE14', 'src/eval/evalCore.mjs', [["cfgNumOf(L.endBar, nBars, 'L.endBar', 'nonNegInt'), nBars)", "cfgNumOf(L.endBar, nBars, 'L.endBar', 'int'), nBars)"]], ['unit-rangeArgs']], //endBar 為負數(帳本物件不會帶; 直接呼叫者給之)
    //── g_rsi.mjs 之 --dream-only 與 --file 之模式相容; 進入檔自己處理之旗標於讀設定之前(unit-cliStrictFlags) ──
    ['FS30', 'src/cfg.mjs', [["        validate: ['force'],", "        validate: ['force', 'dream-only'],"]], ['unit-cliStrictFlags']], //--dream-only 於他模式(validate)不拒(原由進入檔自己判; 排程第 595 項之接續改由模式表一併判定)
    ['FS31', 'src/cli/rsi.mjs', [["(md === 'annotate' || md === 'dirtype' || md === 'add' || (md === 'round' && hasDream))", "(md === 'annotate' || md === 'dirtype' || md === 'add' || md === 'round')"]], ['unit-cliStrictFlags']], //round 不帶 --dream-only 而給 --file 不拒
    ['FS32', 'src/cli/rsi.mjs', [["    if (process.argv.includes('--file') && !(", "    if (false && !("]], ['unit-cliStrictFlags']], //--file 之模式相容不檢
    ['FS33', 'src/cli/rsi.mjs', [["let dreamOnly = null\n", "let dreamOnly = (settingsOrExit(), null)\n"]], ['unit-cliStrictFlags']], //只做夢輪次之 --file 之檢查晚於讀設定
    ['FS34', 'src/cli/eval.mjs', [["let memberArg = argOf('member', null)", "let memberArg = (settingsOrExit(), argOf('member', null))"]], ['unit-cliStrictFlags']], //--member 之檢查晚於讀設定
    ['FS35', 'src/cli/eval.mjs', [["let nullArg = argOf('null', null)", "let nullArg = (settingsOrExit(), argOf('null', null))"]], ['unit-cliStrictFlags']], //--null 之檢查晚於讀設定
    ['FS36', 'src/cli/eval.mjs', [["let subsetArg = argStrOf('subset', null)", "let subsetArg = (settingsOrExit(), argStrOf('subset', null))"]], ['unit-cliStrictFlags']], //--subset 之檢查晚於讀設定
    ['BC13', 'src/tools/scanCheck.mjs', [["    console.log(`ERROR ${msg}`)\n    process.exit(2)\n}\nlet root = st.FD_ROOT", "    console.log(`ERROR ${msg}`)\n    process.exit(1)\n}\nlet root = st.FD_ROOT"]], ['unit-backtestCfg']], //scanCheck.mjs 設定無效之離開碼(backtestCfg 之 try 之後; 另有禁區字樣之 try 在前)
    //── 第 510 項①④⑤: 挑選函數回傳值之收窄與 V19 訊息、api 之訊息、保留期 asOf ──
    ['NP01', 'src/eval/evalCore.mjs', [["        if (arr === null) {\n            throw new ErrorCtor(viaObj ?", "        if (false) {\n            throw new ErrorCtor(viaObj ?"]], ['unit-extApiInput']], //ids 之種類不合不拒
    ['NP02', 'src/eval/evalCore.mjs', [["        if (group !== null && garr === null) {", "        if (false) {"]], ['unit-extApiInput']], //group 之種類不合不拒
    ['NP03', 'src/eval/evalCore.mjs', [["invalid ${where}${px.viaObj ? '.ids' : ''}[${i}]: must be an integer from 0 to ${n - 1}", "invalid ${where}[${i}]: must be an integer from 0 to ${n - 1}"]], ['unit-evalCore']], //物件形式之位置不帶 .ids
    ['NP04', 'src/eval/evalCore.mjs', [["const PICK_RET_WHERE = 'pick return value'", "const PICK_RET_WHERE = 'pick result'"]], ['unit-evalCore']], //訊息之位置名稱
    ['NP05', 'src/eval/evalCore.mjs', [["'invalid pick return value.tag: must be structured-cloneable data (numbers, strings, objects, arrays; no functions, symbols or shared memory)'", "'invalid pick return value.tag: must be structured-cloneable data'"]], ['unit-evalIntegrity']], //tag 之訊息
    ['NP06', 'src/eval/evalCore.mjs', [["`api.${fnName}: invalid bar: must be an integer from 0 to ${nBars}`", "`api.${fnName}: invalid bar: must be an integer from 0 to ${nBars - 1}`"]], ['unit-extData']], //api 之 bar 之上界
    ['NP07', 'src/eval/evalCore.mjs', [["ArrayPrototypeJoin(serNames, ', ') : 'none (the ledger has no external series)')", "ArrayPrototypeJoin(serNames, '、') : 'none (the ledger has no external series)')"]], ['unit-extData']], //api.series 之名稱列表之分隔
    ['NP08', 'src/eval/evalCore.mjs', [["(an index of meta.keyNames)` : 'api.factor: invalid ki: must be an index of meta.keyNames (the ledger has no factors)'", "(an index of meta.keyNames)` : 'api.factor: invalid ki: must be an index of meta.keyNames'"]], ['unit-extData']], //帳本無因子之訊息
    ['HO01', 'src/domain/pickStore.mjs', [["let hoAsOf = hoFile && typeof hoFile.asOf === 'string' && hoFile.asOf ? hoFile.asOf : null", "let hoAsOf = hoFile && hoFile.asOf ? hoFile.asOf : null"]], ['unit-pickStore']], //asOf 任何真值照收
    ['HO02', 'src/domain/pickStore.mjs', [["asOf: typeof ho.asOf === 'string' && ho.asOf ? ho.asOf : null }", "asOf: ho.asOf || null }"]], ['unit-pickStore']], //infoOf 之 asOf 任何真值照收
    //── 第 547 項③: 評估器之指紋排除 unitNotional.mjs ──
    ['X05', 'src/domain/fillKeys.mjs', [["let EVAL_FP_SKIP = ['ledgerBuild.mjs', 'unitNotional.mjs']", "let EVAL_FP_SKIP = ['ledgerBuild.mjs']"]], ['unit-evalFingerprint']], //unitNotional.mjs 計入指紋
    ['X06', 'src/domain/fillKeys.mjs', [["let EVAL_FP_SKIP = ['ledgerBuild.mjs', 'unitNotional.mjs']", "let EVAL_FP_SKIP = ['unitNotional.mjs']"]], ['unit-evalFingerprint']], //ledgerBuild.mjs 計入指紋
    //── nullGroupActOf 之「鄰域用盡 ⇒ 該席從缺」(排程第 574 項之測試守門; unit-evalRunNums 之參考模型) ──
    ['ZE01', 'src/eval/evalCore.mjs', [["let v = drawNear(ord, lo, hi, rng, stamp, tick)\n                        if (v < 0) {\n                            continue\n", "let v = drawNear(ord, lo, hi, rng, stamp, tick)\n                        if (v < 0) {\n                            break\n"]], ['unit-evalRunNums']], //一席從缺即停止填其後之席
    ['ZE02', 'src/eval/evalCore.mjs', [["let v = drawNear(ord, lo, hi, rng, stamp, tick)\n                        if (v < 0) {\n                            continue\n", "let v = drawNear(ord, lo, hi, rng, stamp, tick)\n                        if (false) {\n                            continue\n"]], ['unit-evalRunNums']], //從缺之席留下序號 -1
    ['ZE03', 'src/eval/evalCore.mjs', [["                        rs[k] = out.slice(0, m).sort()", "                        rs[k] = out.sort()"]], ['unit-evalRunNums']], //從缺之席以序號 0 補入(未截斷至所填之席數)
    ['ZE04', 'src/eval/evalCore.mjs', [["let v = drawNear(ord, lo, hi, rng, stamp, tick)\n                        if (v < 0) {\n                            continue\n                        }\n                        stamp[v] = tick", "let v = drawNear(ord, lo, hi, rng, stamp, tick)\n                        if (v < 0) {\n                            continue\n                        }\n                        void 0"]], ['unit-evalRunNums']], //所抽之席不標記為已用(同一選集內重複)
    //── 獨立複審(第二次)之處置(R-EV-52): 空字串之值、--claim、--limit 與 --train、回測期之退化、endBar 之組合 ──
    ['RV01', 'src/cfg.mjs', [["if (!hasVal || v.trim() === '') {", "if (!hasVal) {"]], ['unit-cliStrictFlags']], //空字串或只有空白之值被當成值
    ['RV02', 'src/cfg.mjs', [["                if (hasVal) {\n                    i++\n                }\n                continue\n            }\n            return `invalid --${nm}: must be written as", "                continue\n            }\n            return `invalid --${nm}: must be written as"]], ['unit-cliStrictFlags']], //own 旗標之空值不被消耗(被當成多餘之值)
    ['RV03', 'src/cli/rsi.mjs', [["if (!(typeof cv === 'string' && /^[0-9a-f]{8}$/.test(cv))) {", "if (false) {"]], ['unit-cliStrictFlags']], //--claim 之格式不檢
    ['RV04', 'src/cfg.mjs', [["        board: [],", "        board: ['claim'],"]], ['unit-cliStrictFlags']], //--claim 不限 frontier 模式(原由進入檔自己判; 排程第 595 項之接續改由模式表一併判定)
    ['RV05', 'src/cli/rsi.mjs', [["to: String(toArg).split('+'), why: String(whyArg), ...(typeof bsc === 'string' && bsc ? { base: bsc } : {}),", "to: String(toArg).split('+'), why: String(whyArg), ...(typeof bsc === 'string' && bsc ? { base: Number.isFinite(Number(bsc)) ? Number(bsc) : bsc } : {}),"]], ['unit-frontierOps', 'unit-cliStrictFlags']], //改掛之 --base 經數值轉型(全數字之 id 前綴被丟掉; 結案與改掛共用 bsc 後, 本項只改改掛側)
    ['RV06', 'src/cli/build.mjs', [["if (train && limitArg !== null) {", "if (false) {"]], ['unit-cliStrictFlags']], //--limit 與 --train 併用不拒
    ['RV07', 'src/cli/backtest.mjs', [["if (!(btEndBar > btStartBar)) {", "if (false) {"]], ['unit-backtestEnd']], //回測期終點不晚於起點不拒
    ['RV08', 'src/cli/backtest.mjs', [["if (runs.every((r) => r.bars.length === 0)) {", "if (false) {"]], ['unit-backtestEnd']], //回測期內無任何決策不拒
    ['RV09', 'src/eval/ledger.mjs', [["    if (L.endBar !== undefined && L.endBar !== null) {\n        M.endBar = L.endBar\n    }", "    void 0"]], ['unit-backtestEnd']], //半庫與子庫丟掉 endBar
    ['RV10', 'src/eval/ledger.mjs', [["    if (typeof L.endBar === 'number' && L.endBar <= endV) {\n        return L\n    }", "    void 0"]], ['unit-backtestEnd']], //已截者於較晚之終點再截 ⇒ endBar 被放寬
    ['RV11', 'src/eval/ledger.mjs', [["typeof L.endBar === 'number' && L.endBar <= endV", "typeof L.endBar === 'number' && L.endBar < endV"]], ['unit-backtestEnd']], //同終點再截不回原物件
    //── 排程第 595 項之接續(R-EV-53): 模式 × 旗標、工具之旗標表、g_backtest --seed、settings.rsi 等數值鍵、backtest.rule / grade ──
    ['TM01', 'src/cfg.mjs', [["            if (hasVal) {\n                if (nSeen < nPos) {", "            if (hasVal) {\n                if (false) {"]], ['unit-toolFlags']], //布林旗標之後之值不算位置引數(roundDigest --out 3 被拒)
    ['TM02', 'src/cfg.mjs', [["opt.positional : (isTool ? TOOL_FLAGS[entry].positional : 0)", "opt.positional : 0"]], ['unit-toolFlags']], //工具之位置引數個數取 0(合法之 [輪次] 被拒)
    ['TM03', 'src/cfg.mjs', [["let own = isTool ? { noValue: TOOL_FLAGS[entry].own || [], dup: [] } :", "let own = isTool ? { noValue: [], dup: [] } :"]], ['unit-toolFlags']], //工具之 own 無值不交工具自己(libCheck --dir-hi 之既有訊息被通用訊息取代)
    ['TM04', 'src/cfg.mjs', [["if (nm === 'mode' || skip.includes(nm) || modeTbl[md].includes(nm)) {", "if (true) {"]], ['unit-cliModeFlags']], //模式 × 旗標不檢
    ['TM05', 'src/cfg.mjs', [["if (nm === 'mode' || skip.includes(nm) || modeTbl[md].includes(nm)) {", "if (nm === 'mode' || modeTbl[md].includes(nm)) {"]], ['unit-cliModeFlags']], //--file 之模式相容不交進入檔(以通用訊息取代既有之固定訊息)
    ['TM06', 'src/cfg.mjs', [["Object.prototype.hasOwnProperty.call(needs, nm) && !needs[nm].some((x) => seen.has(x))", "Object.prototype.hasOwnProperty.call(needs, nm) && false"]], ['unit-cliModeFlags']], //frontier 之相依不檢
    ['TM07', 'src/cfg.mjs', [["!needs[nm].some((x) => seen.has(x))", "!needs[nm].every((x) => seen.has(x))"]], ['unit-cliModeFlags']], //相依須全部同時給(--close A --why x 被拒)
    ['TM08', 'src/cfg.mjs', [["let md = im >= 0 ? argv[im + 1] : 'status'", "let md = im >= 0 ? argv[im + 1] : 'round'"]], ['unit-cliModeFlags']], //未給 --mode 時以 round 判(--rounds 3 通過)
    ['TM09', 'src/cfg.mjs', [["        console.log(msg)\n        process.exit(2)", "        console.log(msg)\n        process.exit(1)"]], ['unit-toolFlags']], //cliGuard 離開碼 1
    ['TM10', 'src/cfg.mjs', [["        console.log(msg)\n        process.exit(2)", "        console.error(msg)\n        process.exit(2)"]], ['unit-toolFlags']], //cliGuard 訊息走 stderr
    ['TM11', 'src/cfg.mjs', [["return `invalid --${nm}: must be used with --mode ${ms.length > 1 ?", "return `invalid --${nm}: must be used with --mode ${false ?"]], ['unit-cliModeFlags']], //所屬之模式只列第一個
    ['TM12', 'src/cfg.mjs', [["        reverify: ['why', 'keep-flags', 'only'],", "        reverify: ['why', 'keep-flags', 'only', 'null'],"]], ['unit-cliModeFlags']], //reverify 收 --null
    ['TM13', 'src/cfg.mjs', [["        status: [],", "        status: ['rounds'],"]], ['unit-cliModeFlags']], //status 收 --rounds
    ['TM14', 'src/cfg.mjs', [["base: ['close', 'rearm'],", "base: ['rearm'],"]], ['unit-cliModeFlags', 'unit-frontierOps']], //--base 於 --close 被拒(排程第 481 項之核實前之寫法; 錨點與方向隨之反轉)
    ['TM15', 'src/cfg.mjs', [["            'selectable': '<true|false>',\n", ""]], ['unit-toolFlags']], //armDecide 之表缺 --selectable
    ['TM16', 'src/cfg.mjs', [["'since': '<ISO-time>', 'poll-sec': '<N>' }", "'since': '<ISO-time>' }"]], ['unit-toolFlags']], //waitEvent 之表缺 --poll-sec
    ['TM17', 'src/cfg.mjs', [["roundDigest: { flags: { out: null }, positional: 1, pos:", "roundDigest: { flags: { out: null }, positional: 0, pos:"]], ['unit-toolFlags']], //roundDigest 不收輪次
    ['TM18', 'src/cfg.mjs', [["replayCheck: { flags: {}, positional: Infinity }", "replayCheck: { flags: {}, positional: 1 }"]], ['unit-toolFlags']], //replayCheck 只收一個節點前綴
    ['TM19', 'src/cfg.mjs', [["positional: 0, own: ['dir-hi', 'dir-lo'] }", "positional: 0 }"]], ['unit-toolFlags']], //libCheck 之 own 缺
    ['TM20', 'src/tools/exposure.mjs', [["cliGuard('exposure')\n", "void 0\n"]], ['unit-toolFlags']], //放行工具不檢旗標
    ['TM21', 'src/tools/armDecide.mjs', [["cliGuard('armDecide')\n", "void 0\n"]], ['unit-toolFlags']], //審定工具不檢旗標
    ['TM22', 'src/tools/armInactive.mjs', [["cliGuard('armInactive')\n", "void 0\n"]], ['unit-toolFlags']], //補記工具不檢旗標
    ['TM23', 'src/tools/initProject.mjs', [["    cliGuard('initProject')\n", "    void 0\n"]], ['unit-toolFlags']], //接入工具不檢旗標(--root=… 寫入工作目錄)
    ['TM24', 'src/tools/waitEvent.mjs', [["cliGuard('waitEvent')\n", "void 0\n"]], ['unit-toolFlags']], //監看工具不檢旗標
    ['TM25', 'src/tools/replayCheck.mjs', [["cliGuard('replayCheck')\n", "void 0\n"]], ['unit-toolFlags']], //重放核對工具不檢旗標
    ['TM26', 'src/tools/scanCheck.mjs', [["cliGuard('scanCheck')\n", "void 0\n"]], ['unit-toolFlags']], //重掃工具不檢旗標
    ['TM27', 'src/tools/libCheck.mjs', [["cliGuard('libCheck')\n", "void 0\n"]], ['unit-toolFlags']], //庫況體檢不檢旗標
    ['TM28', 'src/tools/archiveDocs.mjs', [["cliGuard('archiveDocs')\n", "void 0\n"]], ['unit-toolFlags']], //文件整理不檢旗標
    ['TM29', 'src/cli/backtest.mjs', [["if (seedArg0 !== null && !(typeof seedArg0 === 'number' && Number.isSafeInteger(seedArg0))) {", "if (false) {"]], ['unit-cliModeFlags']], //--seed 不合不拒
    ['TM30', 'src/cli/backtest.mjs', [["typeof seedArg0 === 'number' && Number.isSafeInteger(seedArg0)", "typeof seedArg0 === 'number' && Number.isInteger(seedArg0)"]], ['unit-cliModeFlags']], //--seed 超出安全整數照收
    ['TM31', 'src/arsi/rsiNums.mjs', [["return k[2] ? rd.int('v', null, k[1]) : rd.num('v', null, k[1])", "return k[2] ? rd.int('v', null, {}) : rd.num('v', null, {})"]], ['unit-rsiNums']], //數值之值域不檢
    ['TM32', 'src/arsi/rsiNums.mjs', [["return k[2] ? rd.int('v', null, k[1]) : rd.num('v', null, k[1])", "return typeof v === 'string' ? null : (k[2] ? rd.int('v', null, k[1]) : rd.num('v', null, k[1]))"]], ['unit-rsiNums']], //數字字串不收
    ['TM33', 'src/arsi/rsiNums.mjs', [["posInt: ['a positive integer', { min: 1 }, true],", "posInt: ['a positive integer', { min: 0 }, true],"]], ['unit-rsiNums']], //正整數收 0
    ['TM34', 'src/arsi/rsiNums.mjs', [["{ gt: 0, max: 35791 }", "{ gt: 0 }"]], ['unit-rsiNums']], //逾時分鐘不設上限
    ['TM35', 'src/arsi/rsiNums.mjs', [["let maxArmsOf = (rsiCfg) => orOf(objOf(rsiCfg).maxArmsPerNode, 'posInt', 4)", "let maxArmsOf = (rsiCfg) => orOf(objOf(rsiCfg).maxArmsPerNode, 'posInt', 3)"]], ['unit-rsiNums']], //至多臂數之預設
    ['TM36', 'src/arsi/rsiNums.mjs', [["Math.max(1, Math.min(8, orOf(", "Math.max(1, Math.min(80, orOf("]], ['unit-rsiNums']], //重算併行數之上限
    ['TM37', 'src/arsi/rsiNums.mjs', [["maxBytes: at(d.maxBytes, 'posInt')", "maxBytes: at(d.maxBytes, 'nonNegInt')"]], ['unit-rsiNums']], //maxBytes 收 0
    ['TM38', 'src/arsi/rsiNums.mjs', [["quotaMaxPercent: orOf(p.quotaMaxPercent, 'num', 95)", "quotaMaxPercent: orOf(p.quotaMaxPercent, 'num', 90)"]], ['unit-rsiNums']], //額度門檻之預設
    ['TM39', 'src/arsi/dispatchers.mjs', [["let c2 = { ...c, timeoutMin: numOr(c.timeoutMin, 'timerMin', cfg.timeoutMin),", "let c2 = { timeoutMin: cfg.timeoutMin, ...c,"]], ['unit-rsiNums']], //備援條目無效之逾時不承襲角色之值(取硬預設)
    ['TM40', 'src/arsi/runner.mjs', [["let posInt = (v) => rsiNumOf(v, 'posInt')", "let posInt = (v) => (Number.isInteger(v) && v >= 1 ? v : null)"]], ['unit-rsiNums']], //規模鍵不收數字字串
    ['TM41', 'src/arsi/dispatchers.mjs', [["timeoutMs: numOr(cfg.timeoutMin, 'timerMin', 120) * 60000,", "timeoutMs: (cfg.timeoutMin || 120) * 60000,"]], ['unit-rsiNums']], //節點角色之逾時回到 `||`
    ['TM42', 'src/arsi/dispatchers.mjs', [["let mx = numOr(cfg.quotaMaxPercent, 'num', gateMax)\n            //多把金鑰時", "let mx = Number.isFinite(cfg.quotaMaxPercent) ? cfg.quotaMaxPercent : gateMax\n            //多把金鑰時"]], ['unit-rsiNums']], //派工時之用量守門之角色門檻不收字串(備援條目承襲主模型之字串門檻者)
    ['TM54', 'src/arsi/dispatchers.mjs', [["quotaMaxPercent: numOr(c.quotaMaxPercent, 'num', cfg.quotaMaxPercent) }", "quotaMaxPercent: Number.isFinite(c.quotaMaxPercent) ? c.quotaMaxPercent : cfg.quotaMaxPercent }"]], ['unit-rsiNums']], //備援條目自己之字串門檻被主模型之門檻取代
    ['TM43', 'src/arsi/dispatchers.mjs', [["let mx = numOr(cfg.quotaMaxPercent, 'num', gateMax)\n        let row =", "let mx = Number.isFinite(cfg.quotaMaxPercent) ? cfg.quotaMaxPercent : gateMax\n        let row ="]], ['unit-rsiNums']], //額度查詢之角色門檻不收字串
    ['TM44', 'src/arsi/dispatchers.mjs', [["let mx2 = numOr(c.quotaMaxPercent, 'num', mx)", "let mx2 = Number.isFinite(c.quotaMaxPercent) ? c.quotaMaxPercent : mx"]], ['unit-rsiNums']], //備援條目之門檻不收字串
    ['TM45', 'src/arsi/dispatchers.mjs', [["let gateMax = numOr(maxPercent, 'num', 95)\n\n    //agentEnv", "let gateMax = Number.isFinite(maxPercent) ? maxPercent : 95\n\n    //agentEnv"]], ['unit-rsiNums']], //派工之 maxPercent 不收字串(錨點隨 errTextOf 之插入〔排程第 622 項〕與移至模組層級〔第 655 項〕而更新)
    ['TM46', 'src/domain/texts.mjs', [["一個節點至多 ${maxArmsOf(st.rsi)} 臂。", "一個節點至多 ${st.rsi.maxArmsPerNode} 臂。"]], ['unit-rsiNums']], //任務書寫原值(與閘門不同值)
    ['TM47', 'src/domain/sideRead.mjs', [["let n = rsiNumOf(x, 'int2')", "let n = Number.isInteger(x) && x >= 2 ? x : null"]], ['unit-rsiNums']], //側別讀數之整數鍵不收字串
    ['TM48', 'src/domain/backtestCfg.mjs', [["let pAbove = cfgKeyOf(gr, 'pAbove', 0.05, 'prob')", "let pAbove = gr.read('pAbove') === undefined ? 0.05 : gr.read('pAbove')"]], ['unit-rsiNums']], //pAbove 不檢
    ['TM49', 'src/domain/backtestCfg.mjs', [["cfgKeyOf(gr, 'splits', 2, 'posInt')", "cfgKeyOf(gr, 'splits', 2, 'num')"]], ['unit-rsiNums']], //splits 收小數
    ['TM50', 'src/domain/backtestCfg.mjs', [["let meanMin = cfgKeyOf(rl, 'meanMin', 0, 'num')", "let meanMin = rl.read('meanMin') === undefined ? 0 : rl.read('meanMin')"]], ['unit-rsiNums']], //meanMin 不檢
    ['TM51', 'src/domain/backtestCfg.mjs', [["rule: { meanMin, worstPhaseMin },", "rule: { ...((st.backtest || {}).rule || {}), meanMin, worstPhaseMin },"]], ['unit-rsiNums']], //rule 之鍵序隨輸入
    ['TM52', 'src/domain/backtestCfg.mjs', [["subOf(b, 'backtest', 'grade', Object.keys(BACKTEST_KEYS.grade))", "subOf(b, 'backtest', 'grade')"]], ['unit-rsiNums']], //grade 丟掉其餘之鍵(未知之鍵)
    ['TM53', 'src/domain/domain.mjs', [["let maxArms = maxArmsOf(st.rsi)", "let maxArms = st.rsi.maxArmsPerNode || 4"]], ['unit-rsiNums']], //閘門取原值
    //── 節點任務書之大小與整併後必要之規則(BZ 系列; 規則 R-REC-52; 排程第 588 項 ①; 優先測試 unit-briefSize)──
    ['BZ01', 'src/domain/texts.mjs', [["不是挑中了誰。不同持倉上限或選集大小之 S 不能直接比", "不是挑中了誰。輸出另有損益依多空 / tag 之歸因與評估期間三等分(含兩種對照於各段之均)。不同持倉上限或選集大小之 S 不能直接比"], ["以策略庫之一半重跑同一個模組(模組不必改寫),檢驗內容", "以策略庫之一半重跑同一個模組(`0` = 甲半、`1` = 乙半;換鹽 = 換一種切法;模組不必改寫),檢驗內容"], ["一次只執行一個評估指令(不用 shell 迴圈或 `&&` 串接)。要寫進", "一次只執行一個評估指令(不用 shell 迴圈或 `&&` 串接)。(迴圈會檢查每個已完整評估之版本是否仍有檔可重現。)要寫進"]], ['unit-briefSize']], //把整併掉之三句加回 ⇒ 最長之情境逾 15,000
    ['BZ14', 'src/domain/texts.mjs', [["${isVerify ? '機制要說得出它抓到什麼結構、為何換一段期間仍可望成立。' : ''}", "機制要說得出它抓到什麼結構、為何換一段期間仍可望成立。"]], ['unit-briefSize']], //探索類亦重述(重複)
    ['BZ15', 'src/domain/texts.mjs', [["${isVerify ? '機制要說得出它抓到什麼結構、為何換一段期間仍可望成立。' : ''}", ""]], ['unit-briefSize']], //驗證類失去該句
    ['BZ02', 'src/domain/texts.mjs', [["**提案不影響本節點之任務**(仍以指定之臂交付,不因想提案而多做實驗)。", ""]], ['unit-briefSize']], //armProposals 之「不影響本節點之任務」被刪
    ['BZ03', 'src/domain/texts.mjs', [["(isVerify ? ';迴圈會記錄完整評估之次數與相異選集數' : '')", "''"]], ['unit-briefSize']], //驗證類不再有「相異選集數」之記錄說明
    ['BZ04', 'src/domain/texts.mjs', [["不是績效之依據,**也不計入判讀**;", "不是績效之依據;"]], ['unit-briefSize']], //--period train 之「不計入判讀」被刪
    ['BZ05', 'src/domain/texts.mjs', [["**只供診斷**(見 §5)。", "**只供診斷**。"]], ['unit-briefSize']], //交叉引用之字樣被刪
    ['BZ06', 'src/domain/texts.mjs', [["(等效年化之分母),不同規則之間不直接比 S。'", "(等效年化之分母)。'"]], ['unit-briefSize']], //新加之臂屬執行層之「不直接比 S」被刪
    ['BZ07', 'src/domain/texts.mjs', [["outcome: 'improved | neutral | worse | failed(擇一)'", "outcome: ''"]], ['unit-briefSize']], //「擇一值見範本」所指之範本值被刪
    ['BZ08', 'src/domain/texts.mjs', [["試過而關閉是正常結果,如實填寫即可", "如實填寫即可"]], ['unit-briefSize']], //inactiveArms 之說明被刪
    ['BZ09', 'src/domain/texts.mjs', [["**重疊率以 `--mode quick` 量即可,不要為它多跑一次完整評估。**", ""]], ['unit-briefSize']], //--ref 之「以 quick 量即可」被刪
    ['BZ10', 'src/domain/texts.mjs', [["(hasCross() ? '、**其他標的之正負號**", "(false ? '、**其他標的之正負號**"]], ['unit-briefSize']], //其他標的之正負號之說明不出現(情境表之鑑別前提)
    ['BZ11', 'src/domain/texts.mjs', [["let codeRel = rel(pkgRoot ? path.join(pkgRoot, 'src', 'domain') : here)", "let codeRel = rel(here)"]], ['unit-pkgRoot']], //打包後程式夾回到打包檔所在之夾
    ['BZ12', 'src/domain/texts.mjs', [["let codeRootRel = rel(pkgRoot ? path.join(pkgRoot, 'src') : path.resolve(here, '..'))", "let codeRootRel = rel(path.resolve(here, '..'))"]], ['unit-pkgRoot']],
    ['BZ13', 'src/domain/texts.mjs', [["- **訓練期之績效不是目標**:策略庫之每隻", "- **訓練期之績效是目標**:策略庫之每隻"]], ['unit-texts']], //鑑別: 既有之語意斷言仍抓得到
    //── 節點之禁區字樣之補充: 萬用字元、先切換目錄、套件之建置產物與文件(ZN 系列; 規則 R-BT-10 ⑦; 排程第 580 項 ①; 優先測試 unit-verifyZone)──
    ['ZN01', 'src/domain/verifyCmdScan.mjs', [["            else {\n                out += '[^/]*'\n            }", "            else {\n                out += '.*'\n            }"]], ['unit-verifyZone']], //* 跨 /
    ['ZN02', 'src/domain/verifyCmdScan.mjs', [["        else if (c === '?') {\n            out += '[^/]'", "        else if (c === '?') {\n            out += '.'"]], ['unit-verifyZone']], //? 跨 /
    ['ZN03', 'src/domain/verifyCmdScan.mjs', [["else if (c === '{' && g.indexOf('}', i) > 0) {", "else if (false) {"]], ['unit-verifyZone']], //大括號之展開
    ['ZN04', 'src/domain/verifyCmdScan.mjs', [["else if (c === '[' && g.indexOf(']', i + 2) > 0) {", "else if (false) {"]], ['unit-verifyZone']], //字元類
    ['ZN05', 'src/domain/verifyCmdScan.mjs', [["                    i++\n                }\n                out += '.*'", "                    i++\n                }\n                out += '[^/]*'"]], ['unit-verifyZone']], //** 不跨層
    ['ZN06', 'src/domain/verifyCmdScan.mjs', [["...ZONE_FILES.map((f) => `${tree}/${f}`), `${tree}/domain`]),", "...ZONE_FILES.map((f) => `${tree}/${f}`)]),"]], ['unit-verifyZone']], //domain 夾本身不在候選
    ['ZN07', 'src/domain/verifyCmdScan.mjs', [["let ZONE_TREES = ['src', 'lib', 'node_modules/w-trade-adaptivess/src']", "let ZONE_TREES = ['src', 'node_modules/w-trade-adaptivess/src']"]], ['unit-verifyZone']], //舊制之 lib
    ['ZN08', 'src/domain/verifyCmdScan.mjs', [["let ZONE_TREES = ['src', 'lib', 'node_modules/w-trade-adaptivess/src']", "let ZONE_TREES = ['src', 'lib']"]], ['unit-verifyZone']], //套件裝於 node_modules
    ['ZN09', 'src/domain/verifyCmdScan.mjs', [["    'tools/libCheck.mjs',\n]", "]"]], ['unit-verifyZone']], //庫況體檢之程式不在清單
    ['ZN10', 'src/domain/verifyCmdScan.mjs', [["        let m = ZONE_CD.exec(part)", "        let m = null"]], ['unit-verifyZone']], //不認切換目錄
    ['ZN11', 'src/domain/verifyCmdScan.mjs', [["let top = st.stack.length ? st.stack.pop() : { dir: null, tail: '' }", "let top = { dir: null, tail: '' }"]], ['unit-verifyZone']], //popd 不回原目錄
    ['ZN12', 'src/domain/verifyCmdScan.mjs', [["            if (kw === 'pushd' || kw === 'push-location') {\n                st.stack.push({ dir: st.dir, tail: st.tail })\n            }\n", ""]], ['unit-verifyZone']], //pushd 不入堆疊
    ['ZN13', 'src/domain/verifyCmdScan.mjs', [["if (/^(?:\\/d|-[A-Za-z-]+)$/i.test(ws[k])) {", "if (false) {"]], ['unit-verifyZone']], //cmd 之 /d 與選項不略過
    ['ZN15', 'src/domain/verifyCmdScan.mjs', [["let r = abs ? absOf(rootN || '/', t).replace(/\\\\/g, '/') : join(base, t)", "let r = abs ? absOf(rootN || '/', t).replace(/\\\\/g, '/') : t"]], ['unit-verifyZone']], //相對路徑不依目錄解析與正規化
    ['ZN16', 'src/domain/verify.mjs', [["                        zone = zr.state", "                        void 0"]], ['unit-verifyZone']], //跨呼叫不沿用切換
    ['ZN17', 'src/domain/verify.mjs', [["zst = { dir: known ? rel.replace(/\\\\/g, '/') : null, tail: '', stack: [] }", "zst = zone"]], ['unit-verifyZone']], //不理會 workdir
    ['ZN18', 'src/domain/verify.mjs', [["if (typeof inp.command === 'string' && wdz === undefined) {\n                        zone = zr.state", "if (typeof inp.command === 'string') {\n                        zone = zr.state"]], ['unit-verifyZone']], //帶 workdir 之呼叫改變持續之目錄
    ['ZN19', 'src/domain/verify.mjs', [["                if (nodeRules) {\n                    let rootAbs", "                if (true) {\n                    let rootAbs"]], ['unit-verifyZone']], //做夢亦套用
    ['ZN20', 'src/domain/verify.mjs', [["|node_modules[\\\\\\\\/]+${escRe(PKG_NAME)}[\\\\\\\\/]+(?:dist|docs|sgud|test|README)", "|node_modules[\\\\\\\\/]+${escRe(PKG_NAME)}[\\\\\\\\/]+(?:docs|sgud|test|README)"]], ['unit-verifyZone']], //dist 不在
    ['ZN21', 'src/domain/verify.mjs', [["(?:dist|docs|sgud|test|README)", "(?:dist|sgud|test|README)"]], ['unit-verifyZone']], //docs 不在
    ['ZN22', 'src/domain/verify.mjs', [["(?:dist|docs|sgud|test|README)", "(?:dist|docs|test|README)"]], ['unit-verifyZone']], //sgud 不在
    ['ZN23', 'src/domain/verify.mjs', [["(?:dist|docs|sgud|test|README)", "(?:dist|docs|sgud|README)"]], ['unit-verifyZone']], //test 不在
    ['ZN24', 'src/domain/verify.mjs', [["(?:dist|docs|sgud|test|README)", "(?:dist|docs|sgud|test)"]], ['unit-verifyZone']], //README 不在
    ['ZN25', 'src/domain/verify.mjs', [["|dist[\\\\\\\\/]+${escRe(PKG_NAME)}`, 'i')", "`, 'i')"]], ['unit-verifyZone']], //專案內之 dist/<套件名> 不在
    ['ZN26', 'src/domain/verify.mjs', [["zoneToolOf(inp, zst, { root: rootAbs, tool })", "{ texts: [], glob: null, state: zone }"]], ['unit-verifyZone']], //非殼層之工具輸入不判
    ['ZN27', 'src/domain/verifyCmdScan.mjs', [["let join = (base, t) => path.posix.normalize(base ? path.posix.join(base, t) : t)", "let join = (base, t) => (base ? path.posix.join(base, t) : t)"]], ['unit-verifyZone']], //路徑字不正規化(./、..)
    ['ZN28', 'src/domain/verifyCmdScan.mjs', [["for (let variant of [stmt, stmt.replace(/[\"'^`]/g, '')]) {", "for (let variant of [stmt]) {"]], ['unit-verifyZone']], //不取去引號 / 跳脫字元之版本
    ['ZN29', 'src/domain/verifyCmdScan.mjs', [["if (r !== t || !origToks.has(tok)) {", "if (r !== t) {"]], ['unit-verifyZone']], //去引號後才成形之字不另列
    ['ZN30', 'src/domain/verifyCmdScan.mjs', [["        if (depth < 2) {", "        if (false) {"]], ['unit-verifyZone']], //引號內之內嵌指令不遞迴
    ['ZN31', 'src/domain/verifyCmdScan.mjs', [["(?:(?:then|do|else|command|builtin|eval|exec)\\s+)?(cd|chdir", "(cd|chdir"]], ['unit-verifyZone']], //cd 之前綴與控制結構之關鍵字
    ['ZN32', 'src/domain/verifyCmdScan.mjs', [["            if (ZONE_DIR_RE.test(baseOf())) {\n                dirHit = true\n            }\n", ""]], ['unit-verifyZone']], //切換後之目錄本身落在禁區夾不列
    ['ZN33', 'src/domain/verifyCmdScan.mjs', [["                else {\n                    st.tail = r === '.' ? '' : r\n                }", "                else {\n                    st.tail = ''\n                }"]], ['unit-verifyZone']], //目錄不確定後不累積相對鏈
    ['ZN34', 'src/domain/verifyCmdScan.mjs', [["                if (r === '..' || r.startsWith('../')) {", "                if (false) {"]], ['unit-verifyZone']], //逾專案根者不改為不確定(上層之同名夾 ../src 被當成本套件之 src; ⑦b 之不列案)
    ['ZN35', 'src/domain/verifyCmdScan.mjs', [["'sgud', 'sgud/rule/rulebook.md', 'sgud/state/state.md',", "'sgud',"]], ['unit-verifyZone']], //套件之 sgud 之代表檔不在候選
    ['ZN36', 'src/domain/verifyCmdScan.mjs', [["let raw = [...bases, ...(bases.length ? [] : globs)]", "let raw = [...bases, ...globs]"]], ['unit-verifyZone']], //有路徑欄者樣式欄亦單獨判(誤報)
    ['ZN37', 'src/domain/verifyCmdScan.mjs', [["/grep|search/i.test(tool) ? ['glob', 'include'] : ['pattern', 'glob', 'include']", "['pattern', 'glob', 'include']"]], ['unit-verifyZone']], //Grep 類之 pattern(內容之正規式)當路徑
    ['ZN38', 'src/domain/verifyCmdScan.mjs', [["(g.match(/\\*/g) || []).length > 16", "false"]], ['unit-verifyZone']], //萬用字元過多者不列
    ['ZN40', 'src/domain/verifyCmdScan.mjs', [["let inner = typeof qd === 'string' ? qd.slice(1, -1) : ''", "let inner = qd.slice(1, -1)"]], ['unit-scanListRoot']], //指令內越界之佔位符(控制字元)取不到引號段而拋錯
    //── 做夢之搜尋樣式之去除: 樣式來源整段先定(SQ 系列; 規則 R-BT-8; 排程第 576 項 ②; 優先測試 unit-cmdScan)──
    ['SQ01', 'src/domain/verifyCmdScan.mjs', [["return t[j] === 'e' ? (j === t.length - 1 ? 2 : t.slice(0, j + 1)) : 0", "return t[j] === 'e' ? 2 : 0"]], ['unit-cmdScan']], //-e 附值當成值在下一字
    ['SQ02', 'src/domain/verifyCmdScan.mjs', [["return t.includes('=') ? t.slice(0, t.indexOf('=') + 1) : 2", "return 2"]], ['unit-cmdScan']], //--regexp=值 / --regexp 之縮寫 附值者當成值在下一字
    ['SQ03', 'src/domain/verifyCmdScan.mjs', [["(patFileOf(m0[0], toks[k]) || eOf(m0[0], toks[k]) ||", "(patFileOf(m0[0], toks[k]) ||"]], ['unit-cmdScan']], //運算元之後之 -e 不算樣式來源
    ['SQ04', 'src/domain/verifyCmdScan.mjs', [["                //其後有給樣式之選項: 此引數是路徑; 繼續往後處理(其後之 -e 類之值須去)\n                removed = true\n", "                removed = true\n                break\n"]], ['unit-cmdScan']], //其後之 -e 之值不去
    ['SQ05', 'src/domain/verifyCmdScan.mjs', [["nameRe: 'g', listOnly: 'f' },", "nameRe: 'g', listOnly: '' },"]], ['unit-cmdScan']], //ack 之 -f 不使無位置樣式
    ['SQ06', 'src/domain/verifyCmdScan.mjs', [["'depth', 'width', 'workers'], nameRe: 'g'", "'depth', 'width', 'workers'], nameRe: ''"]], ['unit-cmdScan']], //ag 之 -g 不使無位置樣式
    ['SQ07', 'src/domain/verifyCmdScan.mjs', [["'max-count'], nameRe: 'g', listOnly: 'f' },", "'max-count'], nameRe: '', listOnly: 'f' },"]], ['unit-cmdScan']], //ack 之 -g 不使無位置樣式
    ['SQ08', 'src/domain/verifyCmdScan.mjs', [["val: j + 1 < t.length ? 1 : (tb.num.includes(t[j]) ? 3 : 2)", "val: j + 1 < t.length ? 1 : 2"]], ['unit-cmdScan']], //數字值之選項吞下一字(不論數字與否)
    ['SQ09', 'src/domain/verifyCmdScan.mjs', [["if (!num || /^\\d+$/.test(dropQuotes(t))) {", "if (true) {"]], ['unit-cmdScan']], //數字值之判定不做
    ['SQ10', 'src/domain/verifyCmdScan.mjs', [["val: m[2] !== undefined ? 1 : (tb.longNum.includes(m[1]) ? 3 : 2)", "val: m[2] !== undefined ? 1 : 2"]], ['unit-cmdScan']], //長選項之數字值
    ['SQ11', 'src/domain/verifyCmdScan.mjs', [["longVal: ['after', 'before', 'context', 'ignore', 'ignore-dir',", "longVal: ['after', 'before', 'context', 'ignore',"]], ['unit-cmdScan']], //ag 之 --ignore-dir 之值當成樣式
    ['SQ12', 'src/domain/verifyCmdScan.mjs', [["if (/(?:^|[\\\\/])ack(?:\\.exe)?$/i.test(head)) {", "if (/^ack$/i.test(head)) {"]], ['unit-cmdScan']], //ack 之指令名(路徑前綴、.exe)
    ['SQ13', 'src/domain/verifyCmdScan.mjs', [["            if (!endOpts && t === '--') {", "            if (false) {"]], ['unit-cmdScan']], //「--」不終止選項
    ['SQ14', 'src/domain/verifyCmdScan.mjs', [["(isFindstr && /^\\/[CG]:/i.test(toks[k]))", "(isFindstr && /^\\/G:/i.test(toks[k]))"]], ['unit-cmdScan']], //findstr 之運算元之後之 /C:
    ['SQ15', 'src/domain/verifyCmdScan.mjs', [["return t === '--match' ? 2 : (t.startsWith('--match=') ? '--match=' : 0)", "return 0"]], ['unit-cmdScan']], //ack 之 --match
    ['SQ16', 'src/domain/verifyCmdScan.mjs', [["            if (!endOpts && (fam === 'ag' || fam === 'ack') && t.startsWith('-')) {", "            if (false) {"]], ['unit-cmdScan']], //ag / ack 不另依語法
    ['SQ17', 'src/domain/verifyCmdScan.mjs', [["            if (/[&`<>()]|\\$\\(/.test(dropQuotes(t))) {", "            if (false) {"]], ['unit-cmdScan']], //重導向 / 背景 / 命令替換為界之判定
    ['SQ18', 'src/domain/verifyCmdScan.mjs', [["                        if (!hasSubst(toks[k])) {\n                            toks[k] = ' '\n                        }\n                        break", "                        toks[k] = ' '\n                        break"]], ['unit-cmdScan']], //-e 之值含命令替換亦去
    ['SQ19', 'src/domain/verifyCmdScan.mjs', [["/^--reg(?:e(?:x(?:p)?)?)?(?:=|$)/", "/^--regexp(?:=|$)/"]], ['unit-cmdScan']], //GNU grep 之長選項縮寫
    ['SQ20', 'src/domain/verifyCmdScan.mjs', [["                if (!hasSubst(t)) {\n                    toks[i] = ev\n                }", "                toks[i] = ev"]], ['unit-cmdScan']], //-e 附值之值含命令替換亦去
    ['SQ21', 'src/domain/verifyCmdScan.mjs', [["                    if (!hasSubst(t)) {\n                        toks[i] = ' '\n                    }\n                    removed = true\n                    break", "                    toks[i] = ' '\n                    removed = true\n                    break"]], ['unit-cmdScan']], //位置樣式含命令替換亦去
    //── 計時器相關函數之觀察回調 opt.onTrace(TR 系列; 規則 R-PKG-8; 排程第 477 項 ①; 優先測試 unit-timerTrace)──
    ['TR01', 'src/arsi/resources.mjs', [["        if (trace) {\n            trace('sample', { cpu, ramUsedGB: r.ramUsedGB })\n        }\n", ""]], ['unit-timerTrace']],
    ['TR02', 'src/arsi/resources.mjs', [["        if (trace) {\n            trace('start', { sampleSec })\n        }\n        sample()", "        sample()\n        if (trace) {\n            trace('start', { sampleSec })\n        }"]], ['unit-timerTrace']], //start 晚於首次取樣
    ['TR03', 'src/arsi/resources.mjs', [["            timer = null\n            if (trace) {\n                trace('stop', {})\n            }\n        }", "            timer = null\n        }\n        if (trace) {\n            trace('stop', {})\n        }"]], ['unit-timerTrace']], //未在取樣者亦發 stop
    ['TR04', 'src/arsi/resources.mjs', [["                if (trace) {\n                    trace('wait-block', { tag, cpu: last.cpu, ramUsedGB: last.ramUsedGB })\n                }\n", ""]], ['unit-timerTrace']],
    ['TR05', 'src/arsi/resources.mjs', [["trace('wait-poll', { tag, cpu: last.cpu, ramUsedGB: last.ramUsedGB, sleepMs })", "trace('wait-poll', { tag, cpu: last.cpu, ramUsedGB: last.ramUsedGB, sleepMs: pollSec * 1000 })"]], ['unit-timerTrace']], //事件之毫秒數不含抖動
    ['TR06', 'src/arsi/resources.mjs', [["trace('wait-forced', { tag, waitedSec, forced: true })", "trace('wait-forced', { tag, waitedSec, forced: false })"]], ['unit-timerTrace']],
    ['TR07', 'src/arsi/resources.mjs', [["trace('wait-pass', { tag, waitedSec: Math.round(sec), forced: false, limited: true })", "trace('wait-pass', { tag, waitedSec: Math.round(sec), forced: false, limited: false })"]], ['unit-timerTrace']],
    ['TR08', 'src/arsi/resources.mjs', [["trace('wait-pass', { tag, waitedSec: 0, forced: false, limited: false })", "void 0"]], ['unit-timerTrace']], //未設上限之放行不發事件
    ['TR09', 'src/arsi/resources.mjs', [["    let trace = getTrace(opt)", "    let trace = null"]], ['unit-timerTrace']],
    ['TR10', 'src/domain/proc.mjs', [["            if (trace) {\n                trace('timeout', { timeoutMs })\n            }\n", ""]], ['unit-timerTrace']],
    ['TR11', 'src/domain/proc.mjs', [["    if (trace && typeof p.pid === 'number') {", "    if (trace) {"]], ['unit-timerTrace']], //起不來者亦發 spawn
    ['TR12', 'src/domain/proc.mjs', [["            if (trace) {\n                trace('exit', { code })\n            }\n", ""]], ['unit-timerTrace']],
    ['TR13', 'src/domain/proc.mjs', [["        if (trace) {\n            trace('error', { message: getErrorMessage(err) })\n        }\n        resolve({", "        resolve({"]], ['unit-timerTrace']], //同步拋出之 spawn 失敗不發 error(此路徑於測試以 cwd 不存在觸發之非同步 error 為主; 見報告)
    ['TR14', 'src/arsi/waitEnd.mjs', [["let RECHECK_MS = 1500", "let RECHECK_MS = 1000"]], ['unit-timerTrace']],
    ['TR15', 'src/arsi/waitEnd.mjs', [["                if (trace) {\n                    trace('round-done', {})\n                }\n", ""]], ['unit-timerTrace']],
    ['TR16', 'src/arsi/waitEnd.mjs', [["                trace('recheck', {})\n", ""]], ['unit-timerTrace']],
    ['TR17', 'src/arsi/waitEnd.mjs', [["        if (!lk.running && (sawLock || existsSync(fpLock))) {", "        if (!lk.running) {"]], ['unit-timerTrace']], //未見過鎖亦復查
    ['TR18', 'src/arsi/waitEnd.mjs', [[".filter((e) => Date.parse(e.at) >= since)", ".filter(() => true)"]], ['unit-timerTrace']], //since 不濾
    ['TR19', 'src/arsi/waitEnd.mjs', [["if (now() - t0 > timeoutMs) {", "if (now() - t0 >= timeoutMs) {"]], ['unit-timerTrace']], //逾時之邊界
    ['TR20', 'src/arsi/waitEnd.mjs', [["return finish(5, 'vanished',", "return finish(4, 'vanished',"]], ['unit-timerTrace']],
    ['TR21', 'src/arsi/waitEnd.mjs', [["            trace('sleep', { ms: pollMs })\n", ""]], ['unit-timerTrace']],
    ['TR22', 'src/arsi/waitEnd.mjs', [["trace('poll', { events: seen, running: !!lk.running, sawLock })", "trace('poll', { events: seen, running: !lk.running, sawLock })"]], ['unit-timerTrace']],
    ['TR23', 'src/tools/waitEvent.mjs', [["process.exit(await waitRunEnd({ fpEvents, fpLock, since, timeoutMs, pollMs }))", "process.exit(await waitRunEnd({ fpEvents, fpLock, since: 0, timeoutMs, pollMs }))"]], ['unit-timerTrace']], //工具接線: since 不傳
    //── 往上找套件根(PK 系列; 排程第 477 項 ②; 優先測試 unit-pkgRoot)──
    ['PK01', 'src/domain/pkgRoot.mjs', [["r.success.name === name", "true"]], ['unit-pkgRoot']], //不核對套件名
    ['PK02', 'src/domain/pkgRoot.mjs', [["        let up = path.dirname(d)\n        if (up === d) {\n            return null\n        }\n        d = up", "        return null"]], ['unit-pkgRoot']], //不往上找
    ['PK03', 'src/domain/fillKeys.mjs', [["    if (root && fs.existsSync(path.join(root, 'src', 'eval'))) {", "    if (false) {"]], ['unit-pkgRoot']], //SRC 不依套件根
    ['PK04', 'src/domain/fillKeys.mjs', [["let root = pkgRootOf(here, pkgName)", "let root = null"]], ['unit-pkgRoot']],
    //── 588 項 ②: 做夢更新專案 state.md 之說明之量尺並列(優先測試 unit-fakeRound 之整輪)──
    ['FR01', 'src/domain/domain.mjs', [["        lines.push(...unproposedNoteOf(a.proposals))\n", ""]], ['unit-fakeRound']], //輪末鉤子內「方向未入前緣」一行之呼叫站點被刪(排程第 477 項 ③)
    ['DS01', 'src/domain/domain.mjs', [["**目前「挑選內容(組成對照之超額)最高且可信」之成品與「回測期 S 最高且可信」之成品(並列;同一個者寫一次並註明)**", "**目前回測期 S 最高且可信之成品**"]], ['unit-fakeRound']], //回到只列 S 最高者
    //── 輸入之值與必給件之檢測(IN 系列; 排程第 607 項、第 477 項 ④之餘項; R-EV-54; 優先測試 unit-cliValues、unit-inputGates、unit-inputOpt)──
    //  命令列之值之種類表(CLI_VALUES)與其檢查(cliMsgOf)
    ['IN01', 'src/cfg.mjs', [["rsi: { nodes: 'posInt', arms:", "rsi: { arms:"]], ['unit-cliValues']], //--nodes 之值不驗
    ['IN02', 'src/cfg.mjs', [["arms: 'posInt', parallel:", "parallel:"]], ['unit-cliValues']],
    ['IN03', 'src/cfg.mjs', [["parallel: 'posInt', workers:", "workers:"]], ['unit-cliValues']],
    ['IN04', 'src/cfg.mjs', [["workers: 'posInt', rounds:", "rounds:"]], ['unit-cliValues']],
    ['IN05', 'src/cfg.mjs', [["rounds: 'posInt', par:", "par:"]], ['unit-cliValues']],
    ['IN06', 'src/cfg.mjs', [["par: 'posInt', round: 'posInt' },", "round: 'posInt' },"]], ['unit-cliValues']],
    ['IN07', 'src/cfg.mjs', [["par: 'posInt', round: 'posInt' },", "par: 'posInt' },"]], ['unit-cliValues']],
    ['IN08', 'src/cfg.mjs', [["rankCompare: { k: 'posInt' },", "rankCompare: {},"]], ['unit-cliValues']],
    ['IN09', 'src/cfg.mjs', [["quota: { max: 'num' },", "quota: { max: 'posNum' },"]], ['unit-cliValues']], //--max 不收 0 與負數
    ['IN10', 'src/cfg.mjs', [["'timeout-min': 'timerMin', 'poll-sec'", "'timeout-min': 'posNum', 'poll-sec'"]], ['unit-cliValues']], //逾時分鐘不設上限
    ['IN11', 'src/cfg.mjs', [["'poll-sec': 'timerSec', 'since': 'time' },", "'poll-sec': 'posNum', 'since': 'time' },"]], ['unit-cliValues']],
    ['IN12', 'src/cfg.mjs', [["'poll-sec': 'timerSec', 'since': 'time' },", "'poll-sec': 'timerSec' },"]], ['unit-cliValues']], //--since 之值不驗
    ['IN13', 'src/cfg.mjs', [["armDecide: { selectable: { enum: ['true', 'false'] } },", "armDecide: {},"]], ['unit-cliValues']],
    ['IN14', 'src/cfg.mjs', [["return kind.enum.includes(v.trim()) ?", "return kind.enum.includes(v) ?"]], ['unit-cliValues']], //列舉不去頭尾空白
    ['IN15', 'src/cfg.mjs', [["return timeMsOf(v) === null ?", "return timeMsOf(v) === undefined ?"]], ['unit-cliValues']], //時間字串恆合格
    ['IN16', 'src/cfg.mjs', [["return rsiNumOf(v, kind) === null ? `invalid --${nm}", "return rsiNumOf(v, kind) === undefined ? `invalid --${nm}"]], ['unit-cliValues']], //數字恆合格
    ['IN17', 'src/cfg.mjs', [["return rsiNumOf(token, 'posInt') === null ?", "return rsiNumOf(token, 'posInt') === undefined ?"]], ['unit-cliValues']], //輪次恆合格
    ['IN18', 'src/cfg.mjs', [["return token.split(',').every((x) =>", "return token.split(',').some((x) =>"]], ['unit-cliValues']], //前綴清單任一合格即可
    ['IN19', 'src/cfg.mjs', [["[A-Za-z0-9_-]{1,64}$/.test(x)", "[A-Za-z0-9_-]{1,65}$/.test(x)"]], ['unit-cliValues']], //前綴長度上限 65
    ['IN20', 'src/cfg.mjs', [["return s.enum.includes(token) ? null :", "return true ? null :"]], ['unit-cliValues']], //位置引數之列舉恆合格
    ['IN21', 'src/cfg.mjs', [["    return valMsg\n}", "    return null\n}"]], ['unit-cliValues']], //值之種類之訊息不回
    ['IN22', 'src/cfg.mjs', [["if (Object.prototype.hasOwnProperty.call(vals, nm) && valMsg === null) {", "if (Object.prototype.hasOwnProperty.call(vals, nm)) {"]], ['unit-cliValues']], //後者覆蓋前者(合格者覆蓋不合者)
    ['IN23', 'src/cfg.mjs', [["let pm = isTool ? posMsgOf(entry, nSeen, a) : null\n                if (pm !== null && valMsg === null) {", "let pm = isTool ? posMsgOf(entry, nSeen, a) : null\n                if (false) {"]], ['unit-cliValues']], //位置引數之值不驗
    ['IN24', 'src/cfg.mjs', [["let pm = isTool ? posMsgOf(entry, nSeen, v) : null\n                    if (pm !== null && valMsg === null) {", "let pm = isTool ? posMsgOf(entry, nSeen, v) : null\n                    if (false) {"]], ['unit-cliValues']], //布林旗標之後之位置引數之值不驗
    ['IN25', 'src/cfg.mjs', [["    let x = rsiNumOf(v, kind)\n    return x === null ? def : x\n}\n\n//CLI_FLAGS", "    let x = Number(v)\n    return x === null ? def : x\n}\n\n//CLI_FLAGS"]], ['unit-cliValues']], //argNumOf 取 Number(原字串)
    //  年月日時分秒之範圍由 wsemi istime 擔任(第 846 項; 原手寫之 calendarOk 及其內部之變異 IN28 ~ IN31 隨之刪除)
    ['IN26', 'src/cfg.mjs', [["$/.test(v) && istime(v.slice(0, 19)))) {", "$/.test(v))) {"]], ['unit-cliValues']], //T2 不核對日曆
    ['IN27', 'src/cfg.mjs', [["$/.test(v) && istime(v.slice(0, 19)))) {", "$/.test(v) && istime(`${v.slice(0, 10)}T00:00:00`))) {"]], ['unit-cliValues']], //只核對日期部分(24 時照收)
    ['IN32', 'src/cfg.mjs', [["$/.test(v) && istime(v.slice(0, 19)))) {", "$/.test(v))) {"]], ['unit-cliValues']], //無時區之時間不核對日曆
    //  設定檔之必給節與路徑欄、派工設定、辨識器
    ['IN34', 'src/cfg.mjs', [["if (o === null || typeof o !== 'object' || Array.isArray(o)) {", "if (o === null) {"]], ['unit-inputGates']],
    ['IN35', 'src/cfg.mjs', [["if (typeof v !== 'string' || v === '') {\n            throw new Error(`invalid ${where}: must be a non-empty string`)", "if (typeof v !== 'string') {\n            throw new Error(`invalid ${where}: must be a non-empty string`)"]], ['unit-inputGates']],
    ['IN36', 'src/cfg.mjs', [["if (typeof st.dispatch.skillsRoot !== 'string') {", "if (false) {"]], ['unit-inputGates']],
    ['IN37', 'src/cfg.mjs', [["        agentsCheck(st.agents, 'settings.agents')", "        void 0"]], ['unit-inputGates']],
    //  IN38 ~ IN40: 規則 R-REC-54、R-RUN-13 起該正規式另認 rsi.formGate / rsi.backfill(錨點隨之; 變異同前)
    ['IN38', 'src/cfg.mjs', [["source\\.libraryRoot|rsi\\.(?:rankBy|formGate|backfill)|settings[.:]|backtest:", "source\\.libraryRoot|settings[.:]|backtest:"]], ['unit-inputGates']],
    ['IN39', 'src/cfg.mjs', [["rsi\\.(?:rankBy|formGate|backfill)|settings[.:]|backtest:", "rsi\\.(?:rankBy|formGate|backfill)|settings\\.|backtest:"]], ['unit-inputGates']],
    ['IN40', 'src/cfg.mjs', [["settings[.:]|backtest:|score\\.freqBands:)", "settings[.:]|score\\.freqBands:)"]], ['unit-inputGates']], //錨點隨 R-EV-57(inputMsgOf 加 score.freqBands:)而改
    //  進入檔與工具之讀取處(取檢查合格之轉換值; 字串旗標取原字串)
    ['IN41', 'src/cli/rsi.mjs', [["let cliInt = (k) => argNumOf(k, 'posInt', null)", "let cliInt = (k) => {\n    let v = argOf(k, null)\n    return Number.isInteger(v) && v >= 1 ? v : null\n}"]], ['unit-cliValues']],
    ['IN42', 'src/cli/rsi.mjs', [["let parArg = argNumOf('par', 'posInt', null)", "let parArg = argOf('par', null)"]], ['unit-cliValues']],
    ['IN43', 'src/cli/rsi.mjs', [["let rd = argNumOf('round', 'posInt', 0)\n    let fpTxt", "let rd = argOf('round', 0)\n    let fpTxt"]], ['unit-cliValues']],
    ['IN44', 'src/cli/rsi.mjs', [["let rd = argNumOf('round', 'posInt', 0)\n    let fpJs", "let rd = argOf('round', 0)\n    let fpJs"]], ['unit-cliValues']],
    ['IN45', 'src/cli/rsi.mjs', [["let why = String(argStrOf('why', ''))", "let why = String(argOf('why', ''))"]], ['unit-cliValues']],
    ['IN46', 'src/cli/rsi.mjs', [["why: String(argStrOf('why', ''))", "why: String(argOf('why', ''))"]], ['unit-cliValues']],
    ['IN47', 'src/cli/rsi.mjs', [["let whyArg = doRearm ? argStrOf('why', '') : ''", "let whyArg = doRearm ? argOf('why', '') : ''"]], ['unit-cliValues']],
    ['IN48', 'src/tools/waitEvent.mjs', [["let since = i0 >= 0 ? timeMsOf(process.argv[i0 + 1]) : Date.now()", "let since = Date.now()"]], ['unit-cliValues']], //--since 不採
    ['IN49', 'src/tools/waitEvent.mjs', [["argNumOf('timeout-min', 'timerMin', 110) * 60000", "argNumOf('timeout-min', 'timerMin', 110) * 1000"]], ['unit-cliValues']],
    ['IN50', 'src/tools/waitEvent.mjs', [["Math.max(2, argNumOf('poll-sec', 'timerSec', 20)) * 1000", "Math.max(1, argNumOf('poll-sec', 'timerSec', 20)) * 1000"]], ['unit-cliValues']],
    ['IN51', 'src/tools/quota.mjs', [["let max = argNumOf('max', 'num', preNum.quotaMaxPercent)", "let max = preNum.quotaMaxPercent"]], ['unit-cliValues']],
    ['IN52', 'src/tools/rankCompare.mjs', [["let k = argNumOf('k', 'posInt', 10)", "let k = 10"]], ['unit-cliValues']],
    ['IN53', 'src/tools/roundDigest.mjs', [["if (argRound !== undefined && !hasRound) {", "if (false) {"]], ['unit-cliValues']], //不存在之輪次印空摘要
    ['IN54', 'src/tools/roundDigest.mjs', [["let round = argRound !== undefined ? rsiNumOf(argRound, 'posInt') :", "let round = argRound !== undefined ? 1 :"]], ['unit-cliValues']],
    ['IN55', 'src/tools/dreamProfile.mjs', [["if (arg !== undefined && !rounds.includes(round)) {", "if (false) {"]], ['unit-cliValues']],
    ['IN56', 'src/tools/scanCheck.mjs', [["if (only && only.some((p) => !docs.some((d) => String(d.nodeId).startsWith(p)))) {", "if (only && only.every((p) => !docs.some((d) => String(d.nodeId).startsWith(p)))) {"]], ['unit-cliValues']], //只有全部未命中才拒
    ['IN57', 'src/tools/scanCheck.mjs', [["if (only && only.some((p) => !docs.some((d) => String(d.nodeId).startsWith(p)))) {", "if (false) {"]], ['unit-cliValues']],
    ['IN58', 'src/tools/armInactive.mjs', [["let key = argStrOf('node', null)", "let key = argOf('node', null)"]], ['unit-cliValues']],
    ['IN59', 'src/tools/armInactive.mjs', [["let why = argStrOf('why', null)", "let why = argOf('why', null)"]], ['unit-cliValues']],
    ['IN60', 'src/tools/armDecide.mjs', [["let id = argStrOf('id', null)", "let id = argOf('id', null)"]], ['unit-cliValues']],
    ['IN61', 'src/tools/armDecide.mjs', [["selectable: selArg === null ? undefined : selArg.trim() === 'true',", "selectable: selArg === null ? undefined : !(selArg === false || selArg === 'false'),"]], ['unit-cliValues']], //原式
    ['IN62', 'src/tools/exposure.mjs', [["let why = argStrOf('why', null)", "let why = argOf('why', null)"]], ['unit-cliValues']],
    //  保留期之門、日誌名、ARSI_ROOT
    ['IN63', 'src/cli/build.mjs', [["(ho !== undefined && ho !== null && !istime(ho) ? 'periods.holdoutFrom' : null)", "(false ? 'periods.holdoutFrom' : null)"]], ['unit-inputGates']],
    ['IN64', 'src/cli/build.mjs', [["let bad = !istime(endTime) ?", "let bad = false ?"]], ['unit-inputGates']],
    ['IN65', 'src/cli/build.mjs', [["ho !== undefined && ho !== null && !istime(ho)", "ho !== undefined && ho !== null && typeof ho !== 'string'"]], ['unit-inputGates']], //只核對型別
    ['IN66', 'src/cli/launch.mjs', [["/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(name)", "/^[A-Za-z0-9._-]{1,64}$/.test(name)"]], ['unit-inputGates']],
    ['IN67', 'src/cli/launch.mjs', [[" || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name)", ""]], ['unit-inputGates']],
    ['IN68', 'src/cli/launch.mjs', [["if (!fsIsFolder(FD_ROOT, { followLink: true })) {", "if (false) {"]], ['unit-inputGates']],
    //  禁區字樣之來源(verify.mjs)、rankBy、backtest 之布林與節
    ['IN70', 'src/domain/verify.mjs', [["    if (!Array.isArray(items)) {\n        throw badInput(where, 'an array of { pattern, label }')", "    if (false) {\n        throw badInput(where, 'an array of { pattern, label }')"]], ['unit-inputGates']],
    ['IN71', 'src/domain/verify.mjs', [["typeof x.label === 'string' && x.label.trim() !== '' &&", "typeof x.label === 'string' &&"]], ['unit-inputGates']],
    ['IN72', 'src/domain/verify.mjs', [["(x.pattern instanceof RegExp || (typeof x.pattern === 'string' && x.pattern !== ''))", "true"]], ['unit-inputGates']],
    ['IN73', 'src/domain/verify.mjs', [["            catch (err) {\n                ok = false\n            }", "            catch (err) {\n                ok = true\n            }"]], ['unit-inputGates']],
    ['IN74', 'src/domain/verify.mjs', [["let ok = isPlain(x) && typeof x.label", "let ok = typeof x.label"]], ['unit-inputGates']],
    ['IN75', 'src/domain/verify.mjs', [["if (srcLib !== undefined && srcLib !== null && (typeof srcLib !== 'string' || srcLib === '')) {", "if (false) {"]], ['unit-inputGates']],
    ['IN76', 'src/domain/verify.mjs', [["if (gd !== undefined && gd !== null && !isPlain(gd)) {", "if (false) {"]], ['unit-inputGates']],
    ['IN77', 'src/domain/verify.mjs', [["    let next = extraItemsOf(items, 'items')", "    GUARD_EXTRA = []\n    let next = extraItemsOf(items, 'items')"]], ['unit-inputGates']], //無效時先清空
    ['IN78', 'src/domain/verify.mjs', [["else if (!Number.isSafeInteger(attempt) || attempt < 1) {", "else if (false) {"]], ['unit-inputGates']],
    ['IN79', 'src/domain/verify.mjs', [["    strReq(privateRoot, 'opt.privateRoot')\n", ""]], ['unit-inputGates']],
    ['IN80', 'src/domain/verify.mjs', [["    strReq(workDir, 'opt.workDir')\n", ""]], ['unit-inputGates']],
    ['IN81', 'src/domain/verify.mjs', [["let o = objReq(opt, 'opt')\n    let { workDir, attempt,", "let o = opt || {}\n    let { workDir, attempt,"]], ['unit-inputGates']],
    ['IN82', 'src/domain/domain.mjs', [["if (rankByRaw !== undefined && rankByRaw !== null && rankByRaw !== 'content' && rankByRaw !== 'key') {", "if (false) {"]], ['unit-inputGates']],
    ['IN83', 'src/domain/domain.mjs', [["let msg = configMsgOf(err) || inputMsgOf(err)", "let msg = configMsgOf(err)"]], ['unit-inputGates']],
    ['IN84', 'src/domain/backtestCfg.mjs', [["let enabled = b.strict('enabled', true, isBool, 'a boolean')", "let enabled = b.read('enabled') !== false"]], ['unit-inputGates']],
    ['IN85', 'src/domain/backtestCfg.mjs', [["let gradeEnabled = gr.strict('enabled', true, isBool, 'a boolean')", "let gradeEnabled = !(gr.read('enabled') === false)"]], ['unit-inputGates']],
    ['IN86', 'src/domain/backtestCfg.mjs', [["let matchSides = gr.strict('matchSides', true, isBool, 'a boolean')", "let matchSides = gr.read('matchSides') === undefined ? true : gr.read('matchSides')"]], ['unit-inputGates']],
    ['IN87', 'src/domain/backtestCfg.mjs', [["let rl = subOf(b, 'backtest', 'rule', ", "let rl = sectOf(String(b.read('rule')) === '[object Object]' ? b.read('rule') : null, 'backtest.rule', "]], ['unit-inputGates']],
    ['IN88', 'src/domain/backtestCfg.mjs', [["let gr = subOf(b, 'backtest', 'grade', ", "let gr = sectOf(String(b.read('grade')) === '[object Object]' ? b.read('grade') : null, 'backtest.grade', "]], ['unit-inputGates']],
    ['IN89', 'src/domain/backtestCfg.mjs', [["let b = sectOf(st.backtest, ", "let b = sectOf(String(st.backtest) === '[object Object]' ? st.backtest : null, "]], ['unit-inputGates']],
    ['IN90', 'src/domain/backtestCfg.mjs', [["let privateRootArg = pathOf('privateRoot')", "let privateRootArg = b.read('privateRoot')"]], ['unit-inputGates']],
    ['IN91', 'src/domain/backtestCfg.mjs', [["let ledgerDirArg = pathOf('ledgerDir')", "let ledgerDirArg = b.read('ledgerDir')"]], ['unit-inputGates']],
    ['IN92', 'src/domain/backtestCfg.mjs', [["let resultDirArg = pathOf('resultDir')", "let resultDirArg = b.read('resultDir')"]], ['unit-inputGates']],
    //  共用工具區、初始化、臂目錄
    ['IN93', 'src/arsi/toolbox.mjs', [["let maxFileBytes = numReq(rd, 'maxFileBytes', 200 * 1024, 'posInt')", "let maxFileBytes = o.maxFileBytes === undefined || o.maxFileBytes === null ? 200 * 1024 : o.maxFileBytes"]], ['unit-inputGates']],
    ['IN94', 'src/arsi/toolbox.mjs', [["let maxFiles = numReq(rd, 'maxFiles', 200, 'posInt')", "let maxFiles = o.maxFiles === undefined || o.maxFiles === null ? 200 : o.maxFiles"]], ['unit-inputGates']],
    ['IN95', 'src/arsi/toolbox.mjs', [["let checkFile = fnOpt(o.checkFile, 'opt.checkFile')", "let checkFile = typeof o.checkFile === 'function' ? o.checkFile : null"]], ['unit-inputGates']],
    ['IN96', 'src/arsi/toolbox.mjs', [["let checkIndex = fnOpt(o.checkIndex, 'opt.checkIndex')", "let checkIndex = typeof o.checkIndex === 'function' ? o.checkIndex : null"]], ['unit-inputGates']],
    ['IN97', 'src/arsi/toolbox.mjs', [["let codeOf = fnOpt(o.codeOf, 'opt.codeOf')", "let codeOf = typeof o.codeOf === 'function' ? o.codeOf : null"]], ['unit-inputGates']],
    ['IN98', 'src/arsi/toolbox.mjs', [["if (!Array.isArray(exts) || !exts.every((x) => typeof x === 'string')) {", "if (!Array.isArray(exts)) {"]], ['unit-inputGates']],
    ['IN99', 'src/arsi/toolbox.mjs', [["if (/[\\\\/]/.test(indexFile) || indexFile === '.' || indexFile === '..') {", "if (false) {"]], ['unit-inputGates']],
    ['IN100', 'src/arsi/toolbox.mjs', [["let dir = strReq(o.dir, 'opt.dir')", "let dir = o.dir"]], ['unit-inputGates']],
    ['IN101', 'src/arsi/toolbox.mjs', [["let o = objReq(opt, 'opt')", "let o = opt || {}"]], ['unit-inputGates']],
    ['IN102', 'src/arsi/toolbox.mjs', [["let baselineFile = strOpt(rd, 'baselineFile', null)", "let baselineFile = o.baselineFile || null"]], ['unit-inputGates']],
    ['IN103', 'src/tools/initProject.mjs', [["let dry = boolOpt(rd, 'dry', false)", "let dry = o.dry === true"]], ['unit-inputGates']],
    ['IN104', 'src/tools/initProject.mjs', [["let force = boolOpt(rd, 'force', false)", "let force = o.force === true"]], ['unit-inputGates']],
    ['IN105', 'src/tools/initProject.mjs', [["let root = strOpt(rd, 'root', null)", "let root = o.root || null"]], ['unit-inputGates']],
    ['IN106', 'src/tools/initProject.mjs', [["let o = optOf(opt)\n    let rd = rdOf(o)", "let o = opt || {}\n    let rd = rdOf(o)"]], ['unit-inputGates']],
    ['IN107', 'src/domain/armCatalog.mjs', [["if (o[k] !== undefined && o[k] !== null && o[k] !== true && o[k] !== false) {", "if (false) {"]], ['unit-inputGates']],
    ['IN108', 'src/domain/armCatalog.mjs', [["    if (!isPlain(o)) {\n        return { error: 'invalid opt: must be an object' }", "    if (false) {\n        return { error: 'invalid opt: must be an object' }"]], ['unit-inputGates']],
    ['IN109', 'src/domain/armCatalog.mjs', [["if (typeof o.id !== 'string' || !ARM_ID.test(o.id)) {", "if (false) {"]], ['unit-inputGates']],
    ['IN110', 'src/domain/armCatalog.mjs', [["let selectable = boolOpt(rdOf(o), 'selectable', false)", "let selectable = o.selectable"]], ['unit-inputGates']],
    ['IN111', 'src/domain/armCatalog.mjs', [["patch.realize = realizeOf(cur.id, o.selectable)", "patch.realize = realizeOf(cur.id, !o.selectable)"]], ['unit-inputGates']],
    ['IN112', 'src/domain/armCatalog.mjs', [["let o = objReq(opt, 'opt')\n    if (typeof o.id", "let o = opt || {}\n    if (typeof o.id"]], ['unit-inputGates']],
    //  聚合入口之 opt 與必給件(runner、proc、archiveDocs、dispatchers、resources、records、arsi)
    ['IN113', 'src/arsi/runner.mjs', [["let rounds = numReq(rdOf(o), 'rounds', 1, 'nonNegInt')", "let rounds = numReq(rdOf(o), 'rounds', 1, 'posInt')"]], ['unit-inputOpt']],
    ['IN114', 'src/arsi/runner.mjs', [["let rounds = numReq(rdOf(o), 'rounds', 1, 'nonNegInt')", "let rounds = numReq(rdOf(o), 'rounds', 0, 'nonNegInt')"]], ['unit-inputOpt']],
    ['IN115', 'src/arsi/runner.mjs', [["let shouldStop = fnOpt(o.shouldStop, 'opt.shouldStop') || (() => null)", "let shouldStop = typeof o.shouldStop === 'function' ? o.shouldStop : () => null"]], ['unit-inputOpt']],
    ['IN116', 'src/arsi/runner.mjs', [["let runRound = fnReq(o.runRound, 'opt.runRound')", "let runRound = o.runRound"]], ['unit-inputOpt']],
    ['IN117', 'src/arsi/runner.mjs', [["    let o = optOf(opt)\n    let runRound", "    let o = opt || {}\n    let runRound"]], ['unit-inputOpt']],
    ['IN118', 'src/arsi/runner.mjs', [["let cfgO = cfg !== null && typeof cfg === 'object' ? cfg : {}", "let cfgO = cfg"]], ['unit-inputOpt']],
    ['IN119', 'src/arsi/runner.mjs', [["let cliO = cli !== null && typeof cli === 'object' ? cli : {}", "let cliO = cli"]], ['unit-inputOpt']],
    ['IN120', 'src/arsi/runner.mjs', [["    strReq(fpLock, 'fpLock')\n    let o = lockOptOf(opt)", "    let o = lockOptOf(opt)"]], ['unit-inputOpt']], //acquireRunLock 不核對 fpLock
    ['IN121', 'src/arsi/runner.mjs', [["    strReq(fpLock, 'fpLock')\n    let { staleMs, isSame } = lockOptOf(opt)", "    let { staleMs, isSame } = lockOptOf(opt)"]], ['unit-inputOpt']], //peekRunLock 不核對 fpLock
    ['IN122', 'src/arsi/runner.mjs', [["    let o = optOf(opt)\n    return {\n        staleMs:", "    let o = opt || {}\n    return {\n        staleMs:"]], ['unit-inputOpt']], //取鎖與查鎖之 opt 不核對
    ['IN123', 'src/events.mjs', [["if (typeof fpEvents !== 'string' || fpEvents === '' || !isPlain(obj)) {", "if (typeof fpEvents !== 'string' || fpEvents === '') {"]], ['unit-inputOpt']],
    //IN124 為等價變異: 無效之 fpEvents(非字串、空字串)於其後 try 內之 `path.dirname` / `fs.appendFileSync` 即拋而被 catch 吞掉 ⇒ 同回 false、同不寫檔; 前置之檢查只是把「不嘗試」寫明(測試之斷言不分辨)
    ['IN124', 'src/events.mjs', [["if (typeof fpEvents !== 'string' || fpEvents === '' || !isPlain(obj)) {", "if (!isPlain(obj)) {"]], ['unit-inputOpt'], 'equiv'],
    ['IN125', 'src/arsi/runner.mjs', [["    strReq(fpEvents, 'fpEvents')\n", ""]], ['unit-inputOpt']],
    ['IN126', 'src/arsi/runner.mjs', [["            if (isPlain(e)) {\n                out.push(e)\n            }", "            out.push(e)"]], ['unit-inputOpt']],
    ['IN127', 'src/arsi/runner.mjs', [["    if (!Array.isArray(events)) {\n        throw new Error('invalid events", "    if (false) {\n        throw new Error('invalid events"]], ['unit-inputOpt']],
    ['IN128', 'src/arsi/runner.mjs', [["        if (!isPlain(e)) {\n            continue\n        }\n", ""]], ['unit-inputOpt']],
    ['IN129', 'src/domain/proc.mjs', [["Array.isArray(args) && args.length > 0 && args.every((a) => typeof a === 'string')", "Array.isArray(args) && args.length > 0"]], ['unit-inputOpt']],
    ['IN130', 'src/domain/proc.mjs', [["let RUN_NODE_PROC_TIMEOUT_MS = 900000", "let RUN_NODE_PROC_TIMEOUT_MS = 600000"]], ['unit-inputOpt']],
    ['IN131', 'src/domain/proc.mjs', [["numOrDef(o.timeoutMs, 'timerMs', RUN_NODE_PROC_TIMEOUT_MS)", "numOrDef(o.timeoutMs, 'posNum', RUN_NODE_PROC_TIMEOUT_MS)"]], ['unit-inputOpt']],
    ['IN132', 'src/domain/proc.mjs', [["if (o.cwd !== undefined && o.cwd !== null && (typeof o.cwd !== 'string' || o.cwd === '')) {", "if (false) {"]], ['unit-inputOpt']],
    ['IN133', 'src/domain/proc.mjs', [["if (o.env !== undefined && o.env !== null && !isPlain(o.env)) {", "if (false) {"]], ['unit-inputOpt']],
    ['IN134', 'src/domain/proc.mjs', [["if (opt !== undefined && opt !== null && !isPlain(opt)) {", "if (false) {"]], ['unit-inputOpt']],
    ['IN135', 'src/domain/proc.mjs', [["        if (trace) {\n            trace('error', { message: error })\n        }\n        resolve({ code: null, out: '', timeout: false, error })", "        resolve({ code: null, out: '', timeout: false, error })"]], ['unit-inputOpt']],
    ['IN136', 'src/domain/archiveDocs.mjs', [["let maxBytes = numOrDef(maxBytes0, 'posInt', 30000)\n    let keepBytes", "let maxBytes = maxBytes0 === undefined ? 30000 : maxBytes0\n    let keepBytes"]], ['unit-inputOpt']],
    ['IN137', 'src/domain/archiveDocs.mjs', [["let maxBytes = numOrDef(maxBytes0, 'posInt', 30000)\n    let keepRows", "let maxBytes = maxBytes0 === undefined ? 30000 : maxBytes0\n    let keepRows"]], ['unit-inputOpt']],
    ['IN138', 'src/domain/archiveDocs.mjs', [["numOrDef(keepSections0, 'nonNegInt', 2)", "numOrDef(keepSections0, 'nonNegInt', 1)"]], ['unit-inputOpt']],
    ['IN139', 'src/domain/archiveDocs.mjs', [["numOrDef(keepRows0, 'nonNegInt', 14)", "numOrDef(keepRows0, 'nonNegInt', 13)"]], ['unit-inputOpt']],
    ['IN140', 'src/domain/archiveDocs.mjs', [["((v instanceof Date ? dayTWOfMs(v.getTime()) : '') || todayTW())", "(v instanceof Date ? dayTWOfMs(v.getTime()) : todayTW())"]], ['unit-inputOpt']],
    ['IN141', 'src/domain/archiveDocs.mjs', [["let fp = strReq(fp0, 'opt.fp')\n    let maxBytes = numOrDef(maxBytes0, 'posInt', 30000)\n    let keepBytes", "let fp = fp0\n    let maxBytes = numOrDef(maxBytes0, 'posInt', 30000)\n    let keepBytes"]], ['unit-inputOpt']],
    ['IN142', 'src/domain/archiveDocs.mjs', [["numOrDef(keepBytes0, 'nonNegInt', 18000)", "numOrDef(keepBytes0, 'nonNegInt', 17000)"]], ['unit-inputOpt']],
    ['IN143', 'src/arsi/inputs.mjs', [["let kindOk = (k) => k === undefined || k === null || AGENT_KINDS.includes(k)", "let kindOk = () => true"]], ['unit-inputOpt']], //錨點隨 kind 之值域加 codex、antigravity(節點之混用)而更新
    ['IN144', 'src/arsi/inputs.mjs', [["if (!Array.isArray(cfg.fallback) || !cfg.fallback.every((x) => isPlain(x))) {", "if (false) {"]], ['unit-inputOpt']],
    ['IN145', 'src/arsi/inputs.mjs', [[" && cfg.fallback !== null && cfg.fallback !== false) {", " && cfg.fallback !== null) {"]], ['unit-inputOpt']], //fallback: false 亦檢
    ['IN146', 'src/arsi/inputs.mjs', [["        if (!cfg) {\n            continue\n        }", "        if (cfg === undefined) {\n            continue\n        }"]], ['unit-inputOpt']], //假值之角色亦檢
    ['IN147', 'src/arsi/dispatchers.mjs', [["let probe = boolOpt(rdOf(o), 'probe', false)", "let probe = o.probe"]], ['unit-inputOpt']],
    ['IN148', 'src/arsi/dispatchers.mjs', [["numOr(o.probeTimeoutMs, 'timerMs', 60000)", "numOr(o.probeTimeoutMs, 'timerMs', 60001)"]], ['unit-inputOpt']],
    ['IN149', 'src/arsi/dispatchers.mjs', [["if (!isPlain(o) || typeof o.prompt !== 'string' || typeof o.logFile !== 'string' || o.logFile === '') {", "if (false) {"]], ['unit-inputOpt']],
    ['IN150', 'src/arsi/dispatchers.mjs', [["let cwd = strOpt(rdOf(ov), 'cwd', undefined)", "let cwd = ov.cwd"]], ['unit-inputOpt']],
    ['IN151', 'src/arsi/dispatchers.mjs', [["let skillsRoot = inject.wda ? ov.skillsRoot : strReq(ov.skillsRoot, 'opt.skillsRoot')", "let skillsRoot = ov.skillsRoot"]], ['unit-inputOpt']],
    //IN152 為等價變異: 其後之 `agentsCheck(agents)` 之首行即 `objReq(agents, 'opt.agents')`(同一訊息); 兩處重複之核對 —— makeDispatch 之 opt.agents 之訊息由 agentsCheck 產生(checkQuota 亦同)
    ['IN152', 'src/arsi/dispatchers.mjs', [["let agents = objReq(ov.agents, 'opt.agents')", "let agents = ov.agents"]], ['unit-inputOpt'], 'equiv'],
    ['IN153', 'src/arsi/dispatchers.mjs', [["    let o = objReq(opt, 'opt')\n    let agents = objReq(o.agents, 'opt.agents')\n    let inject = o.inject === undefined || o.inject === null ? {} : objReq(o.inject, 'opt.inject')\n    let skillsRoot = inject.wda ? o.skillsRoot", "    let o = opt || {}\n    let agents = objReq(o.agents, 'opt.agents')\n    let inject = o.inject === undefined || o.inject === null ? {} : objReq(o.inject, 'opt.inject')\n    let skillsRoot = inject.wda ? o.skillsRoot"]], ['unit-inputOpt']], //checkQuota 之 opt 不核對
    ['IN154', 'src/arsi/resources.mjs', [["let opt = optOf(opt0)", "let opt = opt0 || {}"]], ['unit-inputOpt']],
    ['IN155', 'src/arsi/records.mjs', [["let nodeDir = strReq(o.nodeDir, 'opt.nodeDir')", "let nodeDir = o.nodeDir"]], ['unit-inputOpt']],
    ['IN156', 'src/arsi/records.mjs', [["let dreamDir = strReq(o.dreamDir, 'opt.dreamDir')", "let dreamDir = o.dreamDir"]], ['unit-inputOpt']],
    ['IN157', 'src/arsi/records.mjs', [["let trashDir = strOpt(rdOf(o), 'trashDir', undefined)", "let trashDir = o.trashDir"]], ['unit-inputOpt']],
    ['IN158', 'src/arsi/records.mjs', [["let o = objReq(opt, 'opt')\n    let nodeDir", "let o = opt || {}\n    let nodeDir"]], ['unit-inputOpt']],
    ['IN159', 'src/arsi/arsi.mjs', [["let gate = fnOpt(o.gate, 'opt.gate')", "let gate = typeof o.gate === 'function' ? o.gate : null"]], ['unit-inputOpt']],
    ['IN160', 'src/arsi/arsi.mjs', [["        fnReq(texts[k], `opt.texts.${k}`)\n", ""]], ['unit-inputOpt']],
    ['IN161', 'src/arsi/arsi.mjs', [["let dispatch = fnReq(o.dispatch, 'opt.dispatch')", "let dispatch = o.dispatch"]], ['unit-inputOpt']],
    ['IN162', 'src/arsi/arsi.mjs', [["let workDir = strReq(o.workDir, 'opt.workDir')", "let workDir = o.workDir"]], ['unit-inputOpt']],
    ['IN163', 'src/arsi/arsi.mjs', [["let records = objAnyReq(o.records, 'opt.records')", "let records = o.records"]], ['unit-inputOpt']],
    ['IN164', 'src/arsi/arsi.mjs', [["let records = objAnyReq(o.records, 'opt.records')", "let records = objReq(o.records, 'opt.records')"]], ['unit-inputOpt']], //注入之元件不收類別實例
    ['IN165', 'src/arsi/arsi.mjs', [["    let o = objReq(opt, 'opt')\n    //注入", "    let o = opt || {}\n    //注入"]], ['unit-inputOpt']],
    ['IN166', 'src/arsi/arsi.mjs', [[": objAnyReq(o.hooks, 'opt.hooks')", ": o.hooks"]], ['unit-inputOpt']],
    //  settings.agents 未給 ⇒ {}; 給了而不合 ⇒ 組裝時以 settings.agents 命名之固定訊息
    ['IN167', 'src/domain/domain.mjs', [["makeDispatch({ agents: st.agents || {}, skillsRoot:", "makeDispatch({ agents: st.agents, skillsRoot:"]], ['unit-inputGates']],
    ['IN168', 'src/domain/domain.mjs', [["        agentsCheck(st.agents, 'settings.agents')\n    }\n    let dispatch", "        void 0\n    }\n    let dispatch"]], ['unit-inputGates']],
    ['IN169', 'src/cli/rsi.mjs', [["let quotaArgs = () => ({ agents: st.agents || {}, skillsRoot:", "let quotaArgs = () => ({ agents: st.agents, skillsRoot:"]], ['unit-cliValues']],
    ['IN170', 'src/tools/quota.mjs', [["checkQuota({ agents: st.agents || {}, skillsRoot:", "checkQuota({ agents: st.agents, skillsRoot:"]], ['unit-cliValues']],
    //── 排程第 606、611、545、564 項(tadm5; 1.0.48): settingsOrExit(SO)、範圍外輸入值回顯之改寫(EC)、settings.resources(RC)、settings.score(SG)、--seed / --tie-salt(SZ)、補算之停止檔(FQ)、一致性核對之進場數之來源(NT) ──
    ['SO01', 'src/cfg.mjs', [["console.log(msg !== null ? `ERROR ${msg}` :", 'console.log(false ? `ERROR ${msg}` :']], ['unit-settingsOrExit']], //設定之節 / 路徑欄不合者亦印「無法讀取專案設定」(不指出何者不合)
    ['SO02', 'src/cfg.mjs', [["console.log(msg !== null ? `ERROR ${msg}` :", 'console.log(msg !== null ? msg :']], ['unit-settingsOrExit']], //不合之訊息無 ERROR 起首
    ['SO03', 'src/cfg.mjs', [['|settings[.:]|backtest:|score\\.freqBands:)/.test(msg)', '|backtest:|score\\.freqBands:)/.test(msg)']], ['unit-settingsOrExit']], //inputMsgOf 不認 invalid settings.…(錨點隨 R-EV-57 而改)
    ['EC01', 'src/domain/armCatalog.mjs', [['<流水號>_<英數名>(現有層:', '<流水號>_<英數名>(收到 ${armId};現有層:']], ['unit-inputEcho']], //--arm-id 之訊息帶輸入之臂代號
    ['EC02', 'src/tools/armInactive.mjs', [['console.error(`節點前綴符合 ${hits.length} 個(須恰為 1 個)`)', 'console.error(`節點 ${key}: 符合 ${hits.length} 個(須恰為 1 個)`)']], ['unit-inputEcho']], //armInactive 之訊息帶輸入之前綴
    ['EC03', 'src/tools/exposure.mjs', [['console.error(`節點前綴符合 ${hits.length} 個(須恰為 1 個)`)', 'console.error(`節點 ${key}: 符合 ${hits.length} 個(須恰為 1 個)`)']], ['unit-inputEcho']], //exposure 之訊息帶輸入之前綴
    ['EC04', 'src/tools/replayCheck.mjs', [['console.log(`第 ${ip + 1} 個前綴: 找不到此節點之工作夾`)', 'console.log(`${pre}: 找不到此節點之工作夾`)']], ['unit-inputEcho']], //replayCheck 之訊息帶輸入之前綴
    ['EC05', 'src/tools/replayCheck.mjs', [['console.log(`第 ${ip + 1} 個前綴:', 'console.log(`第 ${ip} 個前綴:']], ['unit-inputEcho']], //序號自 0 起
    ['EC06', 'src/cli/build.mjs', [["console.log('ERROR 帳本終點已進入保留期;不建')", 'console.log(`ERROR 帳本終點 ${endTime} 已進入保留期;不建`)']], ['unit-inputGates']], //g_build 之訊息帶時間
    ['EC07', 'src/cli/rsi.mjs', [["console.log('--only 未命中任何已執行之節點;未執行')", "console.log(`--only 未命中任何已執行之節點(${list.join(', ')});未執行`)"]], ['unit-fillCli']], //--only 之訊息帶輸入之前綴
    ['RC01', 'src/arsi/rsiNums.mjs', [["waitSec: ['a non-negative number of seconds that is at most 2147483', { min: 0,", "waitSec: ['a non-negative number of seconds that is at most 2147483', { gt: 0,"]], ['unit-resourceCfg']], //evalMaxWaitSec 之 0 無效
    ['RC02', 'src/arsi/rsiNums.mjs', [["{ min: 0, max: 35791 }", "{ gt: 0, max: 35791 }"]], ['unit-resourceCfg']], //maxWaitMin 之 0 無效
    ['RC03', 'src/arsi/rsiNums.mjs', [["{ min: 0, max: 2147483 }", "{ min: 0, max: 2147482 }"]], ['unit-resourceCfg']], //秒之上限 < 取代 ≤(2147483 無效)
    ['RC04', 'src/arsi/rsiNums.mjs', [['let EVAL_GATE_CPU_MARGIN = 5', 'let EVAL_GATE_CPU_MARGIN = 15']], ['unit-resourceCfg']], //評估層之 cpuStart 預設 = cpuMax − 15
    ['RC05', 'src/arsi/rsiNums.mjs', [['let EVAL_GATE_WAIT_SEC = 90', 'let EVAL_GATE_WAIT_SEC = 60']], ['unit-resourceCfg']], //評估層之最長等待預設 60
    ['RC06', 'src/arsi/rsiNums.mjs', [['out.maxWaitMin === null ? null : out.maxWaitMin * 60', 'out.maxWaitMin === null ? null : out.maxWaitMin * 6']], ['unit-resourceCfg']], //maxWaitMin 換成秒之因子
    ['RC07', 'src/arsi/rsiNums.mjs', [['maxWaitSec: out.evalMaxWaitSec !== null ? out.evalMaxWaitSec : EVAL_GATE_WAIT_SEC', 'maxWaitSec: EVAL_GATE_WAIT_SEC']], ['unit-resourceCfg']], //evalMaxWaitSec 不採
    ['RC08', 'src/arsi/rsiNums.mjs', [['cpuStart: out.evalCpuStart !== null ? out.evalCpuStart : (', 'cpuStart: false ? out.evalCpuStart : (']], ['unit-resourceCfg']], //evalCpuStart 不採
    ['RC09', 'src/arsi/rsiNums.mjs', [['Math.max(1, out.cpuMax - EVAL_GATE_CPU_MARGIN)', 'Math.max(0, out.cpuMax - EVAL_GATE_CPU_MARGIN)']], ['unit-resourceCfg']], //cpuMax − 5 之下限 0
    ['RC10', 'src/domain/domain.mjs', [['createResourceMonitor({ ...resourceCfgOf(st.resources).loopGate, log })', 'createResourceMonitor({ ...resourceCfgOf(st.resources).evalGate, log })']], ['unit-resourceCfg']], //迴圈取評估層之閘
    ['RC11', 'src/tools/initProject.mjs', [['wait: resourceCfgOf(rs).evalGate.maxWaitSec,', 'wait: 90,']], ['unit-resourceCfg']], //合約之等待不採設定
    ['RC12', 'src/arsi/resources.mjs', [["let cpuMax = rsiNumOf(opt.cpuMax, 'num')", "let cpuMax = typeof opt.cpuMax === 'number' && Number.isFinite(opt.cpuMax) ? opt.cpuMax : null"]], ['unit-resourceCfg']], //資源閘之 opt 不收數字字串
    ['RC13', 'src/arsi/resources.mjs', [["let maxWaitSec0 = rsiNumOf(opt.maxWaitSec, 'waitSec')", "let maxWaitSec0 = rsiNumOf(opt.maxWaitSec, 'timerSec')"]], ['unit-resourceCfg']], //maxWaitSec 之 0 無效(不等待之寫法失效)
    ['RC14', 'src/cli/eval.mjs', [['let gateCfg = resourceCfgOf(st.resources).evalGate', 'let gateCfg = resourceCfgOf(st.resources).loopGate']], ['unit-resourceCfg']], //評估層取迴圈之閘(無 evalMaxWaitSec ⇒ 等 1800 秒; 實跑逾時失敗)
    ['SG01', 'src/eval/cfgNum.mjs', [["ladder1: { S: [15, 'num'], nullP: [0.05, 'prob'], timeP: [null, 'prob'] }", "ladder1: { S: [12, 'num'], nullP: [0.05, 'prob'], timeP: [null, 'prob'] }"]], ['unit-scoreCfg']], //S 之預設
    ['SG02', 'src/eval/cfgNum.mjs', [["nullP: [0.05, 'prob']", "nullP: [0.05, 'num']"]], ['unit-scoreCfg']], //nullP 不限 0 ~ 1
    ['SG03', 'src/eval/cfgNum.mjs', [["monthlyOrders: [300, 'nonNegNum']", "monthlyOrders: [300, 'num']"]], ['unit-scoreCfg']], //monthlyOrders 收負數
    ['SG04', 'src/eval/cfgNum.mjs', [["Array.isArray(v) && v.length === 2", "Array.isArray(v) && v.length >= 2"]], ['unit-scoreCfg']], //freqBands 收超過兩個
    ['SG05', 'src/eval/cfgNum.mjs', [["            if (x === undefined || x === null) {\n                throw new Error(`invalid ${who}.freqBands[${i}]", "            if (false) {\n                throw new Error(`invalid ${who}.freqBands[${i}]"]], ['unit-scoreCfg']], //freqBands 之 null 元素當 0
    ['SG06', 'src/eval/score.mjs', [['let l1 = S >= sc.ladder1.S &&', 'let l1 = S > sc.ladder1.S &&']], ['unit-scoreCfg']], //S = 門檻不過
    ['SG07', 'src/eval/score.mjs', [['m.null && m.null.p <= sc.ladder1.nullP', 'm.null && m.null.p < sc.ladder1.nullP']], ['unit-scoreCfg']], //p = 門檻不過
    ['SG08', 'src/eval/barGrid.mjs', [["    evalScoreOf(st && st.score, 'score')\n}", '    void 0\n}']], ['unit-scoreCfg']], //預檢不查 score
    ['SG09', 'src/domain/texts.mjs', [["let sc = evalScoreOf(st.score, 'score')", "let sc = st.score || { ladder1: {}, ladder2: {}, ladder3: {} }"]], ['unit-scoreCfg']], //任務書取原值
    ['SG10', 'src/eval/score.mjs', [["let sc = evalScoreOf(score, 'score')", 'let sc = score']], ['unit-scoreCfg']], //判讀取原值(修前)
    ['SG11', 'src/tools/initProject.mjs', [["let sc = evalScoreOf(s.score, 'score')", "let sc = { ladder1: { S: 15, nullP: 0.05 }, ladder2: { freshMin: 10, worstPhaseMin: 5 }, ladder3: { monthlyOrders: 300, peakHold: 30 } }"]], ['unit-scoreCfg']], //合約之參考版不採設定
    ['SZ01', 'src/cli/eval.mjs', [["if (seedArg !== null && !(typeof seedArg === 'number' && Number.isSafeInteger(seedArg))) {", "if (seedArg !== null && !(typeof seedArg === 'number' && Number.isInteger(seedArg))) {"]], ['unit-cliEqFlags']], //--seed 之安全整數之界不檢
    ['SZ02', 'src/cli/eval.mjs', [["console.log('invalid --seed: must be an integer')", "console.log('invalid --seed')"]], ['unit-cliEqFlags']], //--seed 之訊息不全
    ['SZ03', 'src/cli/eval.mjs', [["let seedArg = argOf('seed', null)\n", "let seedArg = (settingsOrExit(), argOf('seed', null))\n"]], ['unit-cliEqFlags']], //--seed 之檢查晚於讀設定
    ['SZ04', 'src/cli/eval.mjs', [["let tieArg = argOf('tie-salt', null)\n", "let tieArg = (settingsOrExit(), argOf('tie-salt', null))\n"]], ['unit-cliEqFlags']], //--tie-salt 之檢查晚於讀設定
    ['SZ05', 'src/cli/eval.mjs', [["    if (process.env.ARSI_HARNESS === '1') {\n        seedOverride = seedArg", "    if (true) {\n        seedOverride = seedArg"]], ['unit-cliEqFlags']], //非迴圈亦採用 --seed
    ['SZ06', 'src/cli/eval.mjs', [["    if (process.env.ARSI_HARNESS === '1') {\n        tieSalt = tieArg", "    if (true) {\n        tieSalt = tieArg"]], ['unit-cliEqFlags']], //非迴圈亦採用 --tie-salt
    ['FQ01', 'src/domain/domain.mjs', [['if (stopCheck && stopFileExists(st.rsi.root)) {', 'if (false) {', true]], ['unit-fillStop']], //補算不檢停止檔(等待之前與之後兩處皆不檢)
    ['FQ02', 'src/domain/domain.mjs', [["let stopCheck = src === 'cli'", 'let stopCheck = true']], ['unit-fillStop']], //輪末之附算亦檢停止檔
    ['FQ03', 'src/domain/domain.mjs', [["let stopCheck = src === 'cli'", 'let stopCheck = false']], ['unit-fillStop']], //命令列之補算不檢
    ['FQ04', 'src/domain/domain.mjs', [["                //取下一個成品之前再檢查(資源閘之等待之後、取用之前: 等待期間才建立之停止檔亦擋得住)\n                if (stopCheck && stopFileExists(st.rsi.root)) {\n                    stopHit = true\n                    break\n                }\n", '']], ['unit-fillStop']], //只於資源閘之等待之前檢查(等待期間建立之停止檔擋不住)
    ['FQ13', 'src/domain/domain.mjs', [['            ...(r.stopped ? { stopped: r.stopped, lines: [stopLineOf(r.stopped)] } : {}),\n', '']], ['unit-fillStop']], //extFill 不帶 stopped 與摘要句
    ['FQ14', 'src/domain/domain.mjs', [["                //資源閘之等待之前先檢查(停止檔已存在者不必再等閘)\n                if (stopCheck && stopFileExists(st.rsi.root)) {\n                    stopHit = true\n                    break\n                }\n", '']], ['unit-fillStop']], //只於資源閘之等待之後檢查(停止檔已存在者仍等閘)
    ['FQ15', 'src/cli/rsi.mjs', [["而同承): 開始前已有 ⇒ 本次不補算(stopAtStart); 進行中才建立者 ⇒ 已取者做完、輸出之末列寫「因停止檔提前結束」與已完成 / 未完成數\n    stopAtStart()\n", "而同承): 開始前已有 ⇒ 本次不補算(stopAtStart); 進行中才建立者 ⇒ 已取者做完、輸出之末列寫「因停止檔提前結束」與已完成 / 未完成數\n"]], ['unit-fillStop']], //extfill 開始前不檢停止檔
    ['FQ16', 'src/cli/rsi.mjs', [["    for (let l of (r.lines || [])) {\n        console.log(l)\n    }\n", '']], ['unit-fillStop']], //extfill 不印提前結束之摘要句
    ['FQ17', 'src/domain/domain.mjs', [['因停止檔提前結束(停止檔 ${stp.file} 存在): 本次待算 ${stp.done + stp.rest} 個成品', '因停止檔提前結束(停止檔 ${stp.file} 存在): 本次待算 ${stp.done} 個成品']], ['unit-fillStop']], //摘要句之待算數
    ['EC08', 'src/tools/armDecide.mjs', [["console.error('提案帳無此筆')", 'console.error(`提案帳無此筆: ${id}`)']], ['unit-inputEcho']], //armDecide 之訊息帶提案 id
    ['EC09', 'src/tools/armInactive.mjs', [["console.error(`所給之臂有 ${bad.length} 個不是節點", "console.error(`${bad.join('、')} 不是節點"]], ['unit-inputEcho']], //armInactive 之訊息帶臂名
    ['FQ05', 'src/domain/domain.mjs', [['stopped: { file: rel(stopFileOf(st.rsi.root)), done: next, rest: tasks.length - next }', 'stopped: { file: rel(stopFileOf(st.rsi.root)), done: tasks.length - next, rest: tasks.length - next }']], ['unit-fillStop']], //已完成數取錯
    ['FQ06', 'src/domain/domain.mjs', [['done: next, rest: tasks.length - next }', 'done: next, rest: tasks.length }']], ['unit-fillStop']], //未完成數取錯
    ['FQ07', 'src/domain/domain.mjs', [["        if (stopHit) {\n            out.lines.push(", "        if (false) {\n            out.lines.push("]], ['unit-fillStop']], //摘要不寫「因停止檔提前結束」
    ['FQ08', 'src/domain/domain.mjs', [['...(stopHit ? { stopped:', '...(false ? { stopped:']], ['unit-fillStop']], //回傳不帶 stopped
    ['FQ09', 'src/arsi/runner.mjs', [["let STOP_FILE = 'STOP'", "let STOP_FILE = 'STOP.txt'"]], ['unit-fillStop']], //停止檔之檔名
    ['FQ10', 'src/cli/rsi.mjs', [["    if (stopFileExists(st.rsi.root)) {\n        console.log(`未執行: 停止檔", "    if (false) {\n        console.log(`未執行: 停止檔"]], ['unit-fillCli']], //命令列之補算開始前不檢停止檔
    ['FQ11', 'src/cli/rsi.mjs', [["存在;刪除後再補算`)\n        process.exit(3)\n    }\n    //暫停檔", "存在;刪除後再補算`)\n        process.exit(1)\n    }\n    //暫停檔"]], ['unit-fillCli']], //開始前有停止檔之離開碼不為 3
    ['FQ12', 'src/cli/rsi.mjs', [["        if (stopFileExists(st.rsi.root)) {\n            why = ['stop-file'", "        if (false) {\n            why = ['stop-file'"]], ['unit-fillCli']], //輪次起跑前不檢停止檔
    ['NT01', 'src/eval/ledgerBuild.mjs', [['let ntFile = s.numTrade === undefined || s.numTrade === null ?', 'let ntFile = s.numTrade === undefined ?']], ['unit-ledgerNumTrade']], //頂層為 null 者不後備
    ['NT02', 'src/eval/ledgerBuild.mjs', [["(s.summary && typeof s.summary.numTrade === 'number' ? s.summary.numTrade : undefined)", '(s.summary && s.summary.numTrade !== undefined ? s.summary.numTrade : undefined)']], ['unit-ledgerNumTrade']], //後備不核對型別
    ['NT03', 'src/eval/ledgerBuild.mjs', [[": (typeof s.numTrade === 'number' ? s.numTrade : undefined)", ': (typeof s.numTrade === \'number\' ? s.numTrade : (s.summary && typeof s.summary.numTrade === \'number\' ? s.summary.numTrade : undefined))']], ['unit-ledgerNumTrade']], //頂層已帶而非數字者亦後備
    ['NT04', 'src/eval/ledgerBuild.mjs', [["let ntFile = s.numTrade === undefined || s.numTrade === null ? (s.summary && typeof s.summary.numTrade === 'number' ? s.summary.numTrade : undefined) : (typeof s.numTrade === 'number' ? s.numTrade : undefined)", "let ntFile = s.summary && typeof s.summary.numTrade === 'number' ? s.summary.numTrade : (typeof s.numTrade === 'number' ? s.numTrade : undefined)"]], ['unit-ledgerNumTrade']], //summary 為先(頂層為後備)
    ['NT05', 'src/eval/ledgerBuild.mjs', [['diffs.push({ f: files[si], ledger: cnt, file: ntFile })', 'diffs.push({ f: files[si], ledger: cnt, file: s.numTrade })']], ['unit-ledgerNumTrade']], //diffs 之 file 仍取頂層
    //── 排程第 612 項、第 481 項之核實後當輪修(第五輪〔tadm6〕; R-EV-57): CP「有內容」之門檻、SF sideFlow 之取值、FB freqBands 之順序、DA 含重複臂之來源方向、RB 改掛至已結案之同規格、CB 結案之 --base ──
    ['CP01', 'src/domain/domain.mjs', [["let contentPMax = () => evalScoreOf(st.score, 'score').ladder1.nullP\n", "let contentPMax = () => evalScoreOf(st.score, 'score').ladder1.nullP || 0.05\n"]], ['unit-contentNullP']], //nullP 為 0 者取 0.05(同改前)
    ['CP02', 'src/domain/domain.mjs', [["let contentPMax = () => evalScoreOf(st.score, 'score').ladder1.nullP\n", "let contentPMax = () => (st.score && st.score.ladder1 && typeof st.score.ladder1.nullP === 'number' ? st.score.ladder1.nullP : 0.05)\n"]], ['unit-contentNullP']], //不經 evalScoreOf(數字字串被當未給)
    ['SF01', 'src/domain/verify.mjs', [["        return ok(x) ? x : def\n", "        return x\n"]], ['unit-sideFlowCfg']], //值域不檢
    ['SF02', 'src/domain/verify.mjs', [["    catch (err) {\n        return def\n    }\n}\nlet sideObjOf", "    catch (err) {\n        return v\n    }\n}\nlet sideObjOf"]], ['unit-sideFlowCfg']], //無效者原樣回傳(不取預設)
    ['SF03', 'src/domain/verify.mjs', [["let SIDE_FLOW_OK = { hi: (x) => x > 0, lo: (x) => x >= 0, share: (x) => x > 0 && x <= 1 }", "let SIDE_FLOW_OK = { hi: (x) => x > 0, lo: (x) => x >= 0, share: (x) => x > 0 }"]], ['unit-sideFlowCfg']], //基準之上限(≤ 1)不檢
    ['SF04', 'src/domain/verify.mjs', [["let SIDE_FLOW_OK = { hi: (x) => x > 0, lo: (x) => x >= 0, share: (x) => x > 0 && x <= 1 }", "let SIDE_FLOW_OK = { hi: (x) => x > 0, lo: (x) => x >= 0, share: (x) => x >= 0 && x <= 1 }"]], ['unit-sideFlowCfg']], //基準為 0 視為有效
    ['SF05', 'src/domain/verify.mjs', [["let SIDE_FLOW_OK = { hi: (x) => x > 0, lo: (x) => x >= 0, share: (x) => x > 0 && x <= 1 }", "let SIDE_FLOW_OK = { hi: (x) => x >= 0, lo: (x) => x >= 0, share: (x) => x > 0 && x <= 1 }"]], ['unit-sideFlowCfg']], //hi 為 0 視為有效
    ['SF06', 'src/domain/verify.mjs', [["let SIDE_FLOW_OK = { hi: (x) => x > 0, lo: (x) => x >= 0, share: (x) => x > 0 && x <= 1 }", "let SIDE_FLOW_OK = { hi: (x) => x > 0, lo: (x) => x > 0, share: (x) => x > 0 && x <= 1 }"]], ['unit-sideFlowCfg']], //lo 為 0 視為無效
    ['SF07', 'src/domain/verify.mjs', [["        lo: sideNumOf(c.lo, SIDE_FLOW.lo, SIDE_FLOW_OK.lo),\n", "        lo: sideNumOf(c.hi, SIDE_FLOW.lo, SIDE_FLOW_OK.lo),\n"]], ['unit-sideFlowCfg']], //lo 取成 hi 之值
    ['SF08', 'src/domain/verify.mjs', [["baseShort: { backtest: sideNumOf(b.backtest, SIDE_FLOW.baseShort.backtest, SIDE_FLOW_OK.share), train: sideNumOf(b.train, SIDE_FLOW.baseShort.train, SIDE_FLOW_OK.share) },", "baseShort: { backtest: sideNumOf(b.train, SIDE_FLOW.baseShort.backtest, SIDE_FLOW_OK.share), train: sideNumOf(b.backtest, SIDE_FLOW.baseShort.train, SIDE_FLOW_OK.share) },"]], ['unit-sideFlowCfg']], //基準之回測期與訓練期對調
    ['SF10', 'src/domain/verify.mjs', [["        let x = cfgNumOf(v, def, 'score.sideFlow', 'num')\n", "        let x = typeof v === 'number' ? v : (v === undefined || v === null ? def : Number(v))\n"]], ['unit-sideFlowCfg']], //不經 cfgNumOf(布林、空字串、陣列被轉為數值)
    ['SF11', 'src/domain/verify.mjs', [["        let x = cfgNumOf(v, def, 'score.sideFlow', 'num')\n", "        let x = typeof v === 'number' ? v : def\n"]], ['unit-sideFlowCfg']], //數字字串不轉為數值(當未給)
    //  FB01 ~ FB05 之錨點隨 freqBands 順序檢查移入 evalScoreOf(單一來源; tadm9)而改(變異之內容不變); FB07 ~ FB10 為移入後新增
    ['FB01', 'src/eval/cfgNum.mjs', [["        if (out.freqBands[0] > out.freqBands[1]) {\n", "        if (out.freqBands[0] >= out.freqBands[1]) {\n"]], ['unit-sideFlowCfg', 'unit-freqBandsOrder']], //b1 = b2 亦拒
    ['FB02', 'src/eval/cfgNum.mjs', [["        if (out.freqBands[0] > out.freqBands[1]) {\n", "        if (out.freqBands[0] < out.freqBands[1]) {\n"]], ['unit-sideFlowCfg', 'unit-freqBandsOrder']], //順序判反
    ['FB03', 'src/cfg.mjs', [["    try {\n        evalScoreOf(st.score, 'score')\n    }\n    catch (err) {\n        if (err && err.code === FREQ_BANDS_ORDER_CODE) {\n            throw err\n        }\n    }\n", "    void 0\n"]], ['unit-sideFlowCfg', 'unit-freqBandsOrder']], //讀設定不檢順序
    ['FB04', 'src/cfg.mjs', [["        if (err && err.code === FREQ_BANDS_ORDER_CODE) {\n            throw err\n        }\n", "        throw err\n"]], ['unit-sideFlowCfg', 'unit-freqBandsOrder']], //他種之 score 無效亦於讀設定時拋(改變既有處置)
    ['FB05', 'src/eval/cfgNum.mjs', [["        if (out.freqBands[0] > out.freqBands[1]) {\n", "        if (fb[0] > fb[1]) {\n"]], ['unit-sideFlowCfg', 'unit-freqBandsOrder']], //比較原值(數字字串依字典序)
    ['FB06', 'src/cfg.mjs', [["|backtest:|score\\.freqBands:)/", "|backtest:)/"]], ['unit-sideFlowCfg']], //入口不認得此訊息(印「無法讀取專案設定」)
    ['DA01', 'src/arsi/records.mjs', [["let armKeyOf = (arms) => (Array.isArray(arms) ? [...new Set(arms)].sort().join('+') : '')", "let armKeyOf = (arms) => (Array.isArray(arms) ? arms.slice().sort().join('+') : '')"]], ['unit-frontierOps']], //臂之鍵不去重
    ['DA02', 'src/arsi/records.mjs', [["let armKeyOf = (arms) => (Array.isArray(arms) ? [...new Set(arms)].sort().join('+') : '')", "let armKeyOf = (arms) => (Array.isArray(arms) ? [...new Set(arms)].join('+') : '')"]], ['unit-frontierOps']], //臂之鍵不排序
    ['RB01', 'src/domain/domain.mjs', [["            if (old && old.status === 'blocked') {\n                rsi.store.markFrontier([old.specHash], 'proposed')\n", "            if (false) {\n                rsi.store.markFrontier([old.specHash], 'proposed')\n"]], ['unit-frontierOps']], //改掛不重開已結案之目的
    ['RB02', 'src/domain/domain.mjs', [["                rsi.store.markFrontier([old.specHash], 'proposed')\n            }\n            else {\n                return { ok: false, why: old ?", "                void 0\n            }\n            else {\n                return { ok: false, why: old ?"]], ['unit-frontierOps']], //重開而不改狀態(目的仍為 blocked)
    ['RB03', 'src/domain/domain.mjs', [["return { ok: false, why: old ? `前緣已有同規格之項(該項狀態 ${old.status},不會執行)` : '新提案未能入前緣' }", "return { ok: false, why: '新提案未能入前緣' }"]], ['unit-frontierOps']], //拒絕之訊息不註明該項之狀態
    ['RB04', 'src/domain/domain.mjs', [["            if (old && old.status === 'blocked') {\n                rsi.store.markFrontier([old.specHash], 'proposed')\n", "            if (old && old.status !== 'proposed') {\n                rsi.store.markFrontier([old.specHash], 'proposed')\n"]], ['unit-frontierOps']], //改掛亦重開非待執行之他種狀態(rejectedByGate 等)
    ['CB01', 'src/cli/rsi.mjs', [["why: String(argStrOf('why', '')), ...(typeof bsc === 'string' && bsc ? { base: bsc } : {}), ", "why: String(argStrOf('why', '')), "]], ['unit-frontierOps']], //結案不傳 --base
    ['CB02', 'src/cli/rsi.mjs', [["let bsc = argStrOf('base', undefined)", "let bsc = argOf('base', undefined)"]], ['unit-frontierOps']], //--base 經數值轉型(全數字之 id 被丟掉位數)
    ['CB03', 'src/cli/rsi.mjs', [["        if (k === 0 && typeof bsc === 'string' && bsc) {\n", "        if (false) {\n"]], ['unit-frontierOps']], //--base 未命中不提示須為完整 id
    ['CB04', 'src/cli/rsi.mjs', [["let closeOpt = doClose ? { arms: String(cl).split('+'), why: String(argStrOf('why', '')), ...(typeof bsc === 'string' && bsc ? { base: bsc } : {}),", "let closeOpt = doClose ? { arms: String(cl).split('+'), why: String(argStrOf('why', '')), ...(typeof bsc === 'string' && bsc && !process.argv.includes('--rearm') ? { base: bsc } : {}),"]], ['unit-frontierOps']], //與 --rearm 並用時 --close 不受 --base 限(原行為)
    //── 成品之形式之紀錄(FM 系列; 規則 R-REC-53)──
    ['FM01', 'src/arsi/records.mjs', [["if (a.conclusion.form !== undefined && a.conclusion.form !== null && !FORMS.includes(a.conclusion.form)) {", "if (false) {"]], ['unit-formRecord']], //節點文件之形式不檢
    ['FM02', 'src/arsi/records.mjs', [["if (x.form !== undefined && x.form !== null && !FORMS.includes(x.form)) {", "if (false) {"]], ['unit-formRecord']], //審計之形式不檢
    ['FM03', 'src/arsi/records.mjs', [["if (a.conclusion.form !== undefined && a.conclusion.form !== null && !FORMS.includes(a.conclusion.form)) {", "if (a.conclusion.form !== undefined && !FORMS.includes(a.conclusion.form)) {"]], ['unit-formRecord']], //null(未歸類)被拒
    ['FM04', 'src/arsi/arsi.mjs', [["...(a.action === 'accept' && FORMS.includes(a.form) ? { form: a.form } : {})", "...(FORMS.includes(a.form) ? { form: a.form } : {})"]], ['unit-formRecord']], //重做之審計亦帶形式
    ['FM05', 'src/domain/domain.mjs', [["let fm = audit.action === 'accept' && FORMS.includes(audit.form) ? { form: audit.form } : {}", "let fm = {}"]], ['unit-formRecord']], //採納不寫樹之形式
    ['FM06', 'src/domain/domain.mjs', [["                    delete ev0.form\n", ""]], ['unit-formRecord']], //重做沿用舊之形式
    ['FM07', 'src/domain/domain.mjs', [["form: d && d.conclusion && FORMS.includes(d.conclusion.form) ? d.conclusion.form : null,", "form: null,"]], ['unit-formRecord']], //做夢之 context 不帶節點之自標(範本不預填)
    ['FM08', 'src/domain/texts.mjs', [["form: FORMS.includes(cn.form) ? cn.form : null,", "form: null,"]], ['unit-formRecord']], //做夢範本不預填自標
    ['FM09', 'src/domain/texts.mjs', [["'(一句話: 哪一項未過、差多少;皆達成則寫各項之數字)' } : {}), form: null },", "'(一句話: 哪一項未過、差多少;皆達成則寫各項之數字)' } : {}) },"]], ['unit-formRecord']], //節點範本無 form
    ['FM10', 'src/domain/domain.mjs', [["let formOf = (n) => (n && n.evidence && FORMS.includes(n.evidence.form) ? n.evidence.form : null)", "let formOf = (n) => (n && n.evidence && n.evidence.form ? n.evidence.form : null)"]], ['unit-formRecord']], //值域外之值亦當形式
    ['FM11', 'src/arsi/records.mjs', [["        line(`- 形式(agent 自填): ${FORM_LABELS[d.conclusion.form]}`)\n", ""]], ['unit-formRecord']], //節點文件不列自標
    ['FM12', 'src/arsi/records.mjs', [["            line(`- 形式(審計所定): ${FORM_LABELS[au.form]}`)\n", ""]], ['unit-formRecord']], //節點文件不列審計所定
    ['FM13', 'src/arsi/records.mjs', [["        line(`- 形式(主控補記${typeof c.at === 'string' ? `;${dayTWOfStored(c.at)}` : ''};以此為準): ${formLabelOf(c.form)}${typeof c.why === 'string' && c.why ? ` —— ${c.why}` : ''}`)\n", ""]], ['unit-formRecord']], //節點文件不列主控補記
    ['FM14', 'src/arsi/records.mjs', [["            line(`- 形式: ${FORM_LABELS[a.form]}`)\n", ""]], ['unit-formRecord']], //做夢文件不列形式
    ['FM15', 'src/tools/formSet.mjs', [["takeRoundLockOrExit(st.rsi.root, (lock) => {", "if (false) takeRoundLockOrExit(st.rsi.root, (lock) => {"]], ['unit-formRecord']], //輪次進行中不拒(錨點隨 peekRunLock 改為 takeRoundLockOrExit 而更新; 排程第 622 項)
    ['FM16', 'src/tools/formSet.mjs', [["let fv = formArg.trim() === 'none' ? null : formArg.trim()", "let fv = formArg.trim()"]], ['unit-formRecord']], //none 不清除
    ['FM17', 'src/tools/formSet.mjs', [["    doc.control = { ...(doc.control || {}), form: { form: fv, why: cutText(why.trim(), 300), at: new Date().toISOString() } }\n", ""]], ['unit-formRecord']], //節點文件不同步
    ['FM18', 'src/tools/formSet.mjs', [["let b = P.writeBoard()", "let b = { nNodes: 0 }"]], ['unit-formRecord']], //看板不重產
    ['FM19', 'src/domain/agentEntries.mjs', [["formSet: { label: 'tools/formSet.mjs 之補記', writes: (args) => args.length > 0 },", "formSet: { label: 'tools/formSet.mjs 之補記', writes: () => false },"]], ['unit-formRecord']], //agent 帶引數不拒
    ['FM20', 'src/cfg.mjs', [["formSet: { form: { enum: ['mechanism', 'clue', 'none'] } },", "formSet: {},"]], ['unit-formRecord']], //--form 之值不檢
    //── 只計〔機制〕(FG 系列; 規則 R-REC-54)──
    ['FG01', 'src/domain/domain.mjs', [["if (formGateRaw !== undefined && formGateRaw !== null && typeof formGateRaw !== 'boolean') {", "if (false) {"]], ['unit-formGate']], //不合之值不拒
    ['FG02', 'src/cfg.mjs', [["rsi\\.(?:rankBy|formGate|backfill)", "rsi\\.(?:rankBy|backfill)"]], ['unit-formGate']], //入口不認 invalid rsi.formGate
    ['FG03', 'src/domain/domain.mjs', [["activeArmsOf(n).length < maxArms && (!formGate || isMech(n)))", "activeArmsOf(n).length < maxArms)"]], ['unit-formGate']], //補位之底不分形式
    ['FG04', 'src/domain/domain.mjs', [["if (formGate && !bn && BASED_LAYERS.includes(a.layer)) {", "if (false) {"]], ['unit-formGate']], //無〔機制〕之底時 D / E / G 照出單臂根節點
    ['FG05', 'src/domain/domain.mjs', [["if (formGate && full && !isMech(full)) {", "if (false) {"]], ['unit-formGate']], //前置閘門不攔
    ['FG06', 'src/domain/domain.mjs', [["if (formGate && !isMech(b)) {", "if (false) {"]], ['unit-formGate']], //方向之提出不拒
    ['FG07', 'src/domain/domain.mjs', [["之形式為${formLabelOf(formOf(n))},不是〔機制〕", "之形式為〔線索〕,不是〔機制〕"]], ['unit-formGate']], //訊息不寫實際之形式
    ['FG08', 'src/domain/domain.mjs', [["let gaugeMainOf = (nodes) => gaugeDualOf(nodes.filter(isMech))", "let gaugeMainOf = (nodes) => gaugeDualOf(nodes)"]], ['unit-formGate']], //量尺不只計〔機制〕
    ['FG09', 'src/domain/domain.mjs', [["let gaugeClueOf = (nodes) => gaugeDualOf(nodes.filter((n) => !isMech(n)))", "let gaugeClueOf = (nodes) => gaugeDualOf(nodes)"]], ['unit-formGate']], //〔線索〕之最高含〔機制〕
    ['FG10', 'src/domain/domain.mjs', [["        if (formGate) {\n            let gf = gaugeFormText(nodes)", "        if (false) {\n            let gf = gaugeFormText(nodes)"]], ['unit-formGate']], //看板不列只計〔機制〕之一段
    ['FG11', 'src/domain/domain.mjs', [["            if (formGate) {\n                let gf = gaugeFormText(ns)", "            if (false) {\n                let gf = gaugeFormText(ns)"]], ['unit-formGate']], //輪末摘要不列
    ['FG12', 'src/domain/domain.mjs', [["let isCand = !formGate || isMech(n)", "let isCand = true"]], ['unit-formGate']], //搜尋地圖之量尺不分形式
    ['FG13', 'src/domain/domain.mjs', [["let clueCell = formGate ? ", "let clueCell = false ? "]], ['unit-formGate']], //搜尋地圖無〔線索〕之欄
    ['FG14', 'src/domain/domain.mjs', [["let cand = nodes.filter((n) => !vetoedOf(n) && hasContent(n) && trustOf(n) === 'trusted' && (!formGate || isMech(n)))", "let cand = nodes.filter((n) => !vetoedOf(n) && hasContent(n) && trustOf(n) === 'trusted')"]], ['unit-formGate']], //量尺之子集不分形式
    ['FG15', 'src/domain/domain.mjs', [["let fTag = (n) => (formGate ? ", "let fTag = (n) => (false ? "]], ['unit-formGate']], //其餘之最高不註形式
    ['FG16', 'src/domain/domain.mjs', [["${formGate ? `;${formLabelOf(formOf(n))}` : ''}${vetoedOf(n) ? ';否決' : ''}", "${vetoedOf(n) ? ';否決' : ''}"]], ['unit-formGate']], //譜系不註形式
    ['FG17', 'src/domain/domain.mjs', [["${formGate ? `(其中〔機制〕 ${contentNodes.filter(isMech).length} 個)` : ''}", ""]], ['unit-formGate']], //§4 不註〔機制〕之數
    ['FG18', 'src/domain/domain.mjs', [["                ...(formGate ? [formLabelOf(formOf(n))] : []),\n", ""]], ['unit-formGate']], //看板之列無形式之格
    ['FG19', 'src/domain/domain.mjs', [["let kbForm = formGate && ss.length && kb ?", "let kbForm = false && ss.length && kb ?"]], ['unit-formGate']], //各臂之最佳 S 不註形式
    ['FG20', 'src/domain/domain.mjs', [["!(n.evidence && n.evidence.trust === 'untrusted') && (!formGate || isMech(n)))", "!(n.evidence && n.evidence.trust === 'untrusted'))"]], ['unit-formGate']], //參考節點不分形式
    ['FG21', 'src/domain/domain.mjs', [["let mk = formGate ? '〔機制〕' : ''", "let mk = ''"]], ['unit-formGate']], //參考節點之文字不註〔機制〕
    ['FG22', 'src/domain/domain.mjs', [["(formGate ? '**目前〔機制〕之成品中", "(false ? '**目前〔機制〕之成品中"]], ['unit-formGate']], //更新 state 之句不改述
    ['FG23', 'src/domain/texts.mjs', [["let formGateOn = !!(st.rsi && st.rsi.formGate === true)", "let formGateOn = false"]], ['unit-formGate']], //做夢任務書之量尺句等不改述
    ['FG24', 'src/domain/texts.mjs', [["let gaugeSentence = formGateOn", "let gaugeSentence = false"]], ['unit-formGate']], //量尺句不改述
    ['FG25', 'src/domain/texts.mjs', [["(formGateOn ? '**以「有內容且可信」之〔機制〕成品對組成對照之超額為主**", "(false ? '**以「有內容且可信」之〔機制〕成品對組成對照之超額為主**"]], ['unit-formGate']], //progress 不改述
    ['FG26', 'src/domain/texts.mjs', [["(formGateOn ? '〔機制〕成品為底、對照即該成品,尚無〔機制〕之成品者這些層不補位'", "(false ? '〔機制〕成品為底、對照即該成品,尚無〔機制〕之成品者這些層不補位'"]], ['unit-formGate']], //補位一句不改述
    //── 補位之開關(BK 系列; 規則 R-RUN-9 ④、R-RUN-13)──
    ['BK01', 'src/domain/domain.mjs', [["if (backfillRaw !== undefined && backfillRaw !== null && typeof backfillRaw !== 'boolean') {", "if (false) {"]], ['unit-backfill']], //不合之值不拒
    ['BK02', 'src/cfg.mjs', [["rsi\\.(?:rankBy|formGate|backfill)", "rsi\\.(?:rankBy|formGate)"]], ['unit-backfill']], //入口不認 invalid rsi.backfill
    ['BK03', 'src/domain/domain.mjs', [["let backfill = backfillRaw !== false && inject.backfill !== false", "let backfill = inject.backfill !== false"]], ['unit-backfill']], //設定之 false 不生效
    ['BK04', 'src/domain/domain.mjs', [["let backfill = backfillRaw !== false && inject.backfill !== false", "let backfill = backfillRaw !== false"]], ['unit-backfill']], //注入之 false 不生效
    ['BK05', 'src/domain/domain.mjs', [["        if (!backfill) {\n            return {}\n        }\n", ""]], ['unit-backfill']], //不排補位時照出載體
    ['BK06', 'src/cli/rsi.mjs', [["...(dreamOnly ? { backfill: false } : {})", "...({})"]], ['unit-backfill', 'unit-dreamOnly']], //只做夢輪次照排補位(閘門不受理)
    ['BK07', 'src/cli/rsi.mjs', [["    if (st.rsi && st.rsi.backfill === false) {\n        console.log('  (補位已關閉", "    if (false) {\n        console.log('  (補位已關閉"]], ['unit-backfill']], //乾跑不印補位已關閉
    ['BK08', 'src/domain/texts.mjs', [["            L.push(!backfillOn\n", "            L.push(false\n"]], ['unit-backfill']], //做夢任務書之補位一句不改述
    ['BK09', 'src/domain/texts.mjs', [["let backfillOn = !(st.rsi && st.rsi.backfill === false)", "let backfillOn = true"]], ['unit-backfill']], //同上(取值處)
    //── 任務書之舊預設與側別曝險之句(NE 系列; 規則 R-REC-55)──
    ['NE01', 'src/domain/texts.mjs', [["        L.push('- 入選:各策略依自身之量是否達門檻;", "        void ('- 入選:各策略依自身之量是否達門檻;"]], ['unit-briefDefaults', 'unit-texts']], //節點任務書缺入選之條
    ['NE02', 'src/domain/texts.mjs', [["`book.openShort < 25`),不設每日上限", "`book.openShort < 30`),不設每日上限"]], ['unit-briefDefaults', 'unit-texts']], //做空之上限寫錯
    ['NE03', 'src/domain/texts.mjs', [["交付須為〔機制〕之形式(`conclusion.form` 填 `mechanism`);做不到者如實填 `clue` 並說明(見合約 §5)。", ""]], ['unit-briefDefaults', 'unit-texts']], //節點任務書不要求自填形式
    ['NE04', 'src/domain/texts.mjs', [["**判定成品之形式**:", "**判讀**:"]], ['unit-briefDefaults', 'unit-dreamOnly']], //做夢任務書不要求判定形式
    ['NE05', 'src/domain/texts.mjs', [["let exposureOn = exposureCfgOf(st.rsi ? st.rsi.exposure : undefined) !== null", "let exposureOn = true"]], ['unit-briefDefaults']], //側別曝險之句不隨設定
    ['NE06', 'src/domain/texts.mjs', [["(exposureOn ? ' **迴圈檢查列「下單流量偏一側」", "(true ? ' **迴圈檢查列「下單流量偏一側」"]], ['unit-briefDefaults']], //關閉者仍列第 8 點之末句
    ['NE07', 'src/domain/texts.mjs', [["let expTail = exposureOn ? ", "let expTail = true ? "]], ['unit-briefDefaults']], //關閉者仍列量尺句之後半
    ['NE08', 'src/domain/texts.mjs', [["L.push(exposureOn\n            ? '  - **4. 同一個底之連續疊加**", "L.push(true\n            ? '  - **4. 同一個底之連續疊加**"]], ['unit-briefDefaults']], //關閉者仍列第 4 項之原句(兩側席次固定之版本)
    ['NE09', 'src/domain/texts.mjs', [["L.push(exposureOn\n            ? '  - **1. 側別曝險冒充挑選**", "L.push(true\n            ? '  - **1. 側別曝險冒充挑選**"]], ['unit-briefDefaults']], //關閉者仍列第 1 項(不改列單押之界定)
    ['NE10', 'src/domain/texts.mjs', [["**探索類之方向與預先核對至少一半不以該成品為起點**(改為無起點之方向、其他資訊源或尚未試過之臂)", "**探索類之方向與預先核對至少一半改用側別中性之底**(兩側席次固定之版本)"]], ['unit-briefDefaults']], //關閉者之第 4 項之補救回到兩側席次固定之版本
    ['NE11', 'src/domain/texts.mjs', [["(!exposureOn ? '。' :", "(false ? '。' :"]], ['unit-briefDefaults']], //節點任務書第 7 條仍要求兩側席次固定之對照版
    ['NE12', 'src/domain/verify.mjs', [["(st && st.rsi && st.rsi.exposure === false ? null : sideFlowIssue(", "(false ? null : sideFlowIssue("]], ['unit-briefDefaults']], //關閉者仍列下單流量偏一側
    ['NE13', 'src/domain/verify.mjs', [["let sf = sideFlowIssueOfSt(shortShareOf(out.metrics), train.shortShare, st)", "let sf = sideFlowIssue(shortShareOf(out.metrics), train.shortShare, st.score && st.score.sideFlow)"]], ['unit-briefDefaults']], //迴圈之驗證不經單一之判定(接線)
    ['NE14', 'src/domain/domain.mjs', [["let issue = sideFlowIssueOfSt(bt, tr, st)", "let issue = sideFlowIssueOfSt(bt, tr, { ...st, rsi: {} })"]], ['unit-briefDefaults']], //補算不看側別曝險之開關
    ['NE15', 'contract/pick-contract.md', [["    return sig.mode === 1 ? book.openLong < 25 : book.openShort < 25      // 各側", "    return book.open < 30      // 各側"]], ['unit-briefDefaults']], //合約之範例回到舊預設
    ['NE16', 'contract/pick-contract.md', [["  - **形式**:成品之入選方式", "  - 形式:成品之入選方式"]], ['unit-briefDefaults', 'unit-texts']], //合約缺形式之名詞
    ['NE17', 'examples/pick_example.mjs', [["    return sig.mode === 1 ? book.openLong < 25 : book.openShort < 25", "    return book.open < 30"]], ['unit-briefDefaults']], //範例之 accept 回到舊預設
    ['NE18', 'src/domain/texts.mjs', [["L.push('  - **5. 成員依賴**", "L.push('  - **' + (exposureOn ? '5' : '4') + '. 成員依賴**"]], ['unit-briefDefaults']], //關閉者之序號遞補(改前之寫法)
    ['NE19', 'src/domain/texts.mjs', [["        L.push(exposureOn\n            ? '  - **4. 同一個底之連續疊加**", "        if (exposureOn) L.push(exposureOn\n            ? '  - **4. 同一個底之連續疊加**"]], ['unit-briefDefaults']], //關閉者整條不列第 4 項(改前之寫法)
    ['NE20', 'src/domain/texts.mjs', [["不以績效或活躍度當入選條件;入選之中性預設 =「全體」", "不以績效或活躍度當入選條件;無條件之側 =「全體」"]], ['unit-briefDefaults', 'unit-texts']], //節點任務書第 3 點之用詞回到「無條件之側」(與第 2 點之「該側尚無條件」相撞)
    //  NE21 ~ NE22: 兩批(R-EV-57 之 K3 取值 × R-REC-55 ③ 之 sideFlowIssueOfSt)交會處之接線: 同 SF01、SF11 之變異, 由 unit-briefDefaults 之取值案(經 sideFlowIssueOfSt)抓出
    ['NE21', 'src/domain/verify.mjs', [["        return ok(x) ? x : def\n", "        return x\n"]], ['unit-briefDefaults']], //門檻值域不檢(經 sideFlowIssueOfSt 仍受檢測)
    ['NE22', 'src/domain/verify.mjs', [["        let x = cfgNumOf(v, def, 'score.sideFlow', 'num')\n", "        let x = typeof v === 'number' ? v : def\n"]], ['unit-briefDefaults']], //數字字串不轉為數值(經 sideFlowIssueOfSt)
    //  QD、BP、CL、AK 系列(排程第 614 項; tadm8; 與 CB / DA 同族): 連跑因額度停止之 run-done(reason / retryAt)、--base 唯一前綴、--close 取輪次鎖與必給 --why、臂之鍵單一實作
    //    DA01、DA02 之錨點改至 records.mjs 之 armKeyOf(單一實作); CB04、IN47 之錨點隨 --close / --rearm 之區塊重排而更新(變異之內容不變)
    ['QD01', 'src/cli/rsi.mjs', [["                        stopReason = 'quota'\n", ""]], ['unit-quotaCli']], //額度停止之 run-done 不帶 reason
    ['QD02', 'src/cli/rsi.mjs', [["                        stopRetryAt = q.retryAt || null\n", "                        stopRetryAt = null\n"]], ['unit-quotaCli']], //額度停止之 run-done 不帶 retryAt
    ['QD03', 'src/cli/rsi.mjs', [["...retryKey, ...satKey }, dreamOnly", "...satKey }, dreamOnly"]], ['unit-quotaCli']], //狀態檔之 run 不帶 retryAt
    ['QD04', 'src/cli/rsi.mjs', [["stopped: rr.stopped || null, ...(stopReason ? { reason: stopReason } : {}), ...retryKey,", "stopped: rr.stopped || null, ...(stopReason ? { reason: stopReason } : {}),"]], ['unit-quotaCli']], //事件之 run-done 不帶 retryAt
    ['QD05', 'src/cli/rsi.mjs', [["let retryKey = stopReason === 'quota' && stopRetryAt ? { retryAt: stopRetryAt } : {}", "let retryKey = { retryAt: stopRetryAt }"]], ['unit-quotaCli']], //未被額度擋下 / 查不到重置時刻者亦帶 retryAt 鍵(null)
    ['BP01', 'src/domain/domain.mjs', [["        if (ids.includes(base)) {", "        if (false) {"]], ['unit-frontierOps']], //完整 id 不優先於前綴(一起點為另一起點之前綴時判模糊)
    ['BP02', 'src/domain/domain.mjs', [["let hit = ids.filter((b) => b.startsWith(base))", "let hit = ids.filter((b) => b.includes(base))"]], ['unit-frontierOps']], //以子字串代前綴
    ['BP03', 'src/domain/domain.mjs', [["return hit.length > 1 ? { base, ambiguous: hit } : { base: hit.length === 1 ? hit[0] : base, ambiguous: null }", "return { base: hit.length >= 1 ? hit[0] : base, ambiguous: null }"]], ['unit-frontierOps']], //前綴符合多個起點時取第一個(不拒)
    ['BP04', 'src/domain/domain.mjs', [["let ids = [...new Set(cands.map((f) => f.spec.base)", "let ids = [...new Set(rsi.store.listFrontier().filter((f) => f.spec).map((f) => f.spec.base)"]], ['unit-frontierOps']], //候選取全前緣之起點(含他臂、已結案者)
    ['BP05', 'src/domain/domain.mjs', [["        base = rb.base\n        let hit = cands.filter((f) => base === undefined || (f.spec.base || null) === (base || null))\n        if (dry) {", "        let hit = cands.filter((f) => base === undefined || (f.spec.base || null) === (base || null))\n        if (dry) {"]], ['unit-frontierOps']], //結案不採解析後之完整 id
    ['BP06', 'src/domain/domain.mjs', [["        base = rb.base\n        let hit = cands.filter((f) => base === undefined || (f.spec.base || null) === (base || null))\n        if (hit.length !== 1) {", "        let hit = cands.filter((f) => base === undefined || (f.spec.base || null) === (base || null))\n        if (hit.length !== 1) {"]], ['unit-frontierOps']], //改掛不採解析後之完整 id
    ['BP07', 'src/domain/domain.mjs', [["{ code: 'BASE_AMBIGUOUS' }", "{ code: 'OTHER' }"]], ['unit-frontierOps']], //模糊之錯誤不帶可辨識之 code(命令列當成非預期之錯)
    ['BP08', 'src/domain/domain.mjs', [["        if (rb.ambiguous) {\n            return { ok: false, why: baseAmbiguousMsg(rb.ambiguous) }\n        }\n", ""]], ['unit-frontierOps']], //改掛不檢查模糊
    ['BP09', 'src/cli/rsi.mjs', [["            console.log(`未結案: ${err.message}`)\n            process.exit(1)", "            console.log(`未結案: ${err.message}`)\n            process.exit(0)"]], ['unit-frontierOps']], //模糊之結案離開碼 0
    ['BP10', 'src/cli/rsi.mjs', [["console.log('提示: --base 未命中同臂待執行提案之任何起點(給完整之起點節點 id 或其前綴;列示之 ←xxxxxxxx 為前 8 碼)')", "console.log('提示: --base 未命中')"]], ['unit-frontierOps']], //未命中之提示不說明前綴之用法
    ['BP11', 'src/domain/domain.mjs', [["${hit.slice(0, 10).join('、')}", "${hit.slice(0, 1).join('、')}"]], ['unit-frontierOps']], //只列第一個候選
    ['BP12', 'src/domain/domain.mjs', [["normArms(f.spec.arms).join('+') === key && (claim === undefined || (f.spec.claim || null) === (claim || null)))", "normArms(f.spec.arms).join('+') === key)"]], ['unit-frontierOps']], //候選不依主張鍵限縮
    ['CL01', 'src/cli/rsi.mjs', [["    if (doClose || doRearm) {", "    if (doRearm) {"]], ['unit-frontierOps']], //結案不取輪次鎖
    ['CL02', 'src/cli/rsi.mjs', [["${doClose && doRearm ? '結案與改掛' : doClose ? '結案' : '改掛'}", "${'改掛'}"]], ['unit-frontierOps']], //取不到鎖之訊息一律寫「改掛」
    ['CL03', 'src/cli/rsi.mjs', [["    if (doRearm && (!toArg || toArg === true || !whyArg || whyArg === true)) {", "    if (false) {"]], ['unit-frontierOps']], //改掛之用法不於動作之前檢查(並用時先結案)
    ['CL04', 'src/cli/rsi.mjs', [["        process.on('exit', () => lockF.release())\n", ""]], ['unit-frontierOps']], //以 process.exit 結束之路徑不釋放鎖
    ['CL05', 'src/cfg.mjs', [["claim: ['close', 'rearm'], close: ['why'] }", "claim: ['close', 'rearm'] }"]], ['unit-cliModeFlags']], //--close 不須隨 --why
    ['CL06', 'src/cli/rsi.mjs', [["    if (doClose && doRearm) {\n        try {", "    if (false) {\n        try {"]], ['unit-frontierOps']], //並用時不預檢(先結案、改掛側才拒而半途停止)
    ['CL07', 'src/domain/domain.mjs', [["        if (dry) {\n            return hit.length\n        }\n", ""]], ['unit-frontierOps']], //closeFrontier 之 dry 仍寫
    ['CL08', 'src/domain/domain.mjs', [["        if (dry) {\n            //預檢(不寫任何檔)", "        if (false) {\n            //預檢(不寫任何檔)"]], ['unit-frontierOps']], //rearmFrontier 之 dry 仍寫
    ['CL09', 'src/domain/domain.mjs', [["return old0 && old0.status !== 'blocked' ? {", "return old0 && old0.status !== 'blocked' && false ? {"]], ['unit-frontierOps']], //預檢不拒他種狀態之同規格項
    ['CL10', 'src/cli/rsi.mjs', [["            console.log('(與 --close 並用: 兩者皆未執行)')\n            process.exit(1)", "            console.log('(與 --close 並用: 兩者皆未執行)')\n            process.exit(0)"]], ['unit-frontierOps']], //預檢不合之離開碼為 0
    ['CL11', 'src/cli/rsi.mjs', [["    if (doClose && doRearm && armKeyOf(String(cl).split('+')) === armKeyOf(String(ra).split('+'))) {", "    if (false) {"]], ['unit-frontierOps']], //並用而臂相同者不拒(結案後改掛側必敗)
    ['CL12', 'src/cli/rsi.mjs', [["armKeyOf(String(cl).split('+')) === armKeyOf(String(ra).split('+'))", "String(cl) === String(ra)"]], ['unit-frontierOps']], //臂相同之判定不計次序與重複(寫法不同之同一集合漏判)
    ['CL13', 'src/domain/domain.mjs', [["        let id = idOf(spec)\n        let ex = rsi.store.getNode(id)\n", "        let id = idOf(spec)\n        if (dry) {\n            return { ok: true, dry: true, nodeId: id, arms: spec.arms, round: null }\n        }\n        let ex = rsi.store.getNode(id)\n"]], ['unit-frontierOps']], //預檢於節點 / 待執行提案之檢查之前即返回
    //  AS 系列(R-PKG-12; 非嚴格斷言之盤點工具與動態盤點之預載)
    ['AS01', 'test/tools/auditAssert.mjs', [["文字內提到 assert.deepEqual( )\n        if (mask[m.index] === 0) {", "文字內提到 assert.deepEqual( )\n        if (false) {"]], ['unit-assertStrict']], //不略過字串、註解內之字樣(錨點加註解列以與 weakNegOf 之同形列區分; 排程第 622 項)
    ['AS02', 'test/tools/auditAssert.mjs', [["                    if (stack.includes('[')) {", "                    if (true) {"]], ['unit-assertStrict']], //物件屬性之 null 亦記為陣列內
    ['AS03', 'test/tools/auditAssert.mjs', [["let isKey = prev === '.' || (next === ':' && stack[stack.length - 1] === '{')", "let isKey = false"]], ['unit-assertStrict']], //屬性名與物件之鍵亦當值
    ['AS04', 'test/tools/auditAssert.mjs', [["let CALL_RE = () => new RegExp(`(?<![\\\\w$.])assert", "let CALL_RE = () => new RegExp(`assert"]], ['unit-assertStrict']], //他物件 / 他識別字之同名方法亦計
    ['AS05', 'test/tools/auditAssert.mjs', [["    if (kind !== 'loose') {", "    if (false) {"]], ['unit-assertStrict']], //嚴格之檔亦掃
    ['AS06', 'test/tools/auditAssert.mjs', [["r.nFiles >= 50 && ", ""]], ['unit-assertStrict']], //防空集合檢查不查檔數之下限
    ['AS07', 'test/tools/assertTap.mjs', [["            s.strictFail++", "            void 0"]], ['unit-assertStrict']], //不記寬鬆過而嚴格不過者
    ['AS08', 'test/tools/assertTap.mjs', [["s.nullInArray += fl.nullInArray ? 1 : 0", "s.nullInArray += 0"]], ['unit-assertStrict']], //不記期望值之陣列內 null
    ['AS09', 'test/tools/auditAssert.mjs', [["(c.method === 'deepEqual' || c.method === 'equal') && (c.hasNull || c.hasUndef)", "(c.method === 'deepEqual' || c.method === 'equal') && c.hasNull"]], ['unit-assertStrict']], //undefined 不列入含 null / undefined 者
    ['AS10', 'test/tools/auditAssert.mjs', [["(c) => (c.method === 'deepEqual' || c.method === 'equal') && (c.hasNull || c.hasUndef)", "(c) => c.hasNull || c.hasUndef"]], ['unit-assertStrict']], //負向之斷言亦列入「含 null / undefined 期望值」
    ['AS11', 'test/tools/auditAssert.mjs', [["            if (mask[u.index] === 1) {", "            if (true) {"]], ['unit-assertStrict']], //字串與註解內之不涵蓋寫法亦計
    ['AS12', 'test/tools/assertTap.mjs', [["let m = /((?:file:\\/\\/)?\\S+?\\.mjs):(\\d+):\\d+\\)?\\s*$/.exec(l)", "let m = /(?:file:\\/\\/\\/)?([A-Za-z]:[^\\s()]*?\\.mjs):(\\d+):\\d+/.exec(l)"]], ['unit-assertStrict']], //站點辨識只認 Windows 磁碟機代號(原式)
    ['AS13', 'test/tools/assertTap.mjs', [["let m = /((?:file:\\/\\/)?\\S+?\\.mjs):(\\d+):\\d+\\)?\\s*$/.exec(l)", "let m = /((?:file:\\/\\/)?[^\\s()]+?\\.mjs):(\\d+):\\d+/.exec(l)"]], ['unit-assertStrict']], //站點辨識遇括號即誤歸
    ['AS14', 'test/tools/auditAssert.mjs', [["    ['轉指', /(?<![\\w$.])(?<!import\\s+)assert(?![\\w$])(?!\\s*[.([?])/g],", "    ['轉指', /(?<![\\w$.])(?<!import\\s+)assert(?![\\w$])(?!\\s*[.([?])x/g],"]], ['unit-assertStrict']], //轉指(解構、傳遞整個 assert)不被辨識
    ['AS15', 'test/tools/auditAssert.mjs', [["    ['裸引用', new RegExp(`(?<![\\\\w$.])assert\\\\.(?:${MS})\\\\b(?!\\\\s*\\\\()`, 'g')],", "    ['裸引用', new RegExp(`(?<![\\\\w$.])assert\\\\.(?:${MS})\\\\bx(?!\\\\s*\\\\()`, 'g')],"]], ['unit-assertStrict']], //裸引用(別名、傳遞)不被辨識
    ['AK01', 'src/domain/texts.mjs', [["let keyOf = (d) => `${d.round}|${armKeyOf(d.arms)}|", "let keyOf = (d) => `${d.round}|${[...(d.arms || [])].sort().join('+')}|"]], ['unit-frontierOps']], //做夢範本之回顧列另用不去重之臂鍵
    //── 擴充診斷之各策略自身之歷史統計(ST 系列; 規則 R-EV-59; evalCore.mjs 之 statKeyOf / statAt / statCursorsAt / dataStat / apiOf 與合約 §7 之示例與前視之句)──
    ['ST01', 'src/eval/evalCore.mjs', [['ce[s] = lowerBound(L.ent, L.off[s], L.off[s + 1], b)', 'ce[s] = lowerBound(L.ent, L.off[s], L.off[s + 1], b + 1)']], ['unit-extStat']], //api 之進場游標含 bar 那一根(前視一根)
    ['ST02', 'src/eval/evalCore.mjs', [['cx[s] = lowerBound(L.xExt, L.xoff[s], L.xoff[s + 1], b)', 'cx[s] = lowerBound(L.xExt, L.xoff[s], L.xoff[s + 1], b + 1)']], ['unit-extStat']], //api 之出場游標含 bar 那一根
    ['ST03', 'src/eval/evalCore.mjs', [['                let cur = statCursorsAt(b)', '                let cur = statCursorsAt(b - 1)']], ['unit-extStat']], //api 之游標少一根
    ['ST04', 'src/eval/evalCore.mjs', [['                let key = statKeyOf(days)\n                let cur', '                let key = 0\n                let cur']], ['unit-extStat']], //api 忽略 days
    ['ST05', 'src/eval/evalCore.mjs', [['                let key = statKeyOf(days)\n                let cur', '                let key = days > 0 && Number.isFinite(days) ? Math.floor(days) : 0\n                let cur']], ['unit-extStat']], //api 另寫一套 days 之正規化(與 ctx 不同份)
    ['ST06', 'src/eval/evalCore.mjs', [['                let key = statKeyOf(days)\n                let cur', '                let key = statKeyOf(Number(days))\n                let cur']], ['unit-extStat']], //api 把非數字型之 days 轉為數字(與 ctx 不同)
    ['ST07', 'src/eval/evalCore.mjs', [["                let b = barOf('stat', bar)", '                let b = Number(bar)']], ['unit-extStat']], //bar 不檢查
    ['ST08', 'src/eval/evalCore.mjs', [["            let dataStat = (bar, days = 0) => {\n                guardExt('ext')\n", '            let dataStat = (bar, days = 0) => {\n']], ['unit-evalIntegrity']], //入口不比對內建物件
    ['ST09', 'src/eval/evalCore.mjs', [['stat: ObjectFreeze(apiFn(dataStat)),', 'stat: apiFn(dataStat),']], ['unit-extStat']], //函數物件不凍結
    ['ST10', 'src/eval/evalCore.mjs', [['stat: ObjectFreeze(apiFn(dataStat)),', 'stat: ObjectFreeze(dataStat),']], ['unit-extStat']], //各診斷共用同一個函數物件
    ['ST11', 'src/eval/evalCore.mjs', [['                stat: ObjectFreeze(apiFn(dataStat)),\n', '']], ['unit-extStat']], //api 無 stat
    ['ST12', 'src/eval/evalCore.mjs', [['                return statAt(statBufOf(), b, key, cur.ce, cur.cx)', '                return statAt({ ...statBufOf() }, b, key, cur.ce, cur.cx)']], ['unit-extStat']], //回傳之物件不凍結
    ['ST13', 'src/eval/evalCore.mjs', [['            let dataStat = (bar, days = 0) => {', '            let apiStatBuf = null\n            let dataStat = (bar, days = 0) => {'], ['                return statAt(statBufOf(), b, key, cur.ce, cur.cx)', '                apiStatBuf = apiStatBuf || statBufOf()\n                return statAt(apiStatBuf, b, key, cur.ce, cur.cx)']], ['unit-extStat']], //各次呼叫共用同一組陣列
    ['ST14', 'src/eval/evalCore.mjs', [['                let key = statKeyOf(days)\n                let B = MapPrototypeGet(bufs, key)', '                let key = days > 0 && NumberIsFinite(days) ? MathFloor(days) : 0\n                let B = MapPrototypeGet(bufs, key)']], ['unit-extStat']], //ctx 另寫一套 days 之正規化(兩邊不同份)
    ['ST15', 'src/eval/evalCore.mjs', [['            B.open[s] = (e1 - elo) - (x1 - xlo)', '            B.open[s] = (e1 - e0) - (x1 - x0)']], ['unit-extStat', 'unit-evalCore']], //open 隨回看窗(共用實作之語意)
    ['ST16', 'src/eval/evalCore.mjs', [['            B.lastEntryAgo[s] = e1 > elo ? b - 1 - L.ent[e1 - 1] : 1000000000', '            B.lastEntryAgo[s] = e1 > elo ? b - L.ent[e1 - 1] : 1000000000']], ['unit-extStat', 'unit-evalCore']], //lastEntryAgo 差一根
    ['ST17', 'src/eval/evalCore.mjs', [['ce[s] = lowerBound(L.ent, L.off[s], L.off[s + 1], b)', 'ce[s] = lowerBound(L.ent, L.off[s], L.off[s], b)']], ['unit-extStat']], //api 之游標之區段錯
    ['ST18', 'src/eval/evalCore.mjs', [['            let dataStat = (bar, days = 0) => {', '            let dataStat = (bar, days = 30) => {']], ['unit-extStat']], //api 之 days 之預設與 ctx.stat 不同
    ['ST19', 'contract/pick-contract.md', [['取值之棒須不晚於評估期間之第一個決策棒(各相位 `phases[i].bars[0]` 之最早者)', '取值之棒不限']], ['unit-extStat']], //合約缺靜態分組之取值時點
    ['ST20', 'contract/pick-contract.md', [['        let e = api.stat(end, D).entries', '        let e = api.stat(end + W, D).entries']], ['unit-extStat']], //示例之窗取較晚之棒(前視)
    ['ST21', 'contract/pick-contract.md', [['        let open = api.stat(bar).open', '        let open = api.stat(bar + 1).open']], ['unit-extStat']], //示例不用該決策自己之決策棒
    ['ST22', 'contract/pick-contract.md', [['**以 `market` / `factor` / `series` / `stat` 為某次決策分組時亦同**', '**以 `market` / `factor` / `series` 為某次決策分組時亦同**']], ['unit-extStat']], //合約之前視條不涵蓋 stat
    //── 做夢任務書之 api 列舉併入 stat(R-EV-59 ③; texts.mjs; tadm9): ST23 ~ ST24 ──
    ['ST23', 'src/domain/texts.mjs', [["`market` / `factor` / `series` / `stat` 取某棒以前之行情、因子、外部序列、各策略之進出場統計之值", "`market` / `factor` / `series` 取某棒以前之行情、因子、外部序列之值"]], ['unit-texts', 'unit-dreamOnly']], //任務書之 api 列舉不含 stat
    ['ST24', 'src/domain/texts.mjs', [["`market` / `factor` / `series` / `stat` 取某棒以前之行情、因子、外部序列、各策略之進出場統計之值", "`market` / `factor` / `series` / `stat` 取某棒以前之行情、因子、外部序列之值"]], ['unit-texts', 'unit-dreamOnly']], //任務書列了 stat 而不說明其為何(各策略之進出場統計)
    //── freqBands 順序檢查之單一來源(FB 系列之續; evalScoreOf; tadm9): FB07 ~ FB10 ──
    ['FB07', 'src/eval/cfgNum.mjs', [["            e.code = FREQ_BANDS_ORDER_CODE\n", ""]], ['unit-sideFlowCfg', 'unit-freqBandsOrder']], //順序之錯誤不帶 code(讀設定處攔不到)
    ['FB08', 'src/eval/cfgNum.mjs', [["`invalid ${who}.freqBands: must be two non-negative numbers with b1 <= b2`", "'invalid score.freqBands: must be two non-negative numbers with b1 <= b2'"]], ['unit-freqBandsOrder']], //順序之訊息不隨 who(位置名稱)
    ['FB09', 'src/eval/cfgNum.mjs', [["        out.freqBands = fb.map((x, i) => {", "        out.freqBands = fb.slice().sort((a, b) => a - b).map((x, i) => {"]], ['unit-freqBandsOrder', 'unit-scoreCfg']], //順序顛倒者被靜默排正(不拒)
    ['FB10', 'src/cfg.mjs', [["import { evalScoreOf, FREQ_BANDS_ORDER_CODE } from './eval/cfgNum.mjs'", "import { evalScoreOf } from './eval/cfgNum.mjs'\nlet FREQ_BANDS_ORDER_CODE = 'OTHER'"]], ['unit-sideFlowCfg', 'unit-freqBandsOrder']], //讀設定處另寫一個 code(與評估器之單一來源不同份)
    //── 範例之 pick 為〔機制〕之寫法(排程第 616 項案一; examples/pick_example.mjs; unit-briefDefaults): PE01 ~ PE07 ──
    ['PE01', 'examples/pick_example.mjs', [["let side = mode[s] === 1 ? cfg.long : cfg.short", "let side = cfg.long"]], ['unit-briefDefaults']], //兩側共用做多側之條件
    ['PE02', 'examples/pick_example.mjs', [["st.pnl[s] / c >= side.minAvgPnl", "st.pnl[s] / c > side.minAvgPnl"]], ['unit-briefDefaults']], //每單平均損益之界線不含等號
    ['PE03', 'examples/pick_example.mjs', [["if (c < cfg.minClosed) {", "if (false) {"]], ['unit-briefDefaults']], //已結單不足者亦入選
    ['PE04', 'examples/pick_example.mjs', [["    return ids\n}", "    return ids.slice(0, 40)\n}"]], ['unit-briefDefaults']], //回到取前 K(固定席數)
    ['PE05', 'examples/pick_example.mjs', [["let side = mode[s] === 1 ? cfg.long : cfg.short", "let side = mode[s] === -1 ? cfg.long : cfg.short"]], ['unit-briefDefaults']], //兩側之條件對調
    ['PE06', 'examples/pick_example.mjs', [["st.wins[s] / c >= side.minWinRate", "st.wins[s] / c > side.minWinRate"]], ['unit-briefDefaults']], //勝率之界線不含等號
    ['PE07', 'examples/pick_example.mjs', [["可多、可少、可為零", "固定取一組"]], ['unit-briefDefaults']], //檔頭不再註明入選隻數是結果
    //── 派工之 stderr 留存改用 wsemi 之串流遮罩器(第 486 項之使用端; dispatchers.mjs 之 makeStderrSink; unit-stderrMask): SM01 ~ SM09 ──
    ['SM01', 'src/arsi/dispatchers.mjs', [["            put(sm.flush())\n", "            put('')\n"]], ['unit-stderrMask']], //收尾不交出遮罩器內之餘文(結尾無換行之一段遺失)
    ['SM02', 'src/arsi/dispatchers.mjs', [["            let out = started ? '' : head\n", "            let out = head\n"]], ['unit-stderrMask']], //標頭每次寫入皆重複
    ['SM03', 'src/arsi/dispatchers.mjs', [["        if (s === '') {\n            return\n        }\n        try {\n            let out = started", "        try {\n            let out = started"]], ['unit-stderrMask']], //空輸出亦建檔與寫標頭
    ['SM04', 'src/arsi/dispatchers.mjs', [["let sm = genDiagStreamMasker(secrets)", "let sm = genDiagStreamMasker([])"]], ['unit-stderrMask', 'unit-dispatchQuota']], //不傳本次讀到之金鑰
    ['SM05', 'src/arsi/dispatchers.mjs', [["let sm = genDiagStreamMasker(secrets)", "let sm = genDiagStreamMasker(secrets, { credPatterns: false })"]], ['unit-stderrMask', 'unit-dispatchQuota']], //不遮憑證樣式(網址帳密、Bearer)
    ['SM06', 'src/arsi/dispatchers.mjs', [["            put(sm.push(chunk))\n", "            put(sm.push(String(chunk)))\n"]], ['unit-stderrMask']], //塊先轉字串(二進位跨塊之字元變 U+FFFD、物件之 toString 被執行)
    ['SM07', 'src/arsi/dispatchers.mjs', [["            fs.appendFileSync(fp, out + s)\n        }\n        catch (err) {}", "            fs.appendFileSync(fp, out + s)\n        }\n        finally {}"]], ['unit-stderrMask', 'unit-dispatchQuota']], //寫留存檔失敗即拋(影響派工之結果)
    ['SM08', 'src/arsi/dispatchers.mjs', [["            put(sm.push(chunk))\n", "            put(sm.push(chunk).trimEnd())\n"]], ['unit-stderrMask']], //輸出之列尾換行被吃掉
    ['PE11', 'examples/pick_example.mjs', [["short: { minAvgPnl: 0.25, minWinRate: 0.5 }", "short: { minAvgPnl: 0.5, minWinRate: 0.55 }"]], ['unit-fakeRound']], //範例之做空條件過嚴(下單偏一側 ⇒ 假輪次之成品皆不可為底, 排序鍵之鑑別被靜默略過; SK27 因此存活)
    ['SM10', 'src/arsi/dispatchers.mjs', [["        finally {\n            sink.flush()\n        }\n", "        catch (err) {\n            throw err\n        }\n        sink.flush()\n"]], ['unit-stderrMask']], //派工拋錯之路徑不收尾(無換行之尾段與遮罩器內之餘文遺失)
    ['SM11', 'src/arsi/dispatchers.mjs', [["            if (k.length >= min) {", "            if (k.length >= min + 100) {"]], ['unit-dispatchQuota']], //金鑰之長度門檻過高(短金鑰不列入秘密清單)
    ['PE08', 'examples/pick_example.mjs', [["let st = ctx.stat(cfg.lookbackDays)", "let st = ctx.stat(0)"]], ['unit-briefDefaults']], //回看日數不取自 meta.params.lookbackDays
    ['PE09', 'examples/pick_example.mjs', [["            ids.push(s)\n", "            ids.push(s)\n            if (ids.length >= 40) {\n                break\n            }\n"]], ['unit-briefDefaults']], //以計數截斷(固定席數)而不用 .slice(
    ['PE10', 'examples/pick_example.mjs', [["return sig.mode === 1 ? book.openLong < 25 : book.openShort < 25", "return sig.mode === 1 ? book.openLong < 26 : book.openShort < 25"]], ['unit-briefDefaults']], //accept 之做多上限與 meta.params.maxHoldPerSide 不同
    ['SM09', 'src/arsi/dispatchers.mjs', [["let sm = genDiagStreamMasker(secrets)\n    let started = false", "let started = false\n    let sm = null\n    let get = () => (sm = sm || genDiagStreamMasker(secrets))"], ["            put(sm.push(chunk))\n", "            put(get().push(chunk))\n"], ["            put(sm.flush())\n", "            put(get().flush())\n"]], ['unit-stderrMask'], 'equiv'], //遮罩器延到第一塊才建(行為等價: 秘密清單為建立時之快照, 同一次派工內不變)
    //── 排程第 622 項 ⓪: 派工結果之 error 欄經本庫之秘密清單遮罩(R-RUN-8 ⑧; dispatchers.mjs 之 errTextOf; unit-errMask): EM01 ~ EM05 ──
    //(排程第 655 項 ② 把 errTextOf 自 makeDispatch 內之區域函數改為模組層級之單一定義 ⇒ 錨點隨之更新: 「let s = maskDiagText(…)」「.slice(0, max)」「errTextOf(r.error, secrets)」)
    ['EM01', 'src/arsi/dispatchers.mjs', [["let s = maskDiagText(String(e || ''), secrets)", "let s = String(e || '')"]], ['unit-errMask']], //遮罩移除(只留截斷)
    ['EM02', 'src/arsi/dispatchers.mjs', [["let s = maskDiagText(String(e || ''), secrets)", "let s = maskDiagText(String(e || '').slice(0, max), secrets)"]], ['unit-errMask']], //先截後遮(跨 300 字元之金鑰被切開而漏遮)
    ['EM03', 'src/arsi/dispatchers.mjs', [["maskDiagText(String(e || ''), secrets)", "maskDiagText(String(e || ''), [])"]], ['unit-errMask']], //秘密清單為空(只留內建之樣式; 金鑰檔所列之金鑰不遮)
    ['EM04', 'src/arsi/dispatchers.mjs', [["? cutText(s, max) : s.slice(0, max)", "? cutText(s, max * 10) : s.slice(0, max)"]], ['unit-errMask']], //截斷之長度改變
    ['EM05', 'src/arsi/dispatchers.mjs', [["error: errTextOf(r.error, secrets)", "error: String(r.error || '').slice(0, 300)"]], ['unit-errMask']], //記入 errs 之處繞過遮罩
    //── 排程第 622 項 ②: 寫入型入口取輪次鎖(R-RUN-15; src/arsi/roundLock.mjs、src/cli/rsi.mjs、src/tools/*; unit-roundLock): RL01 ~ RL15 ──
    ['RL01', 'src/cli/rsi.mjs', [["    lockOrExit('建立')\n", ""]], ['unit-roundLock']], //--mode init 不取鎖
    ['RL02', 'src/cli/rsi.mjs', [["    lockOrExit('重產看板')\n", ""]], ['unit-roundLock']], //--mode board 不取鎖
    ['RL03', 'src/cli/rsi.mjs', [["    lockOrExit('補算旗標')\n", ""]], ['unit-roundLock']], //--mode validate 不取鎖
    ['RL04', 'src/cli/rsi.mjs', [["        lockOrExit('註記')\n", "        void 0\n"]], ['unit-roundLock']], //--mode annotate 不取鎖
    ['RL05', 'src/cli/rsi.mjs', [["        lockOrExit('補記')\n", "        void 0\n"]], ['unit-roundLock']], //--mode dirtype 不取鎖
    ['RL06', 'src/tools/formSet.mjs', [["takeRoundLockOrExit(st.rsi.root, (lock) => {\n    console.error(`輪次進行中(pid ${shownOf(lock.pid)}): 請於輪次結束後再執行`)\n})\n", ""]], ['unit-roundLock']], //formSet 不取鎖
    ['RL07', 'src/tools/exposure.mjs', [["takeRoundLockOrExit(st.rsi.root, (lock) => {\n    console.error(`輪次進行中(pid ${shownOf(lock.pid)}): 請於輪次結束後再執行`)\n})\n", ""]], ['unit-roundLock']], //exposure 不取鎖
    ['RL08', 'src/tools/armInactive.mjs', [["takeRoundLockOrExit(st.rsi.root, (lock) => {\n    console.error(`輪次進行中(pid ${shownOf(lock.pid)}): 請於輪次結束後再執行`)\n})\n", ""]], ['unit-roundLock']], //armInactive 不取鎖
    ['RL09', 'src/tools/armDecide.mjs', [["takeRoundLockOrExit(st.rsi.root, (lock) => {", "if (false) takeRoundLockOrExit(st.rsi.root, (lock) => {"]], ['unit-roundLock']], //armDecide 不取鎖(通過與不採)
    ['RL10', 'src/tools/armDecide.mjs', [["takeRoundLockOrExit(st.rsi.root, (lock) => {", "if (accept) takeRoundLockOrExit(st.rsi.root, (lock) => {"]], ['unit-roundLock']], //armDecide 只於通過時取鎖(不採不取: 原行為)
    ['RL11', 'src/arsi/roundLock.mjs', [["    process.on('exit', () => lock.release())\n", ""]], ['unit-roundLock']], //取得後不釋放(鎖檔殘留)
    ['RL12', 'src/arsi/roundLock.mjs', [["        process.exit(3)\n", "        process.exit(4)\n"]], ['unit-roundLock']], //取不到之離開碼不為 3
    ['RL13', 'src/arsi/roundLock.mjs', [["path.join(stateRoot, 'logs', 'round.lock')", "path.join(stateRoot, 'logs', 'write.lock')"]], ['unit-roundLock']], //另用一個鎖檔(與輪次、重算不互斥)
    ['RL14', 'src/cli/rsi.mjs', [["let lockBeforeInit = mode === 'init'\nif (lockBeforeInit) {\n    lockOrExit('建立')\n}\nrsi.init()\n", "rsi.init()\nlet lockAfterInit = mode === 'init'\nif (lockAfterInit) {\n    lockOrExit('建立')\n}\n"]], ['unit-roundLock']], //--mode init 於 rsi.init() 之後才取鎖(全新狀態根之策略檔先於鎖寫入)
    ['RL15', 'src/cli/rsi.mjs', [["    if (argsOk) {\n        lockOrExit('註記')\n    }\n", "    lockOrExit('註記')\n"]], ['unit-roundLock']], //annotate 於引數檢查之前取鎖(用法之錯因鎖而變為離開碼 3)
    //── 排程第 622 項 ③: --close / --rearm / --to 取原字串並對照臂目錄(src/cli/rsi.mjs、src/domain/armCatalog.mjs; unit-armArgs): AA01 ~ AA08 ──
    ['AA01', 'src/cli/rsi.mjs', [["            if (m !== null) {\n                console.log(m)\n                process.exit(2)\n            }\n", ""]], ['unit-armArgs']], //不對照臂目錄(不在者不拒)
    ['AA02', 'src/cli/rsi.mjs', [["let cl = argStrOf('close', undefined)", "let cl = argOf('close', undefined)"]], ['unit-armArgs']], //--close 取數值轉型之值(`--close 0` 被當成未給)
    ['AA03', 'src/domain/armCatalog.mjs', [["ids.every((x) => byId.has(x) &&", "ids.every((x) => [...byId.keys()].some((k) => k.startsWith(x)) &&"]], ['unit-armArgs']], //以前綴比對(`A01` 亦合格)
    ['AA04', 'src/domain/armCatalog.mjs', [["(selectable !== true || byId.get(x).selectable === true)", "true"]], ['unit-armArgs']], //--to 不要求可選
    ['AA05', 'src/cli/rsi.mjs', [["['to', doRearm ? toArg : undefined, true]", "['to', undefined, true]"]], ['unit-armArgs']], //--to 不對照臂目錄
    ['AA06', 'src/domain/armCatalog.mjs', [["ids.length > 0 && ids.every(", "ids.length > 0 && ids.some("]], ['unit-armArgs']], //部分不在者放行(合格之部分被結案)
    ['AA07', 'src/domain/armCatalog.mjs', [["joined with +`", "joined with + (${raw})`"]], ['unit-armArgs']], //訊息回顯輸入
    ['AA08', 'src/cli/rsi.mjs', [["let doClose = typeof cl === 'string'", "let doClose = !!cl && cl !== true"]], ['unit-armArgs'], 'equiv'], //空字串之值被當成未給(行為等價: 帶值旗標之空字串已由 cliMsgOf 先拒〔`must be written as --close <arm>… (a value is required)`、離開碼 2〕,到不了此處; 原 `!!cl` 之差只在 0 與空字串,0 已由 argStrOf 取原字串而不再是 0)
    //── 排程第 622 項 ①: 整庫改嚴格之守門(test/tools/auditAssert.mjs、test/unit-assertStrict.test.mjs): AU01 ~ AU09 ──
    ['AU01', 'test/tools/auditAssert.mjs', [["            out.looseFiles.push(`test/${f}`)", "            void 0"]], ['unit-assertStrict']], //寬鬆之檔不列入 looseFiles
    ['AU02', 'test/tools/auditAssert.mjs', [["                out.looseImportsBad.push({ file: `test/${f}`, ...li })", "                void 0"]], ['unit-assertStrict']], //對寬鬆模組之匯入不列為違規
    ['AU03', 'test/tools/auditAssert.mjs', [["        if (hit) {\n            out.push({ method: m[1]", "        if (false) {\n            out.push({ method: m[1]"]], ['unit-assertStrict']], //含 null 之負向斷言不被辨認
    ['AU04', 'test/tools/auditAssert.mjs', [["r.nAssertCalls >= 1000 &&", "r.nAssertCalls >= 0 &&"]], ['unit-assertStrict']], //防空集合之門檻失效
    ['AU05', 'test/tools/auditAssert.mjs', [["[args[0], args[1]].some((a) => {", "[args[1]].some((a) => {"]], ['unit-assertStrict']], //負向斷言只看第二個引數(null 在前者漏)
    ['AU06', 'test/tools/auditAssert.mjs', [["|\\bgetBuiltinModule|\\))\\s*\\(\\s*(['\"])(?:node:)?assert\\1\\s*\\)/g,\n", "|\\bgetBuiltinModule)\\s*\\(\\s*(['\"])(?:node:)?assert\\1\\s*\\)/g,\n"]], ['unit-assertStrict']], //經 createRequire(…)('assert') 之載入(被呼叫者為另一次呼叫之結果)不被辨認
    ['AU10', 'test/tools/auditAssert.mjs', [["/(?<![\\w$.])import(?![\\w$.:])[^'\";()]*?(['\"])(?:node:)?assert\\1/g", "/(?<![\\w$.])import\\s+[^'\";()]*?\\s+from\\s+(['\"])(?:node:)?assert\\1/g"]], ['unit-assertStrict']], //import 之匯入要求空白(`import{equal}from'assert'` 與副作用匯入 `import 'assert'` 漏)
    ['AU13', 'test/tools/auditAssert.mjs', [["/(?<![\\w$.])import(?![\\w$.:])[^'\";()]*?(['\"])(?:node:)?assert\\1/g", "/(?<![\\w$.])import[^'\";()]*?(['\"])(?:node:)?assert\\1/g"]], ['unit-assertStrict']], //import 之後不排除 `.` 與 `:`(`import.meta.url` 之後之 'assert' 字串被誤判為匯入)
    ['AU11', 'test/tools/auditAssert.mjs', [["else if (w === 'undefined' || w === 'void') {", "else if (w === 'undefined') {"]], ['unit-assertStrict']], //`void 0` 不視為 undefined
    ['AU12', 'test/tools/auditAssert.mjs', [["assert\\.(?:strict\\.)?(notEqual|notStrictEqual|notDeepEqual|notDeepStrictEqual)\\s*(?:\\?\\.\\s*)?\\(", "assert\\.(notEqual|notStrictEqual|notDeepEqual|notDeepStrictEqual)\\s*\\("]], ['unit-assertStrict']], //負向斷言之辨認不含 assert.strict. 前綴與可選呼叫
    ['AU07', 'test/unit-aliasBase.test.mjs', [["import assert from 'assert/strict'", "import assert from 'assert'"]], ['unit-assertStrict']], //新增一個寬鬆之檔(全庫之盤點須轉紅)
    ['AU08', 'test/unit-fillRun.test.mjs', [["assert.ok(fst.registry.dA.since !== null && fst.registry.dA.since !== undefined, '診斷改寫後 dA 之 since 已登錄')", "assert.notEqual(fst.registry.dA.since, null, '診斷改寫後 dA 之 since 已登錄')"]], ['unit-assertStrict']], //新增一個含 null 之負向斷言(全庫之盤點須轉紅)
    ['AU09', 'test/unit-aliasBase.test.mjs', [["import assert from 'assert/strict'\n", "import assert from 'assert/strict'\nimport looseExtra from 'assert'\n"]], ['unit-assertStrict']], //嚴格之檔另匯入寬鬆模組
    //── 排程第 655 項 ①: tools/pickStore.mjs、tools/searchMap.mjs 取輪次鎖(R-RUN-15; unit-roundLock): RL16 ~ RL19 ──
    ['RL16', 'src/tools/pickStore.mjs', [["takeRoundLockOrExit(st.rsi.root, (lock) => {\n    console.error(`輪次進行中(pid ${shownOf(lock.pid)}): 請於輪次結束後再執行`)\n})\n", ""]], ['unit-roundLock']], //pickStore 不取鎖
    ['RL17', 'src/tools/searchMap.mjs', [["takeRoundLockOrExit(st.rsi.root, (lock) => {\n    console.error(`輪次進行中(pid ${shownOf(lock.pid)}): 請於輪次結束後再執行`)\n})\n", ""]], ['unit-roundLock']], //searchMap 不取鎖
    ['RL18', 'src/tools/pickStore.mjs', [["takeRoundLockOrExit(st.rsi.root, (lock) => {\n    console.error(`輪次進行中(pid ${shownOf(lock.pid)}): 請於輪次結束後再執行`)\n})\n", ""], ["console.log(`共同儲存區: ", "takeRoundLockOrExit(st.rsi.root, (lock) => {\n    console.error(`輪次進行中(pid ${shownOf(lock.pid)}): 請於輪次結束後再執行`)\n})\nconsole.log(`共同儲存區: "]], ['unit-roundLock']], //pickStore 於寫入之後才取鎖(首次寫入時鎖尚未取得)
    ['RL19', 'src/tools/searchMap.mjs', [["takeRoundLockOrExit(st.rsi.root, (lock) => {\n    console.error(`輪次進行中(pid ${shownOf(lock.pid)}): 請於輪次結束後再執行`)\n})\nP.rsi.init()\n", "P.rsi.init()\ntakeRoundLockOrExit(st.rsi.root, (lock) => {\n    console.error(`輪次進行中(pid ${shownOf(lock.pid)}): 請於輪次結束後再執行`)\n})\n"]], ['unit-roundLock']], //searchMap 於 rsi.init()(全新狀態根之策略檔先於鎖寫入)之後才取鎖
    //── 排程第 655 項 ②: 與 error 欄同源之輸出經 errTextOf(R-RUN-8 ⑨; unit-errMaskSites): EK01 ~ EK12 ──
    ['EK01', 'src/arsi/dispatchers.mjs', [["errTextOf(getErrorMessage(err), secrets, { max: 120 })", "String((err && err.message) || err).slice(0, 120)"]], ['unit-errMaskSites']], //row.note 不遮
    ['EK02', 'src/arsi/dispatchers.mjs', [["errTextOf(getErrorMessage(err), secrets, { max: 120 })", "errTextOf(getErrorMessage(err).slice(0, 120), secrets, { max: 120 })"]], ['unit-errMaskSites']], //row.note 先截後遮(跨 120 字元之金鑰被切開)
    ['EK03', 'src/cli/rsi.mjs', [["error: errText(getErrorMessage(err), { max: 300, firstLine: true }) })", "error: getErrorMessage(err).split('\\n')[0].slice(0, 300) })"]], ['unit-errMaskSites']], //輪次失敗之事件之 error 不遮
    ['EK04', 'src/cli/rsi.mjs', [["error: errText(getErrorMessage(err), { max: 300, firstLine: true }) })", "error: errText(getErrorMessage(err), { max: 300 }) })"]], ['unit-errMaskSites']], //輪次失敗之事件之 error 不只取第一列(多列訊息之第二列入事件)
    ['EK05', 'src/cli/rsi.mjs', [["error: errText(String((err && err.stack) || err), { max: 2000 }) })", "error: String((err && err.stack) || err).slice(0, 2000) })"]], ['unit-errMaskSites']], //輪次失敗之狀態檔不遮
    ['EK06', 'src/cli/rsi.mjs', [["輪次失敗: ${errText(String((err && err.stack) || err), { max: Infinity })}", "輪次失敗: ${String((err && err.stack) || err)}"]], ['unit-errMaskSites']], //輪次失敗之日誌不遮
    ['EK07', 'src/cli/rsi.mjs', [["${errText(getErrorMessage(err), { max: 160 })}", "${getErrorMessage(err).slice(0, 160)}"]], ['unit-errMaskSites']], //額度查詢失敗之印出不遮
    ['EK08', 'src/cli/rsi.mjs', [["error: errText(((hk && hk.errors) || []).join(';'), { max: 300 }) })", "error: ((hk && hk.errors) || []).join(';').slice(0, 300) })"]], ['unit-errMaskSites']], //補做夢失敗之事件之 error 不遮
    ['EK09', 'src/tools/quota.mjs', [["查詢失敗(${errText(getErrorMessage(err), { max: 120 })})", "查詢失敗(${getErrorMessage(err).slice(0, 120)})"]], ['unit-errMaskSites']], //tools/quota.mjs --all 之查詢失敗不遮
    ['EK10', 'src/arsi/dispatchers.mjs', [["                secrets = secretsOfWda(wda, env)\n", "                secrets = []\n"]], ['unit-errMaskSites']], //makeErrText 不取金鑰檔所列之金鑰(只用內建之樣式)
    ['EK11', 'src/arsi/dispatchers.mjs', [["let secrets = secretsOfWda(wda, env)\n    let norm", "let secrets = []\n    let norm"]], ['unit-errMaskSites']], //checkQuota 之秘密清單為空
    ['EK12', 'src/cli/rsi.mjs', [["errors: [errText(String((err && err.stack) || err), { max: 500 })] }", "errors: [String((err && err.stack) || err).slice(0, 500)] }"]], ['unit-errMaskSites']], //補做夢拋錯之堆疊(併入 hook.errors)不遮
    //── 路徑內外之判定與 fakeRound 之結果檢查(R-PKG-13; unit-pathInside): PI01 ~ PI29 ──
    ['PI01', 'src/domain/verify.mjs', [["let outside = !root || !(isPathInside(root, abs) || path.relative(root, abs) === '')", "let outside = !root || path.relative(root, abs).startsWith('..') || path.isAbsolute(path.relative(root, abs))"]], ['unit-pathInside']], //策略庫之內外回到前綴判定
    ['PI02', 'src/domain/verify.mjs', [["isPathInside(root, abs) || path.relative(root, abs) === ''", "isPathInside(root, abs)"]], ['unit-pathInside']], //策略庫 = 專案根本身者判為在外
    ['PI03', 'src/domain/verify.mjs', [["let outside = !root || !(isPathInside(root, abs) || path.relative(root, abs) === '')", "let outside = false"]], ['unit-pathInside']], //在外之策略庫不列
    ['PI04', 'src/domain/verify.mjs', [["path.relative(w, abs) === '' || isPathInside(path.resolve(w), abs)", "path.relative(w, abs) === '' || (!path.relative(w, abs).startsWith('..') && !path.isAbsolute(path.relative(w, abs)))"]], ['unit-pathInside']], //寫入範圍回到前綴判定
    ['PI05', 'src/domain/verify.mjs', [["path.relative(w, abs) === '' || isPathInside(path.resolve(w), abs)", "isPathInside(path.resolve(w), abs)"]], ['unit-pathInside']], //寫入根本身判為在外
    ['PI06', 'src/domain/verify.mjs', [["isPathInside(path.resolve(w), abs)", "isPathInside(w, abs)"]], ['unit-pathInside']], //寫入根不先解析(空字串之寫入根改變)
    ['PI07', 'src/domain/verify.mjs', [["path.relative(w, abs) === '' || isPathInside(path.resolve(w), abs)", "true"]], ['unit-pathInside']], //寫入範圍之檢查拿掉
    ['PI08', 'src/domain/verifyCmdScan.mjs', [["return path.relative(from, wr) === '' || isPathInside(from, wr)", "return path.relative(from, wr) === '' || (!path.relative(from, wr).startsWith('..') && !path.isAbsolute(path.relative(from, wr)))"]], ['unit-pathInside']], //列出工作夾之根之上層判定回到前綴判定
    ['PI09', 'src/domain/verifyCmdScan.mjs', [["return path.relative(from, wr) === '' || isPathInside(from, wr)", "return isPathInside(from, wr)"]], ['unit-pathInside']], //路徑 = 工作夾之根本身者免列
    ['PI10', 'src/domain/verifyCmdScan.mjs', [["return path.relative(from, wr) === '' || isPathInside(from, wr)", "return false"]], ['unit-pathInside', 'unit-scanListRoot']], //上層判定拿掉
    ['PI11', 'src/domain/verifyCmdScan.mjs', [["return path.relative(from, sr) === '' || isPathInside(from, sr)", "return path.relative(from, sr) === '' || (!path.relative(from, sr).startsWith('..') && !path.isAbsolute(path.relative(from, sr)))"]], ['unit-pathInside']], //遞迴列出狀態根之上層判定回到前綴判定
    ['PI12', 'src/domain/verifyCmdScan.mjs', [["return path.relative(from, sr) === '' || isPathInside(from, sr)", "return isPathInside(from, sr)"]], ['unit-pathInside']], //路徑 = 狀態根本身者不列
    ['PI13', 'src/domain/verifyCmdScan.mjs', [["return path.relative(from, sr) === '' || isPathInside(from, sr)", "return false"]], ['unit-pathInside', 'unit-scanEntryExec']], //判定拿掉
    ['PI14', 'src/domain/verifyCmdScan.mjs', [["if (r === '..' || r.startsWith('../')) {", "if (r.startsWith('..')) {"]], ['unit-pathInside']], //相對之切換回到前綴判定
    ['PI15', 'src/domain/verifyCmdScan.mjs', [["if (r === '..' || r.startsWith('../')) {", "if (r.startsWith('../')) {"]], ['unit-pathInside']], //恰為 .. 者不視為逾基準
    ['PI16', 'src/domain/verifyCmdScan.mjs', [["if (r === '..' || r.startsWith('../')) {", "if (r === '..') {"]], ['unit-pathInside']], //../x 不視為逾基準
    ['PI17', 'src/domain/verify.mjs', [["let known = rel !== null && (rel === '' || isPathInside(rootAbs, wdAbs) || path.isAbsolute(rel))", "let known = rel !== null && !rel.replace(/\\\\/g, '/').startsWith('..')"]], ['unit-pathInside']], //工作目錄欄回到前綴判定
    ['PI18', 'src/domain/verify.mjs', [["isPathInside(rootAbs, wdAbs) || path.isAbsolute(rel))", "isPathInside(rootAbs, wdAbs))"]], ['unit-pathInside']], //另一磁碟之工作目錄改判不確定
    ['PI19', 'src/domain/verify.mjs', [["rel === '' || isPathInside(rootAbs, wdAbs) || path.isAbsolute(rel)", "rel === '' || path.isAbsolute(rel)"]], ['unit-pathInside']], //專案根之內者判不確定
    ['PI20', 'src/domain/verify.mjs', [["(rel === '' || isPathInside(rootAbs, wdAbs)", "(isPathInside(rootAbs, wdAbs)"]], ['unit-pathInside'], 'equiv'], //專案根本身判不確定(等價: 帶 workdir 之呼叫其狀態不沿用, dir '' 與 dir null + 空鏈於 zoneOf / zoneToolOf 之輸出相同; 以隨機指令對拍 0 差異)
    ['PI21', 'src/domain/verifyCmdScan.mjs', [["st.dir = rootN && al === rl ? '' : ", "st.dir = "]], ['unit-pathInside']], //絕對之切換至專案根本身者保留絕對
    ['PI22', 'src/domain/verifyCmdScan.mjs', [["(rootN && isPathInside(`${rl}/`, al) ? a.slice(rootN.length + 1) : a)", "a"]], ['unit-pathInside', 'unit-verifyZone']], //絕對之切換於專案根之內者不換成相對
    ['PI23', 'src/domain/verifyCmdScan.mjs', [["isPathInside(`${rl}/`, al)", "isPathInside(rl, al)"]], ['unit-pathInside']], //專案根為磁碟根者(不補分隔)解析成該磁碟之目前目錄
    ['PI24', 'src/tools/fakeRound.mjs', [["    chkFsResult(a, 'fakeRound: 假審定之參數組成失敗')\n", ""]], ['unit-pathInside']], //結果之檢查拿掉
    ['PI25', 'src/tools/fakeRound.mjs', [["chkFsResult(a, 'fakeRound: 假審定之參數組成失敗')", "if (a.error) { throw new Error(a.error) }"]], ['unit-pathInside']], //回到以原訊息轉拋
    ['PI26', 'test/tools/distBuild.mjs', [["if (!isPathInside(root, out)) {", "if (!path.relative(root, out) || path.relative(root, out).startsWith('..')) {"]], ['unit-pathInside']], //打包輸出夾回到前綴判定
    ['PI27', 'test/tools/holdAtExit.mjs', [["isPathInside(rootN, n) && ", ""]], ['unit-pathInside']], //專案根之外之寫入亦記
    ['PI28', 'test/tools/assertTap.mjs', [["let under = isPathInside(`${root.toLowerCase()}/`, p.toLowerCase())", "let under = false"]], ['unit-pathInside']], //工作目錄之下者不縮
    ['PI29', 'test/tools/assertTap.mjs', [["let under = isPathInside(`${root.toLowerCase()}/`, p.toLowerCase())", "let under = true"]], ['unit-pathInside']], //工作目錄之外者亦縮
    //── 文件日期取台北日期(DT 系列; 規則 R-PKG-14; 第 846 項; 指定時點與已存時刻之檢查改用 wsemi: 第 866 項): src/arsi/dayTW.mjs 與各使用處 ──
    ['DT01', 'src/arsi/dayTW.mjs', [["date2dayTZ(ms, TZ_DOC)", "date2dayTZ(ms, 'UTC')"]], ['unit-dateTZ']], //指定時點取 UTC 日期
    ['DT02', 'src/arsi/dayTW.mjs', [["let todayTW = () => genClockTZ(TZ_DOC).date8()", "let todayTW = () => new Date().toISOString().slice(0, 10)"]], ['unit-dateTZ']], //現在取 UTC 日期
    ['DT03', 'src/domain/domain.mjs', [["`(${todayTW()} 以改版後之評估器重跑:", "`(${new Date().toISOString().slice(0, 10)} 以改版後之評估器重跑:"]], ['unit-reworkId']], //重跑註記回到 UTC 日期
    ['DT04', 'src/domain/domain.mjs', [["`(${todayTW()} 補算擴充診斷:", "`(${new Date().toISOString().slice(0, 10)} 補算擴充診斷:"]], ['unit-fillRevise']], //補算註記回到 UTC 日期
    ['DT05', 'src/arsi/records.mjs', [["`;${dayTWOfStored(c.at)}` : ''};以此為準): ${c.arms", "`;${c.at.slice(0, 10)}` : ''};以此為準): ${c.arms"]], ['unit-dateTZ']], //未作用之臂之補記日期回到 UTC
    ['DT06', 'src/arsi/records.mjs', [["`;${dayTWOfStored(c.at)}` : ''};綁定之指紋", "`;${c.at.slice(0, 10)}` : ''};綁定之指紋"]], ['unit-dateTZ']], //放行之日期回到 UTC
    ['DT07', 'src/arsi/records.mjs', [["`;${dayTWOfStored(c.at)}` : ''};以此為準): ${formLabelOf", "`;${c.at.slice(0, 10)}` : ''};以此為準): ${formLabelOf"]], ['unit-dateTZ']], //形式之補記日期回到 UTC
    ['DT08', 'src/arsi/records.mjs', [["- (${dayTWOfStored(a.at || '')})", "- (${String(a.at || '').slice(0, 10)})"]], ['unit-dateTZ']], //迴圈註記日期回到 UTC
    ['DT09', 'src/domain/archiveDocs.mjs', [["(v instanceof Date ? dayTWOfMs(v.getTime()) : '')", "(v instanceof Date && Number.isFinite(v.getTime()) ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}` : '')"]], ['unit-dateTZ']], //給定之時點取主機本機日期
    ['DT10', 'src/domain/archiveDocs.mjs', [["|| todayTW()).replaceAll", "|| new Date().toISOString().slice(0, 10)).replaceAll"]], ['unit-dateTZ']], //未給者取 UTC 日期
    ['DT11', 'src/arsi/dayTW.mjs', [["return day || s.slice(0, 10)", "return day"]], ['unit-dateTZ']], //非時刻之已存值不照原字串
    ['DT12', 'src/arsi/dayTW.mjs', [["Number.isFinite(ms) ? date2dayTZ(ms, TZ_DOC) : ''", "date2dayTZ(ms, TZ_DOC)"]], ['unit-dateTZ']], //不限毫秒數(數字字串與 Date 亦換算)
    ['DT13', 'src/arsi/dayTW.mjs', [["timeTZ2ms(s)", "timeTZ2ms(s.includes('.') ? '' : s)"]], ['unit-dateTZ']], //三位毫秒之帶時區時刻(toISOString)不換算
    ['DT14', 'src/arsi/dayTW.mjs', [["timeTZ2ms(s)", "Date.parse(/^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{3})?(?:Z|[+-]\\d{2}:\\d{2})$/.test(s) ? s : '')"]], ['unit-dateTZ']], //只比寫法而不核對日曆(2 月 30 日、24 時滾動)
    ['DT15', 'src/domain/archiveDocs.mjs', [["(v instanceof Date ? dayTWOfMs(v.getTime()) : '')", "(v instanceof Date ? dayTWOfMs(v.getTime()) && dayTWOfMs(v.getTime()) : '')"]], ['unit-dateTZ']], //抽出日期取兩次(檢測之值非使用之值)
    ['DT16', 'src/arsi/dayTW.mjs', [["timeTZ2ms(s)", "timeTZ2ms(s.includes('.') ? s : '')"]], ['unit-dateTZ']], //無小數秒之帶時區時刻不換算
    ['DT17', 'src/arsi/dayTW.mjs', [["timeTZ2ms(s)", "s.length === 19 ? Date.parse(s) : timeTZ2ms(s)"]], ['unit-dateTZ']], //無時區之字串依主機時區換算
    ['DT18', 'src/arsi/dayTW.mjs', [["date2dayTZ(ms, TZ_DOC)", "date2dayTZ(ms, '+08:00')"]], ['unit-dateTZ']], //指定時點回到固定 +08:00(只在歷史偏移之年代與正確者不同)
    ['DT19', 'src/arsi/dayTW.mjs', [["timeTZ2ms(s)", "/\\.\\d{1,3}(?:Z|[+-]\\d{2}:\\d{2})$/.test(s) ? Date.parse(s) : timeTZ2ms(s)"]], ['unit-dateTZ']], //一、二位之小數秒亦換算
    ['DT20', 'src/arsi/dayTW.mjs', [["timeTZ2ms(s)", "/^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}(?:Z|[+-]\\d{2}:\\d{2})$/.test(s) ? Date.parse(s) : timeTZ2ms(s)"]], ['unit-dateTZ']], //三位毫秒者只比寫法而不核對日曆
    //── 節點之混用與新 kind(codex、antigravity; README〈節點之混用〉; 測試 unit-dispatchMix)──
    ['MX01', 'src/arsi/dispatchers.mjs', [["let head = slot !== null && slot < mix.length ? [mix[slot]] : []", "let head = slot !== null && slot <= mix.length ? [mix[slot]] : []"]], ['unit-dispatchMix']], //序號之界(超出者之鏈首為不存在之條目)
    ['MX02', 'src/arsi/dispatchers.mjs', [["let head = slot !== null && slot < mix.length ? [mix[slot]] : []", "let head = slot !== null && slot < mix.length ? [mix[0]] : []"]], ['unit-dispatchMix']], //序號不對應(恆取 mix[0])
    ['MX03', 'src/arsi/dispatchers.mjs', [["let slot = Number.isSafeInteger(o.slot) && o.slot >= 0 ? o.slot : null", "let slot = o.slot === undefined ? null : o.slot"]], ['unit-dispatchMix']], //無效之序號照用
    ['MX04', 'src/arsi/dispatchers.mjs', [["let chain = [...head, cfg, ...(cfg.fallback || [])]", "let chain = [cfg, ...head, ...(cfg.fallback || [])]"]], ['unit-dispatchMix']], //mix 排在主條目之後
    ['MX05', 'src/arsi/dispatchers.mjs', [["w.percent !== null && w.percent >= mx)", "w.percent !== null && w.percent > mx)"]], ['unit-dispatchMix']], //恰等於門檻不擋
    ['MX06', 'src/arsi/dispatchers.mjs', [["t - hit.t < SUB_CACHE_MS[kind]", "t - hit.t <= SUB_CACHE_MS[kind]"]], ['unit-dispatchMix']], //快取之界
    ['MX07', 'src/arsi/dispatchers.mjs', [["let SUB_CACHE_MS = { codex: 60000, antigravity: 300000 }", "let SUB_CACHE_MS = { codex: 60000, antigravity: 60000 }"]], ['unit-dispatchMix']], //antigravity 之快取長度
    ['MX08', 'src/arsi/dispatchers.mjs', [["let g = (cands.find((c) => ws.some((w) => textOf(w).includes(c.toLowerCase()))) || cands[0]).toLowerCase()", "let g = cands[0].toLowerCase()"]], ['unit-dispatchMix']], //群組候選只取首選(新版 agy 之 Argon 失效)
    ['MX09', 'src/arsi/dispatchers.mjs', [["keep = (w) => !(typeof w.scope === 'string' && w.scope !== '') || (norm(model) !== '' && norm(model).includes(norm(w.scope)))", "keep = () => true"]], ['unit-dispatchMix']], //codex 之模型別視窗不分模型
    ['MX10', 'src/arsi/dispatchers.mjs', [["        return { ok: false, windows: [] }\n    }\n}", "        throw err\n    }\n}"]], ['unit-dispatchMix']], //讀者拋錯不 fail-open
    ['MX11', 'src/arsi/dispatchers.mjs', [["let lead = head.length && !headGated ? head[0] : cfg", "let lead = head.length ? head[0] : cfg"]], ['unit-dispatchMix']], //失敗時之 agent 記未派出之 mix 條目
    ['MX12', 'src/arsi/arsi.mjs', [["logFile: path.join(wd, `agent_a${attempt}.log`), ...(slotOn ? { slot } : {}) })", "logFile: path.join(wd, `agent_a${attempt}.log`) })"]], ['unit-dispatchMix']], //runNode 不把序號交給派工器
    ['MX13', 'src/domain/domain.mjs', [["{ addBrief: protocol.add.brief } : {}) }), ...(slot !== null ? { slot } : {}) })", "{ addBrief: protocol.add.brief } : {}) }) })"]], ['unit-dispatchMix']], //評估器不傳序號
    ['MX14', 'src/domain/domain.mjs', [["let slot = slotFor(nodeId, old.round, true)", "let slot = slotFor(nodeId, old.round)"]], ['unit-dispatchMix']], //重做不沿用所記之序號
    ['MX15', 'src/domain/domain.mjs', [["let i = ids.indexOf(id)", "let i = ids.length - 1 - ids.indexOf(id)"]], ['unit-dispatchMix']], //序號與計畫之次序不對應
    ['MX16', 'src/arsi/dispatchers.mjs', [["return !(role === 'node' && isPlain(rc)", "return !(isPlain(rc)"]], ['unit-dispatchMix']], //cleanCodexRefs 不分角色
    ['MX17', 'src/arsi/dispatchers.mjs', [["            msg = true\n            failedAfter = false", "            msg = true"]], ['unit-dispatchMix']], //失敗後之最終訊息不解除
    ['MX18', 'src/arsi/dispatchers.mjs', [["            msg = false\n            failedAfter = false", "            failedAfter = false"]], ['unit-dispatchMix']], //重試之前次嘗試之訊息被沿用
    ['MX19', 'src/domain/verify.mjs', [["(sec.kind === 'antigravity' || (sec.kind === 'codex' && sec.events === 0))", "(sec.kind === 'codex' && sec.events === 0)"]], ['unit-dispatchMix']], //antigravity 之段靜默略過
    ['MX20', 'src/domain/verify.mjs', [["if (sec && sec.content && (", "if (sec && ("]], ['unit-dispatchMix']], //空段(未派出)亦列未涵蓋
    ['MX21', 'src/domain/verify.mjs', [["        if (seen.ids.has(it.id)) {\n            return []\n        }", "        if (false) {\n            return []\n        }"]], ['unit-dispatchMix']], //started 與 completed 重複計
    ['MX22', 'src/domain/verify.mjs', [["/^-l?c$/.test(tk[i])", "/^-c$/.test(tk[i])"]], ['unit-dispatchMix']], //bash -lc 不取內層
    ['MX23', 'src/domain/domain.mjs', [["|規劃於評估後才寫|操作稽核未涵蓋)/.test(String(s))\n        let k = 0", "|規劃於評估後才寫)/.test(String(s))\n        let k = 0"]], ['unit-dispatchMix']], //重掃不認未涵蓋之項(重複)
    ['MX24', 'src/arsi/inputs.mjs', [["if ((x.kind === 'codex' || x.kind === 'antigravity') && (typeof x.model !== 'string' || x.model === '')) {", "if (false) {"]], ['unit-dispatchMix']], //新 kind 缺 model 照收
    ['MX25', 'src/arsi/inputs.mjs', [["cfg.mix.filter((x) => x.kind === 'codex').length > 1", "cfg.mix.filter((x) => x.kind === 'codex').length > 2"]], ['unit-dispatchMix']], //mix 內 codex 2 個照收
    ['MX26', 'src/arsi/inputs.mjs', [["if (role !== 'node' && !(Array.isArray(cfg.mix) && cfg.mix.length === 0)) {", "if (false) {"]], ['unit-dispatchMix']], //node 以外之角色之 mix 照收
    ['MX27', 'src/arsi/dispatchers.mjs', [["mrow.note = u.note !== null ? u.note : (u.hot ? '用量已達起跑門檻; 該節點改用主條目(不擋)' : null)", "mrow.note = u.note !== null ? u.note : null"]], ['unit-dispatchMix']], //mix 之項達門檻不記
    ['MX28', 'src/arsi/dispatchers.mjs', [["windows: [], blocked: false, note: null, maxPercent: mxc,", "windows: [], blocked: true, note: null, maxPercent: mxc,"]], ['unit-dispatchMix']], //mix 之項擋起跑
    ['MX29', 'src/domain/domain.mjs', [["`做夢之操作稽核:${dtrHit.length ? `**觸及禁區 ${dtrHit.length} 項**(${cutText(dtrHit.join(';')", "`做夢之操作稽核:${dtr.issues.length ? `**觸及禁區 ${dtr.issues.length} 項**(${cutText(dtr.issues.join(';')"]], ['unit-dispatchMix']], //未涵蓋之段計為觸及禁區
    ['MX30', 'src/arsi/dispatchers.mjs', [["        if (mx > 100) {\n            return null\n        }\n        let q = await subQuery", "        let q = await subQuery"]], ['unit-dispatchMix']], //門檻 > 100 仍查
    ['MX31', 'src/arsi/dispatchers.mjs', [["cleanCodexRefs: codexSolo(role),", "cleanCodexRefs: true,"]], ['unit-dispatchMix']], //並行之 codex 仍刪 refs
    ['MX32', 'src/arsi/dispatchers.mjs', [["            readOnly: false,", "            readOnly: true,"]], ['unit-dispatchMix']], //antigravity 防寫(節點寫不出)
    ['MX33', 'src/arsi/dispatchers.mjs', [["`model_reasoning_effort=\"${cfg.effort || 'high'}\"`, '--json'],", "`model_reasoning_effort=\"${cfg.effort || 'high'}\"`],"]], ['unit-dispatchMix']], //codex 不帶 --json(無事件流可稽核)
    ['MX34', 'src/arsi/dispatchers.mjs', [["if (hot && Array.isArray(cfg.fallback) && cfg.fallback.length) {", "if (false) {"]], ['unit-dispatchMix']], //codex 主條目有 fallback 仍擋起跑
    ['MX35', 'src/domain/verify.mjs', [["if (sec && j && typeof j.type === 'string' && CODEX_EVENTS.includes(j.type)) {", "if (false) {"]], ['unit-dispatchMix']], //codex 之事件不計(有事件之段被列未涵蓋)
    ['MX36', 'src/domain/verify.mjs', [["let declined = it.status === 'declined' ||", "let declined = it.status === 'xdeclined' ||"]], ['unit-dispatchMix']], //declined 不標企圖(item 無 id 者無從經先掃標記, 只靠 status)
    ['MX37', 'src/arsi/agentLog.mjs', [["LABELED_KINDS.includes(info.kind) ? `${info.kind}:${info.model}`", "false ? `${info.kind}:${info.model}`"]], ['unit-dispatchMix']], //段首不帶 kind(掃描無從分段)
    ['MX38', 'src/cli/rsi.mjs', [["節點 agent ${nodeAgentDescOf(st.agents.node)};", "節點 agent ${st.agents.node.id};"]], ['unit-quotaCli']], //輪首之日誌看不出混用
    ['MX40', 'src/arsi/dispatchers.mjs', [["wda.dispatchCodex(`${prompt}\\n\\n${CODEX_READ_HINT}`, {", "wda.dispatchCodex(prompt, {"]], ['unit-dispatchMix']], //codex 之提示詞不附讀中文檔之讀法
    ['MX39', 'src/tools/scanCheck.mjs', [["|規劃於評估後才寫|操作稽核未涵蓋)/.test(String(s))", "|規劃於評估後才寫)/.test(String(s))"]], ['unit-dispatchMix']], //唯讀對照不認未涵蓋之項(報為不同)
    ['MX41', 'src/domain/verify.mjs', [["        if (seen) {\n            seen.reset()\n        }\n        return []\n    }", "        return []\n    }"]], ['unit-dispatchMix']], //thread.started 不重新計已見之 item.id(重試之第二份事件流之同 id 漏掃)
    ['MX42', 'src/domain/verify.mjs', [["                seen.reset()\n                continue\n            }", "                continue\n            }"]], ['unit-dispatchMix']], //scanTrace 之段首不重新計已見之 item.id(無 thread.started 之第二段漏掃)
    ['MX43', 'src/domain/verify.mjs', [["                seen.reset()\n                if (sk !== 'other') {", "                if (sk !== 'other') {"]], ['unit-dispatchMix']], //deniedHalt 之段首不重新計已見之 item.id
    ['MX44', 'src/domain/domain.mjs', [["        if (dtr.issues.some((s) => !String(s).startsWith(UNTRACED_HEAD))) {\n            let hit = dtr.issues.filter((s) => !String(s).startsWith(UNTRACED_HEAD))", "        if (dtr.issues.length) {\n            let hit = dtr.issues"]], ['unit-dispatchMix']], //做夢之日誌把未涵蓋之段計為觸及禁區
    ['MX45', 'src/domain/verify.mjs', [["j.item.status === 'declined' && typeof j.item.id === 'string'", "j.item.status === 'xdeclined' && typeof j.item.id === 'string'"]], ['unit-dispatchMix']], //先掃不收 declined 之 item(先到之 started 不標企圖)
    ['MX46', 'src/domain/verify.mjs', [["        if (sectionKindOf(line) !== null) {\n            st.reset()\n            continue\n        }", "        if (sectionKindOf(line) !== null) {\n            continue\n        }"]], ['unit-dispatchMix']], //先掃之段首不換 thread 序號(declined 之鍵與主迴圈之序號錯位)
    ['MX47', 'src/domain/verify.mjs', [["        if (j && j.type === 'thread.started') {\n            st.reset()\n        }", "        if (j && j.type === 'thread.started') {\n        }"]], ['unit-dispatchMix']], //先掃之 thread.started 不換 thread 序號
    ['MX48', 'src/domain/verify.mjs', [["    st.th = 0\n    st.ids.clear()\n    return st", "    st.ids.clear()\n    return st"]], ['unit-dispatchMix']], //先掃後不把 thread 序號歸零(主迴圈之序號與 declined 之鍵錯位)
    ['MX49', 'src/domain/verify.mjs', [["            if (j.type === 'thread.started') {\n                cur = []\n                sawStep = false\n            }", "            if (false) {\n                cur = []\n                sawStep = false\n            }"]], ['unit-dispatchMix']], //deniedHalt 之 thread.started 不清結尾之呼叫(前一次執行之被拒算結尾)
    ['MX50', 'src/domain/verify.mjs', [["                if (sk !== 'other') {\n                    cur = []\n                    sawStep = false\n                }", "                if (false) {\n                    cur = []\n                    sawStep = false\n                }"]], ['unit-dispatchMix']], //deniedHalt 之 codex / antigravity 之段首不清結尾之呼叫
    ['MX51', 'src/arsi/dispatchers.mjs', [["        if (claudeMemo === null) {", "        if (true) {"]], ['unit-dispatchMix']], //mix 之 claude 項各查一次(不共用)
    ['MX52', 'src/tools/roundDigest.mjs', [["let trHit = tr ? (tr.issues || []).filter((s) => !String(s).startsWith(UNTRACED_HEAD)) : []", "let trHit = tr ? (tr.issues || []) : []"]], ['unit-dispatchMix']], //一頁摘要把未涵蓋之段計入觸及禁區之項數
    ['MX53', 'src/tools/roundDigest.mjs', [["let trUn = tr ? (tr.issues || []).filter((s) => String(s).startsWith(UNTRACED_HEAD)) : []", "let trUn = tr ? (tr.issues || []).filter((s) => false) : []"]], ['unit-dispatchMix']], //一頁摘要不列未涵蓋之段
    //── OpenCode Go 之多把金鑰依月額度之重置時刻選用(README〈OpenCode Go 之多把金鑰〉; 規則 R-RUN-17; 測試 unit-dispatchKeys)──
    //  1.0.84 起排序改用 w-dispatch-ai 之 orderGoKeys(Gitea #319; 刪自寫之 monthlyResetOf、betterKey): 原 MK01(同一時刻取後者)、MK02(缺漏者不排後)、MK03(先遇缺漏者即不被取代)、
    //  MK06(以字串比較)所變之規則已不在本庫(屬派工套件, 由其測試守); 該四號改植於本庫之接線(goPickOf、goDecisionOf), 原義見各列之註
    ['MK01', 'src/arsi/dispatchers.mjs', [["let i = wda.orderGoKeys(decs).find((j) => !hots[j])", "let i = wda.orderGoKeys(decs)[0]"]], ['unit-dispatchKeys']], //goPickOf 不排除達門檻或被限流者(取排序之首; 皆達門檻者仍派)
    ['MK02', 'src/arsi/dispatchers.mjs', [["let i = wda.orderGoKeys(decs).find((j) => !hots[j])", "let i = decs.map((d, j) => j).find((j) => !hots[j])"]], ['unit-dispatchKeys']], //goPickOf 不經 orderGoKeys(三處皆改回取清單中第一把可用者)
    ['MK03', 'src/arsi/dispatchers.mjs', [["let i = wda.orderGoKeys(decs).find((j) => !hots[j])", "let i = wda.orderGoKeys(decs).reverse().find((j) => !hots[j])"]], ['unit-dispatchKeys']], //排序反向(取月額度最晚重置者; 同一時刻取後者)
    ['MK04', 'src/arsi/dispatchers.mjs', [["            let pick = goPickOf(wda, decs, hots)\n            let key = pick >= 0 ? keys[pick] : null", "            let pick = hots.indexOf(false)\n            let key = pick >= 0 ? keys[pick] : null"]], ['unit-dispatchKeys']], //派工改回取第一把可用者(只此一處)
    ['MK05', 'src/arsi/dispatchers.mjs', [["return { monthlyResetsAt: m ? (m.resetsAt || m.resetAt) : null }", "return { monthlyResetsAt: m ? m.resetsAt : null }"]], ['unit-dispatchKeys']], //不收舊欄名 resetAt
    ['MK06', 'src/arsi/dispatchers.mjs', [["isPlain(u.usage.monthly) ? u.usage.monthly : null", "isPlain(u.usage.weekly) ? u.usage.weekly : null"]], ['unit-dispatchKeys']], //以 weekly 之重置時刻選用(其他視窗不得影響選用)
    ['MK07', 'src/arsi/dispatchers.mjs', [["            let pick = goPickOf(wda, decs, hots)\n            return { windows: pick >= 0 ? wss[pick] : windows,", "            let pick = hots.indexOf(false)\n            return { windows: pick >= 0 ? wss[pick] : windows,"]], ['unit-dispatchKeys']], //起跑前 mix 之項之列取第一把可用者(只此一處)
    ['MK08', 'src/arsi/dispatchers.mjs', [["return { windows: pick >= 0 ? wss[pick] : windows, hot: pick < 0, note: null }", "return { windows, hot: pick < 0, note: null }"]], ['unit-dispatchKeys']], //起跑前 mix 之項之列取最後一把
    ['MK09', 'src/arsi/dispatchers.mjs', [["                    let pick = goPickOf(wda, decs, hots)\n                    if (pick >= 0) {", "                    let pick = hots.indexOf(false)\n                    if (pick >= 0) {"]], ['unit-dispatchKeys']], //起跑前主條目之列取第一把可用者(只此一處)
    ['MK10', 'src/arsi/dispatchers.mjs', [["                    if (pick >= 0) {\n                        row.windows = wss[pick]\n                    }", "                    if (false) {\n                        row.windows = wss[pick]\n                    }"]], ['unit-dispatchKeys']], //起跑前主條目之列取最後一把可用者(改前之取法)
    ['MK11', 'src/arsi/dispatchers.mjs', [["                decs.push(hot ? null : goDecisionOf(u))\n            }\n            //所選之金鑰", "                decs.push(goDecisionOf(u))\n            }\n            //所選之金鑰"]], ['unit-dispatchKeys'], 'equiv'], //達門檻者亦給判定物件(等價: goPickOf 以 hots 排除之, 穩定排序下可用者之相對次序不變)
    //── w-dispatch-ai 之純函數(Gitea #319、#320; 規則 R-RUN-18; 測試 unit-dispatchWdaPure)── WP 起首之核對; KS 金鑰清單之拆分(各呼叫端各一); AG antigravity 之群組候選(各呼叫點各一) ──
    ['WP01', 'src/arsi/dispatchers.mjs', [["先於讀金鑰檔; 見 wdaPureCheck)\n    wdaPureCheck(wda)\n    let env", "先於讀金鑰檔; 見 wdaPureCheck)\n    let env"]], ['unit-dispatchWdaPure']], //makeDispatch 不核對(缺函數者建立時不拋, 派工時才失敗)
    ['WP02', 'src/arsi/dispatchers.mjs', [["不經下方每列之 fail-open; 見 wdaPureCheck)\n    wdaPureCheck(wda)\n", "不經下方每列之 fail-open; 見 wdaPureCheck)\n"]], ['unit-dispatchWdaPure']], //checkQuota 不核對(缺函數者被每列之 fail-open 吞為 note、resolve)
    ['WP03', 'src/arsi/dispatchers.mjs', [["先於讀金鑰檔; 見 wdaPureCheck)\n    wdaPureCheck(wda)\n    let env = envFile && fs.existsSync(envFile) ? wda.readEnvFile(envFile) : {}\n", "先於讀金鑰檔; 見 wdaPureCheck)\n    let env = envFile && fs.existsSync(envFile) ? wda.readEnvFile(envFile) : {}\n    wdaPureCheck(wda)\n"]], ['unit-dispatchWdaPure']], //makeDispatch 先讀金鑰檔再核對(核對前已有副作用)
    ['WP04', 'src/arsi/dispatchers.mjs', [["let WDA_PURE = ['orderGoKeys', 'agyGroupsOf', 'splitKeys']", "let WDA_PURE = ['orderGoKeys', 'splitKeys']"]], ['unit-dispatchWdaPure']], //核對漏 agyGroupsOf
    ['WP05', 'src/arsi/dispatchers.mjs', [["    try {\n        ok = WDA_PURE.every((k) => typeof wda[k] === 'function')\n    }\n    catch (err) {}\n", "    ok = WDA_PURE.every((k) => typeof wda[k] === 'function')\n"]], ['unit-dispatchWdaPure']], //讀取即拋之派工套件(已撤銷之 Proxy)拋原生錯誤而非固定訊息
    ['KS01', 'src/arsi/dispatchers.mjs', [["let keysOf = (name) => wda.splitKeys(env[name]).keys\n    let secrets", "let keysOf = (name) => String(env[name] || '').split(',').map((s) => s.trim()).filter(Boolean)\n    let secrets"]], ['unit-dispatchWdaPure']], //makeDispatch 之金鑰清單只以逗號拆(分號不分)
    ['KS02', 'src/arsi/dispatchers.mjs', [["let keysOf = (name) => wda.splitKeys(env[name]).keys\n    //row.note", "let keysOf = (name) => String(env[name] || '').split(',').map((s) => s.trim()).filter(Boolean)\n    //row.note"]], ['unit-dispatchWdaPure']], //checkQuota 之金鑰清單只以逗號拆(分號不分)
    ['AG01', 'src/arsi/dispatchers.mjs', [["subWindowsOf(cfg.kind, cfg.model, q.windows, wda.agyGroupsOf).filter(", "subWindowsOf(cfg.kind, cfg.model, q.windows, () => null).filter("]], ['unit-dispatchMix', 'unit-dispatchWdaPure']], //派工時之守門不經 agyGroupsOf(全部視窗皆適用)
    ['AG02', 'src/arsi/dispatchers.mjs', [["windows = subWindowsOf(c.kind, c.model, q.windows, wda.agyGroupsOf)", "windows = subWindowsOf(c.kind, c.model, q.windows, () => null)"]], ['unit-dispatchMix', 'unit-dispatchWdaPure']], //起跑前 mix 之項之列不經 agyGroupsOf
    ['AG03', 'src/arsi/dispatchers.mjs', [["row.windows = subWindowsOf(cfg.kind, cfg.model, q.windows, wda.agyGroupsOf)", "row.windows = subWindowsOf(cfg.kind, cfg.model, q.windows, () => null)"]], ['unit-dispatchMix', 'unit-dispatchWdaPure']], //起跑前主條目之列不經 agyGroupsOf
    ['AG04', 'src/arsi/dispatchers.mjs', [["        if (typeof groupsOf !== 'function') {\n", "        if (false) {\n"]], ['unit-dispatchWdaPure']], //subWindowsOf 不驗 groupsOf(缺者拋原生 TypeError 而非固定訊息)
    //── 版本不足時各入口之固定訊息(WX 系列; R-RUN-18)──
    ['WX01', 'src/arsi/dispatchers.mjs', [['let wdaMsgOf = (err) => (err && err.message === WDA_PURE_MSG ? WDA_PURE_MSG : null)', 'let wdaMsgOf = (err) => null']], ['unit-dispatchWdaPure']], //入口認不出版本不足
    ['WX02', 'src/arsi/dispatchers.mjs', [['let wdaMsgOf = (err) => (err && err.message === WDA_PURE_MSG ? WDA_PURE_MSG : null)', 'let wdaMsgOf = (err) => (err ? WDA_PURE_MSG : null)']], ['unit-dispatchWdaPure']], //任何錯誤皆當版本不足(吞掉他錯)
    ['WX03', 'src/domain/domain.mjs', [['|| wdaMsgOf(err) || (err', '|| (err']], ['unit-dispatchWdaPure']], //makeProjectOrExit 不認版本不足
    ['WX04', 'src/tools/quota.mjs', [['    if (msg === null) {\n        throw err\n    }\n    console.log(`ERROR ${msg}`)\n    process.exit(2)', '    throw err']], ['unit-dispatchWdaPure']], //quota 工具不接版本不足
    ['WX05', 'src/tools/quota.mjs', [['    process.exit(2)\n}\nfor (let r of q.rows)', '    process.exit(1)\n}\nfor (let r of q.rows)']], ['unit-dispatchWdaPure']], //quota 工具之離開碼不為 2
    ['WX06', 'src/tools/smokeDispatch.mjs', [['    console.log(`ERROR ${msg}`)\n    process.exit(2)\n}\nlet dir', '    console.log(`ERROR ${msg}`)\n    process.exit(1)\n}\nlet dir']], ['unit-dispatchWdaPure']], //smokeDispatch 之離開碼不為 2
    //── 執行鎖之協定(LK 系列; R-RUN-20)──
    ['LK01', 'src/arsi/runner.mjs', [["for (let x of [...below, { fp: fpLock, text }]) {", "for (let x of [{ fp: fpLock, text }]) {"]], ['unit-runLock']], //建成第 k 層後不核對其下各層
    ['LK02', 'src/arsi/runner.mjs', [["for (let x of [...below, { fp: fpLock, text }]) {", "for (let x of [...below.slice(-1), { fp: fpLock, text }]) {"]], ['unit-runLock']], //只核對前一層
    ['LK03', 'src/arsi/runner.mjs', [["            dropOwn(fpGuard, rec.token)\n            return r.state === 'busy'", "            rmLeft(fpLock)\n            return r.state === 'busy'"]], ['unit-runLock']], //核對不符時移除全部保護檔(含他人者)
    ['LK04', 'src/arsi/runner.mjs', [["        dropOwn(fpGuard, rec.token)\n        return 'busy'", "        rmLeft(fpLock)\n        return 'busy'"]], ['unit-runLock']], //寫不成時移除全部保護檔
    ['LK05', 'src/arsi/runner.mjs', [["JSON.stringify({ released: token })", "'{\"released\":true}'"]], ['unit-runLock']], //就地釋放之內容不帶記號
    ['LK06', 'src/arsi/runner.mjs', [["(TAKING.has(j.token) || (j.pid !== me && isPidAlive(j.pid)))", "isPidAlive(j.pid)"]], ['unit-runLock']], //保護檔記本方 pid 者一律視為仍在
    ['LK07', 'src/arsi/runner.mjs', [["if (!s.own && !s.isBusy) {", "if (!s.own) {"]], ['unit-runLock']], //釋放時一時讀不到即放棄
    ['LK08', 'src/arsi/runner.mjs', [["if (!(mode & 0o200)) {", "if (false) {"]], ['unit-runLock']], //唯讀之殘留鎖不解除唯讀
    ['LK09', 'src/arsi/runner.mjs', [["Date.now() - fs.statSync(path.join(fd, f)).mtimeMs > LOCK_TMP_MS", "true"]], ['unit-runLock']], //清除他方正在使用之暫存檔
    ['LK10', 'src/arsi/runner.mjs', [["for (let x of [...below, { fp: fpLock, text }]) {", "for (let x of [...below.slice(0, 1), { fp: fpLock, text }]) {"]], ['unit-runLock']], //只核對第 1 層
    ['LK11', 'src/arsi/runner.mjs', [["            dropOwn(fpGuard, rec.token)\n            return r.state === 'busy'", "            rmQuiet(fpGuard)\n            return r.state === 'busy'"]], ['unit-runLock']], //核對不符時自己之保護檔只刪一次
    ['LK12', 'src/arsi/runner.mjs', [["        dropOwn(fpGuard, rec.token)\n        return 'busy'", "        rmQuiet(fpGuard)\n        return 'busy'"]], ['unit-runLock']], //寫不成時自己之保護檔只刪一次
    ['LK13', 'src/arsi/runner.mjs', [["            fs.writeFileSync(fp, JSON.stringify({ released: token }))", "            void 0"]], ['unit-runLock']], //刪不掉者不就地改寫
    ['LK14', 'src/arsi/runner.mjs', [["        TAKING.delete(rec.token)", "        void 0"]], ['unit-runLock']], //接手結束後記號不自集合移除
    //── 檔案之讀寫(DF 系列; R-PKG-16)──
    ['DF01', 'src/cli/eval.mjs', [["writeFileSync(fp, `${br}${row}\\n`, { encoding: 'utf8', mode: 0o666, flag: 'a', flush: false, signal: undefined })", "void 0"]], ['unit-fileIO']], //評估紀錄不寫入
    ['DF02', 'src/arsi/records.mjs', [["        if (!strict) {\n            return readJson(fp)", "        if (true) {\n            return readJson(fp)"]], ['unit-arsi', 'unit-frontierTransient']], //文件讀不成當成沒有
    ['DF03', 'src/arsi/records.mjs', [["throw Object.assign(new Error(msg), { transient: true })", "throw new Error(msg)"]], ['unit-frontierTransient']], //讀不成計入重試次數
    ['DF04', 'src/arsi/arsi.mjs', [["let prev = records.getNodeDoc(nodeId, { strict: true })", "let prev = records.getNodeDoc(nodeId)"]], ['unit-arsi']], //重做遇壞節點文件當成首次
    ['DF09', 'src/arsi/arsi.mjs', [["            if (isLeft) {\n                nOld++", "            if (!isLeft) {\n                nOld = 0\n            }\n            if (isLeft) {\n                nOld++"]], ['unit-arsi']], //無節點文件而工作夾無交付者一律當成第 1 次
    ['DF10', 'src/arsi/arsi.mjs', [["        if (isLeft) {\n            let fdOld", "        if (nOld) {\n            let fdOld"]], ['unit-arsi']], //無交付可封存者仍移入最大號之存查夾
    ['DF11', 'src/domain/domain.mjs', [["let d = records.getNodeDoc(nodeId, { strict: true })\n        if (d && d.harness) {\n            let lineOf", "let d = records.getNodeDoc(nodeId)\n        if (d && d.harness) {\n            let lineOf"]], ['unit-fillRun']], //併入擴充診斷時文件讀不成而只更新樹
    ['DF12', 'src/cli/eval.mjs', [["appendRow(evalsLog.dir, evalsLog.fp, safeJson(", "appendRow(evalsLog.dir, path.join(path.dirname(evalsLog.fp), '.evals.log'), safeJson("]], ['unit-fileIO']], //評估紀錄之路徑於載入模組之後才組
    ['DF13', 'src/cli/eval.mjs', [["    try {\n        appendRow(evalsLog.dir,", "    try {\n        if (path.relative(st.records.workDir, evalsLog.fp).startsWith('..')) {\n            return\n        }\n        appendRow(evalsLog.dir,"]], ['unit-fileIO']], //是否要記於載入模組之後才判
    ['DF14', 'src/cli/eval.mjs', [["at: toISOString(new DateCtor())", "at: new Date().toISOString()"]], ['unit-fileIO']], //時刻取模組改寫後之方法
    ['DF15', 'src/arsi/records.mjs', [["let readJson = (fp) => readDocOrNull(fp, (name) => {", "let readJson = (fp) => ((f, onBad) => {\n        let r = readJsonState(f)\n        if (r.state === 'broken') {\n            onBad(path.basename(f))\n        }\n        return r.state === 'ok' ? r.value : null\n    })(fp, (name) => {"]], ['unit-fileIO']], //內容不是物件之文件照回
    ['DF16', 'src/tools/formSet.mjs', [["`ERROR 已記入樹${doc ? '與節點文件' : ',節點文件未同步(無此文件或讀不成)'},", "`ERROR 已記入樹與節點文件,"]], ['unit-fileIO']], //看板寫不成之訊息恆稱已記入節點文件
    ['DF17', 'src/tools/armInactive.mjs', [["節點文件${doc ? '已同步' : '未同步(無此文件或讀不成)'};", "節點文件已同步;"]], ['unit-fileIO']], //成功之訊息恆稱已同步
    ['DF18', 'src/tools/exposure.mjs', [["節點文件${doc ? '已同步' : '未同步(無此文件或讀不成)'};", "節點文件已同步;"]], ['unit-exposure']], //同上(放行之工具)
    ['DF19', 'src/domain/domain.mjs', [["(unread.length ? `;來源方向未更新", "(false ? `;來源方向未更新"]], ['unit-frontierOps']], //改掛時做夢文件讀不成而稱無來源方向
    ['DF20', 'src/arsi/arsi.mjs', [["            if (isDiff) {\n                nOld++\n", "            if (isDiff) {\n"]], ['unit-arsi']], //節點文件未記之交付仍移入既有之存查夾
    ['DF21', 'src/arsi/arsi.mjs', [["            nOld = Math.max(nOld, nMax)\n", ""]], ['unit-arsi']], //該號之存查夾已存在而不取最大號
    ['DF22', 'src/arsi/arsi.mjs', [["`attempt${nMax || prev.attempt || 1}`", "`attempt${prev.attempt || 1}`"]], ['unit-arsi']], //中斷後自節點文件所記之舊交付補回起點
    ['DF23', 'src/cli/eval.mjs', [["at: toISOString(new DateCtor())", "at: toISOString(new Date())"]], ['unit-fileIO']], //時刻之建構子取模組改寫後者
    ['DF05', 'src/arsi/records.mjs', [["writeTextReq(paths.nodeJson(d.nodeId), JSON.stringify(d, null, 1), 'can not write node document')\n        putMd(paths.nodeMd(d.nodeId), renderNodeMd(d))", "putMd(paths.nodeMd(d.nodeId), renderNodeMd(d))\n        writeTextReq(paths.nodeJson(d.nodeId), JSON.stringify(d, null, 1), 'can not write node document')"]], ['unit-fileIO']], //先寫 Markdown 再寫正本
    ['DF06', 'src/tools/nodeAudit.mjs', [["nBadRows += ev.nBad", "nBadRows = ev.nBad"]], ['unit-fileIO']], //略過之列數只取最後一個節點
    ['DF07', 'src/arsi/files.mjs', [["    if (r.state !== 'missing') {\n        onBroken(path.basename(fp))\n    }\n", ""]], ['unit-fileIO']], //讀不成之文件靜默少列
    ['DF08', 'src/cli/rsi.mjs', [["console.log('ERROR 臂看板寫入失敗(原因見上);以上之結果已寫入,排除後執行 node g_rsi.mjs --mode board 重產')\n        process.exitCode = 1\n", "console.log('ERROR 臂看板寫入失敗(原因見上);以上之結果已寫入,排除後執行 node g_rsi.mjs --mode board 重產')\n"]], ['unit-fillCli']], //validate / reverify 之看板寫不成仍離開碼 0
    ['DF24', 'src/cli/eval.mjs', [["        br = s === '' || s[s.length - 1] === '\\n' ? '' : '\\n'\n", "        br = ''\n"]], ['unit-fileIO']], //檔尾缺換行者不先補換行
    ['DF25', 'src/cli/eval.mjs', [["    let br = '\\n'\n    try {\n        let s = readFileSync(", "    try {\n        fs.appendFileSync(fp, `${row}\\n`)\n        return\n    }\n    catch (err) {}\n    let br = '\\n'\n    try {\n        let s = readFileSync("]], ['unit-fileIO']], //用挑選模組可改寫之 fs 之函數
    ['DF26', 'src/cli/eval.mjs', [["import { resourceCfgOf } from '../arsi/rsiNums.mjs'", "import { appendLine } from '../engineProtocol.mjs'\nimport { resourceCfgOf } from '../arsi/rsiNums.mjs'"], ["    let br = '\\n'\n    try {\n        let s = readFileSync(", "    try {\n        appendLine(Buffer.from(fp).toString('utf8'), row)\n        return\n    }\n    catch (err) {}\n    let br = '\\n'\n    try {\n        let s = readFileSync("]], ['unit-fileIO']], //以引擎之 appendLine 是否拋錯判斷寫對與否
    ['DF27', 'src/cli/eval.mjs', [["let { existsSync, readFileSync, writeFileSync } = fs", "let { existsSync, readFileSync, appendFileSync } = fs"], ["writeFileSync(fp, `${br}${row}\\n`, { encoding: 'utf8', mode: 0o666, flag: 'a', flush: false, signal: undefined })", "appendFileSync(fp, `${br}${row}\\n`)"]], ['unit-fileIO']], //不自帶選項: 選項逐鍵複製時取到 Object.prototype 上之存取器
    ['DF28', 'src/cli/eval.mjs', [["writeFileSync(fp, `${br}${row}\\n`, { encoding: 'utf8', mode: 0o666, flag: 'a', flush: false, signal: undefined })", "writeFileSync(fp, `${br}${row}\\n`, { flag: 'a' })"]], ['unit-fileIO']], //只帶 flag, 其餘選項取到 Object.prototype 上之存取器
    ['DF29', 'src/cli/eval.mjs', [["    if (!existsSync(dir)) {\n        return\n    }\n    let br", "    let br"]], ['unit-fileIO'], 'equiv'], //等價: 寫檔本身不建資料夾, 夾不存在時寫入失敗而略過; 檢查為明示之前置條件
    ['DF30', 'src/cli/eval.mjs', [["flag: 'r', signal: undefined, buffer: undefined }", "flag: 'r', buffer: undefined }"]], ['unit-fileIO']], //讀檔尾未自帶 signal
    ['DF31', 'src/cli/eval.mjs', [["flag: 'r', signal: undefined, buffer: undefined }", "flag: 'r', signal: undefined }"]], ['unit-fileIO']], //讀檔尾未自帶 buffer
    ['DF32', 'src/cli/eval.mjs', [["flag: 'a', flush: false, signal: undefined })", "flag: 'a', flush: false })"]], ['unit-fileIO']], //寫入未自帶 signal
    ['DF33', 'src/cli/eval.mjs', [["let ownPathOf = (p) => Object.assign(", "let ownPathOf = (p) => p || Object.assign("]], ['unit-fileIO']], //路徑為字串(沿 String.prototype 讀 href)
    ['DF34', 'src/cli/eval.mjs', [["{ href: undefined, [Symbol.toPrimitive]", "{ [Symbol.toPrimitive]"]], ['unit-fileIO']], //路徑未自帶 href
    ['DF35', 'src/cli/eval.mjs', [["{ href: undefined, [Symbol.toPrimitive]: () => NaN }", "{ href: undefined }"]], ['unit-fileIO']], //路徑未自帶轉為數值之方法
    ['DF36', 'src/cli/eval.mjs', [["dir: ownPathOf(dir), fp:", "dir, fp:"]], ['unit-fileIO']], //只有紀錄檔之路徑自帶, 資料夾仍為字串
    //── 資料之缺值(ME 系列; R-EV-63)──
    ['ME01', 'src/eval/ledgerBuild.mjs', [["let dataNum = (v) => (isenum(v) ? Number(v) : NaN)", "let dataNum = (v) => Number(v)"]], ['unit-ledgerMissing']], //缺值以 Number 轉換(null、空字串成為 0)
    ['ME02', 'src/eval/ledgerBuild.mjs', [["                a[ind] = y\n", "                a[ind] = v.param\n"]], ['unit-ledgerMissing']], //因子值直接存入 Float64Array
    ['ME03', 'src/eval/ledgerBuild.mjs', [["&& r.time < endTime).map(numBarOf)", "&& r.time < endTime)"]], ['unit-ledgerMissing']], //K 線各欄不轉換
    ['ME04', 'src/eval/ledgerBuild.mjs', [["if (Number.isNaN(y) && (c.mis === null || c.mis[i] === 0)) {", "if (Number.isNaN(y)) {"]], ['unit-ledgerMissing']], //值為缺值者當成無此時間點, 整棒略過
    ['ME05', 'src/eval/ledgerBuild.mjs', [["            if (Number.isNaN(c0)) {\n                continue", "            if (false) {\n                continue"]], ['unit-ledgerMissing']], //收盤為缺值之棒仍進場
    ['ME06', 'src/eval/ledgerBuild.mjs', [["        px[i * 5 + 4] = r.Volumn\n", "        px[i * 5 + 4] = Number(r.Volumn) || 0\n"]], ['unit-ledgerMissing']], //成交量之缺值記 0
    ['ME07', 'src/eval/ledgerBuild.mjs', [["            h.update(`|missing|${kind}|${JSON.stringify(x.name)}|`)\n            h.update(x.at)\n", ""]], ['unit-ledgerMissing']], //缺值不入帳本鍵
    ['ME08', 'src/eval/ledgerBuild.mjs', [["missAt[i][ind] = 0 //", "void 0 //"]], ['unit-ledgerMissing']], //重複給值者之缺值標記不清除
    ['ME09', 'src/eval/ledgerBuild.mjs', [["    if (missBar.length + missFac.length > 0) {\n", "    if (false) {\n"]], ['unit-ledgerMissing']], //有缺值而不提示
    ['ME10', 'src/eval/ledgerBuild.mjs', [["dataNum(r.Volumn) + 0,", "dataNum(r.Volumn),"]], ['unit-ledgerMissing']], //-0 之成交量存為 -0
    ['ME11', 'src/profile/profileBuild.mjs', [["let g = numBarOf(r)", "let g = { Open: Number(r.Open), High: Number(r.High), Low: Number(r.Low), Close: Number(r.Close), Volumn: Number(r.Volumn) || 0 }"]], ['unit-profileBuild']], //側寫核對 K 線檔之口徑與建帳本不同
    ['ME12', 'src/eval/ledgerBuild.mjs', [["            h.update(x.at)\n", "            h.update(String(x.n))\n"]], ['unit-ledgerMissing']], //帳本鍵只計缺值之個數, 不計位置
    ['ME13', 'src/eval/ledgerBuild.mjs', [["h.update(`|missing|${kind}|${JSON.stringify(x.name)}|`)", "h.update('|missing|')"]], ['unit-ledgerMissing']], //帳本鍵不計是哪一欄、哪一個因子
    ['ME14', 'src/eval/ledgerBuild.mjs', [["for (let [kind, list] of [['bar', missBar], ['factor', missFac]]) {", "for (let [kind, list] of [['bar', missBar]]) {"]], ['unit-ledgerMissing']], //因子之缺值不入帳本鍵
    ['ME15', 'src/eval/ledgerBuild.mjs', [["for (let [kind, list] of [['bar', missBar], ['factor', missFac]]) {", "for (let [kind, list] of [['factor', missFac]]) {"]], ['unit-ledgerMissing']], //K 線之缺值不入帳本鍵
    ['ME16', 'src/eval/ledgerBuild.mjs', [["x.at.reduce((a, v) => a + v, 0) })).filter((x) => x.n > 0)", "x.at.reduce((a, v) => a + v, 0) }))"]], ['unit-ledgerMissing']], //沒有缺值之帳本其鍵亦改變
    ['ME17', 'src/eval/unitNotional.mjs', [["        if (Number.isNaN(p)) {\n            w[i] = NaN\n            continue\n        }\n", ""]], ['unit-ledgerMissing']], //給 unit 而收盤為缺值之棒仍拋錯
    ['ME18', 'src/eval/ledgerBuild.mjs', [["    let vs = uN.filter((v) => !Number.isNaN(v))\n", "    let vs = uN\n"]], ['unit-ledgerMissing']], //名義之最小與最大不略過 NaN
    ['ME19', 'src/eval/unit.mjs', [["(v > 0 && v < Infinity) || (Number.isNaN(v) && Boolean(px) && Number.isNaN(px[i * 5 + 3]))", "v > 0 && v < Infinity"]], ['unit-ledgerMissing']], //讀取端不收收盤缺值之棒之 NaN
    ['ME20', 'src/eval/unit.mjs', [["(Number.isNaN(v) && Boolean(px) && Number.isNaN(px[i * 5 + 3]))", "Number.isNaN(v)"]], ['unit-ledgerMissing']], //收盤有值之棒之 NaN 亦收
    ['ME21', 'src/eval/ledgerBuild.mjs', [["th: setNumOf(rc, 'th', 0, 'a finite number')", "th: typeof rc.read('th') === 'number' ? rc.read('th') : 0"]], ['unit-ledgerMissing']], //門檻之數字字串與無效者皆當成 0
    ['ME22', 'src/eval/ledgerBuild.mjs', [["let setNumOf = (rd, key, def, desc, opt) => Number(", "let setNumOf = (rd, key, def, desc, opt) => Number(rd.read(key) === null ? NaN : "]], ['unit-ledgerMissing']], //門檻或費率為 null 者拋錯
    ['ME23', 'src/eval/ledgerBuild.mjs', [["let fee = setNumOf(st, 'rFee', FEE_DEF, 'a non-negative number', { min: 0 })", "let fee = typeof st.read('rFee') === 'number' ? st.read('rFee') : 0.0005"]], ['unit-ledgerMissing']], //費率給了數字字串或無效者皆取預設
    ['ME24', 'src/eval/ledgerBuild.mjs', [["'a non-negative number', { min: 0 })", "'a non-negative number')"]], ['unit-ledgerMissing']], //費率收負數
    ['ME25', 'src/eval/ledgerBuild.mjs', [["if (fee !== FEE_DEF) {", "if (false) {"]], ['unit-ledgerMissing']], //不是預設之費率不入帳本鍵
    ['ME26', 'src/eval/ledgerBuild.mjs', [["if (fee !== FEE_DEF) {", "if (typeof st.rFee === 'string' && fee !== FEE_DEF) {"]], ['unit-ledgerMissing']], //以數值給之非預設費率不入帳本鍵
    ['ME27', 'src/eval/ledgerBuild.mjs', [["let rtp = setNumOf(st, 'rTakeProfit', LINE_NONE, 'a positive number', { gt: 0 })", "let rtp = st.read('rTakeProfit')"]], ['unit-ledgerMissing']], //止盈不轉為數值(字串相加)
    ['ME28', 'src/eval/ledgerBuild.mjs', [["let rsl = setNumOf(st, 'rStopLoss', LINE_NONE, 'a positive number', { gt: 0 })", "let rsl = st.read('rStopLoss')"]], ['unit-ledgerMissing']], //止損不轉為數值(字串相加)
    ['ME29', 'src/eval/ledgerBuild.mjs', [["setNumOf(st, 'rTakeProfit', LINE_NONE,", "setNumOf(st, 'rTakeProfit', 0,"]], ['unit-ledgerMissing']], //未給止盈者當成 0(一進場即觸及)
    ['ME30', 'src/eval/ledgerBuild.mjs', [["setNumOf(st, 'rStopLoss', LINE_NONE,", "setNumOf(st, 'rStopLoss', 0,"]], ['unit-ledgerMissing']], //未給止損者當成 0
    ['ME31', 'src/eval/ledgerBuild.mjs', [["'a positive number', { gt: 0 })", "'a positive number', { min: 0 })", true]], ['unit-ledgerMissing']], //止盈、止損收 0
    ['ME32', 'src/eval/ledgerBuild.mjs', [["let bLineNum = typeof st.read('rTakeProfit') === 'number' && typeof st.read('rStopLoss') === 'number'", "let bLineNum = true"]], ['unit-ledgerMissing']], //不是以數值給之止盈止損不入帳本鍵
    ['ME33', 'src/eval/ledgerBuild.mjs', [["let bLineNum = typeof st.read('rTakeProfit') === 'number' && typeof st.read('rStopLoss') === 'number'", "let bLineNum = false"]], ['unit-ledgerMissing']], //以數值給者之帳本鍵亦改變
    //── 寫入 Markdown 之外來文字(MT 系列; R-REC-56)──
    ['MT01', 'src/domain/texts.mjs', [["${strOneline(String(t.claim))}", "${t.claim}"]], ['unit-mdOutput']], //待驗之主張直接放入
    ['MT02', 'src/domain/texts.mjs', [["${strOneline(String(t.direction.rationale))}", "${t.direction.rationale}"]], ['unit-mdOutput']], //依據直接放入
    ['MT03', 'src/domain/texts.mjs', [["${strOneline(String(t.direction.expect))}", "${t.direction.expect}"]], ['unit-mdOutput']], //預期直接放入
    ['MT04', 'src/domain/texts.mjs', [["            L.push(mdQuote(t.addBrief))\n", "            for (let l of t.addBrief.split(/\\r?\\n/)) {\n                L.push(`> ${l}`)\n            }\n"]], ['unit-mdOutput']], //加派說明逐行加 > (原寫法)
    ['MT05', 'src/domain/texts.mjs', [["L.push(mdQuote(c.rework))", "L.push(c.rework)"]], ['unit-mdOutput']], //重做要求直接放入
    ['MT06', 'src/domain/texts.mjs', [["            L.push(mdQuote(req.why.trim()))\n", "            for (let l of req.why.trim().split(/\\r?\\n/)) {\n                L.push(`> ${l}`)\n            }\n"]], ['unit-mdOutput']], //主控之要求逐行加 > (原寫法)
    ['MT07', 'src/domain/texts.mjs', [["import mdTable from 'wsemi/src/mdTable.mjs'\n", "import mdTable from 'wsemi/src/mdTable.mjs'\nlet rawTable = (hs, rs) => [`| ${hs.join(' | ')} |`, `|${hs.map(() => '---').join('|')}|`, ...rs.map((r) => `| ${r.join(' | ')} |`)].join('\\n')\n"], ["L.push(mdTable(", "L.push(rawTable("]], ['unit-mdOutput']], //做夢任務書之節點表直接以豎線相接
    ['MT08', 'src/domain/texts.mjs', [["strOneline(armProposalLine(p), 200)", "armProposalLine(p).slice(0, 200)"]], ['unit-mdOutput']], //截短不標示
    ['MT09', 'src/domain/texts.mjs', [["${strOneline(String(s.file))}(", "${s.file}("]], ['unit-mdOutput']], //自報之檔名直接放入
    ['MT10', 'src/domain/texts.mjs', [["${strOneline(String(s.what), 80)}", "${String(s.what).slice(0, 80)}"]], ['unit-mdOutput']], //自報之用途只截長
    ['MT11', 'src/domain/texts.mjs', [["for (let r of t.refs || []) {\n            L.push(`- \\`${strOneline(String(r.path))}\\`:${strOneline(String(r.why))}`)", "for (let r of t.refs || []) {\n            L.push(`- \\`${strOneline(String(r.path))}\\`:${r.why}`)"]], ['unit-mdOutput']], //節點任務書之參考之說明直接放入
    ['MT12', 'src/arsi/records.mjs', [["let armProposalLine = (x) => strOneline(", "let armProposalLine = (x) => String("]], ['unit-mdOutput']], //提案之單行文字含換行
    ['MT13', 'src/arsi/records.mjs', [["`- ${strOneline(String(x))}`", "`- ${x}`"]], ['unit-mdOutput']], //一般清單直接放入
    ['MT14', 'src/arsi/records.mjs', [["out.push(mdQuote(d.task && d.task.goal) || '—')", "out.push(d.task && d.task.goal ? d.task.goal : '—')"]], ['unit-mdOutput']], //任務目標直接放入
    ['MT15', 'src/arsi/records.mjs', [["line(`任務類型: ", "out.push(`任務類型: "]], ['unit-mdOutput']], //主張直接放入
    ['MT16', 'src/arsi/records.mjs', [["        out.push('**重做要求(來自做夢審計)**:')\n        out.push('')\n        out.push(mdQuote(d.task.rework))\n", "        out.push(`**重做要求(來自做夢審計)**: ${d.task.rework}`)\n"]], ['unit-mdOutput']], //重做要求直接放入
    ['MT17', 'src/arsi/records.mjs', [["import mdTable from 'wsemi/src/mdTable.mjs'\n", "import mdTable from 'wsemi/src/mdTable.mjs'\nlet rawTable = (hs, rs) => [`| ${hs.join(' | ')} |`, `|${hs.map(() => '---').join('|')}|`, ...rs.map((r) => `| ${r.join(' | ')} |`)].join('\\n')\n"], ["out.push(mdTable(['項',", "out.push(rawTable(['項',"]], ['unit-plainObj']], //績效表直接以豎線相接
    ['MT18', 'src/arsi/records.mjs', [["    return String(x)\n", "    return String(x).replace(/\\|/g, '/')\n"]], ['unit-plainObj']], //績效表之豎線換成斜線
    ['MT19', 'src/arsi/records.mjs', [["${strOneline(String(x.what))} →", "${x.what} →"]], ['unit-mdOutput']], //實驗之作法直接放入
    ['MT20', 'src/arsi/records.mjs', [["→ ${strOneline(String(x.outcome))}", "→ ${x.outcome}"]], ['unit-mdOutput']], //實驗之結果直接放入
    ['MT21', 'src/arsi/records.mjs', [["import mdTable from 'wsemi/src/mdTable.mjs'\n", "import mdTable from 'wsemi/src/mdTable.mjs'\nlet rawTable = (hs, rs) => [`| ${hs.join(' | ')} |`, `|${hs.map(() => '---').join('|')}|`, ...rs.map((r) => `| ${r.join(' | ')} |`)].join('\\n')\n"], ["out.push(mdTable(['節點',", "out.push(rawTable(['節點',"]], ['unit-mdOutput']], //審計表直接以豎線相接
    ['MT22', 'src/arsi/records.mjs', [["out.push(mdQuote(d.synthesis && d.synthesis.summary) || '—')", "out.push(d.synthesis ? d.synthesis.summary : '—')"]], ['unit-mdOutput']], //綜合摘要直接放入
    ['MT23', 'src/arsi/records.mjs', [["out.push(mdCodeBlock(JSON.stringify(d.harness, null, 1), { lang: 'json' }))", "out.push(`\\`\\`\\`json\\n${JSON.stringify(d.harness, null, 1)}\\n\\`\\`\\``)"]], ['unit-mdOutput']], //圍欄固定為三個反引號
    ['MT24', 'src/domain/domain.mjs', [["strOneline(String(h.pickMeta.desc), 160)", "String(h.pickMeta.desc).replace(/\\|/g, '/').replace(/\\s+/g, ' ').slice(0, 160)"]], ['unit-mdOutput']], //看板之自述以斜線取代豎線、截短不標示
    ['MT25', 'src/domain/domain.mjs', [["strOneline(String(h.pickMeta.desc), 90)", "String(h.pickMeta.desc).replace(/\\|/g, '/').replace(/\\s+/g, ' ').slice(0, 90)"]], ['unit-mdOutput']], //搜尋地圖之自述同上
    ['MT26', 'src/domain/domain.mjs', [["import mdTable from 'wsemi/src/mdTable.mjs'\n", "import mdTable from 'wsemi/src/mdTable.mjs'\nlet rawTable = (hs, rs) => [`| ${hs.join(' | ')} |`, `|${hs.map(() => '---').join('|')}|`, ...rs.map((r) => `| ${r.join(' | ')} |`)].join('\\n')\n"], ["L.push(mdTable(heads,", "L.push(rawTable(heads,"]], ['unit-mdOutput']], //看板之節點一覽直接以豎線相接
    ['MT27', 'src/domain/domain.mjs', [["import mdTable from 'wsemi/src/mdTable.mjs'\n", "import mdTable from 'wsemi/src/mdTable.mjs'\nlet rawTable = (hs, rs) => [`| ${hs.join(' | ')} |`, `|${hs.map(() => '---').join('|')}|`, ...rs.map((r) => `| ${r.join(' | ')} |`)].join('\\n')\n"], ["L.push(mdTable(['臂',", "L.push(rawTable(['臂',"]], ['unit-mdOutput']], //看板之各可選臂直接以豎線相接
    ['MT28', 'src/domain/domain.mjs', [["import mdTable from 'wsemi/src/mdTable.mjs'\n", "import mdTable from 'wsemi/src/mdTable.mjs'\nlet rawTable = (hs, rs) => [`| ${hs.join(' | ')} |`, `|${hs.map(() => '---').join('|')}|`, ...rs.map((r) => `| ${r.join(' | ')} |`)].join('\\n')\n"], ["L.push(mdTable(headsRound,", "L.push(rawTable(headsRound,"]], ['unit-mdOutput']], //搜尋地圖之逐輪趨勢直接以豎線相接
    ['MT29', 'src/domain/domain.mjs', [["import mdTable from 'wsemi/src/mdTable.mjs'\n", "import mdTable from 'wsemi/src/mdTable.mjs'\nlet rawTable = (hs, rs) => [`| ${hs.join(' | ')} |`, `|${hs.map(() => '---').join('|')}|`, ...rs.map((r) => `| ${r.join(' | ')} |`)].join('\\n')\n"], ["L.push(mdTable(['層',", "L.push(rawTable(['層',"]], ['unit-mdOutput']], //搜尋地圖之各層之覆蓋直接以豎線相接
    ['MT30', 'src/domain/pickStore.mjs', [["strOneline(String(x.design.desc || x.design.summary || '—'), 110)", "String(x.design.desc || x.design.summary || '—').replace(/\\|/g, '/').slice(0, 110)"]], ['unit-mdOutput']], //總表之機制以斜線取代豎線、不處理換行
    ['MT31', 'src/domain/pickStore.mjs', [["import mdTable from 'wsemi/src/mdTable.mjs'\n", "import mdTable from 'wsemi/src/mdTable.mjs'\nlet rawTable = (hs, rs) => [`| ${hs.join(' | ')} |`, `|${hs.map(() => '---').join('|')}|`, ...rs.map((r) => `| ${r.join(' | ')} |`)].join('\\n')\n"], ["L.push(mdTable(cols", "L.push(rawTable(cols"]], ['unit-mdOutput']], //總表直接以豎線相接
    ['MT32', 'src/domain/pickStore.mjs', [["import mdTable from 'wsemi/src/mdTable.mjs'\n", "import mdTable from 'wsemi/src/mdTable.mjs'\nlet rawTable = (hs, rs) => [`| ${hs.join(' | ')} |`, `|${hs.map(() => '---').join('|')}|`, ...rs.map((r) => `| ${r.join(' | ')} |`)].join('\\n')\n"], ["    mdTable(['欄位', '說明'],", "    rawTable(['欄位', '說明'],"]], ['unit-mdOutput']], //說明檔之欄位表直接以豎線相接
    ['MT33', 'src/tools/roundDigest.mjs', [["import mdTable from 'wsemi/src/mdTable.mjs'\n", "import mdTable from 'wsemi/src/mdTable.mjs'\nlet rawTable = (hs, rs) => [`| ${hs.join(' | ')} |`, `|${hs.map(() => '---').join('|')}|`, ...rs.map((r) => `| ${r.join(' | ')} |`)].join('\\n')\n"], ["P(mdTable(heads, tableRows))", "P(rawTable(heads, tableRows))"]], ['unit-mdOutput']], //一頁摘要之節點表直接以豎線相接
    ['MT34', 'src/tools/roundDigest.mjs', [["issues.map((s) => strOneline(s, 60))", "issues.map((s) => s.slice(0, 60))"]], ['unit-mdOutput']], //迴圈檢查只截長
    ['MT35', 'src/domain/verify.mjs', [["let clean = (v, n) => strOneline(String(v), n)", "let clean = (v, n) => String(v).replace(/[|\\r\\n]+/g, ' ').replace(/\\s+/g, ' ').trim().slice(0, n)"]], ['unit-mdOutput']], //擴充診斷之文字以空白取代豎線、截短不標示
    ['MT36', 'src/domain/toolboxRules.mjs', [["mdGetSections(text).find((s) => s.level === 2 && `## ${s.title}`.startsWith(TB_TRIGGER))", "((i) => (i < 0 ? undefined : { text: text.slice(i + TB_TRIGGER.length).split(/\\n(?=#{1,2} )/)[0] }))(text.indexOf(TB_TRIGGER))"]], ['unit-mdOutput']], //以字串找節名(內文提到與程式碼區塊內者亦算)
    ['MT37', 'src/domain/archiveDocs.mjs', [["let parts = mdGetSections(text)", "let parts = ((at) => at.map((a, k) => ({ level: text.startsWith('## ', a) ? 2 : 0, title: text.slice(a).split('\\n')[0].slice(3), start: a, text: text.slice(a, at[k + 1]) })))([...new Set([0, ...[...text.matchAll(/^## /gm)].map((m) => m.index)])])"]], ['unit-mdOutput']], //程式碼區塊內之 ## 亦切節
    ['MT38', 'src/domain/archiveDocs.mjs', [["            secs[secs.length - 1].text += s.text\n", "            void 0\n"]], ['unit-mdOutput']], //檔中間之一級標題一段遺失
    ['MT39', 'src/tools/briefPreview.mjs', [["mdGetSections(s, { level: 3 }).map((x) => `${x.title.slice(0, 14)} ${Buffer.byteLength(x.text, 'utf8')}`)", "s.split(/\\n(?=##+ )/).map((p) => `${p.split('\\n')[0].replace(/^#+\\s*/, '').slice(0, 14)} ${Buffer.byteLength(p, 'utf8')}`)"]], ['unit-mdOutput']], //以行首之 # 切節
    ['MT40', 'src/arsi/records.mjs', [["line(`# 節點文件 ", "out.push(`# 節點文件 "]], ['unit-mdOutput']], //節點文件之標題列不併行
    ['MT41', 'src/arsi/records.mjs', [["line(`- 臂: ", "out.push(`- 臂: "]], ['unit-mdOutput']], //節點之臂一列不併行
    ['MT42', 'src/arsi/records.mjs', [["line(`- agent: ", "out.push(`- agent: "]], ['unit-mdOutput']], //節點之 agent 一列不併行
    ['MT43', 'src/arsi/records.mjs', [["out.push(mdCodeBlock(String(d.agent.error)))", "out.push(String(d.agent.error))"]], ['unit-mdOutput']], //agent 之錯誤直接放入
    ['MT44', 'src/arsi/records.mjs', [["line(`參考: ", "out.push(`參考: "]], ['unit-mdOutput']], //參考一列不併行
    ['MT45', 'src/arsi/records.mjs', [["out.push(proseOf('- 目標: ', d.plan ? d.plan.target : '—'))", "out.push(`- 目標: ${d.plan ? d.plan.target : '—'}`)"]], ['unit-mdOutput']], //規劃之目標直接放入
    ['MT46', 'src/arsi/records.mjs', [["out.push(proseOf('- 說明: ', d.code.notes))", "out.push(`- 說明: ${d.code.notes}`)"]], ['unit-mdOutput']], //程式之說明直接放入
    ['MT47', 'src/arsi/records.mjs', [["line(`- 自報可共用之輔助", "out.push(`- 自報可共用之輔助"]], ['unit-mdOutput']], //自報之輔助一列不併行
    ['MT48', 'src/arsi/records.mjs', [["line(`- 迴圈判讀: ", "out.push(`- 迴圈判讀: "]], ['unit-mdOutput']], //迴圈判讀一列不併行
    ['MT49', 'src/arsi/records.mjs', [["line(`- ${s}`", "out.push(`- ${s}`"]], ['unit-mdOutput']], //迴圈之補充說明不併行
    ['MT50', 'src/arsi/records.mjs', [["line(`- **獨立驗證", "out.push(`- **獨立驗證"]], ['unit-mdOutput']], //獨立驗證一列不併行
    ['MT51', 'src/arsi/records.mjs', [["line(`- 迴圈檢查: ", "out.push(`- 迴圈檢查: "]], ['unit-mdOutput']], //迴圈檢查一列不併行
    ['MT52', 'src/arsi/records.mjs', [["out.push(proseOf('- 摘要: ', d.conclusion ? d.conclusion.summary : '—'))", "out.push(`- 摘要: ${d.conclusion ? d.conclusion.summary : '—'}`)"]], ['unit-mdOutput']], //結論之摘要直接放入
    ['MT53', 'src/arsi/records.mjs', [["line(`- 側別曝險之放行", "out.push(`- 側別曝險之放行"]], ['unit-mdOutput']], //放行之理由不併行
    ['MT54', 'src/arsi/records.mjs', [["line(`- 主控之要求", "out.push(`- 主控之要求"]], ['unit-mdOutput']], //主控之要求一列不併行
    ['MT55', 'src/arsi/records.mjs', [["out.push(proseOf(`- (${dayTWOfStored(a.at || '')})`, a.text))", "out.push(`- (${dayTWOfStored(a.at || '')})${a.text}`)"]], ['unit-mdOutput']], //迴圈註記直接放入
    ['MT56', 'src/arsi/records.mjs', [["line(`### ${a.nodeId}", "out.push(`### ${a.nodeId}"]], ['unit-mdOutput']], //審計之小節標題不併行
    ['MT57', 'src/arsi/records.mjs', [["line(`> **白話摘要", "out.push(`> **白話摘要"]], ['unit-mdOutput']], //白話摘要不併行
    ['MT58', 'src/arsi/records.mjs', [["line(`- 搜尋之集中度", "out.push(`- 搜尋之集中度"]], ['unit-mdOutput']], //集中度之理由不併行
    ['MT59', 'src/arsi/records.mjs', [["    return q.includes('\\n') ?", "    return false ?"]], ['unit-mdOutput']], //散文欄之多行一律併為一行(失去分段)
    ['MT60', 'src/arsi/records.mjs', [["${strOneline(label)}\\n${q.split('\\n').map((l) => `  ${l}`).join('\\n')}", "${strOneline(label)}\\n${v}"]], ['unit-mdOutput']], //散文欄之多行直接放入
    ['MT61', 'src/arsi/records.mjs', [["line(`迴圈之機械檢查:", "out.push(`迴圈之機械檢查:"]], ['unit-mdOutput']], //共用工具區之檢查一列不併行
    ['MT62', 'src/domain/texts.mjs', [["(${strOneline(String(a.layerName))})${strOneline(String(a.title))}:", "(${a.layerName})${a.title}:"]], ['unit-mdOutput']], //任務書之臂之層名與名稱直接放入
    ['MT63', 'src/domain/texts.mjs', [["${desc ? `\\n${desc.split('\\n').map((l) => `  ${l}`).join('\\n')}` : ''}", "${a.desc || ''}"]], ['unit-mdOutput']], //任務書之臂之機制說明直接放入
    ['MT64', 'src/domain/domain.mjs', [[".map((f) => ({ ...f, name: strOneline(String(f.name), 160) }))", ""]], ['unit-mdOutput']], //搜尋地圖之家族名直接放入
    ['MT65', 'src/domain/domain.mjs', [["name: strOneline(String(f.name), 160)", "name: strOneline(String(f.name))"]], ['unit-mdOutput']], //搜尋地圖之家族名不限長
    ['MT66', 'src/tools/roundDigest.mjs', [["P(mdQuote(plain))", "P(plain)"]], ['unit-mdOutput']], //一頁摘要之白話摘要直接放入
    ['MT67', 'src/tools/roundDigest.mjs', [["let PL = (s) => P(strOneline(s))", "let PL = (s) => P(s)"]], ['unit-mdOutput']], //一頁摘要之各列不併行
    ['MT68', 'src/tools/roundDigest.mjs', [["let cut = (x, n) => strOneline(String(x || ''), n)", "let cut = (x, n) => strOneline(String(x || ''))"]], ['unit-mdOutput']], //一頁摘要之各項不限長
    ['MT69', 'src/tools/roundDigest.mjs', [["PL(`# ${rn} 摘要", "P(`# ${rn} 摘要"]], ['unit-mdOutput']], //一頁摘要之標題列不併行
    ['MT70', 'src/domain/archiveDocs.mjs', [["...idx.slice(1).flatMap((s) => s.lines), ", ""]], ['unit-archiveDocs']], //多個索引節只留第一個(其餘之內容不見)
    ['MT71', 'src/domain/texts.mjs', [["for (let r of t.refs || []) {\n            L.push(`- \\`${strOneline(String(r.path))}\\`:${strOneline(String(r.why))}`)", "for (let r of t.refs || []) {\n            L.push(`- \\`${r.path}\\`:${strOneline(String(r.why))}`)"]], ['unit-mdOutput']], //節點任務書之參考之路徑直接放入
    ['MT72', 'src/domain/texts.mjs', [["for (let r of x.refs || []) {\n            L.push(`- \\`${strOneline(String(r.path))}\\`:${strOneline(String(r.why))}`)", "for (let r of x.refs || []) {\n            L.push(`- \\`${strOneline(String(r.path))}\\`:${r.why}`)"]], ['unit-mdOutput']], //做夢任務書之參考之說明直接放入
    ['MT73', 'src/domain/texts.mjs', [["for (let r of x.refs || []) {\n            L.push(`- \\`${strOneline(String(r.path))}\\`:${strOneline(String(r.why))}`)", "for (let r of x.refs || []) {\n            L.push(`- \\`${r.path}\\`:${strOneline(String(r.why))}`)"]], ['unit-mdOutput']], //做夢任務書之參考之路徑直接放入
    ['MT74', 'src/domain/texts.mjs', [["t.base.inactiveArms.map((a) => strOneline(String(a))).join('、')", "t.base.inactiveArms.join('、')"]], ['unit-mdOutput']], //起點之未作用臂 id 直接放入
    ['MT75', 'src/domain/texts.mjs', [["f.arms.map((a) => strOneline(String(a))).join('+')", "f.arms.join('+')"]], ['unit-mdOutput']], //未交付節點之臂 id 直接放入
    ['MT76', 'src/domain/texts.mjs', [["${strOneline(String(f.error))}", "${f.error}"]], ['unit-mdOutput']], //未交付節點之錯誤直接放入
    //── 組成對照之時間誤差(規則 R-EV-64) ──
    ['TV01', 'src/eval/timeStat.mjs', [["let TIME_BLOCKS = [7, 14, 28]", "let TIME_BLOCKS = [7]"]], ['unit-timeStat']], //只用 7 日塊
    ['TV02', 'src/eval/timeStat.mjs', [["let TIME_MIN_WEEKS = 8", "let TIME_MIN_WEEKS = 7"]], ['unit-timeStat']], //週數之下限放寬
    ['TV03', 'src/eval/timeStat.mjs', [["nWeeks < TIME_MIN_WEEKS || nActive < TIME_MIN_WEEKS || !fin", "nWeeks < TIME_MIN_WEEKS || !fin"]], ['unit-timeStat']], //不看有單之週數
    ['TV04', 'src/eval/timeStat.mjs', [["    let r = O / N\n", "    let r = 1\n"]], ['unit-timeStat']], //不按單數調整
    ['TV05', 'src/eval/timeStat.mjs', [["a.x.map((u, i) => u + b.x[i])", "a.x.map((u) => u)"]], ['unit-timeStat']], //合計只計做多
    ['TV06', 'src/eval/timeStat.mjs', [["kind: O > 0 ? 'noNull' : 'none'", "kind: 'none'"]], ['unit-timeStat']], //成品有單而隨機組無單者當成無單
    ['TV07', 'src/eval/timeStat.mjs', [["(Math.abs(u) > ZERO_REL * a.scale ? u : 0)", "u"]], ['unit-timeStat']], //捨入殘差不歸 0
    ['TV08', 'src/eval/timeStat.mjs', [["let ok = (se) => se > ZERO_REL * a.scale", "let ok = (se) => se > 0"]], ['unit-timeStat']], //標準誤只與 0 比
    ['TV09', 'src/eval/timeStat.mjs', [["pTime: p6(t.pHigh), block", "pTime: p6(1 - t.pHigh), block"]], ['unit-timeStat']], //p 之方向相反
    ['TV10', 'src/eval/timeStat.mjs', [["nullPnl: colOf(nul, c + 1, nPhase * nD)", "nullPnl: colOf(nul, c + 1, nPhase)"]], ['unit-timeStat']], //隨機組之損益未除以抽數
    ['TV11', 'src/eval/timeStat.mjs', [["block: t.len, df: t.df }", "block: t.len, df: nWeeks - 1 }"]], ['unit-timeStat']], //自由度不依所取之塊長
    ['TV12', 'src/eval/timeStat.mjs', [["if (o[d] > 0) {", "if (o[d] >= 0) {"]], ['unit-timeStat']], //無單之週計為有單
    ['TV13', 'src/eval/timeStat.mjs', [["short: statOf(as, activeOf([s.orders], T), nWhole), ver: TIME_STAT_VERSION }", "short: statOf(as, activeOf([s.orders], T), nWhole) }"]], ['unit-evalTime']], //不附統計之版本
    ['TV14', 'src/eval/timeStat.mjs', [["let RATIO_TOL = 0.1", "let RATIO_TOL = 0.3"]], ['unit-timeStat']], //單數比偏離之註明放寬
    ['TV15', 'src/eval/timeStat.mjs', [["let split = ps.some((b) => b.pTime <= pMax) && ps.some((b) => b.pTime > pMax)", "let split = false"]], ['unit-timeStat']], //結論隨塊長改變者不註明
    ['TV16', 'src/eval/timeStat.mjs', [["let fin = Number.isFinite(a.scale)", "let fin = true"]], ['unit-timeStat']], //含非有限數者照算
    ['TV17', 'src/eval/timeStat.mjs', [["(p < 0.0001 ? '<0.0001' : String(Number(p.toFixed(4))))", "String(Number(p.toFixed(4)))"]], ['unit-timeStat']], //極小之 p 顯示為 0
    ['TV18', 'src/eval/timeStat.mjs', [["Math.max(r6(v), 1e-6)", "r6(v)"]], ['unit-timeStat']], //p 四捨五入成 0
    ['TV19', 'src/domain/timeFamily.mjs', [["{ step: FLIP_STEP, count: FLIP_COUNT }", "{ count: FLIP_COUNT }"]], ['unit-timeStat']], //多成品之校正不移動塊界
    ['TV20', 'src/domain/timeFamily.mjs', [["let FLIP_BLOCK = TIME_BLOCKS[TIME_BLOCKS.length - 1]", "let FLIP_BLOCK = TIME_BLOCKS[0]"]], ['unit-timeStat']], //多成品之校正以 7 日為塊
    ['TV21', 'src/domain/timeFamily.mjs', [["let wk = ex === undefined ? seriesOf(a) : ex", "let wk = ex === undefined ? Array.from(a.x) : ex"]], ['unit-timeStat']], //多成品之校正不把捨入殘差歸 0(未給 byWeek.excess 者)
    ['TV22', 'src/domain/timeFamily.mjs', [["if (w.from !== first.from || w.days !== first.days) {", "if (false) {"]], ['unit-timeStat']], //評估期間不同者照算
    ['TV23', 'src/domain/timeFamily.mjs', [["x: zero ? null : x }", "x }"]], ['unit-timeStat']], //超額全為 0 之成品照樣參與
    ['TV24', 'src/eval/evalCore.mjs', [["b0 = Math.min(b0, r.bars[0])", "b0 = r.bars[0]"]], ['unit-evalTime']], //時間軸之起點取最後一個相位
    ['TV25', 'src/eval/evalCore.mjs', [["nDays: Math.ceil((b1 - b0) / bpd)", "nDays: Math.floor((b1 - b0) / bpd)"]], ['unit-evalTime']], //末日之半日捨去
    ['TV26', 'src/eval/evalCore.mjs', [["let o = daySlot[L.ent[j]] + (L.mode[cs[i]] > 0 ? 0 : 2)", "let o = daySlot[x >= 0 ? x : L.ent[j]] + (L.mode[cs[i]] > 0 ? 0 : 2)"]], ['unit-evalTime']], //依出場日歸屬(全收)
    ['TV27', 'src/eval/evalCore.mjs', [["let o = daySlot[L.ent[j]] + (L.mode[cs[i]] > 0 ? 0 : 2)", "let o = daySlot[L.ent[j]] + (L.mode[cs[i]] > 0 ? 2 : 0)"]], ['unit-evalTime']], //兩側對調(全收)
    ['TV28', 'src/eval/evalCore.mjs', [["let o = daySlot[t] + (md > 0 ? 0 : 2)", "let o = daySlot[x >= 0 ? x : t] + (md > 0 ? 0 : 2)"]], ['unit-evalTime']], //依出場日歸屬(執行規則)
    ['TV29', 'src/eval/evalCore.mjs', [["let o = daySlot[t] + (md > 0 ? 0 : 2)", "let o = daySlot[t] + (md > 0 ? 2 : 0)"]], ['unit-evalTime']], //兩側對調(執行規則)
    ['TV30', 'src/eval/evalCore.mjs', [["let o = daySlot[L.ent[j]] + (L.mode[cs[i]] > 0 ? 0 : 2)\n                    dayAcc[o]++\n                    if (x >= 0) {\n                        dayAcc[o + 1] += UN ? L.pnl[j] * wN : L.pnl[j]", "let o = daySlot[L.ent[j]] + (L.mode[cs[i]] > 0 ? 0 : 2)\n                    dayAcc[o]++\n                    if (x >= 0) {\n                        dayAcc[o + 1] += L.pnl[j]"]], ['unit-evalTime']], //基礎單位者未乘名義(全收)
    ['TV31', 'src/eval/evalCore.mjs', [["let o = daySlot[t] + (md > 0 ? 0 : 2)\n                    dayAcc[o]++\n                    if (x >= 0) {\n                        dayAcc[o + 1] += UN ? L.pnl[j] * wN : L.pnl[j]", "let o = daySlot[t] + (md > 0 ? 0 : 2)\n                    dayAcc[o]++\n                    if (x >= 0) {\n                        dayAcc[o + 1] += L.pnl[j]"]], ['unit-evalTime']], //基礎單位者未乘名義(執行規則)
    ['TV32', 'src/eval/evalCore.mjs', [["time: sideTimeOf(obsDay.acc, vGeo.day, runs.length, dayAx.nWhole).time }", "time: sideTimeOf(obsDay.acc, nullSideActOf(runs, accept, nullDraws, seed + 2750159, half, 0, dayAx).day, runs.length, dayAx.nWhole).time }"]], ['unit-evalTime']], //幾何對照之時間誤差取自組成對照之各抽
    ['TV33', 'src/eval/evalCore.mjs', [["obDay = withTime ? dayBufOf(dayAx) : null", "void 0"]], ['unit-evalTime']], //部分替換者之成品值累加於正本之逐日值
    ['TV34', 'src/eval/evalCore.mjs', [["let withDay = false\n", "let withDay = true\n"]], ['unit-evalTime']], //simulate 恆附逐日值
    ['TV35', 'src/eval/evalCore.mjs', [["let withTime = oTime === true", "let withTime = true"]], ['unit-evalTime']], //replaceNull 恆附時間誤差
    ['TV36', 'src/eval/evalCore.mjs', [["timeStat: ObjectFreeze(apiFn(timeStat)),", "timeStat: ObjectFreeze(timeStat),"]], ['unit-evalTime']], //各診斷共用同一個函數物件
    ['TV37', 'src/eval/evalCore.mjs', [["pnl: listOf(readOpt(f, 'pnl')) }\n                guardExt('ext')\n", "pnl: listOf(readOpt(f, 'pnl')) }\n"]], ['unit-evalTime']], //未先比對內建物件
    ['TV38', 'src/eval/evalCore.mjs', [["if (!(isCnt ? x >= 0 : NumberIsFinite(x))) {", "if (!NumberIsFinite(x)) {"]], ['unit-evalTime']], //收負之單數
    ['TV39', 'src/eval/score.mjs', [["return p !== null && p <= pMax", "return p === null || p <= pMax"]], ['unit-evalTime']], //無其值者視為通過
    ['TV40', 'src/eval/score.mjs', [["let timeOn = sc.ladder1.timeP !== undefined", "let timeOn = false"]], ['unit-evalTime']], //階梯 1 不看 timeP
    ['TV41', 'src/eval/score.mjs', [["return l.timeP === undefined ? l.nullP : l.timeP", "return l.nullP"]], ['unit-evalTime']], //標示之門檻不取 timeP
    ['TV42', 'src/eval/score.mjs', [["p === null ? '無時間誤差之值' :", "p === null ? '' :"]], ['unit-evalTime']], //無其值者不標
    ['TV43', 'src/eval/cfgNum.mjs', [["timeP: [null, 'prob']", "timeP: [0.05, 'prob']"]], ['unit-evalTime']], //未給 timeP 者亦使用
    ['TV44', 'src/domain/domain.mjs', [[" && timePassOf(m && m.nullSideAct, timeP) &&", " &&"]], ['unit-evalTime']], //「有內容」之內建版不看 timeP
    ['TV45', 'src/domain/domain.mjs', [[" && (s.recent === null || timePassOf(s.recent, timeP))", ""]], ['unit-evalTime']], //「有內容」之近期版不看 timeP
    ['TV46', 'src/domain/domain.mjs', [["recent.excess > 0 && recent.p <= pMax : null", "recent.excess > 0 && recent.p <= pMax && timePOf(recent) !== null : null"]], ['unit-evalTime']], //近期版缺時間誤差者標為活躍度定義不一致
    ['TV47', 'src/domain/domain.mjs', [["(rp === null ? '近期版未算時間誤差,須補算' : `近期版之時間誤差未過(${pTextOf(rp)})`)", "`近期版之時間誤差未過(${pTextOf(rp)})`"]], ['unit-evalTime']], //近期版缺值者不註明須補算
    ['TV48', 'src/domain/domain.mjs', [["let r = timeP === undefined ? null : recentSideOf(m)", "let r = recentSideOf(m)"]], ['unit-evalTime']], //未給 timeP 者亦標近期版
    ['TV49', 'src/domain/domain.mjs', [["timeP: timePOf(n.raw.metrics.nullSideAct)", "timeP: null"]], ['unit-evalTime']], //做夢任務書不列時間誤差之 p
    ['TV50', 'src/domain/verify.mjs', [["raw: { metrics: withoutWeek(out.metrics),", "raw: { metrics: out.metrics,"]], ['unit-fillTime']], //逐週值存入樹與節點文件
    ['TV51', 'src/domain/verify.mjs', [["        out.push(timeNoteOf(m.nullSideAct.time, timeMax))\n", ""]], ['unit-evalTime']], //節點文件不列時間誤差
    ['TV52', 'src/tools/initProject.mjs', [[",且組成對照之時間誤差之 \\`pTime\\` ≤ ${v.sc.timeP}", ",且組成對照之時間誤差之 \\`p ≤ ${v.sc.timeP}\\`"]], ['unit-evalTime']], //合約插入之文字含階梯之錨點之字樣
    ['TV53', 'src/domain/texts.mjs', [["let timeShort = sc.ladder1.timeP === undefined ? '' :", "let timeShort = true ? '' :"]], ['unit-evalTime']], //節點任務書不寫 timeP 之條件
    ['TV54', 'src/domain/pickStore.mjs', [["pTime: num(timePOf(ns), 6)", "pTime: null"]], ['unit-pickStoreExt', 'unit-pickStoreCross', 'unit-pickStore', 'unit-evalTime']], //共同儲存區不帶時間誤差之 p
    ['TV55', 'src/domain/fillPlan.mjs', [["typeof n.time === 'boolean' && (fz || foT || !n.time)", "typeof n.time === 'boolean' && (foT || !n.time)"]], ['unit-fillTime']], //--force 不重算時間誤差
    ['TV56', 'src/domain/fillPlan.mjs', [["let needT = needT0 && nd === null", "let needT = needT0"]], ['unit-fillTime']], //縮減抽數者亦補入
    ['TV57', 'src/domain/fillPlan.mjs', [["if (!needM0 && !needT0) {", "if (!needM0) {"]], ['unit-fillTime']], //只待補時間誤差者計為現行
    ['TV58', 'src/domain/fillPlan.mjs', [["let tBad = res.filter((x) => x.time === 'failed').length", "let tBad = 0"]], ['unit-fillTime']], //時間誤差之失敗不列入摘要
    ['TV59', 'src/domain/fillPlan.mjs', [["if (nPf || exParts.length || nMem || nTime) {", "if (nPf || exParts.length || nMem) {"]], ['unit-fillTime']], //只有時間誤差之待補算者不列
    ['TV60', 'src/domain/domain.mjs', [["TIME_SAME.every((k) => Object.is(m0.nullSideAct[k], m1.nullSideAct[k])) ? null", "true ? null"]], ['unit-fillTime']], //組成對照之值不同者亦併入
    ['TV61', 'src/domain/domain.mjs', [[" && m.nullSideAct.time.ver === TIME_STAT_VERSION", ""]], ['unit-fillTime']], //版本較舊之值視為現行
    ['TV62', 'src/domain/domain.mjs', [["...(geoOk && isObjF(m.nullSideGeo) ? {", "...(false ? {"]], ['unit-fillTime']], //幾何對照之時間誤差不補入
    ['TV63', 'src/domain/domain.mjs', [["!String(s).startsWith(TIME_HEAD) && !isMemo(s)", "true"]], ['unit-fillTime']], //補入後留下舊之一列
    ['TV64', 'src/domain/domain.mjs', [["task.ext.length ? task.ext.join(',') : 'none'", "task.ext.length ? task.ext.join(',') : 'all'"]], ['unit-fillTime']], //只補時間誤差者載入診斷
    ['TV65', 'src/cli/rsi.mjs', [["member: !process.argv.includes('--no-member'), time: true }", "member: !process.argv.includes('--no-member') }"]], ['unit-fillTime']], //--mode fill 不補時間誤差
    ['TV66', 'src/cli/eval.mjs', [["    if (m.nullSideAct.time) {\n", "    if (false) {\n"]], ['unit-evalTime']], //評估之畫面不印時間誤差
    ['TV67', 'src/tools/timeFamily.mjs', [["if (!c || !c.byWeek) {", "if (false) {"]], ['unit-timeStat']], //沒有逐週值之檔不先檢
    ['TV68', 'src/domain/verify.mjs', [["notesOf(out.metrics, seedS, train, replays, isHalf, st.score && st.score.sideFlow, timeMaxOf(st.score))", "notesOf(out.metrics, seedS, train, replays, isHalf, st.score && st.score.sideFlow)"]], ['unit-fillTime']], //節點文件之註明不取設定之門檻(迴圈之驗證)
    ['TV69', 'src/domain/domain.mjs', [["timeNoteOf(m1.nullSideAct.time, timeMaxOf(st.score))", "timeNoteOf(m1.nullSideAct.time)"]], ['unit-fillTime']], //同上(補入)
    ['TV70', 'src/domain/domain.mjs', [["isHalfOf(hf.pickMeta), st.score && st.score.sideFlow, timeMaxOf(st.score))", "isHalfOf(hf.pickMeta), st.score && st.score.sideFlow)"]], ['unit-fillTime']], //同上(下單流量之補算)
    ['TV71', 'src/domain/timeFamily.mjs', [["let wk = ex === undefined ? seriesOf(a) : ex", "let wk = seriesOf(a)"]], ['unit-timeStat']], //多成品之校正不取 byWeek.excess(由逐週值自行推算超額與界線)
    ['TV72', 'src/eval/timeStat.mjs', [["            w[Math.floor(d / DAYS_WEEK)] += v[d]\n        }\n        return w\n", "            w[Math.floor(d / DAYS_WEEK)] += v[d]\n        }\n        return w.map(r6)\n"]], ['unit-timeStat']], //逐週值四捨五入至 6 位小數
    ['TV73', 'src/eval/timeStat.mjs', [["seriesOf({ x: weekOf(seriesOf(ab)), scale: ab.scale })", "weekOf(ab.x)"]], ['unit-timeStat']], //逐週之合計超額不先把逐日之捨入殘差歸 0
    ['TV74', 'src/eval/timeStat.mjs', [["let nWeeks = Math.floor(nWhole / DAYS_WEEK)", "let nWeeks = Math.floor(x.length / DAYS_WEEK)"]], ['unit-timeStat']], //完整之週數以進位後之日數計
    ['TV75', 'src/eval/evalCore.mjs', [["nWhole: Math.floor((b1 - b0) / bpd)", "nWhole: Math.ceil((b1 - b0) / bpd)"]], ['unit-evalTime']], //同上(評估器所給之整日數)
    ['TV76', 'src/eval/evalCore.mjs', [["a.pnl.length === dayAx.nDays ? dayAx.nWhole : a.pnl.length)", "a.pnl.length)"]], ['unit-evalTime']], //同上(擴充診斷之 timeStat)
    ['TV77', 'src/eval/evalCore.mjs', [["let dayAx = afterFitOnly ? null : dayAxisOf(runs)", "let dayAx = dayAxisOf(runs)"]], ['unit-evalPostfit']], //求解窗後段亦算時間誤差
    ['TV78', 'src/domain/domain.mjs', [[" && GEO_SAME.every((k) => Object.is(m0.nullSideGeo[k], m1.nullSideGeo[k]))", ""]], ['unit-fillTime']], //幾何對照不核對即補入其時間誤差
    ['TV79', 'src/domain/domain.mjs', [["let GEO_SAME = [...TIME_SAME, 'nTp', 'nSl']", "let GEO_SAME = [...TIME_SAME]"]], ['unit-fillTime']], //幾何對照不核對等分數
    ['TV80', 'src/domain/domain.mjs', [["let geoNote = isObjF(m0.nullSideGeo) && !geoOk ? TIME_GEO_NOTE : null", "let geoNote = null"]], ['unit-fillTime']], //未補幾何對照者不註明
    ['TV81', 'src/domain/domain.mjs', [["                notes[i] = sideActNoteOf(m0)\n", "                void 0\n"]], ['unit-fillTime']], //補入後組成對照一列留下改版前之語句
    ['TV82', 'src/domain/fillPlan.mjs', [["let foT = !!(fo && fo.time === true)", "let foT = false"]], ['unit-fillTime']], //待重試之 force.time 不計畫為強制重算
    ['TV83', 'src/domain/domain.mjs', [["...(v.time === true ? { time: true } : {}), ...(v.member === true ? { member: true } : {}) }\n        return Object", "...(v.member === true ? { member: true } : {}) }\n        return Object"]], ['unit-fillTime']], //待重試之 force 不帶 time
    ['TV84', 'src/domain/domain.mjs', [["cur.time = fo.time === true && x.time === 'failed'", "cur.time = false"]], ['unit-fillTime']], //強制重算時間誤差之失敗不記 force.time
    ['TV85', 'src/domain/domain.mjs', [["member: member === true || cand.some(isMemberForced) ? memberPlanOf(ns2) : null, time: true })", "member: member === true || cand.some(isMemberForced) ? memberPlanOf(ns2) : null })"]], ['unit-fillTime']], //時間誤差之失敗不入待重試
    ['TV86', 'src/domain/domain.mjs', [["let timeDue = (x) => x.time === true && (time === true || !!(forced2[x.nodeId] && forced2[x.nodeId].time))", "let timeDue = (x) => x.time === true"]], ['unit-fillTime']], //輪末之附算(不計畫本項)亦因無時間誤差而留在待重試
    ['TV87', 'src/domain/domain.mjs', [["...(x.time !== undefined || p.time !== undefined ? { time: x.time !== undefined ? x.time : p.time } : {}), ", ""]], ['unit-fillTime']], //同輪兩次執行之結果合併時丟掉時間誤差
    ['TV88', 'src/domain/domain.mjs', [["...((t.forced && t.forced.time) || (p.forced && p.forced.time) ? { time: true } : {}), ", ""]], ['unit-fillTime']], //同輪兩次執行之任務合併時丟掉 forced.time
    ['TV89', 'src/domain/domain.mjs', [["reverify: '須重驗:選集指紋或組成對照之值與正本不同'", "reverify: '須重驗:選集指紋與正本不同'"]], ['unit-fillTime']], //不重試之理由不含組成對照
    ['TV90', 'src/domain/domain.mjs', [["                let geoNote = mergeTime(id, gotTime)\n                if (geoNote) {", "                let geoNote = mergeTime(id, gotTime)\n                if (false) {"]], ['unit-fillTime']], //結果不帶未補幾何對照之註明
    ['ME34', 'src/eval/ledgerBuild.mjs', [["(win[i] === 1 && rtp === LINE_NONE) || (win[i] === 0 && rsl === LINE_NONE) ? -1 : win[i]", "(win[i] === 0 && rsl === LINE_NONE) ? -1 : win[i]"]], ['unit-ledgerMissing']], //不設之止盈採為觸及
    ['ME35', 'src/eval/ledgerBuild.mjs', [["(win[i] === 1 && rtp === LINE_NONE) || (win[i] === 0 && rsl === LINE_NONE) ? -1 : win[i]", "(win[i] === 1 && rtp === LINE_NONE) ? -1 : win[i]"]], ['unit-ledgerMissing']], //不設之止損採為觸及
    ['ME36', 'src/eval/ledgerBuild.mjs', [["if (!Array.isArray(conds) || conds.length === 0) {", "if (conds.length === 0) {"]], ['unit-ledgerMissing']], //未給 conds 者拋非本套件之錯誤
    ['ME37', 'src/cli/build.mjs', [["content of |mode of |conds( of |\\[))/", "content of |conds\\[)/"]], ['unit-barHours']], //策略檔之 mode、conds 不合者不以離開碼 2 結束
    ['MT77', 'src/arsi/records.mjs', [["|| '—'} —— ${f.basis || ''}`)", "|| '—'}`)"]], ['unit-mdOutput']], //做夢文件之家族不印依據
    ['MT78', 'src/domain/archiveDocs.mjs', [["text[s.start - 1] === '\\n')", "/[\\r\\n]/.test(text[s.start - 1]))"]], ['unit-archiveDocs']], //以單獨之 CR 換行者亦切節
    //WR 系列: R-EV-65 之收尾(時間之寫法、延後讀取之帳本欄、各層之未知鍵、計時值之上限)與 R-REC-34、R-REC-51 之待重試
    ['WR01', 'src/eval/barGrid.mjs', [["if (!istime(t)) {", "if (typeof t !== 'string') {"]], ['unit-rangeArgs']], //求解窗與期間之界線: 不存在之日期滾動、帶毫秒者通過
    ['WR02', 'src/eval/barGrid.mjs', [["if (!istime(periodAt(st, seg, end))) {", "if (!Number.isFinite(Date.parse(`${periodAt(st, seg, end)}Z`))) {"]], ['unit-rangeArgs']], //期間之另兩端同上
    ['WR03', 'src/cli/build.mjs', [["st.periods.train && istime(st.periods.train.start)) {", "st.periods.train && Number.isFinite(Date.parse(`${st.periods.train.start}Z`))) {"]], ['unit-ledgerStart']], //帳本起點之提示同上
    ['WR04', 'src/profile/profileBuild.mjs', [["if (!r || !istime(r.time)) {", "if (!r || typeof r.time !== 'string') {"]], ['unit-profileBuild']], //側寫所讀之 K 線檔同上
    ['WR05', 'src/eval/ledger.mjs', [["if (id === null || id !== metaId) {", "if (false) {"]], ['unit-ledgerSeries']], //載入後重建不察覺
    ['WR06', 'src/eval/ledger.mjs', [["if (id === null || id !== metaId) {", "if (id !== metaId) {"]], ['unit-ledgerSeries']], //兩次皆讀不到識別 ⇒ 當成相同
    ['WR07', 'src/eval/ledger.mjs', [["return `${s.ino}|${s.mtimeNs}`", "return `${s.mtimeNs}`"]], ['unit-ledgerSeries']], //識別不含檔案編號
    ['WR08', 'src/eval/ledger.mjs', [["return `${s.ino}|${s.mtimeNs}`", "return `${s.ino}`"]], ['unit-ledgerSeries']], //識別不含修改時刻
    ['WR09', 'src/eval/ledger.mjs', [["        try {\n            return read()\n        }\n        finally {\n            assertSame()\n        }", "        assertSame()\n        return read()"]], ['unit-ledgerSeries']], //只於讀取之前核對
    ['WR10', 'src/eval/ledger.mjs', [["fac = readLazy(() => (fs.existsSync(fpFac) ? readBin(fpFac, Float64ArrayCtor) : null))", "assertIntrinsics('ledger-read')\n                fac = fs.existsSync(fpFac) ? readBin(fpFac, Float64ArrayCtor) : null"]], ['unit-ledgerSeries']], //因子欄不核對
    ['WR11', 'src/eval/ledger.mjs', [["ser = readLazy(() => {", "ser = ((read) => {\n                    assertIntrinsics('ledger-read')\n                    return read()\n                })(() => {"]], ['unit-ledgerSeries']], //序列欄不核對
    ['WR12', 'src/domain/backtestCfg.mjs', [["subOf(b, 'backtest', 'rule', Object.keys(BACKTEST_KEYS.rule))", "sectOf(b.read('rule'), 'backtest.rule', Object.keys(BACKTEST_KEYS.rule))"]], ['unit-settingsKeys']], //rule 之讀取拋錯當成未給
    ['WR13', 'src/domain/backtestCfg.mjs', [["subOf(b, 'backtest', 'grade', Object.keys(BACKTEST_KEYS.grade))", "sectOf(b.read('grade'), 'backtest.grade', Object.keys(BACKTEST_KEYS.grade))"]], ['unit-settingsKeys']], //grade 同上
    ['WR14', 'src/tools/initProject.mjs', [["subOf(pe, 'periods', 'train')", "sectOf(pe.read('train'), 'periods.train')"]], ['unit-settingsKeys']], //合約之訓練期同上
    ['WR15', 'src/tools/initProject.mjs', [["subOf(pe, 'periods', 'backtest')", "sectOf(pe.read('backtest'), 'periods.backtest')"]], ['unit-settingsKeys']], //合約之回測期同上
    ['WR16', 'src/domain/domain.mjs', [["let memberOff = mcfg ? [] : cand.filter(isMemberForced)", "let memberOff = []"]], ['unit-memberCheck']], //設定關閉成員穩健性 ⇒ 待重試移出
    ['WR17', 'src/domain/domain.mjs', [["let memberOff = mcfg ? [] : cand.filter(isMemberForced)", "let memberOff = cand.filter(isMemberForced)"]], ['unit-memberCheck']], //開啟而不再合格者永遠留在待重試
    ['WR18', 'src/eval/cfgNum.mjs', [["keysCheck(ev, who, EVAL_KEY_TREES.eval)", "keysCheck(ev, 'eval', EVAL_KEY_TREES.eval)"]], ['unit-settingsKeys']], //直接給 cfg 者之訊息稱為 eval
    ['WR19', 'src/domain/domain.mjs', [["(member === true || isMemberForced(x.nodeId))", "isMemberForced(x.nodeId)"]], ['unit-memberCheck']], //計畫成員穩健性而第一次即失敗者移出
    ['WR20', 'src/eval/cfgNum.mjs', [["    keysCheck(ev, who, EVAL_KEY_TREES.eval)\n", ""]], ['unit-settingsKeys']], //直接給 cfg 者之未知鍵不檢
    ['WR21', 'src/eval/cfgNum.mjs', [["keysCheck(ev, who, EVAL_KEY_TREES.eval)", "keysCheck(ev, who, leafOf(Object.keys(EVAL_KEY_TREES.eval)))"]], ['unit-settingsKeys']], //cfg 之下層(fitEnd、limits)不檢
    ['WR22', 'src/eval/cfgNum.mjs', [["    keysCheck(score, who, EVAL_KEY_TREES.score)\n", ""]], ['unit-settingsKeys']], //score 之未知鍵不檢
    ['WR23', 'src/eval/cfgNum.mjs', [["keysCheck(score, who, EVAL_KEY_TREES.score)", "keysCheck(score, who, { ...EVAL_KEY_TREES.score, sideFlow: null })"]], ['unit-settingsKeys']], //score.sideFlow 之下層不檢
    ['WR24', 'src/eval/score.mjs', [["let sc = evalScoreOf(score, 'score')", "let sc = raw ? evalScoreOf(score, 'score') : null"]], ['unit-settingsKeys']], //無評估結果者不檢門檻
    ['WR25', 'src/eval/score.mjs', [["let lim = evalLimitsOf({ limits }, 'eval')", "let lim = raw ? evalLimitsOf({ limits }, 'eval') : null"]], ['unit-settingsKeys']], //無評估結果者不檢硬上限
    ['WR26', 'src/arsi/rsiNums.mjs', [["{ gt: 0, max: 35791 }", "{ gt: 0, max: 2147483647 / 60000 }"]], ['unit-rsiNums']], //分之上限為小數(換回毫秒仍超過計時器之上限)
    ['WR27', 'src/arsi/rsiNums.mjs', [["{ min: 0, max: 35791 }", "{ min: 0, max: 2147483647 / 60000 }"]], ['unit-rsiNums']], //同上(最長等待)
    ['WR28', 'src/arsi/rsiNums.mjs', [["{ gt: 0, max: 2147483 }", "{ gt: 0, max: 2147483.647 }"]], ['unit-rsiNums']], //秒之上限與訊息不符
    ['WR29', 'src/arsi/rsiNums.mjs', [["{ min: 0, max: 2147483 }", "{ min: 0, max: 2147483.647 }"]], ['unit-rsiNums']], //同上(最長等待)
    ['WR30', 'src/eval/cfgNum.mjs', [["{ gt: 0, max: 2147483 }", "{ gt: 0, max: 2147483.647 }"]], ['unit-evalRunNums']], //同上(評估之逾時)
    ['WR31', 'src/domain/domain.mjs', [["            if (!isPlainObj(it)) {\n                return { ok: false, why: `第 ${i + 1} 筆須為物件", "            if (false) {\n                return { ok: false, why: `第 ${i + 1} 筆須為物件"]], ['unit-rsiCliArgs']], //方向之補記: null 之元素拋 TypeError
    ['WR32', 'src/domain/domain.mjs', [["if (!(Array.isArray(items) && items.length > 0)) {", "if (!Array.isArray(items)) {"]], ['unit-rsiCliArgs']], //空陣列當成已補記
    ['WR33', 'src/domain/domain.mjs', [["if (!(Array.isArray(items) && items.length > 0)) {", "if (!(items && items.length > 0)) {"]], ['unit-rsiCliArgs']], //字串與類陣列物件當成清單
    ['WR34', 'src/domain/domain.mjs', [["            if (!Number.isInteger(it.index)) {\n                return { ok: false, why: `第 ${i + 1} 筆之 index", "            if (false) {\n                return { ok: false, why: `第 ${i + 1} 筆之 index"]], ['unit-rsiCliArgs']], //無 index 者之訊息帶 undefined
    ['WR35', 'src/domain/domain.mjs', [["stateError = cutText((getErrorMessage(err) || 'Error')", "stateError = cutText((getErrorMessage(err) || '')"]], ['unit-fillRevise']], //無訊息之寫檔失敗當成已寫入
    //── 改用共用函數之站點(R-BT-15、R-REC-49、R-REC-50、R-REC-59、R-PKG-13、R-PKG-16)──
    ['CU01', 'src/cli/backtest.mjs', [["(a.length === 0 || a.every((v) => v === a[0]) ? 0 :", "(a.length === 0 ? 0 :"]], ['unit-backtestGrade']], //參照各抽全部相同者以捨入殘值為標準差
    ['CU02', 'src/domain/backtestGrade.mjs', [["let pUpper = (z) => jStat.normal.cdf(-z, 0, 1)", "let pUpper = (z) => jStat.normal.cdf(-z, 0, 1) + 3e-8"]], ['unit-backtestGrade']], //上尾機率有 1e-8 級之誤差(分界附近之等級不同)
    ['CU03', 'src/domain/sideRead.mjs', [["let r = Number.isNaN(rw) ? null : rw", "let mx = xs.reduce((s, x) => s + x.longRatio, 0) / n\n    let r = xs.every((x) => x.longRatio === mx) ? null : (Number.isNaN(rw) ? 0 : rw)"]], ['unit-sideRead']], //以平均判全部相同(平均有捨入者判不出)
    ['CU04', 'src/domain/rankCompare.mjs', [["return Number.isNaN(r) ? null : r", "return r"]], ['unit-gaugeDual']], //任一組全部同值者回 NaN
    ['CU05', 'src/arsi/cutText.mjs', [["cutText(strOneline(s), n)", "cutText(String(s).replace(/\\s+/g, ' '), n)"]], ['unit-cutText']], //不去頭尾空白, 非字串轉成文字
    ['CU06', 'src/arsi/cutText.mjs', [["cutText(strOneline(s), n)", "strOneline(cutText(s, n))"]], ['unit-cutText']], //先截才壓成單行
    ['CU07', 'src/domain/domain.mjs', [["if (iseint(pid, { use: 'int32', min: 1 }) && pid !== process.pid", "if (pid !== process.pid"]], ['unit-fillRevise']], //行程代號無效之暫存檔被清除
    ['CU08', 'src/domain/domain.mjs', [["chkFsResult(fsRenameFileSafe(fpOut, postfitFileOf(st.rsi.root, id), { overwrite: true }), 'can not write postfit result file')", "fs.renameSync(fpOut, postfitFileOf(st.rsi.root, id))"]], ['unit-fillRevise']], //目標被短暫占用即失敗, 訊息帶路徑
    ['CU09', 'src/domain/domain.mjs', [["chkFsResult(fsRenameFileSafe(fpOut, postfitFileOf(st.rsi.root, id), { overwrite: true }), 'can not write postfit result file')", "fsRenameFileSafe(fpOut, postfitFileOf(st.rsi.root, id), { overwrite: true })"]], ['unit-fillRevise']], //改名失敗當成已寫成
    ['CU10', 'src/arsi/files.mjs', [["state: r.state === 'missing' ? 'missing' : 'broken'", "state: r.error.code === 'ENOENT' ? 'missing' : 'broken'"]], ['unit-fileIO']], //上層不是資料夾者當成檔在而讀不成
    ['CU11', 'src/domain/domain.mjs', [["        if (r.state === 'missing') {\n            return null", "        if (r.error && r.error.code === 'ENOENT') {\n            return null"]], ['unit-fileIO']], //輪之開結判定: 同上
    ['CU12', 'src/domain/domain.mjs', [["let why = r.state === 'corrupt' ?", "let why = r.state !== 'missing' ?"]], ['unit-fileIO']], //輪之開結判定: 讀不到者說成損毀
    ['CU13', 'src/cli/launch.mjs', [["fsIsFolder(FD_ROOT, { followLink: true })", "fsIsFolder(FD_ROOT)"]], ['unit-inputGates']], //專案根為連結者拒收
    ['CU14', 'src/arsi/runner.mjs', [["name === '' || name === 'mainthread' ? null : name", "name === '' ? null : name"]], ['unit-runLock']], //Linux 上讀不到執行檔名者當成他程式而接手
    ['CU15', 'src/arsi/runner.mjs', [["name === '' || name === 'mainthread' ? null : name", "name === 'mainthread' ? null : name"]], ['unit-runLock']], //名稱為空者當成他程式而接手
    ['CU16', 'src/arsi/runner.mjs', [["execProcessList({ useSync: true, timeout: PROC_NAME_TIMEOUT_MS })", "execProcessList({ useSync: true })"]], ['unit-runLock']], //查行程名稱不帶本庫之時限
    ['CU17', 'src/arsi/runner.mjs', [[".find((x) => x.pid === pid)", ".find((x) => x.pid !== pid)"]], ['unit-runLock']], //取到他行程之名稱
    ['CU18', 'src/arsi/runner.mjs', [[".replace(/^\\u{FEFF}/u, '')", ""]], ['unit-run']], //事件檔檔首之 BOM 不去除
    ['CU19', 'src/arsi/records.mjs', [[", note: '上呈' }", " }"]], ['unit-mdOutput']], //提案帳之 note 類以英文鍵名顯示
    ['CU20', 'src/arsi/records.mjs', [["`${ol(x.arm)} `", "`${x.arm} `"]], ['unit-mdOutput']], //提案之臂 id 不去頭尾空白
    //── 相對路徑於呼叫當下定案(LP 系列; R-PKG-18)──
    ['LP01', 'src/arsi/toolbox.mjs', [["    dir = fsGetAbsPath(dir)\n", ""]], ['unit-latePath']],
    ['LP02', 'src/arsi/toolbox.mjs', [["    baselineFile = fsGetAbsPath(baselineFile)\n", ""]], ['unit-latePath']],
    ['LP03', 'src/arsi/records.mjs', [["    nodeDir = fsGetAbsPath(nodeDir)\n", ""]], ['unit-latePath']],
    ['LP04', 'src/arsi/records.mjs', [["    dreamDir = fsGetAbsPath(dreamDir)\n", ""]], ['unit-latePath']],
    ['LP05', 'src/arsi/records.mjs', [["    trashDir = fsGetAbsPath(trashDir)\n", ""]], ['unit-latePath']],
    ['LP06', 'src/arsi/runner.mjs', [["    fpLock = fsGetAbsPath(fpLock)\n", ""]], ['unit-latePath']],
    ['LP07', 'src/arsi/arsi.mjs', [["let workRoot = fsGetAbsPath(workDir)", "let workRoot = workDir"]], ['unit-latePath']],
    ['LP08', 'src/arsi/arsi.mjs', [["    runningDir = fsGetAbsPath(runningDir)\n", ""]], ['unit-latePath']],
    ['LP09', 'src/arsi/dispatchers.mjs', [["let skillsRoot = fsGetAbsPath(rd('skillsRoot', undefined, () => true))", "let skillsRoot = rd('skillsRoot', undefined, () => true)"]], ['unit-latePath']],
    ['LP10', 'src/arsi/dispatchers.mjs', [["let envFile = fsGetAbsPath(rd('envFile', undefined, () => true))", "let envFile = rd('envFile', undefined, () => true)"]], ['unit-latePath']],
    ['LP11', 'src/arsi/dispatchers.mjs', [["    cwd = fsGetAbsPath(cwd)\n", ""]], ['unit-latePath']],
    ['LP12', 'src/arsi/dispatchers.mjs', [["logFile: fsGetAbsPath(o.logFile)", "logFile: o.logFile"]], ['unit-latePath']],
    ['LP13', 'src/arsi/dispatchers.mjs', [["path.join(fsGetAbsPath(skillsRoot), ", "path.join(skillsRoot, ", true]], ['unit-latePath']], //相對之技能根以套件檔之位置解析
    ['LP14', 'src/arsi/waitEnd.mjs', [["    fpEvents = fsGetAbsPath(fpEvents)\n", ""]], ['unit-latePath']],
    ['LP15', 'src/arsi/waitEnd.mjs', [["    fpLock = fsGetAbsPath(fpLock)\n", ""]], ['unit-runLock']],
    ['LP16', 'src/eval/ledgerBuild.mjs', [["    libraryRoot = fsGetAbsPath(libraryRoot)\n", ""]], ['unit-latePath']],
    ['LP17', 'src/eval/ledgerBuild.mjs', [["    outDir = fsGetAbsPath(outDir)\n", ""]], ['unit-latePath']],
    ['LP18', 'src/eval/ledgerBuild.mjs', [["    seriesDir = fsGetAbsPath(seriesDir)\n", ""]], ['unit-latePath']],
    ['LP19', 'src/WTradeAdaptivess.mjs', [["let fd = fsGetAbsPath(dir)", "let fd = dir"]], ['unit-latePath']],
    ['LP20', 'src/domain/domain.mjs', [["    st = absSettingsOf(st)\n", ""]], ['unit-latePath']],
    ['LP21', 'src/domain/domain.mjs', [["let fpCatalogOut = fsGetAbsPath(inject.catalogFile)", "let fpCatalogOut = inject.catalogFile"]], ['unit-latePath']],
    ['LP22', 'src/domain/pickStore.mjs', [["let fdRoot = fsGetAbsPath(st.FD_ROOT)", "let fdRoot = st.FD_ROOT"]], ['unit-latePath']],
    ['LP23', 'src/domain/pickStore.mjs', [["    st = absSettingsOf(st)\n", ""]], ['unit-latePath']],
    ['LP24', 'src/domain/texts.mjs', [["    st = absSettingsOf(st)\n", ""]], ['unit-latePath']],
    ['LP25', 'src/domain/texts.mjs', [["    FD_ROOT = fsGetAbsPath(FD_ROOT)\n", ""]], ['unit-latePath']],
    ['LP26', 'src/domain/verify.mjs', [["    st = absSettingsOf(st)\n", ""]], ['unit-latePath']],
    ['LP27', 'src/domain/verify.mjs', [["    FD_ROOT = fsGetAbsPath(FD_ROOT)\n", ""]], ['unit-latePath']],
    ['LP28', 'src/domain/verify.mjs', [["        workDir = fsGetAbsPath(workDir)\n", ""]], ['unit-latePath']],
    ['LP29', 'src/cfg.mjs', [["eval: ['ledgerDir'], rsi: ['root'],", "eval: [], rsi: ['root'],"]], ['unit-latePath']],
    ['LP30', 'src/cfg.mjs', [["backtest: ['privateRoot', 'ledgerDir', 'resultDir'] }", "backtest: [] }"]], ['unit-latePath']],
    ['LP31', 'src/cfg.mjs', [["        if (ks.length) {\n            r = {", "        if (keys.length) {\n            r = {"]], ['unit-latePath']], //各路徑皆為絕對者亦回複本
]

let args = process.argv.slice(2)
let argv = (k, d = null) => {
    let i = args.indexOf(`--${k}`)
    return i < 0 ? d : (args[i + 1] === undefined || args[i + 1].startsWith('--') ? true : args[i + 1])
}
//--files <檔,…>: 只留錨點在所列檔之變異(相對套件根; 反斜線與開頭之 ./ 容許), 與 --only / --from / --to 取交集, --list 亦依之; 未給者不變
//  不合即離開碼 2(不靜默跑全部、亦不靜默跑 0 項): 缺值、等號寫法、重複給; 所列之檔不存在; 篩後無任何變異
let filesOf = () => {
    let n = args.filter((a) => a === '--files').length
    let eq = args.some((a) => a.startsWith('--files='))
    if (n === 0 && !eq) {
        return null
    }
    let v = argv('files')
    let fl = typeof v === 'string' ? v.split(',').map((s) => s.trim().replace(/\\/g, '/').replace(/^(\.\/)+/, '')).filter(Boolean) : []
    if (n !== 1 || eq || !fl.length) {
        console.log('--files 之用法: --files <檔,…>(相對套件根、逗號分隔; 只給一次、不用等號寫法)')
        process.exit(2)
    }
    let none = fl.filter((f) => !fs.existsSync(path.join(FD_ROOT, f)))
    if (none.length) {
        console.log(`--files 所列之檔不存在: ${none.join('、')}`)
        process.exit(2)
    }
    let bare = fl.filter((f) => !M.some((m) => m[1] === f))
    if (bare.length) {
        console.error(`所列之檔中無變異者: ${bare.join('、')}`)
    }
    return new Set(fl)
}
let onlyFiles = filesOf()
let inFiles = (m) => onlyFiles === null || onlyFiles.has(m[1])
let emptyExit = (rows) => {
    if (onlyFiles !== null && rows.length === 0) {
        console.log(`--files: 篩選後無任何變異(所列之檔: ${[...onlyFiles].join('、')})`)
        process.exit(2)
    }
}
if (args.includes('--list')) {
    let rows = M.filter(inFiles)
    emptyExit(rows)
    console.log(rows.map((m) => `${m[0]} ${m[1]}`).join('\n'))
    process.exit(0)
}
let only = argv('only') ? String(argv('only')).split(',') : null
let from = Number(argv('from', 1))
let to = Number(argv('to', M.length))
let sel = M.map((m, i) => ({ m, i: i + 1 })).filter((x) => (only ? only.includes(x.m[0]) : x.i >= from && x.i <= to)).filter((x) => inFiles(x.m))
emptyExit(sel)
let check = args.includes('--check')
//--check 另核全部變異之編號唯一(不受 --only / --from / --to 限制; 重複者列出並以非 0 離開; 規則 R-PKG-9): 編號重複時 --only 會同時植入兩項, 錨點之核對偵不出
if (check) {
    let dup = dupIdsOf(M)
    if (dup.length) {
        console.log(`編號重複(各編號須唯一): ${dup.join('、')}`)
        process.exit(1)
    }
    console.log(`編號唯一: ${M.length} 項`)
}

let normNl = (s) => s.replace(/\r\n/g, '\n')
let root = path.join(FD_TMP, `mut_${process.pid}`)
fs.rmSync(root, { recursive: true, force: true })
fs.mkdirSync(root, { recursive: true })
for (let d of ['src', 'contract', 'arms', 'examples']) {
    fs.cpSync(path.join(FD_ROOT, d), path.join(root, d), { recursive: true })
}
fs.mkdirSync(path.join(root, 'test', 'tools'), { recursive: true })
for (let f of fs.readdirSync(path.join(FD_ROOT, 'test', 'tools'))) {
    fs.copyFileSync(path.join(FD_ROOT, 'test', 'tools', f), path.join(root, 'test', 'tools', f))
}
let testFiles = new Set(sel.flatMap((x) => [...x.m[3], ...GUARDS]))
//unit-assertStrict(R-PKG-12)盤點全庫之測試檔(防空集合檢查要求檔數 ≥ 50): 含它者, 複本內須有全部之 *.test.mjs
if (testFiles.has('unit-assertStrict')) {
    for (let f of fs.readdirSync(path.join(FD_ROOT, 'test')).filter((x) => x.endsWith('.test.mjs'))) {
        testFiles.add(f.replace(/\.test\.mjs$/, ''))
    }
}
for (let g of testFiles) {
    let f = `${g}.test.mjs`
    if (fs.existsSync(path.join(FD_ROOT, 'test', f))) {
        fs.copyFileSync(path.join(FD_ROOT, 'test', f), path.join(root, 'test', f))
    }
}
//(README.md: unit-verifyZone ⑦c 核對 README 載有節點之禁區之說明〔排程第 580 項 ①〕)
for (let f of ['settings.json', 'package.json', 'README.md']) {
    fs.copyFileSync(path.join(FD_ROOT, f), path.join(root, f))
}
let mocha = path.join(FD_ROOT, 'node_modules', 'mocha', 'bin', 'mocha.js')

//對照(每次執行之第一步; --check 除外): 無變異之複本須全綠 —— 否則「被殺」可能只是複本內之測試本身失敗(例:複本之行尾與測試內之規則運算式不合)而非變異之效果
let runMocha = (files, extra = []) => spawnSync(process.execPath, [mocha, ...extra, '--no-parallel', ...files, '--timeout', '180000'], { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 900000, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, ARSI_ROOT: '' } })
let testRel = (g) => path.join('test', `${g}.test.mjs`)
let testHas = (g) => fs.existsSync(path.join(root, testRel(g)))
let failOf = (out) => {
    let fail = /\n\s+1\) ([^\n]+)\n\s+([^\n]+)/.exec(out)
    return fail ? `${fail[1]} / ${fail[2]}`.slice(0, 140) : out.slice(-200).replace(/\s+/g, ' ')
}
let badHint = new Map() //於對照即失敗之優先測試 → 失敗摘要
if (!check) {
    let r = runMocha(GUARDS.filter(testHas).map(testRel))
    let m = /(\d+) passing/.exec(`${r.stdout}`)
    console.log(`對照(無變異之複本): ${r.status === 0 ? '全綠' : '失敗(變異之結果不可信,中止)'}${m ? `,${m[1]} 項通過` : ''}`)
    if (r.status !== 0) {
        console.log(`${r.stdout}\n${r.stderr}`.slice(-1500))
        fs.rmSync(root, { recursive: true, force: true })
        process.exit(3)
    }
    //所選變異之優先測試(不在守門之內者): 各單獨跑一次, 失敗者其變異記為 UNDECIDABLE
    for (let g of new Set(sel.flatMap((x) => x.m[3]).filter((x) => !GUARDS.includes(x) && testHas(x)))) {
        let rg = runMocha([testRel(g)])
        let mg = /(\d+) passing/.exec(`${rg.stdout}`)
        if (rg.status !== 0) {
            badHint.set(g, failOf(`${rg.stdout}\n${rg.stderr}`))
        }
        console.log(`對照(優先測試 ${g}): ${rg.status === 0 ? '全綠' : `失敗(以之為優先測試之變異記為 UNDECIDABLE;${badHint.get(g)})`}${mg ? `,${mg[1]} 項通過` : ''}`)
    }
    if (args.includes('--control-only')) {
        let und = sel.filter((x) => x.m[3].some((g) => badHint.has(g)))
        console.log(`\n僅對照(--control-only): 所選 ${sel.length} 項中 UNDECIDABLE(無法判定) ${und.length} 項${und.length ? `: ${und.map((x) => x.m[0]).join('、')}` : ''}`)
        fs.rmSync(root, { recursive: true, force: true })
        process.exit(und.length > 0 ? 1 : 0)
    }
}
let results = []
let apply = (text, edits, id) => {
    let t = text
    for (let [find, rep, all] of edits) {
        let n = t.split(find).length - 1
        if (all ? n < 1 : n !== 1) {
            throw new Error(`${id}: 錨點出現 ${n} 次(須${all ? '至少' : '恰'} 1 次): ${find.slice(0, 60)}`)
        }
        t = t.split(find).join(rep)
    }
    return t
}
for (let { m, i } of sel) {
    let [id, file, edits, hint] = m
    let fp = path.join(root, file)
    let orig = fs.readFileSync(fp, 'utf8')
    let o = { id, i, file }
    try {
        //錨點以 LF 比對(複本可能為 CRLF): 先把檔轉為 LF 再套用(複本只供測試, 行尾不影響行為)
        let mutated = apply(normNl(orig), edits, id)
        let bad = hint.filter((g) => badHint.has(g))
        if (check) {
            o.status = 'anchor-ok'
        }
        else if (bad.length) {
            //優先測試於對照(無變異之複本)即失敗 ⇒ 其於本變異下之失敗無從歸因(可能與變異無關): 不植入、不記為被殺, 記為無法判定
            o.status = 'UNDECIDABLE'
            o.by = `優先測試於對照即失敗: ${bad.map((g) => `${g}(${badHint.get(g)})`).join('、')}`.slice(0, 200)
        }
        else {
            fs.writeFileSync(fp, mutated, 'utf8')
            let files = [...new Set([...hint, ...GUARDS])].filter((g) => fs.existsSync(path.join(root, 'test', `${g}.test.mjs`))).map((g) => path.join('test', `${g}.test.mjs`))
            let t0 = Date.now()
            let r = spawnSync(process.execPath, [mocha, '--bail', '--no-parallel', ...files, '--timeout', '180000'], { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 900000, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, ARSI_ROOT: '' } })
            let out = `${r.stdout}\n${r.stderr}`
            let fail = /\n\s+1\) ([^\n]+)\n\s+([^\n]+)/.exec(out)
            o.status = r.status === 0 ? (m[4] === 'equiv' ? 'equivalent' : 'SURVIVED') : (m[4] === 'equiv' ? 'EQUIV-KILLED' : 'killed')
            o.by = r.status === 0 ? '' : (fail ? `${fail[1]} / ${fail[2]}`.slice(0, 140) : out.slice(-200).replace(/\s+/g, ' '))
            o.sec = Math.round((Date.now() - t0) / 100) / 10
        }
    }
    catch (err) {
        o.status = 'ANCHOR-ERROR'
        o.by = String(err.message).slice(0, 200)
    }
    finally {
        fs.writeFileSync(fp, orig, 'utf8')
    }
    results.push(o)
    console.log(`${String(i).padStart(3)} ${o.id} ${o.status}${o.sec !== undefined ? ` (${o.sec}s)` : ''}${o.by ? ` — ${o.by}` : ''}`)
}
fs.rmSync(root, { recursive: true, force: true })
let st = (s) => results.filter((x) => x.status === s).length
console.log(`\n共 ${results.length} 項:killed ${st('killed')}、equivalent(等價變異,預期存活)${st('equivalent')}、SURVIVED ${st('SURVIVED')}、UNDECIDABLE(無法判定: 優先測試於對照即失敗,未植入) ${st('UNDECIDABLE')}、ANCHOR-ERROR ${st('ANCHOR-ERROR')}${check ? `、anchor-ok ${st('anchor-ok')}` : ''}`)
if (argv('out')) {
    fs.writeFileSync(path.resolve(String(argv('out'))), JSON.stringify(results, null, 2), 'utf8')
}
process.exit(st('SURVIVED') + st('ANCHOR-ERROR') + st('UNDECIDABLE') > 0 ? 1 : 0)
