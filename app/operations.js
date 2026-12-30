'use strict';

const TileOperations=(()=>{
	function create({$,lock,onStart,onEnd,previewWillReadFrequently}) {
		const operationTime=$('operation-time');
		const timingLabels={
			preloadWait:'先読み待ち',exif:'撮影日時',decode:'デコード',wideDraw:'P3縮小描画',readPixels:'画素読み出し',
			mapPixels:'階調変換',writePixels:'画素書き込み',previewDraw:'プレビュー描画',
			icon:'一覧画像',outputDraw:'書き出し描画',encode:'保存形式への変換'
		};
		let operationTiming=null, timingReport='', timingSummary='';
		function recordTiming(timing,stage,started) {
			const entry=timing.stages[stage] ??= {ms:0,count:0};
			entry.ms+=performance.now()-started;
			entry.count++;
		}
		function timeStage(stage,callback,timing=operationTiming) {
			if (!timing) return callback();
			const started=performance.now();
			try {return callback();}
			finally {recordTiming(timing,stage,started);}
		}
		async function timeAsyncStage(stage,callback,timing=operationTiming) {
			if (!timing) return callback();
			const started=performance.now();
			try {return await callback();}
			finally {recordTiming(timing,stage,started);}
		}
		const formatSeconds=ms=>ms>0 && ms<10?'0.01秒未満':(ms/1000).toFixed(2)+'秒';
		function resetTimingDisplay() {
			timingReport='';
			operationTime.textContent='';
			operationTime.hidden=true;
		}
		function showOperationTiming() {
			const {started,label,total,mode,size,stages,displayHits,wideHits,preloadHits,details}=operationTiming;
			const elapsed=performance.now()-started;
			const other=Math.max(0,elapsed-Object.values(stages).reduce((sum,entry)=>sum+entry.ms,0));
			const breakdown=Object.entries(timingLabels).filter(([key])=>stages[key])
				.map(([key,name])=>name+' '+formatSeconds(stages[key].ms));
			breakdown.push('その他 '+formatSeconds(other));
			const totalText='所要時間 '+formatSeconds(elapsed);
			const shortLabel={
				'写真の読み込み':'読み込み',
				'サンプル読み込み':'サンプル',
				'色プロファイルの切り替え':'色切り替え',
				'プレビュー画質の切り替え':'画質切り替え'
			}[label]??label;
			timingSummary=shortLabel+' '+formatSeconds(elapsed);
			operationTime.textContent=timingSummary;
			operationTime.title=label+'\n'+totalText+'（'+breakdown.join(' / ')+'）\nクリックで計測情報をコピー';
			operationTime.hidden=false;
			const counts=Object.entries(timingLabels).map(([key,name])=>{
				const {ms=0,count=0}=stages[key] ?? {};
				return name+' '+formatSeconds(ms)+' / '+count+'回';
			});
			const modeLabel={standard:'標準変換 (STD)',detail:'階調を優先 (GRD)',ignore:'オフ (OFF)'};
			timingReport=[
				label+(imageOperation.signal.aborted?'（中断）':''),totalText,
				'対象 '+total+'枚 / '+modeLabel[mode]+' / プレビュー画質 '+size+' px',
				label!=='書き出し' && label!=='個別保存' && mode!=='ignore'
					? 'プレビュー用P3キャンバス willReadFrequently='+previewWillReadFrequently
					: '',
				details,'表示結果再利用 '+displayHits+'枚 / Display P3再利用 '+wideHits+'枚',
				'先読み結果再利用 '+preloadHits+'枚',
				...counts,'その他 '+formatSeconds(other)
			].filter(Boolean).join('\n');
		}
		function copyWithSelection(report) {
			if (!document.execCommand) return false;
			const field=document.createElement('textarea');
			field.value=report;
			field.readOnly=true;
			field.style.position='fixed';
			field.style.opacity='0';
			document.body.append(field);
			try {
				field.select();
				return document.execCommand('copy');
			} finally {
				field.remove();
				if (!operationTime.hidden) operationTime.focus();
			}
		}
		operationTime.onclick=async ()=>{
			const report=timingReport;
			if (!report) return;
			try {await navigator.clipboard.writeText(report);}
			catch {
				if (report!==timingReport) return;
				let copied=false;
				try {copied=copyWithSelection(report);} catch {}
				if (!copied) {
					window.prompt('計測情報を選択してコピーしてください。',report);
					return;
				}
			}
			if (report===timingReport) operationTime.textContent=timingSummary+' ✓';
		};
		let imageOperation=null, popupRequested=false;
		function updateOperationPanel() {
			const message=$('status');
			if (!imageOperation && !popupRequested) message.textContent='';
			$('operation-panel').classList.toggle('visible',!!(imageOperation || message.textContent));
			$('dismiss-status').hidden=!!imageOperation || !message.textContent;
		}
		function dismissStatus() {
			popupRequested=false;
			updateOperationPanel();
		}
		function status(message,{popup=false}={}) {
			$('bar-status').textContent=message || '準備完了';
			$('bar-status').title=message;
			if (!imageOperation) resetTimingDisplay();
			popupRequested=popup;
			$('status').textContent=imageOperation || popup ? message : '';
			updateOperationPanel();
		}
		$('dismiss-status').onclick=dismissStatus;
		function begin(total,label,mode,size) {
			onStart();
			$('preload-status').hidden=true;
			resetTimingDisplay();
			operationTiming={started:performance.now(),label,total,mode,size,stages:{},displayHits:0,wideHits:0,preloadHits:0};
			imageOperation=new AbortController();
			lock(true);
			const progress=$('progress');
			if (total) {
				progress.max=total;
				progress.value=0;
			} else progress.removeAttribute('value');
			$('operation-progress').hidden=false;
			$('cancel-operation').hidden=false;
			$('cancel-operation').disabled=false;
			status('');
			return imageOperation.signal;
		}
		function end() {
			showOperationTiming();
			operationTiming=null;
			imageOperation=null;
			$('operation-progress').hidden=true;
			$('cancel-operation').hidden=true;
			lock(false);
			updateOperationPanel();
			onEnd();
		}
		$('cancel-operation').onclick=()=>{
			if (!imageOperation || imageOperation.signal.aborted) return;
			imageOperation.abort();
			$('cancel-operation').disabled=true;
			status('中断しています…');
		};

		return {begin,end,status,timeStage,timeAsyncStage,get timing(){return operationTiming;}};
	}
	return {create};
})();
