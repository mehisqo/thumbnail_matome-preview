'use strict';

const TileEditHistory=(()=>{
	function create(limit=50) {
		const undo=[], redo=[];
		let current=null;
		return {
			sync(state) {current=state;},
			clear(state) {
				undo.length=redo.length=0;
				current=state;
			},
			forgetPlacements(ids) {
				const remove=state=>state && {
					...state,
					order:state.order.filter(id=>!ids.has(id)),
					edits:state.edits.filter(edit=>!ids.has(edit.id))
				};
				current=remove(current);
				for (const stack of [undo,redo]) {
					const entries=stack.map(({label,before,after})=>({label,before:remove(before),after:remove(after)}));
					stack.splice(0,stack.length,...entries.filter(({before,after})=>JSON.stringify(before)!==JSON.stringify(after)));
				}
			},
			record(label,state) {
				if (JSON.stringify(current)===JSON.stringify(state)) return;
				undo.push({label,before:current,after:state});
				if (undo.length>limit) undo.shift();
				redo.length=0;
				current=state;
			},
			label(redoing) {return (redoing?redo:undo).at(-1)?.label;},
			step(redoing) {
				const source=redoing?redo:undo, destination=redoing?undo:redo;
				const entry=source.pop();
				if (!entry) return null;
				destination.push(entry);
				current=redoing?entry.after:entry.before;
				return current;
			}
		};
	}
	return {create};
})();
