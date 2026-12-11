// Control Centre: Today, To-do, Mail, Chat, Apps, Power (MVP set from Section 14.0.2).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AppEntry, ChatMessage, CommandOutcome, MailItem, PowerAction, TodoItem } from '@parley/shared';
import { api } from '../api';
import { Mascot } from '../ui/Mascot';
import {
  ChatIcon, CheckIcon, GearIcon, GridIcon, ListIcon, LockIcon, MailIcon, MicIcon, MoonIcon, PowerIcon,
  RestartIcon, SearchIcon, SendIcon, SunIcon, UndoIcon, UserIcon,
} from '../ui/icons';
import { goIdle, runTyped, showOutcome, talkHandsFree, useIsland, type ControlTab } from './store';

const TABS: { id: ControlTab; label: string; icon: React.ReactNode }[] = [
  { id: 'today', label: 'Today', icon: <SunIcon size={14} /> },
  { id: 'todo', label: 'To-do', icon: <ListIcon size={14} /> },
  { id: 'mail', label: 'Mail', icon: <MailIcon size={14} /> },
  { id: 'chat', label: 'Chat', icon: <ChatIcon size={14} /> },
  { id: 'apps', label: 'Apps', icon: <GridIcon size={14} /> },
  { id: 'power', label: 'Power', icon: <PowerIcon size={14} /> },
];

