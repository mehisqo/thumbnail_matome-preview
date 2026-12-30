'use strict';

const TilePreviewCache=(()=>{
	function create(onUsageChange) {
		// Inactive display results and shared Display P3 previews use the same budget.
		const thumbnailCache=new Map();
		const widePreviewCache=new Map();
		const MiB=1024*1024;
		let thumbnailBudget=64*MiB;
		let cachedBytes=0, widePreviewBytes=0;
		let usagePending=false;
		function notifyUsage() {
			if (!onUsageChange || usagePending) return;
			usagePending=true;
			queueMicrotask(()=>{
				usagePending=false;
				onUsageChange((cachedBytes+widePreviewBytes)/MiB,thumbnailBudget/MiB);
			});
		}
		function discardWidePreview(file) {
			const {wide,bytes}=widePreviewCache.get(file);
			widePreviewCache.delete(file);
			widePreviewBytes-=bytes;
			wide.canvas.width=0;
			notifyUsage();
		}
		function trimWidePreviews(incomingBytes=0) {
			while (widePreviewCache.size && cachedBytes+widePreviewBytes+incomingBytes>thumbnailBudget) {
				discardWidePreview(widePreviewCache.keys().next().value);
			}
		}
		function rememberWidePreview(file,entry,reservedBytes=null) {
			const bytes=entry.wide.canvas.width*entry.wide.canvas.height*4;
			if (reservedBytes!==null && (widePreviewCache.has(file) || !fitsThumbnailBudget(bytes+reservedBytes))) return false;
			if (cachedBytes+bytes>thumbnailBudget) return false;
			if (widePreviewCache.has(file)) discardWidePreview(file);
			trimWidePreviews(bytes);
			widePreviewCache.set(file,{...entry,bytes});
			widePreviewBytes+=bytes;
			notifyUsage();
			return true;
		}
		function takeThumbnail(key) {
			const entry=thumbnailCache.get(key);
			if (entry) {
				thumbnailCache.delete(key);
				cachedBytes-=entry.bytes;
				notifyUsage();
			}
			return entry;
		}
		function discardOldestThumbnail() {
			const entry=takeThumbnail(thumbnailCache.keys().next().value);
			entry.thumb.width=0;
		}
		function configurePreloading(enabled,size,limitMiB) {
			thumbnailBudget=(enabled?(limitMiB || (size===1280?1536:512)):64)*MiB;
			if (enabled) {
				// Keep the active quality from competing with earlier quality settings.
				for (const [file,entry] of widePreviewCache) {
					if (entry.size!==size) discardWidePreview(file);
				}
				const suffix='_'+size;
				for (const key of thumbnailCache.keys()) {
					if (!key.endsWith(suffix)) takeThumbnail(key).thumb.width=0;
				}
			}
			trimWidePreviews();
			while (cachedBytes>thumbnailBudget) discardOldestThumbnail();
			notifyUsage();
		}
		function clearThumbnailCache() {
			for (const file of widePreviewCache.keys()) discardWidePreview(file);
			while (thumbnailCache.size) discardOldestThumbnail();
		}
		function discardAsset(asset,keepWide) {
			for (const key of thumbnailCache.keys()) {
				if (key.startsWith(asset.id+'_')) takeThumbnail(key).thumb.width=0;
			}
			if (!keepWide && widePreviewCache.has(asset.file)) discardWidePreview(asset.file);
		}
		function thumbnailKey(asset,mode,size) {
			return asset.id+'_'+mode+'_'+size;
		}
		function displayBytes({thumb,previewUrl}) {
			return thumb.width*thumb.height*4+previewUrl.length*2;
		}
		function fitsThumbnailBudget(bytes) {
			return cachedBytes+widePreviewBytes+bytes<=thumbnailBudget;
		}
		function storeThumbnail(key,display,preloaded=false) {
			const bytes=displayBytes(display);
			if (preloaded && !fitsThumbnailBudget(bytes)) return false;
			const {thumb,previewUrl}=display;
			thumbnailCache.set(key,{thumb,previewUrl,bytes,preloaded});
			cachedBytes+=bytes;
			trimWidePreviews();
			while (cachedBytes>thumbnailBudget) discardOldestThumbnail();
			notifyUsage();
			return true;
		}
		function rememberThumbnail(asset,mode,size) {
			storeThumbnail(thumbnailKey(asset,mode,size),asset);
		}

		return {
			getWidePreview:file=>widePreviewCache.get(file),
			getThumbnail:key=>thumbnailCache.get(key),
			takeThumbnail,
			rememberWidePreview,
			rememberThumbnail,
			storeThumbnail,
			clearThumbnailCache,
			configurePreloading,
			discardAsset,
			thumbnailKey,
			displayBytes,
			fitsThumbnailBudget
		};
	}
	return {create};
})();
