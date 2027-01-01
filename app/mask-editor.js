'use strict';

const TileMaskEditor=(()=>{
	function create({$,canvas,getTarget,onBegin,onChange,onCommit,onUpdate,onClose,onGestureChange}) {
		const {clamp,distance,bounds,projection,project,contains,paintShape}=TilePhotoMask;
		const inspector=$('inspector-image');
		const overlays=[$('mask-overlay'),$('inspector-mask-overlay')];
		const tools=$('mask-tools'), edit=$('mask-edit'), done=$('mask-done');
		const width=$('mask-brush-width'), strength=$('mask-strength');
		const kinds=['rect','lasso','brush'], kindLabels={rect:'矩形',lasso:'投げ縄',brush:'ブラシ'};
		const defaults={enabled:true,effect:'blur',strength:45,regions:[]};
		let active=false, tool='add', kind='rect', gesture=null, hover=null;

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
			const hovered=tool==='delete' && hover?pick(geo,hover):-1;
			projectRegions(geo).forEach(({points,diameter},index)=>{
				mark(points,diameter,index===hovered?'#b82547d0':'#346ec678');
			});
			if (gesture && tool==='add') mark(draft(),kind==='brush'?gesture.diameter:0,'#346ec6aa');
			if (!gesture && hover && tool==='add' && kind==='brush' && inPhoto(hover,geo)) {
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
			onCommit('ぼかし範囲を削除');
			if (refocus) ($('mask-regions').children[index] ?? $('mask-regions').lastElementChild ?? $('mask-add')).focus();
		}
		function update(photo,busy) {
			const config=settings(photo ?? {});
			edit.disabled=!photo || busy;
			edit.hidden=active;tools.hidden=!active;
			for (const surface of [canvas,inspector]) surface.classList.toggle('mask-deleting',active && tool==='delete');
			$('mask-apply').checked=config.enabled;
			$('mask-strength-value').value=strength.value=config.strength;
			strength.disabled=busy || config.effect==='fill';
			$('mask-blur').setAttribute('aria-pressed',String(config.effect==='blur'));
			$('mask-fill').setAttribute('aria-pressed',String(config.effect==='fill'));
			$('mask-add').setAttribute('aria-pressed',String(tool==='add'));
			$('mask-delete').setAttribute('aria-pressed',String(tool==='delete'));
			$('mask-shapes').hidden=tool!=='add';
			$('mask-brush-size').hidden=tool!=='add' || kind!=='brush';
			$('mask-brush-value').value=width.value+' px';
			for (const shape of kinds) $('mask-'+shape).setAttribute('aria-pressed',String(kind===shape));
			const count=config.regions.length+'件'+(!config.enabled && config.regions.length?'・オフ':'');
			if ($('mask-count').textContent!==count) $('mask-count').textContent=count;
			$('mask-help').textContent=tool==='delete'?'消したい範囲や一筆をクリック':{
				rect:'ドラッグして四角く囲む',lasso:'輪郭をなぞり、離すと閉じる',brush:'写真の上をブラシで塗る'
			}[kind];
			const list=$('mask-regions');
			list.hidden=!active || tool!=='delete' || !config.regions.length;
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
		function start(event) {
			const target=getTarget();
			if (!active || !target || event.button!==0 || event.isPrimary===false) return false;
			if (gesture) return true;
			if (!target.preview.w || !target.preview.h) return true;
			const geo=geometry(target), point=geo.point(event);
			if (!inPhoto(point,geo)) return true;
			event.preventDefault();
			(target.imageCell?inspector:$('canvas-viewport')).focus({preventScroll:true});
			gesture={id:event.pointerId,geo,surface:geo.surface,points:[point],diameter:Number(width.value)*geo.sx};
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
			if (gesture && tool==='add') updatePoints(event);
			drawOverlay(target);
		}
		function finish(event) {
			if (gesture?.id!==event.pointerId) return;
			const {geo,points,diameter}=gesture, {photo}=geo.target;
			if (tool==='delete') {
				const end=geo.point(event), index=pick(geo,end);
				resetGesture();
				if (index>=0 && distance(points[0],end)<6*geo.sx) remove(photo,index);
				else drawOverlay();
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
				drawOverlay();return;
			}
			const region={kind,points:visible.map(geo.fitted.toPhoto)};
			if (kind==='brush') region.diameter=diameter/geo.fitted.diameterScale;
			write(photo,{regions:[...settings(photo).regions,region]});
			onCommit('ぼかし範囲を追加');
		}
		function cancel(event) {
			if (gesture?.id===event.pointerId) {resetGesture();drawOverlay();}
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
		done.onclick=()=>{close();edit.focus();};
		$('mask-add').onclick=()=>{resetGesture();tool='add';onUpdate();};
		$('mask-delete').onclick=()=>{resetGesture();tool='delete';onUpdate();};
		for (const shape of kinds) $('mask-'+shape).onclick=()=>{resetGesture();kind=shape;onUpdate();};
		for (const effect of ['blur','fill']) $('mask-'+effect).onclick=()=>{
			const target=getTarget();if (!target) return;
			write(target.photo,{effect});onCommit('ぼかしの方法');
		};
		$('mask-apply').onchange=()=>{
			const target=getTarget();if (!target) return;
			write(target.photo,{enabled:$('mask-apply').checked});onCommit('ぼかしの適用');
		};
		strength.oninput=()=>{
			const target=getTarget();if (target) write(target.photo,{strength:Number(strength.value)});
		};
		strength.onchange=()=>onCommit('ぼかしの強さ');
		width.oninput=()=>{$('mask-brush-value').value=width.value+' px';drawOverlay();};
		return {start,close,update,drawOverlay,get active(){return active;},get interacting(){return !!gesture;}};
	}
	return {create};
})();
