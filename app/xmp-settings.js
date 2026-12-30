'use strict';

const TileXmpSettings=(()=>{
	const storageKey='photo-tiles.xmp';
	function create($) {
		const {definitions,policies,plus,maxText,normalize,entries,serializePreset,parsePreset}=TileXmp;
		const presetSelect=$('xmp-preset'), nameInput=$('xmp-preset-name'), json=$('xmp-preset-json');
		const notice=$('xmp-notice'), policyHint=$('xmp-policy-hint'), policyCode=$('xmp-policy-code');
		const presets=new Map();
		const controls=new Map();
		let current='';
		function element(tag,properties) {
			return Object.assign(document.createElement(tag),properties);
		}
		for (const [id,label] of definitions) {
			const row=element('div',{className:'xmp-field'});
			const heading=element('label',{className:'xmp-check'});
			const check=element('input',{type:'checkbox'});
			heading.append(check,element('span',{textContent:label}));
			const input=id==='mining'?element('select',{}):
				['terms','description'].includes(id)?element('textarea',{rows:2,maxLength:maxText}):
				element('input',{type:id==='url'?'url':'text',maxLength:maxText});
			input.setAttribute('aria-label',label+'の値');
			if (id==='keywords') input.placeholder='カンマ区切り';
			if (id==='mining') {
				for (const [code,[caption]] of Object.entries(policies)) {
					input.append(element('option',{value:code,textContent:caption,title:code}));
				}
				input.setAttribute('aria-describedby','xmp-policy-hint');
			}
			row.append(heading,input);
			$(id==='mining'?'xmp-policy-field':'xmp-fields').append(row);
			controls.set(id,{check,input});
			check.onchange=()=>{sync();remember();};
			input.oninput=sync;
			input.onchange=()=>{sync();remember();};
		}
		function read() {
			return normalize(Object.fromEntries(Array.from(controls,([id,{check,input}])=>[id,{checked:check.checked,value:input.value}])));
		}
		function apply(fields) {
			for (const [id,{value,checked}] of Object.entries(normalize(fields))) {
				const {input,check}=controls.get(id);
				input.value=value;
				check.checked=checked;
			}
			sync();
		}
		function sync() {
			const fields=read(), count=entries(fields).length, code=fields.mining.value;
			const control=controls.get('mining').input;
			control.title=policyCode.title=plus+code;
			policyHint.textContent=policies[code][1];
			$('xmp-policy-value').textContent=code;
			$('xmp-summary').textContent=$('format').value==='image/jpeg'
				?(count?'XMP '+count+'項目':'XMP なし'):'XMP 対象外（JPEGのみ）';
		}
		function remember() {
			try {
				localStorage.setItem(storageKey,JSON.stringify({current,fields:read(),presets:[...presets]}));
			} catch {
				notice.textContent='設定をブラウザーに保存できませんでした。';
			}
		}
		function renderPresets() {
			presetSelect.replaceChildren(element('option',{value:'',textContent:'プリセットを選択'}),
				...Array.from(presets.keys(),name=>element('option',{value:name,textContent:name})));
			presetSelect.value=current;
			syncButtons();
		}
		function syncButtons(busy=false) {
			$('xmp-update').disabled=busy || !current;
			$('xmp-json-export').disabled=busy || !current;
		}
		function storePreset(name) {
			presets.set(name,read());
			current=name;
			renderPresets();
			notice.textContent='「'+name+'」を保存しました。';
			remember();
		}
		function togglePanel(trigger,panel,otherTrigger,otherPanel) {
			panel.hidden=!panel.hidden;
			trigger.setAttribute('aria-expanded',String(!panel.hidden));
			otherPanel.hidden=true;
			otherTrigger.setAttribute('aria-expanded','false');
			notice.textContent='';
		}
		presetSelect.onchange=()=>{
			current=presetSelect.value;
			if (current) apply(presets.get(current));
			notice.textContent=current?'「'+current+'」を呼び出しました。':'';
			syncButtons();
			remember();
		};
		const save=$('xmp-save'), manage=$('xmp-manage'), savePanel=$('xmp-save-panel'), managePanel=$('xmp-manage-panel');
		save.onclick=()=>togglePanel(save,savePanel,manage,managePanel);
		manage.onclick=()=>togglePanel(manage,managePanel,save,savePanel);
		$('xmp-update').onclick=()=>{if (current) storePreset(current);};
		$('xmp-new').onclick=()=>{
			const name=nameInput.value.trim();
			if (!name || presets.has(name)) {
				notice.textContent=name?'同じ名前のプリセットがあります。':'プリセット名を入力してください。';
				nameInput.focus();
				return;
			}
			storePreset(name);
			nameInput.value='';
		};
		$('xmp-json-export').onclick=()=>{
			if (!current) return;
			json.value=serializePreset({name:current,fields:presets.get(current)});
			json.focus();
			json.select();
			notice.textContent='選択したJSONをコピーできます。';
		};
		$('xmp-json-import').onclick=()=>{
			let preset;
			try {preset=parsePreset(json.value);}
			catch {notice.textContent='プリセットのJSONを読み込めませんでした。';return;}
			let name=preset.name;
			for (let i=2;presets.has(name);i++) {
				const suffix=' ('+i+')';
				name=preset.name.slice(0,60-suffix.length)+suffix;
			}
			presets.set(name,preset.fields);
			renderPresets();
			notice.textContent='「'+name+'」をプリセットに追加しました。';
			remember();
		};
		policyCode.onclick=()=>{
			const value=$('xmp-policy-value');
			value.hidden=!value.hidden;
			policyCode.setAttribute('aria-expanded',String(!value.hidden));
		};
		$('format').addEventListener('change',sync);
		let fields;
		try {
			const saved=JSON.parse(localStorage.getItem(storageKey));
			for (const [name,preset] of saved?.presets ?? []) presets.set(name,normalize(preset));
			current=presets.has(saved?.current)?saved.current:'';
			fields=saved?.fields;
		} catch {presets.clear();}
		renderPresets();
		apply(fields);
		return {read,sync,syncButtons};
	}
	return {create};
})();
