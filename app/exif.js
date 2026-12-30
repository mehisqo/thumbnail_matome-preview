/* Read only the embedded metadata needed for capture-date sorting. */
(function(root) {
	const MAX_METADATA = 1024 * 1024;
	const ascii = (bytes, start, count) => String.fromCharCode(...bytes.subarray(start, start + count));
	function parseDate(text) {
		const match = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(text);
		if (!match) return null;
		const [year,month,day,hour,minute,second] = match.slice(1).map(Number);
		if (year < 1000 || month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59 || second > 59) return null;
		const date = new Date(Date.UTC(year,month-1,day,hour,minute,second));
		if (date.getUTCMonth() !== month-1 || date.getUTCDate() !== day) return null;
		return `${match[1]}-${match[2]}-${match[3]} ${match[4]}:${match[5]}:${match[6]}`;
	}
	function parseTiff(bytes) {
		if (ascii(bytes,0,6) === 'Exif\0\0') bytes = bytes.subarray(6);
		if (bytes.length < 8) return null;
		const order = ascii(bytes,0,2), little = order === 'II';
		if (!little && order !== 'MM') return null;
		const view = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
		const u16 = offset => view.getUint16(offset,little), u32 = offset => view.getUint32(offset,little);
		if (u16(2) !== 42) return null;
		function entries(offset) {
			if (offset < 8 || offset + 2 > bytes.length) return [];
			const count = u16(offset), result = [];
			if (count > 4096 || offset + 2 + count * 12 > bytes.length) return [];
			for (let i = 0; i < count; i++) result.push(offset + 2 + i * 12);
			return result;
		}
		const first = entries(u32(4));
		const pointer = first.find(e => u16(e) === 0x8769 && u16(e+2) === 4 && u32(e+4) === 1);
		const tags = pointer === undefined ? first : entries(u32(pointer+8));
		const tag = tags.find(e => u16(e) === 0x9003 && u16(e+2) === 2);
		if (tag === undefined || u32(tag+4) < 19 || u32(tag+4) > 32) return null;
		const offset = u32(tag+8);
		if (offset + u32(tag+4) > bytes.length) return null;
		return parseDate(ascii(bytes,offset,19));
	}
	async function readCapturedAt(file) {
		try {
			const read = async (start, length) => {
				if (start < 0 || length < 0 || start + length > file.size) throw new Error('Truncated metadata');
				return new Uint8Array(await file.slice(start,start+length).arrayBuffer());
			};
			const head = await read(0,Math.min(12,file.size));
			if (head[0] === 255 && head[1] === 216) {
				let offset = 2;
				for (let step = 0; step < 4096 && offset + 2 <= file.size; step++) {
					const marker = await read(offset,2);
					if (marker[0] !== 255 || marker[1] === 0xda || marker[1] === 0xd9) break;
					if (marker[1] === 255) {offset++;continue;}
					if (marker[1] === 1 || (marker[1] >= 0xd0 && marker[1] <= 0xd7)) {offset+=2;continue;}
					const length = await read(offset+2,2), size = (length[0]<<8)|length[1];
					if (size < 2 || offset + size + 2 > file.size) return null;
					if (marker[1] === 0xe1) {
						const bytes = await read(offset+4,size-2);
						if (ascii(bytes,0,6) === 'Exif\0\0') {
							const date = parseTiff(bytes); if (date) return date;
						}
					}
					offset += size + 2;
				}
			} else if (ascii(head,0,8) === '\x89PNG\r\n\x1a\n' || (ascii(head,0,4) === 'RIFF' && ascii(head,8,4) === 'WEBP')) {
				const png = head[0] === 137;
				let offset = png ? 8 : 12;
				for (let step = 0; step < 4096 && offset + 8 <= file.size; step++) {
					const chunk = await read(offset,8), view = new DataView(chunk.buffer);
					const size = view.getUint32(png ? 0 : 4,!png), type = ascii(chunk,png ? 4 : 0,4);
					if (offset + 8 + size + (png ? 4 : 0) > file.size) return null;
					if (type === (png ? 'eXIf' : 'EXIF')) return size <= MAX_METADATA ? parseTiff(await read(offset+8,size)) : null;
					if (png && type === 'IEND') break;
					offset += 8 + size + (png ? 4 : size%2);
				}
			}
		} catch { /* Missing or malformed metadata does not prevent importing the image. */ }
		return null;
	}
	const api = {readCapturedAt};
	if (typeof module !== 'undefined') module.exports = api;
	else root.TileExif = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
