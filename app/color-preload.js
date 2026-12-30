'use strict';

const TileColorPreload=(()=>{
	function create({$,assets,cache,renderer,operations,getColorSettings,isBusy,isInteracting}) {
		const {thumbnailKey,fitsThumbnailBudget,storeThumbnail}=cache;
		const {makeThumbnails,thumbnailSize}=renderer;
		const preloadSwitch=$('preload-colors'), preloadStatus=$('preload-status');
		const cacheLimit=$('preload-cache-limit');
		let preloadQueue=[], preloadTotal=0, preloadReady=0, preloadPointer=null;
		let preloadCallback=null, preloadRunning=null, preloadAbort=null;
		let preloadLimited=false;

		function cancelScheduledPreload() {
			if (preloadCallback===null) return;
			if (window.requestIdleCallback) window.cancelIdleCallback(preloadCallback);
			else clearTimeout(preloadCallback);
			preloadCallback=null;
		}
		function updatePreloadStatus() {
			preloadStatus.hidden=isBusy() || !preloadSwitch.checked || !preloadTotal;
			const working=preloadQueue.length || preloadRunning;
			const limited=preloadLimited && !working;
			preloadStatus.textContent='先読み '+preloadReady+'/'+preloadTotal+(limited?'（容量上限）':'');
			preloadStatus.title=working
				? '空き時間に色違いのプレビューを準備しています'
				: limited?'キャッシュの空き容量に収まる分を準備しました':'先読みで準備できたプレビューの数';
		}
		function restartPreloading() {
			cancelScheduledPreload();
			const {colorMode,profileConversion,previewSize}=getColorSettings();
			if (!preloadSwitch.checked) preloadAbort?.abort();
			cache.configurePreloading(preloadSwitch.checked,previewSize,Number(cacheLimit.value));
			const alternatives=colorMode==='ignore'?[profileConversion]:['ignore',colorMode==='standard'?'detail':'standard'];
			preloadQueue=preloadSwitch.checked?alternatives.flatMap(mode=>assets.map(asset=>({
				asset,mode,size:previewSize,key:thumbnailKey(asset,mode,previewSize)
			}))).filter(task=>!cache.getThumbnail(task.key)):[];
			preloadTotal=preloadQueue.length;
			preloadReady=0;
			preloadLimited=false;
			updatePreloadStatus();
			schedulePreloading();
		}
		function preloadCanStart() {
			return preloadSwitch.checked && !isBusy() && !document.hidden && !$('photo-inspector').open &&
				preloadPointer===null && !isInteracting();
		}
		function schedulePreloading() {
			if (preloadCallback!==null || preloadRunning || !preloadQueue.length || !preloadCanStart()) return;
			const run=()=>{
				preloadCallback=null;
				if (!preloadCanStart()) return;
				const batch=preloadQueue;
				const task=batch.shift();
				if (!task) return;
				preloadAbort=new AbortController();
				preloadRunning=preloadThumbnail(task,preloadAbort.signal).then(result=>{
					if (batch!==preloadQueue) return;
					if (result==='ready') preloadReady++;
					if (result==='limited') preloadLimited=true;
				}).finally(()=>{
					preloadRunning=preloadAbort=null;
					updatePreloadStatus();
					schedulePreloading();
				});
			};
			preloadCallback=window.requestIdleCallback?window.requestIdleCallback(run):setTimeout(run,120);
		}
		async function preloadThumbnail({asset,mode,size,key},signal) {
			if (cache.getThumbnail(key)) return;
			const {width,height}=thumbnailSize(asset,size);
			if (!fitsThumbnailBudget(width*height*4)) return 'limited';
			try {
				const display=await makeThumbnails(asset.file,signal,mode,size,true);
				if (!display) return;
				if (!signal.aborted && storeThumbnail(key,display,true)) return 'ready';
				display.thumb.width=0;
				if (!signal.aborted) return 'limited';
			} catch {
				// A failed speculative decode can be retried when the user chooses this mode.
			}
		}

		preloadSwitch.addEventListener('change',restartPreloading);
		cacheLimit.addEventListener('change',restartPreloading);
		$('photo-inspector').addEventListener('close',schedulePreloading);
		document.addEventListener('visibilitychange',schedulePreloading);
		document.addEventListener('pointerdown',event=>{
			if (event.isPrimary!==false) preloadPointer=event.pointerId;
		},true);
		function resumeAfterPointer(event) {
			if (event.pointerId!==preloadPointer) return;
			preloadPointer=null;
			// Run after pointer dispatch, including the handlers that clear drag and checkGesture.
			setTimeout(schedulePreloading,0);
		}
		document.addEventListener('pointerup',resumeAfterPointer,true);
		document.addEventListener('pointercancel',resumeAfterPointer,true);
		window.addEventListener('blur',()=>{
			preloadPointer=null;
			queueMicrotask(schedulePreloading);
		});

		return {
			restartPreloading,
			cancelScheduledPreload,
			abort:()=>preloadAbort?.abort(),
			get running(){return preloadRunning;},
			wait:()=>operations.timeAsyncStage('preloadWait',()=>preloadRunning)
		};
	}
	return {create};
})();
