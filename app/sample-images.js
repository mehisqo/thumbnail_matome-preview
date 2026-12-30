'use strict';

const TileSampleImages=(()=>{
	const sizes=[
		[600,900],[1000,600],[800,600],[600,900],[1000,650],[900,600],
		[650,900],[1000,600],[800,800],[600,900],[1000,600],[900,650],
		[840,680],[700,900],[900,650]
	];
	const illustrations=[tomato,flamingo,lemon];
	const sampleMotifs=new WeakMap();

	function background(ctx,width,height,hue,illustrated) {
		const gradient=ctx.createLinearGradient(0,0,width,height);
		gradient.addColorStop(0,illustrated?`hsl(${hue} 38% 88%)`:`hsl(${hue} 40% 72%)`);
		gradient.addColorStop(1,illustrated?`hsl(${hue+30} 31% 73%)`:`hsl(${hue+30} 38% 36%)`);
		ctx.fillStyle=gradient;
		ctx.fillRect(0,0,width,height);
	}
	function goldBackground(ctx,width,height) {
		const x=width*.5, y=height*.38, radius=Math.hypot(width,height);
		const glow=ctx.createRadialGradient(x,y,0,x,y,radius*.6);
		glow.addColorStop(0,'#fff4ad');
		glow.addColorStop(.34,'#d99a24');
		glow.addColorStop(.72,'#965009');
		glow.addColorStop(1,'#43240d');
		ctx.fillStyle=glow;
		ctx.fillRect(0,0,width,height);
		ctx.fillStyle='#ffe69447';
		for (let ray=0;ray<16;ray++) {
			const angle=ray*Math.PI/8;
			ctx.beginPath();
			ctx.moveTo(x,y);
			ctx.lineTo(x+Math.cos(angle-.08)*radius,y+Math.sin(angle-.08)*radius);
			ctx.lineTo(x+Math.cos(angle+.08)*radius,y+Math.sin(angle+.08)*radius);
			ctx.fill();
		}
		const unit=Math.min(width,height);
		ctx.fillStyle='#fff6cb';
		for (const [left,top,size] of [[.17,.21,.033],[.29,.14,.016],[.79,.16,.037],[.87,.32,.018],[.16,.63,.025],[.82,.68,.027]]) {
			const cx=width*left, cy=height*top, r=unit*size, inset=r*.22;
			ctx.beginPath();
			ctx.moveTo(cx,cy-r);
			ctx.lineTo(cx+inset,cy-inset);
			ctx.lineTo(cx+r,cy);
			ctx.lineTo(cx+inset,cy+inset);
			ctx.lineTo(cx,cy+r);
			ctx.lineTo(cx-inset,cy+inset);
			ctx.lineTo(cx-r,cy);
			ctx.lineTo(cx-inset,cy-inset);
			ctx.fill();
		}
	}
	function mountain(ctx,width,height) {
		ctx.fillStyle='#ffffff22';
		ctx.beginPath();ctx.arc(width*.75,height*.2,width*.22,0,Math.PI*2);ctx.fill();
		ctx.fillStyle='#17344d55';
		ctx.beginPath();ctx.moveTo(0,height);ctx.lineTo(width*.4,height*.35);ctx.lineTo(width,height);ctx.fill();
	}
	function fill(ctx,path,color) {
		ctx.fillStyle=color;
		ctx.fill(new Path2D(path));
	}
	function stroke(ctx,path,color,width) {
		ctx.strokeStyle=color;
		ctx.lineWidth=width;
		ctx.lineCap='round';
		ctx.lineJoin='round';
		ctx.stroke(new Path2D(path));
	}
	function oval(ctx,x,y,rx,ry,color) {
		ctx.beginPath();
		ctx.ellipse(x,y,rx,ry,0,0,Math.PI*2);
		ctx.fillStyle=color;
		ctx.fill();
	}
	function tomato(ctx,color) {
		oval(ctx,209,252,103,12,color('#a84d4d29'));
		fill(ctx,'M210 111 C166 79 116 106 109 156 C100 216 151 244 209 245 C269 244 320 216 311 155 C305 106 251 83 210 111Z',color('#d84b42'));
		fill(ctx,'M294 126 C321 157 316 194 297 215 C277 238 244 246 209 245 C165 245 127 225 114 195 C146 226 198 231 239 218 C280 205 300 169 294 126Z',color('#b9323a'));
		stroke(ctx,'M139 156 Q148 133 173 128',color('#f88a74'),8);
		stroke(ctx,'M207 108 Q203 82 216 66',color('#32634c'),10);
		fill(ctx,'M210 103 L161 97 L186 117 L167 130 L201 124 L214 142 L223 123 L258 126 L239 112 L258 92Z',color('#397956'));
	}
	function flamingo(ctx,color) {
		oval(ctx,213,271,83,9,color('#59658030'));
		stroke(ctx,'M191 183 L169 227 L207 219',color('#a84663'),6);
		stroke(ctx,'M213 182 L234 262 L251 262',color('#b6506b'),7);
		stroke(ctx,'M237 157 C283 176 294 145 277 117 C262 94 258 68 280 58 C294 52 309 61 312 77',color('#db5979'),23);
		fill(ctx,'M111 150 L128 151 C162 122 207 127 237 145 C257 157 258 175 236 190 C200 211 133 188 98 158Z',color('#e66b8a'));
		fill(ctx,'M133 151 C164 129 209 133 235 153 C222 178 174 183 133 151Z',color('#f6a0ab'));
		oval(ctx,295,63,24,20,color('#eb7894'));
		fill(ctx,'M307 65 Q327 62 337 77 Q341 88 331 102 L317 87 L306 80Z',color('#f7d6ca'));
		fill(ctx,'M331 73 Q348 84 331 102 L322 91Z',color('#263345'));
		oval(ctx,302,61,3,3,color('#263345'));
	}
	function lemon(ctx,color) {
		oval(ctx,209,248,105,11,color('#536b2d29'));
		fill(ctx,'M107 195 C102 189 110 181 111 174 C111 129 147 105 194 102 C230 99 255 113 272 116 C285 115 287 119 288 129 C288 133 294 139 297 146 C319 196 275 232 226 241 C181 249 140 225 123 209 C116 204 111 202 107 195Z',color('#efbe33'));
		fill(ctx,'M117 188 C148 216 192 233 235 225 C271 218 292 197 299 173 C302 212 267 235 226 241 C181 249 140 225 123 209 C115 203 108 202 107 195 Q105 191 117 188Z',color('#db9e26'));
		stroke(ctx,'M140 160 Q159 130 194 128',color('#ffe78b'),8);
		stroke(ctx,'M255 119 Q267 103 286 91',color('#42734e'),6);
		fill(ctx,'M270 102 C271 70 295 56 324 58 C320 87 302 104 270 102Z',color('#3d8056'));
		fill(ctx,'M266 106 C244 105 230 87 230 67 C253 70 268 82 266 106Z',color('#6ca269'));
		stroke(ctx,'M276 97 Q293 76 312 66',color('#b4d196'),2.5);
	}
	const goldColors={
		'#a84d4d29':'#68310066','#59658030':'#68310066','#536b2d29':'#68310066',
		'#b9323a':'#a85904','#db9e26':'#a85904','#a84663':'#7a4209','#b6506b':'#8c4a09',
		'#db5979':'#a45e08','#32634c':'#704008','#42734e':'#704008',
		'#397956':'#af710b','#3d8056':'#9d5b08','#6ca269':'#ffd05e',
		'#f88a74':'#fff7cf','#ffe78b':'#fff7cf','#b4d196':'#fff0a0',
		'#f6a0ab':'#ffdc6d','#eb7894':'#ffce53','#f7d6ca':'#fff2b6','#263345':'#51300e'
	};
	function goldPalette(ctx) {
		const metal=ctx.createLinearGradient(130,110,250,235);
		metal.addColorStop(0,'#d18710');
		metal.addColorStop(.27,'#fff4b0');
		metal.addColorStop(.44,'#ffdb59');
		metal.addColorStop(.51,'#fff1a0');
		metal.addColorStop(.75,'#df9310');
		metal.addColorStop(1,'#ffca3f');
		const bodyColors=['#d84b42','#e66b8a','#efbe33'];
		return color=>bodyColors.includes(color)?metal:(goldColors[color] ?? color);
	}
	function illustrate(ctx,width,height,draw,gold) {
		const scale=Math.min(width/420,height*.78/305);
		ctx.save();
		ctx.translate((width-420*scale)/2,(height*.78-305*scale)/2);
		ctx.scale(scale,scale);
		draw(ctx,gold?goldPalette(ctx):color=>color);
		ctx.restore();
	}
	function arrangeMotifs(previous) {
		const landmarks=illustrations.filter(()=>Math.random()<2/3);
		const motifs=landmarks.concat(Array(sizes.length-landmarks.length).fill(null));
		for (let index=0;index<motifs.length-1;index++) {
			const other=index+Math.floor(Math.random()*(motifs.length-index));
			[motifs[index],motifs[other]]=[motifs[other],motifs[index]];
		}
		if (previous && motifs[0]===previous) {
			const other=1+Math.floor(Math.random()*(motifs.length-1));
			[motifs[0],motifs[other]]=[motifs[other],motifs[0]];
		}
		return motifs;
	}
	async function makeFiles(signal,previousFile) {
		const files=[];
		const motifs=arrangeMotifs(sampleMotifs.get(previousFile));
		for (const [index,[width,height]] of sizes.entries()) {
			if (signal.aborted) break;
			const draw=motifs[index];
			const canvas=document.createElement('canvas');
			canvas.width=width;
			canvas.height=height;
			const ctx=canvas.getContext('2d');
			const roll=draw?Math.random():1;
			const gold=roll<.01;
			if (gold) goldBackground(ctx,width,height);
			else {
				const hue=draw?Math.floor((roll-.01)/.99*360):(index*37+190)%360;
				background(ctx,width,height,hue,!!draw);
			}
			if (draw) illustrate(ctx,width,height,draw,gold);
			else mountain(ctx,width,height);
			ctx.fillStyle=draw && !gold?'#263345':'white';
			const size=Math.min(width,height);
			ctx.font=`bold ${size*.14}px sans-serif`;
			ctx.fillText(String(index+1).padStart(2,'0'),width*.1,height*.85);
			ctx.font=`${size*.04}px sans-serif`;
			ctx.fillText(`${width} × ${height}`,width*.1,height*.93);
			const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.8));
			canvas.width=0;
			if (signal.aborted) break;
			if (!blob) throw new Error('画像の変換に失敗しました。');
			const file=new File([blob],`サンプル_${index+1}.jpg`,{type:'image/jpeg'});
			if (draw) sampleMotifs.set(file,draw);
			files.push(file);
		}
		return files;
	}
	return {makeFiles};
})();
