import assert from 'assert/strict'
import { spawn, spawnSync } from 'child_process'
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { syncBuiltinESMExports } from 'module'
import { acquireRunLock, peekRunLock } from '../src/arsi/runner.mjs'
import { waitRunEnd } from '../src/arsi/waitEnd.mjs'
import { FD_ROOT, NO_PID, makeTmp } from './tools/synthLedger.mjs'


//執行鎖之協定(規則 R-RUN-20): 同一把鎖任何時刻至多一方持有
//  ① 鎖檔名一出現即為完整內容(他行程不會把剛建立者誤判為損壞) ② 同時接手同一份殘留者只有一方取得 ③ 接手者中止所留之保護檔不擋住其後之取鎖
//  ④ 更新與釋放只動自己之鎖(以記號辨認) ⑤ 讀不到、剛建立而尚無內容者視為執行中 ⑥ 釋放時之鎖檔、放棄接手時之保護檔刪不掉者, 他程式關閉該檔後他行程即可接手, 不必等原行程結束
//  競態以真子行程(tools/lockStep.mjs)停在指定步驟重現; 讀寫錯誤以包裝本行程之 fs 重現(被測模組與 wsemi 皆於呼叫時才取 fs 之方法)
//  多行程隨機搶鎖之探測為 tools/lockStress.mjs(改了協定後另跑)
describe('執行鎖之協定(R-RUN-20)', function () {
    let t
    let fpLock
    let kids
    let restores
    let OTHER = 987654321 //假裝「另一個呼叫者」之 pid(只用於 opt.pid)
    let NULLS = { pid: null, startedAt: null, beatAt: null }
    let hash16 = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16)
    let guardOf = (text) => `${fpLock}.takeover.${hash16(text)}`
    let now = () => new Date().toISOString()
    let put = (o) => {
        let text = typeof o === 'string' ? o : JSON.stringify(o)
        fs.writeFileSync(fpLock, text)
        return text
    }
    let putDead = () => put({ pid: NO_PID, token: 'dead', startedAt: now(), beatAt: now() })
    let read = () => JSON.parse(fs.readFileSync(fpLock, 'utf8'))
    let names = () => fs.readdirSync(path.dirname(fpLock)).sort()
    //wrap, 暫換 fs 之方法(on 收原方法與引數); 各案結束一律還原
    let wrap = (op, on) => {
        let orig = fs[op]
        fs[op] = (...args) => on((...a) => orig.call(fs, ...a), ...args)
        restores.push(() => {
            fs[op] = orig
        })
    }
    let unwrap = () => {
        for (let f of restores.reverse()) {
            f()
        }
        restores = []
    }
    let fail = (code) => {
        throw Object.assign(new Error(code), { code })
    }
    let setProp = (obj, key, value) => {
        let d = Object.getOwnPropertyDescriptor(obj, key)
        Object.defineProperty(obj, key, { value, configurable: true, writable: true })
        restores.push(() => (d ? Object.defineProperty(obj, key, d) : delete obj[key]))
    }
    //clock, 可控之時鐘: 同步等待不實際等待, 只使經過時間前進(依序取 steps, 用完者照所求之毫秒數); 回所求毫秒數之序列。經過時間未前進而反覆取用者(改壞成不等待之迴圈)拋錯, 不懸置
    let clock = (steps = []) => {
        let t1 = 0
        let nIdle = 0
        let waits = []
        setProp(Atomics, 'wait', (cell, i, v, ms) => {
            if (waits.push(ms) > 1000) {
                fail('ENDLESS')
            }
            t1 += steps.length ? steps.shift() : ms
            nIdle = 0
            return 'timed-out'
        })
        setProp(performance, 'now', () => (++nIdle > 1000 ? fail('IDLE') : t1))
        return waits
    }
    //once, 於第一次以 fs 之某方法動到指定路徑之前先做 fn(其間他方完整走一段: 取鎖為同步函數, 於此呼叫即固定交錯之次序, 不靠時間)
    let once = (op, k, fp, fn) => {
        let isDone = false
        wrap(op, (orig, ...args) => {
            if (!isDone && args[k] === fp) {
                isDone = true
                fn()
            }
            return orig(...args)
        })
        return () => assert.equal(isDone, true, `未走到 ${op} ${path.basename(fp)}`)
    }
    //releaseHeld, 釋放時鎖檔刪不掉(他程式以不允許刪除之方式開著)⇒ 鎖檔留下就地改寫之內容; 回該內容
    let releaseHeld = (lock) => {
        let n = restores.length
        wrap('rmSync', (orig, ...args) => (args[0] === fpLock ? fail('EPERM') : orig(...args)))
        lock.release()
        for (let f of restores.splice(n).reverse()) {
            f()
        }
        return fs.readFileSync(fpLock, 'utf8')
    }
    //procsAs, 以替身回覆「列出行程」之子指令: on() 回 [[pid, 映像名], …], 或整個回傳物件(逾時、起不來者); 回各次呼叫之選項
    //  查名稱經 wsemi 之 execProcessList(同步模式), 於呼叫時才取 child_process 之 spawnSync; 輸出之格式同其所解析者: Windows 之映像名以 UTF-16 碼元列出, 其他平台為 ps 之列
    //  模組物件只供替換函數(逾時且已輸出一部分者無法以真行程重現); 本檔起子行程一律用上方具名匯入者, 使守門掃得到(R-OPS-1)
    let CP = process.getBuiltinModule('child_process')
    let listText = (rows) => {
        if (process.platform === 'win32') {
            return ['WSEMI-PROCLIST-BEGIN api', ...rows.map(([pid, name]) => `${pid} 1 134000000000000000 1000 10000 ${Array.from(name, (c) => c.charCodeAt(0)).join(',')}`), `WSEMI-PROCLIST-END ${rows.length}`].join('\r\n')
        }
        return rows.map(([pid, name]) => `${pid} 1 1000 00:00:01 Fri Jan  1 00:00:00 2027 ${name}\n`).join('')
    }
    let procsAs = (on) => {
        let orig = CP.spawnSync
        let opts = []
        CP.spawnSync = (prog, args, o) => {
            opts.push(o)
            let r = on()
            return Array.isArray(r) ? { status: 0, stdout: Buffer.from(listText(r)) } : r
        }
        syncBuiltinESMExports()
        restores.push(() => {
            CP.spawnSync = orig
            syncBuiltinESMExports()
        })
        return opts
    }
    //freeze, 固定現在時刻(只供與鎖檔內之時刻、修改時刻比對)
    let freeze = (ms) => setProp(Date, 'now', () => ms)
    let env = (o) => ({ ...process.env, LS_LOCK: fpLock, LS_STOP: '', LS_SIG: path.join(t.dir, 'sig'), LS_GO: path.join(t.dir, 'go'), ...o })
    let STEP = path.join(FD_ROOT, 'test', 'tools', 'lockStep.mjs')
    //takeOnce, 另一個行程取鎖一次(取後即結束): 回 { ok, why }
    let takeOnce = () => {
        let r = spawnSync(process.execPath, [STEP], { env: env({}), encoding: 'utf8', windowsHide: true, timeout: 60000 })
        assert.equal(r.status, 0, r.stderr)
        return JSON.parse(r.stdout)
    }
    //holdAt, 起一個行程並等它停在指定步驟; go() 放行並回其結果 { ok, why }
    let holdAt = async (stop) => {
        let p = spawn(process.execPath, [STEP], { env: env({ LS_STOP: stop }), windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'] })
        kids.push(p)
        let out = ''
        p.stdout.setEncoding('utf8')
        p.stdout.on('data', (d) => {
            out += d
        })
        let closed = new Promise((resolve) => p.on('close', resolve))
        while (!fs.existsSync(path.join(t.dir, 'sig'))) {
            assert.equal(p.exitCode, null, `未走到停留點 ${stop} 即結束: ${out}`)
            await new Promise((resolve) => setTimeout(resolve, 20))
        }
        return {
            pid: p.pid,
            go: async () => {
                fs.writeFileSync(path.join(t.dir, 'go'), '')
                assert.equal(await closed, 0)
                return JSON.parse(out)
            },
        }
    }
    beforeEach(() => {
        t = makeTmp('runLock20')
        fpLock = path.join(t.dir, 'logs', 'round.lock')
        fs.mkdirSync(path.dirname(fpLock))
        kids = []
        restores = []
    })
    afterEach(async () => {
        unwrap()
        for (let p of kids) {
            if (p.exitCode === null && p.signalCode === null) {
                let ended = new Promise((resolve) => p.on('exit', resolve))
                p.kill()
                await ended
            }
        }
        fs.rmSync(t.dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    })

    it('無鎖檔 ⇒ 查鎖為未執行、取鎖立即取得(先寫同夾之暫存檔),皆不等待', () => {
        let waits = clock()
        assert.deepEqual(peekRunLock(fpLock), { running: false, stale: false, ...NULLS })
        let puts = []
        wrap('writeFileSync', (orig, fp, text, o) => {
            puts.push([path.dirname(fp), /^round\.lock\.[0-9a-f-]{36}\.tmp$/.test(path.basename(fp)), o])
            return orig(fp, text, o)
        })
        let a = acquireRunLock(fpLock)
        assert.deepEqual(puts, [[path.dirname(fpLock), true, { flag: 'wx' }]])
        assert.deepEqual([a.ok, names()], [true, ['round.lock']])
        a.release()
        a.release() //重複釋放: 無鎖檔, 不動
        //核對記號之後、刪除之前已被他方移除 ⇒ 不重試, 亦不重建
        let b = acquireRunLock(fpLock)
        wrap('rmSync', (orig, ...args) => {
            if (args[0] === fpLock) {
                fs.unlinkSync(fpLock)
            }
            return orig(...args)
        })
        b.release()
        assert.deepEqual([names(), waits], [[], []])
    })

    describe('互斥(真子行程)', () => {
        it('甲停在鎖檔名第一次出現之後 ⇒ 乙得 running,恰甲取得', async () => {
            let a = await holdAt('appear')
            let seen = fs.readFileSync(fpLock, 'utf8')
            assert.deepEqual(takeOnce(), { ok: false, why: 'running' })
            assert.deepEqual(await a.go(), { ok: true, why: null })
            //鎖檔名出現時即為完整內容, 且乙未改動之
            let j = JSON.parse(seen)
            assert.deepEqual(Object.keys(j), ['pid', 'token', 'startedAt', 'beatAt'])
            assert.equal(j.pid, a.pid)
            assert.match(j.token, /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/)
            assert.equal(fs.readFileSync(fpLock, 'utf8'), seen)
            assert.deepEqual(names(), ['round.lock'], '未取得者不留檔')
        })

        it('殘留鎖:甲停在取代鎖檔之前 ⇒ 乙得 running,放行後甲取得', async () => {
            let text = putDead()
            let a = await holdAt('replace')
            assert.deepEqual(takeOnce(), { ok: false, why: 'running' })
            assert.equal(read().token, 'dead', '甲取代之前鎖檔仍為殘留者之內容(鎖檔名不出現空窗)')
            let guard = JSON.parse(fs.readFileSync(guardOf(text), 'utf8'))
            assert.deepEqual(await a.go(), { ok: true, why: null })
            assert.equal(read().pid, a.pid)
            assert.deepEqual(guard, { pid: a.pid, token: read().token }, '保護檔記取得者之 pid 與記號(下一層之檔名取自其原文, 須各方相異)')
            assert.deepEqual(names(), ['round.lock'])
        })

        it('殘留鎖:甲停在建保護檔之前 ⇒ 乙取得;放行後甲得 running', async () => {
            putDead()
            let a = await holdAt('guard')
            let b = acquireRunLock(fpLock)
            assert.equal(b.ok, true)
            assert.deepEqual(await a.go(), { ok: false, why: 'running' })
            assert.equal(read().pid, process.pid, '甲不得改動乙之鎖')
            assert.deepEqual(names(), ['round.lock'])
            b.release()
        })

        it('接手者中止所留之保護檔(其行程已不在)⇒ 仍可取得,夾內只剩鎖檔', () => {
            let text = putDead()
            fs.writeFileSync(guardOf(text), JSON.stringify({ pid: NO_PID, token: 'x' }))
            assert.deepEqual(takeOnce(), { ok: true, why: null })
            assert.deepEqual(names(), ['round.lock'])
        })

        it('同上而甲停在取代鎖檔之前 ⇒ 乙得 running 且兩層保護檔皆在;放行後甲取得', async () => {
            let guard = JSON.stringify({ pid: NO_PID, token: 'x' })
            let text = putDead()
            fs.writeFileSync(guardOf(text), guard)
            let a = await holdAt('replace')
            assert.deepEqual(takeOnce(), { ok: false, why: 'running' })
            assert.equal(fs.readFileSync(guardOf(text), 'utf8'), guard, '死者之保護檔不得清除')
            assert.equal(JSON.parse(fs.readFileSync(guardOf(guard), 'utf8')).pid, a.pid, '甲之保護檔')
            assert.deepEqual(await a.go(), { ok: true, why: null })
            assert.deepEqual(names(), ['round.lock'])
        })
    })

    //下列各案之交錯以巢狀呼叫重現(見 once): 乙停在某一步時, 丙完整取鎖一次; 兩方之 pid 以 opt.pid 給定
    describe('保護檔之持有者自行移除其保護檔(互斥)', () => {
        let C = OTHER + 1

        it('乙讀得第 1 層之原文後該層被移除(其持有者寫不進鎖檔而放棄)⇒ 乙、丙恰一方取得', () => {
            let text = putDead()
            let g1 = JSON.stringify({ pid: NO_PID, token: 'a' })
            fs.writeFileSync(guardOf(text), g1)
            clock()
            let c = null
            let isAt = [
                once('linkSync', 1, guardOf(g1), () => fs.rmSync(guardOf(text))),
                once('renameSync', 1, fpLock, () => {
                    c = acquireRunLock(fpLock, { pid: C })
                }),
            ]
            let b = acquireRunLock(fpLock, { pid: OTHER })
            unwrap()
            isAt.forEach((f) => f())
            assert.deepEqual([b.ok, c.ok, c.why], [true, false, 'running'])
            assert.deepEqual([read().pid, names()], [OTHER, ['round.lock']])
        })

        it('第 1 層已移除而第 2 層為死者所留(建成後、核對前即中止)⇒ 乙、丙恰一方取得(只核對前一層者看不出)', () => {
            let text = putDead()
            let g1 = JSON.stringify({ pid: NO_PID, token: 'a' })
            let g2 = JSON.stringify({ pid: NO_PID, token: 'd' })
            fs.writeFileSync(guardOf(text), g1)
            fs.writeFileSync(guardOf(g1), g2)
            clock()
            let c = null
            let isAt = [
                once('linkSync', 1, guardOf(g2), () => fs.rmSync(guardOf(text))),
                once('renameSync', 1, fpLock, () => {
                    c = acquireRunLock(fpLock, { pid: C })
                }),
            ]
            let b = acquireRunLock(fpLock, { pid: OTHER })
            unwrap()
            isAt.forEach((f) => f())
            assert.deepEqual([b.ok, c.ok, c.why], [true, false, 'running'])
            assert.deepEqual([read().pid, names()], [OTHER, ['round.lock']])
        })

        it('第 1 層為死者所留而第 2 層已移除 ⇒ 乙(建成第 3 層)、丙恰一方取得(只核對第 1 層者看不出)', () => {
            let text = putDead()
            let g1 = JSON.stringify({ pid: NO_PID, token: 'd' })
            let g2 = JSON.stringify({ pid: NO_PID, token: 'a' })
            fs.writeFileSync(guardOf(text), g1)
            fs.writeFileSync(guardOf(g1), g2)
            clock()
            let c = null
            let isAt = [
                once('linkSync', 1, guardOf(g2), () => fs.rmSync(guardOf(g1))),
                once('renameSync', 1, fpLock, () => {
                    c = acquireRunLock(fpLock, { pid: C })
                }),
            ]
            let b = acquireRunLock(fpLock, { pid: OTHER })
            unwrap()
            isAt.forEach((f) => f())
            assert.deepEqual([b.ok, c.ok, c.why], [true, false, 'running'])
            assert.deepEqual([read().pid, names()], [OTHER, ['round.lock']])
        })

        it('就地釋放之鎖檔:乙判定第 1 層已死之後,丙取得並再次就地釋放 ⇒ 乙、戊恰一方取得', () => {
            clock()
            let r1 = releaseHeld(acquireRunLock(fpLock, { pid: C }))
            let g1 = JSON.stringify({ pid: NO_PID, token: 'a' })
            fs.writeFileSync(guardOf(r1), g1)
            let [r2, e] = [null, null]
            let isAt = [
                once('linkSync', 1, guardOf(g1), () => {
                    r2 = releaseHeld(acquireRunLock(fpLock, { pid: C }))
                    once('renameSync', 1, fpLock, () => {
                        e = acquireRunLock(fpLock, { pid: C + 1 })
                    })
                }),
            ]
            let b = acquireRunLock(fpLock, { pid: OTHER })
            unwrap()
            isAt.forEach((f) => f())
            assert.notEqual(r2, r1, '就地釋放之內容各次相異(同一份原文不得再次出現)')
            assert.deepEqual([b.ok, e.ok, e.why], [true, false, 'running'])
            assert.deepEqual([read().pid, names()], [OTHER, ['round.lock']])
        })

        it('建成第 2 層後第 1 層之內容已非所判定者、讀不到 ⇒ 不取代,只移除自己之保護檔', () => {
            for (let how of ['other', 'busy']) {
                let text = putDead()
                let g1 = JSON.stringify({ pid: NO_PID, token: 'a' })
                let g1b = JSON.stringify({ pid: process.pid, token: 'c' })
                fs.writeFileSync(guardOf(text), g1)
                let waits = clock()
                let isAt = once('linkSync', 1, guardOf(g1), () => {
                    if (how === 'other') {
                        fs.writeFileSync(guardOf(text), g1b)
                    }
                    else {
                        wrap('readFileSync', (orig, ...args) => (args[0] === guardOf(text) ? fail('EBUSY') : orig(...args)))
                    }
                })
                let r = acquireRunLock(fpLock, { pid: OTHER })
                unwrap()
                isAt()
                assert.deepEqual(r, { ok: false, why: 'running', ...NULLS }, how)
                if (how === 'busy') {
                    assert.deepEqual(waits, [50, 50, 50], '讀不到(重試 3 次後)即得 running, 不重新判定')
                }
                assert.equal(fs.readFileSync(fpLock, 'utf8'), text, how)
                assert.equal(fs.readFileSync(guardOf(text), 'utf8'), how === 'other' ? g1b : g1, how)
                assert.deepEqual(names(), ['round.lock', path.basename(guardOf(text))], how)
                fs.rmSync(guardOf(text))
            }
        })
    })

    describe('保護檔', () => {
        it('所記為本方之 pid:非本行程正在進行之接手者(前一個同 pid 之行程中止所留)⇒ 立即接手;正在進行者 ⇒ 仍互斥', () => {
            for (let pid of [process.pid, NO_PID]) {
                let text = put({ pid, token: 'prev', startedAt: now(), beatAt: now() })
                fs.writeFileSync(guardOf(text), JSON.stringify({ pid: process.pid, token: 'prev2' }))
                let waits = clock()
                let r = acquireRunLock(fpLock)
                assert.deepEqual([r.ok, waits, names()], [true, [], ['round.lock']])
                r.release()
                unwrap()
            }
            let text = putDead()
            clock()
            let c = null
            let isAt = once('renameSync', 1, fpLock, () => {
                c = acquireRunLock(fpLock)
            })
            let b = acquireRunLock(fpLock)
            unwrap()
            isAt()
            assert.deepEqual([b.ok, c.ok, c.why, names()], [true, false, 'running', ['round.lock']])
            assert.notEqual(fs.readFileSync(fpLock, 'utf8'), text)
            b.release()
        })

        it('持有者仍在:每 50 毫秒重看、滿 1 秒得 running;不動其保護檔與鎖檔', () => {
            let text = putDead()
            let guard = JSON.stringify({ pid: process.pid, token: 'x' })
            fs.writeFileSync(guardOf(text), guard)
            //後一格: 經過 999 毫秒者仍等, 恰 1000 毫秒者不再等
            for (let [steps, nWait] of [[[], 20], [[999, 1], 2]]) {
                let nLook = 0
                wrap('readFileSync', (orig, ...args) => {
                    nLook += args[0] === guardOf(text) ? 1 : 0
                    return orig(...args)
                })
                let waits = clock(steps)
                let r = acquireRunLock(fpLock, { pid: OTHER })
                unwrap()
                assert.deepEqual(r, { ok: false, why: 'running', ...NULLS })
                assert.deepEqual(waits, Array(nWait).fill(50))
                assert.equal(nLook, nWait + 1)
            }
            assert.equal(fs.readFileSync(guardOf(text), 'utf8'), guard)
            assert.equal(fs.readFileSync(fpLock, 'utf8'), text)
            assert.deepEqual(names(), ['round.lock', path.basename(guardOf(text))])
        })

        it('其 pid 已被別的程式重用(isSameProgram 為否)⇒ 逾時後視為已中止而接手', () => {
            let text = putDead()
            let guard = JSON.stringify({ pid: process.pid, token: 'x' })
            fs.writeFileSync(guardOf(text), guard)
            let links = []
            wrap('linkSync', (orig, a, b) => {
                links.push(b)
                return orig(a, b)
            })
            let waits = clock()
            procsAs(() => [[OTHER, 'other.exe'], [process.pid, 'Mine.exe']])
            let asked = []
            let isSameProgram = (name) => {
                asked.push(name)
                return false
            }
            let r = acquireRunLock(fpLock, { pid: OTHER, isSameProgram })
            unwrap()
            assert.deepEqual([r.ok, waits.length], [true, 20])
            assert.deepEqual(asked, ['mine.exe'], '只查一次; 所查者為保護檔所記之 pid')
            assert.deepEqual(links, [fpLock, guardOf(text), guardOf(guard)])
            assert.equal(read().pid, OTHER)
            assert.deepEqual(names(), ['round.lock'])
        })

        it('等待期間鎖檔已換成他方之鎖、已移除(保護檔皆仍在),或保護檔已移除 ⇒ 立即重新判定', () => {
            for (let how of ['lock', 'gone', 'guard']) {
                let text = putDead()
                fs.writeFileSync(guardOf(text), JSON.stringify({ pid: process.pid, token: 'x' }))
                let nLook = 0
                wrap('readFileSync', (orig, ...args) => {
                    let s = orig(...args)
                    //第二次看保護檔之後, 他方完成(換成其鎖, 尚未移除保護檔; 或已用畢而釋放)或放棄(移除保護檔)
                    if (args[0] === guardOf(text) && ++nLook === 2) {
                        if (how === 'lock') {
                            put({ pid: process.pid, token: 'z', startedAt: 's', beatAt: now() })
                        }
                        else {
                            fs.rmSync(how === 'gone' ? fpLock : guardOf(text))
                        }
                    }
                    return s
                })
                let links = []
                wrap('linkSync', (orig, a, b) => {
                    links.push(b)
                    return orig(a, b)
                })
                let r = acquireRunLock(fpLock, { pid: OTHER })
                unwrap()
                assert(nLook <= 3, `${how}: 重看 ${nLook} 次`)
                assert.deepEqual(links, [fpLock, guardOf(text), fpLock, guardOf(text)].slice(0, how === 'guard' ? 4 : 3), `${how}: 不另建下一層`)
                assert.deepEqual([r.ok, r.pid], how === 'lock' ? [false, process.pid] : [true, undefined], how)
                fs.rmSync(fpLock)
                fs.rmSync(guardOf(text), { force: true })
            }
        })

        it('保護檔無持有者紀錄(寫到一半或已逾寬限之空檔)⇒ 接手;寬限內之空檔視為持有中', () => {
            for (let half of ['{"pid":', '']) {
                let text = putDead()
                fs.writeFileSync(guardOf(text), half)
                let old = new Date(Date.now() - 6000)
                fs.utimesSync(guardOf(text), old, old)
                let r = acquireRunLock(fpLock)
                assert.equal(r.ok, true, JSON.stringify(half))
                assert.deepEqual(names(), ['round.lock'])
                r.release()
            }
            let text = putDead()
            fs.writeFileSync(guardOf(text), '')
            let fut = new Date(Date.now() + 60000)
            fs.utimesSync(guardOf(text), fut, fut)
            clock()
            assert.equal(acquireRunLock(fpLock).why, 'running')
            unwrap()
            assert.equal(fs.readFileSync(fpLock, 'utf8'), text)
        })

        it('他方之保護檔於查看前已移除 ⇒ 自鎖檔重新判定,不另建下一層', () => {
            let text = putDead()
            let links = []
            wrap('linkSync', (orig, a, b) => (links.push(path.basename(b)) === 2 ? fail('EEXIST') : orig(a, b)))
            let waits = clock()
            let r = acquireRunLock(fpLock)
            assert.equal(r.ok, true)
            assert.deepEqual(links, ['round.lock', path.basename(guardOf(text)), 'round.lock', path.basename(guardOf(text))])
            assert.deepEqual([waits, names()], [[], ['round.lock']])
            r.release()
        })

        it('鎖檔與第一層保護檔皆為殘缺之同一內容 ⇒ 各層之檔名仍相異,可接手', () => {
            put('{"pid":')
            fs.writeFileSync(guardOf('{"pid":'), '{"pid":')
            let waits = clock()
            let r = acquireRunLock(fpLock)
            assert.equal(r.ok, true)
            assert.deepEqual([names(), waits], [['round.lock'], []])
            r.release()
        })

        it('接手後清除本鎖之全部保護檔與逾 1 小時之暫存檔殘留;檔名相近之他檔、1 小時內之暫存檔(他方可能正在使用)不動', () => {
            //三種暫存檔之名取自實際所用者: 建立鎖檔、建立保護檔(先寫暫存檔再硬連結)、改寫鎖檔(先寫暫存檔再改名)
            let tmps = []
            for (let k of ['linkSync', 'renameSync']) {
                wrap(k, (orig, a, b) => {
                    tmps.push(path.basename(a))
                    return orig(a, b)
                })
            }
            putDead()
            acquireRunLock(fpLock).release()
            unwrap()
            assert.equal(tmps.length, 3)
            assert.deepEqual(names(), [])
            let at = (f, ms) => {
                fs.writeFileSync(path.join(path.dirname(fpLock), f), 'x')
                fs.utimesSync(path.join(path.dirname(fpLock), f), new Date(ms), new Date(ms))
            }
            let T0 = 1700000000000
            //相近之名: 皆已逾 1 小時
            let h = '0123456789abcdef'
            let near = [
                `round.lock2.takeover.${h}`, `xround.lock.takeover.${h}`, `round.lock.takeover.${h.slice(1)}`, `round.lock.takeover.${h}0`, `round.lock.takeover.${h.toUpperCase()}`,
                `round.lock.takeover.${h}.aa.tmp`, 'round.lock.1-a-b.tmp', 'events.jsonl', 'round.pid', `round-lock.takeover.${h}`, `roundxlock.takeover.${h}`,
                `other.lock.takeover.${h}`, ...tmps.map((f) => `x${f}`), ...tmps.map((f) => `${f}.bak`), ...tmps.map((f) => f.replace('round.lock', 'other.lock')),
            ]
            for (let f of near) {
                at(f, T0 - 7200000)
            }
            //恰滿 1 小時者尚不清除
            for (let [ms, isLeft] of [[T0 - 3600000, true], [T0 - 3600001, false]]) {
                putDead()
                at(`round.lock.takeover.${h}`, T0)
                for (let f of tmps) {
                    at(f, ms)
                }
                freeze(T0)
                let r = acquireRunLock(fpLock)
                unwrap()
                assert.equal(r.ok, true)
                assert.deepEqual(names(), ['round.lock', ...near, ...(isLeft ? tmps : [])].sort())
                r.release()
            }
        })

        it('取代鎖檔寫不成 ⇒ running,鎖檔內容不變,只移除自己之保護檔(下層死者所留者仍在)', () => {
            let text = putDead()
            let g1 = JSON.stringify({ pid: NO_PID, token: 'a' })
            fs.writeFileSync(guardOf(text), g1)
            let own = null
            wrap('renameSync', (orig, a, b) => {
                if (b !== fpLock) {
                    return orig(a, b)
                }
                own = names().includes(path.basename(guardOf(g1)))
                return fail('EPERM')
            })
            clock()
            let r = acquireRunLock(fpLock)
            unwrap()
            assert.deepEqual([r, own], [{ ok: false, why: 'running', ...NULLS }, true])
            assert.equal(fs.readFileSync(fpLock, 'utf8'), text)
            assert.equal(fs.readFileSync(guardOf(text), 'utf8'), g1)
            assert.deepEqual(names(), ['round.lock', path.basename(guardOf(text))])
        })

        //giveUp, 本行程接手殘留之鎖而放棄(how: verify 核對時鎖檔讀不到; write 寫不進鎖檔), 其間他程式開著本行程之保護檔: ops 各方法對它之前 nFail 次失敗
        //  回 { r 取鎖之結果, text 鎖檔之原文, fpGuard, own 保護檔原本之內容, n 刪除保護檔之次數, waits 第一次刪除起之等待 }
        let giveUp = (how, ops, nFail) => {
            let text = putDead()
            let fpGuard = guardOf(text)
            let [own, n, i0] = [null, 0, 0]
            let waits = clock()
            wrap('linkSync', (orig, a, b) => {
                own = b === fpGuard ? fs.readFileSync(a, 'utf8') : own
                return orig(a, b)
            })
            wrap(how === 'verify' ? 'readFileSync' : 'renameSync', (orig, ...args) => (own !== null && args.includes(fpLock) ? fail('EBUSY') : orig(...args)))
            for (let op of ops) {
                let k = 0
                wrap(op, (orig, ...args) => {
                    if (args[0] !== fpGuard) {
                        return orig(...args)
                    }
                    if (op === 'rmSync' && n++ === 0) {
                        i0 = waits.length
                    }
                    return k++ < nFail ? fail('EPERM') : orig(...args)
                })
            }
            let r = acquireRunLock(fpLock)
            unwrap()
            return { r, text, fpGuard, own, n, waits: waits.slice(i0) }
        }

        it('放棄接手而自己之保護檔刪不掉 ⇒ 一時者每 50 毫秒重試至刪除;滿 1 秒仍不成者就地改寫為無持有者之內容,他程式關閉該檔後他行程即可取得(不必等本行程結束)', () => {
            for (let how of ['verify', 'write']) {
                let a = giveUp(how, ['rmSync'], 2)
                assert.deepEqual([a.r, a.n, a.waits], [{ ok: false, why: 'running', ...NULLS }, 3, [50, 50]], how)
                assert.deepEqual([fs.readFileSync(fpLock, 'utf8'), names()], [a.text, ['round.lock']], how)
                let b = giveUp(how, ['rmSync'], Infinity)
                assert.deepEqual([b.r, b.n, b.waits], [{ ok: false, why: 'running', ...NULLS }, 20, Array(20).fill(50)], how)
                assert.deepEqual(JSON.parse(fs.readFileSync(b.fpGuard, 'utf8')), { released: JSON.parse(b.own).token }, how)
                assert.deepEqual([fs.readFileSync(fpLock, 'utf8'), names()], [b.text, ['round.lock', path.basename(b.fpGuard)]], how)
                assert.deepEqual(takeOnce(), { ok: true, why: null }, how)
                assert.deepEqual(names(), ['round.lock'], how)
            }
        })

        it('放棄接手而自己之保護檔改寫亦不成、始終讀不到 ⇒ 不拋錯而得 running;本行程可再取得(該次接手已結束)', () => {
            for (let ops of [['rmSync', 'writeFileSync'], ['readFileSync']]) {
                let a = giveUp('write', ops, Infinity)
                assert.deepEqual(a.r, { ok: false, why: 'running', ...NULLS }, ops[0])
                assert.deepEqual([fs.readFileSync(a.fpGuard, 'utf8'), JSON.parse(a.own).pid], [a.own, process.pid], ops[0])
                let waits = clock()
                let r = acquireRunLock(fpLock)
                assert.deepEqual([r.ok, waits, names()], [true, [], ['round.lock']], ops[0])
                r.release()
                unwrap()
            }
        })

        it('殘留之鎖檔為唯讀 ⇒ 於持有保護檔之下解除唯讀後接手;解除不成、解除後仍寫不成 ⇒ running,移除自己之保護檔', () => {
            for (let how of ['ok', 'chmod', 'rename']) {
                let text = putDead()
                fs.chmodSync(fpLock, 0o444)
                //唯讀之檔不能被改名取代(Windows 之行為; 他平台亦以此重現)
                wrap('renameSync', (orig, a, b) => (b === fpLock && (how === 'rename' || !(fs.statSync(b).mode & 0o200)) ? fail('EPERM') : orig(a, b)))
                let held = []
                wrap('chmodSync', (orig, ...args) => {
                    held.push(names().includes(path.basename(guardOf(text))))
                    return how === 'chmod' ? fail('EPERM') : orig(...args)
                })
                clock()
                let r = acquireRunLock(fpLock)
                unwrap()
                assert.deepEqual([held, r.ok, names()], [[true], how === 'ok', ['round.lock']], how)
                fs.chmodSync(fpLock, 0o666)
                assert.equal(fs.readFileSync(fpLock, 'utf8') === text, how !== 'ok', how)
            }
            //不替換改名之行為(真檔)
            putDead()
            fs.chmodSync(fpLock, 0o444)
            let r = acquireRunLock(fpLock)
            assert.equal(r.ok, true)
            r.release()
            assert.deepEqual(names(), [])
        })

        it('取代鎖檔寫不成(占用;非唯讀)⇒ 加重試共 11 次後得 running,不改檔案屬性', () => {
            let text = putDead()
            let n = 0
            let nChmod = 0
            wrap('renameSync', (orig, a, b) => (b === fpLock ? (n++, fail('EPERM')) : orig(a, b)))
            wrap('chmodSync', (orig, ...args) => {
                nChmod++
                return orig(...args)
            })
            clock()
            let r = acquireRunLock(fpLock)
            unwrap()
            assert.deepEqual(r, { ok: false, why: 'running', ...NULLS })
            assert.deepEqual([n, nChmod], [11, 0], '首次加重試 10 次; 不改屬性')
            assert.equal(fs.readFileSync(fpLock, 'utf8'), text)
            assert.deepEqual(names(), ['round.lock'])
        })

        it('建成保護檔後鎖檔已非所判定之內容、已移除或讀不到 ⇒ 不取代,移除自己之保護檔', () => {
            for (let how of ['other', 'gone', 'busy']) {
                let text = putDead()
                let isDone = false
                wrap('linkSync', (orig, a, b) => {
                    let r = orig(a, b)
                    if (b === guardOf(text)) {
                        isDone = true
                        if (how === 'other') {
                            put({ pid: process.pid, token: 'z', startedAt: 's', beatAt: now() })
                        }
                        else if (how === 'gone') {
                            fs.rmSync(fpLock)
                        }
                    }
                    return r
                })
                if (how === 'busy') {
                    wrap('readFileSync', (orig, ...args) => (isDone && args[0] === fpLock ? fail('EBUSY') : orig(...args)))
                }
                let r = acquireRunLock(fpLock, { pid: OTHER })
                unwrap()
                assert.equal(isDone, true, how)
                assert.deepEqual([r.ok, r.pid], { other: [false, process.pid], gone: [true, undefined], busy: [false, null] }[how], how)
                assert.deepEqual(names(), ['round.lock'], how)
                assert.equal(read().token === 'z', how === 'other', how)
                fs.rmSync(fpLock)
            }
        })
    })

    describe('持有、心跳與釋放', () => {
        it('同一行程取兩次 ⇒ 第二次 running(附持有者資料),不影響第一次;釋放後可再取', () => {
            let a = acquireRunLock(fpLock)
            let s = fs.readFileSync(fpLock, 'utf8')
            let j = JSON.parse(s)
            assert.deepEqual(acquireRunLock(fpLock), { ok: false, why: 'running', pid: process.pid, startedAt: j.startedAt, beatAt: j.beatAt })
            assert.equal(fs.readFileSync(fpLock, 'utf8'), s)
            a.release()
            assert.deepEqual(names(), [])
            let b = acquireRunLock(fpLock)
            assert.equal(b.ok, true)
            assert.notEqual(read().token, j.token)
            //第一次之 release、beat 不動第二次之鎖
            let s2 = fs.readFileSync(fpLock, 'utf8')
            a.beat()
            a.release()
            assert.equal(fs.readFileSync(fpLock, 'utf8'), s2)
            b.release()
        })

        it('本行程仍持有者不因心跳逾時而為 stale', () => {
            let a = acquireRunLock(fpLock)
            put({ ...read(), beatAt: '2000-01-01T00:00:00.000Z' })
            assert.equal(acquireRunLock(fpLock).why, 'running')
            a.release()
        })

        it('鎖檔所記為本行程之 pid 而非本行程所持有(前一個同 pid 之行程所留)⇒ 接手', () => {
            put({ pid: process.pid, token: 'x', startedAt: now(), beatAt: now() })
            let r = acquireRunLock(fpLock)
            assert.equal(r.ok, true)
            r.release()
        })

        it('心跳:只改 beatAt,不就地改寫鎖檔(他行程不會讀到半份);記號不符者不動檔', () => {
            let a = acquireRunLock(fpLock)
            let j = { ...read(), beatAt: '2000-01-01T00:00:00.000Z' }
            put(j)
            let direct = []
            for (let op of ['openSync', 'writeFileSync', 'appendFileSync', 'truncateSync']) {
                wrap(op, (orig, ...args) => {
                    if (args[0] === fpLock) {
                        direct.push(op)
                    }
                    return orig(...args)
                })
            }
            a.beat()
            unwrap()
            assert.deepEqual(direct, [])
            assert.deepEqual({ ...read(), beatAt: null }, { ...j, beatAt: null })
            assert.notEqual(read().beatAt, j.beatAt)
            for (let s of [JSON.stringify({ ...j, token: 'z' }), '{壞掉']) {
                put(s)
                a.beat()
                a.release()
                assert.equal(fs.readFileSync(fpLock, 'utf8'), s)
            }
        })

        it('心跳寫不成 ⇒ 不拋錯、鎖檔內容不變', () => {
            let a = acquireRunLock(fpLock)
            let s = put({ ...read(), beatAt: '2026-01-01T00:00:00.000Z' }) //舊時刻: 與取得同一毫秒之心跳寫出之內容相同, 看不出是否寫入
            wrap('renameSync', () => fail('EPERM'))
            a.beat()
            unwrap()
            assert.equal(fs.readFileSync(fpLock, 'utf8'), s)
            assert.deepEqual(names(), ['round.lock'])
            a.release()
        })

        it('釋放時刪不掉 ⇒ 每 50 毫秒重試、滿 1 秒即返回且不拋;他程式關閉該檔後他行程即可取得(不必等本行程結束);一時刪不掉者重試後刪除', () => {
            //後一格: 經過 999 毫秒者再試一次, 恰 1000 毫秒者不再試
            for (let [steps, nTry] of [[[], 20], [[999, 1], 2]]) {
                let a = acquireRunLock(fpLock)
                let { token } = read()
                let k = 0
                wrap('rmSync', (orig, ...args) => (args[0] === fpLock ? (k++, fail('EPERM')) : orig(...args)))
                let waits = clock(steps)
                a.release()
                unwrap()
                assert.deepEqual([k, waits], [nTry, Array(nTry).fill(50)])
                assert.deepEqual(read(), { released: token })
            }
            let n = 0
            assert.equal(peekRunLock(fpLock).running, false)
            //他程式仍開著(改名亦不成)⇒ 接手方得 running, 鎖檔不變; 關閉後即可取得
            let text = fs.readFileSync(fpLock, 'utf8')
            wrap('renameSync', (orig, a, b) => (b === fpLock ? fail('EPERM') : orig(a, b)))
            clock()
            assert.deepEqual(acquireRunLock(fpLock, { pid: OTHER }), { ok: false, why: 'running', ...NULLS })
            unwrap()
            assert.deepEqual([fs.readFileSync(fpLock, 'utf8'), names()], [text, ['round.lock']])
            assert.deepEqual(takeOnce(), { ok: true, why: null })
            assert.deepEqual(names(), ['round.lock'])
            fs.rmSync(fpLock)

            let b = acquireRunLock(fpLock)
            wrap('rmSync', (orig, ...args) => (args[0] === fpLock && ++n < 3 ? fail('EBUSY') : orig(...args)))
            clock()
            b.release()
            unwrap()
            assert.deepEqual([n, names()], [3, []])
        })

        it('釋放時鎖檔一時讀不到 ⇒ 於同一個 1 秒內重試,讀得且為自己者才刪;始終讀不到 ⇒ 不拋、不動檔', () => {
            let left = 0
            let other = null
            wrap('readFileSync', (orig, ...args) => {
                if (args[0] === fpLock && left-- > 0) {
                    fail('EBUSY')
                }
                return args[0] === fpLock && other !== null ? other : orig(...args)
            })
            clock()
            let a = acquireRunLock(fpLock)
            left = 9 //每看一次讀 4 次(首次加重試 3 次)
            a.release()
            assert.deepEqual(names(), [])
            //讀得時已為他方之鎖 ⇒ 不刪
            let b = acquireRunLock(fpLock);
            [left, other] = [5, JSON.stringify({ pid: process.pid, token: 'z' })]
            b.release()
            assert.deepEqual(names(), ['round.lock']);
            [left, other] = [0, null]
            fs.rmSync(fpLock)
            //始終讀不到
            let c = acquireRunLock(fpLock)
            let text = fs.readFileSync(fpLock, 'utf8')
            left = Infinity
            c.release()
            unwrap()
            assert.deepEqual([fs.readFileSync(fpLock, 'utf8'), names()], [text, ['round.lock']])
        })

        it('連就地改寫亦不成 ⇒ 仍不拋錯;本行程可再取得', () => {
            let a = acquireRunLock(fpLock)
            for (let op of ['rmSync', 'writeFileSync']) {
                wrap(op, (orig, ...args) => (args[0] === fpLock ? fail('EPERM') : orig(...args)))
            }
            clock()
            a.release()
            unwrap()
            assert.equal(read().pid, process.pid)
            let b = acquireRunLock(fpLock)
            assert.equal(b.ok, true)
            b.release()
        })
    })

    describe('建立', () => {
        it('不支援硬連結之檔案系統 ⇒ 退為獨占建立,互斥照舊,暫存檔不留', () => {
            wrap('linkSync', () => fail('ENOTSUP'))
            let waits = clock()
            let a = acquireRunLock(fpLock)
            assert.equal(a.ok, true)
            assert.equal(acquireRunLock(fpLock, { pid: OTHER }).why, 'running')
            assert.deepEqual([names(), waits], [['round.lock'], []])
            a.release()
        })

        it('一時之占用錯誤(同名檔正在刪除)⇒ 重試;持續者與其他錯誤 ⇒ 拋原錯誤,暫存檔不留', () => {
            let n = 0
            let left = 0
            let code = 'EPERM'
            wrap('linkSync', () => fail('EPERM'))
            wrap('writeFileSync', (orig, ...args) => {
                if (args[0] !== fpLock) {
                    return orig(...args)
                }
                n++
                return left-- > 0 ? fail(code) : orig(...args)
            })
            let waits = clock()
            for (code of ['EPERM', 'EACCES', 'EBUSY']) {
                [n, left] = [0, 3]
                let a = acquireRunLock(fpLock)
                assert.deepEqual([a.ok, n], [true, 4], code)
                a.release();
                [n, left] = [0, 99]
                assert.throws(() => acquireRunLock(fpLock), { code })
                assert.equal(n, 4, code)
            }
            assert.deepEqual(waits, Array(18).fill(50));
            [code, n, left] = ['ENOSPC', 0, 99]
            assert.throws(() => acquireRunLock(fpLock), { code: 'ENOSPC' })
            assert.equal(n, 1, '非占用類不重試')
            assert.deepEqual(names(), [])
        })

        it('他方反覆取放而每次皆未讀到其鎖 ⇒ 重試有上限,得 running', () => {
            let n = 0
            wrap('linkSync', (orig, a, b) => (b === fpLock ? (n++, fail('EEXIST')) : orig(a, b)))
            assert.deepEqual(acquireRunLock(fpLock), { ok: false, why: 'running', ...NULLS })
            assert.equal(n, 20)
        })
    })

    describe('讀不到、空檔與殘缺', () => {
        it('空檔之修改時刻在將來或 5 秒內 ⇒ 取鎖與查鎖皆為執行中(pid 等為 null),不動檔;逾時 ⇒ 可接手', () => {
            put('')
            for (let ms of [60000, -2000]) {
                let at = new Date(Date.now() + ms)
                fs.utimesSync(fpLock, at, at)
                assert.deepEqual(acquireRunLock(fpLock), { ok: false, why: 'running', ...NULLS })
                assert.deepEqual(peekRunLock(fpLock), { running: true, stale: false, ...NULLS })
                assert.equal(fs.statSync(fpLock).size, 0)
            }
            //恰滿 5 秒即不再視為建立中
            fs.utimesSync(fpLock, 1700000000, 1700000000)
            freeze(1700000004999)
            assert.equal(peekRunLock(fpLock).running, true)
            freeze(1700000005000)
            assert.deepEqual(peekRunLock(fpLock), { running: false, stale: false, ...NULLS })
            unwrap()
            let r = acquireRunLock(fpLock)
            assert.equal(r.ok, true)
            r.release()
        })

        it('起跑包裝(launch)遇寬限內之空鎖檔、心跳逾時之鎖 ⇒ 不啟動、離開碼 3,訊息附持有者(無者寫「未知」)與最後心跳', () => {
            let fd = path.join(t.dir, 'rsi', 'logs')
            fs.mkdirSync(fd, { recursive: true })
            let e = { ...process.env, ARSI_ROOT: t.dir }
            delete e.ARSI_AGENT_ROLE
            let old = new Date(Date.now() - 25200000).toISOString()
            for (let [text, msg, reason, pid] of [
                ['', '未啟動: 已有執行中(pid 未知;自 未知)', 'running', null],
                [JSON.stringify({ pid: process.pid, token: 'x', startedAt: 's', beatAt: old }), `未啟動: 已有執行中(pid ${process.pid};自 s;心跳已逾時(最後 ${old}),疑似卡住,須人查明)`, 'lock-stale', process.pid],
            ]) {
                fs.writeFileSync(path.join(fd, 'round.lock'), text)
                let at = new Date(Date.now() + 60000)
                fs.utimesSync(path.join(fd, 'round.lock'), at, at)
                let r = spawnSync(process.execPath, [path.join(FD_ROOT, 'src', 'cli', 'launch.mjs'), 'round', '--', '-e', '0'], { cwd: t.dir, env: e, encoding: 'utf8', windowsHide: true, timeout: 60000 })
                assert.equal(r.status, 3, r.stdout + r.stderr)
                assert.equal(r.stdout.trim(), msg)
                let ev = JSON.parse(fs.readFileSync(path.join(fd, 'events.jsonl'), 'utf8').trim().split('\n').at(-1))
                assert.deepEqual([ev.event, ev.reason, ev.pid], ['skipped', reason, pid])
                assert.deepEqual(fs.readdirSync(fd).sort(), ['events.jsonl', 'round.lock'])
            }
        })

        it('鎖檔在而讀不到(EBUSY)⇒ 重試 3 次後兩函數皆為執行中,鎖檔不動;重試期間讀得者照其內容判定', () => {
            let text = putDead()
            let n = 0
            let left = 99
            wrap('readFileSync', (orig, ...args) => (args[0] === fpLock && (n++, left-- > 0) ? fail('EBUSY') : orig(...args)))
            let waits = clock()
            assert.deepEqual(peekRunLock(fpLock), { running: true, stale: false, ...NULLS })
            assert.equal(n, 4)
            assert.deepEqual(waits, [50, 50, 50])
            n = 0
            assert.deepEqual(acquireRunLock(fpLock), { ok: false, why: 'running', ...NULLS })
            assert.equal(n, 4);
            [n, left] = [0, 3]
            assert.deepEqual([peekRunLock(fpLock).running, n], [false, 4])
            unwrap()
            assert.equal(fs.readFileSync(fpLock, 'utf8'), text)
        })

        it('不可解析、無整數 pid、pid 為 0 ⇒ 查鎖為未執行,取鎖立即接手(不等寬限)', () => {
            for (let s of ['{壞掉', '[1]', 'null', '{"released":"x"}', '{"pid":"12"}', '{"pid":0,"token":"x"}']) {
                put(s)
                assert.deepEqual(peekRunLock(fpLock, { isSameProgram: () => true }), { running: false, stale: false, ...NULLS, pid: s.includes('"pid":0') ? 0 : null }, s)
                let r = acquireRunLock(fpLock, { isSameProgram: () => true })
                assert.equal(r.ok, true, s)
                r.release()
            }
        })
    })

    describe('選項與行程名稱', () => {
        it('staleMs、pid 收數字字串;無效者用預設', () => {
            let beat = new Date(Date.now() - 60000).toISOString()
            put({ pid: process.pid, token: 'x', startedAt: beat, beatAt: beat })
            let isSameProgram = () => true
            for (let [v, want] of [[1000, 'stale'], ['1000', 'stale'], ['abc', 'running'], [0, 'running'], [undefined, 'running'], ['3600000', 'running']]) {
                assert.equal(acquireRunLock(fpLock, { pid: OTHER, staleMs: v, isSameProgram }).why, want, `staleMs ${v}`)
                assert.equal(peekRunLock(fpLock, { staleMs: v, isSameProgram }).stale, want === 'stale', `staleMs ${v}`)
            }
            //預設 6 小時, 恰滿者未逾
            freeze(Date.now())
            for (let [ms, want] of [[21600000, 'running'], [21600001, 'stale']]) {
                let at = new Date(Date.now() - ms).toISOString()
                put({ pid: process.pid, token: 'x', startedAt: at, beatAt: at })
                assert.equal(acquireRunLock(fpLock, { pid: OTHER }).why, want, `${ms} 毫秒`)
                assert.equal(peekRunLock(fpLock).stale, want === 'stale', `${ms} 毫秒`)
            }
            //以 beatAt 判定, 無者用 startedAt, 皆無者不視為逾時
            let old = new Date(Date.now() - 25200000).toISOString()
            for (let [startedAt, beatAt, isStale] of [[old, now(), false], [old, undefined, true], [undefined, undefined, false]]) {
                put({ pid: process.pid, token: 'x', startedAt, beatAt })
                let info = { pid: process.pid, startedAt: startedAt || null, beatAt: beatAt || null }
                assert.deepEqual(acquireRunLock(fpLock, { pid: OTHER }), { ok: false, why: isStale ? 'stale' : 'running', ...info })
                assert.deepEqual(peekRunLock(fpLock), { running: true, stale: isStale, ...info })
            }
            unwrap()
            fs.rmSync(fpLock)
            let r = acquireRunLock(fpLock, { pid: String(OTHER) })
            assert.equal(read().pid, OTHER)
            r.release()
        })

        it('查行程名稱帶 10 秒時限、不開視窗;逾時、起不來、清單內無該 pid 或其名稱為空 ⇒ 視為仍持有,不接手;他程式 ⇒ 未執行;node(不分大小寫)⇒ 執行中', () => {
            put({ pid: process.pid, token: 'x', startedAt: 's', beatAt: 'b' })
            let free = { running: false, stale: false, pid: process.pid, startedAt: 's', beatAt: 'b' }
            let ret
            let opts = procsAs(() => ret)
            //逾時者可能已輸出一部分: 不採
            ret = { status: 0, stdout: Buffer.from(listText([[process.pid, 'other.exe']])), error: Object.assign(new Error('x'), { code: 'ETIMEDOUT' }) }
            assert.equal(acquireRunLock(fpLock, { pid: OTHER }).why, 'running')
            assert.equal(peekRunLock(fpLock).running, true)
            assert.deepEqual(opts.map((o) => [o.timeout, o.windowsHide]), [[10000, true], [10000, true]])
            for (let [rows, want] of [
                [{ status: null, error: Object.assign(new Error('x'), { code: 'ENOENT' }) }, { ...free, running: true }],
                [[[OTHER, 'other.exe']], { ...free, running: true }],
                [[[OTHER, 'other.exe'], [process.pid, '']], { ...free, running: true }],
                [[[OTHER, 'node.exe'], [process.pid, 'other.exe']], free],
                [[[OTHER, 'other.exe'], [process.pid, 'Node.EXE']], { ...free, running: true }],
            ]) {
                ret = rows
                assert.deepEqual(peekRunLock(fpLock), want, JSON.stringify(rows))
            }
        })

        it('查行程名稱之真實查詢(不用替身):鎖檔所記為執行中之 node ⇒ 所得為其映像名(查詢逾時者為 null),視為執行中', () => {
            put({ pid: process.pid, token: 'x', startedAt: 's', beatAt: 'b' })
            let asked = []
            let r = peekRunLock(fpLock, {
                isSameProgram: (name) => {
                    asked.push(name)
                    return true
                },
            })
            assert.equal(r.running, true)
            assert.equal(asked.length, 1)
            assert.ok([path.basename(process.execPath).toLowerCase(), null].includes(asked[0]), String(asked[0]))
            assert.equal(peekRunLock(fpLock).running, true)
        })

        it('Linux 上主執行緒名一律為 MainThread(Node 24 起):以執行檔名辨認 ⇒ node 為執行中、他程式為未執行;讀不到執行檔名者不能辨認 ⇒ 視為仍持有,不接手', () => {
            let text = put({ pid: process.pid, token: 'x', startedAt: 's', beatAt: 'b' })
            let link
            setProp(process, 'platform', 'linux')
            wrap('readFileSync', (orig, fp, ...args) => (fp === `/proc/${process.pid}/comm` ? 'MainThread\n' : orig(fp, ...args)))
            wrap('readlinkSync', (orig, fp) => (fp === `/proc/${process.pid}/exe` ? link() : fail('ENOENT')))
            procsAs(() => [[1, 'systemd'], [process.pid, 'MainThread']])
            for (let f of [() => '/usr/bin/node', () => '/opt/node-v26/bin/node (deleted)', () => fail('EACCES')]) {
                link = f
                assert.equal(peekRunLock(fpLock).running, true, String(f))
                assert.equal(acquireRunLock(fpLock, { pid: OTHER }).why, 'running', String(f))
                assert.equal(fs.readFileSync(fpLock, 'utf8'), text, '鎖檔未動')
            }
            link = () => '/usr/bin/python3.12'
            assert.equal(peekRunLock(fpLock).running, false)
        })
    })

    describe('等待一次執行結束(waitRunEnd)', () => {
        //run, 依序回放各次查鎖之結果; 事件於第 evAt 次讀取起出現
        let run = async (locks, evAt) => {
            let nRead = 0
            let nPeek = 0
            let seq = []
            let code = await waitRunEnd({
                fpEvents: 'e',
                fpLock: 'l',
                since: 0,
                timeoutMs: 1000,
                pollMs: 7,
                now: () => 0,
                sleep: async (ms) => seq.push(ms),
                readEvents: () => (++nRead >= evAt ? [{ at: now(), event: 'run-done' }] : []),
                peekRunLock: (...args) => {
                    assert.deepEqual(args, [path.resolve('l')], '相對路徑以呼叫當下之工作目錄定案(R-PKG-18)')
                    return { running: locks[Math.min(nPeek++, locks.length - 1)], pid: 1 }
                },
                existsSync: () => true,
                print: () => {},
            })
            return { code, nPeek, seq }
        }

        it('復查後鎖又為執行中 ⇒ 續等,其後之結束事件照常回報', async () => {
            assert.deepEqual(await run([true, false, true, true], 4), { code: 0, nPeek: 3, seq: [7, 1500, 7] })
        })

        it('復查後仍未執行 ⇒ 回 5;未曾見到執行中者不多查一次', async () => {
            assert.deepEqual(await run([true, false, false], 99), { code: 5, nPeek: 3, seq: [7, 1500] })
            assert.deepEqual(await run([false], 4), { code: 0, nPeek: 2, seq: [1500, 7, 1500] })
        })
    })
})
