# 狀態(現況)· 策略之側寫與行為群

> 2026-12-07 新增之類型檔(規則 R-EV-60 ~ R-EV-62,條文在 `sgud/rule/rulebook_EV5.md`).索引見 `state.md` 之「拆檔索引」.

## 3. 各功能之現況

| 功能 | 現況 | 規則 / 守門 |
|---|---|---|
| 版本與依賴 | 在工作樹(1.0.82 之上;未發布).新增依賴 `w-statistic` ^1.0.104(`shrinkMean`、`poolByGroup` 自該版起)與 `w-cluster` ^1.0.100(`phiBitset`、`claraMedoids` 自該版起),兩版皆已發布;兩者只由 `src/profile/` 匯入,不在評估器之匯入鏈上.最近一次驗證 2026-12-07:全套 `npm test` 1814 通過、3 擱置(需真實策略庫)、0 失敗 | `unit-package`(src 實際 import 之套件 = dependencies) |
| 設計段、市況與暖機 | 已做.設計段為各側之進場棒 `F ≤ e < E`;市況 `G14` / `G7` / `R2` 之計算經 w-statistic(`arrMovingAverage`、`rollingRank`、`rollingCorr`),本套件只組裝窗長、遮罩與相位;暖機取帳本之 K 線檔內、與帳本起點連續之前段 | R-EV-60 ①②;`unit-profileBuild` |
| 逐策略之欄 | 已做.`nIn`、`tau14`、`tau7`、`tauR2`、`decile`(分層 = w-statistic `gradeQuantile`)、`tercile`(分位 = w-statistic `arrQuantile7`)、`tpsl`、`facSet` | R-EV-60 ③;`unit-profileBuild` |
| 行為群 | 已做.進場日之 0/1 列(`dayRowsOf`)→ phi 距離(w-cluster `phiBitset`)→ CLARA(w-cluster `claraMedoids`;經 `clusterOf`);群號:做多 0 ~ K − 1、做空 K ~ 2K − 1、未分群 −1 | R-EV-60 ④;`unit-profileBuild` |
| 設定、檔與讀入 | 已做.`settings.profile`(未給之鍵取預設:K 25 / 50 / 100、seed 1000、nSamples 5、sampleSize 3000、minN 20);評估帳本夾之 `profile.json`(format 1)與其 `key`;`loadProfile` 之核對與拒收(固定訊息);公開入口 `loadProfile`、`buildProfile` 之必給參數未給或無效即拋固定訊息 | R-EV-60 ⑤⑥;`unit-profileBuild` |
| 評估器之接線與命令列 | 已做.`ctx.meta.profile` / `ctx.meta.groups`(未建 `profile.json` 者之一切評估輸出逐位不變);`node g_build.mjs --profile`;`g_eval.mjs`、`g_backtest.mjs` 之讀入與拒跑;側寫檔非 JSON 者,組裝專案之入口(`g_rsi.mjs` 與工具)印固定訊息、離開碼 2 | R-EV-60 ⑦⑧⑨;`unit-profileEval`、`unit-profileCli`、`unit-cliEqFlags`、`unit-settingsOrExit` |
| 評估器之指紋與 `envKey` | 已做.`src/eval/profile.mjs` 在評估器之匯入鏈上 ⇒ 本功能之升版使全部專案之指紋改變一次;帳本夾有 `profile.json` 者,指紋另併入其 `key`、`envKey` 另附 `\|prof<key>` | R-EV-60 ⑨;`unit-profileBuild` |
| 群之匯集之純函數 | 已做.`shrinkMean`、`poolByGroup`、`familyScore`(聚合入口匯出);計算委由 w-statistic(`shrinkMean`、`poolByGroup`、`arrAverage`),本套件只守輸入口徑與回傳型別(`Float64Array`).輸入口徑依規範〈輸入參數之檢測機制〉:元素收數字字串並轉為數值,非有效之元素拋錯(帶索引);訊息一次只點名一個參數、不帶輸入值;`opt` 與 `labels` 之長度原樣轉交 w-statistic 檢(收縮常數 = `opt.c`;`opt`、`opt.c` 之 `undefined`、`null` 取預設 5;舊之位置寫法 `…, c)` 拋 `invalid opt: must be a readable object`).不能原樣複製進挑選模組(合約列出公式供節點自寫) | R-EV-61;`unit-profilePool`、`unit-package` |
| `api.replaceNull` 之 `groupBy` | 已做.`'sideType'`、`'sideDecileType'` 等依側寫分組;未給、`null`、`undefined` 或 `'side'` 者行為與回傳逐位不變 | R-EV-62;`unit-profileEval` |
| 以真實帳本與獨立實作之逐值比對 | 已做(真實之評估帳本;獨立實作 = 依同一定義另行撰寫之程式).`nIn`、`decile`、`tercile`(含兩側之界)、`tau14`、`tau7`、`facSet` 與行為群(K 25 / 50 / 100 × 兩側之中心、群號、總距離)逐位相同;`tauR2`、`tpsl` 之差見 §5 第 2 項 | R-EV-60 ⑩ |

## 5. 已知缺口與待辦

1. 本功能尚未隨本套件發布(相依之下限 ^1.0.104 / ^1.0.100 為必要:較舊之版本缺所用之函數,載入即失敗).
2. 已知差異(已接受,R-EV-60 ⑩):`tauR2` 與直接算式 sxy² ÷ (sxx·syy) 之捨入不同(絕對差 ≤ 約 6.7e-16;逐位相同者約 38%);`tpsl` 取帳本所存之 Float32(相對差至多約 1e-7).
3. 群之匯集之純函數不能原樣複製進挑選模組(R-EV-61);若要於 `ctx` 直接提供群之匯集,須另案(會動評估器之指紋與 `ctx` 之鍵).
4. 升版時要做之事見 `state_UPGRADE.md` 第 30 項(指紋改變一次 ⇒ 全部專案以 `node g_rsi.mjs --mode fill` 補算一次).
