'use strict';

const TileXmp=(()=>{
	const plus='http://ns.useplus.org/ldf/vocab/';
	const policies={
		'DMI-PROHIBITED-GENAIMLTRAINING':['生成AIの学習を禁止','生成型モデルの学習への使用を禁止します。'],
		'DMI-PROHIBITED-AIMLTRAINING':['AI・機械学習の訓練を禁止','生成AIに加え、画像分類などのモデルの学習も対象です。'],
		'DMI-PROHIBITED-EXCEPTSEARCHENGINEINDEXING':['検索のインデックス登録のみ許可','一般向け検索への登録を除くデータマイニングを禁止します。'],
		'DMI-PROHIBITED':['データマイニングを禁止','データマイニング全般を禁止する方針を記録します。'],
		'DMI-ALLOWED':['データマイニングを許可','データマイニングを許可する方針を明示します。']
	};
	const definitions=[
		['creator','作成者','dc:creator','seq'],
		['rights','著作権表記','dc:rights','alt'],
		['credit','クレジット表記','photoshop:Credit','text'],
		['terms','利用条件','xmpRights:UsageTerms','alt'],
		['url','権利情報URL','xmpRights:WebStatement','text'],
		['title','タイトル','dc:title','alt'],
		['description','説明','dc:description','alt'],
		['keywords','キーワード','dc:subject','bag'],
		['mining','データマイニング（PLUS）','plus:DataMining','policy']
	];
	const defaultPolicy=Object.keys(policies)[0], maxText=1000;
	function normalize(fields) {
		return Object.fromEntries(definitions.map(([id])=>{
			const {checked,value}=fields?.[id] ?? {};
			if (id==='mining') {
				const valid=typeof value==='string' && Object.hasOwn(policies,value);
				return [id,{checked:valid && checked===true,value:valid?value:defaultPolicy}];
			}
			return [id,{checked:checked===true,value:typeof value==='string'?value.slice(0,maxText):''}];
		}));
	}
	function entries(fields) {
		return definitions.flatMap(([id,,tag,type])=>{
			const field=fields[id];
			const value=field?.checked && field.value?.trim();
			if (!value) return [];
			if (type==='policy') return Object.hasOwn(policies,value)?[[tag,plus+value,'text']]:[];
			if (type==='bag' && !value.split(',').some(word=>word.trim())) return [];
			return [[tag,value,type]];
		});
	}
	const xmlEscapes={'&':'&amp;','<':'&lt;','>':'&gt;'};
	function escape(value) {
		return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g,'').replace(/[&<>]/g,c=>xmlEscapes[c]);
	}
	function property([tag,value,type]) {
		let content=escape(value);
		if (type==='seq') content='<rdf:Seq><rdf:li>'+content+'</rdf:li></rdf:Seq>';
		if (type==='alt') content='<rdf:Alt><rdf:li xml:lang="x-default">'+content+'</rdf:li></rdf:Alt>';
		if (type==='bag') {
			const words=value.split(',').map(word=>word.trim()).filter(Boolean);
			content='<rdf:Bag>'+words.map(word=>'<rdf:li>'+escape(word)+'</rdf:li>').join('')+'</rdf:Bag>';
		}
		return '<'+tag+'>'+content+'</'+tag+'>';
	}
	async function embedJpeg(blob,fields) {
		if (!fields.length) return blob;
		const head=new Uint8Array(await blob.slice(0,6).arrayBuffer());
		if (head[0]!==255 || head[1]!==216) throw new Error('JPEGにXMPを書き込めませんでした。');
		let offset=2;
		if (head[2]===255 && head[3]===224 && head.length===6) {
			const length=head[4]*256+head[5];
			if (length<2 || 4+length>blob.size) throw new Error('JPEGのヘッダーを読み取れませんでした。');
			offset=4+length;
		}
		const content='<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'+
			'<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/" '+
			'xmlns:xmpRights="http://ns.adobe.com/xap/1.0/rights/" xmlns:plus="http://ns.useplus.org/ldf/xmp/1.0/">'+
			fields.map(property).join('')+'</rdf:Description></rdf:RDF></x:xmpmeta>';
		const payload=new TextEncoder().encode('http://ns.adobe.com/xap/1.0/\0'+
			'<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>\n'+content+'\n<?xpacket end="w"?>');
		const length=payload.length+2;
		if (length>65535) throw new Error('XMPのデータが大きすぎます。');
		return new Blob([blob.slice(0,offset),Uint8Array.of(255,225,length>>8,length&255),payload,blob.slice(offset)],{type:'image/jpeg'});
	}
	const format='photo-tiles-xmp';
	function serializePreset({name,fields}) {
		return JSON.stringify({format,version:1,name,fields:normalize(fields)},null,2);
	}
	function parsePreset(text) {
		const data=JSON.parse(text);
		const name=typeof data?.name==='string'?data.name.trim():'';
		if (data?.format!==format || data.version!==1 || !name || name.length>60 ||
			!definitions.every(([id])=>{
				const field=data.fields?.[id];
				return typeof field?.checked==='boolean' && typeof field.value==='string' &&
					field.value.length<=maxText && (id!=='mining' || Object.hasOwn(policies,field.value));
			})) throw new Error('プリセットの形式が正しくありません。');
		return {name,fields:normalize(data.fields)};
	}
	return {definitions,policies,plus,maxText,normalize,entries,embedJpeg,serializePreset,parsePreset};
})();
