/* Each asset retains one editable placement, whether included or unchecked. */
(function(root) {
	function createCollection(makeId = () => crypto.randomUUID()) {
		const assets = [], placements = [], byId = new Map();
		const names = new Intl.Collator('ja', {numeric:true,sensitivity:'base'});
		function addPlacement(assetId, afterId = null) {
			const asset = byId.get(assetId);
			if (!asset) return null;
			const placement = asset.placement;
			if (placements.includes(placement)) return placement;
			const after = placements.findIndex(p => p.id === afterId);
			placements.splice(after < 0 ? placements.length : after + 1, 0, placement);
			return placement;
		}
		function moveGroupToBoundary(ids, boundary) {
			if (!Number.isInteger(boundary)) return false;
			const moving=[], remaining=[];
			let to=0;
			placements.forEach((photo,index)=>{
				if (ids.has(photo.id)) moving.push(photo);
				else {
					if (index<boundary) to++;
					remaining.push(photo);
				}
			});
			if (!moving.length) return false;
			remaining.splice(to,0,...moving);
			if (remaining.every((photo,index)=>photo===placements[index])) return false;
			placements.splice(0,placements.length,...remaining);
			return true;
		}
		return {
			assets, placements, addPlacement, editedFields,
			getAsset(id) { return byId.get(id); },
			removeAssets(ids) {
				const removed=assets.filter(asset=>ids.has(asset.id));
				if (!removed.length) return removed;
				assets.splice(0,assets.length,...assets.filter(asset=>!ids.has(asset.id)));
				placements.splice(0,placements.length,...placements.filter(photo=>!ids.has(photo.assetId)));
				for (const asset of removed) byId.delete(asset.id);
				return removed;
			},
			importAsset(data) {
				const asset = {...data, id:makeId()};
				asset.placement = {id:makeId(), assetId:asset.id, rotation:0, flipX:false, flipY:false, ratio:'original', zoom:1, px:.5, py:.5};
				assets.push(asset); byId.set(asset.id,asset); placements.push(asset.placement);
				return asset;
			},
			removePlacement(id) {
				const i = placements.findIndex(p => p.id === id);
				if (i >= 0) placements.splice(i, 1);
			},
			moveToBoundary(id, boundary) {
				return moveGroupToBoundary(new Set([id]),boundary);
			},
			moveGroupToBoundary,
			materials(sort = 'preview', direction = 'asc') {
				const included = new Set(placements.map(p => p.assetId));
				const sign = direction === 'desc' ? -1 : 1;
				if (sort === 'preview') {
					const ordered = placements.map(p => ({asset:byId.get(p.assetId), included:true}));
					if (sign < 0) ordered.reverse();
					return ordered.concat(assets.filter(a => !included.has(a.id)).map(asset => ({asset,included:false})));
				}
				const indexed = assets.map((asset,index) => ({asset,index,included:included.has(asset.id)}));
				const value = asset => sort === 'captured' ? asset.capturedAt : sort === 'modified' ? asset.file?.lastModified : null;
				indexed.sort((a,b) => {
					if (sort === 'name') return names.compare(a.asset.name,b.asset.name) * sign || a.index-b.index;
					if (sort === 'import') return (a.index-b.index) * sign;
					const av = value(a.asset), bv = value(b.asset);
					const missing = v => v === null || v === undefined || (typeof v === 'number' && !Number.isFinite(v));
					if (missing(av) || missing(bv)) return missing(av) - missing(bv) || a.index-b.index;
					return (av < bv ? -1 : av > bv ? 1 : 0) * sign || a.index-b.index;
				});
				return indexed;
			},
			sortPlacements(sort, direction = 'asc', start = 0) {
				if (placements.length-start<2 || !['name','modified','captured','import'].includes(sort)) return;
				const targets=new Set(placements.slice(start));
				const ordered=this.materials(sort,direction)
					.map(({asset})=>asset.placement)
					.filter(placement=>targets.has(placement));
				placements.splice(start,targets.size,...ordered);
			},
			clear() { assets.length = 0; placements.length = 0; byId.clear(); }
		};
	}
	function editedFields(p) {
		const fields = [];
		if (p.rotation !== 0) fields.push('回転');
		if (p.flipX || p.flipY) fields.push('反転');
		if (p.ratio !== 'original') fields.push('切り取り');
		if (p.zoom !== 1) fields.push('拡大');
		if (p.px !== .5 || p.py !== .5) fields.push('表示位置');
		if (p.redaction?.regions.length) fields.push('ぼかし範囲');
		return fields;
	}
	function dropTarget(cells, point) {
		if (!cells.length) return null;
		let nearest = cells[0], distance = Infinity;
		for (const c of cells) {
			const d = Math.max(c.y - point.y, point.y - c.y - c.h, 0);
			if (d < distance) {distance = d; nearest = c;}
		}
		const row = cells.filter(c => c.y === nearest.y);
		const before = row.find(c => point.x < c.x + c.w / 2);
		if (before) return {index:before.index, x:before.x, y:before.y, h:before.h};
		const last = row[row.length - 1];
		return {index:last.index + 1, x:last.x + last.w, y:last.y, h:last.h};
	}
	const api = {createCollection, dropTarget};
	if (typeof module !== 'undefined') module.exports = api;
	else root.TileCollection = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
