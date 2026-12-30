'use strict';

const TileSettings=(()=>{
	const storageKey='photo-tiles.settings';
	const historyLimit=20;
	const dateReferenceSide=3024;
	const defaultSize={axis:'width',unit:'px',value:2400};
	const choice=(...values)=>value=>values.includes(value);
	const color=value=>typeof value==='string' && /^#[0-9a-f]{6}$/i.test(value);
	const range=(min,max)=>value=>integer(value,min,max)!==null;
	const fields={
		'row-mode':choice('uniform','fixed','justify'),
		density:range(1,12),gap:range(0,40),padding:range(0,80),
		background:color,
		'source-color-profile':null,
		'preload-colors':null,
		'preload-cache-limit':choice('auto','256','512','1024','1536','2048'),
		'profile-conversion':choice('standard','detail'),
		'preview-quality':choice('640','1280'),
		'auto-layout':null,'date-labels':null,'selection-checks':null,
		'date-position':choice('top-right','bottom-right','bottom-left','top-left'),
		'date-font-unit':choice('reference','line-width','px'),
		'date-font-size':(value,settings)=>parseDateFontSize(value,settings['date-font-unit'])!==null,
		'date-color':color,'date-outline':color,
		format:choice('image/jpeg','image/png','image/webp'),
		'export-prefix':value=>typeof value==='string',
		'jpeg-quality':range(1,100),
		'material-sort':choice('name','preview','modified','captured','import'),
		'preview-sort':choice('name','modified','captured','import'),
		'material-direction':choice('asc','desc'),
		'preview-direction':choice('asc','desc'),
		'material-size':choice('large','small')
	};

	function integer(value,min,max) {
		if (typeof value!=='string' && typeof value!=='number') return null;
		if (!/^\d+$/.test(String(value))) return null;
		const number=Number(value);
		return Number.isSafeInteger(number) && number>=min && number<=max?number:null;
	}

	function dateFontBounds(unit) {
		if (unit==='line-width') return {min:.01,max:100,step:.01};
		return {min:1,max:unit==='reference'?dateReferenceSide:256,step:1};
	}

	function parseDateFontSize(value,unit) {
		const {min,max}=dateFontBounds(unit);
		if (unit==='px' || unit==='reference') return integer(value,min,max);
		if (unit!=='line-width' || (typeof value!=='string' && typeof value!=='number')) return null;
		if (!/^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(String(value))) return null;
		const numeric=Number(value);
		return numeric>=min && numeric<=max?numeric:null;
	}

	function restoreDateFont(settings) {
		const unit=settings['date-font-unit'];
		const mode=settings['date-font-mode'];
		const value=settings['date-font-size'];
		if (!unit && mode==='fixed') return {...settings,'date-font-unit':'px'};

		let oldRatio;
		if (unit==='percent') {
			// This percentage used the width of the entire output for the font size.
			const percent=parseDateFontSize(value,'line-width');
			if (percent!==null) oldRatio=percent/100;
		} else if (!unit && mode==='relative') {
			const size=integer(value,1,256);
			if (size!==null) oldRatio=size/2400;
		}
		if (oldRatio===undefined) return settings;

		// Approximate the old appearance using a row of equally sized reference photos.
		const count=integer(settings.density,1,12)??5;
		const estimate=Math.round(oldRatio*count*dateReferenceSide);
		return {...settings,
			'date-font-unit':'reference',
			'date-font-size':Math.max(1,Math.min(dateReferenceSide,estimate))
		};
	}

	function valueBounds({axis,unit}) {
		if (unit==='percent') return [1,3750];
		return axis==='width'?[320,12000]:[1,30000];
	}

	function parseSize(saved) {
		if (!['width','height'].includes(saved?.axis) || !['px','percent'].includes(saved.unit)) return null;
		const {axis,unit}=saved;
		const value=integer(saved.value,...valueBounds(saved));
		if (value===null) return null;
		return {axis,unit,value};
	}

	function sameSize(a,b) {
		return a.axis===b.axis && a.unit===b.unit && a.value===b.value;
	}

	function create($,onSizeChange) {
		const axis=$('size-axis'),unit=$('size-unit'),value=$('width'),slider=$('size-slider');
		const historySelect=$('size-history-select'), removeHistory=$('size-history-remove');
		const message=$('size-history-message');
		const storageMessage=$('settings-storage-message');
		function storageError() {
			storageMessage.textContent='このブラウザーでは設定を保存できません。';
		}
		let saved;
		try {
			saved=JSON.parse(localStorage.getItem(storageKey));
		} catch (error) {
			if (!(error instanceof SyntaxError)) storageError();
		}
		const settings=restoreDateFont(saved?.fields??{});
		for (const [id,validate] of Object.entries(fields)) {
			const setting=settings[id];
			if (validate?.(setting,settings)) $(id).value=setting;
			if (!validate && typeof setting==='boolean') $(id).checked=setting;
		}
		let size=parseSize(saved?.size)??{...defaultSize};
		const history=[];
		if (Array.isArray(saved?.history)) {
			for (const entry of saved.history.slice(0,historyLimit)) {
				const item=parseSize(entry);
				if (item && !history.some(existing=>sameSize(existing,item))) history.push(item);
			}
		}

		function save() {
			const values={};
			for (const [id,validate] of Object.entries(fields)) {
				values[id]=validate?$(id).value:$(id).checked;
			}
			try {
				localStorage.setItem(storageKey,JSON.stringify({fields:values,size,history}));
				storageMessage.textContent='';
			} catch {storageError();}
		}

		function syncSizeControls() {
			axis.value=size.axis;
			unit.value=size.unit;
			[value.min,value.max]=valueBounds(size);
			value.value=size.value;
			syncHistoryControls();
		}

		function setSize(next,notify=true) {
			size=next;
			syncSizeControls();
			message.textContent='';
			if (notify) {onSizeChange();save();}
		}

		function syncHistoryControls() {
			const index=history.findIndex(item=>sameSize(item,size));
			historySelect.value=index<0?'':String(index);
			historySelect.disabled=!history.length;
			removeHistory.hidden=index<0;
		}
		function showHistory() {
			const placeholder=document.createElement('option');
			placeholder.value='';
			placeholder.textContent=`${history.length}/${historyLimit}件`;
			placeholder.disabled=true;
			const items=history.map((item,index)=>{
				const option=document.createElement('option');
				option.value=String(index);
				option.textContent=(item.axis==='width'?'幅':'高さ')+' '+item.value+' '+(item.unit==='px'?'px':'%');
				return option;
			});
			historySelect.replaceChildren(placeholder,...items);
			syncHistoryControls();
		}
		historySelect.onchange=()=>{
			const item=history[historySelect.value];
			if (item) setSize({...item});
		};
		removeHistory.onclick=()=>{
			const index=history.findIndex(item=>sameSize(item,size));
			if (index<0) return;
			history.splice(index,1);
			message.textContent='';
			showHistory();
			save();
			(history.length?historySelect:$('size-history-add')).focus({preventScroll:true});
		};

		for (const control of [axis,unit]) {
			control.addEventListener('change',()=>{
				const next={...size,axis:axis.value,unit:unit.value};
				if (next.unit!==size.unit || integer(next.value,...valueBounds(next))===null) {
					next.value=next.unit==='percent'?100:defaultSize.value;
				}
				setSize(next);
			});
		}
		slider.addEventListener('input',()=>{
			const next=integer(slider.value,...valueBounds(size));
			if (next===null) return;
			setSize({...size,value:next},false);
			onSizeChange(false);
		});
		slider.addEventListener('change',()=>{
			onSizeChange();
			save();
		});
		value.addEventListener('input',()=>{
			const next=integer(value.value,...valueBounds(size));
			if (next===null || next===size.value) return;
			size={...size,value:next};
			syncHistoryControls();
			onSizeChange(false);
		});
		value.addEventListener('change',()=>{
			setSize({...size,value:integer(value.value,...valueBounds(size))??size.value});
		});
		$('size-history-add').onclick=()=>{
			if (history.some(item=>sameSize(item,size))) {
				message.textContent='同じサイズ設定が登録済みです。';
				return;
			}
			if (history.length>=historyLimit) {
				message.textContent='20件に達しました。履歴を1件削除してください。';
				return;
			}
			history.unshift({...size});
			showHistory();
			save();
			message.textContent='履歴に追加しました。';
		};
		for (const id of Object.keys(fields)) {
			// Save thumbnail settings after the new previews are ready.
			if (id!=='source-color-profile' && id!=='profile-conversion' && id!=='preview-quality') $(id).addEventListener('change',save);
		}
		syncSizeControls();
		showHistory();
		return {get size(){return size;},restoreSize:next=>setSize(next,false),valueBounds,save,syncHistoryControls};
	}

	return {create,dateFontBounds,parseDateFontSize,dateReferenceSide};
})();
