'use strict';

const TilePhotoInspector=(()=>{
	const clamp=(value,min,max)=>Math.min(max,Math.max(min,value));
	const cacheLimit=10, cacheBudget=384*1024*1024;
	const bitmapBytes=({width,height})=>width*height*4;

	function create({$,decodePhoto,createWideContext,writeMappedPixels}) {
		const dialog=$('photo-inspector'), area=$('canvas-area'), viewport=$('inspector-viewport');
		const canvas=$('inspector-image'), context=canvas.getContext('2d');
		const name=$('inspector-name'), status=$('inspector-status');
		const fit=$('inspector-fit'), actual=$('inspector-actual'), close=$('inspector-close');
		const profile=$('inspector-profile'), conversion=$('inspector-conversion'), scaleLabel=$('inspector-scale');
		const cache=new Map();
		let cachedBytes=0;
		let asset, source, wide, mode, fitting, scale, centerX, centerY;
		let loading=false, closeRequested=false, pan=null, frame=null;
		let backdropPointer=null, backdropReleased=false;

		// STD and GRD share the same managed decode.
		const cacheKey=colorMode=>asset.id+'_'+(colorMode==='ignore'?'ignore':'managed');
		function takeCached(colorMode) {
			const key=cacheKey(colorMode), bitmap=cache.get(key);
			if (bitmap) {
				cache.delete(key);
				cachedBytes-=bitmapBytes(bitmap);
			}
			return bitmap;
		}
		function discard(key) {
			const bitmap=cache.get(key);
			cache.delete(key);
			cachedBytes-=bitmapBytes(bitmap);
			bitmap.close();
		}
		function discardOldest() {
			discard(cache.keys().next().value);
		}
		function reserveBitmap(bytes) {
			while (cache.size && (cache.size>=cacheLimit || cachedBytes+bytes>cacheBudget)) discardOldest();
		}
		function retainSource() {
			if (!source) return;
			const bytes=bitmapBytes(source);
			if (bytes<=cacheBudget) {
				reserveBitmap(bytes);
				cache.set(cacheKey(mode),source);
				cachedBytes+=bytes;
			} else source.close();
			source=null;
		}

		function showStatus(message) {
			status.textContent=message;
			status.hidden=!message;
			fit.disabled=actual.disabled=!source;
		}
		function positionDialog() {
			const rect=area.getBoundingClientRect();
			const left=Math.max(0,rect.left), top=Math.max(0,rect.top);
			const right=Math.min(window.innerWidth,rect.right), bottom=Math.min(window.innerHeight,rect.bottom);
			dialog.style.left=left+'px';
			dialog.style.top=top+'px';
			dialog.style.width=Math.max(1,right-left)+'px';
			dialog.style.height=Math.max(1,bottom-top)+'px';
		}
		function releaseWide() {
			if (wide) wide.canvas.width=wide.canvas.height=0;
			wide=null;
		}
		function releasePixels() {
			if (source) source.close();
			source=null;
			releaseWide();
			canvas.width=canvas.height=0;
			pan=null;
		}
		function closeInspector() {
			backdropPointer=null;
			backdropReleased=false;
			if (loading) {
				closeRequested=true;
				showStatus('写真の読み込みが終わるまでお待ちください…');
				return;
			}
			if (frame!==null) cancelAnimationFrame(frame);
			frame=null;
			retainSource();
			releasePixels();
			asset=null;
			dialog.close();
			const trigger=$('view-original');
			(trigger.hidden?$('canvas-viewport'):trigger).focus({preventScroll:true});
		}
		function fitScale() {
			return TileViewport.fitScale(source.width,source.height,viewport.clientWidth,viewport.clientHeight);
		}
		function currentScale() {return fitting?fitScale():scale;}
		function constrainCenter(current,width=viewport.clientWidth,height=viewport.clientHeight) {
			const visibleWidth=Math.min(source.width,width/current);
			const visibleHeight=Math.min(source.height,height/current);
			centerX=clamp(centerX,visibleWidth/2,source.width-visibleWidth/2);
			centerY=clamp(centerY,visibleHeight/2,source.height-visibleHeight/2);
			return {visibleWidth,visibleHeight};
		}
		function draw() {
			if (!source) return;
			const width=viewport.clientWidth, height=viewport.clientHeight;
			if (!width || !height) return;
			const zoom=currentScale();
			const {visibleWidth,visibleHeight}=constrainCenter(zoom,width,height);
			// Keep source and canvas pixels aligned at 100%.
			const sourceX=centerX-visibleWidth/2, sourceY=centerY-visibleHeight/2;
			const sx=zoom===1?Math.floor(sourceX):sourceX;
			const sy=zoom===1?Math.floor(sourceY):sourceY;
			scaleLabel.textContent=Number((zoom*100).toFixed(1))+'%';
			fit.setAttribute('aria-pressed',String(fitting));
			actual.setAttribute('aria-pressed',String(!fitting && zoom===1));
			const dx=Math.floor((width-visibleWidth*zoom)/2), dy=Math.floor((height-visibleHeight*zoom)/2);

			if (canvas.width!==width || canvas.height!==height) {
				canvas.width=width;
				canvas.height=height;
				releaseWide();
			}
			if (mode==='detail') wide ??= createWideContext(width,height);
			const target=wide ?? context;
			target.imageSmoothingEnabled=zoom<2;
			target.imageSmoothingQuality='high';
			target.clearRect(0,0,width,height);
			target.drawImage(source,sx,sy,visibleWidth,visibleHeight,dx,dy,visibleWidth*zoom,visibleHeight*zoom);
			if (wide) writeMappedPixels(wide,context,width,height);
		}
		function redraw() {
			if (frame!==null || !source) return;
			frame=requestAnimationFrame(()=>{
				frame=null;
				try {draw();}
				catch {
					releasePixels();
					showStatus('原寸表示を描画できませんでした。');
				}
			});
		}
		function setFit(value) {
			fitting=value;
			scale=1;
			if (source) {
				centerX=source.width/2;
				centerY=source.height/2;
			}
			redraw();
		}
		function resize() {
			if (!dialog.open) return;
			positionDialog();
			redraw();
		}
		new ResizeObserver(resize).observe(area);
		window.addEventListener('resize',resize);

		function syncColorControls() {
			profile.checked=mode!=='ignore';
			profile.disabled=loading;
			conversion.disabled=loading || !profile.checked;
		}
		function showSource() {
			centerX ??= source.width/2;
			centerY ??= source.height/2;
			showStatus('');
			redraw();
		}
		async function loadSource(previousMode) {
			source=takeCached(mode);
			if (source) {
				syncColorControls();
				showSource();
				return;
			}

			reserveBitmap(bitmapBytes(asset));
			loading=true;
			syncColorControls();
			showStatus('原寸画像を読み込み中…');
			try {
				const decoded=await decodePhoto(asset.file,mode);
				if (closeRequested) {
					decoded.close();
					return;
				}
				reserveBitmap(bitmapBytes(decoded));
				source=decoded;
				showSource();
			} catch {
				if (previousMode) {
					source=takeCached(previousMode);
					if (source) mode=previousMode;
				}
				if (!closeRequested) showStatus('原寸画像を読み込めませんでした。');
			} finally {
				loading=false;
				syncColorControls();
				if (closeRequested) closeInspector();
			}
		}
		profile.onchange=conversion.onchange=()=>{
			if (loading || !dialog.open) return;
			const next=profile.checked?conversion.value:'ignore';
			const previousMode=mode;
			const reload=!source || (mode==='ignore')!==(next==='ignore');
			if (reload) {
				retainSource();
				releaseWide();
				pan=null;
				mode=next;
				return loadSource(previousMode);
			}
			mode=next;
			if (mode!=='detail') releaseWide();
			syncColorControls();
			showStatus('');
			redraw();
		};

		fit.onclick=()=>setFit(true);
		actual.onclick=()=>setFit(false);
		close.onclick=closeInspector;
		function onBackdrop(event) {
			if (event.target!==dialog) return false;
			const {left,top,right,bottom}=dialog.getBoundingClientRect();
			return event.clientX<left || event.clientX>=right || event.clientY<top || event.clientY>=bottom;
		}
		dialog.addEventListener('pointerdown',event=>{
			backdropPointer=event.button===0 && onBackdrop(event)?event.pointerId:null;
			backdropReleased=false;
		},true);
		dialog.addEventListener('pointerup',event=>{
			backdropReleased=backdropPointer===event.pointerId && onBackdrop(event);
			backdropPointer=null;
		},true);
		dialog.addEventListener('pointercancel',()=>{
			backdropPointer=null;
			backdropReleased=false;
		},true);
		dialog.addEventListener('click',event=>{
			const dismiss=backdropReleased && onBackdrop(event);
			backdropReleased=false;
			if (!dismiss) return;
			event.preventDefault();
			event.stopPropagation();
			closeInspector();
		});
		dialog.addEventListener('cancel',event=>{
			event.preventDefault();
			closeInspector();
		});
		dialog.addEventListener('keydown',event=>{
			event.stopPropagation();
			if (event.key==='Escape') {
				event.preventDefault();
				closeInspector();
			}
		});
		for (const type of ['dragover','drop']) dialog.addEventListener(type,event=>event.preventDefault());

		canvas.addEventListener('wheel',event=>{
			if (!source || !event.deltaY) return;
			event.preventDefault();
			const before=currentScale(), minimum=fitScale();
			const after=Math.max(minimum,TileViewport.stepScale(before,event.deltaY<0?1:-1));
			if (before===after) return;
			if (after===minimum) {
				setFit(true);
				return;
			}
			constrainCenter(before);
			const rect=canvas.getBoundingClientRect(), x=event.clientX-rect.left-viewport.clientWidth/2;
			const y=event.clientY-rect.top-viewport.clientHeight/2;
			centerX+=x/before-x/after;
			centerY+=y/before-y/after;
			fitting=false;
			scale=after;
			constrainCenter(after);
			redraw();
		},{passive:false});

		canvas.addEventListener('pointerdown',event=>{
			if (!source || fitting || event.button!==0 || pan) return;
			canvas.focus({preventScroll:true});
			pan={id:event.pointerId,x:event.clientX,y:event.clientY};
			canvas.setPointerCapture(event.pointerId);
		});
		canvas.addEventListener('pointermove',event=>{
			if (event.pointerId!==pan?.id) return;
			centerX-=(event.clientX-pan.x)/scale;
			centerY-=(event.clientY-pan.y)/scale;
			constrainCenter(scale);
			pan.x=event.clientX;
			pan.y=event.clientY;
			redraw();
		});
		for (const type of ['pointerup','pointercancel','lostpointercapture']) canvas.addEventListener(type,event=>{
			if (event.pointerId===pan?.id) pan=null;
		});
		canvas.addEventListener('keydown',event=>{
			if (!source || fitting) return;
			const direction={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[event.key];
			if (!Array.isArray(direction)) return;
			event.preventDefault();
			const step=event.shiftKey?128:32;
			centerX+=step*direction[0]/scale;
			centerY+=step*direction[1]/scale;
			constrainCenter(scale);
			redraw();
		});

		return {
			clearCache() {
				while (cache.size) discardOldest();
			},
			discardAsset(id) {
				for (const key of cache.keys()) if (key.startsWith(id+'_')) discard(key);
			},
			async show(selectedAsset,colorMode,preferredConversion) {
				if (dialog.open) return;
				asset=selectedAsset;
				mode=colorMode;
				conversion.value=preferredConversion;
				fitting=true;
				scale=1;
				centerX=centerY=null;
				scaleLabel.textContent='';
				closeRequested=false;
				name.textContent=name.title=asset.name+(asset.placement?.redaction?.regions.length?'（加工前）':'');
				positionDialog();
				dialog.showModal();
				return loadSource();
			}
		};
	}
	return {create};
})();
