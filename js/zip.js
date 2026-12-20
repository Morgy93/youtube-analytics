// Minimal ZIP reader for the browser (and Node 18+).
// Reads only the directory and unpacks individual entries on demand,
// so large Takeout archives do not have to go fully into memory.

const SIG_EOCD = 0x06054b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_LOCAL = 0x04034b50;
const SIG_ZIP64_LOCATOR = 0x07064b50;
const SIG_ZIP64_EOCD = 0x06064b50;

async function view(blob, start, end) {
    return new DataView(await blob.slice(start, end).arrayBuffer());
}

function decodeName(bytes, isUtf8) {
    if (!isUtf8) {
        try {
            return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        } catch {
            return new TextDecoder("latin1").decode(bytes);
        }
    }
    return new TextDecoder("utf-8").decode(bytes);
}

/**
 * Reads the directory of a ZIP archive.
 * Returns: [{ name, size, bytes(): Promise<Uint8Array>, text(): Promise<string> }]
 */
export async function readZip(blob) {
    const tailStart = Math.max(0, blob.size - (65535 + 22 + 20));
    const tail = await view(blob, tailStart, blob.size);

    let eocd = -1;
    for (let i = tail.byteLength - 22; i >= 0; i--) {
        if (tail.getUint32(i, true) === SIG_EOCD) {
            eocd = i;
            break;
        }
    }
    if (eocd < 0) throw new Error("This is not a valid ZIP file.");

    let count = tail.getUint16(eocd + 10, true);
    let cdSize = tail.getUint32(eocd + 12, true);
    let cdOffset = tail.getUint32(eocd + 16, true);

    if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
        const loc = eocd - 20;
        if (loc < 0 || tail.getUint32(loc, true) !== SIG_ZIP64_LOCATOR) {
            throw new Error("ZIP64 archive without a valid directory entry.");
        }
        const z64Offset = Number(tail.getBigUint64(loc + 8, true));
        const z64 = await view(blob, z64Offset, z64Offset + 56);
        if (z64.getUint32(0, true) !== SIG_ZIP64_EOCD) {
            throw new Error("ZIP64 archive is damaged.");
        }
        count = Number(z64.getBigUint64(32, true));
        cdSize = Number(z64.getBigUint64(40, true));
        cdOffset = Number(z64.getBigUint64(48, true));
    }

    const cd = await view(blob, cdOffset, cdOffset + cdSize);
    const entries = [];
    let p = 0;
    for (let i = 0; i < count && p + 46 <= cd.byteLength; i++) {
        if (cd.getUint32(p, true) !== SIG_CENTRAL) break;
        const flags = cd.getUint16(p + 8, true);
        const method = cd.getUint16(p + 10, true);
        let compSize = cd.getUint32(p + 20, true);
        let size = cd.getUint32(p + 24, true);
        const nameLen = cd.getUint16(p + 28, true);
        const extraLen = cd.getUint16(p + 30, true);
        const commentLen = cd.getUint16(p + 32, true);
        let localOffset = cd.getUint32(p + 42, true);

        const nameBytes = new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLen);
        const name = decodeName(nameBytes, (flags & 0x0800) !== 0);

        // ZIP64 extra field: contains only the values that are 0xFFFFFFFF above.
        let x = p + 46 + nameLen;
        const extraEnd = x + extraLen;
        while (x + 4 <= extraEnd) {
            const id = cd.getUint16(x, true);
            const len = cd.getUint16(x + 2, true);
            if (id === 0x0001) {
                let q = x + 4;
                if (size === 0xffffffff) { size = Number(cd.getBigUint64(q, true)); q += 8; }
                if (compSize === 0xffffffff) { compSize = Number(cd.getBigUint64(q, true)); q += 8; }
                if (localOffset === 0xffffffff) { localOffset = Number(cd.getBigUint64(q, true)); }
            }
            x += 4 + len;
        }

        if (!name.endsWith("/")) {
            entries.push(makeEntry(blob, { name, size, compSize, method, localOffset }));
        }
        p += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
}

function makeEntry(blob, meta) {
    const bytes = async () => {
        const head = await view(blob, meta.localOffset, meta.localOffset + 30);
        if (head.getUint32(0, true) !== SIG_LOCAL) {
            throw new Error(`ZIP entry "${meta.name}" is damaged.`);
        }
        const start = meta.localOffset + 30 + head.getUint16(26, true) + head.getUint16(28, true);
        const data = blob.slice(start, start + meta.compSize);
        if (meta.method === 0) return new Uint8Array(await data.arrayBuffer());
        if (meta.method !== 8) {
            throw new Error(`Unsupported compression method in "${meta.name}".`);
        }
        const stream = data.stream().pipeThrough(new DecompressionStream("deflate-raw"));
        return new Uint8Array(await new Response(stream).arrayBuffer());
    };
    return {
        name: meta.name,
        size: meta.size,
        bytes,
        text: async () => new TextDecoder("utf-8").decode(await bytes()),
    };
}
