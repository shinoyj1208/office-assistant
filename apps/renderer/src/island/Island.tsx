import { useEffect, useLayoutEffect, useMemo, useRef, useState, type WheelEvent } from 'react';
import { getPersonality, greeting as personaGreeting } from '@parley/ai/src/personality';
import { api } from '../api';
import { Mascot } from '../ui/Mascot';
import { CheckIcon, CloseIcon, GearIcon, GridIcon, ListIcon, MailIcon, MicIcon, SendIcon, TypeIcon, UndoIcon } from '../ui/icons';
import { ControlCentre } from './ControlCentre';
import {
  cancelListening, confirmOutcome, finishListening, goIdle, onHotkey, openView, runTyped, talkHandsFree,
  toggleDictation, undoOutcome, useIsland, type ControlTab,
} from './store';

/** Report the rendered size so the main process can fit the window around the island. */
function useFitWindow(ref: React.RefObject<HTMLDivElement | null>) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const send = () => {
      const r = el.getBoundingClientRect();
      void api.invoke('island:resize', { width: Math.ceil(r.width) + 24, height: Math.ceil(r.height) + 18 });
    };
    send();
    const ro = new ResizeObserver(send);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
}

/** A greeting in the chosen personality; picked once per opening so it doesn't change while you look. */
function useGreeting() {
  const s = useIsland((x) => x.settings);
  return useMemo(
    () => personaGreeting(getPersonality(s?.personality), { allowSwearing: s?.allowSwearing ?? true, userName: s?.userName, hour: new Date().getHours() }),
    [s?.personality, s?.userName, s?.allowSwearing],
  );
}

function Bars({ level }: { level: number }) {
  const weights = [0.5, 0.8, 1, 0.75, 0.45];
  return (
    <div className="bars" aria-hidden>
      {weights.map((w, i) => (
        <span key={i} style={{ height: `${4 + Math.min(1, level * w * 1.6) * 16}px` }} />
      ))}
    </div>
  );
}

function Hub() {
  const settings = useIsland((s) => s.settings);
  const hello = useGreeting();
  const [text, setText] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const hk = settings?.hotkeys;
  const tip = hk?.assistant ? `Type, or hold ${hk.assistant.label} to talk` : 'Type a command or question';
  const go = (tab: ControlTab) => openView('control', tab);
  return (
    <div className="card hub" role="dialog" aria-label="Parley">
      <div className="hub-top">
        <Mascot mood="idle" size={30} />
        <div className="hub-title">
          <strong>{hello}</strong>
          <span className="sub">{tip}</span>
        </div>
        <button className="icon-btn ghost" aria-label="Close" title="Close (Esc)" onClick={goIdle}><CloseIcon size={14} /></button>
      </div>
      <form
        className="cmd"
        onSubmit={(e) => {
          e.preventDefault();
          const t = text;
          setText('');
          void runTyped(t);
        }}
      >
        <input
          ref={inputRef}
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Remind me to send the report at 4 PM"
          aria-label="Command"
        />
        <button className="icon-btn accent" aria-label="Run command" disabled={!text.trim()}><SendIcon size={14} /></button>
      </form>
      <div className="hub-actions">
        <button className="chip" onClick={talkHandsFree} title={hk?.assistant ? `Talk (${hk.assistant.label})` : 'Talk'}><MicIcon size={15} /><span>Talk</span></button>
        <button className="chip" onClick={() => void toggleDictation()} title={hk?.dictation ? `Dictate (${hk.dictation.label})` : 'Dictate'}><TypeIcon size={15} /><span>Dictate</span></button>
        <button className="chip" onClick={() => go('todo')}><ListIcon size={15} /><span>To-do</span></button>
        <button className="chip" onClick={() => go('mail')}><MailIcon size={15} /><span>Mail</span></button>
        <button className="chip" onClick={() => go('today')} title="Control Centre (scroll down)"><GridIcon size={15} /><span>More</span></button>
        <button className="chip" onClick={() => void api.invoke('window:openSettings')} aria-label="Settings" title="Settings"><GearIcon size={15} /></button>
      </div>
    </div>
  );
}

