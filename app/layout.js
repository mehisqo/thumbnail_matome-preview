/* Shared by the browser and the layout tests. No image decoding here. */
(function(root) {
	function layoutPhotos(ratios, width, targetHeight, gap = 0, padding = 0, options = {}) {
		if (!ratios.length) return {width, height:0, cells:[], rows:[]};
		const usable = width - padding * 2;
		if (usable <= 0 || ratios.some(r => !Number.isFinite(r) || r <= 0)) throw new Error('Invalid layout');
		const count = Math.max(1, Math.floor(options.count || 1));
		if (options.mode === 'uniform' && ratios.length > count) return layoutUniformRows(ratios, width, gap, padding, count);
		// Dynamic programming chooses row breaks without changing any photo's ratio.
		const n = ratios.length, costs = Array(n + 1).fill(Infinity), next = Array(n);
		// A uniform layout with at most one row uses the same full-width row as fixed mode.
		const fixed = options.mode === 'fixed' || options.mode === 'uniform';
		costs[n] = 0;
		for (let i = n - 1; i >= 0; i--) {
			if (fixed) {next[i] = Math.min(n, i + count); continue;}
			let sum = 0;
			for (let j = i; j < Math.min(n, i + 30); j++) {
				sum += ratios[j];
				const available = usable - gap * (j - i);
				if (available <= 0) break;
				const height = available / sum;
				const cost = Math.log(height / targetHeight) ** 2 + costs[j + 1];
				if (cost < costs[i]) {costs[i] = cost; next[i] = j + 1;}
			}
		}
		const cells = [], rows = [];
		let y = padding;
		for (let i = 0; i < n;) {
			const end = next[i], sum = ratios.slice(i, end).reduce((a,b) => a+b, 0);
			const fillHeight = (usable - gap * (end-i-1)) / sum;
			const partial = fixed && i > 0 && end - i < count;
			const h = partial ? Math.min(fillHeight, rows.at(-1).h) : fillHeight;
			let x = padding;
			for (let j = i; j < end; j++) {
				const w = !partial && j === end - 1 ? width - padding - x : ratios[j] * h;
				cells.push({index:j, x, y, w, h}); x += w + gap;
			}
			rows.push({start:i, end, y, h}); y += h + gap; i = end;
		}
		return {width, height:y-gap+padding, cells, rows};
	}
	function layoutUniformRows(ratios, width, gap, padding, count) {
		const usable = width - padding * 2;
		const portraits = ratios.filter(r => r < 1);
		const reference = (portraits.length ? portraits : ratios).slice().sort((a,b) => a-b);
		const middle = Math.floor(reference.length / 2);
		const ratio = reference.length % 2 ? reference[middle] : (reference[middle-1] + reference[middle]) / 2;
		const rowWidth = usable - gap * (count-1);
		let h = Math.min(rowWidth / (count * ratio), usable / Math.max(...ratios));
		// Similar portrait shapes still need to fit a complete group after rotation.
		for (let i = 0; i + count <= ratios.length; i++) {
			const group = ratios.slice(i, i + count);
			if (group.every(r => r < 1)) h = Math.min(h, rowWidth / group.reduce((sum,r) => sum+r, 0));
		}
		const cells = [], rows = [];
		let x = padding, y = padding, start = 0;
		for (let i = 0; i < ratios.length; i++) {
			const w = ratios[i] * h;
			if (i > start && x + w > width - padding + 1e-7) {
				rows.push({start, end:i, y, h}); start = i; x = padding; y += h + gap;
			}
			cells.push({index:i, x, y, w, h}); x += w + gap;
		}
		rows.push({start, end:ratios.length, y, h});
		return {width, height:y+h+padding, cells, rows};
	}
	function naturalLayoutWidth(widths, count, gap, padding) {
		let widest=1;
		for (let start=0;start<widths.length;start+=count) {
			const row=widths.slice(start,start+count);
			const width=row.reduce((sum,value)=>sum+value,0)+gap*(row.length-1);
			widest=Math.max(widest,width);
		}
		return widest+padding*2;
	}
	// Keep tile geometry proportional and round only the output canvas dimensions.
	function resizeLayout(layout, scale) {
		return {
			width:Math.max(1,Math.round(layout.width*scale)),
			height:Math.max(1,Math.round(layout.height*scale)),
			cells:layout.cells.map(cell=>({
				index:cell.index,x:cell.x*scale,y:cell.y*scale,w:cell.w*scale,h:cell.h*scale
			})),
			rows:layout.rows.map(row=>({...row,y:row.y*scale,h:row.h*scale}))
		};
	}
	function cropRect(width, height, ratio, zoom = 1, px = .5, py = .5) {
		let w = width, h = w / ratio;
		if (h > height) {h = height; w = h * ratio;}
		w /= zoom; h /= zoom;
		return {x:(width-w)*px, y:(height-h)*py, w, h};
	}
	const api = {layoutPhotos, cropRect, resizeLayout, naturalLayoutWidth};
	if (typeof module !== 'undefined') module.exports = api;
	else root.TileLayout = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
