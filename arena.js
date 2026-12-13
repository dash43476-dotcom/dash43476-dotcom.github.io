const {
    encode,
    decode,
    short,
    long
} = SFS

function lavaBlocks(data) {
    if (typeof data !== 'string') return []
    const vector = s => s ?.replace(/[()]/g, '').split(',').map(Number)
    const blocks = []
    for (const entry of data.split('/')) {
        const [kind, pos, rot, size, material] = entry.split('!')
        if (!/^lava\b/i.test(material || '') && !/^lava\b/i.test(kind)) continue
        const center = vector(pos),
            angles = vector(rot),
            scale = vector(size)
        if (![center, angles, scale].every(v => v ?.length === 3 && v.every(Number.isFinite))) continue
        const [x, y, z] = angles.map(a => a * Math.PI / 180)
        const [sx, sy, sz] = [x, y, z].map(Math.sin), [cx, cy, cz] = [x, y, z].map(Math.cos)
        const [w, h, d] = scale.map(n => Math.abs(n) / 2)
        blocks.push((px, py, pz) => {
            // Transform the player's feet into the cube's local Unity coordinates.
            const dx = px - center[0],
                dy = py - center[1] + 0.07,
                dz = pz - center[2]
            const a = cy * dx - sy * dz,
                b = sy * dx + cy * dz,
                c = cx * dy + sx * b
            return Math.abs(cz * a + sz * c) <= w + 0.03 && Math.abs(cz * c - sz * a) <= h + 0.08 && Math.abs(cx * b - sx * dy) <= d + 0.03
        })
    }
    return blocks
}

function checkLava(u, r) {
    if (!r.id || !(+u.vars.get('Health') ?.[2] > 0) || u.vars.get('TeamName') ?.[2] === 'Spectator') return
    const bytes = u.vars.get('Position') ?.[2] ?.Position ?.v
    if (bytes ?.length !== 14) return
    const map = r.vars.get('MapData') ?.[2]
    if (map !== r.mapData) {
        r.mapData = map;
        r.lava = lavaBlocks(map)
    }
    if (!r.lava ?.length || performance.now() < u.nextLava) return
    const v = new DataView(bytes.buffer, bytes.byteOffset, 14)
    if (!r.lava.some(hit => hit(v.getFloat32(2), v.getFloat32(6), v.getFloat32(10)))) return
    u.nextLava = performance.now() + 1200
    u.send(13, {
        c: 'DoDamage',
        r: r.id,
        p: {
            id: u.id,
            targetId: u.id,
            killerId: u.id,
            damage: 150,
            weaponName: 'Lava',
            vehicleId: ''
        }
    }, 1)
}