function Listening() {
  const listening = useIsland((s) => s.listening);
  const level = useIsland((s) => s.level);
  const settings = useIsland((s) => s.settings);
  if (!listening) return null;
  const label = listening.mode === 'dictation'
    ? listening.locked ? 'Dictating (locked)' : 'Dictating…'
    : listening.followUp ? "Go ahead, I'm listening…" : listening.handsFree ? 'Listening… pause when done' : 'Listening…';
  const chord = settings?.hotkeys[listening.mode]?.label;
  return (
    <div className="card pill listening" role="status" aria-live="polite">
      <Mascot mood="listening" size={22} level={level} />
      <span className="label">{label}</span>
      <Bars level={level} />
      {listening.locked || listening.handsFree ? (
        <button className="icon-btn accent sm" aria-label="Stop and transcribe" title={chord ? `Stop (${chord})` : 'Stop'} onClick={() => void finishListening()}><CheckIcon size={13} /></button>
      ) : null}
      <button className="icon-btn ghost sm" aria-label="Cancel" onClick={cancelListening}><CloseIcon size={13} /></button>
    </div>
  );
}

function Thinking() {
  const label = useIsland((s) => s.thinkingLabel);
  const model = useIsland((s) => s.model);
  const partial = useIsland((s) => s.partial);
  const pct = model?.downloading ? ` ${Math.round(model.progress * 100)}%` : '';
  if (partial) {
    // The answer as it's being written (and spoken).
    return (
      <div className="card result streaming" role="status" aria-live="polite" aria-busy="true">
        <div className="result-head">
          <Mascot mood="happy" size={24} />
          <div className="result-msg">{partial}<span className="caret" aria-hidden /></div>
        </div>
      </div>
    );
  }
  return (
    <div className="card pill thinking" role="status" aria-live="polite">
      <Mascot mood="thinking" size={22} />
      <span className="label">{label}{pct}</span>
      <span className="spinner" aria-hidden />
    </div>
  );
}

function Result() {
  const outcome = useIsland((s) => s.outcome);
  const notice = useIsland((s) => s.notice);
  const view = useIsland((s) => s.view);
  const set = useIsland((s) => s.set);
  if (notice && !outcome) {
    return (
      <div className="card pill result-notice" role="status" aria-live="polite">
        <Mascot mood={notice === 'Inserted' ? 'happy' : 'alert'} size={22} />
        <span className="label">{notice}</span>
      </div>
    );
  }
  if (!outcome) return null;
  const isError = view === 'error' || outcome.status === 'unknown' || outcome.status === 'disabled';
  return (
    <div
      className={`card result ${isError ? 'is-error' : ''}`}
      role="status"
      aria-live="polite"
      onMouseEnter={() => set({ hoverHold: true })}
      onMouseLeave={() => set({ hoverHold: false })}
    >
      <div className="result-head">
        <Mascot mood={isError ? 'alert' : 'happy'} size={24} />
        <div className="result-msg">{outcome.message}</div>
        <button className="icon-btn ghost sm" aria-label="Dismiss" onClick={goIdle}><CloseIcon size={13} /></button>
      </div>
      {outcome.speak && outcome.intentName !== 'ask' && outcome.speak.replace(/\.$/, '') !== outcome.message.replace(/\.$/, '') ? (
        <p className="result-say">{outcome.speak}</p>
      ) : null}
      {outcome.lines?.length ? (
        <ul className="result-lines">
          {outcome.lines.map((l, i) => <li key={i}>{l}</li>)}
        </ul>
      ) : null}
      {outcome.undoable ? (
        <div className="result-actions">
          <button className="btn small" onClick={() => void undoOutcome()}><UndoIcon size={13} /> Undo</button>
        </div>
      ) : null}
      {outcome.status === 'error' && /sign in/i.test(outcome.message) ? (
        <div className="result-actions">
          <button className="btn small accent" onClick={() => void api.invoke('window:openSettings', 'account')}>Open Account settings</button>
        </div>
      ) : null}
    </div>
  );
}

