const statusNode = document.querySelector('#status')
const group = location.hash.slice(1)
const guest = /^[0-9a-f]{32}$/.test(group)
const key = guest ? group : crypto.randomUUID().replaceAll('-', '')
const peers = new Map()
let games = [],
    connected = false,
    advertise = !guest,
    client, guestSocket

function showStatus() {
    statusNode.textContent = guest && !connected ? 'Conectando...' : ''
}
let started = false
const host = arena(rooms => {
    games = rooms;
    announce()
})
const ws = window.WebSocket
let loginAccepted = false
let authenticatedUsername = ''
let authenticatedProfilePromise = Promise.resolve(null)
let activeSocket
// A local display name never grants account privileges or modifies the remote profile.
const aliasKey = 'combat-v14-alias'
async function loadOfficialProfile(credentials) {
    const response = await fetch('https://combatonline2.com/content/_PHP/Login.php', {
        method: 'POST',
        headers: {
            Accept: 'text/plain',
            'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: new URLSearchParams(credentials).toString(),
        cache: 'no-store'
    })
    if (!response.ok) throw Error('HTTP ' + response.status)
    const fields = (await response.text()).trim().split('|')
    if (fields[0] !== 'Login Done' || fields.length < 8) throw Error('Perfil oficial no válido')
    const [userIdText, role, username, avatarId, killsText, deathsText, xpText, country, region] = fields.slice(1)
    const userId = Number(userIdText)
    if (!Number.isSafeInteger(userId) || !role ||
        typeof username !== 'string' ||
        username.toLowerCase() !== credentials.name.toLowerCase() ||
        (avatarId !== '' && !/^[A-Za-z0-9_-]{1,64}$/.test(avatarId))) {
        throw Error('Perfil público no válido')
    }
    const numberOrZero = value => /^\d+$/.test(value) ? Number(value) : 0
    return {
        username,
        userId,
        role,
        avatarUrl: avatarId ?
            `https://combatonline2.com/content/images/avatars/upload/${avatarId}.jpg` : '',
        kills: numberOrZero(killsText),
        deaths: numberOrZero(deathsText),
        xp: numberOrZero(xpText),
        country: country || '',
        region: region || ''
    }
}
window.addEventListener('keydown', event => {
    if (event.key !== 'F2' || event.repeat || activeSocket ?.inGame) return
    event.preventDefault()
    const value = prompt('Nombre local para jugar. Déjalo vacío para volver a invitado.', sessionStorage.getItem(aliasKey) || '')
    if (value === null) return
    const name = value.replace(/[<>|\x00-\x1f]/g, '').trim().slice(0, 24)
    if (name) sessionStorage.setItem(aliasKey, name)
    else sessionStorage.removeItem(aliasKey)
    location.reload()
})
class UnitySocket {
    readyState = 0
    constructor() {
        console.log('[probe] socket new guest=' + guest)
        started = true
        activeSocket ?.close()
        activeSocket = this
        if (guest) {
            guestSocket = this
            if (connected) this.open()
        } else {
            this.client = host(data => this.deliver(data));
            this.open()
        }
    }
    open() {
        this.readyState = 1
        // A real WebSocket fires open after the constructor returns.
        setTimeout(() => {
            if (this.readyState === 1) this.onopen ?.({})
        }, 0)
    }
    deliver(data) {
        if (this.readyState !== 1) return
        try {
            const buffer = data instanceof ArrayBuffer ? data : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
            const packet = decode(buffer)
            console.log('[probe] in', +packet.a, +packet.a === 13 ? packet.p.c : JSON.stringify(packet.p).slice(0, 160))
        } catch (error) {
            console.log('[probe] in decode', error.message)
        }
        this.onmessage ?.({
            data: new Blob([data])
        })
    }
    send(data) {
        if (this.readyState !== 1) return
        const packet = decode(data)
        if (+packet.a === 4) this.inGame = packet.p.n !== 'The Lobby' && +packet.p.i !== 0
        if (+packet.a === 6) this.inGame = true
        console.log('[probe] out', +packet.a, +packet.a === 13 ? packet.p.c : JSON.stringify(packet.p).slice(0, 160))
        if (+packet.a === 13 && packet.p.c === 'GetSecureLoginInfo') {
            const {
                username
            } = packet.p.p
            const account = authenticatedUsername || this.account ?.trim() || ''
            const accepted = loginAccepted && typeof username === 'string' && username.trim() &&
                username.trim().toLowerCase() === account.toLowerCase()
            void this.sendSecureLoginInfo(packet, account, accepted).catch(error => {
                console.error('No se pudo responder a GetSecureLoginInfo', error)
            })
            return
        }
        if (+packet.a === 1) {
            this.account = packet.p.un
            const displayName = authenticatedUsername || this.account || sessionStorage.getItem(aliasKey) || ''
            data = encode(1, {
                un: displayName,
                zn: 'BasicExamples',
                pw: '',
                p: {
                    pass: ''
                }
            }).buffer
        }
        if (guest) {
            client.sendFrame(data)
        } else this.client.receive(data)
    }
    async sendSecureLoginInfo(packet, account, accepted) {
        if (window.__noAuto) return
        let avatar = ''
        let officialProfile = null
        if (accepted) {
            officialProfile = await authenticatedProfilePromise
            if (!officialProfile) {
                statusNode.textContent = 'Cuenta validada; no se pudieron cargar los datos del perfil.'
            } else if (officialProfile.avatarUrl) {
                avatar = officialProfile.avatarUrl
            }
        }
        const profile = accepted ? {
            result: 'Login Done',
            Username: officialProfile ?.username || account,
            Email: '',
            user_id: officialProfile ?.userId || 0,
            user_role: officialProfile ?.role || 'Player',
            user_unread_privmsg: 0,
            user_avatar: avatar,
            c5Score: officialProfile ?.xp || 0,
            c5Gold: 0,
            c5Clan: '',
            isRegistred: true,
            c5Premium: 0,
            user_ban: '',
            user_ban_reason: '',
            user_ban_time: '0',
            user_ban_end: '0',
            ban: '',
            ban_reason: '',
            ban_time: '0',
            ban_end: '0',
            banReason: '',
            banEnd: '0',
            isBanned: false,
            user_banned: false,
            banned: false,
            reason: '',
            remaining: '0',
            user_remaining: '0'
        } : {
            result: 'login error'
        }
        this.deliver(encode(13, {
            c: packet.p.c,
            r: packet.p.r,
            p: profile
        }, 1))
        if (accepted) this.deliver(encode(13, {
            c: 'Login Done',
            r: packet.p.r,
            p: profile
        }, 1))
    }
    close() {
        console.log('[probe] socket close state=' + this.readyState)
        if (this.readyState === 3) return
        this.readyState = 3
        this.client ?.close()
        if (guest && connected && client.readyState === 'open') client.send('reconnect')
        // A real WebSocket fires close after the current task.
        setTimeout(() => this.onclose ?.({
            code: 1000,
            reason: '',
            wasClean: true
        }), 0)
    }
}
window.__profile = profile => activeSocket ?.deliver(encode(13, {
    c: 'GetSecureLoginInfo',
    r: -1,
    p: profile
}, 1))
window.WebSocket = new Proxy(ws, {
    construct(target, args) {
        console.log('[probe] ws request ' + args[0])
        if (new URL(args[0], location.href).pathname === '/websocket') return new UnitySocket()
        return new target(...args)
    }
})
const nativeSend = XMLHttpRequest.prototype.send
XMLHttpRequest.prototype.send = function(body) {
    if (this.loginRequest) {
        let fields
        if (body instanceof FormData) fields = body
        else if (body instanceof URLSearchParams) fields = body
        else if (typeof body === 'string') fields = new URLSearchParams(body)
        else if (body instanceof ArrayBuffer) fields = new URLSearchParams(new TextDecoder().decode(body))
        else if (ArrayBuffer.isView(body)) fields = new URLSearchParams(new TextDecoder().decode(body))
        const name = fields ?.get('name')
        const password = fields ?.get('password')
        const hash = fields ?.get('hash')
        this.loginFields = typeof name === 'string' && typeof password === 'string' && typeof hash === 'string' ? {
            name: name.trim(),
            password,
            hash
        } : null
    }
    return nativeSend.call(this, body)
}
const openRequest = XMLHttpRequest.prototype.open
XMLHttpRequest.prototype.open = function(method, url, ...rest) {
    const u = new URL(url, location.href)
    const gameHost = u.hostname === 'nadgames.com' || u.hostname === 'www.nadgames.com'
    this.loginRequest = gameHost && u.pathname === '/PHP/Combat5/bl_Login_new.php'
    if (this.loginRequest) {
        loginAccepted = false
        authenticatedUsername = ''
        authenticatedProfilePromise = Promise.resolve(null)
        this.loginFields = null
        this.addEventListener('load', () => {
            const result = this.response instanceof ArrayBuffer ? new TextDecoder().decode(this.response) : this.response
            loginAccepted = this.status === 200 && typeof result === 'string' && /^Login Done(?:\||$)/.test(result.trim())
            if (loginAccepted) {
                const credentials = this.loginFields
                this.loginFields = null
                if (!credentials) {
                    loginAccepted = false
                    console.error('Login oficial aceptado, pero no se capturaron los campos del formulario.')
                    return
                }
                authenticatedUsername = credentials.name
                if (activeSocket) activeSocket.account = authenticatedUsername
                authenticatedProfilePromise = loadOfficialProfile(credentials).catch(error => {
                    console.warn('No se pudo cargar el perfil oficial', error)
                    return null
                })
            }
        }, {
            once: true
        })
        this.addEventListener('loadend', () => {
            this.loginFields = null
        }, {
            once: true
        })
    }
    if (gameHost) {
        if (this.loginRequest) url = 'https://nadgames.com/PHP/Combat5/bl_Login_new.php'
        if (u.pathname.endsWith('/bl_GetServerList2.php')) url = '/servers'
        if (u.pathname.endsWith('/bl_UpdateServerPlayers.php')) {
            method = 'GET';
            url = '/noop'
        }
        if (u.pathname === '/AssetBundles/CombatOnline/assets') url = '/assets'
    }
    return openRequest.call(this, method, url, ...rest)
}


// Discover a shared Unity lobby while WebGL loads. Never interrupt a running game.
const discovery = new BroadcastChannel('combat-v14-lobby')

function discover(id) {
    if (guest || started || id === key || !/^[a-f0-9]{32}$/.test(id) || sessionStorage.getItem('failedHost') === id) return
    started = true
    location.replace(location.pathname + '#' + id)
    location.reload()
}
discovery.onmessage = ({
    data
}) => {
    if (data === 'find') {
        if (!guest && started) discovery.postMessage(key)
    } else discover(data)
}
if (!guest && !window.__noDiscover) discovery.postMessage('find')
const directory = nostrDirectory(({
    roomId,
    value
}) => {
    if (!window.__noDiscover && value.title) discover(roomId)
}, () => {
    if (games.length) announce()
})

function announce(clear = false) {
    if (!advertise) return
    const game = games.find(r => !r.password)
    if (!game && !announced) return
    try {
        announced = !!game && !clear
        directory.publish(key, {
            title: announced ? 'Combat Online' : ''
        })
    } catch {}
}
let announced = false
setInterval(() => {
    if (games.length) announce()
}, 25000)
if (guest) setTimeout(() => {
    if (!connected) {
        sessionStorage.setItem('failedHost', key)
        location.replace(location.pathname)
    }
}, 16000)

// Same protocol for local tabs and remote peers. Only signaling uses Nostr.
const bus = new BroadcastChannel('unity-' + key),
    localId = crypto.randomUUID()
const signal = nostrSignal('unity-v14-' + key, !guest, message => handle(message, false), () => {})

function relay(id, type, value, local) {
    if (local) bus.postMessage({
        id: localId,
        to: id,
        type,
        value
    })
    else signal.send(id, type, value)
}
bus.onmessage = ({
    data
}) => {
    if (!data.to || data.to === localId) handle(data, true)
}
const invite = () => relay(null, 'invite', null, true)
if (guest) {
    invite();
    const retry = setInterval(() => connected ? clearInterval(retry) : invite(), 3000)
}

function handle({
    type,
    id,
    value
}, local) {
    if (guest && type !== 'offer' || !guest && !['invite', 'answer'].includes(type)) return
    if (type === 'answer') {
        const pc = peers.get(id) ?.pc
        if (pc ?.signalingState === 'have-local-offer') pc.setRemoteDescription(value).catch(console.warn)
        return
    }
    if (guest && peers.size || peers.size >= 32) return
    const old = peers.get(id)
    if (old) {
        if (old.pc.localDescription && old.channel ?.readyState !== 'open') relay(id, 'offer', old.pc.localDescription, local)
        return
    }
    const pc = new RTCPeerConnection({
        iceServers: local ? [] : [{
            urls: 'stun:stun.cloudflare.com:3478'
        }]
    })
    const peer = {
        pc
    }
    peers.set(id, peer)

    function drop() {
        if (peers.get(id) !== peer) return
        peers.delete(id)
        pc.close()
        peer.session ?.close()
        if (guest && connected) {
            connected = false;
            guestSocket ?.close();
            sessionStorage.setItem('failedHost', key);
            location.replace(location.pathname)
        }
        showStatus()
    }
    setTimeout(() => {
        if (peer.channel ?.readyState !== 'open') drop()
    }, 22000)
    pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed') drop()
    }

    function attach(channel) {
        channel.binaryType = 'arraybuffer'
        peer.channel = channel
        // Ordered chunks keep large Unity maps below browser SCTP message limits.
        let pending, offset = 0
        channel.sendFrame = data => {
            if (data.byteLength > 512000) throw Error('Mapa demasiado grande')
            for (let i = 0; i < data.byteLength; i += 16384) channel.send(data.slice(i, i + 16384))
        }
        const output = data => {
            if (channel.readyState === 'open' && channel.bufferedAmount < 4194304) channel.sendFrame(data)
        }
        channel.onclose = drop
        channel.onopen = () => {
            if (guest) {
                client = channel;
                connected = true;
                guestSocket ?.open()
            } else peer.session = host(output)
            showStatus()
        }
        channel.onmessage = ({
            data
        }) => {
            try {
                if (!guest && data === 'reconnect') {
                    peer.session.close()
                    peer.session = host(output)
                    return
                }
                if (!(data instanceof ArrayBuffer) || data.byteLength > 512000) throw Error('Paquete inválido')
                if (!pending) {
                    const header = new DataView(data)
                    const size = header.getUint8(0) === 136 ? header.getUint32(1) + 5 : header.getUint16(1) + 3
                    if (size > 512000 || size < data.byteLength) throw Error('Invalid SFS size')
                    if (size > data.byteLength) pending = new Uint8Array(size)
                }
                if (pending) {
                    pending.set(new Uint8Array(data), offset)
                    offset += data.byteLength
                    if (offset < pending.length) return
                    data = pending.buffer
                    pending = null
                    offset = 0
                }
                if (guest) guestSocket ?.deliver(data)
                else peer.session.receive(data)
            } catch (error) {
                console.warn(error);
                drop()
            }
        }
    }
    async function negotiate() {
        if (guest) {
            pc.ondatachannel = e => attach(e.channel)
            await pc.setRemoteDescription(value)
        } else attach(pc.createDataChannel('unity'))
        await pc.setLocalDescription()
        if (pc.iceGatheringState !== 'complete') await new Promise(resolve => {
            pc.onicegatheringstatechange = () => {
                if (pc.iceGatheringState === 'complete') resolve()
            }
            setTimeout(resolve, 3000)
        })
        relay(id, guest ? 'answer' : 'offer', pc.localDescription, local)
    }
    negotiate().catch(error => {
        console.warn(error);
        drop()
    })
}
window.addEventListener('pagehide', () => {
    if (advertise) announce(true)
    discovery.close();
    directory.close();
    signal.close();
    bus.close()
    for (const peer of peers.values()) peer.pc.close()
})

// The self-hosted Unity export has no portal SDK or ad provider.
let portalObject
window.initPokiBridge = name => {
    portalObject = name
    setTimeout(() => gameInstance.SendMessage(name, 'adblock', 'true'), 0)
}
window.commercialBreak = () => setTimeout(() => gameInstance.SendMessage(portalObject, 'commercialBreakCompleted'), 0)
window.rewardedBreak = () => setTimeout(() => gameInstance.SendMessage(portalObject, 'rewardedBreakCompleted', 'false'), 0)
window.PokiSDK = new Proxy({}, {
    get: () => () => {}
})
navigator.serviceWorker ?.register('/cache.js').catch(console.warn)