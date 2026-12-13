// Only anonymous requests for public map data are eligible for offline use.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))
self.addEventListener('fetch', event => {
    const request = event.request,
        u = new URL(request.url)
    if (u.origin !== 'https://nadgames.com' || u.search) return
    const path = u.pathname
    if (!/^\/PHP\/Combat5\/(bl_Get(Map2|MapList2|Options)\.php|MapPreview\/[\w.-]+\.jpg)$/.test(path)) return
    event.respondWith(cached(request, path))
})
async function cached(request, path) {
    let key = location.origin + '/offline' + path
    if (request.method === 'POST') {
        const form = new URLSearchParams(await request.clone().text())
        if (form.get('username') || form.get('password') || form.get('name') ||
            Number(form.get('authorID')) || form.get('search') ||
            (form.get('author') && !/^Guest#\d+$/.test(form.get('author'))) ||
            (form.has('mode') && !['Popular', 'Latest'].includes(form.get('mode')))) return fetch(request)
        key += '?' + new URLSearchParams(['id', 'offset', 'mode', 'gameMode'].map(k => [k, form.get(k) || '']))
    } else if (request.method !== 'GET') return fetch(request)
    const cache = await caches.open('combat-v14-maps')
    try {
        const response = await fetch(request)
        const valid = response.ok && (path.endsWith('.jpg') ? response.headers.get('Content-Type') ?.startsWith('image/') :
            /^(\d+\|[^|]+\||[^?]+\?MapEditorMaintenance\|)/.test(await response.clone().text()))
        if (valid) {
            await cache.put(key, response.clone()).catch(() => {})
            return response
        }
        return await cache.match(key) || response
    } catch (error) {
        const saved = await cache.match(key)
        if (saved) return saved
        throw error
    }
}