import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Activity, ArrowLeft, ArrowRight, BookOpen, CalendarDays, Check,
  ChevronDown, ChevronLeft, ChevronRight, CircleDollarSign, Clipboard, Clock3, Copy,
  Download, FileText, GraduationCap, LayoutDashboard, ListChecks, Menu, Moon, MoreHorizontal,
  Plus, Search, Settings, Sun, Users, Wallet, X, Trash2, Pencil, Upload, CalendarPlus, LogOut, LockKeyhole,
} from 'lucide-react'
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer,
  Tooltip, XAxis, YAxis,
} from 'recharts'
import type { Session, User } from '@supabase/supabase-js'
import { AuthScreen } from './Auth'
import { parseBulkTimeRanges } from './bulkTime'
import { isSupabaseConfigured, supabase } from './supabase'
import { readTimetable, TimetablePage } from './Timetable'
import type { TimetableSlot } from './Timetable'
import './App.css'

type Student = {
  id: string
  standaloneWaived?: number
  name: string
  grade: string
  curriculum: string
  subjects: string
  rate: number
  parent: string
  phone: string
  joined: string
  status: 'Active' | 'Inactive'
  notes: string
  color: string
}
type ClassStatus = 'Completed' | 'Scheduled' | 'Cancelled'
type ClassRecord = {
  id: string
  studentId: string
  date: string
  start: string
  end: string
  minutes: number
  subject: string
  topics: string
  homework: string
  remarks: string
  rate: number
  status: ClassStatus
  createdAt: string
}
type Payment = {
  id: string
  studentId: string
  date: string
  amount: number
  method: string
  reference: string
  notes: string
  waivedAmount?: number
}
type AppData = {
  students: Student[]
  classes: ClassRecord[]
  payments: Payment[]
  settings: { teacherName: string; dark: boolean }
}
type Page = 'Dashboard' | 'Students' | 'Log Class' | 'Class History' | 'Calendar' | 'Timetable' | 'Payments' | 'Earnings & Reports' | 'Settings'
type Settlement = {
  id: string
  student: Student
  balance: number
  received: number
  dashboardReceived: number
}
type SettlementEntry = { amount: number; waiveRemainder: boolean; date: string; method: string }
type ClassDraft = Omit<ClassRecord, 'id' | 'createdAt'>

const COLORS = ['#7367f0', '#23a6a6', '#f0a343', '#e879a9', '#5574d8', '#8d68bd']
const NAV: { name: Page; icon: typeof LayoutDashboard }[] = [
  { name: 'Dashboard', icon: LayoutDashboard }, { name: 'Students', icon: Users },
  { name: 'Log Class', icon: Plus }, { name: 'Class History', icon: ListChecks },
  { name: 'Calendar', icon: CalendarDays }, { name: 'Timetable', icon: Clock3 }, { name: 'Payments', icon: Wallet },
  { name: 'Earnings & Reports', icon: Activity }, { name: 'Settings', icon: Settings },
]
const EMPTY: AppData = { students: [], classes: [], payments: [], settings: { teacherName: 'Teacher', dark: false } }
const uid = () => crypto.randomUUID()
const localISO = (d = new Date()) => {
  const date = new Date(d.getTime() - d.getTimezoneOffset() * 60000)
  return date.toISOString().slice(0, 10)
}
const roundMoney = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100
const money = (value: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(roundMoney(value))
const displayDate = (value: string, year = true) => {
  if (!value) return '—'
  const d = new Date(`${value}T00:00:00`)
  return Number.isNaN(d.getTime()) ? value : new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', ...(year ? { year: 'numeric' } : {}) }).format(d)
}
function nextMonthlyDueDate(startDate: string): string {
  const date = new Date(`${startDate}T00:00:00Z`)
  if (Number.isNaN(date.getTime())) return ''
  const paymentDay = date.getUTCDate()
  const monthEnd = new Date(date)
  monthEnd.setUTCMonth(date.getUTCMonth() + 2, 0)
  date.setUTCMonth(date.getUTCMonth() + 1, Math.min(paymentDay, monthEnd.getUTCDate()))
  return date.toISOString().slice(0, 10)
}

function dashboardPaymentStatus(balance: number, earned: number, dueDate: string, today: string, soon: string) {
  if (balance < 0) return { tone: 'paid', label: 'Credit' }
  if (balance === 0) return earned > 0 ? { tone: 'paid', label: 'Paid' } : { tone: 'neutral', label: 'No fees' }
  if (dueDate && dueDate < today) return { tone: 'overdue', label: 'Overdue' }
  if (dueDate && dueDate <= soon) return { tone: 'soon', label: 'Due soon' }
  return { tone: 'neutral', label: 'Pending' }
}
const monthYearLabel = (value: string) => {
  if (!value) return ''
  const d = new Date(`${value}T00:00:00`)
  return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric' }).format(d)
}
const timeLabel = (value: string) => {
  if (!value) return ''
  const [h, m] = value.split(':').map(Number)
  const suffix = h >= 12 ? 'PM' : 'AM'
  const hour = h % 12 || 12
  return `${hour}:${String(m).padStart(2, '0')} ${suffix}`
}
const durationLabel = (minutes: number) => {
  const hours = Math.floor(minutes / 60)
  const mins = minutes % 60
  return [hours ? `${hours} ${hours === 1 ? 'hour' : 'hours'}` : '', mins ? `${mins} min` : ''].filter(Boolean).join(' ') || '0 min'
}
const classEarnings = (c: ClassRecord) => c.status === 'Completed' ? roundMoney(c.minutes / 60 * c.rate) : 0
const studentPaymentStatus = (earned: number, received: number, waived = 0) => received > earned ? 'Advance Paid' : earned > 0 && roundMoney(received + waived) >= roundMoney(earned) ? 'Paid' : received > 0 || waived > 0 ? 'Partially Paid' : 'Unpaid'
// The deployed schema requires positive payments. A waiver without new money
// uses the same notes format on the student, independently of any payment.
const waiverNoteTag = /\n?\[\[tutorlog-waived:(\d+(?:\.\d{1,2})?)\]\]\s*$/
const decodeWaiverNotes = (value: string) => {
  const match = value.match(waiverNoteTag)
  return { notes: value.replace(waiverNoteTag, ''), waivedAmount: Number(match?.[1] ?? 0) }
}
const encodeWaiverNotes = (notes: string, waivedAmount = 0) => {
  const cleanNotes = notes.replace(waiverNoteTag, '')
  return waivedAmount > 0 ? `${cleanNotes}${cleanNotes ? '\n' : ''}[[tutorlog-waived:${roundMoney(waivedAmount).toFixed(2)}]]` : cleanNotes
}
const startOfWeek = (date: Date) => {
  const d = new Date(date)
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  d.setHours(0, 0, 0, 0)
  return d
}

function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [authReady, setAuthReady] = useState(false)
  const client = supabase
  useEffect(() => {
    if (!client) return
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession)
      setAuthReady(true)
    })
    void client.auth.getSession().then(({ data, error }) => {
      if (error) console.error('Unable to restore the Supabase session.', error)
      setSession(data.session)
      setAuthReady(true)
    })
    return () => subscription.unsubscribe()
  }, [client])

  if (!isSupabaseConfigured || !client) return <SetupScreen />
  if (!authReady) return <div className="app-loading"><span className="loading-spinner" />Connecting securely…</div>
  if (!session) return <AuthScreen client={client} />
  return <Workspace key={session.user.id} user={session.user} onSignOut={async () => { const { error } = await client.auth.signOut(); if (error) throw error }} />
}

