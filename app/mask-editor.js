'use strict';

const TileMaskEditor=(()=>{
	function create({$,canvas,getTarget,getCompositePhotos,onBegin,onChange,onCommit,onUpdate,onClose,onGestureChange}) {
		const {defaultColor,effectOf,clamp,distance,bounds,projection,project,contains,paintShape}=TilePhotoMask;
		const inspector=$('inspector-image');
		const overlays=[$('mask-overlay'),$('inspector-mask-overlay')];
		const tools=$('mask-tools'), edit=$('mask-edit'), done=$('mask-done');
		const width=$('mask-brush-width'), strength=$('mask-strength'), color=$('mask-color');
		const colorPhoto=$('mask-color-photo'), colorComposite=$('mask-color-composite'), palette=$('mask-used-colors');
		const kinds=['rect','lasso','brush'], kindLabels={rect:'矩形',lasso:'投げ縄',brush:'ブラシ'};
		const defaults={enabled:true,effect:'blur',strength:45,regions:[]};
		let active=false, tool='add', kind='rect', gesture=null, hover=null, ctrlHeld=false;
		let selectedRegion=null, currentColor=defaultColor, paletteKey='';

		const activeTool=()=>gesture?.tool ?? (ctrlHeld?'transform':tool);

		function setCtrl(held) {
			if (ctrlHeld===held) return;
			ctrlHeld=held;
			if (active && !gesture && tool!=='transform') onUpdate();
		}
		function settings(photo) {return photo.redaction ?? defaults;}
		function write(photo,changes) {
			photo.redaction={...settings(photo),...changes};
			onChange(photo);
		}
		function resetGesture() {
			const previous=gesture;
			gesture=hover=null;
			if (previous?.surface.hasPointerCapture?.(previous.id)) previous.surface.releasePointerCapture(previous.id);
			if (previous) onGestureChange();
		}
		function close(refresh=true) {
			if (!active) return;
			active=false;
			selectedRegion=null;
			resetGesture();
			clearOverlay();
			if (refresh) onUpdate();
			onClose();
		}
		function clearOverlay() {
			for (const overlay of overlays) {
				overlay.hidden=true;
				if (overlay.width) overlay.width=0;
				if (overlay.height) overlay.height=0;
			}
		}
		function geometry(target) {
			const {photo,asset,cell,preview,imageCell}=target;
			const surface=imageCell?inspector:canvas, view=surface.getBoundingClientRect();
			const {width:sw,height:sh}=imageCell?asset:asset.thumb;
			const local={x:0,y:0,w:preview.w,h:preview.h};
			const fitted=projection(photo,sw,sh,imageCell ?? local);
			const sx=(imageCell?preview.w:canvas.width)/view.width, sy=(imageCell?preview.h:canvas.height)/view.height;
			const x=view.left+preview.x/sx, y=view.top+preview.y/sy;
			const limit=imageCell?{x:Math.max(0,imageCell.x),y:Math.max(0,imageCell.y),right:Math.min(local.w,imageCell.x+imageCell.w),bottom:Math.min(local.h,imageCell.y+imageCell.h)}:
				{x:0,y:0,right:local.w,bottom:local.h};
			return {target,cell,fitted,sx,sy,local,limit,surface,point:event=>({x:(event.clientX-x)*sx,y:(event.clientY-y)*sy})};
		}
		function inPhoto(point,{limit}) {
			return point.x>=limit.x && point.y>=limit.y && point.x<limit.right && point.y<limit.bottom;
		}
		function projectRegions({target,fitted}) {return settings(target.photo).regions.map(region=>project(region,fitted));}
		function pick(geo,point) {
			return inPhoto(point,geo)?projectRegions(geo).findLastIndex(region=>contains(region,point)):-1;
		}
		function transformFrame(entry,{sx,sy,limit}) {
			const center={x:(entry.left+entry.right)/2,y:(entry.top+entry.bottom)/2};
			const padX=Math.min(6*sx,(limit.right-limit.x)/2);
			const padY=Math.min(6*sy,(limit.bottom-limit.y)/2);
			const left=clamp(Math.min(entry.left,center.x-11*sx),limit.x+padX,limit.right-padX);
			const right=clamp(Math.max(entry.right,center.x+11*sx),limit.x+padX,limit.right-padX);
			const top=clamp(Math.min(entry.top,center.y-11*sy),limit.y+padY,limit.bottom-padY);
			const bottom=clamp(Math.max(entry.bottom,center.y+11*sy),limit.y+padY,limit.bottom-padY);
			const corners=[{x:left,y:top},{x:right,y:top},{x:right,y:bottom},{x:left,y:bottom}];
			const above=top-limit.y>=18*sy+padY || top-limit.y>=limit.bottom-bottom;
			const anchor={x:(left+right)/2,y:above?top:bottom};
			const rotation={x:anchor.x,y:clamp(anchor.y+(above?-18:18)*sy,limit.y+padY,limit.bottom-padY)};
			return {center,left,top,right,bottom,corners,anchor,rotation};
		}
		function drawTransformFrame(context,entry,geo) {
			const {left,top,right,bottom,corners,anchor,rotation}=transformFrame(bounds(entry.points,entry.diameter/2),geo);
			const unit=geo.sx;
			context.lineWidth=Math.max(1,unit);context.strokeStyle='#2454ac';context.fillStyle='#fff';
			context.strokeRect(left,top,right-left,bottom-top);
			context.beginPath();context.moveTo(anchor.x,anchor.y);context.lineTo(rotation.x,rotation.y);context.stroke();
			for (const {x,y} of corners) {
				const size=8*unit;
				context.fillRect(x-size/2,y-size/2,size,size);
				context.strokeRect(x-size/2,y-size/2,size,size);
			}
			context.beginPath();context.arc(rotation.x,rotation.y,5*unit,0,Math.PI*2);context.fill();context.stroke();
		}
		function transformed({entry,center,action,points}) {
			const [start,end]=points;
			if (!end) return entry;
			const dx=end.x-start.x, dy=end.y-start.y;
			if (action==='move') return {...entry,points:entry.points.map(({x,y})=>({x:x+dx,y:y+dy}))};
			const scale=action==='resize'?Math.max(.01,distance(center,end)/(distance(center,start) || 1)):1;
			const angle=action==='rotate'?
				Math.atan2(end.y-center.y,end.x-center.x)-Math.atan2(start.y-center.y,start.x-center.x):0;
			const cos=Math.cos(angle)*scale, sin=Math.sin(angle)*scale;
			return {diameter:entry.diameter*scale,points:entry.points.map(({x,y})=>({
				x:center.x+(x-center.x)*cos-(y-center.y)*sin,
				y:center.y+(x-center.x)*sin+(y-center.y)*cos
			}))};
		}
		function draft() {
			const points=gesture.points;
			if (kind==='rect') {
				const {left,top,right,bottom}=bounds(points);
				return [{x:left,y:top},{x:right,y:top},{x:right,y:bottom},{x:left,y:bottom}];
			}
			return points;
		}
		function drawOverlay(target=getTarget()) {
			if (!active || !target?.preview.w || !target.preview.h) {clearOverlay();return;}
			const overlay=overlays[target.imageCell?1:0], context=overlay.getContext('2d');
			if (!context) {clearOverlay();return;}
			const mark=(points,diameter,color)=>paintShape(context,{points,diameter},color,true);
			const geo=geometry(target), {cell,local,limit}=geo;
			const {layout}=target;
			Object.assign(overlay.style,{left:cell.x/layout.width*100+'%',top:cell.y/layout.height*100+'%',
				width:cell.w/layout.width*100+'%',height:cell.h/layout.height*100+'%'});
			if (overlay.width!==local.w) overlay.width=local.w;
			if (overlay.height!==local.h) overlay.height=local.h;
			overlay.hidden=false;
			context.clearRect(0,0,local.w,local.h);
			context.save();context.beginPath();context.rect(limit.x,limit.y,limit.right-limit.x,limit.bottom-limit.y);context.clip();
			const mode=activeTool();
			const hovered=mode==='delete' && hover?pick(geo,hover):-1;
			const config=settings(target.photo);
			const selected=mode==='transform'?config.regions.indexOf(selectedRegion):-1;
			const tint=(region,alpha)=>effectOf(region,config)==='fill'?(region?.color ?? currentColor)+alpha:'#346ec6'+alpha;
			const entries=projectRegions(geo);
			entries.forEach(({points,diameter},index)=>{
				if (index!==selected) mark(points,diameter,index===hovered?'#b82547d0':tint(config.regions[index],'78'));
			});
			if (selected>=0) {
				const entry=gesture?.action?transformed(gesture):entries[selected];
				mark(entry.points,entry.diameter,tint(selectedRegion,'aa'));
				drawTransformFrame(context,entry,geo);
			}
			if (gesture && mode==='add') mark(draft(),kind==='brush'?gesture.diameter:0,tint(null,'aa'));
			if (!gesture && hover && mode==='add' && kind==='brush' && inPhoto(hover,geo)) {
				context.beginPath();
				context.arc(hover.x,hover.y,Number(width.value)*geo.sx/2,0,Math.PI*2);
				context.lineWidth=2;context.strokeStyle='#24364e';context.stroke();
				context.lineWidth=1;context.strokeStyle='white';context.stroke();
			}
			context.restore();
		}
		function remove(photo,index,refocus=false) {
			const regions=settings(photo).regions.filter((_,i)=>i!==index);
			hover=null;
			write(photo,{regions});
			onCommit('加工範囲を削除');
			if (refocus) ($('mask-regions').children[index] ?? $('mask-regions').lastElementChild ?? $('mask-add')).focus();
		}
		function currentPhoto() {
			const photo=getTarget()?.photo;
			return photo?[photo]:[];
		}
		function applyColor(value,targets,onlySelected=false) {
			if (color.disabled || gesture || !/^#[0-9a-f]{6}$/i.test(value)) return;
			currentColor=value.toLowerCase();
			const changed=[];
			for (const photo of targets) {
				const config=settings(photo);
				let dirty=false;
				const regions=config.regions.map(region=>{
					if ((onlySelected && region!==selectedRegion) || (region.color ?? defaultColor)===currentColor) return region;
					const updated={...region,color:currentColor};
					if (region===selectedRegion) selectedRegion=updated;
					dirty=true;
					return updated;
				});
				if (dirty) {
					photo.redaction={...config,regions};
					changed.push(photo);
				}
			}
			if (changed.length) {
				onChange(...changed);
				onCommit('塗りつぶし色を変更');
			} else onUpdate();
		}
		function updateColors(photo,config,effect,busy) {
			const visible=!!photo && effect==='fill';
			$('mask-colors').hidden=!visible;
			$('mask-strength-row').hidden=visible;
			color.disabled=busy || !visible;
			if (!visible) return;
			const composed=getCompositePhotos().map(settings);
			const used=new Set(composed.filter(item=>item.enabled).flatMap(item=>item.regions
				.filter(region=>effectOf(region,item)==='fill').map(region=>region.color ?? defaultColor)));
			$('mask-color-label').textContent=selectedRegion?'選択範囲の色':'塗りつぶし色';
			color.value=selectedRegion?.color ?? currentColor;
			colorPhoto.disabled=busy || !config.regions.length;
			colorComposite.disabled=busy || !composed.some(item=>item.regions.length);
			palette.hidden=!used.size;
			const key=[...used].join();
			if (key!==paletteKey) {
				paletteKey=key;
				palette.replaceChildren();
				for (const swatch of used) {
					const button=document.createElement('button');
					button.type='button';button.title=swatch;
					button.setAttribute('aria-label',swatch+' を使う');
					button.style.backgroundColor=swatch;
					button.onclick=()=>applyColor(swatch,currentPhoto(),true);
					palette.append(button);
				}
			}
			for (const button of palette.children) button.disabled=busy;
		}
		function update(photo,busy) {
			const config=settings(photo ?? {});
			edit.disabled=!photo || busy;
			edit.hidden=active;tools.hidden=!active;
			const mode=activeTool();
			if (mode!=='transform' || !config.regions.includes(selectedRegion)) selectedRegion=null;
			for (const surface of [canvas,inspector]) {
				surface.classList.toggle('mask-deleting',active && mode==='delete');
				surface.classList.toggle('mask-transforming',active && mode==='transform');
			}
			const effect=effectOf(selectedRegion,config);
			$('mask-effect-scope').textContent=selectedRegion?'選択範囲':'次に追加';
			updateColors(photo,config,effect,busy);
			$('mask-apply').checked=config.enabled;
			$('mask-strength-value').value=strength.value=config.strength;
			strength.disabled=busy || effect==='fill';
			$('mask-blur').setAttribute('aria-pressed',String(effect==='blur'));
			$('mask-fill').setAttribute('aria-pressed',String(effect==='fill'));
			for (const action of ['add','transform','delete']) $('mask-'+action).setAttribute('aria-pressed',String(mode===action));
			$('mask-shapes').hidden=mode!=='add';
			$('mask-brush-size').hidden=mode!=='add' || kind!=='brush';
			$('mask-brush-value').value=width.value+' px';
			for (const shape of kinds) $('mask-'+shape).setAttribute('aria-pressed',String(kind===shape));
			const count=config.regions.length+'件'+(!config.enabled && config.regions.length?'・オフ':'');
			if ($('mask-count').textContent!==count) $('mask-count').textContent=count;
			$('mask-help').textContent=mode==='delete'?'消したい範囲や一筆をクリック':mode==='transform'?
				'範囲を選択。内側で移動、四隅で拡大縮小、丸で回転。':{
				rect:'ドラッグして四角く囲む',lasso:'輪郭をなぞり、離すと閉じる',brush:'写真の上をブラシで塗る'
			}[kind];
			const list=$('mask-regions');
			list.hidden=!active || mode!=='delete' || !config.regions.length;
			list.replaceChildren();
			if (!list.hidden) config.regions.forEach((region,index)=>{
				const button=document.createElement('button');
				button.type='button';
				button.textContent=kindLabels[region.kind]+' '+(index+1)+' を削除';
				button.disabled=busy;
				button.onclick=()=>remove(photo,index,true);
				list.append(button);
			});
			drawOverlay();
		}
		function startTransform(geo,point) {
			const regions=settings(geo.target.photo).regions, entries=projectRegions(geo);
			const previous=regions.indexOf(selectedRegion);
			let index=entries.findLastIndex(entry=>contains(entry,point)), action='move';
			if (previous>=0) {
				const frame=transformFrame(entries[previous],geo);
				const near=handle=>Math.hypot((point.x-handle.x)/geo.sx,(point.y-handle.y)/geo.sy)<=7;
				if (near(frame.rotation)) action='rotate';
				else if (frame.corners.some(near)) action='resize';
				if (action!=='move') index=previous;
			}
			const region=regions[index] ?? null;
			if (region!==selectedRegion) {
				selectedRegion=region;
				if (region && tool==='transform') currentColor=region.color ?? defaultColor;
				onUpdate();
			}
			if (!region) return null;
			const entry=entries[index];
			return {action,index,region,entry,center:transformFrame(entry,geo).center};
		}
		function start(event) {
			const target=getTarget();
			if (!active || !target || event.button!==0 || event.isPrimary===false) return false;
			if (gesture) return true;
			if (!target.preview.w || !target.preview.h) return true;
			const geo=geometry(target), point=geo.point(event);
			if (!inPhoto(point,geo)) return true;
			event.preventDefault();
			(target.imageCell?inspector:$('canvas-viewport')).focus({preventScroll:true});
			if (typeof event.ctrlKey==='boolean') setCtrl(event.ctrlKey);
			const mode=activeTool();
			const transform=mode==='transform'?startTransform(geo,point):null;
			if (mode==='transform' && !transform) return true;
			gesture={id:event.pointerId,tool:mode,geo,surface:geo.surface,points:[point],diameter:Number(width.value)*geo.sx,...transform};
			geo.surface.setPointerCapture(event.pointerId);
			onGestureChange();
			drawOverlay(target);
			return true;
		}
		function updatePoints(event) {
			const {geo,points}=gesture, at=geo.point(event);
			const {x,y,right,bottom}=geo.limit;
			const p={x:clamp(at.x,x,right),y:clamp(at.y,y,bottom)};
			if (kind==='rect') points[1]=p;
			else if (distance(points.at(-1),p)>=1.5*geo.sx) points.push(p);
		}
		function move(event) {
			if (!active || (gesture && gesture.id!==event.pointerId)) return;
			const target=getTarget();
			if (!target?.preview.w || !target.preview.h) return;
			const geo=gesture?.geo ?? geometry(target);
			hover=event.pointerType==='touch'?null:geo.point(event);
			if (gesture?.tool==='add') updatePoints(event);
			if (gesture?.action) gesture.points[1]=geo.point(event);
			drawOverlay(target);
		}
		function finishTransform(event) {
			const {geo,points,index,region}=gesture, {photo}=geo.target, end=geo.point(event);
			points[1]=end;
			const entry=transformed(gesture);
			resetGesture();
			const regions=settings(photo).regions;
			if (regions[index]!==region || Math.hypot((end.x-points[0].x)/geo.sx,(end.y-points[0].y)/geo.sy)<2) {
				onUpdate();return;
			}
			selectedRegion={...region,points:entry.points.map(geo.fitted.toPhoto)};
			if (region.kind==='brush') selectedRegion.diameter=entry.diameter/geo.fitted.diameterScale;
			write(photo,{regions:regions.map((item,i)=>i===index?selectedRegion:item)});
			onCommit('加工範囲を変形');
		}
		function finish(event) {
			if (gesture?.id!==event.pointerId) return;
			if (gesture.action) {finishTransform(event);return;}
			const {geo,points,diameter}=gesture, {photo}=geo.target;
			if (gesture.tool==='delete') {
				const end=geo.point(event), index=pick(geo,end);
				resetGesture();
				if (index>=0 && distance(points[0],end)<6*geo.sx) remove(photo,index);
				else onUpdate();
				return;
			}
			updatePoints(event);
			const visible=draft(), {left,top,right,bottom}=bounds(visible);
			resetGesture();
			const tooSmall=right-left<4*geo.sx || bottom-top<4*geo.sy;
			const [a,b]=visible;
			const emptyLasso=kind==='lasso' && !visible.slice(2).some(c=>
				Math.abs((b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x))>=geo.sx*distance(a,b));
			if (kind!=='brush' && (tooSmall || emptyLasso)) {
				onUpdate();return;
			}
			const region={kind,points:visible.map(geo.fitted.toPhoto),color:currentColor,effect:effectOf(null,settings(photo))};
			if (kind==='brush') region.diameter=diameter/geo.fitted.diameterScale;
			write(photo,{regions:[...settings(photo).regions,region]});
			onCommit('加工範囲を追加');
		}
		function cancel(event) {
			if (gesture?.id===event.pointerId) {resetGesture();onUpdate();}
		}
		for (const surface of [canvas,inspector]) {
			surface.addEventListener('pointermove',move);
			surface.addEventListener('pointerup',finish);
			for (const type of ['pointercancel','lostpointercapture']) surface.addEventListener(type,cancel);
			surface.addEventListener('pointerleave',()=>{if (active && !gesture) {hover=null;drawOverlay();}});
		}
		$('canvas-viewport').addEventListener('wheel',event=>{
			if (!gesture) return;
			event.preventDefault();
			event.stopImmediatePropagation();
		},{capture:true,passive:false});
		edit.onclick=()=>{
			if (!getTarget() || edit.disabled) return;
			onBegin();
			active=true;tool='add';
			onUpdate();
			$('mask-'+kind).focus();
		};
		document.addEventListener('keydown',event=>{if (event.key==='Control') setCtrl(true);},true);
		document.addEventListener('keyup',event=>{if (event.key==='Control') setCtrl(!!event.ctrlKey);},true);
		window.addEventListener('blur',()=>setCtrl(false));
		done.onclick=()=>{close();edit.focus();};
		for (const mode of ['add','transform','delete']) $('mask-'+mode).onclick=()=>{
			if (gesture) return;
			tool=mode;selectedRegion=hover=null;onUpdate();
		};
		color.onchange=()=>applyColor(color.value,currentPhoto(),true);
		colorPhoto.onclick=()=>applyColor(color.value,currentPhoto());
		colorComposite.onclick=()=>applyColor(color.value,getCompositePhotos());
		for (const shape of kinds) $('mask-'+shape).onclick=()=>{if (!gesture) {kind=shape;onUpdate();}};
		for (const effect of ['blur','fill']) $('mask-'+effect).onclick=()=>{
			const target=getTarget();if (!target || gesture) return;
			const {photo}=target, config=settings(photo);
			if (effectOf(selectedRegion,config)===effect) return;
			if (selectedRegion && config.regions.includes(selectedRegion)) {
				const updated={...selectedRegion,effect};
				const regions=config.regions.map(region=>region===selectedRegion?updated:region);
				selectedRegion=updated;
				write(photo,{regions});
			} else {
				const regions=config.regions.map(region=>region.effect?region:{...region,effect:effectOf(region,config)});
				write(photo,{effect,regions});
			}
			onCommit('範囲の加工方法');
		};
		$('mask-apply').onchange=()=>{
			const target=getTarget();if (!target || gesture) return;
			write(target.photo,{enabled:$('mask-apply').checked});onCommit('加工の適用');
		};
		strength.oninput=()=>{
			const target=getTarget();if (target && !gesture) write(target.photo,{strength:Number(strength.value)});
		};
		strength.onchange=()=>onCommit('ぼかしの強さ');
		width.oninput=()=>{$('mask-brush-value').value=width.value+' px';drawOverlay();};
		return {start,close,update,drawOverlay,get active(){return active;},get interacting(){return !!gesture;}};
	}
	return {create};
})();
