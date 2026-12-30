'use strict';

const TileMaterialCleanup=(()=>{
	const chunkBytes=1024*1024;

	async function sameFile(left,right,signal) {
		if (left===right) return true;
		for (let offset=0;offset<left.size;offset+=chunkBytes) {
			signal.throwIfAborted();
			const end=Math.min(offset+chunkBytes,left.size);
			const [a,b]=await Promise.all([
				left.slice(offset,end).arrayBuffer(),
				right.slice(offset,end).arrayBuffer()
			]);
			signal.throwIfAborted();
			const first=new Uint8Array(a), second=new Uint8Array(b);
			if (first.length!==end-offset || second.length!==first.length) throw new Error('Incomplete file read');
			for (let i=0;i<first.length;i++) if (first[i]!==second[i]) return false;
		}
		return true;
	}

	async function findDuplicates(assets,signal) {
		const bySize=new Map();
		for (const asset of assets) {
			const size=asset.file.size;
			if (!Number.isSafeInteger(size) || size<=0) continue;
			if (!bySize.has(size)) bySize.set(size,[]);
			const groups=bySize.get(size);
			let match;
			for (const group of groups) {
				if (await sameFile(asset.file,group[0].file,signal)) {
					match=group;
					break;
				}
			}
			if (match) match.push(asset);
			else groups.push([asset]);
		}
		return [...bySize.values()].flat().filter(group=>group.length>1);
	}

	function create({$,assets,photos,isBusy,onModeChange,onDelete,rebuildList}) {
		const trigger=$('material-cleanup-menu'), menu=$('material-cleanup-choices');
		const panel=$('material-cleanup-panel'), cancel=$('material-cleanup-cancel');
		const apply=$('material-cleanup-apply'), notice=$('material-cleanup-notice');
		const selected=new Set(), candidates=new Map();
		let mode=null, scanner=null;

		function showMenu(open) {
			menu.hidden=!open;
			trigger.setAttribute('aria-expanded',String(open));
			if (open) $('material-cleanup-manual').focus();
		}
		function updateSummary() {
			const placed=photos.filter(photo=>selected.has(photo.assetId)).length;
			$('material-cleanup-count').textContent=selected.size+'枚を選択'+(placed?'（配置中 '+placed+'枚）':'');
			apply.disabled=!selected.size || !!scanner;
			apply.textContent=selected.size?selected.size+'枚を削除':'削除する';
		}
		function syncControls() {
			trigger.disabled=isBusy() || !assets.length;
			if (trigger.disabled) showMenu(false);
			panel.hidden=!mode;
			$('material-cleanup-status').hidden=!mode;
			cancel.disabled=false;
			updateSummary();
		}
		function updateRow(asset,card) {
			const [placed,name,,control]=card.children;
			const [check,label]=control.children;
			const candidate=candidates.get(asset.id);
			card.hidden=mode==='duplicates' && !candidate;
			placed.disabled=!!mode || isBusy();
			name.disabled=mode?mode==='duplicates' && (!candidate || candidate.keep):isBusy();
			control.hidden=!mode;
			check.disabled=!mode || name.disabled;
			check.checked=selected.has(asset.id);
			if (mode) name.setAttribute('aria-pressed',String(check.checked));
			else name.removeAttribute('aria-pressed');
			label.textContent=candidate?.label ?? '';
			label.hidden=!candidate;
			card.classList.toggle('delete-selected',check.checked);
		}
		function setChecked(items,checked) {
			if (!mode || scanner) return;
			for (const [asset,card] of items) {
				if (card.hidden || candidates.get(asset.id)?.keep) continue;
				if (checked) selected.add(asset.id);
				else selected.delete(asset.id);
				updateRow(asset,card);
			}
			updateSummary();
		}
		function toggle(asset,card) {
			setChecked([[asset,card]],!selected.has(asset.id));
		}
		function finish() {
			scanner?.abort();
			scanner=null;
			mode=null;
			selected.clear();
			candidates.clear();
			notice.textContent='';
			onModeChange(false);
			rebuildList();
			syncControls();
			(assets.length?trigger:$('add')).focus({preventScroll:true});
		}
		async function start(nextMode) {
			if (isBusy() || mode || !assets.length) return;
			mode=nextMode;
			onModeChange(true);
			$('material-cleanup-heading').textContent=mode==='manual'?'選択してクリア':'重複する写真をクリア';
			rebuildList();
			syncControls();
			cancel.focus();
			if (mode==='manual') return;

			const controller=new AbortController();
			scanner=controller;
			notice.textContent='重複を確認中…';
			try {
				const groups=await findDuplicates(assets.slice(),controller.signal);
				if (controller!==scanner) return;
				const placed=new Set(photos.map(photo=>photo.assetId));
				for (const [index,group] of groups.entries()) {
					const keeper=group.find(asset=>placed.has(asset.id)) ?? group[0];
					for (const asset of group) {
						const keep=asset===keeper, included=placed.has(asset.id);
						const detail=keep?'残す':included?'配置中':'削除候補';
						candidates.set(asset.id,{keep,label:`重複 ${index+1} · ${detail}`});
						if (!keep && !included) selected.add(asset.id);
					}
				}
				notice.textContent=groups.length?'':'重複する写真はありません。';
			} catch {
				if (controller===scanner) notice.textContent='ファイルを読み取れず、重複を確認できませんでした。';
			} finally {
				if (controller===scanner) {
					scanner=null;
					rebuildList();
					updateSummary();
				}
			}
		}
		trigger.onclick=()=>{if (!isBusy()) showMenu(menu.hidden);};
		$('material-cleanup-manual').onclick=()=>start('manual');
		$('material-cleanup-duplicates').onclick=()=>start('duplicates');
		cancel.onclick=()=>{if (mode) finish();};
		apply.onclick=()=>{
			if (!mode || scanner || !selected.size) return;
			onDelete(selected);
			finish();
		};
		document.addEventListener('keydown',event=>{
			if (event.key!=='Escape' || (!mode && menu.hidden)) return;
			event.preventDefault();
			event.stopImmediatePropagation();
			if (mode) finish();
			else {showMenu(false);trigger.focus();}
		},true);
		document.addEventListener('click',event=>{
			if (!menu.hidden && !event.target?.closest?.('#material-clear-actions')) showMenu(false);
		});
		showMenu(false);
		syncControls();
		return {syncControls,updateRow,toggle,setChecked,get active(){return !!mode;},get manual(){return mode==='manual';}};
	}
	return {create};
})();
