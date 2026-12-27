# 狀態(現況)

接續工作先讀本檔;只記現況,不寫過程(過程與教訓在 `sgud/exp/experience.md`).

## 拆檔索引(依類型;2026-11-21 起)

本檔過長(約 190 KB)而依功能類型拆檔(role-writer-for-sgud §3):各列、各項之原文照搬(只搬移、不改寫),節號與標題不變.要查某功能之現況或已知限制,依下表找檔(§3 為同一張三欄表〔功能 | 現況 | 規則 / 守門〕之列、§5 為同一份清單之項,次序同原檔).§1、§2 仍在本檔;§3 ~ §6 之標題留在本檔,內容在下列各檔.接續工作時:先讀本檔,再依所改之功能讀對應類型之檔與 `state_UPGRADE.md`(升版時).

| 檔 | 內容 | 節 |
|---|---|---|
| `state_PKG.md` | 發布面、建置、dist 之限制、JSDoc、去識別、子行程隱藏視窗、計時器相關之測試、測試不得改寫入版控之文件、於 npm 包內執行測試、檔案之原子寫入與讀 JSON(R-PKG-16);及環境類之已知限制(領域接線假定、合約由專案維護、`g.mjs` 之暫存夾等) | §3 12 列、§5 12 項 |
| `state_EV1.md` | 外部序列、評估器之狀態與無前視、擴充診斷之資料存取與 `replaceNull` / `simulate` / `summarize`、載入器之匯入快取鍵、成員重抽、訓練期之界線與 K 線欄核對、共同儲存區遇完整性錯誤中止更新、`g_backtest.mjs` 之帳本一致性核對、聚合入口併入 `memberLedger`、擴充診斷之各策略自身之歷史統計(`api.stat`) | §3 12 列、§5 9 項 |
| `state_EV2.md` | 命令列與設定之再收嚴(R-EV-53:模式 × 旗標、工具之旗標表、`--seed`、`settings.rsi` 等數值鍵、`backtest.rule.*` / `grade.*`)、`api.fillRandom`、子庫之規則與 `--subset`、庫況體檢 `tools/libCheck.mjs`、求解窗後段(`--period postfit`)與其近期活躍度版之組成對照、下單之基礎單位、每根 K 棒時長之一般化、帳本之起點與一致性核對之下界、命令列旗標之等號寫法、`settings.eval` 之執行面之數字與硬上限與相位 / 地平線之清單、`api.replaceNull` 之 `actDays` / `draws` / `half`、建帳本時資料之缺值(R-EV-63)、組成對照之時間誤差(R-EV-64) | §3 18 列、§5 11 項 |
| `state_REC1.md` | 方向入前緣之去重、任務書之程式夾、向外飽和之宣告、共同儲存區(正負號、看板值)、保留期與其他標的之正負號之用法、評估環境之鍵改變後之重做與展開、附算與補算;及方向入前緣與輪末摘要之已知限制 | §3 8 列、§5 7 項 |
| `state_REC2.md` | 假輪次之核對、節點文件之「下單之做空比例」、搜尋地圖、輪末摘要之「待核對」、排序鍵與輪末之附算與重放之擴充診斷、迴圈檢查之提示、起點為別名、向外飽和之標示、任務書之可疑方向與資訊來源之三級、側別曝險不作為底、量尺之並列與選配之主鍵、全樹之側別讀數、成員穩健性之附算與附算之時點、成品之形式之紀錄與補記工具、只計〔機制〕、任務書之舊預設與側別之句、Markdown 內之外來文字(R-REC-56);及其已知限制 | §3 18 列、§5 7 項 |
| `state_PROFILE.md` | 策略之側寫與行為群(R-EV-60 ~ R-EV-62;2026-12-07 新增之類型檔):版本與新依賴(`w-statistic`、`w-cluster`)、設計段與市況、逐策略之欄、行為群、設定與檔、評估器之接線、指紋與 `envKey`、群之匯集之純函數、`api.replaceNull` 之 `groupBy`、以真實帳本與獨立實作之逐值比對;及其已知缺口 | §3 10 列、§5 4 項 |
| `state_RUNBT.md` | 額度造成之失敗之處置、前緣為空與只做夢輪次、四項小修(共用工具區、測試之負載、操作稽核)、agent 之角色之環境變數與進入檔之拒跑、指令解析、節點之禁區、操作掃描之可讀之他節點工作夾、只做夢輪次不排補位與補位之開關、連跑因額度停止之事件(R-RUN-14)、前緣操作之鎖(R-EV-58)、節點之混用與多把金鑰(R-RUN-16、R-RUN-17)、派工器之純函數(R-RUN-18)、輪內之暫停、接續與加派(R-RUN-19)、執行鎖之協定與 JSONL 之附寫(R-RUN-20) | §3 13 列、§5 10 項 |
| `state_TEST.md` | 各輪 `npm test` 與變異之結果(新→舊)、對拍與驗證之紀錄 | §4(49 項) |
| `state_UPGRADE.md` | 使用端升版時要做之事(1. ~ 35.) | §6 |

