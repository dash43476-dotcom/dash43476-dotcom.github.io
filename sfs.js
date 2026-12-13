// Unity v14 uses SmartFox binary frames. Preserve numeric types when relaying variables.
const SFS = (() => {
    const utf = new TextEncoder(),
        text = new TextDecoder()
    const number = (t, v) => ({
        t,
        v,
        valueOf() {
            return this.v
        }
    })
    const byte = v => number(2, v),
        short = v => number(3, v),
        long = v => number(5, v)

    function encode(a, p, c = 0) {
        const bytes = [128, 0, 0],
            temp = new DataView(new ArrayBuffer(8))

        function u16(n) {
            bytes.push(n >> 8, n & 255)
        }

        function str(s) {
            const b = utf.encode(s)
            if (b.length > 65535) throw Error('Cadena demasiado larga')
            u16(b.length)
            for (const x of b) bytes.push(x)
        }

        function write(x) {
            if (x == null) return bytes.push(0)
            if (typeof x === 'string') {
                bytes.push(8);
                return str(x)
            }
            if (typeof x === 'boolean') return bytes.push(1, +x)
            if (Array.isArray(x)) {
                bytes.push(17);
                u16(x.length);
                return x.forEach(write)
            }
            if (typeof x === 'number') x = number(4, x)
            if (Object.hasOwn(x, 'valueOf')) {
                const {
                    t,
                    v
                } = x
                bytes.push(t)
                if (t >= 9 && t <= 16 && t !== 10) {
                    for (const b of v) bytes.push(b)
                    return
                }
                if (t === 10) {
                    temp.setUint32(0, v.length)
                } else if (t === 5) temp.setBigInt64(0, BigInt(v))
                else temp[['', '', 'setInt8', 'setInt16', 'setInt32', '', 'setFloat32', 'setFloat64'][t]](0, v)
                for (let i = 0; i < ([0, 0, 1, 2, 4, 8, 4, 8][t] || 4); i++) bytes.push(temp.getUint8(i))
                if (t === 10)
                    for (const b of v) bytes.push(b)
                return
            }
            bytes.push(18);
            u16(Object.keys(x).length)
            for (const [k, v] of Object.entries(x)) {
                str(k);
                write(v)
            }
        }
        write({
            p,
            a: short(a),
            c: byte(c)
        })
        const n = bytes.length - 3
        if (n > 65535) bytes.splice(0, 3, 136, n >>> 24, n >>> 16, n >>> 8, n)
        else {
            bytes[1] = n >> 8;
            bytes[2] = n
        }
        return new Uint8Array(bytes)
    }

    function decode(data) {
        const d = new DataView(data),
            flag = d.getUint8(0)
        let i = flag === 136 ? 5 : 3
        if (![128, 136].includes(flag) || data.byteLength > 512000 ||
            (i === 5 ? d.getUint32(1) : d.getUint16(1)) !== data.byteLength - i) throw Error('Trama SFS inválida')

        function u16() {
            i += 2;
            return d.getUint16(i - 2)
        }

        function str() {
            const n = u16();
            i += n;
            return text.decode(new Uint8Array(data, i - n, n))
        }

        function read(depth = 0) {
            if (depth > 20) throw Error('Anidamiento excesivo')
            const t = d.getUint8(i++)
            if (t === 0) return null
            if (t === 1) return !!d.getUint8(i++)
            if (t === 8) return str()
            if (t === 17) return Array.from({
                length: u16()
            }, () => read(depth + 1))
            if (t === 18) {
                const o = Object.create(null)
                for (let n = u16(); n; n--) {
                    const k = str()
                    if (k === 'valueOf' || k === '__proto__') throw Error('Clave inválida')
                    o[k] = read(depth + 1)
                }
                return o
            }
            if (t >= 9 && t <= 16 && t !== 10) {
                const start = i,
                    n = u16()
                if (t === 16) {
                    for (let j = 0; j < n; j++) str()
                } else i += n * [1, 1, 2, 4, 8, 4, 8][t - 9]
                return number(t, new Uint8Array(data, start, i - start))
            }
            if (t === 10) {
                const n = d.getUint32(i);
                i += 4 + n;
                return number(t, new Uint8Array(data, i - n, n))
            }
            const size = [0, 0, 1, 2, 4, 8, 4, 8][t]
            if (!size) throw Error('Tipo SFS ' + t)
            i += size
            return number(t, d[['', '', 'getInt8', 'getInt16', 'getInt32', 'getBigInt64', 'getFloat32', 'getFloat64'][t]](i - size))
        }
        return read()
    }
    return {
        encode,
        decode,
        byte,
        short,
        long
    }
})()