// Sample the actual painter paths: rounded corners, arcs and cubic curves, not their boxes.
export function samplePath(trace, steps=96) {
  const points=[];let at=[0,0];
  const p={
    moveTo(x,y){at=[x,y];points.push(at);},lineTo(x,y){this.moveTo(x,y);},closePath(){},
    arc(x,y,r,a,b,ccw=false){if(!ccw&&b<a)b+=Math.PI*2;if(ccw&&b>a)b-=Math.PI*2;
      const n=Math.max(1,Math.ceil(Math.abs(b-a)*steps/Math.PI));
      for(let i=1;i<=n;i++){const t=a+(b-a)*i/n;this.lineTo(x+r*Math.cos(t),y+r*Math.sin(t));}},
    bezierCurveTo(ax,ay,bx,by,x,y){const s=at;for(let i=1;i<=steps;i++){const t=i/steps,u=1-t;this.lineTo(u*u*u*s[0]+3*u*u*t*ax+3*u*t*t*bx+t*t*t*x,u*u*u*s[1]+3*u*u*t*ay+3*u*t*t*by+t*t*t*y);}},
    roundRect(x,y,w,h,r){const radii=Array.isArray(r)?r:[r,r,r,r], [tl,tr,br,bl]=radii.map(v=>Math.min(v,w/2,h/2));
      this.moveTo(x+tl,y);this.lineTo(x+w-tr,y);this.arc(x+w-tr,y+tr,tr,-Math.PI/2,0);
      this.lineTo(x+w,y+h-br);this.arc(x+w-br,y+h-br,br,0,Math.PI/2);
      this.lineTo(x+bl,y+h);this.arc(x+bl,y+h-bl,bl,Math.PI/2,Math.PI);
      this.lineTo(x,y+tl);this.arc(x+tl,y+tl,tl,Math.PI,Math.PI*1.5);},
  };trace(p);return points;
}
export function inside(points,[x,y]) {
  let yes=false;for(let i=0,j=points.length-1;i<points.length;j=i++){
    const [ax,ay]=points[i],[bx,by]=points[j];
    if((ay>y)!==(by>y)&&x<(bx-ax)*(y-ay)/(by-ay)+ax)yes=!yes;
  }return yes;
}
export function edgeDistance(points,[x,y]) {
  let min=Infinity;
  for(let i=0,j=points.length-1;i<points.length;j=i++){
    const [ax,ay]=points[i],[bx,by]=points[j],dx=bx-ax,dy=by-ay;
    const f=Math.max(0,Math.min(1,((x-ax)*dx+(y-ay)*dy)/(dx*dx+dy*dy||1)));
    min=Math.min(min,Math.hypot(x-ax-f*dx,y-ay-f*dy));
  }return min;
}
export function pillPoints(c,w,h,angle=0,margin=0) {
  const a=angle*Math.PI/180;
  return Array.from({length:180},(_,i)=>{
    const t=i*Math.PI/90,x=Math.sign(Math.cos(t))*(w-h)/2+Math.cos(t)*(h/2+margin),y=Math.sin(t)*(h/2+margin);
    return [c[0]+x*Math.cos(a)-y*Math.sin(a),c[1]+x*Math.sin(a)+y*Math.cos(a)];
  });
}
export const circlePoints=(c,r)=>pillPoints(c,r*2,r*2);
export const rectPoints=(r,radius=0)=>samplePath(p=>p.roundRect(r.x,r.y,r.w,r.h,radius));
export const boundedScreens=[[1000,450],[975,450],[800,450],[800,600],[874,402],[915,412],[667,375],[1180,820]];
export const boundedInsets=[{}, {left:62,right:62,bottom:21}];

// The home-button SE has no landscape safe inset. Inset aspect tests use the other sizes.
export const screenInsets=size=>size[0]===667?[{}]:boundedInsets;