## 1. 版本與來源

- 版本:`package.json` 為 1.0.15(排程第 496、497、500 項之基準;下列更早各項之「待升版」註記未於本輪逐項核對是否已隨 1.0.15 發布;升版由發布流程處理 —— `script.txt` 之 `addVersion` 列為註解,與 w-recursi、w-trade-strategy 相同).Gitea #154 之修正(§3「方向入前緣之去重」「任務書之程式夾」)、Gitea #156 之修正(§3「額度造成之失敗之處置」)、Gitea #157 之使用端接線(同列;額度失敗之錯誤另帶 `transient: true`)已改於工作樹,待發布流程升版.排程第 493、494 項(§3「訓練期之界線明給…」「共同儲存區遇完整性錯誤中止更新」;含破壞性變更:直接以 API 建評估器須明給 `L.ntStatic`、損毀之 K 線欄於載入時拋錯)亦在工作樹,升版時須註明.Gitea #161(載入器之匯入快取鍵;修正)與 #162(成員重抽之半庫帳本與 `--member`;純新增)於 1.0.11 之上,亦在工作樹(§3、§5;升版由發布流程處理).Gitea #163(前緣為空不起空輪;只做夢輪次 `--dream-only`;一頁摘要之改進項取 `what`)於 1.0.12 之上,在工作樹(§3、§5;含**前緣為空時之行為改變**:原起一個空輪、現不起;升版時須註明).排程第 496、497、500 項(1.0.15 之上;§3「g_backtest.mjs 之帳本一致性核對」「擴充診斷 api 之複本與訊息」「聚合入口併入 memberLedger」)在工作樹,升版時須註明:**`g_backtest.mjs` 之核對改以評估帳本自身之訓練期進場數(標準配置不再誤報)**、**`api.simulate` / `summarize` / `replaceNull(grp)` 可接受之輸入種類收窄且原中文訊息改為 V19 之英文訊息**(破壞性:下游若比對訊息字串須同步)、聚合入口 76 鍵.Gitea #173(評估環境之鍵改變後之重做與展開)與 #174(下單之基礎單位;選配,以設定開啟)於 1.0.21 之上,在工作樹(§3;升版時須註明:**聚合入口 79 鍵**〔新增 `isCapitalError`、`normUnit`、`sameUnit`〕、**迴圈之重跑失敗之訊息由「重跑失敗(離開碼 N): …」改為結果檔帶 `code` 者「重跑失敗(離開碼 N; <code>): …」並多回傳 `code`**〔一律生效;下游若解析該字串須核對〕、基礎單位開啟後帳本鍵與 `envKey` 改變 ⇒ 全樹重算、**使用端須先升至含 #173 之版才開啟 #174**).Gitea #179(四項小修)與 #178(附算與補算)於 1.0.24 之上,在工作樹(§3;升版由發布流程處理,升版時須註明:§6 第 7 項).擴充診斷之 `api.fillRandom`(R-EV-46;純新增)於 1.0.33 之上,在工作樹(§3;升版時須註明:§6 第 11 項).起點為別名時之一致處理(R-REC-45;補位之底不取別名、方向之起點為別名者改掛其正本、閘門之別名訊息)於 1.0.38 之上,在工作樹(§3;升版時須註明:§6 第 14 項).命令列旗標之等號寫法一律拒收(R-EV-49)、`settings.eval` 之執行面之數字與硬上限與相位 / 地平線之清單(R-EV-50)、`api.replaceNull` 之 `actDays` / `draws` / `half`(R-EV-51)於 1.0.44 之上,在工作樹(§3;**評估器之指紋必變一次;合法輸入之評估輸出不變**;升版時須註明:§6 第 17 項).評估之邊界與輸入之收嚴(R-EV-52;排程第 547、510 項,與上列同一版:未列之旗標、重複、無值、列舉之值、多餘之值一律拒收;`g_backtest.mjs` 之回測期重放以回測期終點為界〔**唯一之結果改變**:全期帳本長於回測期終點者〕;`settings.backtest` 之數值鍵;補算之 `nullDraws`;相位數之寫法;挑選函數回傳值之收窄與 V19 訊息;指紋排除 `unitNotional.mjs`;保留期 `asOf`)亦在工作樹(§3;`EVAL_VERSION`、`envKey`、帳本鍵、節點 id、S 不變;升版時須註明:§6 第 17 項 ⑩ ~ ⑯;其接續〔tadm1c〕:相位數之文字取該結果實際所算之相位數〔R-EV-52 ⑥;合法輸出之字樣唯一改變:`g_eval.mjs` quick / `--phases` 之畫面新鮮度一列,設定 7 個者「七相位均」→「二相位均」〕,見 §6 第 17 項 ⑭).命令列與設定之再收嚴(R-EV-53;排程第 595 項之餘;第二輪之一〔tadm2〕,與 tadm3 完成後併為 1.0.46 發布:**評估器之指紋不變**〔`src/eval/*.mjs`、`src/cli/eval.mjs` 無改動〕;`g_rsi.mjs` 之模式 × 旗標、`src/tools/*.mjs` 之旗標表 `TOOL_FLAGS`、`g_backtest.mjs --seed` 拒收、`settings.rsi` / `resources` / `agents` 之數值鍵收數字字串〔K3〕、`settings.backtest.rule.*` 與 `grade.*` 之數字檢測)亦在工作樹(§3;升版時須註明:§6 第 18 項).第二輪之二(tadm3;排程第 588 ①②、580 ①、576 ②、477 ①②③④項;R-REC-52、R-BT-8、R-BT-10 ⑦、R-PKG-8、R-PKG-11;**評估器之指紋仍不變**):節點任務書之文字整併 19 處(全部 48 個情境 ≤ 15,000 位元組,最大 14,825)、節點之禁區再補萬用字元之前綴 / 先切換目錄再以相對路徑 / 套件之 `dist`、`docs`、`sgud`、`test`、`README`、做夢之搜尋樣式之去除改為樣式來源整段先定、三處計時器補 `opt.onTrace`、定位套件自己之夾改為往上找 `package.json`(打包檔內之任務書與 `initProject` 與 ESM 逐位相同)亦在工作樹(§3、§5;升版時須註明:§6 第 18 項 ⑩).`package.json` 現為 1.0.46(已發布);第三輪(tadm4;排程第 607 項、第 477 項 ④之餘項 1 ~ 14;R-EV-54;**評估器之指紋仍不變**;**含行為之收嚴**)為 1.0.47,在工作樹:命令列之值之檢測(`CLI_VALUES`、`TOOL_FLAGS.pos`:規模旗標、`--k`、`--max`、`waitEvent` 三個旗標、`--selectable`、輪次與節點 id 前綴須存在)、安全閘(保留期之門、禁區字樣之來源、`initProject`、`decideArgsOf` / `mkArm`、`createToolbox`、`g_launch.mjs` 之日誌名、`scanTrace` 之必給件、`backtest` 之布林與路徑、`rsi.rankBy`)、聚合入口之 `opt` 與必給件之固定訊息、計時值之預設(`runNodeProc` 900000);升版時須註明:§6 第 19 項(**改前合法而改後拒收者**之完整清單在其 ⑨ ⑩).`package.json` 現為 1.0.47(已發布);第四輪(tadm5;排程第 606、611、545、564 項;R-EV-55、R-EV-56、R-RUN-12;**評估器之指紋改變一次**,合法輸入之一切評估輸出逐位不變)為 1.0.48,在工作樹:`settings.resources.*` 單一解讀(`resourceCfgOf`)、`settings.score.*` 之取值與檢測(`evalScoreOf`)、`g_eval.mjs --seed` / `--tie-salt` 不合者拒收、建帳本之一致性核對之進場數之後備(`summary.numTrade`)、`settingsOrExit()`(23 個入口之設定無效 ⇒ `ERROR` + 離開碼 2)、五處範圍外輸入值回顯之改寫、補算之停止檔(`STOP`);升版時須註明:§6 第 20 項(**附算與補算之值須重算一次**;改前合法而改後拒收或改變者之完整清單在其各項).`package.json` 現為 1.0.48(已發布);第五輪(tadm6;排程第 612、481 項;R-EV-57;**評估器之指紋不變**〔`ev-d6b6c8dbcdbd83bd6735`;附算與補算之值不須重算〕;**含行為之收嚴與數項更正**)為 1.0.49,在工作樹:「有內容」之 p 之門檻與 `scoreOf` 之 `ladder1.nullP` 同一解讀(`nullP: 0` 取 0)、`settings.score.sideFlow` 依 K3 逐鍵取值、`settings.score.freqBands` 之 `b1 > b2` 於讀設定時拒收(離開碼 2)、含重複臂之方向之來源方向(`armKey` 去重)、改掛至前緣內已結案之同規格 ⇒ 重開、`--mode frontier --close` 收 `--base`;第 481 項之逐條核實見 `state_REC1.md`、`state_RUNBT.md` 之 §5;升版時須註明:§6 第 21 項.`package.json` 現為 1.0.49(已發布);成品之形式與補位(使用端提案 Gitea #207;R-REC-53 ~ R-REC-55、R-RUN-9 ④、R-RUN-13;**評估器之指紋不變**〔`src/eval/`、`src/cli/eval.mjs` 無改動〕)為 1.0.50,在工作樹:成品之形式之紀錄與補記工具 `tools/formSet.mjs`(恆有)、選配 `rsi.formGate`(只計〔機制〕)、只做夢輪次不排補位(恆改)與選配 `rsi.backfill`、任務書之中性預設改為兩側各自之上限與逐策略之入選條件(恆改)與 `rsi.exposure = false` 時以側別曝險為前提之句不列;升版時須註明:§6 第 22 項(**新舊任務書之差為預期改動**;既有之樹全為未歸類).`package.json` 現為 1.0.50(已發布);連跑因額度停止之 `run-done` 之 `reason` 與 `retryAt`、前緣操作之餘(`--base` 收唯一前綴、`--close` 取輪次鎖與必給 `--why`、臂之鍵單一實作)、非嚴格斷言之盤點與守門(排程第 614 項;R-RUN-14、R-EV-58、R-PKG-12;**評估器之指紋不變**)為 1.0.51(暫記;與本輪〔tadm9〕之改動合併、一次發布),在工作樹;本輪另含:擴充診斷之各策略自身之歷史統計之取數 `api.stat(bar, days)`(使用端提案 Gitea #208;R-EV-59;純新增;與 `ctx.stat` 同一份實作;做夢任務書之 api 列舉併入 `stat`)、`score.freqBands` 順序檢查移入 `evalScoreOf`(R-EV-57 ③ 之單一來源;API 直呼 `scoreOf` / `makeProject` 亦涵蓋)—— 兩者同批 ⇒ **評估器之指紋改變一次**(`src/eval/evalCore.mjs`、`src/eval/cfgNum.mjs`;未呼叫 `api.stat` 之評估與合法輸入之一切評估輸出逐位不變)、範例模組之挑法改〔機制〕(第 616 項案一;評估器不涉)、派工之 stderr 留存改用 wsemi 之串流遮罩器(第 486 項之使用端;`wsemi` ^1.9.73;輸出以列為單位);升版時須註明:§6 第 23、24 項.排程第 622 項(t622;tadm8 之〈需你決定〉2 ~ 4 與 tadm9 之 2;**評估器之指紋不變**〔`src/eval/`、`src/cli/eval.mjs` 無改動〕;**含破壞性改動**):寫入型入口一律取輪次鎖〔R-RUN-15:`--mode init` / `board` / `validate` / `annotate` / `dirtype` 與 `tools/armDecide`〔含不採〕、`armInactive`、`exposure`、`formSet`;取不到離開碼 3〕、派工結果 `error` 欄先經本庫之秘密清單遮罩再截 300 字元〔R-RUN-8 ⑧〕、`--close` / `--rearm` / `--to` 取原字串並對照臂目錄〔R-EV-58 之餘;`--close 0` 離開碼 2〕、整庫測試改 `assert/strict`〔R-PKG-12;負向斷言逐案改寫〕在工作樹;`package.json` 之版號與依賴未動(現為 1.0.55);升版時須註明:§6 第 25 項.排程第 655 項(t655;t622 之〈需你決定〉1、2 之主控裁定;**評估器之指紋不變**;**含破壞性改動**):`tools/pickStore.mjs`、`tools/searchMap.mjs` 取輪次鎖〔R-RUN-15 之站點增為十一個;輪次進行中離開碼 3;`roundDigest --out` 與 `g_toolbox.mjs` 仍為不取鎖之永久例外〕、與派工結果 `error` 欄同源之輸出〔`checkQuota` 之 `row.note`、額度查詢失敗之印出、輪次失敗之事件 / 狀態檔 / 日誌、`tools/quota.mjs --all` 之查詢失敗〕經同一個 `errTextOf`〔模組層級之單一定義;先遮再截;R-RUN-8 ⑨〕在工作樹;`package.json` 之版號與依賴未動;升版時須註明:§6 第 26 項.日期處理改用 wsemi、文件日期取台北日期(排程第 846 項;R-PKG-14;**評估器之指紋不變**;`package.json` 之版號未動,現為 1.0.74,依賴 `wsemi` ^1.9.97)在工作樹(§3;升版時須註明:§6 第 27 項).台北日期與時刻字串之檢查改用 wsemi 之新函數(排程第 866 項;R-PKG-14;**評估器之指紋不變**;`package.json` 之版號未動,現為 1.0.75,依賴 `wsemi` ^1.9.98)在工作樹(§3;升版時須註明:§6 第 28 項).
- 策略之側寫與行為群(R-EV-60 ~ R-EV-62;1.0.82 之上,在工作樹、未發布):新增依賴 `w-statistic` ^1.0.104 與 `w-cluster` ^1.0.100(兩者須先發布);**評估器之指紋改變一次**,升版後全部專案以 `node g_rsi.mjs --mode fill` 補算一次(未建 `profile.json` 者之評估輸出逐位不變);現況見 `state_PROFILE.md`,升版見 `state_UPGRADE.md` 第 30 項.
- 來源:自一個使用端專案之現行程式抽提(Gitea #150,移入類);抽提時之程式與來源逐檔相同,只改下列「2. 抽提時之改動」.
- 依賴:`w-recursi` ^1.0.12(須含治理之修正〔停用之臂不擋組裝;1.0.10 起〕與暫時性失敗之約定〔評估器拋出之值帶 `transient: true` ⇒ 前緣不計 `retries`、另記 `transients`;1.0.12 起,Gitea #157〕)、`w-trade-backtest` ^1.1.35、`wsemi` ^1.9.61(Gitea #156 新增,供派工器遮罩錯誤輸出之 `maskDiagText`;Gitea #159 起另供評估器判定 `api.market` / `factor` / `series` 之 `bar` 之 `iseint`;**1.0.51 起宣告 ^1.9.73**,派工器改用其 `genDiagStreamMasker`〔串流遮罩器;排程第 486 項之使用端〕,`api.stat` 之 `bar` 同判 `iseint`;第 846 項起宣告 ^1.9.97,時間字串之曆法核對用 `istime`、文件日期用 `genClockTZ`;第 866 項起宣告 ^1.9.98,指定時點之台北日期用 `date2dayTZ`、已存時刻之檢查用 `istimeTZ` / `istimemsTZ`).
- 額度用盡即止所需:技能根之 `w-dispatch-ai` 須為含「免費池用盡時於數秒內終止並回 `errorType: 'quota'`」之版本(同期於該套件修正,為 1.0.95 起;見 README §4「節點額度用盡時之行為」);較舊之版本下備援用盡時仍空等至逾時(本套件之處置照常:逾時之失敗不標 `quota`).
- 派工器所需(R-RUN-18;1.0.83 之上、待發布,預計 1.0.84):技能根之 `w-dispatch-ai` 須 1.0.145 以上(取其 `orderGoKeys`、`agyGroupsOf`、`splitKeys`);較舊者 `makeDispatch` 同步拋、`checkQuota` 被拒,固定訊息 ⇒ 升本套件前先更新技能根之 `w-dispatch-ai`.`w-dispatch-ai` 另列於 `devDependencies`(只供測試之替身取其純函數).現況見 `state_RUNBT.md`.
- 輪內之暫停、接續與加派所需(R-RUN-19;在工作樹、待發布):`package.json` 之 `w-recursi` 為 ^1.0.56(取其 `cfg.resume`、`rsi.resumableRound`、`rsi.addToRound`、`expectRound`、`shouldPause`);現況與已知限制見 `state_RUNBT.md` §3、§5.
- 執行鎖、檔案之原子寫入與讀 JSON(2026-12-25;R-RUN-20、R-PKG-16;晚於 1.0.110):已實作,**評估器之指紋改變一次** ⇒ 全部專案升版後補算一次;新舊版不得同時對同一狀態根執行;現況見 `state_RUNBT.md`、`state_PKG.md`,升版見 `state_UPGRADE.md` 第 32 項.
- 資料之缺值、策略檔之門檻、費率、止盈與止損、評估紀錄之附寫、Markdown 內之外來文字、經驗檔之整理(2026-12-25;R-EV-63、R-RUN-20 ⑧、R-REC-56、R-REC-17;晚於 1.0.111):已實作,**評估器之指紋改變一次**(`src/cli/eval.mjs`、`src/eval/evalCore.mjs`、`ledger.mjs`、`unit.mjs`)⇒ 全部專案升版後補算一次;策略庫有缺值、費率不是 0.0005、或止盈止損不是以數值給者須重建帳本並重算節點;現況見 `state_EV2.md`、`state_RUNBT.md`、`state_REC2.md`,升版見 `state_UPGRADE.md` 第 33 項.
- 組成對照之時間誤差(2026-12-26;R-EV-64;晚於 1.0.111,與上一項同版):已實作,設定未給 `score.ladder1.timeP` 者既有各欄與判定不變;須 `w-statistic` 1.0.120 以上(`blockSumTest`、`signFlipMaxZ`);升版後之 `--mode fill` 一併補入既有節點之 `time`;發布前之複審所見(捨入殘差、完整週數、求解窗後段、幾何對照之核對、強制重算之待重試、不設之止盈止損於極小價格)已修;現況見 `state_EV2.md`,升版見 `state_UPGRADE.md` 第 34 項.
- 範圍參數與設定之鍵名給了而無效一律拋錯(ta1646;2026-12-27;R-EV-65;晚於 1.0.113):已實作,合法輸入之帳本、評估、樹與看板逐位不變,**評估器之指紋改變一次** ⇒ 升版後補算一次.設定檔各節不認得之鍵拒收(先以 `--mode status` 檢查);`endTime`、`limit`、`seriesDir`、`sym`、`opr`、`fromBar`、`toBar` 等給了而無效者拋錯;事件檔讀不到者不起輪;`--mode reverify` 一併重產共同儲存區;`--no-member` 與關閉成員穩健性時之補算不再移出強制重算之待重試;時間之寫法一律以 `istime` 判定;載入後帳本被重建者,其延後讀取之欄拋錯.改後全套 2172 通過 / 3 略過 / 0 失敗(22 分);改動行之變異皆已被殺,或判定為等價(`domain.mjs` 前緣改掛之後備訊息、`rsi.mjs` 加派錯誤訊息之只取首列:所能收到之訊息皆非空且為單行).現況見 `state_EV2.md`,升版見 `state_UPGRADE.md` 第 35 項.

## 2. 抽提時之改動(相對於來源專案)

| 項 | 內容 |
|---|---|
| 配置 | `lib/` → `src/`;`g_*.mjs` 之本體 → `src/cli/*.mjs`;通用工具 → `src/tools/*.mjs`;套件根留進入檔、參考設定、範例、臂目錄基底、合約(`contract/`) |
| 專案根 | `src/cfg.mjs`:由「以檔案位置推導」改為環境變數 `ARSI_ROOT`(進入檔設定)或工作目錄(R-PKG-3) |
| 專案接入 | 新增 `src/tools/initProject.mjs`(R-PKG-4) |
| 禁區規則 | 策略庫之專案名改由設定推得(`setGuardExtra` / `guardExtraOf`;另收 `settings.guard.forbidden`);迴圈驗證之程式與程式夾之樣式涵蓋 `src` 與安裝後之 `node_modules/w-trade-adaptivess/src`(R-PKG-5、R-PKG-6) |
| 任務書 | 「不得讀取迴圈驗證之原始碼」所寫之路徑改由 `texts.mjs` 以自身位置推得 |
| 輪末摘要 | `src/cli/rsi.mjs` 以套件內之位置起 `roundDigest`(不依賴專案之 `tools/` 進入檔) |
| 臂目錄基底 | `buildCatalog` 移至 `src/tools/`,輸出改以專案根定位;基底之名稱改為中性 |
| 合約 | 屬個別策略庫之數值(標的名、策略數、因子數)改為通用寫法;期間之日期與參考設定一致 |
| 聚合入口與範例 | 新增 `src/WTradeAdaptivess.mjs`、`g.mjs`(合成帳本;離線可跑) |

## 3. 各功能之現況

各列已依類型搬至上列「拆檔索引」之 `state_PKG.md`、`state_EV1.md`、`state_EV2.md`、`state_REC1.md`、`state_REC2.md`、`state_RUNBT.md`(各檔之 `## 3. 各功能之現況`;原文照搬,表頭同).

## 4. 測試

各項已搬至 `state_TEST.md`(原文照搬).

## 5. 已知缺口與待辦

各項已依類型搬至 `state_PKG.md`、`state_EV1.md`、`state_EV2.md`、`state_REC1.md`、`state_REC2.md`、`state_RUNBT.md`(各檔之 `## 5. 已知缺口與待辦`;原文照搬).

## 6. 使用端升版時要做的事

各項已搬至 `state_UPGRADE.md`(原文照搬).