function Workspace({ user, onSignOut }: { user: User; onSignOut: () => Promise<void> }) {
  const [data, setData] = useState<AppData>({ ...EMPTY, settings: { ...EMPTY.settings, teacherName: String(user.user_metadata.name ?? 'Teacher') } })
  const [loadingData, setLoadingData] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [page, setPage] = useState<Page>('Dashboard')
  const [dialog, setDialog] = useState<'student' | 'class' | 'payment' | 'settlement' | 'bulk' | 'class-detail' | null>(null)
  const [editingStudent, setEditingStudent] = useState<string | null>(null)
  const [editingClass, setEditingClass] = useState<string | null>(null)
  const [editingPayment, setEditingPayment] = useState<string | null>(null)
  const [newClassDate, setNewClassDate] = useState(localISO())
  const [settlement, setSettlement] = useState<Settlement | null>(null)
  const [viewingClass, setViewingClass] = useState<string | null>(null)
  const [profileId, setProfileId] = useState<string | null>(null)
  const [toast, setToast] = useState('')
  const [mobileOpen, setMobileOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [dark, setDark] = useState(() => localStorage.getItem('tutorlog.theme') === 'dark')
  const savingRef = useRef(false)
  useEffect(() => { void loadTeacherData(user).then(result => { setData(result); setLoadingData(false) }).catch(error => { console.error('Unable to load account data from Supabase.', error); setLoadError(error instanceof Error ? error.message : 'Unable to load your data.'); setLoadingData(false) }) }, [user])
  useEffect(() => { localStorage.setItem('tutorlog.theme', dark ? 'dark' : 'light') }, [dark])
  useEffect(() => {
    if (!toast) return
    const timeout = window.setTimeout(() => setToast(''), 3000)
    return () => window.clearTimeout(timeout)
  }, [toast])

  const students = data.students
  const classes = data.classes
  const payments = data.payments
  const today = localISO()
  const thisMonth = today.slice(0, 7)
  const completedClasses = classes.filter(c => c.status === 'Completed')
  const totalEarned = roundMoney(completedClasses.reduce((sum, c) => sum + classEarnings(c), 0))
  const totalReceived = roundMoney(payments.reduce((sum, p) => sum + p.amount, 0))
  const standaloneWaived = students.reduce((sum, student) => sum + (student.standaloneWaived ?? 0), 0)
  const totalWaived = roundMoney(payments.reduce((sum, payment) => sum + (payment.waivedAmount ?? 0), standaloneWaived))
  const pendingTotal = roundMoney(totalEarned - totalReceived - totalWaived)
  const activeCount = students.filter(s => s.status === 'Active').length
  const todayEarned = completedClasses.filter(c => c.date === today).reduce((sum, c) => sum + classEarnings(c), 0)
  const monthEarned = completedClasses.filter(c => c.date.startsWith(thisMonth)).reduce((sum, c) => sum + classEarnings(c), 0)
  const hours = completedClasses.reduce((sum, c) => sum + c.minutes, 0) / 60
  const monthHours = completedClasses.filter(c => c.date.startsWith(thisMonth)).reduce((sum, c) => sum + c.minutes, 0) / 60
  const [todayLabel] = useState(() => new Intl.DateTimeFormat('en', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date()))
  const notify = (message: string) => setToast(message)
  const saveTimetable = async (slots: TimetableSlot[]) => {
    if (!supabase) throw new Error('Supabase is not configured.')
    const { error } = await supabase.auth.updateUser({ data: { tutorlog_timetable: slots } })
    if (error) throw error
    notify('Timetable saved.')
  }
  const updateData = async (next: Partial<AppData>): Promise<boolean> => {
    if (savingRef.current) return false
    savingRef.current = true
    const updated = { ...data, ...next }
    setData(updated)
    try {
      await syncTeacherData(user, updated, data)
      return true
    } catch (error) {
      console.error('Unable to save account data to Supabase.', error)
      setData(data)
      setToast(error instanceof Error ? `Could not save changes: ${error.message}` : 'Could not save changes. Please try again.')
      return false
    } finally {
      savingRef.current = false
    }
  }
  const studentById = (id: string) => students.find(s => s.id === id)
  const earnedFor = (id: string) => roundMoney(completedClasses.filter(c => c.studentId === id).reduce((sum, c) => sum + classEarnings(c), 0))
  const receivedFor = (id: string) => roundMoney(payments.filter(p => p.studentId === id).reduce((sum, p) => sum + p.amount, 0))
  const waivedFor = (id: string) => roundMoney(payments.filter(p => p.studentId === id)
    .reduce((sum, payment) => sum + (payment.waivedAmount ?? 0), studentById(id)?.standaloneWaived ?? 0))
  const balanceFor = (id: string) => roundMoney(earnedFor(id) - receivedFor(id) - waivedFor(id))
  const studentClasses = (id: string) => classes.filter(c => c.studentId === id)
  const openStudent = (id?: string) => { setEditingStudent(id ?? null); setDialog('student') }
  const openClass = (id?: string, date = localISO()) => { setEditingClass(id ?? null); setNewClassDate(date); setDialog('class'); setPage('Log Class') }
  const openPayment = (id?: string) => { setEditingPayment(id ?? null); setDialog('payment') }
  const saveStudent = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    const name = String(values.get('name') ?? '').trim()
    const rate = Number(values.get('rate'))
    if (!name || !Number.isFinite(rate) || rate <= 0) { notify('Enter a student name and a valid hourly rate.'); return }
    const old = students.find(s => s.id === editingStudent)
    const student: Student = {
      id: old?.id ?? uid(), name, grade: String(values.get('grade') ?? ''), curriculum: String(values.get('curriculum') ?? ''),
      subjects: String(values.get('subjects') ?? ''), rate, parent: String(values.get('parent') ?? ''),
      phone: String(values.get('phone') ?? ''), joined: String(values.get('joined') || today),
      status: String(values.get('status') ?? 'Active') === 'Inactive' ? 'Inactive' : 'Active',
      notes: String(values.get('notes') ?? ''), color: old?.color ?? COLORS[students.length % COLORS.length],
      standaloneWaived: old?.standaloneWaived ?? 0,
    }
    if (!await updateData({ students: old ? students.map(s => s.id === old.id ? student : s) : [...students, student] })) return
    setDialog(null); notify(old ? 'Student details updated.' : 'Student added successfully.')
  }

  const persistClass = async (draft: ClassDraft) => {
    if (!draft.studentId || !draft.date || !draft.start || !draft.end || draft.minutes <= 0 || !Number.isFinite(draft.rate) || draft.rate <= 0) {
      notify('Complete the required fields and enter a valid duration.'); return false
    }
    const isDuplicate = classes.some(c => c.id !== editingClass && c.studentId === draft.studentId && c.date === draft.date && c.start === draft.start && c.status !== 'Cancelled')
    if (isDuplicate) { notify('A class for this student already exists at that time.'); return false }
    const overlapping = classes.some(c => c.id !== editingClass && c.date === draft.date && c.status !== 'Cancelled' && c.start < draft.end && c.end > draft.start)
    if (draft.end <= draft.start) { notify('End time must be after start time.'); return false }
    if (overlapping && !window.confirm('This time overlaps another class. Save anyway?')) return false
    const old = classes.find(c => c.id === editingClass)
    const record: ClassRecord = { ...draft, id: old?.id ?? uid(), createdAt: old?.createdAt ?? new Date().toISOString() }
    if (!await updateData({ classes: old ? classes.map(c => c.id === old.id ? record : c) : [...classes, record] })) return false
    setDialog(null); setEditingClass(null); notify(old ? 'Class updated.' : 'Class recorded.')
    return true
  }

  const saveClass = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    const studentId = String(values.get('studentId'))
    const student = studentById(studentId)
    if (!student) { notify('Choose a student first.'); return }
    const rate = Number(values.get('rate'))
    const minutes = Number(values.get('minutes'))
    await persistClass({
      studentId, date: String(values.get('date')), start: String(values.get('start')), end: String(values.get('end')),
      minutes, subject: String(values.get('subject') ?? ''), topics: String(values.get('topics') ?? ''),
      homework: String(values.get('homework') ?? ''), remarks: String(values.get('remarks') ?? ''),
      rate, status: String(values.get('status')) as ClassStatus,
    })
  }

  const savePayment = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    const amount = roundMoney(Number(values.get('amount')))
    if (!values.get('studentId') || !Number.isFinite(amount) || amount <= 0) { notify('Select a student and enter a positive amount.'); return }
    const oldPayment = payments.find(payment => payment.id === editingPayment)
    const payment: Payment = {
      id: oldPayment?.id ?? uid(), studentId: String(values.get('studentId')), date: String(values.get('date')), amount,
      method: String(values.get('method')), reference: String(values.get('reference') ?? ''), notes: String(values.get('notes') ?? ''), waivedAmount: oldPayment?.waivedAmount ?? 0,
    }
    if (!await updateData({ payments: oldPayment ? payments.map(item => item.id === oldPayment.id ? payment : item) : [...payments, payment] })) return
    setDialog(null); setEditingPayment(null); notify(oldPayment ? 'Payment updated.' : 'Payment recorded.')
  }

  const deleteClass = async (id: string) => {
    if (!window.confirm('Delete this class? Its earnings will be recalculated.')) return
    if (await updateData({ classes: classes.filter(c => c.id !== id) })) notify('Class deleted.')
  }
  const deleteStudent = async (id: string) => {
    if (!window.confirm('Delete this student and all associated classes and payments? This cannot be undone.')) return
    if (!await updateData({ students: students.filter(s => s.id !== id), classes: classes.filter(c => c.studentId !== id), payments: payments.filter(p => p.studentId !== id) })) return
    setProfileId(null); notify('Student and associated records deleted.')
  }
  const deletePayment = async (id: string) => {
    if (!window.confirm('Delete this payment record?')) return
    if (await updateData({ payments: payments.filter(p => p.id !== id) })) notify('Payment deleted.')
  }

  const openSettlement = (studentId: string) => {
    const student = studentById(studentId)
    const balance = balanceFor(studentId)
    if (!student || balance <= 0) return
    setSettlement({ id: uid(), student, balance, received: receivedFor(studentId), dashboardReceived: totalReceived })
    setDialog('settlement')
  }
  const closeSettlement = () => {
    if (savingRef.current) return
    setDialog(null)
    setSettlement(null)
  }
  const saveSettlement = async (entry: SettlementEntry) => {
    if (!settlement || savingRef.current) return
    const student = settlement.student
    const balance = balanceFor(student.id)
    if (balance !== settlement.balance || totalReceived !== settlement.dashboardReceived) {
      closeSettlement()
      notify('The balance changed. Open Mark fully paid again to review the totals.')
      return
    }
    const { amount, waiveRemainder, date, method } = entry
    if (!Number.isFinite(amount) || amount < 0 || amount > balance || (!amount && !waiveRemainder)) return
    const waived = waiveRemainder ? roundMoney(balance - amount) : 0
    let changes: Partial<AppData>
    if (amount === 0) {
      changes = { students: students.map(s => s.id === student.id
        ? { ...s, standaloneWaived: roundMoney((s.standaloneWaived ?? 0) + waived) }
        : s) }
    } else {
      const payment: Payment = {
        id: settlement.id, studentId: student.id, date, method, amount, waivedAmount: waived,
        reference: 'Balance settlement', notes: waived ? `${money(waived)} waived.` : '',
      }
      changes = { payments: [...payments, payment] }
    }
    if (!await updateData(changes)) return
    closeSettlement()
    notify(`${student.name} · ${money(amount)} received${waived ? `, ${money(waived)} waived` : ''}.`)
  }

  const formatClassSummary = (c: ClassRecord) => {
    const topics = c.topics.split(/\r?\n/).map(line => line.replace(/^\s*[-•]\s*/, '').trim()).filter(Boolean)
    const startLabel = timeLabel(c.start)
    const endLabel = timeLabel(c.end)
    const startTime = startLabel.slice(0, -3).trim()
    const endMeridiem = endLabel.slice(-2)
    const startMeridiem = startLabel.slice(-2)
    const time = startMeridiem === endMeridiem ? `${startTime}–${endLabel}` : `${startLabel}–${endLabel}`
    return `Date: ${displayDate(c.date)}\nTime: ${time}\nDuration: ${durationLabel(c.minutes)}\nTopics Covered:\n${topics.length ? `\n${topics.map(t => `- ${t}`).join('\n')}` : ''}`
  }
  const copySummary = async (c: ClassRecord) => {
    try { await navigator.clipboard.writeText(formatClassSummary(c)); notify('Class summary copied.') }
    catch (error) { console.error('Unable to copy class summary.', error); notify('Clipboard access was blocked by the browser.') }
  }
  const copyClassSummaries = async (records: ClassRecord[]) => {
    if (!records.length) { notify('There are no matching classes to copy.'); return }
    try { await navigator.clipboard.writeText(records.map(formatClassSummary).join('\n\n')); notify(`${records.length} class summaries copied.`) }
    catch (error) { console.error('Unable to copy class summaries.', error); notify('Clipboard access was blocked by the browser.') }
  }
  const duplicateClass = async (c: ClassRecord) => {
    setEditingClass(null); setPage('Log Class')
    const copy = { ...c, id: uid(), createdAt: new Date().toISOString(), status: 'Scheduled' as ClassStatus }
    if (await updateData({ classes: [...classes, copy] })) notify('Class duplicated as a scheduled class.')
  }

  const currentDate = new Date(`${today}T00:00:00`)
  const monthlyData = Array.from({ length: 6 }, (_, index) => {
    const date = new Date(currentDate.getFullYear(), currentDate.getMonth() - (5 - index), 1)
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
    return { name: new Intl.DateTimeFormat('en', { month: 'short' }).format(date), earnings: completedClasses.filter(c => c.date.startsWith(key)).reduce((sum, c) => sum + classEarnings(c), 0), hours: completedClasses.filter(c => c.date.startsWith(key)).reduce((sum, c) => sum + c.minutes, 0) / 60, classes: completedClasses.filter(c => c.date.startsWith(key)).length }
  })

  const exportCsv = (options: { month?: string; studentId?: string; records?: ClassRecord[] } = {}) => {
    const { month, studentId, records = classes } = options
    const rows = [['Date', 'Student', 'Subject', 'Start', 'End', 'Duration (minutes)', 'Topics', 'Hourly rate', 'Earnings', 'Last payment received date', 'Estimated paid-through class date (oldest first)', 'Next payment due date', 'Status']]
    const paymentDates = new Map<string, { lastPayment: string; paidThrough: string; nextDue: string }>()
    const paymentDatesFor = (id: string) => {
      const cached = paymentDates.get(id)
      if (cached) return cached
      const lastPayment = payments.filter(payment => payment.studentId === id && payment.amount > 0)
        .reduce((latest, payment) => payment.date > latest ? payment.date : latest, '')
      const completedForStudent = classes.filter(record => record.studentId === id && record.status === 'Completed')
        .sort((a, b) => `${a.date}T${a.start}`.localeCompare(`${b.date}T${b.start}`))
      let remainingCoverage = roundMoney(receivedFor(id) + waivedFor(id))
      let paidThrough = ''
      for (const record of completedForStudent) {
        const amount = classEarnings(record)
        if (remainingCoverage + 0.001 < amount) break
        remainingCoverage = roundMoney(remainingCoverage - amount)
        paidThrough = record.date
      }
      const nextDue = nextMonthlyDueDate(lastPayment || completedForStudent[0]?.date || '')
      const summary = { lastPayment, paidThrough, nextDue }
      paymentDates.set(id, summary)
      return summary
    }
    records.filter(c => (!month || c.date.startsWith(month)) && (!studentId || c.studentId === studentId)).forEach(c => {
      const paymentDates = paymentDatesFor(c.studentId)
      rows.push([
        displayDate(c.date), studentById(c.studentId)?.name ?? '', c.subject, c.start, c.end, String(c.minutes),
        c.topics.replace(/\r?\n/g, ' / '), String(c.rate), String(classEarnings(c)),
        paymentDates.lastPayment ? displayDate(paymentDates.lastPayment) : '',
        paymentDates.paidThrough ? displayDate(paymentDates.paidThrough) : '',
        paymentDates.nextDue ? displayDate(paymentDates.nextDue) : '', c.status,
      ])
    })
    const csv = `\uFEFF${rows.map(row => row.map(cell => `"${cell.replace(/"/g, '""')}"`).join(',')).join('\r\n')}`
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `tutorlog-classes${month ? `-${month}` : ''}${studentId ? `-${studentById(studentId)?.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}` : ''}.csv`
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    notify('CSV report downloaded.')
  }
  const exportBackup = () => {
    const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob([JSON.stringify({ ...data, settings: { ...data.settings, dark } }, null, 2)], { type: 'application/json' }))
    link.download = `tutorlog-backup-${today}.json`; link.click(); URL.revokeObjectURL(link.href); notify('Backup downloaded.')
  }
  const importBackup = async (file?: File) => {
    if (!file) return
    try {
      const parsed = JSON.parse(await file.text()) as AppData
      if (!Array.isArray(parsed.students) || !Array.isArray(parsed.classes) || !Array.isArray(parsed.payments)) throw new Error('Invalid backup shape')
      if (!window.confirm('Replace current data with this backup?')) return
      if (!await updateData({ students: parsed.students, classes: parsed.classes, payments: parsed.payments, settings: { ...data.settings, ...parsed.settings } })) return
      setDark(parsed.settings?.dark ?? dark); notify('Backup restored.')
    } catch (error) { console.error('Unable to restore the selected backup.', error); notify('That backup file is invalid or unreadable.') }
  }

  const activeStudent = profileId ? studentById(profileId) : undefined
  const recent = [...classes].sort((a, b) => `${b.date}T${b.start}`.localeCompare(`${a.date}T${a.start}`)).slice(0, 5)

  if (loadingData) return <div className="app-loading"><span className="loading-spinner" />Loading your TutorLog data…</div>
  if (loadError) return <div className="app-loading app-loading-error"><div><h1>Couldn’t load your account data</h1><p>{loadError}</p><p>Confirm that the TutorLog database schema has been applied in Supabase.</p><div className="title-actions"><button className="button button-secondary" onClick={() => window.location.reload()}>Try again</button><button className="button button-primary" onClick={() => { void onSignOut() }}>Sign out</button></div></div></div>

  return (
    <div className={`app-shell${dark ? ' dark' : ''}`}>
      <aside className={`sidebar${mobileOpen ? ' sidebar-open' : ''}`}>
        <div className="brand"><div className="brand-mark"><GraduationCap size={21} /></div><span>Tutor<span className="brand-accent">Log</span></span><button className="icon-button mobile-close" onClick={() => setMobileOpen(false)} aria-label="Close menu"><X size={18} /></button></div>
        <div className="nav-caption">WORKSPACE</div>
        <nav className="nav-list">
          {NAV.map(({ name, icon: Icon }) => <button key={name} className={`nav-item${page === name ? ' active' : ''}`} onClick={() => { setPage(name); setProfileId(null); setMobileOpen(false) }}><Icon size={18} strokeWidth={1.8} /><span>{name}</span>{name === 'Log Class' && <span className="nav-plus">+</span>}</button>)}
        </nav>
        <div className="sidebar-bottom">
          <div className="storage-note"><span className="storage-dot" /><span>Synced to your account</span></div>
          <button className="profile-switch" onClick={() => setPage('Settings')}><div className="avatar">TL</div><div className="profile-meta"><b>{data.settings.teacherName || 'Teacher'}</b><span>Personal workspace</span></div><ChevronDown size={16} /></button>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar"><button className="icon-button menu-button" onClick={() => setMobileOpen(true)} aria-label="Open navigation"><Menu size={21} /></button><div className="breadcrumb">TutorLog <span>/</span> {activeStudent ? activeStudent.name : page}</div><div className="top-actions"><button className="icon-button theme-toggle" onClick={() => setDark(!dark)} aria-label="Toggle theme">{dark ? <Sun size={18} /> : <Moon size={18} />}</button><button className="button button-primary top-add" onClick={() => openClass()}><Plus size={17} /> Log a class</button></div></header>
        <div className="page-content">
          {activeStudent ? <StudentProfile student={activeStudent} classes={studentClasses(activeStudent.id)} payments={payments.filter(p => p.studentId === activeStudent.id)} earned={earnedFor(activeStudent.id)} received={receivedFor(activeStudent.id)} waived={waivedFor(activeStudent.id)} onBack={() => setProfileId(null)} onEdit={() => openStudent(activeStudent.id)} onLogClass={() => openClass()} onPayment={() => openPayment()} onEditPayment={openPayment} onMarkFullyPaid={() => openSettlement(activeStudent.id)} onCopy={copySummary} /> : (
            <>
              {page === 'Dashboard' && <DashboardPage students={students} classes={classes} payments={payments} totalEarned={totalEarned} totalReceived={totalReceived} pendingTotal={pendingTotal} activeCount={activeCount} todayEarned={todayEarned} monthEarned={monthEarned} hours={hours} monthHours={monthHours} monthlyData={monthlyData} recent={recent} todayLabel={todayLabel} studentById={studentById} earnedFor={earnedFor} receivedFor={receivedFor} waivedFor={waivedFor} balanceFor={balanceFor} onNavigate={setPage} onAddStudent={() => openStudent()} onLogClass={() => openClass()} onPayment={() => openPayment()} onViewClass={(id) => { setViewingClass(id); setDialog('class-detail') }} />}
              {page === 'Students' && <StudentsPage students={students} classes={classes} earnedFor={earnedFor} receivedFor={receivedFor} waivedFor={waivedFor} search={search} setSearch={setSearch} onAdd={() => openStudent()} onEdit={openStudent} onProfile={setProfileId} onDelete={deleteStudent} />}
              {page === 'Log Class' && <LogClassPage students={students} onOpenSingle={() => openClass()} onOpenBulk={() => setDialog('bulk')} />}
              {page === 'Class History' && <ClassHistoryPage classes={classes} students={students} studentById={studentById} onView={(id) => { setViewingClass(id); setDialog('class-detail') }} onEdit={openClass} onDelete={deleteClass} onDuplicate={duplicateClass} onCopy={copySummary} onCopyAll={copyClassSummaries} onExport={(visibleClasses) => exportCsv({ records: visibleClasses })} />}
              {page === 'Calendar' && <CalendarPage classes={classes} students={students} studentById={studentById} onAdd={(date) => openClass(undefined, date)} onEdit={openClass} />}
              {page === 'Timetable' && <TimetablePage students={students} slots={readTimetable(user.user_metadata.tutorlog_timetable)} onSave={saveTimetable} formatTime={timeLabel} />}
              {page === 'Payments' && <PaymentsPage students={students} payments={payments} earnedFor={earnedFor} receivedFor={receivedFor} waivedFor={waivedFor} totalEarned={totalEarned} totalReceived={totalReceived} pendingTotal={pendingTotal} onAdd={() => openPayment()} onEdit={openPayment} onDelete={deletePayment} onMarkFullyPaid={openSettlement} />}
              {page === 'Earnings & Reports' && <ReportsPage students={students} classes={classes} payments={payments} earnedFor={earnedFor} receivedFor={receivedFor} waivedFor={waivedFor} monthlyData={monthlyData} onCsv={exportCsv} />}
              {page === 'Settings' && <SettingsPage data={data} dark={dark} setDark={setDark} onName={async (name) => { if (await updateData({ settings: { ...data.settings, teacherName: name } })) notify('Profile updated.') }} onSignOut={onSignOut} onExport={exportBackup} onImport={importBackup} />}
            </>
          )}
        </div>
      </main>

      {mobileOpen && <button className="scrim" onClick={() => setMobileOpen(false)} aria-label="Close navigation" />}
      {dialog && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) { if (dialog === 'settlement') closeSettlement(); else setDialog(null) } }}>
        {dialog === 'student' && <StudentModal student={students.find(s => s.id === editingStudent)} onSave={saveStudent} onClose={() => setDialog(null)} />}
        {dialog === 'class' && <ClassModal key={editingClass ?? `new-${newClassDate}`} students={students} record={classes.find(c => c.id === editingClass)} defaultStudentId={profileId ?? undefined} defaultDate={newClassDate} onSave={saveClass} onOpenBulk={() => setDialog('bulk')} onClose={() => setDialog(null)} />}
        {dialog === 'payment' && <PaymentModal key={editingPayment ?? 'new'} students={students} payment={payments.find(payment => payment.id === editingPayment)} onSave={savePayment} onClose={() => { setDialog(null); setEditingPayment(null) }} />}
        {dialog === 'settlement' && settlement && <SettlementModal key={settlement.id} settlement={settlement} onSave={saveSettlement} onClose={closeSettlement} />}
        {dialog === 'bulk' && <BulkModal students={students} classes={classes} onSave={async (records) => { if (await updateData({ classes: [...classes, ...records] })) { setDialog(null); notify(`${records.length} ${records.length === 1 ? 'class' : 'classes'} added.`); return true } return false }} onClose={() => setDialog(null)} />}
        {dialog === 'class-detail' && classes.find(c => c.id === viewingClass) && <ClassDetailModal record={classes.find(c => c.id === viewingClass)!} student={studentById(classes.find(c => c.id === viewingClass)!.studentId)} onCopy={copySummary} onEdit={() => { if (viewingClass) openClass(viewingClass) }} onClose={() => setDialog(null)} />}
      </div>}
      {toast && <div className="toast"><span className="toast-icon"><Check size={15} /></span>{toast}</div>}
    </div>
  )
}

