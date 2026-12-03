//以指定之時刻取代「現在」(測試用): 全域 Date 換為子類 —— 無引數之建構與 Date.now 回自該起點起算之時刻(照常前進), 其餘行為不變; 回傳還原函數
//  不用凍結之假時鐘: 受測流程內有以經過時間判定之迴圈, 時間停住會懸置
let fakeClock = (iso) => {
    let Real = globalThis.Date
    let off = Real.parse(iso) - Real.now()
    if (!Number.isFinite(off)) {
        throw new Error(`fakeClock: invalid iso ${iso}`)
    }
    class Fake extends Real {
        constructor(...a) {
            if (a.length === 0) {
                super(Real.now() + off)
            }
            else {
                super(...a)
            }
        }

        static now() {
            return Real.now() + off
        }

        //換上子類之前建立之 Date 仍須通過 instanceof Date
        static [Symbol.hasInstance](v) {
            return v instanceof Real
        }
    }
    globalThis.Date = Fake
    return () => {
        globalThis.Date = Real
    }
}


export { fakeClock }
