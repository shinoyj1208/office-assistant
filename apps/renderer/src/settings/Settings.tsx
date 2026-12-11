// Settings: one searchable window with a left menu and plain-language descriptions (Section 14.0.3).
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { NATURAL_VOICES, WHISPER_MODELS, type AuthStatus, type HotkeyFeature, type ModelStatus, type Settings, type VoiceStatus } from '@parley/shared';
import { api } from '../api';
import { Recorder } from '../audio/recorder';
import { listVoices, speak } from '../audio/tts';
import { Mascot } from '../ui/Mascot';
import { SearchIcon } from '../ui/icons';

const SECTIONS = [
  { id: 'welcome', label: 'Get started' },
  { id: 'general', label: 'General' },
  { id: 'voice', label: 'Voice & listening' },
  { id: 'shortcuts', label: 'Shortcuts' },
  { id: 'commands', label: 'Commands & sites' },
  { id: 'account', label: 'Account' },
  { id: 'ai', label: 'AI provider' },
  { id: 'privacy', label: 'Privacy & data' },
  { id: 'about', label: 'About' },
] as const;
type SectionId = (typeof SECTIONS)[number]['id'];

const QueryCtx = createContext('');

function matches(q: string, ...texts: (string | undefined)[]) {
  if (!q) return true;
  const n = q.toLowerCase();
  return texts.some((t) => t?.toLowerCase().includes(n));
}

function Row({ title, desc, children, keywords }: { title: string; desc?: ReactNode; children?: ReactNode; keywords?: string }) {
  const q = useContext(QueryCtx);
  if (!matches(q, title, typeof desc === 'string' ? desc : '', keywords)) return null;
  return (
    <div className="row">
      <div className="row-text">
        <div className="row-title">{title}</div>
        {desc ? <div className="row-desc">{desc}</div> : null}
      </div>
      <div className="row-control">{children}</div>
    </div>
  );
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button role="switch" aria-checked={checked} aria-label={label} className={`switch ${checked ? 'on' : ''}`} onClick={() => onChange(!checked)}>
      <span />
    </button>
  );
}