type StudentRow = { id: string; student_name: string; grade: string; curriculum: string; subjects: string; hourly_rate: number; parent_name: string; contact_number: string; joining_date: string; status: Student['status']; notes: string; color: string }
type ClassRow = { id: string; student_id: string; class_date: string; start_time: string; end_time: string; duration_minutes: number; subject: string; topics_covered: string; homework: string; remarks: string; hourly_rate: number; status: ClassStatus; created_at: string }
type PaymentRow = { id: string; student_id: string; payment_date: string; amount: number; payment_method: string; reference: string; notes: string }

async function loadTeacherData(user: User): Promise<AppData> {
  if (!supabase) throw new Error('Supabase is not configured.')
  const [profileResult, studentResult, classResult, paymentResult] = await Promise.all([
    supabase.from('teachers').select('name').eq('id', user.id).maybeSingle(),
    supabase.from('students').select('*').eq('teacher_id', user.id).order('student_name'),
    supabase.from('classes').select('*').eq('teacher_id', user.id).order('class_date', { ascending: false }),
    supabase.from('payments').select('*').eq('teacher_id', user.id).order('payment_date', { ascending: false }),
  ])
  for (const result of [profileResult, studentResult, classResult, paymentResult]) {
    if (result.error) throw result.error
  }
  const studentRows = (studentResult.data ?? []) as StudentRow[]
  const classRows = (classResult.data ?? []) as ClassRow[]
  const paymentRows = (paymentResult.data ?? []) as PaymentRow[]
  return {
    students: studentRows.map((row, index) => {
      const { notes, waivedAmount } = decodeWaiverNotes(row.notes)
      return {
        id: row.id, name: row.student_name, grade: row.grade, curriculum: row.curriculum, subjects: row.subjects,
        rate: Number(row.hourly_rate), parent: row.parent_name, phone: row.contact_number, joined: row.joining_date,
        status: row.status, notes, standaloneWaived: waivedAmount, color: row.color || COLORS[index % COLORS.length],
      }
    }),
    classes: classRows.map(row => ({
      id: row.id, studentId: row.student_id, date: row.class_date, start: row.start_time.slice(0, 5), end: row.end_time.slice(0, 5),
      minutes: row.duration_minutes, subject: row.subject, topics: row.topics_covered, homework: row.homework, remarks: row.remarks,
      rate: Number(row.hourly_rate), status: row.status, createdAt: row.created_at,
    })),
    payments: paymentRows.map(row => {
      const paymentNotes = decodeWaiverNotes(row.notes)
      return {
        id: row.id, studentId: row.student_id, date: row.payment_date, amount: Number(row.amount),
        method: row.payment_method, reference: row.reference, notes: paymentNotes.notes, waivedAmount: paymentNotes.waivedAmount,
      }
    }),
    settings: { teacherName: profileResult.data?.name ?? String(user.user_metadata.name ?? 'Teacher'), dark: false },
  }
}

async function syncTeacherData(user: User, next: AppData, previous: AppData) {
  if (!supabase) throw new Error('Supabase is not configured.')
  const save = async (result: { error: { message: string } | null }) => {
    if (result.error) throw new Error(result.error.message)
  }
  await save(await supabase.from('teachers').upsert({ id: user.id, name: next.settings.teacherName, email: user.email ?? '' }, { onConflict: 'id' }))
  const changedRows = <T,>(before: T[], after: T[]) => {
    if (before === after) return []
    const unchanged = new Set(before)
    return after.filter(row => !unchanged.has(row))
  }
  const students = changedRows(previous.students, next.students)
  const classes = changedRows(previous.classes, next.classes)
  const payments = changedRows(previous.payments, next.payments)
  if (students.length) {
    await save(await supabase.from('students').upsert(students.map(s => ({
      id: s.id, teacher_id: user.id, student_name: s.name, grade: s.grade, curriculum: s.curriculum, subjects: s.subjects,
      hourly_rate: s.rate, parent_name: s.parent, contact_number: s.phone, joining_date: s.joined,
      status: s.status, notes: encodeWaiverNotes(s.notes, s.standaloneWaived), color: s.color,
    })), { onConflict: 'id' }))
  }
  if (classes.length) {
    await save(await supabase.from('classes').upsert(classes.map(c => ({
      id: c.id, teacher_id: user.id, student_id: c.studentId, class_date: c.date, start_time: c.start, end_time: c.end,
      duration_minutes: c.minutes, subject: c.subject, topics_covered: c.topics, homework: c.homework, remarks: c.remarks,
      hourly_rate: c.rate, status: c.status, created_at: c.createdAt,
    })), { onConflict: 'id' }))
  }
  if (payments.length) {
    await save(await supabase.from('payments').upsert(payments.map(p => ({
      id: p.id, teacher_id: user.id, student_id: p.studentId, payment_date: p.date, amount: p.amount,
      payment_method: p.method, reference: p.reference, notes: encodeWaiverNotes(p.notes, p.waivedAmount),
    })), { onConflict: 'id' }))
  }
  const classIds = new Set(next.classes.map(c => c.id))
  const paymentIds = new Set(next.payments.map(p => p.id))
  const studentIds = new Set(next.students.map(s => s.id))
  for (const record of previous.classes.filter(c => !classIds.has(c.id))) await save(await supabase.from('classes').delete().eq('teacher_id', user.id).eq('id', record.id))
  for (const record of previous.payments.filter(p => !paymentIds.has(p.id))) await save(await supabase.from('payments').delete().eq('teacher_id', user.id).eq('id', record.id))
  for (const record of previous.students.filter(s => !studentIds.has(s.id))) await save(await supabase.from('students').delete().eq('teacher_id', user.id).eq('id', record.id))
}

function SetupScreen() {
  return <main className="setup-page"><section className="setup-card"><div className="auth-brand"><span className="brand-mark"><GraduationCap size={21} /></span><span>Tutor<span className="brand-accent">Log</span></span></div><div className="auth-copy"><div className="eyebrow">SUPABASE SETUP</div><h1>Connect your project</h1><p>TutorLog uses Supabase for private teacher accounts and persistent data.</p></div><ol><li>Copy <code>.env.example</code> to <code>.env.local</code>.</li><li>Set <code>VITE_SUPABASE_ANON_KEY</code> to the project's public publishable key.</li><li>Run <code>supabase/schema.sql</code> in the Supabase SQL Editor.</li><li>In Supabase, open Authentication → Sign In / Providers → Email and turn off <b>Confirm email</b>. TutorLog does not collect an email address.</li><li>Restart the app and create an account with a username and password.</li></ol><div className="setup-warning"><LockKeyhole size={16} /><span>Choose a strong password and save it securely. Without email or recovery keys, forgotten passwords cannot be recovered.</span></div></section></main>
}

function PageTitle({ eyebrow, title, description, children }: { eyebrow?: string; title: string; description?: string; children?: React.ReactNode }) {
  return <div className="page-title-row"><div>{eyebrow && <div className="eyebrow">{eyebrow}</div>}<h1>{title}</h1>{description && <p className="page-description">{description}</p>}</div>{children && <div className="title-actions">{children}</div>}</div>
}
function MetricCard({ label, value, note, icon: Icon, tone, mini }: { label: string; value: string; note: string; icon: typeof Users; tone: string; mini?: string }) {
  return <div className="metric-card"><div className="metric-top"><span>{label}</span><div className={`metric-icon ${tone}`}><Icon size={18} /></div></div><div className="metric-value">{value}</div><div className="metric-note">{mini && <span className="metric-mini">{mini}</span>}{note}</div></div>
}

