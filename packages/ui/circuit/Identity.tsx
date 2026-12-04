import { useState, type CSSProperties } from 'react'
import { ChevronRight, Check, Search } from 'lucide-react'
import { countries, countryName } from '../../club/catalog'
import { ClubMark } from '../controls'

export function Flag({ code }: { code: string }) {
  const i = countries.indexOf(code),
    rows = Math.ceil(countries.length / 16)
  return i < 0 ? (
    <span className="nation-flag club-flag" aria-label="Club colours">
      <ClubMark />
    </span>
  ) : (
    <span
      role="img"
      aria-label={countryName(code)}
      className="nation-flag"
      style={
        {
          backgroundSize: `1600% ${rows * 100}%`,
          backgroundPosition: `${((i % 16) * 100) / 15}% ${(Math.floor(i / 16) * 100) / (rows - 1)}%`,
        } as CSSProperties
      }
    />
  )
}
const ordered = ['club', ...countries].sort((a, b) =>
  countryName(a).localeCompare(countryName(b), 'en'),
)
export function CountryPicker({
  value,
  onChange,
  label = 'Representing',
}: {
  value: string
  onChange: (v: string) => void
  label?: string
}) {
  const [show, setShow] = useState(false),
    [search, setSearch] = useState('')
  const aliases: Record<string, string> = {
    us: 'usa america',
    gb: 'uk britain',
    mk: 'macedonia mkd',
    jp: 'japan jpn',
    ch: 'suisse',
    de: 'deutschland',
    nl: 'holland',
  }
  const query = search.toLowerCase().trim()
  const matches = ordered.filter((code) =>
    (countryName(code) + ' ' + code + ' ' + (aliases[code] ?? '')).toLowerCase().includes(query),
  )
  return (
    <div className="country-picker">
      <span className="circuit-small">{label}</span>
      <button
        type="button"
        className="country-current" data-cue-command="countries" data-cue-label={'Representing · '+countryName(value)}
        aria-expanded={show}
        onClick={() => {
          setSearch('')
          setShow(!show)
        }}
      >
        <Flag code={value} />
        {countryName(value)}
        <ChevronRight size={15} />
      </button>
      {show && (
        <div className="country-drawer">
          <label>
            <Search size={15} />
            <input
              autoFocus
              aria-label="Search countries" data-cue-text="country-search" maxLength={40}
              placeholder="Search countries or regions"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault()
                  e.stopPropagation()
                  setShow(false)
                }
              }}
            />
          </label>
          <div className="countries">
            {matches.map((code) => (
              <button
                key={code} data-cue-command={'country-'+code} data-cue-label={countryName(code)}
                type="button"
                aria-pressed={value === code}
                onClick={() => {
                  onChange(code)
                  setShow(false)
                }}
              >
                <Flag code={code} />
                {countryName(code)}
                {value === code && <Check size={15} />}
              </button>
            ))}
            {!matches.length && <p>No matching country.</p>}
          </div>
        </div>
      )}
    </div>
  )
}
