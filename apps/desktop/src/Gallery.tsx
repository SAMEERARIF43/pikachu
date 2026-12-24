import { useState } from 'react'
import { Check, CirclePlus, Flower2, Glasses, Pencil, RotateCcw, Trash2 } from 'lucide-react'
import { colors, pack, pebble, PetView } from './Pet'
import type { ImagePet, Pet } from './pack'
import type { Preferences } from './desktop'
import { importImage, saveLibrary } from './importPet'

type Props = {
  prefs: Preferences
  patch: (p: Partial<Preferences>) => void
  library: ImagePet[]
  update: (pets: ImagePet[]) => void
  selected: Pet
  settings: boolean
}

function ImportForm({ add, cancel }: { add: (pet: ImagePet) => void; cancel: () => void }) {
  const [file, choose] = useState<File>()
  const [name, rename] = useState('')
  const [accent, recolor] = useState(colors.Mint)
  const [error, report] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <form
      className="import"
      onSubmit={async (e) => {
        e.preventDefault()
        const form = e.currentTarget
        if (!file || !name.trim() || busy) return
        setBusy(true)
        try {
          const src = await importImage(file)
          // Leaving Settings, changing pets or deleting a pet dismisses this import.
          if (!form.isConnected) return
          add({ id: 'custom:' + crypto.randomUUID(), src, name: name.trim(), accent })
        } catch (e) {
          report(e instanceof Error ? e.message : 'Could not import the image.')
        } finally {
          setBusy(false)
        }
      }}
    >
      <label>
        Pet image
        <input
          autoFocus
          type="file"
          accept="image/png,image/webp,image/svg+xml"
          required
          aria-describedby="formats"
          disabled={busy}
          onChange={(e) => {
            choose(e.target.files?.[0])
            report('')
          }}
        />
      </label>
      <small id="formats">
        PNG, WebP or simple SVG shapes · Up to 2 MB. Saved here as a still image.
      </small>
      <div className="row">
        <label>
          Custom name
          <input required maxLength={24} value={name} onChange={(e) => rename(e.target.value)} />
        </label>
        <label>
          Accent color
          <input type="color" value={accent} onChange={(e) => recolor(e.target.value)} />
        </label>
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="buttons">
        <button className="primary" disabled={busy || !file || !name.trim()}>
          Save pet
        </button>
        <button type="button" disabled={busy} onClick={cancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}

export function Gallery({ prefs, patch, library, update, selected, settings }: Props) {
  const [adding, show] = useState(false)
  const [error, report] = useState('')
  const image = 'src' in selected
  const palette =
    image || Object.values(colors).includes(selected.accent)
      ? colors
      : {
          Original: selected.accent,
          Mint: colors.Mint,
          Sky: colors.Sky,
          Lilac: colors.Lilac,
          Rose: colors.Rose,
        }

  function select(pet: Pet) {
    show(false)
    patch({ petId: pet.id, name: pet.name, color: pet.accent })
  }
  function save(pets: ImagePet[], pet: Pet) {
    try {
      saveLibrary(pets)
    } catch {
      report('Could not save pets on this device. Check available storage.')
      return
    }
    report('')
    update(pets)
    select(pet)
  }
  return (
    <>
      <fieldset>
        <legend>Choose your pet</legend>
        <div className="gallery">
          {[...pack, ...library].map((pet) => {
            const active = selected.id === pet.id
            return (
              <button
                key={pet.id}
                aria-label={'Select ' + pet.name}
                aria-pressed={active}
                onClick={() => {
                  if (!active) select(pet)
                }}
              >
                {!prefs.hidden && !prefs.plain && (
                  <PetView pet={pet} color={active ? prefs.color : pet.accent} pose="neutral" />
                )}
                <span>{pet.name}</span>
                {active && <Check className="tick" />}
              </button>
            )
          })}
        </div>
      </fieldset>
      <div className="custom">
        <label>
          Pet name
          <span className="name-field">
            <input
              maxLength={24}
              placeholder={selected.name}
              value={prefs.name}
              onChange={(e) => patch({ name: e.target.value })}
            />
            <Pencil />
          </span>
        </label>
        <fieldset>
          <legend>{image ? 'Accent' : 'Color'}</legend>
          <div className="swatches">
            {Object.entries(palette).map(([name, value]) => {
              return (
                <button
                  key={name}
                  aria-label={name}
                  title={name}
                  style={{ background: value }}
                  aria-pressed={prefs.color === value}
                  onClick={() => patch({ color: value })}
                >
                  {prefs.color === value && <Check />}
                </button>
              )
            })}
            {image && (
              <input
                aria-label="Custom accent"
                type="color"
                value={prefs.color}
                onChange={(e) => patch({ color: e.target.value })}
              />
            )}
          </div>
        </fieldset>
      </div>
      {!image && (
        <div className="accessories">
          <label className="toggle">
            <input
              type="checkbox"
              checked={prefs.glasses}
              onChange={() => patch({ glasses: !prefs.glasses })}
            />
            <Glasses />
            Glasses
          </label>
          <label className="toggle">
            <input
              type="checkbox"
              checked={prefs.flower}
              onChange={() => patch({ flower: !prefs.flower })}
            />
            <Flower2 />
            Flower
          </label>
        </div>
      )}
      {settings && (
        <>
          <div className="buttons">
            <button aria-expanded={adding} onClick={() => show(!adding)}>
              <CirclePlus />
              Add Custom Pet
            </button>
            {selected.id.startsWith('custom:') && (
              <button
                className="danger"
                onClick={() =>
                  save(
                    library.filter((p) => p.id !== selected.id),
                    pebble,
                  )
                }
              >
                <Trash2 />
                Delete pet
              </button>
            )}
            <button
              onClick={() => {
                select(pebble)
                patch({ glasses: false, flower: false })
              }}
            >
              <RotateCcw />
              Reset pet
            </button>
          </div>
          {adding && (
            <ImportForm add={(pet) => save([...library, pet], pet)} cancel={() => show(false)} />
          )}
          {error && <p role="alert">{error}</p>}
        </>
      )}
    </>
  )
}