function DashboardPage(props: {
  students: Student[]; classes: ClassRecord[]; payments: Payment[]; totalEarned: number; totalReceived: number; pendingTotal: number;
  activeCount: number; todayEarned: number; monthEarned: number; hours: number; monthHours: number;
  monthlyData: { name: string; earnings: number; hours: number; classes: number }[]; recent: ClassRecord[]; todayLabel: string;
  studentById: (id: string) => Student | undefined; onNavigate: (page: Page) => void; onAddStudent: () => void;
  earnedFor: (id: string) => number; receivedFor: (id: string) => number;
  waivedFor: (id: string) => number; balanceFor: (id: string) => number;
  onLogClass: () => void; onPayment: () => void; onViewClass: (id: string) => void
}) {
  const { students, classes, payments, totalEarned, totalReceived, pendingTotal, activeCount, todayEarned, monthEarned, hours, monthHours, monthlyData, recent, todayLabel, studentById } = props
  const today = localISO()
  const nextWeek = new Date()
  nextWeek.setDate(nextWeek.getDate() + 7)
  const dueSoonThrough = localISO(nextWeek)
  const earningsByStudent = students.map(s => ({ name: s.name.split(' ')[0], value: classes.filter(c => c.studentId === s.id).reduce((sum, c) => sum + classEarnings(c), 0), color: s.color })).filter(s => s.value > 0).sort((a, b) => b.value - a.value).slice(0, 5)
  const paymentBreakdown = [{ name: 'Received', value: Math.max(totalReceived, 0), color: '#34b894' }, { name: 'Pending', value: Math.max(pendingTotal, 0), color: '#f0a343' }]
  const lastPaymentDates = new Map<string, string>()
  for (const payment of payments) {
    if (payment.amount > 0 && payment.date > (lastPaymentDates.get(payment.studentId) ?? '')) {
      lastPaymentDates.set(payment.studentId, payment.date)
    }
  }
  const firstClassDates = new Map<string, string>()
  for (const record of classes) {
    if (record.status !== 'Completed' || !record.date) continue
    const firstDate = firstClassDates.get(record.studentId)
    if (!firstDate || record.date < firstDate) firstClassDates.set(record.studentId, record.date)
  }
  return <div className="page-stack dashboard-page">
    <PageTitle eyebrow={todayLabel} title="Dashboard">
      <button className="button button-secondary" onClick={props.onAddStudent}><Users size={16} /> Add student</button>
      <button className="button button-primary" onClick={props.onPayment}><Plus size={16} /> Record payment</button>
    </PageTitle>
    <div className="metrics-grid">
      <MetricCard label="Payments received" value={money(totalReceived)} note={`${payments.length} transactions`} icon={Download} tone="green" />
      <MetricCard label="Pending balance" value={money(pendingTotal)} note={pendingTotal < 0 ? 'Advance credit balance' : 'Outstanding balance'} icon={CircleDollarSign} tone="orange" />
      <MetricCard label="Total earnings" value={money(totalEarned)} note="From completed classes" icon={Wallet} tone="blue" />
      <MetricCard label="Teaching hours" value={`${Number(hours.toFixed(1))}h`} note={`${Number(monthHours.toFixed(1))}h this month`} icon={Clock3} tone="violet" />
      <MetricCard label="Total students" value={String(students.length)} note={`${activeCount} active students`} icon={Users} tone="violet" />
      <MetricCard label="Classes conducted" value={String(classes.filter(c => c.status === 'Completed').length)} note={`${classes.filter(c => c.status === 'Scheduled').length} upcoming`} icon={BookOpen} tone="blue" />
      <MetricCard label="Today’s earnings" value={money(todayEarned)} note="From completed classes" icon={CircleDollarSign} tone="orange" />
      <MetricCard label="This month" value={money(monthEarned)} note="Earnings so far" icon={Activity} tone="pink" />
    </div>
    <section className="panel dashboard-student-totals" aria-labelledby="dashboard-student-totals">
      <div className="panel-heading">
        <div><h2 id="dashboard-student-totals">Totals by student</h2><p>Payment is due one month after the last payment or, for the first payment, the first completed class.</p></div>
      </div>
      {students.length ? <div className="table-scroll">
        <table aria-labelledby="dashboard-student-totals">
          <thead><tr>
            <th scope="col">Student</th>
            <th scope="col">Earned</th>
            <th scope="col">Received</th>
            <th scope="col">Waived</th>
            <th scope="col">Balance</th>
            <th scope="col">Last payment</th>
            <th scope="col">Next due date</th>
            <th scope="col">Status</th>
          </tr></thead>
          <tbody>{students.map(student => {
            const balance = props.balanceFor(student.id)
            const earned = props.earnedFor(student.id)
            const lastPayment = lastPaymentDates.get(student.id)
            const dueDate = nextMonthlyDueDate(lastPayment ?? firstClassDates.get(student.id) ?? '')
            const status = dashboardPaymentStatus(balance, earned, dueDate, today, dueSoonThrough)
            return <tr key={student.id}>
              <th scope="row"><span className="student-name-cell">
                <i className="legend-dot" style={{ background: student.color }} />{student.name}
              </span></th>
              <td><b>{money(earned)}</b></td>
              <td className="success-text">{money(props.receivedFor(student.id))}</td>
              <td>{money(props.waivedFor(student.id))}</td>
              <td className={status.tone === 'overdue' ? 'ledger-overdue' : undefined}>
                {balance < 0 ? `${money(-balance)} credit` : money(balance)}
              </td>
              <td>{lastPayment ? <time dateTime={lastPayment}>{displayDate(lastPayment)}</time> : 'No payment yet'}</td>
              <td>{dueDate ? <time dateTime={dueDate}>{displayDate(dueDate)}</time> : '—'}</td>
              <td><span className={`ledger-status ledger-status-${status.tone}`}>{status.label}</span></td>
            </tr>
          })}</tbody>
        </table>
      </div> : <EmptyState icon={Users} title="No students yet" text="Add a student to start tracking their totals." />}
    </section>
    <div className="dashboard-grid">
      <section className="panel chart-panel"><div className="panel-heading"><div><h2>Earnings overview</h2><p>Your monthly earnings and teaching hours</p></div><span className="select-pill">Last 6 months <ChevronDown size={14} /></span></div>
        <div className="chart-area"><ResponsiveContainer width="100%" height="100%"><AreaChart data={monthlyData} margin={{ top: 10, right: 8, left: -18, bottom: 0 }}><defs><linearGradient id="earningsFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#2563eb" stopOpacity={0.19} /><stop offset="100%" stopColor="#2563eb" stopOpacity={0} /></linearGradient></defs><CartesianGrid strokeDasharray="3 5" vertical={false} stroke="var(--line)" /><XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: 'var(--muted)', fontSize: 11 }} dy={9} /><YAxis axisLine={false} tickLine={false} tick={{ fill: 'var(--muted)', fontSize: 11 }} tickFormatter={(value: number) => value >= 1000 ? `₹${value / 1000}k` : `₹${value}`} /><Tooltip formatter={(value, name) => [name === 'earnings' ? money(Number(value)) : `${value}h`, name === 'earnings' ? 'Earnings' : 'Hours']} contentStyle={{ borderRadius: 10, border: '1px solid var(--line)', background: 'var(--surface)' }} /><Area type="monotone" dataKey="earnings" stroke="#2563eb" strokeWidth={2.5} fill="url(#earningsFill)" /><Area type="monotone" dataKey="hours" stroke="#28b8a7" strokeWidth={2} fill="transparent" /></AreaChart></ResponsiveContainer></div>
        <div className="chart-legend"><span><i className="legend-dot violet-dot" /> Earnings</span><span><i className="legend-dot teal-dot" /> Teaching hours</span></div>
      </section>
      <section className="panel student-chart"><div className="panel-heading"><div><h2>Earnings by student</h2><p>Completed classes to date</p></div><button className="text-button" onClick={() => props.onNavigate('Students')}>View all <ArrowRight size={14} /></button></div>
        {earningsByStudent.length ? <><div className="donut-wrap"><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={earningsByStudent} dataKey="value" nameKey="name" innerRadius={58} outerRadius={78} paddingAngle={4} stroke="none">{earningsByStudent.map((entry, index) => <Cell key={entry.name} fill={entry.color || COLORS[index % COLORS.length]} />)}</Pie><Tooltip formatter={(value) => money(Number(value))} /></PieChart></ResponsiveContainer><div className="donut-center"><b>{money(totalEarned)}</b><span>Total earned</span></div></div><div className="student-legend">{earningsByStudent.slice(0, 4).map(s => <div key={s.name}><span><i className="legend-dot" style={{ background: s.color }} />{s.name}</span><b>{money(s.value)}</b></div>)}</div></> : <EmptyState icon={Users} title="No earnings yet" text="Completed classes will show here." />}
      </section>
    </div>
    <div className="dashboard-grid lower-grid">
      <section className="panel recent-panel"><div className="panel-heading"><div><h2>Recent classes</h2><p>Your latest teaching sessions</p></div><button className="text-button" onClick={() => props.onNavigate('Class History')}>All classes <ArrowRight size={14} /></button></div>
        {recent.length ? <div className="recent-list">{recent.map(c => <button className="recent-row" key={c.id} onClick={() => props.onViewClass(c.id)}><div className="class-date"><b>{new Date(`${c.date}T00:00:00`).getDate()}</b><span>{new Intl.DateTimeFormat('en', { month: 'short' }).format(new Date(`${c.date}T00:00:00`))}</span></div><div className="recent-class-info"><b>{studentById(c.studentId)?.name ?? 'Unknown student'}</b><span>{c.subject || 'Lesson'} · {timeLabel(c.start)}</span></div><div className="recent-class-amount"><b>{money(classEarnings(c))}</b><span className={`status status-${c.status.toLowerCase()}`}>{c.status}</span></div><ChevronRight size={16} className="row-chevron" /></button>)}</div> : <EmptyState icon={BookOpen} title="No classes logged yet" text="Your recent classes will appear here." action={<button className="button button-primary button-small" onClick={props.onLogClass}><Plus size={14} /> Log your first class</button>} />}
      </section>
      <section className="panel mini-stats"><div className="panel-heading"><div><h2>Payment overview</h2><p>Received vs. outstanding</p></div><button className="text-button" onClick={() => props.onNavigate('Payments')}>Details <ArrowRight size={14} /></button></div>
        {totalEarned || totalReceived ? <><div className="payment-chart"><ResponsiveContainer width="100%" height="100%"><BarChart data={paymentBreakdown} layout="vertical" margin={{ left: 3, right: 8 }}><XAxis type="number" hide /><YAxis type="category" dataKey="name" axisLine={false} tickLine={false} tick={{ fill: 'var(--muted)', fontSize: 12 }} width={73} /><Tooltip formatter={(value) => money(Number(value))} /><Bar dataKey="value" radius={[0, 5, 5, 0]} barSize={13}>{paymentBreakdown.map(entry => <Cell key={entry.name} fill={entry.color} />)}</Bar></BarChart></ResponsiveContainer></div><div className="payment-totals"><div><span>Received</span><b className="success-text">{money(totalReceived)}</b></div><div><span>Pending</span><b className="warning-text">{money(pendingTotal)}</b></div></div><div className="payment-progress"><span style={{ width: `${totalEarned > 0 ? Math.min(100, totalReceived / totalEarned * 100) : 0}%` }} /></div><div className="payment-caption">{totalEarned > 0 ? `${Math.min(100, Math.round(totalReceived / totalEarned * 100))}% of earned fees collected` : 'Log a completed class to track payments'}</div></> : <EmptyState icon={Wallet} title="No payments to track" text="Record a payment once you receive it." action={<button className="button button-secondary button-small" onClick={props.onPayment}><Plus size={14} /> Record payment</button>} />}
      </section>
      <section className="panel chart-panel class-count-panel"><div className="panel-heading"><div><h2>Classes conducted</h2><p>Completed lessons by month</p></div></div><div className="class-count-chart"><ResponsiveContainer width="100%" height="100%"><BarChart data={monthlyData} margin={{ top: 10, right: 8, left: -20, bottom: 0 }}><CartesianGrid strokeDasharray="3 5" vertical={false} stroke="var(--line)" /><XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: 'var(--muted)', fontSize: 10 }} /><YAxis allowDecimals={false} axisLine={false} tickLine={false} tick={{ fill: 'var(--muted)', fontSize: 10 }} /><Tooltip formatter={(value) => [`${value} classes`, 'Classes']} /><Bar dataKey="classes" fill="#6ec7b0" radius={[4, 4, 0, 0]} barSize={24} /></BarChart></ResponsiveContainer></div></section>
    </div>
  </div>
}

function EmptyState({ icon: Icon, title, text, action }: { icon: typeof BookOpen; title: string; text: string; action?: React.ReactNode }) {
  return <div className="empty-state"><div className="empty-icon"><Icon size={20} /></div><b>{title}</b><span>{text}</span>{action}</div>
}

function StudentsPage({ students, classes, earnedFor, receivedFor, waivedFor, search, setSearch, onAdd, onEdit, onProfile, onDelete }: {
  students: Student[]; classes: ClassRecord[]; earnedFor: (id: string) => number; receivedFor: (id: string) => number; waivedFor: (id: string) => number; search: string;
  setSearch: (value: string) => void; onAdd: () => void; onEdit: (id: string) => void; onProfile: (id: string) => void; onDelete: (id: string) => void
}) {
  const [filter, setFilter] = useState('All students')
  const [sort, setSort] = useState('Name A–Z')
  const filtered = students.filter(s => (filter === 'All students' || s.status === (filter === 'Active' ? 'Active' : 'Inactive')) && `${s.name} ${s.subjects} ${s.grade}`.toLowerCase().includes(search.toLowerCase()))
  const sorted = [...filtered].sort((a, b) => sort === 'Name A–Z' ? a.name.localeCompare(b.name) : sort === 'Earnings' ? earnedFor(b.id) - earnedFor(a.id) : b.joined.localeCompare(a.joined))
  return <div className="page-stack"><PageTitle eyebrow="YOUR LEARNING COMMUNITY" title="Students" description={`${students.length} student${students.length === 1 ? '' : 's'} in your tuition roster.`}><button className="button button-primary" onClick={onAdd}><Plus size={16} /> Add student</button></PageTitle>
    <section className="panel table-panel"><div className="table-toolbar"><label className="search-box"><Search size={16} /><input placeholder="Search students…" value={search} onChange={e => setSearch(e.target.value)} /></label><div className="toolbar-filters"><select value={filter} onChange={e => setFilter(e.target.value)}><option>All students</option><option>Active</option><option>Inactive</option></select><select value={sort} onChange={e => setSort(e.target.value)}><option>Name A–Z</option><option>Earnings</option><option>Recently joined</option></select></div></div>
      {sorted.length ? <div className="table-scroll"><table><thead><tr><th>STUDENT</th><th>SUBJECTS</th><th>CLASSES</th><th>HOURLY RATE</th><th>EARNED</th><th>PAYMENT STATUS</th><th></th></tr></thead><tbody>{sorted.map(s => {
        const count = classes.filter(c => c.studentId === s.id && c.status === 'Completed').length
        const status = studentPaymentStatus(earnedFor(s.id), receivedFor(s.id), waivedFor(s.id))
        return <tr key={s.id}><td><button className="table-student" onClick={() => onProfile(s.id)}><span className="avatar student-avatar" style={{ background: `${s.color}18`, color: s.color }}>{s.name.split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase()}</span><span><b>{s.name}</b><small>{s.grade || 'Grade not set'}{s.curriculum ? ` · ${s.curriculum}` : ''}</small></span></button></td><td><span className="subject-cell">{s.subjects || '—'}</span></td><td>{count}<small className="cell-sub">{Number(classes.filter(c => c.studentId === s.id && c.status === 'Completed').reduce((n, c) => n + c.minutes, 0) / 60).toFixed(1)} hours</small></td><td>{money(s.rate)}<small className="cell-sub">per hour</small></td><td><b>{money(earnedFor(s.id))}</b></td><td><span className={`status ${status === 'Paid' ? 'status-paid' : status === 'Partially Paid' ? 'status-partial' : status === 'Advance Paid' ? 'status-advance' : 'status-unpaid'}`}>{status}</span></td><td><div className="row-actions"><button className="icon-button" title="Edit student" onClick={() => onEdit(s.id)}><Pencil size={15} /></button><button className="icon-button" title="Delete student" onClick={() => onDelete(s.id)}><Trash2 size={15} /></button><button className="icon-button" title="Open profile" onClick={() => onProfile(s.id)}><ChevronRight size={16} /></button></div></td></tr>
      })}</tbody></table></div> : <EmptyState icon={Users} title={search ? 'No matching students' : 'Your roster starts here'} text={search ? 'Try another name or subject.' : 'Add your first student to start tracking classes, hours and earnings.'} action={!search && <button className="button button-primary button-small" onClick={onAdd}><Plus size={14} /> Add a student</button>} />}
    </section>
  </div>
}

function LogClassPage({ students, onOpenSingle, onOpenBulk }: { students: Student[]; onOpenSingle: () => void; onOpenBulk: () => void }) {
  return <div className="page-stack"><PageTitle eyebrow="KEEP YOUR TEACHING ON TRACK" title="Log a class" description="Record a lesson in seconds, or paste multiple class summaries at once." />
    <div className="log-choice-grid"><button className="log-choice panel" onClick={onOpenSingle}><div className="choice-icon violet"><CalendarPlus size={22} /></div><div><h2>Log one class</h2><p>Enter a lesson’s date, times, subject and notes. Earnings are calculated automatically.</p></div><span className="choice-link">Open class form <ArrowRight size={15} /></span></button><button className="log-choice panel" onClick={onOpenBulk}><div className="choice-icon teal"><Clipboard size={22} /></div><div><h2>Bulk add from WhatsApp</h2><p>Paste multiple Date / Time / Duration / Topics summaries. Choose the student once and import them together.</p></div><span className="choice-link">Paste class summaries <ArrowRight size={15} /></span></button></div>
    {students.length === 0 && <div className="callout"><Users size={18} /><span><b>Add a student first</b> — class records need to be linked to a student.</span></div>}
    <section className="panel import-hint"><div className="hint-icon"><FileText size={19} /></div><div><b>Already keeping class notes in WhatsApp?</b><p>Copy a set of repeated class summaries and bulk add them in one step—no need to type each lesson separately.</p></div><button className="button button-secondary" onClick={onOpenBulk} disabled={!students.length}>Bulk add classes</button></section>
  </div>
}

