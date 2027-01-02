'use strict';
const $ = id => document.getElementById(id);
const collection = TileCollection.createCollection();
const assets = collection.assets, photos = collection.placements;
const editHistory=TileEditHistory.create();
const editFields=['row-mode','density','gap','padding','background','date-position','date-font-unit','date-font-size','date-color','date-outline'];
let selected = null, busy = false, arrangement = null, drag = null, cropMode = false;
let layoutKey = null, layoutOrder = null, layoutPending = false;
const selection=new Set();
let selectionAnchor=null, checkGesture=null, materialCheckGesture=null, selectionLayout;
const previewChecks=new Map();
const assetOf = p => collection.getAsset(p.assetId);
const canvas = $('preview'), ctx = canvas.getContext('2d');
const view=TileViewport.createViewport({
	viewport:$('canvas-viewport'),stage:$('canvas-stage'),wrap:$('canvas-wrap'),canvas,
	controls:{fit:$('view-fit'),actual:$('view-actual'),less:$('view-less'),value:$('view-zoom'),more:$('view-more'),reorder:$('view-reorder')},
	onChange:updateMiniEditor,onClick:selectAtPointer,onPhotoDragStart:beginPhotoDrag,onReorderModeChange:exitCropForReorder,
	onGestureChange:()=>photoInspector.syncControls()
});
const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
const previewWillReadFrequently=false;
const operations=TileOperations.create({
	$,lock,previewWillReadFrequently,
	onStart:()=>preloader.cancelScheduledPreload(),
	onEnd:()=>preloader.restartPreloading()
});
const {status,timeAsyncStage}=operations;
const cacheUsage=$('cache-usage');
const cacheNumber=new Intl.NumberFormat('ja-JP',{maximumFractionDigits:1});
const cache=TilePreviewCache.create((used,limit)=>{
	const amount=used>0 && used<.1?'<0.1':cacheNumber.format(used);
	const label=`キャッシュ ${amount} / ${cacheNumber.format(limit)} MiB`;
	if (cacheUsage.textContent!==label) cacheUsage.textContent=label;
});
const renderer=TilePhotoRender.create({cache,operations,tick,previewWillReadFrequently});
const {makeThumbnails,wideColorContext,writeMappedPixels,paintPhoto,paintDate,pixelCell,outputDateFontSize}=renderer;
const maskEditor=TileMaskEditor.create({
	$,canvas,
	getCompositePhotos:()=>photos,
	getTarget:()=>{
		const photo=chosen();
		if (photoInspector.photo) {
			const view=photoInspector.geometry();
			if (!photo || !view) return;
			const panel={x:0,y:0,w:view.width,h:view.height};
			return {photo,asset:assetOf(photo),cell:panel,layout:{width:view.width,height:view.height},preview:panel,imageCell:view.cell};
		}
		const cell=arrangement?.cells[photos.indexOf(photo)];
		if (photo && cell) return {photo,asset:assetOf(photo),cell,layout:arrangement,preview:pixelCell(cell,previewScale)};
	},
	onBegin:()=>{
		exitCropForReorder(true);
		view.setReorderMode(false);
		photoInspector.setOriginal(false);
		checkGesture=null;
		preloader.cancelScheduledPreload();
	},
	onChange:(...changed)=>{
		changed.forEach(updateBadge);
		if (changed.length>1) paintedBackground=null;
		render(false,changed[0]);
	},
	onCommit:label=>recordEdit(label),
	onUpdate:updateOverlays,
	onClose:()=>preloader.restartPreloading(),
	onGestureChange:()=>photoInspector.syncControls()
});
const preloader=TileColorPreload.create({
	$,assets,cache,renderer,operations,
	getColorSettings:()=>({colorMode,profileConversion,previewSize}),
	isBusy:()=>busy,isInteracting:()=>!!(drag || checkGesture || materialCheckGesture || maskEditor.active || photoInspector.photo || photoInspector.interacting)
});
const photoInspector=TilePhotoInspector.create({
	$,assetOf,renderer,getMode:()=>colorMode,isBusy:()=>busy,canSwitch:()=>!previewGestureActive(),
	onSwitch(photo) {
		closePreviewModes();
		if (photo) {
			$('settings-tab-photo').onclick();
			select(photo.id);
		} else {
			view.setEnabled(!busy && photos.length>0);
			updateOverlays();
			preloader.restartPreloading();
		}
	},
	onGestureChange:()=>photoInspector.syncControls(),
	onViewport:()=>maskEditor.drawOverlay(),
	onOriginal:()=>{closePreviewModes();updateOverlays();},
	onEditStart:startInspectorEdit,onEditMove:moveInspectorCrop,onEditEnd:finishInspectorCrop,
	decodePhoto:async (file,mode)=>{
		preloader.cancelScheduledPreload();
		if (preloader.running) await preloader.running;
		return renderer.decodePhoto(file,mode);
	}
});
function openPhotoInspector(photo) {
	if (!busy && photo) return photoInspector.show(photo);
}
$('view-original').onclick=()=>openPhotoInspector(chosen());
function previewGestureActive() {
	return !!(drag || checkGesture || materialCheckGesture || maskEditor.interacting || view.interacting);
}
function closePreviewModes() {
	maskEditor.close(false);
	cropMode=false;
	view.setReorderMode(false);
	previousPhotoClick=currentPhotoClick=null;
}
const {layoutPhotos, cropRect, resizeLayout, naturalLayoutWidth} = TileLayout;
const number = (id, fallback, min, max) => Math.max(min, Math.min(max, Number($(id).value) || fallback));
function syncSliderNumber(id) {
	const slider=$(id), field=$(id+'-value');
	field.value=String(slider.value);
	field.min=slider.min;
	field.max=slider.max;
}
for (const id of ['density','gap','padding','jpeg-quality','zoom']) {
	const slider=$(id), field=$(id+'-value');
	field.addEventListener('change',()=>{
		const value=Number(field.value);
		if (!busy && /^\d+$/.test(field.value) && Number.isSafeInteger(value) &&
			value>=Number(slider.min) && value<=Number(slider.max) && value!==Number(slider.value)) {
			slider.value=String(value);
			slider.dispatchEvent(new Event('input'));
			slider.dispatchEvent(new Event('change'));
		}
		syncSliderNumber(id);
	});
}
function options() {
	const size=preferences.size;
	const useSourceSize=size.axis==='height' || size.unit==='percent';
	const density=number('density',5,1,12), padding=number('padding',0,0,80);
	const count=useSourceSize?Math.min(density,Math.max(1,photos.length)):density;
	const requestedGap=number('gap',0,0,40);
	const width=useSourceSize?naturalLayoutWidth(photos.map(p=>oriented(p).w),count,requestedGap,padding):size.value;
	const mode=$('row-mode').value;
	// Limit spacing by the number of photos that can actually occupy a row.
	const spacingCount=Math.min(count,photos.length || count);
	const gapMax=['fixed','uniform'].includes(mode) && spacingCount>1 ? Math.min(40,Math.floor((width-padding*2-spacingCount)/(spacingCount-1))) : 40;
	$('gap').max=gapMax;
	const gap=Math.min(requestedGap,gapMax); $('gap').value=gap;
	return {width,density,count,gap,padding,mode,axis:size.axis,unit:size.unit,value:size.value};
}
function oriented(p) { const a=assetOf(p); return p.rotation % 180 ? {w:a.height,h:a.width} : {w:a.width,h:a.height}; }
function ratioOf(p) { const s=oriented(p); return p.ratio === 'original' ? s.w/s.h : p.ratio; }
const settingsChoices={
	'row-mode':['uniform','fixed','justify'],
	'date-position':['top-left','top-right','bottom-left','bottom-right'],
	'size-axis':['width','height'],
	'size-unit':['px','percent'],
	format:['image/jpeg','image/png','image/webp'],
	'profile-conversion':['standard','detail'],
	'preview-quality':['640','1280']
};
function choiceInput(id,value) {
	return $('choice-'+id+'-'+value.replace('image/',''));
}
function syncSettingsChoice(id) {
	for (const value of settingsChoices[id]) choiceInput(id,value).checked=$(id).value===value;
}
for (const [id,values] of Object.entries(settingsChoices)) {
	for (const value of values) choiceInput(id,value).addEventListener('change',()=>{
		$(id).value=value;
		$(id).dispatchEvent(new Event('change'));
	});
}
const settingsPanels=['all','photo','app'];
for (const panel of settingsPanels) {
	$('settings-tab-'+panel).onclick=()=>{
		if (panel!=='photo') maskEditor.close();
		for (const id of settingsPanels) {
			$('settings-'+id).hidden=panel!==id;
			$('settings-tab-'+id).setAttribute('aria-pressed',String(panel===id));
		}
	};
}
function snapshotEdit() {
	return {
		order:photos.map(photo=>photo.id),
		edits:assets.map(({placement:p})=>({
			id:p.id,rotation:p.rotation,flipX:p.flipX,flipY:p.flipY,ratio:p.ratio,zoom:p.zoom,
			px:p.px,py:p.py,redaction:p.redaction ?? null,customRatio:p.customRatio?{...p.customRatio}:null
		})),
		fields:Object.fromEntries(editFields.map(id=>[id,String($(id).value)])),
		dateEnabled:!!$('date-labels').checked,
		dateFontValues:{...dateFontValues},
		size:{...preferences.size}
	};
}
function updateEditHistoryButtons() {
	for (const [redoing,id,verb,shortcut] of [
		[false,'undo-edit','取り消し','Ctrl+Z'],[true,'redo-edit','やり直し','Ctrl+Y']
	]) {
		const button=$(id), label=editHistory.label(redoing);
		button.disabled=busy || !label;
		button.title=label?`${verb}：${label} (${shortcut})`:`${verb} (${shortcut})`;
	}
}
function recordEdit(label) {
	if (busy) return;
	editHistory.record(label,snapshotEdit());
	updateEditHistoryButtons();
}
function applyEditHistory(redoing) {
	if (busy || previewGestureActive() || photoInspector.interacting) return false;
	const state=editHistory.step(redoing);
	if (!state) return false;

	const byId=new Map(assets.map(asset=>[asset.placement.id,asset.placement]));
	const known=new Set(state.edits.map(edit=>edit.id));
	const laterImports=photos.filter(photo=>!known.has(photo.id));
	for (const {id,customRatio,...edit} of state.edits) {
		const photo=byId.get(id);
		if (!photo) continue;
		Object.assign(photo,edit);
		if (customRatio) photo.customRatio={...customRatio};
		else delete photo.customRatio;
	}
	photos.splice(0,photos.length,...state.order.map(id=>byId.get(id)).filter(Boolean),...laterImports);
	const included=new Set(photos.map(photo=>photo.id));
	for (const id of selection) if (!included.has(id)) selection.delete(id);
	const active=included.has(selected)?selected:chooseRemainingPhoto();
	if (!included.has(selectionAnchor)) selectionAnchor=active;

	preferences.restoreSize({...state.size});
	for (const [id,value] of Object.entries(state.fields)) $(id).value=value;
	$('date-labels').checked=state.dateEnabled;
	Object.assign(dateFontValues,state.dateFontValues);
	dateFontUnit=$('date-font-unit').value;
	updateDateSettings(false);
	paintedBackground=null;
	rebuildList();
	for (const asset of assets) updateBadge(asset.placement);
	setActivePhoto(active,null,true);
	preferences.save();
	editHistory.sync(snapshotEdit());
	updateEditHistoryButtons();
	return true;
}
$('undo-edit').onclick=()=>applyEditHistory(false);
$('redo-edit').onclick=()=>applyEditHistory(true);
document.addEventListener('keydown',event=>{
	if (!(event.ctrlKey || event.metaKey) || event.altKey ||
		event.target?.closest?.('input,textarea,select,[contenteditable]:not([contenteditable="false"])')) return;
	const key=event.key?.toLowerCase();
	if ((key==='z' || key==='y') && applyEditHistory(key==='y' || event.shiftKey)) event.preventDefault();
});

