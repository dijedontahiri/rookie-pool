import { useEffect, useRef, useState } from 'react'
import { bindable, commands, keyGroups, keyLabel, keyName, type CueAction } from './cue-keys'
import { remap, resetBindings, useBindings } from './use-cue-keyboard'
import './keyboard-controls.css'

export function KeyboardControls() {
  const keys = useBindings()
  const [editing, setEditing] = useState<CueAction | null>(null),
    [message, announce] = useState('')
  const last = useRef<HTMLButtonElement | null>(null)
  useEffect(() => {
    if (!editing) return
    const cancel = () => setEditing(null)
    const capture = (event: KeyboardEvent) => {
      if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return
      if (event.key === 'Tab') {
        cancel()
        return
      }
      event.preventDefault()
      event.stopImmediatePropagation()
      if (event.repeat) return
      if (event.key === 'Escape') {
        cancel()
        announce('Binding kept.')
        last.current?.focus()
        return
      }
      const key = keyName(event.key)
      if (!bindable(key)) {
        announce('Choose a letter, a number, an arrow, Space or a punctuation key.')
        return
      }
      const other = (Object.keys(keys) as CueAction[]).find((a) => a !== editing && keys[a] === key)
      remap(editing, key)
      setEditing(null)
      announce(
        commands[editing][0] +
          ' uses ' +
          keyLabel(key) +
          '.' +
          (other ? ' ' + commands[other][0] + ' now uses ' + keyLabel(keys[editing]) + '.' : ''),
      )
      last.current?.focus()
    }
    const blockRelease = (e: KeyboardEvent) => {
      if (keyName(e.key) === 'Space' || e.key === 'Enter') e.preventDefault()
    }
    window.addEventListener('keydown', capture, true)
    // Holding Space to choose it must not subsequently activate a binding button.
    window.addEventListener('keyup', blockRelease, true)
    window.addEventListener('blur', cancel)
    return () => {
      window.removeEventListener('keydown', capture, true)
      window.removeEventListener('keyup', blockRelease, true)
      window.removeEventListener('blur', cancel)
    }
  }, [editing, keys])
  return (
    <div className="cue-key-settings">
      <p>
        Tap {keyLabel(keys.shoot)} for the selected power. Hold it to draw the cue, then release to shoot.
        Hold {keyLabel(keys.sight)} to sight down the shaft. Shift gives fine aim. Escape cancels a draw.
      </p>
      <div className="binding-groups">
        {keyGroups.map((group) => (
          <section key={group.name}>
            <h3>{group.name}</h3>
            {group.actions.map((action) => (
              <button
                type="button"
                key={action}
                aria-label={'Rebind ' + commands[action][0]}
                aria-pressed={editing === action}
                onClick={(e) => {
                  last.current = e.currentTarget
                  setEditing(action)
                  announce('Press a new key. Escape cancels.')
                }}
              >
                <span>{commands[action][0]}</span>
                <kbd>{editing === action ? 'Press key…' : keyLabel(keys[action])}</kbd>
              </button>
            ))}
          </section>
        ))}
      </div>
      <div className="binding-footer">
        <button
          type="button"
          onClick={() => {
            setEditing(null)
            resetBindings()
            announce('Default keys restored.')
          }}
        >
          Restore default keys
        </button>
        <span role="status">{message}</span>
      </div>
    </div>
  )
}