function useData<T>(loader: () => Promise<T>, what: 'todos' | 'mail' | 'results' | 'chat' | null, initial: T) {
  const [data, setData] = useState<T>(initial);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const load = useCallback(() => {
    setLoading(true);
    loader()
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((e: Error) => setError(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    load();
    if (!what) return;
    return api.on('data:changed', (e) => e.what === what && load());
  }, [load, what]);
  return { data, error, loading, reload: load };
}

function fmtTime(iso: string) {
  return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function fmtDue(iso?: string) {
  if (!iso) return '';
  const d = new Date(iso);
  const today = new Date();
  const tmr = new Date(Date.now() + 86400000);
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  const day = same(d, today) ? 'Today' : same(d, tmr) ? 'Tomorrow' : d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  const hasTime = d.getHours() !== 0 || d.getMinutes() !== 0;
  return hasTime ? `${day} ${fmtTime(iso)}` : day;
}

function SignInPrompt({ what }: { what: string }) {
  const auth = useIsland((s) => s.auth);
  return (
    <div className="empty">
      <Mascot mood="idle" size={32} />
      <p>{auth?.configured ? `Sign in to your Microsoft account to see your ${what}.` : `Add your app registration in Settings > Account to connect ${what}.`}</p>
      {auth?.configured ? (
        <button className="btn small accent" onClick={() => void api.invoke('auth:signIn')}>Sign in</button>
      ) : (
        <button className="btn small" onClick={() => void api.invoke('window:openSettings', 'account')}>Open Account settings</button>
      )}
    </div>
  );
}

function Today() {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 15000);
    return () => clearInterval(t);
  }, []);
  const todos = useData(() => api.invoke('todos:list'), 'todos', [] as TodoItem[]);
  const results = useData(() => api.invoke('results:recent'), 'results', [] as CommandOutcome[]);
  const week = useMemo(() => {
    const start = new Date(now);
    start.setDate(now.getDate() - ((now.getDay() + 6) % 7));
    return Array.from({ length: 7 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
  }, [now]);
  const todayItems = todos.data.filter((t) => !t.completed && (!t.due || new Date(t.due).toDateString() === now.toDateString() || new Date(t.due) < now)).slice(0, 4);
  return (
    <div className="today">
      <div className="today-left">
        <div className="clock">{now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</div>
        <div className="sub">{now.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}</div>
        <div className="week" aria-label="This week">
          {week.map((d) => (
            <div key={d.toISOString()} className={`day ${d.toDateString() === now.toDateString() ? 'is-today' : ''}`}>
              <span>{d.toLocaleDateString([], { weekday: 'narrow' })}</span>
              <b>{d.getDate()}</b>
            </div>
          ))}
        </div>
      </div>
      <div className="today-right">
        <h4>Next up</h4>
        {todos.loading && !todos.data.length ? <p className="sub">Loading…</p> : null}
        {todos.error ? <p className="sub">{todos.error}</p> : null}
        {!todos.loading && !todos.error && !todayItems.length ? <p className="sub">Nothing due today.</p> : null}
        <ul className="mini-list">
          {todayItems.map((t) => (
            <li key={t.id}><span className="dot" />{t.title}<span className="sub"> {fmtDue(t.due)}</span></li>
          ))}
        </ul>
        <h4>Recent</h4>
        {!results.data.length ? <p className="sub">Your recent commands show up here.</p> : null}
        <ul className="mini-list scroll">
          {results.data.slice(0, 4).map((r) => (
            <li key={r.id + r.at} title={r.utterance}><span className={`dot ${r.status}`} />{r.message}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function Todo() {
  const auth = useIsland((s) => s.auth);
  const todos = useData(() => api.invoke('todos:list'), 'todos', [] as TodoItem[]);
  const [text, setText] = useState('');
  const [toast, setToast] = useState<CommandOutcome | null>(null);
  const open = todos.data.filter((t) => !t.completed);
  const add = async () => {
    const t = text.trim();
    if (!t) return;
    setText('');
    const cmd = /^remind me\b/i.test(t) ? t : `add a task ${t}`;
    const o = await api.invoke('command:run', cmd, 'typed');
    setToast(o);
  };
  const complete = async (item: TodoItem) => {
    setToast(await api.invoke('todos:complete', item));
  };
  return (
    <div className="pane">
      <form className="cmd" onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Add a to-do, e.g. Call Sam tomorrow 3pm" aria-label="New to-do" />
        <button className="icon-btn accent" aria-label="Add" disabled={!text.trim()}><SendIcon size={14} /></button>
      </form>
      {!auth?.signedIn ? <p className="hint">Not signed in: to-dos stay on this computer until you sign in.</p> : null}
      {todos.error ? <p className="hint error">{todos.error}</p> : null}
      <ul className="todo-list scroll" aria-label="To-do list">
        {open.map((t) => (
          <li key={t.id}>
            <button className="check" aria-label={`Complete ${t.title}`} onClick={() => void complete(t)}><CheckIcon size={12} /></button>
            <span className="todo-title">{t.title}</span>
            {t.reminder ? <span className="tag">⏰ {fmtDue(t.reminder)}</span> : t.due ? <span className="tag">{fmtDue(t.due)}</span> : null}
            {t.source === 'local' ? <span className="tag muted" title="Not synced to Microsoft To Do yet">local</span> : null}
          </li>
        ))}
        {!todos.loading && !open.length ? <li className="sub empty-row">All clear. Add one above, or say "remind me to…"</li> : null}
      </ul>
      {toast ? (
        <div className={`toast ${toast.status === 'error' ? 'is-error' : ''}`} role="status">
          <span>{toast.message}</span>
          {toast.undoable ? (
            <button className="btn tiny" onClick={async () => { setToast(await api.invoke('command:undo', toast.id)); }}><UndoIcon size={12} /> Undo</button>
          ) : null}
          <button className="btn tiny ghost" onClick={() => setToast(null)} aria-label="Dismiss">✕</button>
        </div>
      ) : null}
    </div>
  );
}

function Mail() {
  const auth = useIsland((s) => s.auth);
  const mail = useData(() => (auth?.signedIn ? api.invoke('mail:unread', 8) : Promise.resolve([] as MailItem[])), 'mail', [] as MailItem[]);
  useEffect(() => {
    mail.reload();
  }, [auth?.signedIn]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!auth?.signedIn) return <SignInPrompt what="mail" />;
  return (
    <div className="pane">
      <div className="pane-head">
        <span className="sub">{mail.loading ? 'Loading…' : `${mail.data.length} unread`}</span>
        <div className="row-gap">
          <button className="btn tiny" onClick={() => mail.reload()}>Refresh</button>
          <button className="btn tiny accent" onClick={() => void runTyped('summarize my unread mail')}>Summarize</button>
        </div>
      </div>
      {mail.error ? <p className="hint error">{mail.error}</p> : null}
      <ul className="mail-list scroll">
        {mail.data.map((m) => (
          <li key={m.id}>
            <button className="mail-item" onClick={() => void api.invoke('mail:open', m)} title="Open in Outlook on the web">
              <div className="mail-top"><b>{m.from}</b><span className="sub">{fmtDue(m.received)}</span></div>
              <div className="mail-subject">{m.subject || '(no subject)'}</div>
              <div className="sub clamp">{m.preview}</div>
            </button>
          </li>
        ))}
        {!mail.loading && !mail.error && !mail.data.length ? <li className="sub empty-row">No unread mail.</li> : null}
      </ul>
    </div>
  );
}

function Chat() {
  const chat = useData(() => api.invoke('chat:history'), 'chat', [] as ChatMessage[]);
  const [text, setText] = useState('');
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    void endRef.current?.scrollIntoView({ block: 'end' });
  }, [chat.data.length]);
  const send = async () => {
    const t = text.trim();
    if (!t) return;
    setText('');
    const o = await api.invoke('command:run', t, 'typed');
    if (o.status === 'needs_confirm') showOutcome(o);
  };
  return (
    <div className="pane chat">
      <div className="chat-log scroll" aria-live="polite">
        {!chat.data.length ? <p className="sub empty-row">Ask a question or give a command. Hold your talk key to speak.</p> : null}
        {chat.data.map((m, i) => (
          <div key={i} className={`bubble ${m.role}`}>{m.text}</div>
        ))}
        <div ref={endRef} />
      </div>
      <form className="cmd" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <button type="button" className="icon-btn" aria-label="Talk" onClick={talkHandsFree}><MicIcon size={14} /></button>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Ask Parley…" aria-label="Message" />
        <button className="icon-btn accent" aria-label="Send" disabled={!text.trim()}><SendIcon size={14} /></button>
      </form>
    </div>
  );
}

function Apps() {
  const apps = useData(() => api.invoke('apps:list'), null, [] as AppEntry[]);
  const [q, setQ] = useState('');
  const list = useMemo(() => {
    const n = q.trim().toLowerCase();
    return n ? apps.data.filter((a) => a.name.toLowerCase().includes(n)) : apps.data;
  }, [apps.data, q]);
  const launch = (a: AppEntry) => {
    void api.invoke('apps:open', a.appId);
    goIdle();
  };
  return (
    <div className="pane">
      <div className="cmd">
        <SearchIcon size={14} className="sub" />
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search apps · Tab asks Parley"
          aria-label="Search apps"
          onKeyDown={(e) => {
            if (e.key === 'Enter' && list[0]) launch(list[0]);
            if (e.key === 'Tab' && q.trim()) {
              e.preventDefault();
              void runTyped(q);
            }
          }}
        />
      </div>
      <ul className="app-list scroll">
        {list.slice(0, 60).map((a) => (
          <li key={a.appId}>
            <button className="app-item" onClick={() => launch(a)}>
              <span className="app-glyph">{a.name.slice(0, 1).toUpperCase()}</span>
              <span>{a.name}</span>
            </button>
          </li>
        ))}
        {apps.loading ? <li className="sub empty-row">Loading apps…</li> : null}
        {!apps.loading && !list.length ? <li className="sub empty-row">No apps match. Press Tab to ask Parley instead.</li> : null}
      </ul>
    </div>
  );
}

function Power() {
  const [pending, setPending] = useState<PowerAction | null>(null);
  const items: { id: PowerAction; label: string; icon: React.ReactNode; confirm: boolean }[] = [
    { id: 'lock', label: 'Lock', icon: <LockIcon size={18} />, confirm: false },
    { id: 'sleep', label: 'Sleep', icon: <MoonIcon size={18} />, confirm: false },
    { id: 'restart', label: 'Restart', icon: <RestartIcon size={18} />, confirm: true },
    { id: 'shutdown', label: 'Shut down', icon: <PowerIcon size={18} />, confirm: true },
  ];
  const run = (a: PowerAction) => {
    setPending(null);
    goIdle();
    void api.invoke('power:run', a);
  };
  return (
    <div className="pane">
      <div className="power-grid">
        {items.map((i) => (
          <button key={i.id} className={`power-tile ${pending === i.id ? 'is-pending' : ''}`} onClick={() => (i.confirm ? setPending(i.id) : run(i.id))}>
            {i.icon}
            <span>{i.label}</span>
          </button>
        ))}
      </div>
      {pending ? (
        <div className="toast confirm-inline" role="alertdialog" aria-label="Confirm">
          <span>{pending === 'restart' ? 'Restart' : 'Shut down'} this computer in 5 seconds? Unsaved work in other apps may be lost.</span>
          <button className="btn tiny" onClick={() => setPending(null)}>Cancel</button>
          <button className="btn tiny danger" onClick={() => run(pending)}>{pending === 'restart' ? 'Restart' : 'Shut down'}</button>
        </div>
      ) : (
        <p className="hint">Restart and shut down always ask first.</p>
      )}
    </div>
  );
}

export function ControlCentre() {
  const tab = useIsland((s) => s.tab);
  const set = useIsland((s) => s.set);
  const auth = useIsland((s) => s.auth);
  return (
    <div className="card control" role="dialog" aria-label="Control Centre">
      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} className={`tab ${tab === t.id ? 'is-active' : ''}`} onClick={() => set({ tab: t.id })}>
            {t.icon}
            <span>{t.label}</span>
          </button>
        ))}
        <span className="spacer" />
        <button
          className={`icon-btn ghost ${auth?.signedIn ? 'is-on' : ''}`}
          aria-label={auth?.signedIn ? `Signed in as ${auth.account?.username}` : 'Account'}
          title={auth?.signedIn ? `Signed in as ${auth.account?.username}` : 'Not signed in'}
          onClick={() => void api.invoke('window:openSettings', 'account')}
        >
          <UserIcon size={15} />
        </button>
        <button className="icon-btn ghost" aria-label="Settings" title="Settings" onClick={() => void api.invoke('window:openSettings')}><GearIcon size={15} /></button>
      </div>
      <div className="tab-body" role="tabpanel">
        {tab === 'today' && <Today />}
        {tab === 'todo' && <Todo />}
        {tab === 'mail' && <Mail />}
        {tab === 'chat' && <Chat />}
        {tab === 'apps' && <Apps />}
        {tab === 'power' && <Power />}
      </div>
    </div>
  );
}