function MicTest({ s, modelReady }: { s: Settings; modelReady: boolean }) {
  const [level, setLevel] = useState(0);
  const [phase, setPhase] = useState<'idle' | 'recording' | 'working'>('idle');
  const [heard, setHeard] = useState('');
  const [err, setErr] = useState('');
  const rec = useRef(new Recorder());
  const timer = useRef(0);
  useEffect(() => () => { window.clearTimeout(timer.current); rec.current.cancel(); }, []);
  const finish = async () => {
    window.clearTimeout(timer.current);
    setPhase('working');
    setLevel(0);
    const audio = await rec.current.stop(300);
    if (!modelReady) {
      setPhase('idle');
      setHeard('');
      return;
    }
    try {
      const r = await api.invoke('speech:transcribe', audio, 'test');
      setHeard(r.text ? `“${r.text}”` : r.notice ?? "I didn't catch that.");
    } catch (e) {
      setErr((e as Error).message);
    }
    setPhase('idle');
  };
  const start = async () => {
    setErr('');
    setHeard('');
    try {
      await rec.current.start({ deviceId: s.micDeviceId, noiseFilter: s.noiseFilter, onLevel: setLevel });
      setPhase('recording');
      timer.current = window.setTimeout(() => void finish(), 6000);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <div className="mic-test">
      <div className="row-gap">
        <button className="btn small" disabled={phase === 'working'} onClick={() => void (phase === 'recording' ? finish() : start())}>
          {phase === 'recording' ? 'Stop' : phase === 'working' ? 'Listening back…' : 'Test microphone'}
        </button>
        <div className="meter" aria-label="Microphone level"><span style={{ width: `${Math.round(level * 100)}%` }} /></div>
      </div>
      {phase === 'recording' ? <span className="sub">Say a sentence, like “Remind me to call Priya at 4:30 tomorrow.”</span> : null}
      {heard ? <span className="heard">Parley heard: {heard}</span> : null}
      {!modelReady && phase === 'idle' && !heard ? <span className="sub">Download the speech model to see what Parley hears.</span> : null}
      {err ? <span className="error-text">{err}</span> : null}
    </div>
  );
}

function VoiceControl({ status }: { status: VoiceStatus | null }) {
  if (!status) return null;
  if (status.downloading) {
    return (
      <div className="progress-wrap">
        <div className="meter"><span style={{ width: `${Math.round(status.progress * 100)}%` }} /></div>
        <span className="sub">{Math.round(status.progress * 100)}%</span>
      </div>
    );
  }
  if (status.downloaded) return <span className="badge ok">Ready on this computer</span>;
  return (
    <div className="col">
      <button className="btn small accent" onClick={() => void api.invoke('voice:download')}>Download natural voice (about 330 MB)</button>
      <span className="sub">Until then, Parley uses the Windows voice.</span>
      {status.error ? <span className="error-text">{status.error}</span> : null}
    </div>
  );
}

function VocabularyEditor({ s, update }: { s: Settings; update: (p: Partial<Settings>) => void }) {
  const [text, setText] = useState((s.vocabulary ?? []).join(', '));
  return (
    <textarea
      rows={2}
      value={text}
      aria-label="Names and words"
      placeholder="Priya, Contoso, Fabrikam, OKRs, Jira"
      onChange={(e) => setText(e.target.value)}
      onBlur={() => update({ vocabulary: [...new Set(text.split(/[,\n]/).map((w) => w.trim()).filter(Boolean))].slice(0, 40) })}
    />
  );
}

function ModelControl({ model }: { model: ModelStatus | null }) {
  if (!model) return null;
  const info = WHISPER_MODELS[model.model];
  if (model.downloading) {
    return (
      <div className="progress-wrap">
        <div className="meter"><span style={{ width: `${Math.round(model.progress * 100)}%` }} /></div>
        <span className="sub">{Math.round(model.progress * 100)}%</span>
      </div>
    );
  }
  if (model.downloaded) return <span className="badge ok">Ready on this computer</span>;
  return (
    <div className="col">
      <button className="btn small accent" onClick={() => void api.invoke('speech:downloadModel')}>Download ({info.size})</button>
      {model.error ? <span className="error-text">{model.error}</span> : null}
    </div>
  );
}

function ShortcutControl({ feature, s, update }: { feature: HotkeyFeature; s: Settings; update: (p: Partial<Settings>) => void }) {
  const [recording, setRecording] = useState(false);
  const chord = s.hotkeys[feature];
  const record = async () => {
    setRecording(true);
    const c = await api.invoke('hotkey:record', feature);
    setRecording(false);
    if (c) update({ hotkeys: { ...s.hotkeys, [feature]: c } });
  };
  return (
    <div className="row-gap">
      <kbd className={recording ? 'is-recording' : ''}>{recording ? 'Press your keys…' : chord?.label ?? 'Off'}</kbd>
      <button className="btn small" onClick={() => void record()} disabled={recording}>Change</button>
      {chord ? <button className="btn small ghost" onClick={() => update({ hotkeys: { ...s.hotkeys, [feature]: null } })}>Turn off</button> : null}
    </div>
  );
}

function SiteEditor({ s, update }: { s: Settings; update: (p: Partial<Settings>) => void }) {
  const [name, setName] = useState('');
  const [url, setUrl] = useState('https://');
  const valid = name.trim() && /^https:\/\/[^\s/]+\.[^\s]+/.test(url.trim());
  return (
    <div className="col wide">
      <ul className="kv-list">
        {s.siteShortcuts.map((x, i) => (
          <li key={i}>
            <b>{x.name}</b><span className="sub">{x.url}</span>
            <button className="btn tiny ghost" onClick={() => update({ siteShortcuts: s.siteShortcuts.filter((_, j) => j !== i) })}>Remove</button>
          </li>
        ))}
      </ul>
      <div className="row-gap">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder='Name, e.g. "company intranet"' aria-label="Site name" />
        <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" aria-label="Site URL" />
        <button className="btn small" disabled={!valid} onClick={() => { update({ siteShortcuts: [...s.siteShortcuts, { name: name.trim(), url: url.trim() }] }); setName(''); setUrl('https://'); }}>Add</button>
      </div>
    </div>
  );
}

function ReplacementEditor({ s, update }: { s: Settings; update: (p: Partial<Settings>) => void }) {
  const [text, setText] = useState(s.wordReplacements.map((r) => `${r.from} => ${r.to}`).join('\n'));
  return (
    <textarea
      rows={3}
      value={text}
      aria-label="Word replacements"
      placeholder={'contoso => Contoso\nparly => Parley'}
      onChange={(e) => setText(e.target.value)}
      onBlur={() =>
        update({
          wordReplacements: text.split('\n').map((l) => l.split('=>')).filter((p) => p.length === 2 && p[0].trim()).map(([from, to]) => ({ from: from.trim(), to: to.trim() })),
        })
      }
    />
  );
}

export function SettingsApp({ initialSection }: { initialSection: string }) {
  const [s, setS] = useState<Settings | null>(null);
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [model, setModel] = useState<ModelStatus | null>(null);
  const [info, setInfo] = useState<{ version: string; dataDir: string } | null>(null);
  const [section, setSection] = useState<SectionId>((SECTIONS.some((x) => x.id === initialSection) ? initialSection : 'welcome') as SectionId);
  const [query, setQuery] = useState('');
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [clientId, setClientId] = useState('');

  useEffect(() => {
    void api.invoke('settings:get').then((x) => { setS(x); setClientId(x.clientId); });
    void api.invoke('auth:status').then(setAuth);
    void api.invoke('speech:modelStatus').then(setModel);
    void api.invoke('voice:status').then(setVoiceStatus);
    void api.invoke('app:info').then(setInfo);
    void listVoices().then((v) => setVoices(v.filter((x) => x.lang.startsWith('en'))));
    const loadMics = () => navigator.mediaDevices.enumerateDevices().then((d) => setMics(d.filter((x) => x.kind === 'audioinput')));
    void loadMics();
    navigator.mediaDevices.addEventListener('devicechange', loadMics);
    const offs = [
      api.on('settings:changed', setS),
      api.on('auth:changed', setAuth),
      api.on('model:progress', setModel),
      api.on('voice:progress', setVoiceStatus),
      api.on('island:show', ({ tab }) => {
        const id = tab?.split(':')[1];
        if (id && SECTIONS.some((x) => x.id === id)) setSection(id as SectionId);
      }),
    ];
    return () => {
      offs.forEach((f) => f());
      navigator.mediaDevices.removeEventListener('devicechange', loadMics);
    };
  }, []);

  if (!s) return <div className="settings-loading">Loading…</div>;
  const update = (patch: Partial<Settings>) => void api.invoke('settings:set', patch).then(setS);
  const signIn = async () => {
    setSigningIn(true);
    setAuth(await api.invoke('auth:signIn'));
    setSigningIn(false);
  };
  const show = (id: SectionId) => !!query || section === id;
  const feature = (k: keyof Settings['features'], v: boolean) => update({ features: { ...s.features, [k]: v } });

  return (
    <QueryCtx.Provider value={query}>
      <div className="settings">
        <nav className="side" aria-label="Settings sections">
          <div className="brand"><Mascot size={26} /><b>Parley</b></div>
          <label className="search">
            <SearchIcon size={14} />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search settings" aria-label="Search settings" />
          </label>
          {SECTIONS.map((x) => (
            <button key={x.id} className={`nav ${section === x.id && !query ? 'is-active' : ''}`} onClick={() => { setQuery(''); setSection(x.id); }} aria-current={section === x.id ? 'page' : undefined}>
              {x.label}
            </button>
          ))}
          <div className="side-foot sub">Settings and to-dos stay on this computer. Audio never leaves it.</div>
        </nav>
        <main className="content">
          {show('welcome') && !query && (
            <section>
              <h2>Welcome to Parley</h2>
              <p className="lead">A small assistant at the top of your screen. Hold a key and talk to type anywhere, set reminders, open apps and sites, and work with Outlook mail.</p>
              <ol className="steps">
                <li className={auth?.signedIn ? 'done' : ''}>
                  <h3>1. Connect your Microsoft account</h3>
                  <p className="sub">Used for Microsoft To Do reminders and Outlook mail. Sign-in happens in your browser; Parley never sees your password.</p>
                  {auth?.signedIn ? <span className="badge ok">Signed in as {auth.account?.username}</span>
                    : auth?.configured ? <button className="btn accent" disabled={signingIn} onClick={() => void signIn()}>{signingIn ? 'Waiting for the browser…' : 'Sign in with Microsoft'}</button>
                    : <button className="btn" onClick={() => setSection('account')}>Add the app registration first</button>}
                  {auth?.error ? <p className="error-text">{auth.error}</p> : null}
                </li>
                <li>
                  <h3>2. Check your microphone</h3>
                  <p className="sub">Speak and watch the bar move. When Windows asks, allow microphone access. Once the speech model is downloaded, this also shows what Parley heard.</p>
                  <MicTest s={s} modelReady={!!model?.downloaded} />
                </li>
                <li className={model?.downloaded && voiceStatus?.downloaded ? 'done' : ''}>
                  <h3>3. Download speech recognition and the natural voice</h3>
                  <p className="sub">Both run on this computer: Whisper to understand you, and a natural voice to answer. One download each, then they work offline.</p>
                  <div className="col">
                    <ModelControl model={model} />
                    <VoiceControl status={voiceStatus} />
                  </div>
                </li>
                <li>
                  <h3>4. Try it</h3>
                  <p className="sub">
                    <b>Dictate:</b> click in any text box, hold <kbd>{s.hotkeys.dictation?.label ?? 'off'}</kbd>, talk, let go. Double-tap to keep dictating hands-free.<br />
                    <b>Ask or command:</b> hold <kbd>{s.hotkeys.assistant?.label ?? 'off'}</kbd> and say "Remind me to send the report at 4 PM". Tap it once to talk hands-free.<br />
                    <b>Island:</b> click the small bar at the top of your screen, or scroll down on it for the Control Centre.
                  </p>
                </li>
              </ol>
              <button className="btn accent" onClick={() => { update({ onboardingDone: true }); window.close(); }}>Done</button>
            </section>
          )}

          {show('general') && (
            <section>
              <h2>General</h2>
              <Row title="What should Parley call you?" desc="Used in greetings on the island.">
                <input value={s.userName} onChange={(e) => setS({ ...s, userName: e.target.value })} onBlur={(e) => update({ userName: e.target.value.trim() })} placeholder="Your first name" aria-label="Your name" />
              </Row>
              <Row title="Personality" desc="The tone of spoken and written replies.">
                <select value={s.personality} onChange={() => update({ personality: 'professional' })} aria-label="Personality"><option value="professional">Professional (neutral)</option></select>
              </Row>
              <Row title="Launch at sign-in" desc="Start Parley when you sign in to Windows (installed builds only).">
                <Toggle label="Launch at sign-in" checked={s.launchAtLogin} onChange={(v) => update({ launchAtLogin: v })} />
              </Row>
              <Row title="Search engine" desc='Used for "search the web for…".'>
                <select value={s.searchEngine} onChange={(e) => update({ searchEngine: e.target.value as Settings['searchEngine'] })} aria-label="Search engine">
                  <option value="bing">Bing</option><option value="google">Google</option><option value="duckduckgo">DuckDuckGo</option>
                </select>
              </Row>
              <Row title="Time zone" desc="Reminders and dates are read in this time zone." keywords="timezone">
                <select value={s.timeZone} onChange={(e) => update({ timeZone: e.target.value })} aria-label="Time zone">
                  {(Intl as unknown as { supportedValuesOf(k: string): string[] }).supportedValuesOf('timeZone').map((z) => <option key={z} value={z}>{z}</option>)}
                </select>
              </Row>
            </section>
          )}

          {show('voice') && (
            <section>
              <h2>Voice & listening</h2>
              <Row title="Microphone" desc="Which microphone to record from." keywords="input device">
                <div className="col">
                  <select value={s.micDeviceId} onChange={(e) => update({ micDeviceId: e.target.value })} aria-label="Microphone">
                    <option value="default">System default</option>
                    {mics.filter((m) => m.deviceId && m.deviceId !== 'default').map((m) => <option key={m.deviceId} value={m.deviceId}>{m.label || 'Microphone'}</option>)}
                  </select>
                  <MicTest s={s} modelReady={!!model?.downloaded} />
                </div>
              </Row>
              <Row title="Speech model" desc="Larger models understand accents, names and noisy rooms better, but take longer to answer. Times are for a typical laptop." keywords="whisper">
                <div className="col">
                  <select value={s.whisperModel} onChange={(e) => update({ whisperModel: e.target.value as Settings['whisperModel'] })} aria-label="Speech model">
                    {Object.entries(WHISPER_MODELS).map(([k, v]) => <option key={k} value={k}>{v.label} · {v.size.replace("about ", "")}</option>)}
                  </select>
                  <ModelControl model={model} />
                </div>
              </Row>
              <Row title="Names and words" desc="People, companies and terms you say often. Parley tells the speech model to expect them, so they're spelled right." keywords="vocabulary custom words names accuracy">
                <VocabularyEditor s={s} update={update} />
              </Row>
              <Row title="Word replacements" desc="Fix words the model still gets wrong. One per line: heard => written." keywords="custom vocabulary">
                <ReplacementEditor s={s} update={update} />
              </Row>
              <Row title="Keep microphone ready" desc="Keeps the microphone open for 90 seconds after you talk, so your first word is never cut off. Windows shows the microphone as in use during that time." keywords="cut off first word latency">
                <Toggle label="Keep microphone ready" checked={s.keepMicReady} onChange={(v) => update({ keepMicReady: v })} />
              </Row>
              <Row title="Background noise filter" desc="Turn on in loud places. In a normal room, leaving it off is more accurate, because the filter can blur quiet words." keywords="noise suppression">
                <Toggle label="Background noise filter" checked={s.noiseFilter} onChange={(v) => update({ noiseFilter: v })} />
              </Row>
              <Row title="Speak replies" desc="Read answers aloud.">
                <Toggle label="Speak replies" checked={s.speakReplies} onChange={(v) => update({ speakReplies: v })} />
              </Row>
              <Row title="Voice type" desc="The natural voice runs on this computer and sounds like a person. The Windows voice needs no download." keywords="speaker tts humanized robotic">
                <select value={s.voiceEngine} onChange={(e) => update({ voiceEngine: e.target.value as Settings['voiceEngine'] })} aria-label="Voice type">
                  <option value="natural">Natural (recommended)</option>
                  <option value="system">Windows voice</option>
                </select>
              </Row>
              {s.voiceEngine === 'natural' ? (
                <>
                  <Row title="Voice" desc="Pick the one you like best." keywords="speaker tts">
                    <div className="col">
                      <div className="row-gap">
                        <select value={s.naturalVoice} onChange={(e) => update({ naturalVoice: e.target.value })} aria-label="Natural voice">
                          {NATURAL_VOICES.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
                        </select>
                        <button className="btn small" disabled={!voiceStatus?.downloaded} onClick={() => void speak("Hi! I've added that to your to-do list. Anything else?", s)}>Play</button>
                      </div>
                      <VoiceControl status={voiceStatus} />
                    </div>
                  </Row>
                  <Row title="Speaking speed" desc={`${s.voiceSpeed.toFixed(2)}×`} keywords="rate">
                    <input type="range" min={0.8} max={1.3} step={0.05} value={s.voiceSpeed} aria-label="Speaking speed" onChange={(e) => update({ voiceSpeed: Number(e.target.value) })} />
                  </Row>
                </>
              ) : (
                <Row title="Voice" desc="Installed Windows voices." keywords="speaker tts">
                  <div className="row-gap">
                    <select value={s.voiceName} onChange={(e) => update({ voiceName: e.target.value })} aria-label="Voice">
                      <option value="">System default</option>
                      {voices.map((v) => <option key={v.name} value={v.name}>{v.name}</option>)}
                    </select>
                    <button className="btn small" onClick={() => void speak('Hello. This is how I sound.', s)}>Play</button>
                  </div>
                </Row>
              )}
              <Row title="Reply speed" desc="When you tap to talk hands-free, how long Parley waits after you pause before answering.">
                <select value={s.replySpeed} onChange={(e) => update({ replySpeed: e.target.value as Settings['replySpeed'] })} aria-label="Reply speed">
                  <option value="patient">Patient</option><option value="balanced">Balanced</option><option value="snappy">Snappy</option>
                </select>
              </Row>
              <Row title="Auto-close after answering" desc="The island goes back to sleep once a spoken answer is done.">
                <Toggle label="Auto-close" checked={s.autoCloseAfterAnswer} onChange={(v) => update({ autoCloseAfterAnswer: v })} />
              </Row>
            </section>
          )}

          {show('shortcuts') && (
            <section>
              <h2>Shortcuts</h2>
              <p className="sub">Shortcuts work in any app. Hold to talk; release to finish. Avoid combinations Windows already uses (Win + V, Win + S, Win + C, Win + X).</p>
              <Row title="Dictation" desc="Hold to dictate into the app you're typing in. Double-tap to lock it on; press again to stop." keywords="hotkey push to talk">
                <ShortcutControl feature="dictation" s={s} update={update} />
              </Row>
              <Row title="Talk to Parley" desc="Hold to give a command or ask a question. Tap once to talk hands-free." keywords="hotkey assistant command">
                <ShortcutControl feature="assistant" s={s} update={update} />
              </Row>
              <Row title="Shortcuts on" desc="Pause all shortcuts, for example while gaming or presenting.">
                <Toggle label="Shortcuts on" checked={s.hotkeysEnabled} onChange={(v) => update({ hotkeysEnabled: v })} />
              </Row>
            </section>
          )}

          {show('commands') && (
            <section>
              <h2>Commands & sites</h2>
              <Row title="Ask for confirmation" desc="Sensitive actions (like sending mail) always ask. Choose whether everyday actions ask too." keywords="confirm risk">
                <select value={s.confirmLevel} onChange={(e) => update({ confirmLevel: e.target.value as Settings['confirmLevel'] })} aria-label="Confirmation level">
                  <option value="sensitive">Only for sensitive actions</option><option value="all">For every action that changes something</option>
                </select>
              </Row>
              <Row title="Reminders and to-dos" desc="Create, list and complete Microsoft To Do tasks.">
                <Toggle label="Reminders and to-dos" checked={s.features.todos} onChange={(v) => feature('todos', v)} />
              </Row>
              <Row title="Outlook mail" desc="Read and summarise unread mail, search, and create reply drafts. Parley never sends mail.">
                <Toggle label="Outlook mail" checked={s.features.mail} onChange={(v) => feature('mail', v)} />
              </Row>
              <Row title="Open apps" desc='"Open Teams", "Launch Excel".'>
                <Toggle label="Open apps" checked={s.features.apps} onChange={(v) => feature('apps', v)} />
              </Row>
              <Row title="Websites and web search" desc="Open https sites and search the web.">
                <Toggle label="Websites" checked={s.features.web} onChange={(v) => feature('web', v)} />
              </Row>
              <Row title="Questions" desc="Free-form questions to the AI provider.">
                <Toggle label="Questions" checked={s.features.ask} onChange={(v) => feature('ask', v)} />
              </Row>
              <Row title="Site shortcuts" desc='Names you can say after "open", for example "open the company intranet".' keywords="url bookmarks intranet">
                <SiteEditor s={s} update={update} />
              </Row>
            </section>
          )}

          {show('account') && (
            <section>
              <h2>Account</h2>
              <Row title="Microsoft account" desc={auth?.signedIn ? `Signed in as ${auth.account?.name} (${auth.account?.username}).` : 'Not signed in.'} keywords="sign in outlook to do">
                {auth?.signedIn ? <button className="btn small" onClick={() => void api.invoke('auth:signOut').then(setAuth)}>Sign out</button>
                  : <button className="btn small accent" disabled={!auth?.configured || signingIn} onClick={() => void signIn()}>{signingIn ? 'Waiting for the browser…' : 'Sign in'}</button>}
              </Row>
              {auth?.error ? <p className="error-text">{auth.error}</p> : null}
              <Row
                title="App registration (client ID)"
                desc="From your Entra app registration: personal + work accounts, Mobile and desktop platform, redirect URI http://localhost, public client flows on, no secret. Leave empty to use the ID from the .env file."
                keywords="entra azure client id"
              >
                <div className="row-gap">
                  <input value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder="00000000-0000-0000-0000-000000000000" aria-label="Client ID" spellCheck={false} />
                  <button className="btn small" disabled={clientId.trim() === s.clientId || (!!clientId.trim() && !/^[0-9a-f-]{36}$/i.test(clientId.trim()))} onClick={() => update({ clientId: clientId.trim() })}>Save</button>
                </div>
              </Row>
              <Row title="Permissions requested" desc="User.Read, Mail.ReadWrite (read mail and create drafts), Tasks.ReadWrite (To Do), offline_access. Calendar is only requested if you turn it on. Mail.Send is never requested in this version." keywords="scopes" />
              <Row title="Calendar access" desc="Request Calendars.ReadWrite for calendar reminders. You'll need to sign in again.">
                <Toggle label="Calendar access" checked={s.features.calendar} onChange={(v) => feature('calendar', v)} />
              </Row>
            </section>
          )}

          {show('ai') && (
            <section>
              <h2>AI provider</h2>
              <p className="sub">All AI features go through one provider. Commands are always checked against a fixed allow-list before anything runs.</p>
              {[
                { id: 'mock', label: 'Offline (built-in)', desc: 'Rule-based commands and simple local answers. No network.', ok: true },
                { id: 'copilot', label: 'Microsoft 365 Copilot', desc: 'Phase 2. Needs a work account, a Copilot licence and IT approval.', ok: false },
                { id: 'azure-openai', label: 'Azure OpenAI', desc: "Phase 3. Runs in your company's Azure tenant; adds vision and circle-to-ask.", ok: false },
              ].map((p) => (
                <Row key={p.id} title={p.label} desc={p.desc} keywords="provider copilot azure openai">
                  <input type="radio" name="provider" aria-label={p.label} checked={s.aiProvider === p.id} disabled={!p.ok} onChange={() => update({ aiProvider: p.id as Settings['aiProvider'] })} />
                </Row>
              ))}
            </section>
          )}

          {show('privacy') && (
            <section>
              <h2>Privacy & data</h2>
              <div className="callout">
                <b>What stays on this computer</b>
                <ul>
                  <li>Your voice. Audio is processed here and discarded right after.</li>
                  <li>Settings, word replacements and site shortcuts.</li>
                  <li>Sign-in tokens, encrypted with Windows data protection.</li>
                  <li>To-dos created while signed out or offline, until they sync.</li>
                </ul>
                <p className="sub">Mail content and transcripts are never written to logs.</p>
              </div>
              <Row title="Remember chats for 30 days" desc="Off: chat history is kept only until you quit Parley." keywords="memory history">
                <Toggle label="Remember chats" checked={s.rememberChats} onChange={(v) => update({ rememberChats: v })} />
              </Row>
              <Row title="Chat history" desc="Delete all past questions and answers.">
                <button className="btn small" onClick={() => void api.invoke('chat:clear')}>Clear history</button>
              </Row>
              <Row title="Delete all data" desc="Signs you out and removes settings, local to-dos, reminders and chat history from this computer. The speech model is kept." keywords="reset erase">
                {confirmDelete ? (
                  <div className="row-gap">
                    <button className="btn small" onClick={() => setConfirmDelete(false)}>Cancel</button>
                    <button className="btn small danger" onClick={() => { setConfirmDelete(false); void api.invoke('data:deleteAll'); }}>Delete everything</button>
                  </div>
                ) : (
                  <button className="btn small danger" onClick={() => setConfirmDelete(true)}>Delete all data…</button>
                )}
              </Row>
            </section>
          )}

          {show('about') && (
            <section>
              <h2>About</h2>
              <Row title="Version" desc={`Parley ${info?.version ?? ''} (MVP preview). Working name; not for external use until the name is cleared.`} />
              <Row title="Data folder" desc={info?.dataDir} keywords="logs" />
            </section>
          )}
        </main>
      </div>
    </QueryCtx.Provider>
  );
}