function ClassHistoryPage({ classes, students, studentById, onView, onEdit, onDelete, onDuplicate, onCopy, onCopyAll, onExport }: {
  classes: ClassRecord[]; students: Student[]; studentById: (id: string) => Student | undefined; onView: (id: string) => void; onEdit: (id: string) => void;
  onDelete: (id: string) => void; onDuplicate: (c: ClassRecord) => void; onCopy: (c: ClassRecord) => void; onCopyAll: (classes: ClassRecord[]) => void; onExport: (classes: ClassRecord[]) => void
}) {
  const [studentFilter, setStudentFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [subjectFilter, setSubjectFilter] = useState('')
  const [monthFilter, setMonthFilter] = useState('')
  const [yearFilter, setYearFilter] = useState('')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [query, setQuery] = useState('')
  const [action, setAction] = useState<{ id: string; trigger: HTMLButtonElement } | null>(null)
  const closeActions = useCallback(() => setAction(null), [])
  const subjects = [...new Set(classes.map(c => c.subject).filter(Boolean))]
  const filtered = [...classes].filter(c => (studentFilter === 'all' || c.studentId === studentFilter) && (statusFilter === 'all' || c.status === statusFilter) && (!subjectFilter || c.subject === subjectFilter) && (!monthFilter || c.date.startsWith(monthFilter)) && (!yearFilter || c.date.startsWith(yearFilter)) && (!fromDate || c.date >= fromDate) && (!toDate || c.date <= toDate) && `${studentById(c.studentId)?.name ?? ''} ${c.subject} ${c.topics}`.toLowerCase().includes(query.toLowerCase())).sort((a, b) => `${b.date}T${b.start}`.localeCompare(`${a.date}T${a.start}`))
  const filteredEarnings = roundMoney(filtered.reduce((sum, record) => sum + classEarnings(record), 0))
  const summarize = (c: ClassRecord) => c.topics.replace(/\r?\n/g, ' · ').slice(0, 60) || '—'
  const selectedClass = filtered.find(record => record.id === action?.id)
  return <div className="page-stack"><PageTitle eyebrow="YOUR TEACHING LOG" title="Class history" description={`${classes.length} recorded class${classes.length === 1 ? '' : 'es'} across all students · ${filtered.length} match the current filters · ${money(filteredEarnings)} earned from completed classes.`}><button className="button button-secondary" onClick={() => onCopyAll(filtered)} disabled={!filtered.length}><Clipboard size={15} /> Copy classes</button><button className="button button-secondary" onClick={() => onExport(filtered)}><Download size={15} /> Export CSV</button></PageTitle>
    <section className="panel table-panel"><div className="table-toolbar history-toolbar"><label className="search-box"><Search size={16} /><input placeholder="Search student, subject, topic…" value={query} onChange={e => setQuery(e.target.value)} /></label><div className="toolbar-filters"><select value={studentFilter} onChange={e => setStudentFilter(e.target.value)}><option value="all">All students</option>{students.map(s => <option value={s.id} key={s.id}>{s.name}</option>)}</select><select value={subjectFilter} onChange={e => setSubjectFilter(e.target.value)}><option value="">All subjects</option>{subjects.map(s => <option key={s}>{s}</option>)}</select><label className="filter-label">Class month<input type="month" aria-label="Filter classes by month" value={monthFilter} onChange={e => setMonthFilter(e.target.value)} /></label><select aria-label="Filter by year" value={yearFilter} onChange={e => setYearFilter(e.target.value)}><option value="">All years</option>{[...new Set(classes.map(c => c.date.slice(0, 4)))].sort().reverse().map(year => <option key={year}>{year}</option>)}</select><DateInput label="From date" onDateChange={setFromDate} /><DateInput label="To date" onDateChange={setToDate} /><select value={statusFilter} onChange={e => setStatusFilter(e.target.value)}><option value="all">All statuses</option><option>Completed</option><option>Scheduled</option><option>Cancelled</option></select></div></div>
      {filtered.length ? <div className="table-scroll"><table><thead><tr><th>DATE</th><th>STUDENT</th><th>SUBJECT & TOPICS</th><th>TIME</th><th>DURATION</th><th>RATE</th><th>EARNINGS</th><th>STATUS</th><th></th></tr></thead><tbody>{filtered.map(c => <tr key={c.id}><td className="nowrap">{displayDate(c.date)}</td><td><span className="student-name-cell"><i className="legend-dot" style={{ background: studentById(c.studentId)?.color }} />{studentById(c.studentId)?.name ?? 'Unknown'}</span></td><td><b>{c.subject || 'Lesson'}</b><small className="cell-sub topic-preview">{summarize(c)}</small></td><td className="nowrap">{timeLabel(c.start)}<small className="cell-sub">to {timeLabel(c.end)}</small></td><td>{durationLabel(c.minutes)}</td><td>{money(c.rate)}<small className="cell-sub">/ hour</small></td><td><b>{money(classEarnings(c))}</b></td><td><span className={`status status-${c.status.toLowerCase()}`}>{c.status}</span></td><td className="action-cell"><button className="icon-button" aria-label="Class actions" aria-expanded={action?.id === c.id} aria-controls={action?.id === c.id ? 'class-actions' : undefined} onClick={event => setAction(action?.id === c.id ? null : { id: c.id, trigger: event.currentTarget })}><MoreHorizontal size={18} /></button></td></tr>)}</tbody></table></div> : <EmptyState icon={BookOpen} title="No classes found" text={classes.length ? 'Try adjusting your filters.' : 'Your saved classes will appear here.'} />}
      {action && selectedClass && <ClassActionMenu key={action.id} trigger={action.trigger} onClose={closeActions}>
        <button onClick={() => { closeActions(); onView(selectedClass.id) }}><FileText size={14} /> View details</button>
        <button onClick={() => { closeActions(); onCopy(selectedClass) }}><Copy size={14} /> Copy class summary</button>
        <button onClick={() => { closeActions(); onEdit(selectedClass.id) }}><Pencil size={14} /> Edit class</button>
        <button onClick={() => { closeActions(); onDuplicate(selectedClass) }}><Clipboard size={14} /> Duplicate</button>
        <button className="danger-action" onClick={() => { closeActions(); onDelete(selectedClass.id) }}><Trash2 size={14} /> Delete class</button>
      </ClassActionMenu>}
    </section>
  </div>
}

function ClassActionMenu({ trigger, onClose, children }: {
  trigger: HTMLButtonElement
  onClose: () => void
  children: React.ReactNode
}) {
  const menuRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const menu = menuRef.current
    if (!menu) return
    const anchor = trigger.getBoundingClientRect()
    const { clientWidth, clientHeight } = document.documentElement
    const gap = 6
    const edge = 8
    const height = menu.scrollHeight + menu.offsetHeight - menu.clientHeight
    const below = clientHeight - anchor.bottom - gap - edge
    const above = anchor.top - gap - edge
    const openAbove = height > below && above > below
    menu.style.left = `${Math.max(edge, Math.min(anchor.right - menu.offsetWidth, clientWidth - menu.offsetWidth - edge))}px`
    if (openAbove) {
      menu.style.bottom = `${clientHeight - anchor.top + gap}px`
    } else {
      menu.style.top = `${anchor.bottom + gap}px`
    }
    menu.style.maxHeight = `${Math.max(0, openAbove ? above : below)}px`
    menu.querySelector('button')?.focus({ preventScroll: true })

    const isInside = (target: EventTarget | null) => target instanceof Node && menu.contains(target)
    const dismissOutside = (event: PointerEvent) => {
      if (!isInside(event.target) && !(event.target instanceof Node && trigger.contains(event.target))) onClose()
    }
    const dismissOnScroll = (event: Event) => {
      if (!isInside(event.target)) onClose()
    }
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      trigger.focus({ preventScroll: true })
      onClose()
    }
    window.addEventListener('pointerdown', dismissOutside)
    window.addEventListener('scroll', dismissOnScroll, true)
    window.addEventListener('resize', onClose)
    window.addEventListener('keydown', dismissOnEscape)
    return () => {
      window.removeEventListener('pointerdown', dismissOutside)
      window.removeEventListener('scroll', dismissOnScroll, true)
      window.removeEventListener('resize', onClose)
      window.removeEventListener('keydown', dismissOnEscape)
    }
  }, [trigger, onClose])

  return <div id="class-actions" className="action-menu" ref={menuRef} role="group" aria-label="Class actions"
    onBlur={event => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget) && event.relatedTarget !== trigger) onClose()
    }}>
    {children}
  </div>
}

function CalendarPage({ classes, students, studentById, onAdd, onEdit }: { classes: ClassRecord[]; students: Student[]; studentById: (id: string) => Student | undefined; onAdd: (date: string) => void; onEdit: (id: string) => void }) {
  const [anchor, setAnchor] = useState(() => new Date())
  const [view, setView] = useState<'Month' | 'Week' | 'Day'>('Month')
  const [selected, setSelected] = useState(localISO())
  const monthStart = new Date(anchor.getFullYear(), anchor.getMonth(), 1)
  const monthEnd = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0)
  const gridStart = startOfWeek(monthStart)
  const days = Array.from({ length: Math.ceil((monthEnd.getDate() + ((monthStart.getDay() + 6) % 7)) / 7) * 7 }, (_, i) => { const d = new Date(gridStart); d.setDate(gridStart.getDate() + i); return d })
  const shownDays = view === 'Month' ? days : view === 'Week' ? (() => { const d = startOfWeek(anchor); return Array.from({ length: 7 }, (_, i) => { const x = new Date(d); x.setDate(d.getDate() + i); return x }) })() : [new Date(`${selected}T00:00:00`)]
  const dateKey = (date: Date) => localISO(date)
  const selectedClasses = classes.filter(c => c.date === selected).sort((a, b) => a.start.localeCompare(b.start))
  const move = (amount: number) => { const d = new Date(anchor); d.setDate(d.getDate() + (view === 'Month' ? 0 : view === 'Week' ? amount * 7 : amount)); if (view === 'Month') d.setMonth(d.getMonth() + amount); setAnchor(d); setSelected(dateKey(d)) }
  const title = view === 'Month' ? new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric' }).format(anchor) : view === 'Week' ? `${displayDate(dateKey(shownDays[0]), false)} – ${displayDate(dateKey(shownDays[6]), false)} ${anchor.getFullYear()}` : displayDate(selected)
  return <div className="page-stack"><PageTitle eyebrow="YOUR TEACHING SCHEDULE" title="Calendar" description="See upcoming classes and your completed lessons at a glance."><button className="button button-primary" onClick={() => onAdd(selected)}><Plus size={16} /> Add class</button></PageTitle>
    <div className="calendar-layout"><section className="panel calendar-panel"><div className="calendar-toolbar"><div className="calendar-nav"><button className="icon-button" onClick={() => move(-1)} aria-label="Previous period"><ChevronLeft size={17} /></button><button className="icon-button" onClick={() => { setAnchor(new Date()); setSelected(localISO()) }}>Today</button><button className="icon-button" onClick={() => move(1)} aria-label="Next period"><ChevronRight size={17} /></button><b>{title}</b></div><div className="segmented">{(['Month', 'Week', 'Day'] as const).map(v => <button className={view === v ? 'selected' : ''} key={v} onClick={() => setView(v)}>{v}</button>)}</div></div>
      {view === 'Month' && <div className="calendar-grid month-grid"><div className="calendar-weekdays">{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => <span key={d}>{d}</span>)}</div><div className="calendar-days">{shownDays.map((day, i) => { const key = dateKey(day); const dayClasses = classes.filter(c => c.date === key); const dayEarned = dayClasses.reduce((sum, c) => sum + classEarnings(c), 0); return <button key={`${key}-${i}`} className={`calendar-day${day.getMonth() !== anchor.getMonth() ? ' outside' : ''}${key === selected ? ' selected-day' : ''}${key === localISO() ? ' today' : ''}`} onClick={() => setSelected(key)} onDoubleClick={() => onAdd(key)}><span className="day-number">{day.getDate()}</span>{dayClasses.slice(0, 2).map(c => <span className={`calendar-chip ${c.status.toLowerCase()}`} key={c.id} style={{ '--student-color': studentById(c.studentId)?.color } as React.CSSProperties}>{timeLabel(c.start).replace(' ', '')} {studentById(c.studentId)?.name.split(' ')[0]}</span>)}{dayClasses.length > 2 && <span className="more-classes">+{dayClasses.length - 2} more</span>}{dayClasses.length > 0 && <span className="day-total">{dayClasses.reduce((n, c) => n + (c.status === 'Completed' ? c.minutes : 0), 0) / 60}h · {money(dayEarned)}</span>}</button> })}</div></div>}
      {view !== 'Month' && <div className={`calendar-agenda ${view === 'Day' ? 'day-agenda' : ''}`}>{shownDays.map(day => { const key = dateKey(day); const dayClasses = classes.filter(c => c.date === key).sort((a, b) => a.start.localeCompare(b.start)); return <div className="agenda-day" key={key}><button className="agenda-date" onClick={() => setSelected(key)}><b>{new Intl.DateTimeFormat('en', { weekday: 'short' }).format(day)}</b><span>{day.getDate()}</span></button><div className="agenda-items">{dayClasses.length ? dayClasses.map(c => <button className="agenda-class" key={c.id} onClick={() => onEdit(c.id)} style={{ '--student-color': studentById(c.studentId)?.color } as React.CSSProperties}><span>{timeLabel(c.start)} – {timeLabel(c.end)}</span><b>{studentById(c.studentId)?.name}</b><small>{c.subject} · {durationLabel(c.minutes)} · {money(classEarnings(c))}</small></button>) : <button className="agenda-empty" onClick={() => onAdd(key)}>No classes scheduled · Add one</button>}</div></div> })}</div>}
      <div className="calendar-legend">{students.slice(0, 5).map(s => <span key={s.id}><i className="legend-dot" style={{ background: s.color }} />{s.name}</span>)}<span className="legend-upcoming">Upcoming classes</span></div>
    </section>
    <section className="panel selected-day-panel"><div className="panel-heading"><div><h2>{selected === localISO() ? 'Today' : displayDate(selected)}</h2><p>{selectedClasses.length} class{selectedClasses.length === 1 ? '' : 'es'} scheduled</p></div><button className="icon-button" onClick={() => onAdd(selected)} aria-label="Add class"><Plus size={17} /></button></div><div className="selected-day-summary"><div><span>Teaching hours</span><b>{(selectedClasses.filter(c => c.status === 'Completed').reduce((sum, c) => sum + c.minutes, 0) / 60).toFixed(1)}h</b></div><div><span>Earnings</span><b>{money(selectedClasses.reduce((sum, c) => sum + classEarnings(c), 0))}</b></div></div>{selectedClasses.length ? <div className="selected-class-list">{selectedClasses.map(c => <button key={c.id} onClick={() => onEdit(c.id)} className="selected-class-row"><i className="student-color-bar" style={{ background: studentById(c.studentId)?.color }} /><span><b>{studentById(c.studentId)?.name}</b><small>{timeLabel(c.start)} · {c.subject || 'Lesson'}</small></span><ChevronRight size={15} /></button>)}</div> : <EmptyState icon={CalendarDays} title="Nothing planned" text="Click the plus to schedule a class." />}</section></div>
  </div>
}

