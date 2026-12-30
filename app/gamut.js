'use strict';

const TileGamut=(()=>{
	const steps=32, side=steps+1;
	const decode=value=>value<=.04045?value/12.92:((value+.055)/1.055)**2.4;
	const encode=value=>{
		const linear=Math.min(1,Math.max(0,value));
		return 255*(linear<=.0031308?12.92*linear:1.055*linear**(1/2.4)-.055);
	};
	function linearSrgbToOklab(r,g,b) {
		const l=Math.cbrt(.4122214708*r+.5363325363*g+.0514459929*b);
		const m=Math.cbrt(.2119034982*r+.6806995451*g+.1073969566*b);
		const s=Math.cbrt(.0883024619*r+.2817188376*g+.6299787005*b);
		return [.2104542553*l+.7936177850*m-.0040720468*s,
			1.9779984951*l-2.4285922050*m+.4505937099*s,
			.0259040371*l+.7827717662*m-.8086757660*s];
	}
	function oklabToLinearSrgb(lightness,a,b) {
		const l=(lightness+.3963377774*a+.2158037573*b)**3;
		const m=(lightness-.1055613458*a-.0638541728*b)**3;
		const s=(lightness-.0894841775*a-1.2914855480*b)**3;
		return [4.0767416621*l-3.3077115913*m+.2309699292*s,
			-1.2684380046*l+2.6097574011*m-.3413193965*s,
			-.0041960863*l-.7034186147*m+1.7076147010*s];
	}
	function convert(r,g,b) {
		// Display P3 and sRGB use the same transfer curve and D65 white.
		const srgb=[1.22494*r-.22494*g, -.042057*r+1.042057*g, -.019638*r-.078636*g+1.098274*b];
		const [lightness,a,blueYellow]=linearSrgbToOklab(...srgb);
		const chroma=Math.hypot(a,blueYellow);
		if (chroma<.00001) return srgb.map(encode);
		const hueA=a/chroma, hueB=blueYellow/chroma;
		let low=0,high=.5;
		for (let i=0;i<14;i++) {
			const mid=(low+high)/2;
			const [red,green,blue]=oklabToLinearSrgb(lightness,mid*hueA,mid*hueB);
			if (red>=0 && red<=1 && green>=0 && green<=1 && blue>=0 && blue<=1) low=mid;
			else high=mid;
		}
		// Start below the sRGB boundary so different saturated colors retain different values.
		const knee=.85*low, room=low-knee;
		if (chroma<=knee) return srgb.map(encode);
		const excess=chroma-knee;
		const compressed=knee+room*excess/(room+excess);
		return oklabToLinearSrgb(lightness,compressed*hueA,compressed*hueB).map(encode);
	}
	let table;
	function colorTable() {
		if (table) return table;
		table=new Float32Array(side**3*3);
		const levels=Array.from({length:side},(_,i)=>decode(i/steps));
		let i=0;
		for (const r of levels) for (const g of levels) for (const b of levels) {
			table.set(convert(r,g,b),i);
			i+=3;
		}
		return table;
	}
	const coordinates=Array.from({length:256},(_,i)=>{
		const value=i*steps/255, lower=Math.min(steps-1,Math.floor(value));
		return {lower, mix:value-lower};
	});
	function mix(a,b,t) {return a+(b-a)*t;}
	function mapPixels(pixels) {
		const values=colorTable(), row=side*3, slice=side*row;
		for (let i=0;i<pixels.length;i+=4) {
			const r=coordinates[pixels[i]],g=coordinates[pixels[i+1]],b=coordinates[pixels[i+2]];
			const offset=r.lower*slice+g.lower*row+b.lower*3;
			for (let channel=0;channel<3;channel++) {
				const n=offset+channel;
				const near=mix(mix(values[n],values[n+3],b.mix),mix(values[n+row],values[n+row+3],b.mix),g.mix);
				const far=mix(mix(values[n+slice],values[n+slice+3],b.mix),mix(values[n+slice+row],values[n+slice+row+3],b.mix),g.mix);
				pixels[i+channel]=mix(near,far,r.mix);
			}
		}
	}
	return {mapPixels};
})();

if (typeof module!=='undefined') module.exports=TileGamut;
