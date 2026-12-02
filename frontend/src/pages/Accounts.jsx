import React, { useState, useEffect } from 'react';
import { api, Field, Icon, IconInput, Logo, PasswordInput, passwordStrength, StrengthMeter, ThemeButton, toast, toastError } from '../components/ui.jsx';

const ROLES = [
  { key: 'student', title: 'Student', icon: 'student', needs: 'Student ID, with a university or personal email' },
  { key: 'professor', title: 'Professor', icon: 'professor', needs: 'University email and a faculty code from the admin' },
  { key: 'researcher', title: 'Researcher', icon: 'researcher', needs: 'University or personal email' },
];

// mirrors classifyEmail on the server for instant feedback
function classifyEmail(email, config) {
  const domain = email.split('@')[1]?.toLowerCase() || '';
  const labels = domain.split('.');
  const under = (d) => domain === d || domain.endsWith(`.${d}`);
  if ((config?.personalDomains || ['gmail.com', 'yahoo.com', 'outlook.com', 'hotmail.com']).some(under) || /^yahoo\.|^hotmail\.|^outlook\./.test(domain)) return 'personal';
  if ((config?.trustedDomains || []).some(under)) return 'trusted';
  if (labels.at(-1) === 'edu' || (labels.length >= 3 && ['edu', 'ac'].includes(labels.at(-2)))) return 'academic';
  return 'unknown';
}

export default function AuthPage({ onSignedIn, theme, toggleTheme }) {
  const [mode, setMode] = useState('login');
  const [config, setConfig] = useState(null);
  const [tempToken, setTempToken] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => { api('/auth/config').then(setConfig).catch(() => {}); }, []);

  return (
    <div className="auth">
      <aside className="auth-aside">
        <Logo onDark size={38} />
        <div className="auth-aside-body">
          <h1>Research is better together.</h1>
          <p>Find collaborators who share your questions, keep your literature in order and see your progress at a glance.</p>
          <NetworkArt />
        </div>
        <ul className="auth-points">
          <li><Icon name="search" size={17} />Matches by domain, interests and skills</li>
          <li><Icon name="book" size={17} />Papers, notes and related suggestions</li>
          <li><Icon name="shield" size={17} />Verified members and optional two-factor sign-in</li>
        </ul>
      </aside>

      <main className="auth-main">
        <div className="auth-top">
          <span className="auth-mobile-logo"><Logo size={32} /></span>
          <ThemeButton theme={theme} onToggle={toggleTheme} />
        </div>

        <div className="auth-panel">
          {(mode === 'login' || mode === 'register') && (
            <div className="segmented" role="tablist">
              <button role="tab" aria-selected={mode === 'login'} className={mode === 'login' ? 'active' : ''} onClick={() => setMode('login')}>Sign in</button>
              <button role="tab" aria-selected={mode === 'register'} className={mode === 'register' ? 'active' : ''} onClick={() => setMode('register')}>Create account</button>
            </div>
          )}

          {mode === 'login' && <Login notice={notice} onSignedIn={onSignedIn} onForgot={() => setMode('forgot')} onTwoFactor={(t) => { setTempToken(t); setMode('2fa'); }} />}
          {mode === '2fa' && <TwoFactorStep tempToken={tempToken} onSignedIn={onSignedIn} onBack={() => setMode('login')} />}
          {mode === 'forgot' && <Forgot onBack={() => setMode('login')} />}
          {mode === 'register' && <Register config={config} onSignedIn={onSignedIn} onPending={(m) => { setNotice(m); setMode('pending'); }} />}
          {mode === 'pending' && (
            <div className="auth-result">
              <span className="result-icon"><Icon name="check" size={26} /></span>
              <h2>Request sent</h2>
              <p className="muted">{notice}</p>
              <button className="btn primary block" onClick={() => { setNotice(''); setMode('login'); }}>Back to sign in</button>
            </div>
          )}
        </div>
        <p className="auth-foot">Trouble signing in? Contact your platform administrator.</p>
      </main>
    </div>
  );
}