function PaymentsPage({ students, payments, earnedFor, receivedFor, waivedFor, totalEarned, totalReceived, pendingTotal, onAdd, onEdit, onDelete, onMarkFullyPaid }: {
  students: Student[]; payments: Payment[]; earnedFor: (id: string) => number; receivedFor: (id: string) => number; waivedFor: (id: string) => number; totalEarned: number; totalReceived: number; pendingTotal: number; onAdd: () => void; onEdit: (id: string) => void; onDelete: (id: string) => void; onMarkFullyPaid: (id: string) => void
}) {
  const [filter, setFilter] = useState('all')
  const filtered = [...payments].filter(p => filter === 'all' || p.studentId === filter).sort((a, b) => b.date.localeCompare(a.date))
  return <div className="page-stack"><PageTitle eyebrow="FEES & COLLECTIONS" title="Payments" description="Track every transaction and see outstanding balances by student."><button className="button button-primary" onClick={onAdd}><Plus size={16} /> Record payment</button></PageTitle>
    <div className="summary-cards"><div className="summary-card"><span>Total earned</span><b>{money(totalEarned)}</b><small>From completed classes</small></div><div className="summary-card"><span>Payments received</span><b className="success-text">{money(totalReceived)}</b><small>{payments.length} transactions recorded</small></div><div className="summary-card"><span>Pending balance</span><b className={pendingTotal < 0 ? 'success-text' : 'warning-text'}>{money(pendingTotal)}</b><small>{pendingTotal < 0 ? 'Advance credit across students' : 'Outstanding from all students'}</small></div></div>
    <section className="panel table-panel"><div className="table-toolbar"><div><h2 className="table-heading">Payment history</h2><p className="table-subheading">Edit a transaction to correct the total received and student balance.</p></div><div className="toolbar-filters"><select value={filter} onChange={e => setFilter(e.target.value)}><option value="all">All students</option>{students.map(s => <option value={s.id} key={s.id}>{s.name}</option>)}</select></div></div>
      {filtered.length ? <div className="table-scroll"><table><thead><tr><th>DATE</th><th>STUDENT</th><th>AMOUNT RECEIVED</th><th>METHOD</th><th>REFERENCE</th><th>STUDENT BALANCE</th><th></th></tr></thead><tbody>{filtered.map(p => { const earned = earnedFor(p.studentId); const received = receivedFor(p.studentId); const waived = waivedFor(p.studentId); const balance = roundMoney(earned - received - waived); const status = studentPaymentStatus(earned, received, waived); return <tr key={p.id}><td className="nowrap">{displayDate(p.date)}</td><td><b>{students.find(s => s.id === p.studentId)?.name ?? 'Unknown'}</b></td><td><b className="success-text">{money(p.amount)}</b></td><td><span className="method-cell">{p.method}</span></td><td>{p.reference || '—'}</td><td><span className={`status ${status === 'Paid' ? 'status-paid' : status === 'Partially Paid' ? 'status-partial' : status === 'Advance Paid' ? 'status-advance' : 'status-unpaid'}`}>{status}{balance > 0 ? ` · ${money(balance)} due` : balance < 0 ? ` · ${money(Math.abs(balance))} credit` : ''}</span></td><td><button className="icon-button" title="Edit payment" aria-label="Edit payment" onClick={() => onEdit(p.id)}><Pencil size={15} /></button><button className="icon-button" title="Delete payment" aria-label="Delete payment" onClick={() => onDelete(p.id)}><Trash2 size={15} /></button></td></tr> })}</tbody></table></div> : <EmptyState icon={Wallet} title="No payments recorded" text="Payments will appear here once recorded." action={<button className="button button-primary button-small" onClick={onAdd}><Plus size={14} /> Record a payment</button>} />}
    </section>
    <section className="panel balance-panel"><div className="panel-heading"><div><h2>Student balances</h2><p>Payments received and any agreed fee waivers are reflected here.</p></div></div><div className="balance-list">{students.map(s => { const earned = earnedFor(s.id); const received = receivedFor(s.id); const waived = waivedFor(s.id); const balance = roundMoney(earned - received - waived); return <div className="balance-row" key={s.id}><span className="avatar student-avatar" style={{ background: `${s.color}18`, color: s.color }}>{s.name.split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase()}</span><span className="balance-student"><b>{s.name}</b><small>{money(received)} received{waived > 0 ? ` · ${money(waived)} waived` : ''} of {money(earned)}</small></span><div className="balance-meter"><span style={{ width: `${earned > 0 ? Math.min(100, Math.max(0, (received + waived) / earned * 100)) : 0}%`, background: balance <= 0 ? '#31b88f' : '#f0a343' }} /></div><b className={balance > 0 ? 'warning-text' : 'success-text'}>{balance < 0 ? `${money(Math.abs(balance))} credit` : `${money(balance)} due`}</b>{balance > 0 && <button className="button button-secondary button-small" onClick={() => onMarkFullyPaid(s.id)}>Mark fully paid</button>}</div> })}{!students.length && <EmptyState icon={Users} title="No students yet" text="Add a student to track their balance." />}</div></section>
  </div>
}