function arena(update) {
    let uid = 0,
        rid = 0
    const lobby = {
        id: 0,
        name: 'The Lobby',
        max: 150,
        vars: new Map(),
        users: new Set()
    }
    const rooms = new Map([
            [0, lobby]
        ]),
        clients = new Set()
    const roomInfo = r => [r.id, r.name, r.id ? 'games' : 'default', !!r.id, !!r.password, false,
        short(r.users.size), short(r.max), [...r.vars.values()], ...(r.id ? [short(0), short(0)] : [])
    ]
    const userInfo = u => [u.id, u.name, short(0), short(u.slot), [...u.vars.values()]]
    const broadcast = (group, ...args) => {
        for (const u of group) u.send(...args)
    }

    function count(r) {
        broadcast(clients, 1001, {
            r: r.id,
            uc: short(r.users.size),
            sc: short(0)
        })
        update([...rooms.values()].slice(1))
    }

    function leave(u) {
        const r = u.room
        if (!r) return
        r.users.delete(u)
        u.room = null
        broadcast(r.users, 1004, {
            r: r.id,
            u: u.id
        })
        u.send(1004, {
            r: r.id,
            u: u.id
        })
        if (r.id && !r.users.size) {
            rooms.delete(r.id)
            broadcast(clients, 1003, {
                r: r.id
            })
        }
        count(r)
    }

    function join(u, r, password) {
        if (!r || r.users.size >= r.max || r.password && password !== r.password)
            return u.send(4, {
                ec: short(20),
                ep: []
            })
        if (r === u.room) return
        leave(u)
        u.room = r
        u.nextLava = 0
        u.vars.delete('Position')
        u.slot = r.id ? 1 : 0
        while (u.slot && [...r.users].some(x => x.slot === u.slot)) u.slot++
            broadcast(r.users, 1000, {
                r: r.id,
                u: userInfo(u)
            })
        r.users.add(u)
        u.send(4, {
            r: roomInfo(r),
            ul: [...r.users].map(userInfo)
        })
        count(r)
    }

    function variables(map, rows) {
        for (const row of rows) {
            if (typeof row[0] !== 'string' || row[0].length > 100 || row.length > 6) continue
            if (+row[1] === 0) map.delete(row[0])
            else if (map.size < 160 || map.has(row[0])) map.set(row[0], row)
        }
    }
    return function connect(output) {
        const u = {
            id: ++uid,
            vars: new Map(),
            send: (...args) => output(encode(...args))
        }
        return {
            close() {
                clients.delete(u);
                u.send = () => {};
                leave(u)
            },
            receive(data) {
                const {
                    a,
                    p,
                    c
                } = decode(data), r = u.room
                if (+a === 0) return u.send(0, {
                    ct: 1000000,
                    ms: 512000,
                    tk: crypto.randomUUID().replaceAll('-', '')
                })
                if (+a === 1 && !clients.has(u)) {
                    u.name = typeof p.un === 'string' && p.un.length ? p.un.slice(0, 40) : 'Guest#' + u.id
                    clients.add(u)
                    return u.send(1, {
                        rs: short(0),
                        zn: 'BasicExamples',
                        un: u.name,
                        pi: short(0),
                        rl: [...rooms.values()].map(roomInfo),
                        id: u.id
                    })
                }
                if (!clients.has(u)) return
                if (+a === 4) return join(u, p.n ? [...rooms.values()].find(x => x.name === p.n) : rooms.get(+p.i), p.p)
                if (!r) return
                switch (+a) {
                    case 6:
                        {
                            if (r.id || typeof p.n !== 'string' || p.n.length > 512 || rooms.size > 40) return
                            const game = {
                                id: ++rid,
                                name: p.n,
                                password: p.p,
                                max: Math.min(32, Math.max(2, +p.mu || 12)),
                                vars: new Map(),
                                users: new Set()
                            }
                            variables(game.vars, p.rv)
                            rooms.set(game.id, game)
                            broadcast(clients, 6, {
                                r: roomInfo(game)
                            })
                            join(u, game, p.p)
                            break
                        }
                    case 7:
                        // SmartFox object messages target the other players. Chat echoes to its author.
                        for (const player of r.users) {
                            if (+p.t !== 4 || player !== u) player.send(7, { ...p,
                                r: r.id,
                                u: u.id
                            })
                        }
                        break
                    case 11:
                        variables(r.vars, p.vl)
                        broadcast(r.users, 11, {
                            r: r.id,
                            vl: p.vl
                        })
                        break
                    case 12:
                        variables(u.vars, p.vl)
                        broadcast(r.users, 12, {
                            u: u.id,
                            vl: p.vl
                        })
                        if (p.vl.some(row => row[0] === 'Position')) checkLava(u, r)
                        break
                    case 13:
                        {
                            const now = Math.floor(performance.now() * 100)
                            const reply = (cmd, params, group = [u]) => broadcast(group, 13, {
                                c: cmd,
                                r: r.id,
                                p: params
                            }, 1)
                            if (p.c === 'GetTime') reply('GetTime', {
                                Time: long(now),
                                time: long(now),
                                Time2: long(now)
                            })
                            else if (p.c === 'SendRemainingTime') {
                                // Unity stores 100,000 ticks per second and expects whole seconds here.
                                const left = long(Math.max(0, Math.ceil((Number(p.p.EndTime.v) - now) / 100000)))
                                reply('GetRemainingTime', {
                                    Time: left,
                                    time: left,
                                    Time2: left,
                                    EndTime: left,
                                    remaining: left
                                })
                            } else if (r.id) reply(p.c, { ...p.p,
                                id: u.id
                            }, r.users)
                            break
                        }
                    case 14:
                        leave(u);
                        break
                    case 29:
                        u.send(29, {});
                        break
                    default:
                        console.debug('SFS', +c, +a, Object.keys(p))
                }
            }
        }
    }
}