import { useState } from 'react'
import type { FormEvent } from 'react'
import { GraduationCap, LoaderCircle, LockKeyhole, UserRound } from 'lucide-react'
import type { SupabaseClient } from '@supabase/supabase-js'

type AuthMode = 'login' | 'register'

const emailForUsername = (username: string) => `${username.trim().toLowerCase()}@accounts.tutorlog.app`

export function AuthScreen({ client }: { client: SupabaseClient }) {
  const [mode, setMode] = useState<AuthMode>('login')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    const normalizedUsername = username.trim().toLowerCase()

    try {
      if (mode === 'register') {
        const { data, error: signUpError } = await client.auth.signUp({
          email: emailForUsername(normalizedUsername),
          password,
          options: { data: { name: normalizedUsername, username: normalizedUsername } },
        })
        if (signUpError) throw signUpError
        if (!data.session) {
          throw new Error('Email confirmation is enabled in Supabase. Turn off Confirm email before creating accounts; TutorLog does not collect an email address.')
        }
      } else {
        const { error: signInError } = await client.auth.signInWithPassword({
          email: emailForUsername(normalizedUsername),
          password,
        })
        if (signInError) throw signInError
      }
    } catch (authError) {
      console.error('TutorLog authentication failed.', authError)
      const message = authError instanceof Error ? authError.message : 'Unable to authenticate. Please try again.'
      setError(message.toLowerCase().includes('invalid login credentials')
        ? 'Username or password is incorrect.'
        : message)
    } finally {
      setBusy(false)
    }
  }

  const changeMode = (next: AuthMode) => {
    setMode(next)
    setPassword('')
    setError('')
  }

  return <main className="auth-page">
    <div className="auth-decoration"><span className="auth-orbit orbit-one" /><span className="auth-orbit orbit-two" /><div className="auth-note"><span className="auth-note-icon"><GraduationCap size={19} /></span><div><b>Your teaching, organized.</b><span>Classes, students &amp; payments in one place.</span></div></div></div>
    <section className="auth-card">
      <a className="auth-brand" href="/"><span className="brand-mark"><GraduationCap size={21} /></span><span>Tutor<span className="brand-accent">Log</span></span></a>
      <div className="auth-copy"><div className="eyebrow">{mode === 'register' ? 'GET STARTED' : 'WELCOME BACK'}</div><h1>{mode === 'register' ? 'Create your account' : 'Sign in to TutorLog'}</h1><p>{mode === 'register' ? 'Choose a username and password for your private workspace.' : 'Sign in with your username and password.'}</p></div>
      <form className="auth-form" onSubmit={submit}>
        <label>Username<span className="auth-input"><UserRound size={16} /><input type="text" autoComplete="username" required minLength={3} maxLength={24} pattern="[A-Za-z0-9_]{3,24}" value={username} onChange={event => setUsername(event.target.value.replace(/[^A-Za-z0-9_]/g, '').slice(0, 24))} placeholder="e.g. ananya_01" /></span></label>
        <label>Password<span className="auth-input"><LockKeyhole size={16} /><input type="password" autoComplete={mode === 'register' ? 'new-password' : 'current-password'} required minLength={8} maxLength={72} value={password} onChange={event => setPassword(event.target.value)} placeholder={mode === 'register' ? 'At least 8 characters' : 'Your password'} /></span></label>
        {error && <div className="auth-alert auth-error" role="alert">{error}</div>}
        <button className="button button-primary auth-submit" type="submit" disabled={busy}>{busy && <LoaderCircle size={16} className="spin" />}{mode === 'register' ? 'Create account' : 'Sign in securely'}</button>
      </form>
      <div className="auth-switch">{mode === 'register' ? <>Already have an account? <button onClick={() => changeMode('login')}>Sign in</button></> : <>New to TutorLog? <button onClick={() => changeMode('register')}>Create an account</button></>}</div>
      <div className="auth-privacy"><LockKeyhole size={13} /> No email or access key. Forgotten passwords cannot be recovered.</div>
    </section>
  </main>
}
