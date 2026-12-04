import type { Cup } from '../../club/catalog'
import { SilentFilm } from '../SilentFilm'

export function TrophyFilm({ cup, moving = true, kind = '' }: { cup: Cup; moving?: boolean; kind?: string }) {
  return <span className={'tour-photo trophy-film ' + kind} style={{backgroundImage:'url("/circuit/' + cup.id + '.webp")'}}>
    <SilentFilm src={'/circuit/' + cup.id + '-reveal.mp4'} active={moving}/>
  </span>
}