function ReportsPage({ students, classes, payments, earnedFor, receivedFor, waivedFor, monthlyData, onCsv }: {
  students: Student[]; classes: ClassRecord[]; payments: Payment[]; earnedFor: (id: string) => number; receivedFor: (id: string) => number; waivedFor: (id: string) => number; monthlyData: { name: string; earnings: number; hours: number; classes: number }[]; onCsv: (options?: { month?: string; studentId?: string }) => void
}) {
  const today = localISO()
  const [range, setRange] = useState('This month')
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`)
  const [to, setTo] = useState(today)
  const [reportMonth, setReportMonth] = useState(today.slice(0, 7))
  const [reportStudent, setReportStudent] = useState('')
  const inRange = (date: string) => {
    const now = new Date(`${today}T00:00:00`)
    if (range === 'Today') return date === today
    if (range === 'This week') { const week = localISO(startOfWeek(now)); return date >= week && date <= today }
    if (range === 'This month') return date.startsWith(today.slice(0, 7))
    if (range === 'Last month') { const last = new Date(now.getFullYear(), now.getMonth() - 1, 1); return date.startsWith(`${last.getFullYear()}-${String(last.getMonth() + 1).padStart(2, '0')}`) }
    if (range === 'This year') return date.startsWith(today.slice(0, 4))
    return (!from || date >= from) && (!to || date <= to)
  }
  const ranged = classes.filter(c => c.status === 'Completed' && inRange(c.date))
  const rangeEarned = ranged.reduce((sum, c) => sum + classEarnings(c), 0)
  const rangeHours = ranged.reduce((sum, c) => sum + c.minutes, 0) / 60
  const rangeReceived = payments.filter(p => inRange(p.date)).reduce((sum, p) => sum + p.amount, 0)
  return <div className="page-stack"><PageTitle eyebrow="INSIGHTS & SUMMARIES" title="Earnings & reports" description="Understand your teaching income and export records for any period."><button className="button button-secondary" onClick={() => window.print()}><FileText size={16} /> Save as PDF</button><button className="button button-primary" onClick={() => onCsv()}><Download size={16} /> Export CSV</button></PageTitle>
    <section className="panel report-filter"><div className="panel-heading"><div><h2>Performance summary</h2><p>Completed lessons only</p></div><div className="toolbar-filters"><select value={range} onChange={e => setRange(e.target.value)}>{['Today', 'This week', 'This month', 'Last month', 'This year', 'Custom range'].map(x => <option key={x}>{x}</option>)}</select>{range === 'Custom range' && <><DateInput label="From date" initialDate={from} onDateChange={setFrom} /><DateInput label="To date" initialDate={to} onDateChange={setTo} /></>}</div></div>
      <div className="report-metrics"><div><span>Fees earned</span><b>{money(rangeEarned)}</b></div><div><span>Hours taught</span><b>{rangeHours.toFixed(1)}h</b></div><div><span>Classes completed</span><b>{ranged.length}</b></div><div><span>Payments received</span><b>{money(rangeReceived)}</b></div></div>
    </section>
    <div className="dashboard-grid report-chart-grid"><section className="panel chart-panel"><div className="panel-heading"><div><h2>Monthly earnings</h2><p>Recent six months</p></div></div><div className="chart-area"><ResponsiveContainer width="100%" height="100%"><BarChart data={monthlyData} margin={{ top: 12, right: 8, left: -18, bottom: 0 }}><CartesianGrid strokeDasharray="3 5" vertical={false} stroke="var(--line)" /><XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: 'var(--muted)', fontSize: 11 }} /><YAxis axisLine={false} tickLine={false} tick={{ fill: 'var(--muted)', fontSize: 11 }} tickFormatter={(v: number) => v > 1000 ? `₹${v / 1000}k` : `₹${v}`} /><Tooltip formatter={(v) => money(Number(v))} /><Bar dataKey="earnings" fill="#7367f0" radius={[5, 5, 0, 0]} barSize={28} /></BarChart></ResponsiveContainer></div></section><section className="panel chart-panel"><div className="panel-heading"><div><h2>Monthly teaching hours</h2><p>Time spent in completed classes</p></div></div><div className="chart-area"><ResponsiveContainer width="100%" height="100%"><AreaChart data={monthlyData} margin={{ top: 12, right: 8, left: -18, bottom: 0 }}><CartesianGrid strokeDasharray="3 5" vertical={false} stroke="var(--line)" /><XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: 'var(--muted)', fontSize: 11 }} /><YAxis axisLine={false} tickLine={false} tick={{ fill: 'var(--muted)', fontSize: 11 }} /><Tooltip formatter={(v) => `${v} hours`} /><Area dataKey="hours" stroke="#28b8a7" fill="#28b8a722" strokeWidth={2.5} /></AreaChart></ResponsiveContainer></div></section></div>
      <section className="panel table-panel"><div className="panel-heading report-table-heading"><div><h2>Student-wise breakdown</h2><p>Lifetime totals per student</p></div><div className="report-export-controls"><input type="month" aria-label="Report month" value={reportMonth} onChange={e => setReportMonth(e.target.value)} /><select aria-label="Report student" value={reportStudent} onChange={e => setReportStudent(e.target.value)}><option value="">All students</option>{students.map(s => <option value={s.id} key={s.id}>{s.name}</option>)}</select><button className="button button-secondary button-small" onClick={() => onCsv({ month: reportMonth, studentId: reportStudent || undefined })}><Download size={14} /> Monthly class report</button></div></div>
      {students.length ? <div className="table-scroll"><table><thead><tr><th>STUDENT</th><th>CLASSES</th><th>TEACHING HOURS</th><th>TOTAL EARNED</th><th>PAYMENTS RECEIVED</th><th>PENDING BALANCE</th></tr></thead><tbody>{students.map(s => { const own = classes.filter(c => c.studentId === s.id && c.status === 'Completed'); const balance = roundMoney(earnedFor(s.id) - receivedFor(s.id) - waivedFor(s.id)); return <tr key={s.id}><td><span className="student-name-cell"><i className="legend-dot" style={{ background: s.color }} />{s.name}</span></td><td>{own.length}</td><td>{(own.reduce((sum, c) => sum + c.minutes, 0) / 60).toFixed(1)}h</td><td><b>{money(earnedFor(s.id))}</b></td><td className="success-text">{money(receivedFor(s.id))}</td><td className={balance > 0 ? 'warning-text' : ''}>{money(balance)}</td></tr> })}</tbody></table></div> : <EmptyState icon={Activity} title="No report data yet" text="Add students and log classes to build your reports." />}
    </section>
  </div>
}

function SettingsPage({ data, dark, setDark, onName, onSignOut, onExport, onImport }: { data: AppData; dark: boolean; setDark: (value: boolean) => void; onName: (name: string) => Promise<void>; onSignOut: () => Promise<void>; onExport: () => void; onImport: (file?: File) => void }) {
  const [name, setName] = useState(data.settings.teacherName)
  const [logoutError, setLogoutError] = useState('')
  const [loggingOut, setLoggingOut] = useState(false)
  const logout = async () => {
    setLoggingOut(true); setLogoutError('')
    try { await onSignOut() } catch (error) { console.error('Unable to sign out.', error); setLogoutError('Sign out failed. Please try again.') }
    finally { setLoggingOut(false) }
  }
  return <div className="page-stack"><PageTitle eyebrow="PREFERENCES" title="Settings" description="Personalize how TutorLog works for you." />
    <section className="panel settings-panel"><div className="settings-section"><div className="settings-copy"><h2>Account</h2><p>Your account is private. Each teacher account has separate records.</p></div><div className="settings-control account-control"><span className="account-private-label"><LockKeyhole size={15} /> Username and password sign-in</span><button className="button button-secondary" disabled={loggingOut} onClick={() => void logout()}><LogOut size={15} />{loggingOut ? 'Signing out…' : 'Sign out'}</button>{logoutError && <span className="error-text">{logoutError}</span>}</div></div>
      <div className="settings-section"><div className="settings-copy"><h2>Teacher profile</h2><p>Your name appears in your personal workspace.</p></div><div className="settings-control name-control"><label htmlFor="teacher-name">Display name</label><div className="inline-edit"><input id="teacher-name" value={name} onChange={e => setName(e.target.value)} placeholder="Your name" /><button className="button button-primary button-small" onClick={() => void onName(name.trim() || 'Teacher')}>Save</button></div></div></div>
      <div className="settings-section"><div className="settings-copy"><h2>Appearance</h2><p>Choose a comfortable theme for your workspace.</p></div><div className="settings-control"><button className="theme-option" onClick={() => setDark(!dark)}><span className="theme-option-icon">{dark ? <Moon size={18} /> : <Sun size={18} />}</span><span><b>{dark ? 'Dark mode' : 'Light mode'}</b><small>Click to switch appearance</small></span><span className={`toggle${dark ? ' on' : ''}`}><i /></span></button></div></div>
      <div className="settings-section"><div className="settings-copy"><h2>Regional preferences</h2><p>Your dates and times use your device’s local timezone.</p></div><div className="settings-control settings-prefs"><label>Currency <select defaultValue="INR"><option value="INR">Indian Rupee (₹)</option></select></label><label>Timezone <select defaultValue="local"><option value="local">Device local time</option><option value="Asia/Kolkata">Asia/Kolkata (IST)</option></select></label><label>Date format <select defaultValue="dd"><option value="dd">DD/MM/YYYY</option></select></label><p className="form-hint">Currency, timezone and date preferences are currently fixed to Indian defaults.</p></div></div>
      <div className="settings-section"><div className="settings-copy"><h2>Data backup</h2><p>Your records are stored in your Supabase account. Download a portable backup or restore a previous one.</p></div><div className="settings-control backup-actions"><button className="button button-secondary" onClick={onExport}><Download size={16} /> Download backup</button><label className="button button-secondary file-button"><Upload size={16} /> Restore backup<input type="file" accept="application/json,.json" onChange={e => { void onImport(e.target.files?.[0]); e.currentTarget.value = '' }} /></label></div></div>
      <div className="local-notice"><span className="storage-dot" /><div><b>Account-isolated cloud storage</b><span>Your records sync through Supabase. Row-level security restricts students, classes and payments to the signed-in teacher account.</span></div></div>
    </section>
  </div>
}

function StudentProfile({ student, classes, payments, earned, received, waived, onBack, onEdit, onLogClass, onPayment, onEditPayment, onMarkFullyPaid, onCopy }: {
  student: Student; classes: ClassRecord[]; payments: Payment[]; earned: number; received: number; waived: number; onBack: () => void; onEdit: () => void; onLogClass: () => void; onPayment: () => void; onEditPayment: (id: string) => void; onMarkFullyPaid: () => void; onCopy: (c: ClassRecord) => void
}) {
  const due = roundMoney(earned - received - waived)
  const completed = classes.filter(c => c.status === 'Completed')
  return <div className="page-stack"><button className="back-link" onClick={onBack}><ArrowLeft size={16} /> Back to students</button>
    <div className="profile-heading"><div className="profile-identity"><span className="avatar profile-avatar" style={{ background: `${student.color}18`, color: student.color }}>{student.name.split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase()}</span><div><span className={`status status-${student.status.toLowerCase()}`}>{student.status}</span><h1>{student.name}</h1><p>{[student.grade, student.curriculum, student.subjects].filter(Boolean).join(' · ') || 'Student profile'}</p></div></div><div className="title-actions"><button className="button button-secondary" onClick={onEdit}><Pencil size={15} /> Edit student</button><button className="button button-secondary" onClick={onPayment}><CircleDollarSign size={15} /> Record payment</button>{due > 0 && <button className="button button-secondary" onClick={onMarkFullyPaid}><Check size={15} /> Mark fully paid</button>}<button className="button button-primary" onClick={onLogClass}><Plus size={15} /> Log class</button></div></div>
    <div className="metrics-grid profile-metrics"><MetricCard label="Hourly rate" value={money(student.rate)} note="Current rate" icon={CircleDollarSign} tone="violet" /><MetricCard label="Classes attended" value={String(completed.length)} note="Completed lessons" icon={BookOpen} tone="blue" /><MetricCard label="Teaching hours" value={`${(completed.reduce((sum, c) => sum + c.minutes, 0) / 60).toFixed(1)}h`} note="Total completed hours" icon={Clock3} tone="teal" /><MetricCard label="Total earnings" value={money(earned)} note={`${money(received)} received${waived ? ` · ${money(waived)} waived` : ''}`} icon={Wallet} tone="green" /><MetricCard label="Balance" value={money(due)} note={due < 0 ? 'Advance credit' : due > 0 ? 'Pending payment' : 'All settled'} icon={Activity} tone="orange" /></div>
    <div className="profile-grid"><section className="panel info-panel"><div className="panel-heading"><div><h2>Student information</h2><p>Profile and contact details</p></div></div><div className="info-list">{[['Parent / guardian', student.parent], ['Contact number', student.phone], ['Joined', displayDate(student.joined)], ['Class / grade', student.grade], ['Curriculum / board', student.curriculum], ['Subjects', student.subjects], ['Notes', student.notes]].map(([label, value]) => <div key={label}><span>{label}</span><b>{value || '—'}</b></div>)}</div></section>
      <section className="panel profile-history"><div className="panel-heading"><div><h2>Class history</h2><p>All lessons for {student.name.split(' ')[0]}</p></div></div>{classes.length ? <div className="compact-history">{[...classes].sort((a, b) => `${b.date}T${b.start}`.localeCompare(`${a.date}T${a.start}`)).map(c => <div className="compact-class" key={c.id}><div className="class-date"><b>{new Date(`${c.date}T00:00:00`).getDate()}</b><span>{new Intl.DateTimeFormat('en', { month: 'short' }).format(new Date(`${c.date}T00:00:00`))}</span></div><div className="compact-class-info"><b>{c.subject || 'Lesson'}</b><span>{timeLabel(c.start)} · {durationLabel(c.minutes)}</span><small>{c.topics || 'No topics added'}</small></div><span className={`status status-${c.status.toLowerCase()}`}>{c.status}</span><b>{money(classEarnings(c))}</b><button className="icon-button" title="Copy summary" onClick={() => onCopy(c)}><Copy size={15} /></button></div>)}</div> : <EmptyState icon={BookOpen} title="No classes yet" text="Log a class to begin this student's history." action={<button className="button button-primary button-small" onClick={onLogClass}><Plus size={14} /> Log class</button>} />}</section>
      <section className="panel profile-payments"><div className="panel-heading"><div><h2>Payment history</h2><p>Recorded transactions</p></div><button className="text-button" onClick={onPayment}><Plus size={14} /> Add payment</button></div>{payments.length ? [...payments].sort((a, b) => b.date.localeCompare(a.date)).map(p => <div className="payment-history-row" key={p.id}><span className="payment-icon"><CircleDollarSign size={16} /></span><span><b>{displayDate(p.date)}</b><small>{p.method}{p.reference ? ` · ${p.reference}` : ''}</small></span><b className="success-text">+{money(p.amount)}</b><button className="icon-button" title="Edit payment" aria-label="Edit payment" onClick={() => onEditPayment(p.id)}><Pencil size={14} /></button></div>) : <EmptyState icon={Wallet} title="No payments recorded" text="Payments for this student will appear here." />}</section></div>
  </div>
}

function ClassDetailModal({ record, student, onCopy, onEdit, onClose }: { record: ClassRecord; student?: Student; onCopy: (record: ClassRecord) => void; onEdit: () => void; onClose: () => void }) {
  const topicList = record.topics.split(/\r?\n/).map(line => line.replace(/^\s*[-•]\s*/, '').trim()).filter(Boolean)
  return <div className="modal class-detail-modal"><div className="modal-heading"><div><div className="eyebrow">CLASS DETAILS</div><h2>{student?.name ?? 'Unknown student'} · {record.subject || 'Lesson'}</h2><p>{displayDate(record.date)} · {timeLabel(record.start)} – {timeLabel(record.end)}</p></div><button className="icon-button" onClick={onClose} aria-label="Close"><X size={18} /></button></div><div className="detail-meta"><span className={`status status-${record.status.toLowerCase()}`}>{record.status}</span><span>{durationLabel(record.minutes)}</span>{record.status === 'Completed' && <b>{money(classEarnings(record))}</b>}</div><div className="detail-block"><h3>Topics covered</h3>{topicList.length ? <ul>{topicList.map((topic, index) => <li key={`${topic}-${index}`}>{topic}</li>)}</ul> : <p>No topics recorded.</p>}</div>{record.homework && <div className="detail-block"><h3>Homework</h3><p>{record.homework}</p></div>}{record.remarks && <div className="detail-block"><h3>Teacher’s remarks</h3><p>{record.remarks}</p></div>}<div className="detail-rate">Hourly rate at this class <b>{money(record.rate)} / hour</b></div><div className="modal-footer"><button className="button button-secondary" onClick={() => onCopy(record)}><Copy size={15} /> Copy class summary</button><button className="button button-primary" onClick={onEdit}><Pencil size={15} /> Edit class</button></div></div>
}

function StudentModal({ student, onSave, onClose }: { student?: Student; onSave: (event: React.FormEvent<HTMLFormElement>) => void; onClose: () => void }) {
  return <div className="modal modal-wide"><div className="modal-heading"><div><h2>{student ? 'Edit student' : 'Add a student'}</h2><p>Keep their tuition details and rate in one place.</p></div><button className="icon-button" onClick={onClose} aria-label="Close"><X size={18} /></button></div><form onSubmit={onSave}><div className="form-grid"><label className="full-field">Student name <em>*</em><input autoFocus name="name" required defaultValue={student?.name} placeholder="e.g. Aanya Sharma" /></label><label>Class / grade<input name="grade" defaultValue={student?.grade} placeholder="e.g. Grade 8" /></label><label>Curriculum / board<input name="curriculum" defaultValue={student?.curriculum} placeholder="e.g. CBSE" /></label><label>Subjects taught<input name="subjects" defaultValue={student?.subjects} placeholder="e.g. Mathematics, Science" /></label><label>Payment per hour (₹) <em>*</em><input name="rate" type="number" min="1" step="0.01" required defaultValue={student?.rate} placeholder="e.g. 500" /></label><label>Parent / guardian<input name="parent" defaultValue={student?.parent} placeholder="Optional" /></label><label>Contact number<input name="phone" type="tel" defaultValue={student?.phone} placeholder="Optional" /></label><label>Joining date<DateInput name="joined" initialDate={student?.joined ?? localISO()} /></label><label>Status<select name="status" defaultValue={student?.status ?? 'Active'}><option>Active</option><option>Inactive</option></select></label><label className="full-field">Additional notes<textarea name="notes" rows={3} defaultValue={student?.notes} placeholder="Anything helpful to remember…" /></label></div><div className="modal-footer"><span className="form-required"><em>*</em> Required fields</span><button type="button" className="button button-secondary" onClick={onClose}>Cancel</button><button className="button button-primary" type="submit">{student ? 'Save changes' : 'Add student'}</button></div></form></div>
}

function ClassModal({ students, record, defaultStudentId, defaultDate, onSave, onOpenBulk, onClose }: { students: Student[]; record?: ClassRecord; defaultStudentId?: string; defaultDate: string; onSave: (event: React.FormEvent<HTMLFormElement>) => void; onOpenBulk: () => void; onClose: () => void }) {
  const selectedInitial = students.find(s => s.id === (record?.studentId ?? defaultStudentId)) ?? students[0]
  const [studentId, setStudentId] = useState(selectedInitial?.id ?? '')
  const [rate, setRate] = useState(record?.rate ?? selectedInitial?.rate ?? 0)
  const [start, setStart] = useState(record?.start ?? '16:00')
  const [end, setEnd] = useState(record?.end ?? '17:00')
  const [minutes, setMinutes] = useState(record?.minutes ?? 60)
  const [status, setStatus] = useState<ClassStatus>(record?.status ?? 'Completed')
  const [date, setDate] = useState(record?.date ?? defaultDate)
  const selected = students.find(s => s.id === studentId)
  const earnings = (status === 'Completed' ? minutes / 60 * rate : 0)
  const setTime = (which: 'start' | 'end', value: string) => {
    if (which === 'start') setStart(value); else setEnd(value)
    const nextStart = which === 'start' ? value : start
    const nextEnd = which === 'end' ? value : end
    if (nextStart && nextEnd && nextEnd > nextStart) { const [sh, sm] = nextStart.split(':').map(Number); const [eh, em] = nextEnd.split(':').map(Number); setMinutes(eh * 60 + em - sh * 60 - sm) }
  }
  if (!students.length) return <div className="modal"><div className="modal-heading"><div><h2>Add a student first</h2><p>Every class is linked to a student profile.</p></div><button className="icon-button" onClick={onClose}><X size={18} /></button></div><div className="callout"><Users size={18} /> Open Students and add a student to begin.</div><div className="modal-footer"><button className="button button-primary" onClick={onClose}>Got it</button></div></div>
  return <div className="modal modal-wide"><div className="modal-heading"><div><h2>{record ? 'Edit class' : 'Log a class'}</h2><p>Duration and class earnings update automatically.</p></div><div className="modal-heading-actions">{!record && <button type="button" className="button button-secondary button-small" onClick={onOpenBulk}><Clipboard size={14} /> Bulk add</button>}<button className="icon-button" onClick={onClose} aria-label="Close"><X size={18} /></button></div></div><form onSubmit={onSave}><div className="form-grid"><label>Student name <em>*</em><select name="studentId" value={studentId} onChange={e => { setStudentId(e.target.value); setRate(students.find(s => s.id === e.target.value)?.rate ?? 0) }} required>{students.map(s => <option value={s.id} key={s.id}>{s.name}</option>)}</select></label><label>Date <em>*</em><DateInput name="date" required initialDate={date} onDateChange={setDate} /><small className="field-note">Filed under {monthYearLabel(date) || 'the selected month'} in class history.</small></label><label>Start time <em>*</em><input name="start" type="time" required value={start} onChange={e => setTime('start', e.target.value)} /></label><label>End time <em>*</em><input name="end" type="time" required value={end} onChange={e => setTime('end', e.target.value)} /></label><label>Duration (minutes) <em>*</em><input name="minutes" type="number" min="1" step="1" required value={minutes} onChange={e => setMinutes(Number(e.target.value))} /><small className="field-note">Calculated from the start and end times. You can adjust it.</small></label><label>Subject<input name="subject" defaultValue={record?.subject ?? selected?.subjects.split(',')[0]?.trim()} placeholder="e.g. Mathematics" /></label><label>Hourly rate (₹)<input name="rate" type="number" min="0.01" step="0.01" required value={rate} readOnly /><small className="field-note">Saved with this class even if the student’s rate changes later.</small></label><label>Class status<select name="status" value={status} onChange={e => setStatus(e.target.value as ClassStatus)}><option>Completed</option><option>Scheduled</option><option>Cancelled</option></select></label><label className="full-field">Topics covered<textarea name="topics" rows={3} defaultValue={record?.topics} placeholder={'One topic per line, for example:\nIntroduction to ratios\nPractice questions'} /></label><label className="full-field">Homework assigned<textarea name="homework" rows={2} defaultValue={record?.homework} placeholder="Optional" /></label><label className="full-field">Teacher’s remarks<textarea name="remarks" rows={2} defaultValue={record?.remarks} placeholder="Optional" /></label></div><div className="earnings-preview"><span><Clock3 size={16} /> {durationLabel(minutes)} × {money(rate)}/hr</span><b>Class earnings <strong>{money(earnings)}</strong></b></div><div className="modal-footer"><span className="form-required"><em>*</em> Required fields</span><button type="button" className="button button-secondary" onClick={onClose}>Cancel</button><button className="button button-primary" type="submit">{record ? 'Save changes' : 'Save class'}</button></div></form></div>
}

function PaymentModal({ students, payment, onSave, onClose }: { students: Student[]; payment?: Payment; onSave: (event: React.FormEvent<HTMLFormElement>) => void; onClose: () => void }) {
  return <div className="modal"><div className="modal-heading"><div><h2>{payment ? 'Edit payment' : 'Record payment'}</h2><p>{payment ? 'Correct the transaction details. Totals and balances recalculate automatically.' : 'Add a transaction to the student’s payment history.'}</p></div><button className="icon-button" onClick={onClose} aria-label="Close"><X size={18} /></button></div>{!students.length ? <><div className="callout"><Users size={18} /> Add a student before recording payments.</div><div className="modal-footer"><button className="button button-primary" onClick={onClose}>Got it</button></div></> : <form onSubmit={onSave}><div className="form-grid"><label className="full-field">Student name <em>*</em><select name="studentId" required defaultValue={payment?.studentId ?? students[0]?.id}>{students.map(s => <option value={s.id} key={s.id}>{s.name}</option>)}</select></label><label>Payment date <em>*</em><DateInput name="date" required initialDate={payment?.date ?? localISO()} /></label><label>Amount received (₹) <em>*</em><input name="amount" type="number" min="0.01" step="0.01" required defaultValue={payment?.amount} placeholder="e.g. 2000" /></label><label>Payment method<select name="method" defaultValue={payment?.method ?? 'UPI'}><option>UPI</option><option>Cash</option><option>Bank Transfer</option><option>Other</option></select></label><label>Payment reference<input name="reference" defaultValue={payment?.reference} placeholder="Transaction ID (optional)" /></label><label className="full-field">Notes<textarea name="notes" rows={3} defaultValue={payment?.notes} placeholder="Optional" /></label></div><div className="modal-footer"><button type="button" className="button button-secondary" onClick={onClose}>Cancel</button><button type="submit" className="button button-primary">{payment ? 'Save changes' : 'Save payment'}</button></div></form>}</div>
}

function SettlementModal({ settlement, onSave, onClose }: {
  settlement: Settlement
  onSave: (entry: SettlementEntry) => Promise<void>
  onClose: () => void
}) {
  const { student, balance, received, dashboardReceived } = settlement
  const [choice, setChoice] = useState<'waive' | 'collect' | 'custom' | null>(null)
  const [customAmount, setCustomAmount] = useState('')
  const [waiveRest, setWaiveRest] = useState(true)
  const [saving, setSaving] = useState(false)
  const amount = choice === 'collect' ? balance : choice === 'custom' ? roundMoney(Number(customAmount)) : 0
  const waiveRemainder = choice === 'waive' || (choice === 'custom' && waiveRest)
  const validAmount = choice !== 'custom' || (amount > 0 && amount <= balance)
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!choice || !validAmount || saving) return
    const values = new FormData(event.currentTarget)
    setSaving(true)
    try {
      await onSave({ amount, waiveRemainder, date: String(values.get('date') ?? ''), method: String(values.get('method') ?? '') })
    } finally {
      setSaving(false)
    }
  }

  return <div className="modal" role="dialog" aria-modal="true" aria-labelledby="settlement-title">
    <div className="modal-heading">
      <div><h2 id="settlement-title">Settle {student.name}’s balance</h2><p>{money(received)} already received · {money(balance)} due</p></div>
      <button className="icon-button" onClick={onClose} disabled={saving} aria-label="Close"><X size={18} /></button>
    </div>
    <form onSubmit={submit}>
      <fieldset className="settlement-choices" disabled={saving}>
        <legend>How much more did you receive?</legend>
        <label>
          <input type="radio" name="settlementChoice" checked={choice === 'waive'} onChange={() => setChoice('waive')} />
          <span><b>No additional payment — waive {money(balance)}</b><small>Dashboard payments received will stay at {money(dashboardReceived)}.</small></span>
        </label>
        <label>
          <input type="radio" name="settlementChoice" checked={choice === 'collect'} onChange={() => setChoice('collect')} />
          <span><b>I received the remaining {money(balance)}</b><small>Dashboard payments received will increase to {money(dashboardReceived + balance)}.</small></span>
        </label>
        <label>
          <input type="radio" name="settlementChoice" checked={choice === 'custom'} onChange={() => setChoice('custom')} />
          <span><b>I received a different amount</b></span>
        </label>
      </fieldset>
      {(choice === 'collect' || choice === 'custom') && <div className="form-grid settlement-fields">
        {choice === 'custom' && <label className="full-field">Additional amount received (₹)
          <input type="number" min="0.01" max={balance} step="0.01" required value={customAmount} onChange={e => setCustomAmount(e.target.value)} />
        </label>}
        <label>Payment date<DateInput name="date" required initialDate={localISO()} /></label>
        <label>Payment method<select name="method" defaultValue="UPI"><option>UPI</option><option>Cash</option><option>Bank Transfer</option><option>Other</option></select></label>
        {choice === 'custom' && validAmount && amount < balance && <label className="settlement-waive full-field">
          <input type="checkbox" checked={waiveRest} onChange={e => setWaiveRest(e.target.checked)} />
          <span>Waive the remaining {money(balance - amount)}</span>
        </label>}
      </div>}
      {choice && validAmount && <p className="callout settlement-note" aria-live="polite">
        {choice === 'custom' && <>Dashboard payments received will be {money(dashboardReceived + amount)}. </>}
        {student.name}’s balance after saving will be {money(waiveRemainder ? 0 : balance - amount)}.
      </p>}
      <div className="modal-footer">
        <button type="button" className="button button-secondary" onClick={onClose} disabled={saving}>Cancel</button>
        <button type="submit" className="button button-primary" disabled={saving || !choice || !validAmount}>{saving ? 'Saving…' : 'Save settlement'}</button>
      </div>
    </form>
  </div>
}

type ParsedSummary = ReturnType<typeof parseBulkTimeRanges>[number] & { subject: string; topics: string; raw: string }
function DateInput({ name, label, initialDate = '', required, onDateChange }: {
  name?: string
  label?: string
  initialDate?: string
  required?: boolean
  onDateChange?: (isoDate: string) => void
}) {
  const [text, setText] = useState(() => initialDate ? displayDate(initialDate) : '')
  const inputRef = useRef<HTMLInputElement>(null)
  const pickerRef = useRef<HTMLInputElement>(null)
  const parse = (value: string) => /^\d{2}\/\d{2}\/[1-9]\d{3}$/.test(value) ? parseSummaryDate(value) : ''
  const formatted = text.trim()
  const isoDate = parse(formatted)
  const update = (value: string) => {
    setText(value)
    const trimmed = value.trim()
    const parsed = parse(trimmed)
    inputRef.current?.setCustomValidity(!parsed && (trimmed || required) ? 'Enter a valid date in DD/MM/YYYY format.' : '')
    if (parsed || !trimmed) onDateChange?.(parsed)
  }

  return <span className="date-field">
    <input ref={inputRef} type="text" value={text} onChange={event => update(event.target.value)}
      placeholder="DD/MM/YYYY" aria-label={label} aria-invalid={Boolean(formatted && !isoDate)} required={required}
      title="DD/MM/YYYY" autoComplete="off" />
    {name && <input type="hidden" name={name} value={isoDate} />}
    {'showPicker' in HTMLInputElement.prototype && <>
      <input ref={pickerRef} className="date-picker-native" type="date" tabIndex={-1} aria-hidden="true"
        value={isoDate} onChange={event => update(event.target.value ? displayDate(event.target.value) : '')} />
      <button type="button" className="date-picker-button" aria-label={label ? `Choose ${label.toLowerCase()}` : 'Choose date'}
        onClick={() => pickerRef.current?.showPicker()}><CalendarDays size={14} /></button>
    </>}
  </span>
}

function parseSummaryDate(value: string) {
  const match = value.trim().match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/)
  if (!match) return ''
  const day = Number(match[1]); const month = Number(match[2]); let year = Number(match[3])
  if (year < 100) year += year >= 70 ? 1900 : 2000
  const date = new Date(year, month - 1, day)
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return ''
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}
function parseDuration(value: string) {
  const text = value.toLowerCase().trim()
  const clock = text.match(/^(\d+):(\d{2})$/)
  if (clock) return Number(clock[1]) * 60 + Number(clock[2])
  let minutes = 0; let found = false
  const pattern = /(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?|m)\b/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(text))) {
    found = true; const amount = Number(match[1])
    minutes += /^(h|hr|hrs|hour|hours)$/.test(match[2]) ? amount * 60 : amount
  }
  if (!found && /^\d+(?:\.\d+)?$/.test(text)) minutes = Number(text) * 60
  return Number.isInteger(minutes) && minutes > 0 ? minutes : 0
}
function cleanWhatsAppText(value: string) {
  return value.replace(/\r\n?/g, '\n').split('\n').map(line => line
    // Pasted text can contain literal HTML references for spaces.
    .replace(/&(?:nbsp|#0*(?:32|160)|#x0*(?:20|a0));/gi, ' ')
    .replace(/\\([*_~])/g, '$1')
    .replace(/^\s*\[[^\]\r\n]+\]\s*~?[^:\r\n]+:\s*/u, '')
    .replace(/\\+\s*$/, '')
    .replace(/\*/g, '')
    .trimEnd()).join('\n')
}
function parseBulkText(value: string, studentSubjects = ''): ParsedSummary[] {
  const cleaned = cleanWhatsAppText(value)
  const blocks = cleaned.split(/(?=^\s*Date\s*:)/im).map(block => block.trim()).filter(Boolean)
  return blocks.flatMap(raw => {
    const dateText = raw.match(/^\s*Date\s*:\s*(.+)$/im)?.[1]?.trim() ?? ''
    const timeText = raw.match(/^\s*Time\s*:\s*(.+)$/im)?.[1]?.trim() ?? ''
    const durationText = raw.match(/^\s*Duration\s*:\s*(.+)$/im)?.[1]?.trim() ?? ''
    const explicitSubject = raw.match(/^\s*Subject\s*:\s*(.+)$/im)?.[1]?.trim() ?? ''
    const ranges = parseBulkTimeRanges(timeText, parseSummaryDate(dateText))
    const duration = parseDuration(durationText)
    const lines = raw.split(/\r?\n/)
    const topicIndex = lines.findIndex(line => /^\s*Topics\s+Covered\s*:?/i.test(line))
    const topicHeader = topicIndex < 0 ? '' : lines[topicIndex].replace(/^\s*Topics\s+Covered\s*:?\s*/i, '').trim()
    const topicLines = topicIndex < 0 ? [] : [topicHeader, ...lines.slice(topicIndex + 1)].map(line => line.replace(/^\s*[-•]\s*/, '').trim()).filter(Boolean)
    const subjectList = studentSubjects.split(/[,;|]/).map(subject => subject.trim()).filter(Boolean)
    const compact = (text: string) => text.toLocaleLowerCase().replace(/[^a-z0-9]/g, '')
    const firstTopic = topicLines[0] ?? ''
    const configuredSubject = subjectList.some(subject => compact(subject) === compact(firstTopic))
    const recognizableSubject = /^(maths?|mathematics|histor(?:y)?andcivics|history|civics|computer(?:science)?|science|english|physics|chemistry|biology|geography|socialstudies|socialscience|economics|accountancy|commerce|hindi|malayalam|sanskrit)$/i.test(compact(firstTopic))
    const inferredSubject = !explicitSubject && (configuredSubject || recognizableSubject) ? firstTopic : ''
    const subject = explicitSubject || inferredSubject
    const topics = (inferredSubject ? topicLines.slice(1) : topicLines).join('\n')
    return ranges.map(range => {
      // A duration on a single lesson can override its elapsed time. With
      // several lessons, bill each interval once and exclude the breaks.
      const minutes = ranges.length === 1 && durationText ? duration : range.minutes
      const error = !range.date ? 'Enter a class date in DD/MM/YYYY format.' : range.error || (!minutes ? 'Duration is invalid.' : '')
      return { ...range, minutes, subject, topics, error, raw }
    })
  })
}

function BulkModal({ students, classes, onSave, onClose }: { students: Student[]; classes: ClassRecord[]; onSave: (records: ClassRecord[]) => Promise<boolean>; onClose: () => void }) {
  const [text, setText] = useState('')
  const [studentId, setStudentId] = useState(students[0]?.id ?? '')
  const [subject, setSubject] = useState('')
  const [status, setStatus] = useState<ClassStatus>('Completed')
  const student = students.find(s => s.id === studentId)
  const parsed = useMemo(() => parseBulkText(text, student?.subjects ?? ''), [text, student?.subjects])
  const valid = parsed.filter(p => !p.error)
  const duplicateCount = valid.filter((p, index) => classes.some(c => c.studentId === studentId && c.date === p.date && c.start === p.start && c.status !== 'Cancelled') || valid.slice(0, index).some(prev => prev.date === p.date && prev.start === p.start)).length
  const [saving, setSaving] = useState(false)
  const add = async () => {
    if (!student || !valid.length) return
    if (duplicateCount && !window.confirm(`${duplicateCount} class${duplicateCount > 1 ? 'es match' : ' matches'} an existing class or duplicate in this paste. Skip those and add the rest?`)) return
    const seen = new Set<string>()
    const records = valid.filter(p => {
      const key = `${p.date}|${p.start}`
      if (seen.has(key) || classes.some(c => c.studentId === studentId && c.date === p.date && c.start === p.start && c.status !== 'Cancelled')) return false
      seen.add(key); return true
    }).map(p => ({ id: uid(), createdAt: new Date().toISOString(), studentId, date: p.date, start: p.start, end: p.end, minutes: p.minutes, subject: p.subject || subject, topics: p.topics, homework: '', remarks: '', rate: student.rate, status }))
    if (records.some((record, i) => classes.some(c => c.date === record.date && c.status !== 'Cancelled' && c.start < record.end && c.end > record.start) || records.slice(0, i).some(c => c.date === record.date && c.start < record.end && c.end > record.start))) {
      if (!window.confirm('Some pasted classes overlap other classes. Add the valid classes anyway?')) return
    }
    setSaving(true)
    await onSave(records)
    setSaving(false)
  }
  if (!students.length) return <div className="modal modal-wide"><div className="modal-heading"><div><h2>Bulk add classes</h2><p>Add a student profile before importing classes.</p></div><button className="icon-button" onClick={onClose}><X size={18} /></button></div><div className="callout"><Users size={18} /> No students available.</div><div className="modal-footer"><button className="button button-primary" onClick={onClose}>Got it</button></div></div>
  return <div className="modal modal-wide bulk-modal"><div className="modal-heading"><div><h2>Bulk add from WhatsApp</h2><p>Paste WhatsApp messages directly. Timestamps, sender names, and asterisks are cleaned automatically.</p></div><button className="icon-button" onClick={onClose} aria-label="Close"><X size={18} /></button></div>
    <div className="bulk-controls"><label>Student <select value={studentId} onChange={e => setStudentId(e.target.value)}>{students.map(s => <option value={s.id} key={s.id}>{s.name}</option>)}</select></label><label>Default subject <input value={subject} onChange={e => setSubject(e.target.value)} placeholder="Used if no subject is detected" /></label><label>Status <select value={status} onChange={e => setStatus(e.target.value as ClassStatus)}><option>Completed</option><option>Scheduled</option><option>Cancelled</option></select></label></div>
    <label className="bulk-label">Paste class summaries<textarea autoFocus value={text} onChange={e => setText(e.target.value)} rows={12} placeholder={'[18/11, 8:04 pm] ~Abhijith: Date : *18/11/2026*\nTime : *7:00 PM- 8:00 PM*\nDuration : *1 hour*\nTopics covered:\nHistor and Civics\nChapter 8 - The Mughal Empire\n* Babur\n* Conquest of India\n\n[18/11, 9:32 pm] ~Abhijith: Date : *18/11/2026*\nTime : *8:30 PM- 9:30 PM*\nDuration : *1 hour*\nTopics covered:\nMathematics\nExercise 8 A'} /></label>
    <div className="bulk-preview">{parsed.length ? <><div className="preview-heading"><b>{parsed.length} {parsed.length === 1 ? 'class' : 'classes'} detected</b><span>{valid.length} ready · {parsed.length - valid.length} need attention{duplicateCount ? ` · ${duplicateCount} possible duplicates` : ''}</span></div><div className="preview-list">{parsed.map((p, i) => <div className={`preview-row${p.error ? ' invalid' : ''}`} key={`${p.raw}-${i}`}><span className="preview-index">{p.error ? <X size={13} /> : <Check size={13} />}</span><span><b>{p.date ? displayDate(p.date) : 'Date not recognized'}</b><small>{p.subject || subject ? `Subject: ${p.subject || subject} · ` : ''}{p.date ? `Class month: ${monthYearLabel(p.date)} · ` : ''}{p.start && p.end ? `${timeLabel(p.start)} – ${timeLabel(p.end)}${p.hasZone ? ' IST' : ''} · ` : ''}{p.minutes ? durationLabel(p.minutes) : ''}{p.topics ? ` · ${p.topics.split('\n').length} topic${p.topics.includes('\n') ? 's' : ''}` : ''}</small>{p.error && <small className="error-text">{p.error}</small>}</span><b>{p.error ? 'Fix format' : `${money((p.minutes / 60) * (status === 'Completed' ? student?.rate ?? 0 : 0))}`}</b></div>)}</div></> : <div className="bulk-empty"><Clipboard size={17} /> Paste WhatsApp class messages here. Each message’s Date line starts a new class.</div>}</div>
    <div className="bulk-format-note"><b>Expected format</b><code>Date: 27/03/26<br />Time: 7:00 pm to 8:00 pm and 8:45 to 9:45 pm IST<br />Topics Covered:<br />- Introduction to ratios</code><span>Join sessions on the same date with “and”. Each becomes a class with its own duration and the topics from that message. Times labeled IST, UTC, GMT, or a numeric offset are saved in India time.</span></div>
    <div className="modal-footer"><span className="form-required">{valid.length ? `${valid.length} class${valid.length === 1 ? '' : 'es'} ready to add` : 'Paste at least one valid class'}</span><button className="button button-secondary" onClick={onClose}>Cancel</button><button className="button button-primary" disabled={!valid.length || saving} onClick={() => void add()}>{saving ? 'Saving…' : <><Plus size={15} /> Add {valid.length || ''} {valid.length === 1 ? 'class' : 'classes'}</>}</button></div>
  </div>
}

export default App