function Login({ onSignedIn, onTwoFactor, onForgot }) {
  const [form, setForm] = useState({ email: '', password: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await api('/auth/login', { method: 'POST', body: form });
      r.twoFactorRequired ? onTwoFactor(r.tempToken) : onSignedIn(r.token, r.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="auth-form">
      <header><h2>Welcome back</h2><p className="muted">Sign in to continue your research.</p></header>
      {error && <div className="alert">{error}</div>}
      <Field label="Email">
        <IconInput icon="mail" type="email" required autoComplete="email" placeholder="you@example.com" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
      </Field>
      <div className="field">
        <span className="field-label row-between">Password <button type="button" className="link quiet" onClick={onForgot}>Forgot password?</button></span>
        <PasswordInput required autoComplete="current-password" placeholder="Your password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} aria-label="Password" />
      </div>
      <button className="btn primary block lg" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
    </form>
  );
}

function TwoFactorStep({ tempToken, onSignedIn, onBack }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api('/auth/login/2fa', { method: 'POST', body: { tempToken, code } });
      onSignedIn(r.token, r.user);
    } catch (err) {
      toastError(err);
      setCode('');
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="auth-form">
      <button type="button" className="back-link" onClick={onBack}><Icon name="back" size={16} />Back</button>
      <span className="result-icon"><Icon name="shield" size={24} /></span>
      <header><h2>Two-factor check</h2><p className="muted">Enter the 6-digit code from your authenticator app.</p></header>
      <input className="code-input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus required aria-label="Authentication code"
        value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} placeholder="000000" />
      <button className="btn primary block lg" disabled={busy || code.length !== 6}>{busy ? 'Checking…' : 'Verify and sign in'}</button>
    </form>
  );
}

function Forgot({ onBack }) {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    // origin lets the server build a reset link for this same site
    try { setSent((await api('/auth/forgot', { method: 'POST', body: { email: email.trim(), origin: window.location.origin } })).message); } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="auth-form">
      <button type="button" className="back-link" onClick={onBack}><Icon name="arrowLeft" size={16} />Back to sign in</button>
      <header><h2>Forgot your password?</h2><p className="muted">Enter the email you registered with. We will send you a link to choose a new password. The link works once, for 30 minutes.</p></header>
      {sent ? (
        <>
          <div className="alert success" role="status"><Icon name="mail" size={18} />{sent}</div>
          <p className="muted small">No email? Check your spam folder, or try again in a few minutes.</p>
          <button type="button" className="btn block" onClick={onBack}>Back to sign in</button>
        </>
      ) : (
        <>
          <Field label="Email"><IconInput icon="mail" type="email" required value={email} onChange={(e) => { setEmail(e.target.value); setError(''); }} placeholder="you@university.edu" autoComplete="email" /></Field>
          {error && <div className="alert error" role="alert"><Icon name="alert" size={18} />{error}</div>}
          <button className="btn primary block lg" disabled={busy}>{busy ? 'Sending…' : 'Send reset link'}</button>
        </>
      )}
    </form>
  );
}

// Registration: role, details, password
const STEPS = ['Role', 'Details', 'Password'];

