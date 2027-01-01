'use strict';

const TilePhotoInspector=(()=>{
	const clamp=(value,min,max)=>Math.min(max,Math.max(min,value));
	const cacheLimit=10, cacheBudget=384*1024*1024;
	const bitmapBytes=({width,height})=>width*height*4;
	const raw={rotation:0,flipX:false,flipY:false,ratio:'original',zoom:1,px:.5,py:.5};

	function create({$,assetOf,getMode,isBusy,canSwitch,onSwitch,onGestureChange,onViewport,onOriginal,onEditStart,onEditMove,onEditEnd,decodePhoto,renderer}) {
		const viewport=$('inspector-viewport'), canvas=$('inspector-image'), context=canvas.getContext('2d');
		const strip=$('photo-preview-tabs'), composite=$('composite-tab'), status=$('inspector-status');
		const fit=$('inspector-fit'), actual=$('inspector-actual'), original=$('inspector-original'), scaleLabel=$('inspector-scale');
		const tabs=new Map(), cache=new Map();
		let tab=null, source=null, sourceKey=null, wide=null, loadTask=null, failedKey=null, frame=null, pan=null, cachedBytes=0;
		const key=(photo,mode)=>photo.assetId+'_'+(mode==='ignore'?'ignore':'managed');
		const desired=()=>tab && key(tab.photo,getMode());
		const allowed=()=>!pan && canSwitch();

		function releaseWide() {
			if (wide) wide.canvas.width=wide.canvas.height=0;
			wide=null;
		}
		function discard(key) {
			const bitmap=cache.get(key);
			cache.delete(key);
			cachedBytes-=bitmapBytes(bitmap);
			bitmap.close();
		}
		function trim(bytes=0,count=0) {
			while (cache.size && (cache.size+count>cacheLimit || cachedBytes+bytes>cacheBudget)) discard(cache.keys().next().value);
		}
		function retain(key,bitmap) {
			const bytes=bitmapBytes(bitmap);
			if (bytes>cacheBudget) {bitmap.close();return;}
			if (cache.has(key)) discard(key);
			cache.set(key,bitmap);cachedBytes+=bytes;
			trim();
		}
		function releaseSource() {
			if (source) retain(sourceKey,source);
			source=sourceKey=null;
			releaseWide();
		}
		function take(key) {
			const bitmap=cache.get(key);
			if (bitmap) {cache.delete(key);cachedBytes-=bitmapBytes(bitmap);}
			return bitmap;
		}
		function showStatus(text) {
			status.textContent=text;status.hidden=!text;
		}
		function syncControls() {
			const blocked=!allowed();
			composite.disabled=blocked;
			for (const {button,close} of tabs.values()) button.disabled=close.disabled=blocked;
			fit.disabled=actual.disabled=original.disabled=!source || blocked || isBusy();
		}
		function refreshTabs() {
			composite.setAttribute('aria-pressed',String(!tab));
			for (const entry of tabs.values()) entry.button.setAttribute('aria-pressed',String(tab===entry));
			viewport.hidden=!tab;
			$('inspector-toolbar').hidden=!tab;
			$('canvas-area').classList.toggle('photo-tab-active',!!tab);
			$('canvas-viewport').inert=!!tab;
			$('composite-view-controls').hidden=!!tab;
			$('composite-sort-controls').hidden=!!tab;
			syncControls();
		}
		function update() {
			syncControls();
			if (!tab || isBusy()) return;
			const target=desired();
			if (sourceKey===target && source) {
				showStatus('');
				redraw();
				return;
			}
			if (failedKey===target) return;
			if (loadTask) {showStatus('原寸画像を読み込み中…');return loadTask;}
			const cached=take(target);
			if (cached) {
				releaseSource();
				source=cached;sourceKey=target;
				trim(bitmapBytes(source),1);
				showStatus('');syncControls();redraw();
				return;
			}
			const photo=tab.photo, asset=assetOf(photo), mode=getMode();
			trim(bitmapBytes(asset)+(source?bitmapBytes(source):0),source?2:1);
			// The retained viewport keeps the previous color appearance while a
			// new decode is pending. Free the old full bitmap before decoding.
			releaseSource();trim(bitmapBytes(asset),1);
			showStatus('原寸画像を読み込み中…');syncControls();
			loadTask=(async()=>{
				try {
					const decoded=await decodePhoto(asset.file,mode);
					if (desired()===target) {
						source=decoded;sourceKey=target;
						trim(bitmapBytes(source),1);
					} else if (tabs.has(photo.id)) retain(target,decoded);
					else decoded.close();
				} catch {
					if (desired()===target) {
						failedKey=target;
						showStatus('原寸画像を読み込めませんでした。');
					}
				} finally {
					loadTask=null;
					update();
				}
			})();
			return loadTask;
		}
		function pick(next) {
			if (tab===next) return update();
			const previous=tab;
			releaseSource();
			if (frame!==null) cancelAnimationFrame(frame);
			frame=null;
			canvas.width=canvas.height=0;
			tab=next;failedKey=null;
			if (tab) tab.original=false;
			showStatus('');scaleLabel.textContent='';
			$('inspector-raw-label').hidden=true;
			original.setAttribute('aria-pressed','false');
			refreshTabs();
			onSwitch(tab?.photo ?? null,previous?.photo ?? null);
			return update();
		}
		function show(photo) {
			if (!allowed()) return;
			let entry=tabs.get(photo.id);
			if (!entry) {
				const name=assetOf(photo).name, group=document.createElement('span');
				const button=document.createElement('button'), close=document.createElement('button');
				button.type=close.type='button';button.className='small';close.className='small';
				button.textContent=button.title=name;close.textContent='×';
				close.setAttribute('aria-label',name+' のタブを閉じる');
				entry={photo,button,close,group,fitting:true,scale:1,x:null,y:null,original:false};
				button.onclick=()=>switchTo(photo.id);
				close.onclick=()=>closeTab(photo.id);
				group.className='photo-preview-tab';group.append(button,close);strip.append(group);
				tabs.set(photo.id,entry);
			}
			const result=pick(entry);
			entry.button.focus();
			return result;
		}
		function switchTo(id) {
			if (!allowed() || (id!==null && !tabs.has(id))) return;
			const result=pick(tabs.get(id) ?? null);
			(tab?.button ?? composite).focus({preventScroll:true});
			return result;
		}
		function removeEntry(id) {
			const entry=tabs.get(id);
			if (!entry) return;
			entry.group.remove();
			tabs.delete(id);
			if (entry===tab) pick(null);
		}
		function closeTab(id) {
			if (!allowed() || !tabs.has(id)) return;
			if (tab?.photo.id===id) {
				const ids=Array.from(tabs.keys()), index=ids.indexOf(id);
				pick(tabs.get(ids[index-1] ?? ids[index+1]) ?? null);
			}
			removeEntry(id);
			(tab?.button ?? composite).focus({preventScroll:true});
		}
		composite.onclick=()=>switchTo(null);

		function imageSize() {
			const photo=tab.original?raw:tab.photo;
			const turned=photo.rotation%180!==0, w=turned?source.height:source.width, h=turned?source.width:source.height;
			const frame=TileLayout.cropRect(w,h,photo.ratio==='original'?w/h:photo.ratio);
			return {photo,frame,w:frame.w/photo.zoom,h:frame.h/photo.zoom};
		}
		function viewportFit({frame}) {
			return TileViewport.fitScale(frame.w,frame.h,viewport.clientWidth,viewport.clientHeight);
		}
		function geometry() {
			if (!tab || !source) return null;
			const dimensions=imageSize(), {photo,w,h}=dimensions, width=viewport.clientWidth, height=viewport.clientHeight;
			if (!width || !height) return null;
			if (tab.fitting) {
				const fitted=viewportFit(dimensions), drawWidth=dimensions.frame.w*fitted, drawHeight=dimensions.frame.h*fitted;
				tab.x=w/2;tab.y=h/2;
				return {width,height,photo,scale:fitted*photo.zoom,cell:{x:Math.floor((width-drawWidth)/2),
					y:Math.floor((height-drawHeight)/2),w:drawWidth,h:drawHeight}};
			}
			const scale=tab.scale;
			const vw=Math.min(w,width/scale), vh=Math.min(h,height/scale);
			tab.x=clamp(tab.x ?? w/2,vw/2,w-vw/2);
			tab.y=clamp(tab.y ?? h/2,vh/2,h-vh/2);
			return {width,height,photo,scale,cell:{x:Math.floor(width/2-tab.x*scale),y:Math.floor(height/2-tab.y*scale),
				w:w*scale,h:h*scale}};
		}
		function draw() {
			const view=geometry();
			if (!view) return;
			const {width,height,photo,scale,cell}=view;
			if (canvas.width!==width || canvas.height!==height) {
				canvas.width=width;canvas.height=height;
				releaseWide();
			}
			if (getMode()==='detail') wide ??= renderer.wideColorContext(width,height,true,false);
			else releaseWide();
			const target=wide ?? context;
			target.imageSmoothingEnabled=tab.fitting || scale<2;
			target.imageSmoothingQuality='high';
			target.clearRect(0,0,width,height);
			renderer.paintPhoto(target,source,photo,cell);
			if (wide) renderer.writeMappedPixels(wide,context,width,height);
			for (const _ of TilePhotoMask.paint(context,photo,source.width,source.height,cell,{x:0,y:0,w:width,h:height})) {}
			scaleLabel.textContent=Number((scale*100).toFixed(1))+'%';
			fit.setAttribute('aria-pressed',String(tab.fitting));
			actual.setAttribute('aria-pressed',String(!tab.fitting && scale===1));
			original.setAttribute('aria-pressed',String(tab.original));
			$('inspector-raw-label').hidden=!tab.original;
			onViewport();
		}
		function redraw() {
			if (frame!==null || !source) return;
			frame=requestAnimationFrame(()=>{
				frame=null;
				try {draw();}
				catch {
					canvas.width=canvas.height=0;
					releaseWide();
					showStatus('原寸表示を描画できませんでした。');
				}
			});
		}
		function setFit(value) {
			if (!tab || !source || !allowed()) return;
			tab.fitting=value;tab.scale=1;tab.x=tab.y=null;
			redraw();
		}
		function setOriginal(value) {
			if (!tab || tab.original===value) return;
			tab.original=value;
			$('inspector-raw-label').hidden=!value;
			original.setAttribute('aria-pressed',String(value));
			redraw();
		}
		fit.onclick=()=>setFit(true);
		actual.onclick=()=>setFit(false);
		original.onclick=()=>{
			if (!tab || !allowed()) return;
			onOriginal();
			setOriginal(!tab.original);
		};
		new ResizeObserver(redraw).observe(viewport);

		canvas.addEventListener('wheel',event=>{
			if (!source || !event.deltaY || !tab) return;
			event.preventDefault();
			if (!allowed() || isBusy()) return;
			const dimensions=imageSize(), fitted=viewportFit(dimensions)*dimensions.photo.zoom;
			const before=tab.fitting?fitted:tab.scale;
			const next=Math.max(Math.min(1,fitted),TileViewport.stepScale(before,event.deltaY<0?1:-1));
			if (next===before) return;
			if ((before>fitted && next<=fitted) || (before<fitted && next>=fitted)) {setFit(true);return;}
			geometry();
			const rect=canvas.getBoundingClientRect(), x=event.clientX-rect.left-viewport.clientWidth/2, y=event.clientY-rect.top-viewport.clientHeight/2;
			tab.x+=x/before-x/next;tab.y+=y/before-y/next;
			tab.fitting=false;tab.scale=next;
			redraw();
		},{passive:false});
		canvas.addEventListener('pointerdown',event=>{
			if (!source || !tab || !allowed() || isBusy() || event.isPrimary===false || ![0,1].includes(event.button)) return;
			const view=geometry();
			if (!view) return;
			const editing=event.button===0 && !tab.original && onEditStart(event,view);
			if (editing==='mask') return;
			if (!editing && tab.fitting) return;
			event.preventDefault?.();
			canvas.focus({preventScroll:true});
			pan={id:event.pointerId,x:event.clientX,y:event.clientY,editing};
			canvas.setPointerCapture(event.pointerId);
			onGestureChange();
		});
		canvas.addEventListener('pointermove',event=>{
			if (event.pointerId!==pan?.id) return;
			const dx=event.clientX-pan.x, dy=event.clientY-pan.y;
			if (pan.editing) onEditMove(dx,dy);
			else {tab.x-=dx/tab.scale;tab.y-=dy/tab.scale;redraw();}
			pan.x=event.clientX;pan.y=event.clientY;
		});
		function finish(cancel=false) {
			if (!pan) return false;
			const {id,editing}=pan;
			pan=null;
			if (canvas.hasPointerCapture?.(id)) canvas.releasePointerCapture(id);
			if (editing) onEditEnd(cancel);
			onGestureChange();
			return true;
		}
		for (const type of ['pointerup','pointercancel','lostpointercapture']) canvas.addEventListener(type,event=>{
			if (event.pointerId===pan?.id) finish(type!=='pointerup');
		});
		canvas.addEventListener('keydown',event=>{
			const direction={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[event.key];
			if (!source || tab.fitting || !allowed() || isBusy() || !Array.isArray(direction)) return;
			event.preventDefault();
			const step=(event.shiftKey?128:32)/tab.scale;
			tab.x+=step*direction[0];tab.y+=step*direction[1];redraw();
		});
		function discardAsset(assetId) {
			for (const [id,entry] of tabs) if (entry.photo.assetId===assetId) removeEntry(id);
			for (const cached of cache.keys()) if (cached.startsWith(assetId+'_')) discard(cached);
		}
		function reconcile(photos) {
			if (!tabs.size) return;
			const included=new Set(photos.map(photo=>photo.id));
			for (const id of tabs.keys()) if (!included.has(id)) removeEntry(id);
		}
		function clearCache() {
			if (tab) pick(null);
			for (const id of tabs.keys()) removeEntry(id);
			for (const cached of cache.keys()) discard(cached);
		}
		refreshTabs();
		return {show,switchTo,closeTab,update,syncControls,setOriginal,geometry,finish,discardAsset,clearCache,reconcile,
			has:id=>tabs.has(id),get photo(){return tab?.photo;},get interacting(){return !!pan;}};
	}
	return {create};
})();
