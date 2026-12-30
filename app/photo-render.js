'use strict';

const TilePhotoRender=(()=>{
	function create({cache,operations,tick,previewWillReadFrequently}) {
		const {cropRect}=TileLayout;
		const {timeStage,timeAsyncStage}=operations;

		function thumbnailSize(source,maxSize) {
			const scale=Math.min(1,maxSize/Math.max(source.width,source.height));
			return {
				width:Math.max(1,Math.round(source.width*scale)),
				height:Math.max(1,Math.round(source.height*scale))
			};
		}
		function thumbnail(source,maxSize,wide=null,timing=operations.timing) {
			const {width,height}=thumbnailSize(source,maxSize);
			const result=document.createElement('canvas');
			result.width=width;
			result.height=height;
			const context=result.getContext('2d');
			if (wide) writeMappedPixels(wide,context,width,height,timing);
			else context.drawImage(source,0,0,width,height);
			return result;
		}
		function wideColorContext(width,height, required=true, willReadFrequently=true) {
			const buffer=document.createElement('canvas');
			buffer.width=width;buffer.height=height;
			const context=buffer.getContext('2d',{colorSpace:'display-p3',willReadFrequently});
			if (context?.getContextAttributes?.()?.colorSpace!=='display-p3') {
				buffer.width=0;
				if (!required) return null;
				throw new Error('このブラウザーでは「階調を優先」を利用できません。');
			}
			return context;
		}
		function writeMappedPixels(wide,context,width,height,timing=operations.timing) {
			const {data}=timeStage('readPixels',()=>wide.getImageData(0,0,width,height),timing);
			timeStage('mapPixels',()=>TileGamut.mapPixels(data),timing);
			timeStage('writePixels',()=>context.putImageData(new ImageData(data,width,height,{colorSpace:'srgb'}),0,0),timing);
		}
		function decodePhoto(file, mode, timing=operations.timing) {
			return timeAsyncStage('decode',()=>createImageBitmap(file,{imageOrientation:'from-image',colorSpaceConversion:mode==='ignore'?'none':'default'}),timing);
		}
		function displayThumbnails(source,size,wide,timing) {
			const thumb=wide?thumbnail(source,size,wide,timing):timeStage('previewDraw',()=>thumbnail(source,size),timing);
			const previewUrl=timeStage('icon',()=>thumbnail(thumb,76).toDataURL('image/png'),timing);
			return {thumb,previewUrl};
		}
		async function makeThumbnails(file, signal, mode=colorMode, size, preloading=false) {
			const timing=preloading?null:operations.timing;
			if (signal?.aborted) return null;
			const useWide=mode!=='ignore';
			const shared=useWide?cache.getWidePreview(file):null;
			if (shared?.size===size) {
				if (timing) timing.wideHits++;
				const {width,height,wide}=shared;
				return {width,height,...displayThumbnails(wide.canvas,size,mode==='detail'?wide:null,timing)};
			}
			const source=await decodePhoto(file,mode,timing);
			let wide, retained=false;
			try {
				if (signal?.aborted) return null;
				const {width,height}=source;
				if (useWide) {
					timeStage('wideDraw',()=>{
						const scaled=thumbnailSize(source,size);
						wide=wideColorContext(scaled.width,scaled.height,mode==='detail',previewWillReadFrequently);
						wide?.drawImage(source,0,0,scaled.width,scaled.height);
					},timing);
				}
				const display=displayThumbnails(wide?.canvas ?? source,size,mode==='detail'?wide:null,timing);
				if (wide) retained=cache.rememberWidePreview(file,{width,height,wide,size},preloading?cache.displayBytes(display):null);
				return {width,height,...display};
			} finally {
				if (wide && !retained) wide.canvas.width=0;
				source.close();
			}
		}
		function paintPhoto(context, source, p, cell) {
			context.save(); context.beginPath(); context.rect(cell.x,cell.y,cell.w,cell.h); context.clip();
			const sw=source.width, sh=source.height, rotated=p.rotation%180!==0;
			const ow=rotated?sh:sw, oh=rotated?sw:sh;
			const crop=cropRect(ow,oh,cell.w/cell.h,p.zoom,p.px,p.py);
			// Transform the original into oriented coordinates, then translate the crop into its cell.
			context.translate(cell.x,cell.y); context.scale(cell.w/crop.w,cell.h/crop.h); context.translate(-crop.x,-crop.y);
			context.translate(ow/2,oh/2);
			context.scale(p.flipX?-1:1,p.flipY?-1:1);
			context.rotate(p.rotation*Math.PI/180);
			context.drawImage(source,-sw/2,-sh/2,sw,sh); context.restore();
		}
		async function paintMappedPhoto(context,source,photo,cell,signal) {
			// Convert the rendered tile in strips to bound the extra pixel buffers and allow cancellation.
			const stripHeight=Math.min(cell.h,Math.floor(1048576/cell.w));
			const wide=wideColorContext(cell.w,stripHeight);
			const mapped=document.createElement('canvas');
			mapped.width=cell.w;mapped.height=stripHeight;
			try {
				wide.imageSmoothingQuality='high';
				const mappedContext=mapped.getContext('2d');
				for (let top=0;top<cell.h;top+=stripHeight) {
					if (top) await tick();
					if (signal.aborted) return;
					const height=Math.min(stripHeight,cell.h-top);
					wide.clearRect(0,0,cell.w,height);
					timeStage('outputDraw',()=>paintPhoto(wide,source,photo,{x:0,y:-top,w:cell.w,h:cell.h}));
					writeMappedPixels(wide,mappedContext,cell.w,height);
					timeStage('outputDraw',()=>context.drawImage(mapped,0,0,cell.w,height,cell.x,cell.y+top,cell.w,height));
				}
			} finally {wide.canvas.width=0;mapped.width=0;}
		}
		function formatPhotoDate(asset) {
			if (asset.capturedAt) return asset.capturedAt.slice(0,16).replaceAll('-','/');
			if (!Number.isFinite(asset.file.lastModified)) return '';
			const date=new Date(asset.file.lastModified);
			if (!Number.isFinite(date.getTime())) return '';
			const two=value=>String(value).padStart(2,'0');
			const day=[String(date.getFullYear()).padStart(4,'0'),two(date.getMonth()+1),two(date.getDate())].join('/');
			return day+' '+two(date.getHours())+':'+two(date.getMinutes());
		}
		const dateFontFamily='sans-serif';
		const dateFontWeight=600;
		let sampleDateWidthPerPixel;

		function outputDateFontSize(ctx,settings,cells) {
			if (settings.unit==='px') return settings.fontSize;
			const lineWidth=settings.unit==='line-width';
			const sides=cells.map(cell=>lineWidth?cell.w:Math.min(cell.w,cell.h)).sort((a,b)=>a-b);
			const middle=Math.floor(sides.length/2);
			const median=sides.length%2?sides[middle]:(sides[middle-1]+sides[middle])/2;
			if (!lineWidth) return settings.fontSize*median/TileSettings.dateReferenceSide;

			if (sampleDateWidthPerPixel===undefined) {
				ctx.save();
				ctx.font=`${dateFontWeight} 100px ${dateFontFamily}`;
				const metrics=ctx.measureText('2026/12/01 15:00');
				const inkWidth=metrics.actualBoundingBoxLeft+metrics.actualBoundingBoxRight;
				sampleDateWidthPerPixel=(inkWidth>0?inkWidth:metrics.width)/100;
				ctx.restore();
			}
			return median*(settings.fontSize/100)/sampleDateWidthPerPixel;
		}
		function paintDate(context, asset, cell, settings, fontSize) {
			if (!settings) return;
			const text=formatPhotoDate(asset);
			if (!text) return;

			const inset=Math.min(fontSize*.5,Math.min(cell.w,cell.h)*.1);
			const right=settings.position.endsWith('right');
			const bottom=settings.position.startsWith('bottom');
			const x=right?cell.x+cell.w-inset:cell.x+inset;
			const y=bottom?cell.y+cell.h-inset:cell.y+inset;
			context.save();
			context.beginPath();
			context.rect(cell.x,cell.y,cell.w,cell.h);
			context.clip();
			context.font=`${dateFontWeight} ${fontSize.toFixed(6)}px ${dateFontFamily}`;
			context.textAlign=right?'right':'left';
			context.textBaseline=bottom?'bottom':'top';
			context.lineJoin='round';
			context.lineWidth=fontSize*.18;
			context.strokeStyle=settings.outline;
			context.fillStyle=settings.color;
			context.strokeText(text,x,y);
			context.fillText(text,x,y);
			context.restore();
		}
		function pixelCell(cell,scale=1) {
			// Round shared edges once so adjacent tiles cover neighboring pixels.
			const x=Math.round(cell.x*scale), y=Math.round(cell.y*scale);
			return {x,y,w:Math.round((cell.x+cell.w)*scale)-x,h:Math.round((cell.y+cell.h)*scale)-y};
		}
		return {
			thumbnailSize,
			makeThumbnails,
			wideColorContext,
			writeMappedPixels,
			decodePhoto,
			paintPhoto,
			paintMappedPhoto,
			formatPhotoDate,
			outputDateFontSize,
			paintDate,
			pixelCell
		};
	}
	return {create};
})();
