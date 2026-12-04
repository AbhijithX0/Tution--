import { useState } from 'react'
import type { FormEvent } from 'react'
import { Pencil, Plus, Trash2, X } from 'lucide-react'

const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const
const kinds = ['Class', 'Free slot', 'Day off'] as const
type Day = typeof days[number]
type SlotKind = typeof kinds[number]

export type TimetableSlot = {
  id: string
  day: Day
  kind: SlotKind
  start: string
  end: string
  studentId: string
  confirmed?: boolean
}

export function readTimetable(value: unknown): TimetableSlot[] {
  if (!Array.isArray(value)) return []
  return value.filter((slot): slot is TimetableSlot =>
    slot && typeof slot.id === 'string' && days.includes(slot.day) && kinds.includes(slot.kind) &&
    typeof slot.start === 'string' && typeof slot.end === 'string' && typeof slot.studentId === 'string')
}

export function TimetablePage({ slots, students, onSave, formatTime }: {
  slots: TimetableSlot[]
  students: { id: string; name: string }[]
  onSave: (slots: TimetableSlot[]) => Promise<void>
  formatTime: (time: string) => string
}) {
  const [draft, setDraft] = useState<TimetableSlot | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const edit = (slot: TimetableSlot) => {
    setError('')
    setDraft(slot)
  }
  const add = (day: Day) => edit({
    id: crypto.randomUUID(), day, kind: students.length ? 'Class' : 'Free slot',
    start: '17:00', end: '18:00', studentId: '',
  })
  const persist = async (next: TimetableSlot[]) => {
    setError('')
    setSaving(true)
    try {
      await onSave(next)
      setDraft(null)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not save the timetable. Try again.')
    } finally {
      setSaving(false)
    }
  }
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!draft || saving) return
    const next: TimetableSlot = {
      ...draft,
      confirmed: draft.kind === 'Class' ? draft.confirmed === true : undefined,
      ...(draft.kind === 'Day off' ? { start: '', end: '', studentId: '' } : {}),
    }
    if (next.kind !== 'Day off' && (!next.start || !next.end || next.start >= next.end)) {
      setError('End time must be after start time.')
      return
    }
    if (next.kind === 'Class' && !students.some(student => student.id === next.studentId)) {
      setError('Choose a student for this class.')
      return
    }
    const otherSlots = slots.filter(slot => slot.id !== next.id)
    const conflict = otherSlots.some(slot => slot.day === next.day &&
      (slot.kind === 'Day off' || next.kind === 'Day off' || (next.start < slot.end && next.end > slot.start)))
    if (conflict) {
      setError(`This slot conflicts with an existing entry on ${next.day}.`)
      return
    }
    void persist([...otherSlots, next])
  }
  const studentNames = new Map(students.map(student => [student.id, student.name]))

  return <div className="page-stack timetable-page">
    <header className="page-title-row">
      <div><h1>Timetable</h1><p className="page-description">Plan your recurring weekly classes, free slots, and days off.</p></div>
      <button className="button button-primary" onClick={() => add('Monday')} disabled={saving}><Plus size={16} /> Add slot</button>
    </header>
    {!draft && error && <p className="field-error" role="alert">{error}</p>}
    <section className="panel timetable-panel" aria-label="Weekly timetable">
      <div className="table-scroll"><table>
        <thead><tr><th scope="col">Day</th><th scope="col">Time</th><th scope="col">Student</th><th scope="col">Actions</th></tr></thead>
        {days.map(day => {
          const daySlots = slots.filter(slot => slot.day === day).sort((a, b) => a.start.localeCompare(b.start))
          return <tbody key={day} className="timetable-day">
            {daySlots.length ? daySlots.map(slot => {
              const studentName = slot.studentId ? studentNames.get(slot.studentId) ?? 'Student removed' : ''
              return <tr key={slot.id}>
                <th scope="row">{day}</th>
                <td className="timetable-time">{slot.kind === 'Day off' ? <span className="ledger-status">Off</span> : `${formatTime(slot.start)} – ${formatTime(slot.end)}`}</td>
                <td>
                  {studentName}
                  {slot.kind === 'Class' && <span className={`ledger-status timetable-slot-status ${slot.confirmed === true ? 'ledger-status-paid' : 'ledger-status-soon'}`}>
                    {slot.confirmed === true ? 'Confirmed' : 'Flexible slot'}
                  </span>}
                  {slot.kind === 'Free slot' && <span className="ledger-status timetable-free">Free slot</span>}
                  {slot.kind === 'Day off' && '—'}
                </td>
                <td><div className="row-actions">
                  <button className="icon-button" aria-label={`Edit ${day} slot`} title="Edit slot" onClick={() => edit(slot)} disabled={saving}><Pencil size={15} /></button>
                  <button className="icon-button" aria-label={`Remove ${day} slot`} title="Remove slot" disabled={saving} onClick={() => {
                    if (window.confirm(`Remove this ${day} timetable entry?`)) void persist(slots.filter(entry => entry.id !== slot.id))
                  }}><Trash2 size={15} /></button>
                </div></td>
              </tr>
            }) : <tr><th scope="row">{day}</th><td className="timetable-empty">No slots set</td><td>—</td><td>
              <button className="text-button" onClick={() => add(day)} disabled={saving} aria-label={`Add ${day} slot`}><Plus size={14} /> Add</button>
            </td></tr>}
          </tbody>
        })}
      </table></div>
    </section>
    {draft && <div className="modal-backdrop" onMouseDown={event => {
      if (!saving && event.target === event.currentTarget) setDraft(null)
    }}><section className="modal" role="dialog" aria-modal="true" aria-labelledby="timetable-edit-title"
      onKeyDown={event => { if (!saving && event.key === 'Escape') setDraft(null) }}>
      <div className="modal-heading">
        <h2 id="timetable-edit-title">{slots.some(slot => slot.id === draft.id) ? 'Edit slot' : 'Add slot'}</h2>
        <button className="icon-button" aria-label="Close" disabled={saving} onClick={() => setDraft(null)}><X size={18} /></button>
      </div>
      <form onSubmit={submit}>
        <fieldset className="form-grid timetable-fields" disabled={saving}>
          <label>Day<select autoFocus aria-label="Day" value={draft.day} onChange={event => setDraft({ ...draft, day: event.target.value as Day })}>
            {days.map(day => <option key={day}>{day}</option>)}
          </select></label>
          <label>Slot type<select aria-label="Slot type" value={draft.kind} onChange={event => setDraft({ ...draft, kind: event.target.value as SlotKind })}>
            {kinds.map(kind => <option key={kind}>{kind}</option>)}
          </select></label>
          {draft.kind !== 'Day off' && <>
            <label>Start time<input type="time" required value={draft.start} onChange={event => setDraft({ ...draft, start: event.target.value })} /></label>
            <label>End time<input type="time" required value={draft.end} onChange={event => setDraft({ ...draft, end: event.target.value })} /></label>
            <label className="full-field">Student<select aria-label="Student" required={draft.kind === 'Class'} value={draft.studentId} onChange={event => setDraft({ ...draft, studentId: event.target.value })}>
              <option value="">{draft.kind === 'Class' ? 'Choose a student' : 'Unassigned'}</option>
              {draft.studentId && !studentNames.has(draft.studentId) && <option value={draft.studentId} disabled>Student removed</option>}
              {students.map(student => <option key={student.id} value={student.id}>{student.name}</option>)}
            </select></label>
            {draft.kind === 'Class' && <label className="full-field">Time confirmation
              <select aria-label="Time confirmation" value={draft.confirmed === true ? 'confirmed' : 'flexible'}
                onChange={event => setDraft({ ...draft, confirmed: event.target.value === 'confirmed' })}>
                <option value="confirmed">Confirmed</option>
                <option value="flexible">Flexible slot</option>
              </select>
            </label>}
          </>}
        </fieldset>
        {error && <p className="field-error" role="alert">{error}</p>}
        <div className="modal-footer">
          <button type="button" className="button button-secondary" onClick={() => setDraft(null)} disabled={saving}>Cancel</button>
          <button type="submit" className="button button-primary" disabled={saving}>{saving ? 'Saving…' : 'Save slot'}</button>
        </div>
      </form>
    </section></div>}
  </div>
}