function Register({ config, onSignedIn, onPending }) {
  const [step, setStep] = useState(0);
  const [role, setRole] = useState('');
  const [form, setForm] = useState({ name: '', email: '', institution: '', enrollmentNo: '', facultyCode: '', password: '', confirm: '' });
  const [touched, setTouched] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: k === 'facultyCode' ? e.target.value.toUpperCase() : e.target.value });
  const touch = (k) => () => setTouched({ ...touched, [k]: true });

  if (config && !config.allowRegistration)
    return <div className="auth-result"><h2>Registration is closed</h2><p className="muted">The administrator has paused new sign-ups for now.</p></div>;

  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email);
  const emailKind = validEmail ? classifyEmail(form.email, config) : '';
  const universityEmail = emailKind === 'academic' || emailKind === 'trusted';
  const needsUniversityName = role !== 'professor' && validEmail && !universityEmail;
  const checks = {
    name: form.name.trim().length >= 2 ? '' : 'Enter your full name.',
    email: !validEmail ? 'Enter a valid email address.'
      : role === 'professor' && emailKind === 'personal' ? 'Professors must use their university email. Personal addresses like Gmail are not accepted.' : '',
    institution: needsUniversityName && form.institution.trim().length < 3 ? 'Enter the name of your university.' : '',
    enrollmentNo: role !== 'student' ? '' : new RegExp(config?.enrollmentPattern || '^[A-Za-z0-9][A-Za-z0-9/-]{3,19}$').test(form.enrollmentNo.trim()) ? '' : 'Enter your student ID as printed on your ID card.',
    facultyCode: role !== 'professor' ? '' : /^FAC-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(form.facultyCode.trim()) ? '' : 'Codes look like FAC-1A2B-3C4D.',
  };
  const detailsValid = !checks.name && !checks.email && !checks.institution && !checks.enrollmentNo && !checks.facultyCode;
  const strength = passwordStrength(form.password);
  const showErr = (k) => (touched[k] && checks[k]) || undefined;

  const next = () => {
    if (step === 1 && !detailsValid) return setTouched({ name: true, email: true, institution: true, enrollmentNo: true, facultyCode: true });
    setStep(step + 1);
  };

  const submit = async (e) => {
    e.preventDefault();
    if (step < 2) return next();
    setError('');
    if (!(form.password.length >= 8 && /[A-Za-z]/.test(form.password) && /\d/.test(form.password))) return setError('Choose a stronger password: at least 8 characters with letters and numbers.');
    if (form.password !== form.confirm) return setError('The two passwords do not match.');
    setBusy(true);
    try {
      const r = await api('/auth/register', { method: 'POST', body: { ...form, role } });
      r.pending ? onPending(r.message) : onSignedIn(r.token, r.user, { fresh: true });
    } catch (err) {
      setError(err.message);
      if (/enrollment|code|email|exists/i.test(err.message)) setStep(1);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="auth-form" noValidate>
      <ol className="stepper" aria-label="Registration progress">
        {STEPS.map((s, i) => (
          <li key={s} className={i < step ? 'done' : i === step ? 'current' : ''} aria-current={i === step ? 'step' : undefined}>
            <span>{i < step ? <Icon name="check" size={13} /> : i + 1}</span>{s}
          </li>
        ))}
      </ol>
      {error && <div className="alert">{error}</div>}

      {step === 0 && (
        <>
          <header><h2>How do you take part in research?</h2><p className="muted">Each role is verified in a different way.</p></header>
          <div className="role-list" role="radiogroup">
            {ROLES.map((r) => (
              <button type="button" role="radio" aria-checked={role === r.key} key={r.key} className={`role-option ${role === r.key ? 'selected' : ''}`} onClick={() => setRole(r.key)}>
                <span className="role-icon"><Icon name={r.icon} size={22} /></span>
                <span className="role-copy">
                  <strong>{r.title}{config?.approval?.[r.key] && <em>Needs approval</em>}</strong>
                  <small>{r.needs}</small>
                </span>
                <span className="radio-dot" />
              </button>
            ))}
          </div>
          <button type="button" className="btn primary block lg" disabled={!role} onClick={next}>Continue</button>
        </>
      )}

      {step === 1 && (
        <>
          <header><h2>Your details</h2><p className="muted">Registering as a {role}.</p></header>
          <Field label="Full name" error={showErr('name')}>
            <IconInput icon="user" required value={form.name} onChange={set('name')} onBlur={touch('name')} autoComplete="name" placeholder="As shown on your university ID" />
          </Field>
          <Field
            label={role === 'professor' ? 'University email' : 'Email'}
            error={showErr('email')}
            hint={validEmail ? undefined : role === 'professor' ? 'Any university works, e.g. name@du.ac.bd or name@mit.edu' : 'University email preferred; a personal email also works'}
          >
            <IconInput icon="mail" type="email" required value={form.email} onChange={set('email')} onBlur={touch('email')} autoComplete="email" placeholder={role === 'professor' ? 'name@youruniversity.edu' : 'you@example.com'} />
          </Field>
          {validEmail && !checks.email && (
            <p className={`email-status ${universityEmail ? 'academic' : role === 'professor' ? 'unknown' : 'personal'}`} aria-live="polite">
              <Icon name={universityEmail ? 'check' : 'shield'} size={15} />
              {universityEmail ? 'University email recognised.'
                : role === 'professor' ? `${form.email.split('@')[1]} is not on our university list yet. You can continue; an administrator will confirm it.`
                  : 'This email is accepted. Add your university name below.'}
            </p>
          )}
          {role !== 'professor' && (
            <Field label="University" error={showErr('institution')} hint={needsUniversityName ? undefined : 'Optional, you can add it later in your profile'}>
              <IconInput icon="student" value={form.institution} onChange={set('institution')} onBlur={touch('institution')} placeholder="e.g. University of Dhaka" />
            </Field>
          )}
          {role === 'student' && (
            <Field label="Student ID / enrollment number" error={showErr('enrollmentNo')} hint="As printed on your university ID card">
              <IconInput icon="id" required value={form.enrollmentNo} onChange={set('enrollmentNo')} onBlur={touch('enrollmentNo')} placeholder="e.g. 241-35-092" />
            </Field>
          )}
          {role === 'professor' && (
            <Field label="Faculty verification code" error={showErr('facultyCode')} hint="Ask the platform administrator. Each code works once.">
              <IconInput icon="key" required value={form.facultyCode} onChange={set('facultyCode')} onBlur={touch('facultyCode')} placeholder="FAC-XXXX-XXXX" />
            </Field>
          )}
          <div className="step-actions">
            <button type="button" className="btn ghost lg" onClick={() => setStep(0)}>Back</button>
            <button className="btn primary lg">Continue</button>
          </div>
        </>
      )}

      {step === 2 && (
        <>
          <header><h2>Secure your account</h2><p className="muted">You can turn on two-factor sign-in later from your profile.</p></header>
          <div className="field">
            <span className="field-label">Password</span>
            <PasswordInput required autoComplete="new-password" value={form.password} onChange={set('password')} placeholder="At least 8 characters" aria-label="Password" />
            <div className={`strength s${strength.score}`} aria-live="polite">
              <span className="bars">{[1, 2, 3, 4].map((n) => <i key={n} className={n <= strength.score ? 'on' : ''} />)}</span>
              {form.password && <small>{strength.label}</small>}
            </div>
          </div>
          <div className="field">
            <span className="field-label">Confirm password</span>
            <PasswordInput required autoComplete="new-password" value={form.confirm} onChange={set('confirm')} placeholder="Type it again" aria-label="Confirm password" />
            {form.confirm && form.confirm !== form.password && <span className="field-error">Passwords do not match.</span>}
            {form.confirm && form.password && form.confirm === form.password && <span className="field-success"><Icon name="check" size={13} />Passwords match.</span>}
          </div>
          {(config?.approval?.[role] || (role === 'professor' && emailKind === 'unknown')) && <p className="note">An administrator reviews this account before the first sign-in.</p>}
          <div className="step-actions">
            <button type="button" className="btn ghost lg" onClick={() => setStep(1)}>Back</button>
            <button className="btn primary lg" disabled={busy}>{busy ? 'Creating account…' : 'Create account'}</button>
          </div>
        </>
      )}
    </form>
  );
}

