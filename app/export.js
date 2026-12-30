'use strict';

const TileExport=(()=>{
	function create({$,canvas,photos,assetOf,operations,renderer,preloader,syncControls,getState,getSize,tick,readXmp}) {
		const {status,timeStage,timeAsyncStage}=operations;
		const {pixelCell,decodePhoto,paintPhoto,paintMappedPhoto,paintDate,outputDateFontSize}=renderer;
		const jpegType='image/jpeg';
		const jpegQuality=$('jpeg-quality');
		const jpegEstimate=$('jpeg-estimate');
		let estimateTimer, estimateRequest=null, estimatingJpeg=false;
		function fitsExportCanvas({width,height}) {
			return width<=12000 && height<=30000 && width*height<=80000000;
		}
		function updateJpegEstimate() {
			const {busy,arrangement,layoutPending}=getState();
			syncControls();
			clearTimeout(estimateTimer);
			estimateRequest=null;
			const isJpeg=$('format').value===jpegType;
			$('jpeg-options').hidden=!isJpeg;
			jpegEstimate.value='—';
			if (!isJpeg || busy || !arrangement || layoutPending || !fitsExportCanvas(arrangement)) return;
			jpegEstimate.value='計算中…';
			// Reuse the rendered preview. The output canvas and its original images are only needed on save.
			estimateRequest={quality:jpegQuality.value/100,areaRatio:arrangement.width*arrangement.height/(canvas.width*canvas.height)};
			estimateTimer=setTimeout(estimateJpegSize,200);
		}
		async function estimateJpegSize() {
			if (estimatingJpeg || !estimateRequest) return;
			const request=estimateRequest;
			estimatingJpeg=true;
			let size='—';
			try {
				const blob=await new Promise(resolve=>canvas.toBlob(resolve,jpegType,request.quality));
				if (blob?.type===jpegType) {
					const kb=blob.size*request.areaRatio/1000;
					size=kb<1?'1 KB未満':`約 ${Math.round(kb).toLocaleString('ja-JP')} KB`;
				}
			} catch {
				// Leave the estimate unavailable if preview encoding fails.
			} finally {
				estimatingJpeg=false;
				if (request===estimateRequest) {
					estimateRequest=null;
					jpegEstimate.value=size;
				} else if (estimateRequest) {
					clearTimeout(estimateTimer);
					estimateTimer=setTimeout(estimateJpegSize,200);
				}
			}
		}
		$('format').addEventListener('change',updateJpegEstimate);
		jpegQuality.addEventListener('input',updateJpegEstimate);
		let exportSequence=1, previousFolder;
		const trigger=$('export-menu'), choices=$('export-choices'), individual=$('export-individual');

		function showChoices(open) {
			choices.hidden=!open;
			trigger.setAttribute('aria-expanded',String(open));
			if (open) individual.focus();
		}
		function syncButtons() {
			const {busy,layoutPending}=getState();
			const disabled=busy || !photos.length;
			$('export').disabled=disabled || layoutPending;
			trigger.disabled=individual.disabled=disabled;
			individual.textContent=`1枚ずつ保存（${photos.length}枚）`;
			if (disabled && !choices.hidden) showChoices(false);
		}
		trigger.onclick=()=>{if (!trigger.disabled) showChoices(choices.hidden);};
		individual.onclick=exportIndividuals;
		$('export').onclick=()=>{showChoices(false);return exportImage();};
		document.addEventListener('click',event=>{
			if (!choices.hidden && !event.target?.closest?.('#export-actions')) showChoices(false);
		});
		document.addEventListener('keydown',event=>{
			if (event.key!=='Escape' || choices.hidden) return;
			event.preventDefault();
			showChoices(false);
			trigger.focus();
		});
		showChoices(false);

		async function encode(output,format,quality,metadata,signal) {
			let blob=await timeAsyncStage('encode',()=>new Promise((resolve,reject)=>output.toBlob(b=>b?resolve(b):reject(new Error('画像の変換に失敗しました。書き出しサイズを下げてください。')),format,quality)));
			if (!signal.aborted && metadata.length) {
				if (blob.type!==jpegType) throw new Error('JPEGに変換できなかったため、XMPを保存できません。');
				blob=await timeAsyncStage('encode',()=>TileXmp.embedJpeg(blob,metadata));
			}
			return blob;
		}

		async function draw(context,asset,photo,cell,colorMode,signal) {
			const bitmap=await decodePhoto(asset.file,colorMode);
			try {
				if (signal.aborted) return;
				if (colorMode==='detail') await paintMappedPhoto(context,bitmap,photo,cell,signal);
				else timeStage('outputDraw',()=>paintPhoto(context,bitmap,photo,cell));
				if (signal.aborted || !photo.redaction?.enabled || !photo.redaction.regions.length) return;
				await timeAsyncStage('outputDraw',async()=>{
					for (const strip of TilePhotoMask.paint(context,photo,bitmap.width,bitmap.height,cell)) {
						await tick();
						if (signal.aborted) return;
					}
				});
			} finally {bitmap.close();}
		}

		async function exportIndividuals() {
			showChoices(false);
			const {busy,colorMode,previewSize,dateSettings}=getState();
			if (busy || !photos.length) return;
			if (typeof window.showDirectoryPicker!=='function') {
				status('このブラウザーでは保存先フォルダーを選べません。',{popup:true});
				return;
			}
			const format=$('format').value, quality=format===jpegType?jpegQuality.value/100:.92;
			const metadata=format===jpegType?TileXmp.entries(readXmp()):[];
			const prefix=$('export-prefix').value, size=getSize();
			const jobs=photos.map(photo=>{
				const asset=assetOf(photo);
				return {asset,photo,dimensions:individualDimensions(asset,photo,size)};
			});
			const oversized=jobs.find(job=>!fitsExportCanvas(job.dimensions));
			if (oversized) {
				status(`「${oversized.asset.name}」の出力サイズが上限を超えています。書き出しサイズを下げてください。`,{popup:true});
				return;
			}
			const signal=operations.begin(jobs.length,'個別保存',colorMode,previewSize);
			operations.timing.details=format;
			let saved=0, output;
			try {
				status('保存先のフォルダーを選んでください。');
				let folder;
				try {
					folder=await window.showDirectoryPicker({mode:'readwrite',startIn:previousFolder ?? 'downloads'});
				} catch (error) {
					if (error.name!=='AbortError') throw error;
					if (!signal.aborted) status('フォルダー選択をキャンセルしました。');
					return;
				}
				if (preloader.running) await preloader.wait();
				output=document.createElement('canvas');
				for (const {asset,photo,dimensions:{width,height}} of jobs) {
					if (signal.aborted) return;
					status(`1枚ずつ保存中 ${saved+1} / ${jobs.length}：${asset.name}`);
					await tick();
					if (signal.aborted) return;
					output.width=width;output.height=height;
					const context=output.getContext('2d');
					if (!context) throw new Error('保存用の画像を作成できませんでした。');
					context.imageSmoothingQuality='high';
					if (format===jpegType) {
						context.fillStyle='#fff';
						context.fillRect(0,0,width,height);
					}
					const cell={x:0,y:0,w:width,h:height};
					await draw(context,asset,photo,cell,colorMode,signal);
					if (signal.aborted) return;
					if (dateSettings) paintDate(context,asset,cell,dateSettings,outputDateFontSize(context,dateSettings,[cell]));
					const blob=await encode(output,format,quality,metadata,signal);
					if (signal.aborted) return;
					if (blob.type!==format) throw new Error('指定した形式に変換できませんでした。');
					const name=await availableName(folder,prefix,asset.name,extension(format));
					if (signal.aborted) return;
					const file=await folder.getFileHandle(name,{create:true});
					const writable=await file.createWritable();
					try {
						await writable.write(blob);
						await writable.close();
					} catch (error) {
						await writable.abort().catch(()=>{});
						throw error;
					}
					saved++;
					previousFolder=folder;
					$('progress').value=saved;
				}
				if (!signal.aborted) status(`写真${saved}枚を個別に保存しました。`);
			} catch (error) {
				if (!signal.aborted) status(`個別保存を終了しました（${saved} / ${jobs.length}枚保存）：${error.message}`,{popup:true});
			} finally {
				if (output) {output.width=0;output.height=0;}
				if (signal.aborted) status(`個別保存を中断しました（${saved} / ${jobs.length}枚保存）。`);
				operations.end();
			}
		}

		async function exportImage() {
			const {busy,arrangement,layoutPending,colorMode,previewSize,dateSettings,renderedDateFontSize}=getState();
			if (busy || !arrangement || layoutPending) return;
			const output=document.createElement('canvas'), layout=arrangement, height=layout.height;
			// The destination canvas is also a large allocation; refuse excessively large output early.
			if (!fitsExportCanvas(layout)) {status('保存画像が大きすぎます。書き出しサイズを下げてください（最大幅12,000px・高さ30,000px・8,000万画素）。',{popup:true});return;}
			const metadata=$('format').value===jpegType?TileXmp.entries(readXmp()):[];
			const signal=operations.begin(photos.length,'書き出し',colorMode,previewSize);
			operations.timing.details=layout.width+' × '+height+' px / '+$('format').value;
			try {
				if (preloader.running) await preloader.wait();
				if (signal.aborted) return;
				output.width=layout.width;output.height=height;
				const context=output.getContext('2d');if(!context)throw new Error('保存用の画像を作成できませんでした。');
				context.imageSmoothingQuality='high';
				context.fillStyle=$('background').value;context.fillRect(0,0,output.width,output.height);
				for(let i=0;i<photos.length;i++) {
					status(`元画像から書き出し中 ${i+1} / ${photos.length}`);await tick();
					if (signal.aborted) return;
					const photo=photos[i], cell=pixelCell(layout.cells[i]), asset=assetOf(photo);
					if (!cell.w || !cell.h) {
						$('progress').value=i+1;
						continue;
					}
					await draw(context,asset,photo,cell,colorMode,signal);
					if (signal.aborted) return;
					paintDate(context,asset,cell,dateSettings,renderedDateFontSize);
					$('progress').value=i+1;
				}
				status('保存用のファイルに変換しています…');await tick();
				if (signal.aborted) return;
				const format=$('format').value;
				const quality=format===jpegType?jpegQuality.value/100:.92;
				const blob=await encode(output,format,quality,metadata,signal);
				if (signal.aborted) return;
				const ext=extension(blob.type);
				const url=URL.createObjectURL(blob), a=document.createElement('a');
				a.href=url;a.download=filename($('export-prefix').value,colorMode,exportSequence,ext);
				setTimeout(()=>URL.revokeObjectURL(url),60000);
				a.click();
				exportSequence++;
				status(`${output.width.toLocaleString()} × ${output.height.toLocaleString()} pxの保存ファイルを作成しました。`);
			} catch(error) {
				if (!signal.aborted) status(`保存できませんでした：${error.message}`,{popup:true});
			} finally {
				output.width=0;output.height=0;
				if (signal.aborted) status('書き出しを中断しました。');
				operations.end();
			}
		}

		return {updateJpegEstimate,syncButtons};
	}
	const extension=type=>type==='image/png'?'png':type==='image/webp'?'webp':'jpg';
	const sanitize=name=>name.replace(/[<>:"\/\\|?*\x00-\x1f]/g,'_');
	function individualDimensions(asset,photo,size) {
		const rotated=photo.rotation%180!==0;
		const width=rotated?asset.height:asset.width, height=rotated?asset.width:asset.height;
		const ratio=photo.ratio==='original'?width/height:photo.ratio;
		const crop=TileLayout.cropRect(width,height,ratio,photo.zoom);
		const axis=size.axis==='width'?crop.w:crop.h;
		const scale=size.unit==='percent'?size.value/100:Math.min(1,size.value/axis);
		return {width:Math.max(1,Math.round(crop.w*scale)),height:Math.max(1,Math.round(crop.h*scale))};
	}
	async function availableName(folder,prefix,original,ext) {
		let stem=sanitize(prefix+original.replace(/\.[^.]+$/,'')).replace(/[. ]+$/,'') || '画像';
		if (/^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(stem)) stem='_'+stem;
		for (let i=-1;;i++) {
			const suffix=i<0?'':'_'+String(i).padStart(2,'0');
			const name=stem+suffix+'.'+ext;
			try {await folder.getFileHandle(name);}
			catch (error) {
				if (error.name==='NotFoundError') return name;
				if (error.name!=='TypeMismatchError') throw error;
			}
		}
	}
	const colorCodes={standard:'iccSTD',detail:'iccGRD',ignore:'iccOFF'};
	function filename(rawPrefix,mode,sequence,extension,date=new Date()) {
		const prefix=sanitize(rawPrefix);
		const two=value=>String(value).padStart(2,'0');
		const day=date.getFullYear()+two(date.getMonth()+1)+two(date.getDate());
		return prefix+colorCodes[mode]+'_'+day+'_'+two(sequence)+'.'+extension;
	}
	return {create,colorCodes,filename};
})();
