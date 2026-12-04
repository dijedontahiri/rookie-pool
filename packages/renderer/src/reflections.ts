import { roomBounds, type VenueId } from '../../domain/club-room'
import { CubeTexture } from '@babylonjs/core/Materials/Textures/cubeTexture'
import type { Scene } from '@babylonjs/core/scene'
import { TABLES, type Sport } from '../../domain'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'

const maps = {
  club: {
    pool: {
      room: new URL('../assets/pool-gallery.env', import.meta.url).href,
      ball: new URL('../assets/pool-phenolic.env', import.meta.url).href,
    },
    snooker: {
      room: new URL('../assets/snooker-gallery.env', import.meta.url).href,
      ball: new URL('../assets/snooker-phenolic.env', import.meta.url).href,
    },
  },
  foundry: {
    pool: {
      room: new URL('../assets/foundry-pool-gallery.env', import.meta.url).href,
      ball: new URL('../assets/foundry-pool-phenolic.env', import.meta.url).href,
    },
    snooker: {
      room: new URL('../assets/foundry-snooker-gallery.env', import.meta.url).href,
      ball: new URL('../assets/foundry-snooker-phenolic.env', import.meta.url).href,
    },
  },
  arena: {
    pool: {
      room: new URL('../assets/arena-pool-gallery.env', import.meta.url).href,
      ball: new URL('../assets/arena-pool-phenolic.env', import.meta.url).href,
    },
    snooker: {
      room: new URL('../assets/arena-snooker-gallery.env', import.meta.url).href,
      ball: new URL('../assets/arena-snooker-phenolic.env', import.meta.url).href,
    },
  },
}
export function reflections(
  scene: Scene,
  sport: Sport,
  surface: 'room' | 'ball',
  venue: VenueId = 'club',
) {
  const map=CubeTexture.CreateFromPrefilteredData(maps[venue][sport][surface],scene)
  if(surface==='ball'){
    const table=TABLES[sport]
    const gallery=roomBounds(table.width/2,table.length/2,venue)
    // The ball panorama is reprojected to its centre height. The table diffusers
    // dominate the upper reflection, while the cloth fills its lower hemisphere.
    const diffuser=venue==='club'?1.316:venue==='arena'&&sport==='snooker'?1.67:1.48
    map.boundingBoxPosition=new Vector3(0,table.radius,0)
    map.boundingBoxSize=new Vector3(2*gallery.width,2*(diffuser-table.radius),2*gallery.length)
  }
  return map
}
