import { TABLES,type Ball,type Sport } from '../../domain/index.ts';

type Contact={length:number;nx:number;ny:number;kind:'ball'|'cushion'|'pocket';ball?:Ball};

/** First swept-ball contact against physical balls, cushion faces, rounded endpoints and drop chords. */
export function contactFor(sport:Sport,balls:readonly Ball[],cue:Ball,dx:number,dy:number):Contact {
  const table=TABLES[sport],r=table.radius;
  let hit:Contact={length:Infinity,nx:0,ny:0,kind:'pocket'};
  function circleHit(x:number,y:number,radius:number,ball?:Ball){
    const rx=x-cue.x,ry=y-cue.y,along=rx*dx+ry*dy,side=rx*dy-ry*dx;
    if(along<=0||side*side>radius*radius)return;
    const t=along-Math.sqrt(Math.max(0,radius*radius-side*side));
    // Legal resting contacts can start a few micrometres inside the numerical tolerance.
    if(t<-.000031||Math.max(0,t)>=hit.length)return;
    hit={length:Math.max(0,t),nx:(x-cue.x-t*dx)/radius,ny:(y-cue.y-t*dy)/radius,kind:ball?'ball':'cushion',ball};
  }
  for(const ball of balls)if(ball.id!==cue.id&&!ball.pocketed)circleHit(ball.x,ball.y,2*r,ball);
  for(const rail of table.cushions){
    const ux=rail.bx-rail.ax,uy=rail.by-rail.ay,length=Math.hypot(ux,uy),nx=-uy/length,ny=ux/length;
    const approach=dx*nx+dy*ny;
    if(approach<-.000001){
      const t=(r-((cue.x-rail.ax)*nx+(cue.y-rail.ay)*ny))/approach;
      const s=((cue.x+t*dx-rail.ax)*ux+(cue.y+t*dy-rail.ay)*uy)/(length*length);
      if(t>=-.000031&&Math.max(0,t)<hit.length&&s>=0&&s<=1)hit={length:Math.max(0,t),nx:-nx,ny:-ny,kind:'cushion'};
    }
    circleHit(rail.ax,rail.ay,r);circleHit(rail.bx,rail.by,r);
  }
  for(const pocket of table.pockets){
    const [x0,y0,x1,y1]=pocket.drop,ex=x1-x0,ey=y1-y0,x=x0-cue.x,y=y0-cue.y,den=dx*ey-dy*ex;
    if(Math.abs(den)<1e-8)continue;
    const t=(x*ey-y*ex)/den,u=(x*dy-y*dx)/den;
    if(t>.0001&&t<hit.length&&u>=0&&u<=1)hit={length:t,nx:0,ny:0,kind:'pocket'};
  }
  return hit;
}
