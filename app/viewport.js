/* Display-only canvas geometry. Output pixels and photo edits stay unchanged. */
(function(root) {
	const clamp = (value,min,max) => Math.max(min,Math.min(max,value));
	const zoomSteps = [.001,.005,.01,.025,.05,.1,.25,.5,.75,1,1.5,2,3,4];
	function stepScale(scale,direction) {
		if (direction > 0) return zoomSteps.find(step => step > scale + 1e-9) ?? zoomSteps[zoomSteps.length-1];
		if (direction < 0) {
			for (let i=zoomSteps.length-1;i>=0;i--) if (zoomSteps[i] < scale - 1e-9) return zoomSteps[i];
			return zoomSteps[0];
		}
		return scale;
	}
	function fitScale(width,height,viewWidth,viewHeight) {
		return Math.min(1,Math.max(1,viewWidth-32)/width,Math.max(1,viewHeight-32)/height);
	}
	function viewGeometry(width,height,viewWidth,viewHeight,scale) {
		const imageWidth=width*scale, imageHeight=height*scale;
		const stageWidth=Math.max(viewWidth,imageWidth+32), stageHeight=Math.max(viewHeight,imageHeight+32);
		return {scale,imageWidth,imageHeight,stageWidth,stageHeight,viewWidth,viewHeight,left:(stageWidth-imageWidth)/2,top:(stageHeight-imageHeight)/2};
	}
	function anchorScroll(before,after,left,top,x,y) {
		const imageX=(left+x-before.left)/before.scale, imageY=(top+y-before.top)/before.scale;
		return {left:clamp(after.left+imageX*after.scale-x,0,after.stageWidth-after.viewWidth),top:clamp(after.top+imageY*after.scale-y,0,after.stageHeight-after.viewHeight)};
	}
	function createViewport({viewport,stage,wrap,canvas,controls,onChange,onClick,onPhotoDragStart,onReorderModeChange,onGestureChange=()=>{}}) {
		let width=0,height=0,geometry=null,scale=1,fitting=true,enabled=false;
		let reorder=false,space=false,pan=null;
		const center = () => ({x:viewport.clientWidth/2,y:viewport.clientHeight/2});
		function cursor() {
			viewport.classList.toggle('pan-ready',space);
			viewport.classList.toggle('panning',!!pan?.moved);
		}
		function apply(next,anchor=center(),reset=false) {
			if (!width || !height) return;
			const nextGeometry=viewGeometry(width,height,viewport.clientWidth,viewport.clientHeight,next);
			const scroll=geometry&&!reset?anchorScroll(geometry,nextGeometry,viewport.scrollLeft,viewport.scrollTop,anchor.x,anchor.y):{left:0,top:0};
			geometry=nextGeometry;scale=next;
			stage.style.width=`${geometry.stageWidth}px`;stage.style.height=`${geometry.stageHeight}px`;
			wrap.style.width=`${geometry.imageWidth}px`;wrap.style.height=`${geometry.imageHeight}px`;
			wrap.style.left=`${geometry.left}px`;wrap.style.top=`${geometry.top}px`;
			canvas.style.width=`${geometry.imageWidth}px`;canvas.style.height=`${geometry.imageHeight}px`;
			viewport.scrollLeft=scroll.left;viewport.scrollTop=scroll.top;
			controls.value.value=Number((scale*100).toFixed(1));
			controls.fit.setAttribute('aria-pressed',String(fitting));
			onChange();
		}
		function zoom(next,anchor) {fitting=false;apply(clamp(next,.001,4),anchor);}
		function fit() {if(!width)return;fitting=true;apply(fitScale(width,height,viewport.clientWidth,viewport.clientHeight),center(),true);}
		function setReorderMode(value) {
			if (reorder===value) return;
			reorder=value;
			controls.reorder.setAttribute('aria-pressed',String(value));
			viewport.classList.toggle('reorder-mode',value);
			onReorderModeChange(value);
		}
		function stopPan() {if (pan) {pan=null;cursor();onGestureChange();}}
		controls.fit.addEventListener('click',fit);
		controls.actual.addEventListener('click',()=>zoom(1));
		controls.less.addEventListener('click',()=>zoom(stepScale(scale,-1)));
		controls.more.addEventListener('click',()=>zoom(stepScale(scale,1)));
		controls.value.addEventListener('change',()=>{const value=Number(controls.value.value);if(Number.isFinite(value)&&value>0)zoom(value/100);else controls.value.value=Number((scale*100).toFixed(1));});
		controls.reorder.addEventListener('click',()=>setReorderMode(!reorder));
		viewport.addEventListener('wheel',event=>{
			if (!enabled || !event.deltaY) return;
			event.preventDefault();
			const rect=viewport.getBoundingClientRect();
			zoom(stepScale(scale,event.deltaY<0?1:-1),{x:event.clientX-rect.left,y:event.clientY-rect.top});
		},{passive:false});
		function inContent(event) {
			const rect=viewport.getBoundingClientRect();
			const x=event.clientX-rect.left-viewport.clientLeft;
			const y=event.clientY-rect.top-viewport.clientTop;
			return x>=0 && y>=0 && x<viewport.clientWidth && y<viewport.clientHeight;
		}
		function exceedsThreshold(event) {
			return Math.hypot(event.clientX-pan.x,event.clientY-pan.y)>5;
		}
		viewport.addEventListener('pointerdown',event=>{
			if (!enabled || pan || ![0,1].includes(event.button) || !inContent(event) ||
				event.target?.closest('button,input,select')) return;
			const forced=event.button===1 || space;
			if (!forced && onPhotoDragStart(event,reorder)) return;
			event.preventDefault();event.stopPropagation();
			viewport.focus({preventScroll:true});
			pan={id:event.pointerId,x:event.clientX,y:event.clientY,left:viewport.scrollLeft,top:viewport.scrollTop,moved:forced};
			viewport.setPointerCapture(event.pointerId);cursor();onGestureChange();
		},true);
		viewport.addEventListener('pointermove',event=>{
			if (!pan || event.pointerId!==pan.id) return;
			event.preventDefault();event.stopPropagation();
			if (!pan.moved) {
				if (!exceedsThreshold(event)) return;
				pan.moved=true;
				cursor();
			}
			viewport.scrollLeft=clamp(pan.left-(event.clientX-pan.x),0,Math.max(0,geometry.stageWidth-viewport.clientWidth));
			viewport.scrollTop=clamp(pan.top-(event.clientY-pan.y),0,Math.max(0,geometry.stageHeight-viewport.clientHeight));
			onChange();
		},true);
		for (const type of ['pointerup','pointercancel','lostpointercapture']) viewport.addEventListener(type,event=>{
			if (!pan || event.pointerId!==pan.id) return;
			event.stopPropagation();
			const click=type==='pointerup' && !pan.moved && !exceedsThreshold(event) && inContent(event);
			stopPan();
			if (click) onClick(event);
		},true);
		document.addEventListener('keydown',event=>{
			if (event.key==='Escape') {setReorderMode(false);space=false;stopPan();}
			if (!enabled || event.code!=='Space' || event.target?.closest('input,textarea,select,button,[contenteditable="true"]')) return;
			event.preventDefault();space=true;cursor();
		});
		document.addEventListener('keyup',event=>{if(event.code==='Space'){space=false;cursor();}});
		window.addEventListener('blur',()=>{space=false;stopPan();});
		viewport.addEventListener('scroll',onChange);
		new ResizeObserver(()=>{if(width)apply(fitting?fitScale(width,height,viewport.clientWidth,viewport.clientHeight):scale);}).observe(viewport);
		return {
			setReorderMode,
			get interacting(){return !!pan;},
			layout(nextWidth,nextHeight) {
				width=nextWidth;height=nextHeight;
				if (!width || !height) {geometry=null;fitting=true;setReorderMode(false);space=false;stopPan();controls.value.value=100;return;}
				apply(fitting?fitScale(width,height,viewport.clientWidth,viewport.clientHeight):scale);
			},
			setEnabled(value) {enabled=value;Object.values(controls).forEach(control=>{control.disabled=!value;});if(!value)stopPan();},
			reveal(cell) {
				if (!geometry) return;
				const left=geometry.left+cell.x*scale,top=geometry.top+cell.y*scale;
				if(left<viewport.scrollLeft || left+cell.w*scale>viewport.scrollLeft+viewport.clientWidth) viewport.scrollLeft=clamp(left-(viewport.clientWidth-cell.w*scale)/2,0,geometry.stageWidth-viewport.clientWidth);
				if(top<viewport.scrollTop || top+cell.h*scale>viewport.scrollTop+viewport.clientHeight) viewport.scrollTop=clamp(top-(viewport.clientHeight-cell.h*scale)/2,0,geometry.stageHeight-viewport.clientHeight);
				onChange();
			}
		};
	}
	const api={fitScale,viewGeometry,anchorScroll,stepScale,createViewport};
	if(typeof module!=='undefined')module.exports=api;
	else root.TileViewport=api;
})(typeof globalThis!=='undefined'?globalThis:this);