function NetworkArt() {
  const nodes = [[60, 70], [150, 40], [250, 90], [330, 45], [110, 150], [210, 175], [320, 150], [40, 210], [160, 245], [270, 240], [360, 225]];
  const edges = [[0, 1], [1, 2], [2, 3], [0, 4], [4, 5], [2, 5], [5, 6], [3, 6], [4, 7], [7, 8], [5, 8], [8, 9], [5, 9], [9, 10], [6, 10], [1, 5]];
  const hub = 5;
  return (
    <svg className="network-art" viewBox="0 0 400 280" aria-hidden="true">
      {edges.map(([a, b], i) => (
        <line key={i} x1={nodes[a][0]} y1={nodes[a][1]} x2={nodes[b][0]} y2={nodes[b][1]} className={a === hub || b === hub ? 'edge hot' : 'edge'} />
      ))}
      {nodes.map(([x, y], i) => (i === hub
        ? <g key={i}><circle cx={x} cy={y} r="18" className="hub-ring" /><circle cx={x} cy={y} r="9" className="hub" /></g>
        : <circle key={i} cx={x} cy={y} r={i % 3 === 0 ? 6 : 4.5} className="node" />))}
    </svg>
  );
}

// Reset page opened from the email link (#/reset-password?token=...)
export function ResetPasswordPage({ theme, toggleTheme }) {
  const token = new URLSearchParams(window.location.hash.split('?')[1] || '').get('token') || '';
  const [valid, setValid] = useState(null);
  const [form, setForm] = useState({ password: '', confirm: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!token) { setValid(false); return; }
    api(`/auth/reset-password/check?token=${encodeURIComponent(token)}`).then((r) => setValid(r.valid)).catch(() => setValid(false));
  }, [token]);
  const strength = passwordStrength(form.password);
  const toSignIn = () => { window.location.hash = '/'; };
  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (strength.score < 2) return setError('Use at least 8 characters with letters and numbers.');
    if (form.password !== form.confirm) return setError('The two passwords do not match.');
    setBusy(true);
    try {
      const r = await api('/auth/reset-password', { method: 'POST', body: { token, password: form.password, confirm: form.confirm } });
      localStorage.removeItem('token'); // the reset ended all sessions
      window.dispatchEvent(new Event('auth:logout'));
      toast(r.message);
      toSignIn();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <div className="auth reset-page">
      <main className="auth-main">
        <div className="auth-top"><span><Logo size={32} /></span><ThemeButton theme={theme} onToggle={toggleTheme} /></div>
        <div className="auth-panel">
          <button type="button" className="back-link" onClick={toSignIn}><Icon name="arrowLeft" size={16} />Back to sign in</button>
          {valid === null ? <p className="muted">Checking your link…</p> : !valid ? (
            <div className="auth-result">
              <span className="result-icon warn"><Icon name="alert" size={26} /></span>
              <h2>This link cannot be used</h2>
              <p className="muted">Reset links work once and expire after 30 minutes. Ask for a new one from the sign-in page.</p>
              <button className="btn primary block" onClick={toSignIn}>Go to sign in</button>
            </div>
          ) : (
            <form className="auth-form" onSubmit={submit}>
              <header><h2>Choose a new password</h2><p className="muted">After saving, every device signed in to your account is signed out.</p></header>
              <div className="field">
                <span className="field-label">New password</span>
                <PasswordInput required autoFocus autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder="At least 8 characters" aria-label="New password" />
                <StrengthMeter password={form.password} />
              </div>
              <div className="field">
                <span className="field-label">Confirm new password</span>
                <PasswordInput required autoComplete="new-password" value={form.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.value })} placeholder="Type it again" aria-label="Confirm new password" />
                {form.confirm && form.confirm !== form.password && <span className="field-error">Passwords do not match.</span>}
            {form.confirm && form.password && form.confirm === form.password && <span className="field-success"><Icon name="check" size={13} />Passwords match.</span>}
              </div>
              {error && <div className="alert error" role="alert">{error}</div>}
              <button className="btn primary block lg" disabled={busy}>{busy ? 'Saving…' : 'Save new password'}</button>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