function lock(value) {
	finishMaterialCheckGesture();
	busy = value;
	if (busy) {
		photoInspector.finish(true);
		maskEditor.close(false);
		checkGesture=null;
		clearFileDropIndicator();
	}
	document.querySelectorAll('button,input,select,textarea').forEach(el => {el.disabled=value;});
	xmpSettings.syncButtons(value);
	profileSelect.disabled=value || colorMode==='ignore';
	for (const mode of settingsChoices['profile-conversion']) {
		choiceInput('profile-conversion',mode).disabled=profileSelect.disabled;
	}
	if (!value) {
		$('clear').disabled=!assets.length;
		preferences.syncHistoryControls();
	}
	$('sort-preview').disabled=value || !photos.length;
	view.setEnabled(!value && photos.length>0 && !photoInspector.photo);
	photoInspector.update();
	updateEditHistoryButtons();
	updateMiniEditor();
	updateOutputSize();
	updateJpegEstimate();
	exporter.syncButtons();
	materialCleanup.syncControls();
}
async function makePhoto(file, signal) {
	const capturedAt=await timeAsyncStage('exif',()=>TileExif.readCapturedAt(file));
	if (signal?.aborted) return null;
	const thumbnails=await makeThumbnails(file,signal,colorMode,previewSize);
	return thumbnails && {file,name:file.name,capturedAt,...thumbnails};
}
async function importFiles(files, generateSamples=false) {
	if (busy || (!generateSamples && !files.length)) return;
	const signal=operations.begin(files.length,generateSamples?'サンプル読み込み':'写真の読み込み',colorMode,previewSize);
	const initialCount=assets.length, initialPlacements=photos.length, failures=[];
	const sort=$('preview-sort').value, direction=$('preview-direction').value;
	const renderImported=()=>{
		collection.sortPlacements(sort,direction,initialPlacements);
		render();
	};
	try {
		if (preloader.running) await preloader.wait();
		if (signal.aborted) return;
		if (generateSamples) {
			status('サンプル画像を作成中…');
			files=await TileSampleImages.makeFiles(signal,assets.at(-1)?.file);
		}
		operations.timing.total=files.length;
		if (files.length) {$('progress').max=files.length;$('progress').value=0;}
		for (let i=0;i<files.length && !signal.aborted;i++) {
			status(`写真を読み込み中 ${i+1} / ${files.length}：${files[i].name}`);
			try {
				const photo=await makePhoto(files[i],signal);
				if (photo && !signal.aborted) collection.importAsset(photo);
			} catch {if (!signal.aborted) failures.push(files[i].name);}
			if (signal.aborted) break;
			$('progress').value=i+1;
			if (i%5===0 && i<files.length-1) renderImported();
			await tick();
		}
		renderImported(); rebuildList();
		editHistory.sync(snapshotEdit());
		if (!signal.aborted) {
			if (failures.length) status('読み込めなかった写真：'+failures.join('、'),{popup:true});
			else status('写真'+(assets.length-initialCount)+'枚を読み込みました。');
		}
	} catch (error) {
		if (!signal.aborted) status(`${generateSamples?'サンプルを読み込めませんでした':'写真を読み込めませんでした'}：${error.message}`,{popup:true});
	} finally {
		if (signal.aborted) status(`読み込みを中断しました。取り込み済み ${assets.length-initialCount}枚。`);
		operations.end();
		$('files').value='';
	}
}
let dateSettings=null, paintedDateSettings=null;
let dateFontUnit='reference', renderedDateFontSize=0;
const dateFontValues={reference:120,'line-width':60,px:24};
const dateFontLabels={
	reference:`写真の短辺${TileSettings.dateReferenceSide} px換算`,
	'line-width':'写真枠の横幅に対する割合 %',
	px:'文字サイズ px'
};
function updateDateSettings(redraw=true) {
	const sizeInput=$('date-font-size');
	const unit=$('date-font-unit').value || 'reference';
	if (unit===dateFontUnit) {
		dateFontValues[unit]=TileSettings.parseDateFontSize(sizeInput.value,unit)??dateFontValues[unit];
	}
	dateFontUnit=unit;
	$('date-font-unit').value=unit;
	sizeInput.setAttribute('aria-label',dateFontLabels[unit]);
	Object.assign(sizeInput,TileSettings.dateFontBounds(unit));
	sizeInput.value=dateFontValues[unit];
	dateSettings=$('date-labels').checked?{
		position:$('date-position').value,color:$('date-color').value,outline:$('date-outline').value,fontSize:dateFontValues[unit],unit
	}:null;
	$('date-options').disabled=!dateSettings;
	$('date-position-options').disabled=!dateSettings;
	if (redraw) render();
}
let previewScale=1, paintedBackground=null, paintedColorProfile, paintedPreviewSize;
function paintCell(cell, restoreBackground=true) {
	const photo=photos[cell.index];
	const rect=pixelCell(cell,previewScale);
	if (!rect.w || !rect.h) return;
	if (restoreBackground) {
		ctx.fillStyle=paintedBackground;
		ctx.fillRect(rect.x,rect.y,rect.w,rect.h);
	}
	const asset=assetOf(photo);
	paintPhoto(ctx,asset.thumb,photo,rect);
	for (const strip of TilePhotoMask.paint(ctx,photo,asset.thumb.width,asset.thumb.height,rect)) { /* Draw synchronously for the preview. */ }
	paintDate(ctx,asset,rect,dateSettings,renderedDateFontSize*previewScale);
}
function positionOverlay(element,rect) {
	element.hidden=!rect;
	if (!rect) return;
	element.style.left=rect.x/arrangement.width*100+'%';
	element.style.top=rect.y/arrangement.height*100+'%';
	element.style.height=rect.h/arrangement.height*100+'%';
	if (rect.w!==undefined) element.style.width=rect.w/arrangement.width*100+'%';
}
function updatePreviewSelection() {
	const layer=$('preview-selection');
	if (selectionLayout!==arrangement) {
		selectionLayout=arrangement;
		layer.replaceChildren();
		previewChecks.clear();
		for (const cell of arrangement?.cells ?? []) {
			const photo=photos[cell.index];
			const box=document.createElement('div'), check=document.createElement('button');
			box.className='preview-select-cell';
			check.className='preview-select-check';
			check.type='button';
			check.setAttribute('role','checkbox');
			check.setAttribute('aria-label',assetOf(photo).name+'を選択');
			check.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4 10-10"/></svg>';
			check.addEventListener('pointerdown',event=>beginCheckGesture(event,photo.id));
			check.addEventListener('click',event=>{
				if (event.detail===0 && !busy && !drag) {
					selectionAnchor=photo.id;
					applyCheckSelection([photo.id],!selection.has(photo.id));
				}
			});
			positionOverlay(box,cell);
			box.append(check);
			layer.append(box);
			previewChecks.set(photo.id,{box,check});
		}
	}
	const showChecks=$('selection-checks').checked && !maskEditor.active;
	for (const [id,{box,check}] of previewChecks) {
		const checked=selection.has(id);
		box.classList.toggle('group-selected',checked && id!==selected);
		check.hidden=!showChecks;
		check.disabled=busy;
		check.setAttribute('aria-checked',String(checked));
	}
	const count=$('selection-count');
	count.hidden=selection.size<2;
	count.textContent=selection.size+'枚選択';
}
function updateOverlays() {
	updatePreviewSelection();
	const cell=selected && arrangement?.cells.find(c=>photos[c.index]?.id===selected);
	positionOverlay($('selection-frame'),cell);
	$('selection-frame').classList.toggle('cropping',cropMode);
	positionOverlay($('insertion-line'),drag?.moved && !cropMode && drag.target);
	updateMiniEditor();
}
function updateOutputSize(o=options(),ratios=photos.map(ratioOf)) {
	const size=preferences.size, slider=$('size-slider');
	const [minimum,limit]=preferences.valueBounds(size);
	let original=100;
	if (ratios.length && size.unit==='px') {
		const count=Math.min(o.density,photos.length);
		const width=naturalLayoutWidth(photos.map(p=>oriented(p).w),count,o.gap,o.padding);
		original=width;
		if (size.axis==='height') {
			const average=ratios.reduce((sum,ratio)=>sum+ratio,0)/ratios.length;
			original=Math.round(layoutPhotos(ratios,width,(width-o.padding*2)/count/average,o.gap,o.padding,{mode:o.mode,count}).height);
		}
	}
	const maximum=Math.min(limit,Math.max(minimum,original));
	slider.min=minimum;
	slider.max=maximum;
	slider.value=Math.min(size.value,maximum);
	slider.disabled=busy || !ratios.length || maximum<=minimum;
	const unit=size.unit==='px'?'px':'%';
	$('size-value-unit').textContent=unit;
	const rangeLabel=ratios.length?`${minimum.toLocaleString()}–${maximum.toLocaleString()} ${unit}`:'';
	$('size-slider-limit').textContent=rangeLabel;
	slider.title=rangeLabel;
	$('output-dimensions').value=arrangement && !layoutPending
		?`${arrangement.width.toLocaleString()} × ${arrangement.height.toLocaleString()} px`
		:layoutPending?'配置の更新待ち':'—';
	const summary=$('bar-composition');
	summary.hidden=!photos.length;
	summary.textContent=`配置 ${photos.length}枚　${$('output-dimensions').value}`;
	summary.title=arrangement && !layoutPending
		? `${summary.textContent} ／ ${arrangement.rows.length}行`
		: summary.textContent;
}
function render(forceLayout = false, editedPhoto = null) {
	photoInspector.reconcile(photos);
	for (const id of Object.keys(settingsChoices)) syncSettingsChoice(id);
	const previous=arrangement;
	const dateFontPreview=$('date-font-preview');
	dateFontPreview.hidden=!dateSettings || dateSettings.unit==='px' || !photos.length;
	if (dateFontPreview.hidden) $('date-font-size').title='';
	const o=options();
	$('asset-count').textContent=`${assets.length}枚`;
	$('materials-empty').hidden=assets.length>0;
	for (const id of ['density','gap','padding']) syncSliderNumber(id);
	$('density-label').textContent=o.mode==='fixed'?'1行の写真数':o.mode==='uniform'?'縦写真の枚数目安':'1行の写真の目安';
	$('empty').hidden=photos.length>0; $('canvas-wrap').hidden=!photos.length;
	$('canvas-stage').hidden=!photos.length;
	view.setEnabled(!busy && photos.length>0 && !photoInspector.photo);
	if (!busy) $('clear').disabled=!assets.length;
	$('sort-preview').disabled=busy || !photos.length;
	if (!photos.length) {
		if (arrangement) {canvas.width=0;canvas.height=0;}
		arrangement=null; layoutKey=null; layoutOrder=null; layoutPending=false;
		exporter.syncButtons();
		$('export').disabled=true;$('layout-pending').hidden=true;
		view.layout(0,0);updateOverlays();updateOutputSize(o,[]);updateJpegEstimate();return;
	}
	const ratios=photos.map(ratioOf), average=ratios.reduce((a,b)=>a+b,0)/ratios.length;
	const key=JSON.stringify([o,photos.map(p=>p.id),ratios]);
	const order=JSON.stringify(photos.map(p=>p.id));
	if (layoutKey!==key && (forceLayout===true || $('auto-layout').checked || !arrangement || layoutOrder!==order)) {
		const base=layoutPhotos(ratios,o.width,(o.width-o.padding*2)/o.count/average,o.gap,o.padding,{mode:o.mode,count:o.count});
		const scale=o.unit==='percent'?o.value/100:o.axis==='height'?o.value/base.height:1;
		arrangement=resizeLayout(base,scale);
		if (o.axis==='height' && o.unit==='px') arrangement.height=o.value;
		layoutKey=key;layoutOrder=order;
	}
	const wasPending=layoutPending;
	layoutPending=layoutKey!==key;
	$('layout-pending').hidden=!layoutPending;
	exporter.syncButtons();
	$('export').title=layoutPending?'「配置を自動更新」をオンにしてから保存':'';
	updateOutputSize(o,ratios);
	// Keep the interactive canvas bounded even for very tall collections.
	const drawWidth=arrangement.width;
	const maxPreviewWidth=previewSize===1280?3200:1600;
	previewScale=Math.min(1,maxPreviewWidth/drawWidth,7000/arrangement.height,Math.sqrt(12000000/(drawWidth*arrangement.height)));
	const repaint=arrangement!==previous || paintedBackground!==$('background').value ||
		paintedDateSettings!==dateSettings || paintedColorProfile!==colorMode || paintedPreviewSize!==previewSize;
	if (repaint) {
		const width=Math.max(1,Math.round(drawWidth*previewScale)), height=Math.max(1,Math.round(arrangement.height*previewScale));
		if (canvas.width!==width) canvas.width=width;
		if (canvas.height!==height) canvas.height=height;
		paintedBackground=$('background').value;
		paintedColorProfile=colorMode;
		paintedPreviewSize=previewSize;
		paintedDateSettings=dateSettings;
		renderedDateFontSize=dateSettings?outputDateFontSize(ctx,dateSettings,arrangement.cells):0;
		if (!dateFontPreview.hidden) {
			const rounded=renderedDateFontSize<.01?'<0.01':renderedDateFontSize.toLocaleString('ja-JP',{maximumFractionDigits:2});
			dateFontPreview.textContent=`出力時 ${rounded} px`;
			$('date-font-size').title=dateFontPreview.textContent;
		}
		ctx.fillStyle=paintedBackground;
		ctx.fillRect(0,0,width,height);
		for (const cell of arrangement.cells) paintCell(cell,false);
	} else if (editedPhoto) {
		const cell=arrangement.cells[photos.indexOf(editedPhoto)];
		if (cell) paintCell(cell);
	}
	if (arrangement!==previous) view.layout(drawWidth,arrangement.height);
	updateOverlays();
	photoInspector.update();
	if (repaint || editedPhoto || wasPending!==layoutPending) updateJpegEstimate();
}
function updateMiniEditor() {
	const p=chosen(), cell=arrangement?.cells.find(c=>photos[c.index]?.id===selected);
	updatePhotoSettings(p);
	maskEditor.update(p,busy);
	photoInspector.syncControls();
	$('inspector-image').classList.toggle('crop-mode',cropMode);
	$('inspector-image').classList.toggle('mask-editing',maskEditor.active);
	const bar=$('mini-editor'), handle=$('reorder-handle'), original=$('view-original');
	original.disabled=busy || !p;
	original.hidden=true;
	bar.hidden=!!photoInspector.photo || !p || !cell || busy || !!drag?.moved || maskEditor.active;
	canvas.classList.toggle('mask-editing',maskEditor.active);
	handle.hidden=true;
	canvas.classList.toggle('crop-mode',cropMode);
	canvas.classList.toggle('moving',!!drag?.moved && !cropMode);
	if (!p || !cell) {canvas.removeAttribute('aria-describedby'); return;}
	const tooltip=$('photo-tooltip');
	tooltip.textContent=tooltip.title=assetOf(p).name;
	canvas.setAttribute('aria-describedby','photo-tooltip');
	$('flip-horizontal').setAttribute('aria-pressed',String(!!p.flipX));
	$('flip-vertical').setAttribute('aria-pressed',String(!!p.flipY));
	$('crop-mode').setAttribute('aria-pressed',String(cropMode));
	$('crop-mode').title=cropMode?'完了':'切り取り';
	$('crop-mode').setAttribute('aria-label',$('crop-mode').title);
	const index=photos.indexOf(p);
	$('earlier').disabled=busy || index===0; $('later').disabled=busy || index===photos.length-1;
	if (bar.hidden) return;
	const rect=canvas.getBoundingClientRect(), bounds=previewBounds();
	const area=$('canvas-area').getBoundingClientRect();
	const left=rect.left+cell.x/arrangement.width*rect.width;
	const top=rect.top+cell.y/arrangement.height*rect.height;
	const right=left+cell.w/arrangement.width*rect.width;
	const bottom=top+cell.h/arrangement.height*rect.height;
	if (right<=bounds.left || left>=bounds.right || bottom<=bounds.top || top>=bounds.bottom) {
		bar.hidden=true;
		return;
	}
	const visibleLeft=Math.max(left,bounds.left), visibleTop=Math.max(top,bounds.top);
	const visibleWidth=Math.min(right,bounds.right)-visibleLeft;
	const visibleHeight=Math.min(bottom,bounds.bottom)-visibleTop;
	const buttons=!cropMode && photos.length>1?[handle,original]:[original];
	const inset=Math.min(3,visibleWidth/8,visibleHeight/8);
	const size=Math.min(25,visibleWidth-2*inset,(visibleHeight-(buttons.length+1)*inset)/buttons.length);
	buttons.forEach((button,index)=>{
		button.style.left=(visibleLeft-area.left+inset)+'px';
		button.style.top=(visibleTop-area.top+inset+index*(size+inset))+'px';
		button.style.width=button.style.height=size+'px';
		button.hidden=false;
	});
	const gap=4;
	bar.style.maxWidth=`${Math.max(0,bounds.right-bounds.left-2*gap)}px`;
	const barWidth=bar.offsetWidth, barHeight=bar.offsetHeight;
	const anchor=(Math.max(left,bounds.left)+Math.min(right,bounds.right))/2;
	const minLeft=bounds.left+gap, maxLeft=bounds.right-gap-barWidth;
	const minTop=bounds.top+gap, maxTop=bounds.bottom-gap-barHeight;
	const above=top-gap-barHeight;
	const x=Math.max(minLeft,Math.min(anchor-barWidth/2,maxLeft));
	const y=Math.max(minTop,Math.min(above>=minTop?above:bottom+gap,maxTop));
	bar.style.left=`${x-area.left}px`;
	bar.style.top=`${y-area.top}px`;
}
let excludedPhotoId=null;
function updatePhotoUpscaleWarning(photo) {
	const warning=$('photo-upscale-warning');
	const cell=photo && !layoutPending && arrangement?.cells[photos.indexOf(photo)];
	let message='';
	if (cell) {
		const {w,h}=pixelCell(cell);
		if (w>0 && h>0) {
			const original=oriented(photo);
			const crop=cropRect(original.w,original.h,w/h,photo.zoom,photo.px,photo.py);
			if (Math.max(w/crop.w,h/crop.h)>1+1e-7) {
				message='合成保存で切り取り後の写真が出力枠より小さいため、拡大されて画質が低下することがあります。';
			}
		}
	}
	if (warning.textContent!==message) warning.textContent=message;
}
function updatePhotoSettings(photo) {
	updatePhotoUpscaleWarning(photo);
	const excluded=collection.getAsset(excludedPhotoId);
	const canRestore=excluded && !photos.includes(excluded.placement);
	$('photo-restore').hidden=!canRestore;
	$('photo-restore').disabled=busy;
	if (canRestore) $('photo-restore').title=excluded.name+'を配置に戻す';
	$('photo-settings-empty').hidden=!!photo || !!canRestore;
	if (!photo) return;
	const index=photos.indexOf(photo);
	$('photo-placement').value=`${index+1} / ${photos.length}枚目`;
	$('photo-earlier').disabled=busy || index===0;
	$('photo-later').disabled=busy || index===photos.length-1;
	$('photo-flip-horizontal').setAttribute('aria-pressed',String(photo.flipX));
	$('photo-flip-vertical').setAttribute('aria-pressed',String(photo.flipY));
	const crop=$('photo-crop-mode');
	crop.setAttribute('aria-pressed',String(cropMode));
	$('photo-crop-label').textContent=cropMode?'完了':'切り取り位置を調整';
}
const materialCards=new Map();
let markedCard=null;
const materialCleanup=TileMaterialCleanup.create({
	$,assets,photos,rebuildList,isBusy:()=>busy,onDelete:deleteAssets,
	onModeChange(active) {
		if (active) preloader.cancelScheduledPreload();
		lock(active);
		if (!active) preloader.restartPreloading();
	}
});
function rebuildList() {
	const list=$('photo-list'), scroll=list.scrollTop;
	if (!assets.length) {materialCards.clear();markedCard=null;}
	const ordered=[];
	collection.materials($('material-sort').value || 'preview',$('material-direction').value || 'asc').forEach(({asset,included})=>{
		let card=materialCards.get(asset.id);
		if (card) {
			card.children[0].checked=included;
			card.children[4].hidden=!included || materialCleanup.active;
			card.classList.toggle('unused',!included);
			materialCleanup.updateRow(asset,card);
			ordered.push(card);
			return;
		}
		card=document.createElement('div');
		const button=document.createElement('button'), img=document.createElement('img');
		card.className=`material${included?'':' unused'}`; card.dataset.assetId=asset.id;
		const check=document.createElement('input');check.type='checkbox';check.checked=included;check.disabled=busy;
		check.className='material-check';check.title='配置する';check.setAttribute('aria-label',`${asset.name}を配置する`);
		check.addEventListener('change',()=>setMaterialPlacement([asset],check.checked));
		check.addEventListener('pointerdown',event=>beginMaterialCheckGesture(event,card,check,false));
		button.className='material-select';button.disabled=busy;
		const modified=Number.isFinite(asset.file.lastModified)?new Date(asset.file.lastModified).toLocaleString('ja-JP'):'不明';
		button.title=`${asset.name}\n更新日時：${modified}\n撮影日時：${asset.capturedAt || '不明'}`;button.setAttribute('aria-label',asset.name);
		img.src=asset.previewUrl; img.alt='';img.draggable=false;button.append(img);
		const details=document.createElement('span');details.className='material-details';
		const filename=document.createElement('span');filename.className='material-name';filename.textContent=asset.name;details.append(filename);
		const dateText=renderer.formatPhotoDate(asset);
		if (dateText) {
			const date=document.createElement('small');date.className='material-date';date.textContent=dateText;
			details.append(date);
		}
		button.append(details);
		button.addEventListener('click',()=>{
			if (materialCleanup.active) {
				materialCleanup.toggle(asset,card);
				return;
			}
			if (busy || previewGestureActive() || photoInspector.interacting) return;
			const p=photos.find(p=>p.assetId===asset.id);
			if (photoInspector.photo && p && photoInspector.has(p.id)) {
				photoInspector.switchTo(p.id);
				return;
			}
			select(p?.id || null);
			if (p) scrollToSelected();
		});
		const edit=document.createElement('span');edit.className='edit-badge';edit.textContent='✎';edit.setAttribute('role','img');
		const removal=document.createElement('span'), remove=document.createElement('input'), duplicate=document.createElement('small');
		removal.className='material-removal';
		remove.type='checkbox';
		remove.setAttribute('aria-label',asset.name+'を削除対象にする');
		remove.addEventListener('change',()=>materialCleanup.toggle(asset,card));
		remove.addEventListener('pointerdown',event=>beginMaterialCheckGesture(event,card,remove,true));
		removal.append(remove,duplicate);
		const original=document.createElement('button');
		original.className='small material-original';original.type='button';original.innerHTML=$('view-original').innerHTML;
		original.disabled=busy;original.hidden=!included || materialCleanup.active;
		original.title=asset.name+' を原寸表示';original.setAttribute('aria-label',original.title);
		original.onclick=()=>{if (photos.includes(asset.placement)) openPhotoInspector(asset.placement);};
		card.append(check,button,edit,removal,original);materialCards.set(asset.id,card);ordered.push(card);
		materialCleanup.updateRow(asset,card);
		updateBadge(asset.placement);
	});
	if (list.children.length!==ordered.length || ordered.some((card,i)=>list.children[i]!==card)) {
		list.replaceChildren(...ordered);list.scrollTop=scroll;
	}
	materialCleanup.syncControls();
}
function setMaterialPlacement(items,checked) {
	if (busy) return;
	if (checked) {
		let after=selected;
		for (const asset of items) after=collection.addPlacement(asset.id,after).id;
		rebuildList();
		select(after);
		scrollToSelected();
	} else {
		const removed=new Set(items.map(asset=>asset.placement.id));
		for (const id of removed) {
			collection.removePlacement(id);
			selection.delete(id);
		}
		rebuildList();
		if (removed.has(selected)) setActivePhoto(chooseRemainingPhoto());
		else render();
		if (removed.has(selectionAnchor)) selectionAnchor=selected;
	}
	recordEdit(checked?'写真を配置':'写真を配置から外す');
	if (items.length===1) materialCards.get(items[0].id)?.children[0].focus({preventScroll:true});
}