function Confirm() {
  const outcome = useIsland((s) => s.outcome);
  const yes = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    void api.invoke('island:focus', true).then(() => yes.current?.focus());
  }, []);
  if (!outcome) return null;
  return (
    <div className="card result confirm" role="alertdialog" aria-labelledby="confirm-title" aria-describedby="confirm-text">
      <div className="result-head">
        <Mascot mood="alert" size={24} />
        <div className="result-msg" id="confirm-title">Confirm this action</div>
      </div>
      <p className="confirm-text" id="confirm-text">{outcome.confirmText}</p>
      <div className="result-actions">
        <button className="btn small" onClick={() => void confirmOutcome(false)}>Cancel</button>
        <button ref={yes} className="btn small accent" onClick={() => void confirmOutcome(true)}>Confirm</button>
      </div>
    </div>
  );
}

function IdlePill() {
  const auth = useIsland((s) => s.auth);
  return (
    <button
      className="idle-pill"
      aria-label="Open Parley"
      title="Parley: click to open, scroll down for the Control Centre"
      onClick={() => {
        openView('hub');
        void api.invoke('island:focus', true);
      }}
    >
      <span className={`idle-dot ${auth?.signedIn ? 'on' : ''}`} />
    </button>
  );
}

export function Island() {
  const view = useIsland((s) => s.view);
  const set = useIsland((s) => s.set);
  const ref = useRef<HTMLDivElement>(null);
  useFitWindow(ref);

  useEffect(() => {
    void api.invoke('settings:get').then((settings) => set({ settings }));
    void api.invoke('auth:status').then((auth) => set({ auth }));
    void api.invoke('speech:modelStatus').then((model) => set({ model }));
    const offs = [
      api.on('hotkey', onHotkey),
      api.on('settings:changed', (settings) => set({ settings })),
      api.on('auth:changed', (auth) => set({ auth })),
      api.on('model:progress', (model) => set({ model })),
      api.on('island:show', ({ view: v, tab }) => {
        openView(v, (tab as ControlTab) ?? undefined);
        void api.invoke('island:focus', true);
      }),
      api.on('island:outcome', (o) => useIsland.getState().set({ outcome: o, view: 'result' })),
    ];
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const v = useIsland.getState().view;
        if (v === 'listening') cancelListening();
        else if (v === 'confirm') void confirmOutcome(false);
        else goIdle();
      }
    };
    const onBlur = () => {
      const v = useIsland.getState().view;
      if (v === 'hub' || v === 'control') goIdle();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('blur', onBlur);
    return () => {
      offs.forEach((f) => f());
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', onBlur);
    };
  }, [set]);

  const onWheel = (e: WheelEvent) => {
    const v = useIsland.getState().view;
    if ((e.target as HTMLElement).closest('.scroll')) return; // let lists scroll
    if (e.deltaY > 0) {
      if (v === 'idle') openView('hub');
      else if (v === 'hub') openView('control');
      if (v === 'idle' || v === 'hub') void api.invoke('island:focus', true);
    } else if (e.deltaY < 0) {
      if (v === 'control') openView('hub');
      else if (v === 'hub') goIdle();
    }
  };

  return (
    <div className="island-root">
      <div ref={ref} className={`island view-${view}`} onWheel={onWheel}>
        {view === 'idle' && <IdlePill />}
        {view === 'hub' && <Hub />}
        {view === 'control' && <ControlCentre />}
        {view === 'listening' && <Listening />}
        {view === 'thinking' && <Thinking />}
        {(view === 'result' || view === 'error') && <Result />}
        {view === 'confirm' && <Confirm />}
      </div>
    </div>
  );
}

