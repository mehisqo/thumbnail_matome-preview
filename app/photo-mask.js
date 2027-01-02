'use strict';

const TilePhotoMask=(()=>{
	const defaultColor='#171c25';
	const effectOf=(region,settings)=>region?.effect ?? settings.effect ?? 'blur';
	const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
	const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);

	// The same orientation, flips and crop as paintPhoto. Stored points use
	// fractions of the unrotated photo, independent of preview resolution.
	function projection(photo,width,height,cell) {
		const turned=photo.rotation%180!==0;
		const w=turned?height:width, h=turned?width:height;
		const crop=TileLayout.cropRect(w,h,cell.w/cell.h,photo.zoom,photo.px,photo.py);
		const sx=cell.w/crop.w, sy=cell.h/crop.h;
		function toCell({x,y}) {
			switch (photo.rotation) {
				case 90: [x,y]=[1-y,x]; break;
				case 180: [x,y]=[1-x,1-y]; break;
				case 270: [x,y]=[y,1-x]; break;
			}
			return {
				x:cell.x+((photo.flipX?1-x:x)*w-crop.x)*sx,
				y:cell.y+((photo.flipY?1-y:y)*h-crop.y)*sy
			};
		}
		function toPhoto({x,y}) {
			x=((x-cell.x)/sx+crop.x)/w;
			y=((y-cell.y)/sy+crop.y)/h;
			if (photo.flipX) x=1-x;
			if (photo.flipY) y=1-y;
			switch (photo.rotation) {
				case 90: return {x:y,y:1-x};
				case 180: return {x:1-x,y:1-y};
				case 270: return {x:1-y,y:x};
				default: return {x,y};
			}
		}
		return {toCell,toPhoto,diameterScale:width*sx};
	}
	function bounds(points,pad=0) {
		let left=Infinity, top=Infinity, right=-Infinity, bottom=-Infinity;
		for (const {x,y} of points) {
			left=Math.min(left,x);top=Math.min(top,y);
			right=Math.max(right,x);bottom=Math.max(bottom,y);
		}
		return {left:left-pad,top:top-pad,right:right+pad,bottom:bottom+pad};
	}
	function project(region,transform) {
		const points=region.points.map(transform.toCell);
		const diameter=region.kind==='brush'?region.diameter*transform.diameterScale:0;
		return {points,diameter,...bounds(points,diameter/2)};
	}
	function contains(entry,point) {
		const {points,diameter,left,top,right,bottom}=entry, {x,y}=point;
		if (x<left || x>right || y<top || y>bottom) return false;
		if (diameter) {
			if (points.length===1) return distance(point,points[0])<=diameter/2;
			return points.slice(1).some((b,i)=>{
				const a=points[i], dx=b.x-a.x, dy=b.y-a.y;
				const t=clamp(((x-a.x)*dx+(y-a.y)*dy)/(dx*dx+dy*dy || 1),0,1);
				return Math.hypot(x-a.x-t*dx,y-a.y-t*dy)<=diameter/2;
			});
		}
		let inside=false;
		for (const [i,b] of points.entries()) {
			const a=points.at(i-1);
			if ((a.y>y)!==(b.y>y) && x<(b.x-a.x)*(y-a.y)/(b.y-a.y)+a.x) inside=!inside;
		}
		return inside;
	}
	function paintShape(context,entry,color,outline=false) {
		const {points,diameter}=entry, [start]=points;
		context.beginPath();
		if (diameter && points.length===1) {
			context.arc(start.x,start.y,diameter/2,0,Math.PI*2);
		} else {
			context.moveTo(start.x,start.y);
			for (const {x,y} of points.slice(1)) context.lineTo(x,y);
			if (diameter) {
				context.lineCap=context.lineJoin='round';
				if (outline) {
					context.lineWidth=diameter+2;context.strokeStyle='#e0edff';context.stroke();
				}
				context.lineWidth=diameter;context.strokeStyle=color;context.stroke();
				return;
			}
			context.closePath();
		}
		context.fillStyle=color;context.fill('evenodd');
		if (outline) {
			context.lineWidth=1;context.strokeStyle='#e0edff';context.stroke();
		}
	}
	function buffer(width,height) {
		const canvas=document.createElement('canvas');
		canvas.width=width;canvas.height=height;
		const context=canvas.getContext('2d');
		if (!context) throw new Error('加工範囲を描画できませんでした。');
		return {canvas,context};
	}
	function* paint(context,photo,width,height,cell,viewport) {
		const settings=photo.redaction;
		if (!settings?.enabled || !settings.regions.length) return;
		const transform=projection(photo,width,height,cell);
		const edge=viewport?{
			left:Math.max(viewport.x,Math.ceil(cell.x)),top:Math.max(viewport.y,Math.ceil(cell.y)),
			right:Math.min(viewport.x+viewport.w,Math.floor(cell.x+cell.w)),
			bottom:Math.min(viewport.y+viewport.h,Math.floor(cell.y+cell.h))
		}:{left:cell.x,top:cell.y,right:cell.x+cell.w,bottom:cell.y+cell.h};
		const blurs=[], fills=[];
		for (const region of settings.regions) {
			const entry=project(region,transform);
			if (entry.right<=edge.left || entry.left>=edge.right || entry.bottom<=edge.top || entry.top>=edge.bottom) continue;
			if (effectOf(region,settings)==='fill') fills.push({entry,color:region.color ?? defaultColor});
			else blurs.push(entry);
		}
		if (blurs.length) yield* paintBlur(context,blurs,cell,edge,settings.strength,viewport);
		if (fills.length) {
			context.save();
			try {
				context.beginPath();context.rect(cell.x,cell.y,cell.w,cell.h);context.clip();
				for (const {entry,color} of fills) paintShape(context,entry,color);
			} finally {context.restore();}
		}
	}
	function* paintBlur(context,entries,cell,edge,strength,viewport) {
		const union=entries.reduce((box,entry)=>({
			left:Math.min(box.left,entry.left),top:Math.min(box.top,entry.top),
			right:Math.max(box.right,entry.right),bottom:Math.max(box.bottom,entry.bottom)
		}));
		const left=Math.max(edge.left,Math.floor(union.left));
		const right=Math.min(edge.right,Math.ceil(union.right));
		const top=Math.max(edge.top,Math.floor(union.top));
		const bottom=Math.min(edge.bottom,Math.ceil(union.bottom));
		if (left>=right || top>=bottom) return;

		// Reuse short strips and retain the original overlap before modifying
		// the destination. Blur samples never cross into a neighboring photo.
		const radius=Math.min(viewport?128:Infinity,Math.max(.5,Math.min(cell.w,cell.h)*(.001+strength*.0002)));
		const pad=Math.ceil(radius*3);
		const readLeft=Math.max(edge.left,left-pad), readRight=Math.min(edge.right,right+pad);
		const readWidth=readRight-readLeft, writeWidth=right-left;
		const rows=Math.min(256,bottom-top);
		const padLeft=readLeft-left+pad, padRight=right+pad-readRight;
		const source=buffer(readWidth+padLeft+padRight,rows+pad*2);
		const carry=buffer(readWidth,Math.min(edge.bottom-edge.top,pad));
		const mask=buffer(writeWidth,rows);
		try {
			source.context.imageSmoothingEnabled=false;
			for (let y=top;y<bottom;y+=rows) {
				const end=Math.min(bottom,y+rows), count=end-y;
				const readTop=Math.max(edge.top,y-pad), readBottom=Math.min(edge.bottom,end+pad);
				const readHeight=readBottom-readTop, padTop=readTop-y+pad, padBottom=end+pad-readBottom;
				const before=y-readTop, writeTop=before+padTop;
				source.context.clearRect(0,0,source.canvas.width,source.canvas.height);
				if (y===top) {
					source.context.drawImage(context.canvas,readLeft,readTop,readWidth,readHeight,padLeft,padTop,readWidth,readHeight);
				} else {
					if (before) source.context.drawImage(carry.canvas,0,0,readWidth,before,padLeft,padTop,readWidth,before);
					source.context.drawImage(context.canvas,readLeft,y,readWidth,readBottom-y,padLeft,writeTop,readWidth,readBottom-y);
				}
				const nextTop=Math.max(edge.top,end-pad), overlap=end-nextTop;
				carry.context.clearRect(0,0,readWidth,carry.canvas.height);
				carry.context.drawImage(source.canvas,padLeft,nextTop-readTop+padTop,readWidth,overlap,0,0,readWidth,overlap);
				const shapes=entries.filter(entry=>entry.top<end && entry.bottom>y);
				if (!shapes.length) continue;
				// Extend boundary pixels into the padding, so a mask at the
				// photo edge never samples neighboring tiles or transparent air.
				const lastColumn=padLeft+readWidth-1, lastRow=padTop+readHeight-1, stride=source.canvas.width;
				if (padLeft) source.context.drawImage(source.canvas,padLeft,padTop,1,readHeight,0,padTop,padLeft,readHeight);
				if (padRight) source.context.drawImage(source.canvas,lastColumn,padTop,1,readHeight,lastColumn+1,padTop,padRight,readHeight);
				if (padTop) source.context.drawImage(source.canvas,0,padTop,stride,1,0,0,stride,padTop);
				if (padBottom) source.context.drawImage(source.canvas,0,lastRow,stride,1,0,lastRow+1,stride,padBottom);
				mask.context.clearRect(0,0,writeWidth,rows);
				mask.context.save();
				mask.context.translate(-left,-y);
				shapes.forEach(entry=>paintShape(mask.context,entry,defaultColor));
				mask.context.restore();
				context.save();
				try {
					// Remove the original only under the mask. Add the processed
					// pixels back so a transparent source cannot show through.
					context.globalCompositeOperation='destination-out';
					context.drawImage(mask.canvas,0,0,writeWidth,count,left,y,writeWidth,count);
					mask.context.globalCompositeOperation='source-in';
					mask.context.filter='blur('+radius+'px)';
					mask.context.drawImage(source.canvas,-pad,-pad);
					mask.context.filter='none';
					mask.context.globalCompositeOperation='source-over';
					context.globalCompositeOperation='lighter';
					context.drawImage(mask.canvas,0,0,writeWidth,count,left,y,writeWidth,count);
				} finally {context.restore();}
				yield;
			}
		} finally {
			for (const scratch of [source,carry,mask]) scratch.canvas.width=0;
		}
	}
	return {defaultColor,effectOf,clamp,distance,bounds,projection,project,contains,paintShape,paint};
})();