const materialList=$('photo-list');
function beginMaterialCheckGesture(event,card,check,removing) {
	if (materialCheckGesture || checkGesture || drag || maskEditor.interacting || photoInspector.interacting || check.disabled ||
		(removing ? !materialCleanup.manual : busy) || event.button!==0 || event.isPrimary===false) return;
	event.preventDefault();
	check.focus({preventScroll:true});
	materialList.setPointerCapture(event.pointerId);
	const checked=!check.checked;
	materialCheckGesture={pointerId:event.pointerId,checked,removing,x:event.clientX,y:event.clientY,checks:new Map([[card,check]])};
	check.checked=checked;
}

function extendMaterialCheckGesture(event) {
	const gesture=materialCheckGesture;
	if (gesture?.pointerId!==event.pointerId) return;
	const to={x:event.clientX,y:event.clientY}, bounds=visibleBounds(materialList);
	const rows=Array.from(materialList.children);
	if (to.y<gesture.y) rows.reverse();
	for (const card of rows) {
		const check=gesture.removing?card.children[3].children[0]:card.children[0];
		if (card.hidden || check.disabled || check.checked===gesture.checked || !checkCrossed(check,bounds,gesture,to)) continue;
		gesture.checks.set(card,check);
		check.checked=gesture.checked;
	}
	Object.assign(gesture,to);
}

