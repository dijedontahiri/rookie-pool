import { editionDigits, wordHeight, wordLetters } from '../../domain/brand-art'

/** The engraved badge and venue fascias share the title artwork in their own material finishes. */
export function drawWorldMark(context:CanvasRenderingContext2D,cx:number,cy:number,width:number,letters:string,edition:string){
  const scale=width/354
  context.save()
  context.translate(cx-width/2,cy-wordHeight*scale/2)
  context.scale(scale,scale)
  context.fillStyle=letters
  for(const [offset,outline] of wordLetters){
    context.save()
    context.translate(offset,0)
    context.fill(new Path2D(outline),'evenodd')
    context.restore()
  }
  context.fillStyle=edition
  context.fill(new Path2D(editionDigits),'evenodd')
  context.restore()
}