function finishMaterialCheckGesture(commit=false) {
	const gesture=materialCheckGesture;
	if (!gesture) return;
	materialCheckGesture=null;
	if (!commit) {
		for (const check of gesture.checks.values()) check.checked=!gesture.checked;
		return;
	}
	const items=Array.from(gesture.checks.keys(),card=>[collection.getAsset(card.dataset.assetId),card]);
	if (gesture.removing) materialCleanup.setChecked(items,gesture.checked);
	else setMaterialPlacement(items.map(([asset])=>asset),gesture.checked);
}

materialList.addEventListener('pointermove',extendMaterialCheckGesture);
for (const type of ['pointerup','pointercancel','lostpointercapture']) {
	materialList.addEventListener(type,event=>{
		if (materialCheckGesture?.pointerId!==event.pointerId) return;
		if (type==='pointerup') extendMaterialCheckGesture(event);
		finishMaterialCheckGesture(type==='pointerup');
	});
}
function updateBadge(p) {
	const card=materialCards.get(p.assetId);
	if (!card) return;
	const edit=card.children[2], fields=collection.editedFields(p);
	edit.hidden=!fields.length;edit.title='編集済み：'+fields.join('、');edit.setAttribute('aria-label',edit.title);
}
function syncPreviewOrder() {
	if ($('material-sort').value==='preview') rebuildList();
}
function revealMaterial() {
	const p=chosen();if(!p)return;
	const row=materialCards.get(p.assetId);
	row?.scrollIntoView({block:'nearest',inline:'nearest'});
}
function scrollToSelected() {
	const cell=arrangement?.cells.find(c=>photos[c.index].id===selected);
	if (!cell) return;
	view.reveal(cell);
}
function chosen() {return photos.find(p=>p.id===selected);}
function select(id, editedPhoto=null) {
	if (!editedPhoto) {
		selection.clear();
		if (id) selection.add(id);
		selectionAnchor=id;
	}
	setActivePhoto(id,editedPhoto);
}
function chooseRemainingPhoto() {
	return photos.find(photo=>selection.has(photo.id))?.id ?? null;
}
function forgetSelection(id) {
	selection.delete(id);
	if (id===selected) setActivePhoto(chooseRemainingPhoto());
	if (id===selectionAnchor) selectionAnchor=selected;
}
function setActivePhoto(id, editedPhoto=null, forceLayout=false) {
	if (photoInspector.photo && photoInspector.photo.id!==id) photoInspector.switchTo(null);
	const previous=selected;
	if (id!==selected) {maskEditor.close(false);cropMode=false;drag=null;}
	selected=id; const p=chosen(); $('editor').hidden=!p;
	if (p) {
		const a=assetOf(p);
		$('photo-info').textContent=`${a.name}　${a.width.toLocaleString()} × ${a.height.toLocaleString()} px ／ ${Math.round(a.file.size/1024/1024*10)/10} MB`;
		const standard=['original', '0.6666666667','0.75','1','1.3333333333','1.5','1.7777777778'];
		const val=String(p.ratio); $('ratio').value=standard.includes(val) && !p.customRatio?val:'custom';
		$('custom-ratio').hidden=$('ratio').value!=='custom';
		$('ratio-w').value=p.customRatio?.w ?? 4; $('ratio-h').value=p.customRatio?.h ?? 3;
		$('zoom').value=Math.round(p.zoom*100);
		syncSliderNumber('zoom');
	}
	if (previous!==id) markedCard?.classList.remove('selected');
	markedCard=p?materialCards.get(p.assetId):null;
	markedCard?.classList.add('selected');
	if (editedPhoto) updateBadge(editedPhoto);
	render(forceLayout,editedPhoto);
	if (!editedPhoto) revealMaterial();
}
function changePhoto(fn,label) {
	const photo=chosen();
	if (!photo || busy || photoInspector.interacting || maskEditor.interacting) return;
	photoInspector.setOriginal(false);
	fn(photo);
	select(photo.id,photo);
	if (label) recordEdit(label);
}
function point(event) {
	const rect=canvas.getBoundingClientRect();
	return {x:(event.clientX-rect.left)/rect.width*arrangement.width, y:(event.clientY-rect.top)/rect.height*arrangement.height};
}
function previewBounds() {
	return visibleBounds($('canvas-viewport'));
}
function visibleBounds(viewport) {
	const rect=viewport.getBoundingClientRect();
	const left=rect.left+viewport.clientLeft, top=rect.top+viewport.clientTop;
	return {left,top,right:left+viewport.clientWidth,bottom:top+viewport.clientHeight};
}
function cellAtPointer(event) {
	const pos=point(event);
	return arrangement.cells.find(cell=>pos.x>=cell.x && pos.x<cell.x+cell.w && pos.y>=cell.y && pos.y<cell.y+cell.h);
}
const compositionArea=$('canvas-area');
let previousPhotoClick=null, currentPhotoClick=null;
compositionArea.addEventListener('pointerdown',()=>{
	previousPhotoClick=currentPhotoClick;
	currentPhotoClick=null;
},true);
compositionArea.addEventListener('dblclick',event=>{
	if (!currentPhotoClick || previousPhotoClick!==currentPhotoClick || busy || !arrangement || cropMode || maskEditor.active ||
		drag || checkGesture || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
	const cell=cellAtPointer(event);
	const photo=cell && photos[cell.index];
	if (photo?.id===currentPhotoClick) {
		previousPhotoClick=currentPhotoClick=null;
		event.preventDefault();
		openPhotoInspector(photo);
	}
});
function selectAtPointer(event) {
	if (busy || !arrangement || drag || checkGesture || maskEditor.active) return;
	const cell=cellAtPointer(event);
	if (!cell) {select(null);return;}
	const id=photos[cell.index].id;
	const additive=event.ctrlKey || event.metaKey;
	if (!cropMode && !additive && !event.shiftKey && !event.altKey) currentPhotoClick=id;
	if (event.shiftKey) {
		const anchor=photos.findIndex(photo=>photo.id===(selectionAnchor??selected));
		if (anchor<0) {select(id);return;}
		if (!additive) selection.clear();
		const start=Math.min(anchor,cell.index), end=Math.max(anchor,cell.index);
		for (let index=start;index<=end;index++) selection.add(photos[index].id);
		setActivePhoto(id);
	} else if (additive) {
		selectionAnchor=id;
		applyCheckSelection([id],!selection.has(id));
	} else select(id);
}

function applyCheckSelection(ids, checked) {
	let active=selected, changed=false;
	for (const id of ids) {
		if (selection.has(id)===checked) continue;
		changed=true;
		if (checked) {selection.add(id);active=id;}
		else selection.delete(id);
	}
	if (changed) setActivePhoto(selection.has(active)?active:chooseRemainingPhoto());
}

const previewSelectionLayer=$('preview-selection');
function beginCheckGesture(event,id) {
	if (busy || drag || checkGesture || event.button!==0 || event.isPrimary===false) return;
	event.preventDefault();
	$('canvas-viewport').focus({preventScroll:true});
	selectionAnchor=id;
	const checked=!selection.has(id);
	checkGesture={pointerId:event.pointerId,checked,x:event.clientX,y:event.clientY};
	previewSelectionLayer.setPointerCapture(event.pointerId);
	applyCheckSelection([id],checked);
}

function segmentIntersects(rect,from,to) {
	let enter=0, exit=1;
	for (const [start,end,min,max] of [
		[from.x,to.x,rect.left,rect.right],
		[from.y,to.y,rect.top,rect.bottom]
	]) {
		if (start===end) {
			if (start<min || start>max) return false;
		} else {
			const first=(min-start)/(end-start), last=(max-start)/(end-start);
			enter=Math.max(enter,Math.min(first,last));
			exit=Math.min(exit,Math.max(first,last));
			if (enter>exit) return false;
		}
	}
	return true;
}

function checkCrossed(check,bounds,from,to) {
	const rect=check.getBoundingClientRect();
	const visible={
		left:Math.max(rect.left,bounds.left),right:Math.min(rect.right,bounds.right),
		top:Math.max(rect.top,bounds.top),bottom:Math.min(rect.bottom,bounds.bottom)
	};
	return visible.left<visible.right && visible.top<visible.bottom && segmentIntersects(visible,from,to);
}

function extendCheckGesture(event) {
	const gesture=checkGesture;
	if (!gesture || gesture.pointerId!==event.pointerId || busy) return;
	const to={x:event.clientX,y:event.clientY}, bounds=previewBounds(), hit=[];
	for (const [id,{check}] of previewChecks) {
		if (check.hidden || selection.has(id)===gesture.checked) continue;
		if (checkCrossed(check,bounds,gesture,to)) hit.push(id);
	}
	Object.assign(gesture,to);
	applyCheckSelection(hit,gesture.checked);
}
previewSelectionLayer.addEventListener('pointermove',extendCheckGesture);
for (const type of ['pointerup','pointercancel','lostpointercapture']) {
	previewSelectionLayer.addEventListener(type,event=>{
		if (checkGesture?.pointerId!==event.pointerId) return;
		if (type==='pointerup') extendCheckGesture(event);
		checkGesture=null;
	});
}
$('selection-checks').addEventListener('change',()=>{
	checkGesture=null;
	updatePreviewSelection();
});
function capturePhotoDrag(event,photo,details) {
	event.preventDefault();
	$('canvas-viewport').focus({preventScroll:true});
	drag={id:photo.id,pointerId:event.pointerId,clientX:event.clientX,clientY:event.clientY,moved:false,...details};
	canvas.setPointerCapture(event.pointerId);
	photoInspector.syncControls();
}
function beginPhotoDrag(event,reorder) {
	if (photoInspector.photo) return false;
	if (maskEditor.active) return maskEditor.start(event);
	if ((!cropMode && (!reorder || photos.length<2)) || drag || checkGesture || !arrangement ||
		event.ctrlKey || event.metaKey || event.shiftKey) return false;
	const cell=cellAtPointer(event);
	if (!cell) return false;
	const photo=photos[cell.index];
	if (cropMode) {
		if (photo.id!==selected) return false;
		capturePhotoDrag(event,photo,{crop:true,...point(event),px:photo.px,py:photo.py,cell});
	} else {
		capturePhotoDrag(event,photo,{direct:true,target:null});
	}
	return true;
}
$('reorder-handle').addEventListener('pointerdown',event=>{
	const photo=chosen();
	if (busy || drag || checkGesture || !photo || $('reorder-handle').hidden || event.button!==0) return;
	capturePhotoDrag(event,photo,{target:null});
});
let pendingCrop=null, cropFrame=null, inspectorCrop=null;
function startInspectorEdit(event,{cell}) {
	if (maskEditor.active) return maskEditor.start(event)?'mask':false;
	if (!cropMode) return false;
	const photo=chosen(), rect=$('inspector-image').getBoundingClientRect();
	const pos={x:event.clientX-rect.left,y:event.clientY-rect.top};
	if (!photo || pos.x<cell.x || pos.y<cell.y || pos.x>=cell.x+cell.w || pos.y>=cell.y+cell.h) return false;
	const {w,h}=oriented(photo), crop=cropRect(w,h,cell.w/cell.h,photo.zoom,photo.px,photo.py);
	inspectorCrop={photo,px:photo.px,py:photo.py,sx:w>crop.w?crop.w/cell.w/(w-crop.w):0,sy:h>crop.h?crop.h/cell.h/(h-crop.h):0};
	return 'crop';
}
function moveInspectorCrop(dx,dy) {
	const {photo,sx,sy}=inspectorCrop;
	photo.px=TilePhotoMask.clamp(photo.px-dx*sx,0,1);
	photo.py=TilePhotoMask.clamp(photo.py-dy*sy,0,1);
	pendingCrop=photo;
	if (cropFrame===null) cropFrame=requestAnimationFrame(flushCrop);
}
function finishInspectorCrop(cancel) {
	const {photo,px,py}=inspectorCrop;
	inspectorCrop=null;
	const changed=photo.px!==px || photo.py!==py;
	if (cancel && changed) {
		Object.assign(photo,{px,py});
		pendingCrop=photo;
	}
	flushCrop();
	if (!cancel && changed) recordEdit('切り取り位置');
}
function flushCrop() {
	if (cropFrame!==null) cancelAnimationFrame(cropFrame);
	cropFrame=null;
	if (!pendingCrop) return;
	const cell=arrangement?.cells[photos.indexOf(pendingCrop)];
	if (cell) {paintCell(cell);updateBadge(pendingCrop);updateJpegEstimate();}
	photoInspector.update();
	pendingCrop=null;
}
canvas.addEventListener('pointermove',event=>{
	if (!drag || drag.pointerId!==event.pointerId || busy) return;
	if (!drag.moved) {
		if (Math.hypot(event.clientX-drag.clientX,event.clientY-drag.clientY)<=5) return;
		if (drag.direct && !selection.has(drag.id)) {
			const gesture=drag;
			select(gesture.id);
			drag=gesture;
		}
		drag.moved=true;
		updateMiniEditor();
	}
	const pos=point(event);
	if (drag.crop) {
		const p=chosen();
		const s=oriented(p), crop=cropRect(s.w,s.h,drag.cell.w/drag.cell.h,p.zoom);
		const dx=s.w-crop.w, dy=s.h-crop.h;
		if (dx>.001) p.px=Math.max(0,Math.min(1,drag.px-(pos.x-drag.x)*crop.w/drag.cell.w/dx));
		if (dy>.001) p.py=Math.max(0,Math.min(1,drag.py-(pos.y-drag.y)*crop.h/drag.cell.h/dy));
		pendingCrop=p;
		if (cropFrame===null) cropFrame=requestAnimationFrame(flushCrop);
	} else {
		const target=insidePreview(event,pos)?TileCollection.dropTarget(arrangement.cells,pos):null;
		if (target?.x!==drag.target?.x || target?.y!==drag.target?.y) positionOverlay($('insertion-line'),target);
		drag.target=target;
	}
});
function insidePreview(event,pos) {
	const bounds=previewBounds();
	return event.clientX>=bounds.left && event.clientX<bounds.right &&
		event.clientY>=bounds.top && event.clientY<bounds.bottom &&
		pos.x>=0 && pos.y>=0 && pos.x<=arrangement.width && pos.y<=arrangement.height;
}
canvas.addEventListener('pointerup',event=>{
	if (!drag || drag.pointerId!==event.pointerId) return;
	flushCrop();
	const finished=drag;drag=null;photoInspector.syncControls();
	if (finished.crop && finished.moved) recordEdit('切り取り位置');
	if (!busy && finished.direct && !finished.moved &&
		Math.hypot(event.clientX-finished.clientX,event.clientY-finished.clientY)<=5 &&
		insidePreview(event,point(event))) {
		selectAtPointer(event);
		return;
	}
	if (!busy && !finished.crop && finished.moved) {
		const pos=point(event);
		const target=insidePreview(event,pos)?TileCollection.dropTarget(arrangement.cells,pos):null;
		if (target && collection.moveGroupToBoundary(selection,target.index)) {
			syncPreviewOrder();render();
			recordEdit(`写真${selection.size}枚の移動`);
			return;
		}
	}
	updateOverlays();
});
for (const name of ['pointercancel','lostpointercapture']) canvas.addEventListener(name,event=>{
	if (drag?.pointerId!==event.pointerId) return;
	flushCrop();
	if (drag.crop && drag.moved) recordEdit('切り取り位置');
	drag=null;updateOverlays();
});
function exitCropForReorder(enabled) {
	if (enabled) maskEditor.close(false);
	if (!enabled || !cropMode) {if (enabled) updateOverlays();return;}
	flushCrop();
	if (drag?.crop && drag.moved) recordEdit('切り取り位置');
	drag=null;
	cropMode=false;
	updateOverlays();
}
$('crop-mode').onclick=()=>{
	if (busy || previewGestureActive() || photoInspector.interacting) return;
	photoInspector.setOriginal(false);
	maskEditor.close(false);
	cropMode=!cropMode;
	if (cropMode) view.setReorderMode(false);
	updateOverlays();
};
document.addEventListener('keydown',event=>{
	if (event.key!=='Escape') return;
	photoInspector.finish(true);
	finishMaterialCheckGesture();
	if (drag?.crop && drag.moved) {
		const photo=chosen();
		Object.assign(photo,{px:drag.px,py:drag.py});
		pendingCrop=photo;
	}
	drag=null;checkGesture=null;
	flushCrop();closePreviewModes();updateOverlays();
});
$('ratio').addEventListener('change',()=>changePhoto(p=>{
	if ($('ratio').value==='custom') setCustomRatio(p);
	else {delete p.customRatio;p.ratio=$('ratio').value==='original'?'original':Number($('ratio').value);}
	p.zoom=1;p.px=.5;p.py=.5;
},'切り取り比率'));
function setCustomRatio(p) {
	p.customRatio={w:number('ratio-w',4,1,100),h:number('ratio-h',3,1,100)};
	p.ratio=p.customRatio.w/p.customRatio.h;
}
for (const id of ['ratio-w','ratio-h']) $(id).addEventListener('change',()=>changePhoto(p=>{setCustomRatio(p);p.px=.5;p.py=.5;},'切り取り比率'));
$('zoom').addEventListener('input',()=>changePhoto(p=>{p.zoom=Number($('zoom').value)/100;}));
$('zoom').addEventListener('change',()=>recordEdit('写真の拡大率'));
function rotate(delta) {changePhoto(p=>{p.rotation=(p.rotation+delta+360)%360;p.px=.5;p.py=.5;},'写真の回転');}
$('rotate-left').onclick=()=>rotate(-90); $('rotate-right').onclick=()=>rotate(90);
$('flip-horizontal').onclick=()=>changePhoto(p=>{p.flipX=!p.flipX;},'左右反転');
$('flip-vertical').onclick=()=>changePhoto(p=>{p.flipY=!p.flipY;},'上下反転');
$('reset-photo').onclick=()=>changePhoto(p=>{delete p.customRatio;p.rotation=0;p.flipX=false;p.flipY=false;p.ratio='original';p.zoom=1;p.px=.5;p.py=.5;p.redaction=null;},'写真の調整をリセット');
function move(delta) {
	const i=photos.findIndex(p=>p.id===selected), j=i+delta;
	if (busy || i<0 || j<0 || j>=photos.length) return;
	collection.moveToBoundary(selected,delta<0?i-1:i+2); syncPreviewOrder();render();
	recordEdit('写真1枚の移動');
}
$('earlier').onclick=()=>move(-1); $('later').onclick=()=>move(1);
$('remove').onclick=()=>{
	if (busy || !selected || previewGestureActive() || photoInspector.interacting) return;
	const id=selected;
	excludedPhotoId=chosen().assetId;
	collection.removePlacement(id);
	forgetSelection(id);
	rebuildList();
	recordEdit('写真を配置から外す');
};
for (const id of ['rotate-left','rotate-right','flip-horizontal','flip-vertical','crop-mode','earlier','later','remove']) {
	$('photo-'+id).onclick=()=>$(id).onclick();
}
$('photo-restore').onclick=()=>{
	const asset=collection.getAsset(excludedPhotoId);
	if (busy || !asset || photos.includes(asset.placement)) return;
	excludedPhotoId=null;
	const photo=collection.addPlacement(asset.id,selected);
	rebuildList();
	select(photo.id);
	recordEdit('写真を配置');
};
$('deselect').onclick=()=>{if (!previewGestureActive() && !photoInspector.interacting) select(null);};
$('sort-preview').onclick=()=>{
	if (busy || !photos.length) return;
	drag=null;
	collection.sortPlacements($('preview-sort').value,$('preview-direction').value);
	syncPreviewOrder();render(true);revealMaterial();
	recordEdit('写真の並べ替え');
};
$('auto-layout').addEventListener('change',()=>{drag=null;render();});
const materialSize=$('material-size');
function setMaterialSize(small) {
	const label=small?'小':'大';
	materialSize.value=small?'small':'large';
	materialSize.classList.toggle('alternate',small);
	materialSize.title='サムネイルのサイズ：'+label+'。クリックで'+(small?'大':'小');
	materialSize.setAttribute('aria-label','サムネイルのサイズ：'+label);
	$('photo-list').classList.toggle('small-thumbnails',small);
}
materialSize.onclick=()=>{
	setMaterialSize(materialSize.value==='large');
	revealMaterial();
	preferences.save();
};
$('material-sort').addEventListener('change',()=>{rebuildList();revealMaterial();});
function updateSortDirection(button) {
	const descending=button.value==='desc';
	button.classList.toggle('alternate',descending);
	const current=descending?'降順':'昇順';
	button.setAttribute('aria-label','並び順：'+current);
	button.title='現在は'+current+'。クリックで'+(descending?'昇順':'降順');
}
for (const id of ['material-direction','preview-direction']) {
	const button=$(id);
	button.onclick=()=>{
		const descending=button.value==='asc';
		button.value=descending?'desc':'asc';
		updateSortDirection(button);
		if (id==='material-direction') {rebuildList();revealMaterial();}
		preferences.save();
	};
}
function deleteAssets(ids) {
	finishMaterialCheckGesture();
	preloader.abort();
	const removed=collection.removeAssets(ids);
	const remainingFiles=new Set(assets.map(asset=>asset.file));
	const removedPlacements=new Set();
	for (const asset of removed) {
		asset.thumb.width=0;
		cache.discardAsset(asset,remainingFiles.has(asset.file));
		photoInspector.discardAsset(asset.id);
		materialCards.delete(asset.id);
		removedPlacements.add(asset.placement.id);
		selection.delete(asset.placement.id);
	}
	if (ids.has(excludedPhotoId)) excludedPhotoId=null;
	const active=removedPlacements.has(selected)?chooseRemainingPhoto():selected;
	if (removedPlacements.has(selectionAnchor)) selectionAnchor=active;
	editHistory.forgetPlacements(removedPlacements);
	rebuildList();
	setActivePhoto(active);
	editHistory.sync(snapshotEdit());
	status(`${removed.length}枚を素材から削除しました。`);
}
$('clear').onclick=()=>{
	if (busy || !confirm('取り込んだ写真と配置をすべてクリアしますか？')) return;
	finishMaterialCheckGesture();
	preloader.abort();
	assets.forEach(asset=>{asset.thumb.width=0;});
	cache.clearThumbnailCache();
	photoInspector.clearCache();
	excludedPhotoId=null;
	collection.clear();
	preloader.restartPreloading();
	rebuildList();
	select(null);
	editHistory.clear(snapshotEdit());
	updateEditHistoryButtons();
	status('');
};
for(const id of ['add','empty-add']) $(id).onclick=()=>$('files').click();
$('files').onchange=()=>importFiles(Array.from($('files').files));
for (const id of ['date-labels','date-position','date-font-unit','date-font-size','date-color','date-outline']) {
	$(id).addEventListener('change',()=>{updateDateSettings();recordEdit('日時表示の設定');});
}
for (const [id,label] of [['density','1行の枚数'],['gap','写真の間隔'],['padding','外側の余白'],['background','背景色'],['row-mode','配置方法']]) {
	if (id!=='row-mode') $(id).addEventListener('input',render);
	$(id).addEventListener('change',()=>{render();recordEdit(label);});
}
let fileDragTarget=null;
function clearFileDropIndicator() {
	fileDragTarget=null;
	document.body.classList.remove('file-dragover');
}
function acceptsExternalImages() {
	return !busy && !previewGestureActive() && !photoInspector.interacting;
}
function handleFileDrag(event) {
	if (!event.dataTransfer?.types.includes('Files')) return;
	event.preventDefault();
	const accepted=acceptsExternalImages();
	event.dataTransfer.dropEffect=accepted?'copy':'none';
	fileDragTarget=accepted?event.target:null;
	document.body.classList.toggle('file-dragover',accepted);
}
for (const type of ['dragenter','dragover']) document.addEventListener(type,handleFileDrag,true);
document.addEventListener('dragleave',event=>{
	// A new target receives dragenter before the previous target receives dragleave.
	if (event.target===fileDragTarget && !event.relatedTarget) clearFileDropIndicator();
},true);
document.addEventListener('drop',event=>{
	if (!event.dataTransfer?.types.includes('Files')) return;
	event.preventDefault();
	clearFileDropIndicator();
	if (acceptsExternalImages()) importFiles(Array.from(event.dataTransfer.files));
},true);
const clipboardImageExtensions={
	'image/png':'png','image/jpeg':'jpg','image/webp':'webp','image/avif':'avif','image/bmp':'bmp'
};
const isClipboardImage=type=>Object.hasOwn(clipboardImageExtensions,type);
let clipboardSequence=1, readingClipboard=false;
function importClipboardImages(images) {
	const files=images.map(image=>{
		const number=String(clipboardSequence++).padStart(2,'0');
		return new File([image],`クリップボード_${number}.${clipboardImageExtensions[image.type]}`,{type:image.type});
	});
	return importFiles(files);
}
document.addEventListener('paste',event=>{
	const data=event.clipboardData;
	if (!data || event.defaultPrevented || !acceptsExternalImages() ||
		event.target?.closest?.('input,textarea,select,[contenteditable]:not([contenteditable="false"])')) return;
	let images=Array.from(data.files ?? []).filter(file=>isClipboardImage(file.type));
	if (!images.length) {
		images=Array.from(data.items ?? [])
			.filter(item=>item.kind==='file' && isClipboardImage(item.type))
			.map(item=>item.getAsFile()).filter(file=>file && isClipboardImage(file.type));
	}
	if (!images.length) return;
	event.preventDefault();
	importClipboardImages(images);
});
$('paste-image').onclick=async()=>{
	if (readingClipboard || !acceptsExternalImages()) return;
	readingClipboard=true;
	const images=[];
	try {
		const items=await navigator.clipboard.read();
		for (const item of items) {
			const type=item.types.find(isClipboardImage);
			if (type) {
				const image=await item.getType(type);
				if (isClipboardImage(image.type)) images.push(image);
			}
		}
	} catch {
		if (acceptsExternalImages()) status('クリップボードを読み取れませんでした。入力欄の外で Ctrl+V をお試しください。');
		return;
	} finally {
		readingClipboard=false;
	}
	if (!acceptsExternalImages()) return;
	if (!images.length) {
		status('クリップボードに取り込める画像がありません。');
		return;
	}
	await importClipboardImages(images);
};
const xmpSettings=TileXmpSettings.create($);
const exporter=TileExport.create({
	$,canvas,photos,assetOf,operations,renderer,preloader,tick,readXmp:xmpSettings.read,
	syncControls:()=>{
		syncSettingsChoice('format');
		syncSliderNumber('jpeg-quality');
	},
	getState:()=>({busy,arrangement,layoutPending,colorMode,previewSize,dateSettings,renderedDateFontSize}),
	getSize:()=>preferences.size
});
const {updateJpegEstimate}=exporter;
$('demo').onclick=()=>importFiles([],true);
new ResizeObserver(updateMiniEditor).observe($('canvas-wrap'));
const preferences=TileSettings.create($,(commit=true)=>{
	render();
	if (commit) recordEdit('書き出しサイズ');
});
xmpSettings.sync();
const sourceColorProfile=$('source-color-profile'), profileSelect=$('profile-conversion');
const previewQualitySelect=$('preview-quality');
let previewSize=Number(previewQualitySelect.value);
let profileConversion=profileSelect.value;
let colorMode=sourceColorProfile.checked?profileConversion:'ignore';
function syncThumbnailControls() {
	previewQualitySelect.value=String(previewSize);
	sourceColorProfile.checked=colorMode!=='ignore';
	profileSelect.value=profileConversion;
	profileSelect.disabled=busy || colorMode==='ignore';
	for (const value of settingsChoices['profile-conversion']) {
		choiceInput('profile-conversion',value).disabled=profileSelect.disabled;
	}
	syncSettingsChoice('profile-conversion');
	syncSettingsChoice('preview-quality');
}
syncThumbnailControls();
sourceColorProfile.onchange=profileSelect.onchange=()=>changeThumbnails(sourceColorProfile.checked?profileSelect.value:'ignore',previewSize);
previewQualitySelect.onchange=()=>changeThumbnails(colorMode,Number(previewQualitySelect.value));
async function changeThumbnails(nextMode,nextSize) {
	if (busy || (nextMode===colorMode && nextSize===previewSize)) {syncThumbnailControls();return;}
	const label=nextMode===colorMode?'プレビュー画質':'色プロファイル';
	if (!assets.length) {
		if (nextMode==='detail' && nextMode!==colorMode) {
			try {wideColorContext(1,1,true,previewWillReadFrequently).canvas.width=0;}
			catch (error) {syncThumbnailControls();status(error.message,{popup:true});return;}
		}
		colorMode=nextMode;
		previewSize=nextSize;
		if (nextMode!=='ignore') profileConversion=nextMode;
		syncThumbnailControls();
		preferences.save();
		preloader.restartPreloading();
		status('');
		return;
	}
	const signal=operations.begin(assets.length,label+'の切り替え',nextMode,nextSize);
	operations.timing.details='切り替え前 '+TileExport.colorCodes[colorMode]+' / '+previewSize+' px';
	const replacements=[], generated=[];
	try {
		if (preloader.running) await preloader.wait();
		if (signal.aborted) return;
		for (const [index,asset] of assets.entries()) {
			status(label+'を反映中 '+(index+1)+' / '+assets.length);
			const key=cache.thumbnailKey(asset,nextMode,nextSize);
			let result=cache.getThumbnail(key);
			if (!result) {
				await tick();
				if (signal.aborted) return;
				result=await makeThumbnails(asset.file,signal,nextMode,nextSize);
				if (result) generated.push(result);
				if (signal.aborted) return;
			} else {
				operations.timing.displayHits++;
				if (result.preloaded) operations.timing.preloadHits++;
			}
			replacements.push(result);
			$('progress').value=index+1;
		}
		// Commit only after every thumbnail is ready. Keep each asset and its placement in place.
		for (const asset of assets) cache.takeThumbnail(cache.thumbnailKey(asset,nextMode,nextSize));
		for (const [index,{thumb,previewUrl}] of replacements.entries()) {
			const asset=assets[index];
			cache.rememberThumbnail(asset,colorMode,previewSize);
			asset.thumb=thumb;asset.previewUrl=previewUrl;
			const card=materialCards.get(asset.id);
			if (card) card.children[1].children[0].src=previewUrl;
		}
		colorMode=nextMode;
		previewSize=nextSize;
		if (nextMode!=='ignore') profileConversion=nextMode;
		syncThumbnailControls();
		preferences.save();
		render();
		status(label+'を反映しました。');
	} catch (error) {
		if (!signal.aborted) status(label+'を切り替えられませんでした：'+error.message,{popup:true});
	} finally {
		if (nextMode!==colorMode || nextSize!==previewSize) generated.forEach(({thumb})=>{thumb.width=0;});
		if (signal.aborted) status(label+'の切り替えを中断しました。');
		syncThumbnailControls();
		operations.end();
	}
}
setMaterialSize(materialSize.value==='small');
for (const id of ['material-direction','preview-direction']) {
	const button=$(id);
	updateSortDirection(button);
}
dateFontUnit=$('date-font-unit').value || 'reference';
updateDateSettings();
editHistory.sync(snapshotEdit());
updateEditHistoryButtons();
preloader.restartPreloading();
