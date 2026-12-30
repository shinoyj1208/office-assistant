// Settings > Personality (how Parley talks) and Settings > AI provider (what it chats with).
import { useEffect, useState } from 'react';
import { PERSONALITIES, personaVoice, type PersonalityId } from '@parley/ai/src/personality';
import { LOCAL_CHAT_MODEL, NATURAL_VOICES, ONLINE_VOICES, voiceModel, type AIStatus, type Settings, type VoiceStatus } from '@parley/shared';
import { api } from '../api';
import { speak } from '../audio/tts';
import { Row, Toggle } from './controls';

type Update = (p: Partial<Settings>) => void;

function useAIStatus() {
  const [st, setSt] = useState<AIStatus | null>(null);
  useEffect(() => {
    void api.invoke('ai:status').then(setSt);
    return api.on('ai:progress', setSt);
  }, []);
  return [st, setSt] as const;
}

function LocalModelControl({ st }: { st: AIStatus | null }) {
  if (!st) return null;
  const l = st.local;
  if (l.downloading) {
    return (
      <div className="progress-wrap">
        <div className="meter"><span style={{ width: `${Math.round(l.progress * 100)}%` }} /></div>
        <span className="sub">{Math.round(l.progress * 100)}%</span>
      </div>
    );
  }
  if (l.downloaded) return <span className="badge ok">Ready on this computer</span>;
  return (
    <div className="col">
      <button className="btn small accent" onClick={() => void api.invoke('ai:downloadLocal')}>Download chat model ({l.size.replace('about ', '')})</button>
      {l.error ? <span className="error-text">{l.error}</span> : null}
    </div>
  );
}

export function PersonalitySection({ s, update, voiceStatus }: { s: Settings; update: Update; voiceStatus: VoiceStatus | null }) {
  const [st] = useAIStatus();
  const choose = (id: PersonalityId) => {
    const p = PERSONALITIES[id];
    // Each personality comes with a matching voice (in the same voice model you use now) and its
    // own online voice; you can still change the voice afterwards.
    update({ personality: id, naturalVoice: personaVoice(p, voiceModel(s.naturalVoice)), voiceSpeed: p.speed, onlineVoiceName: '' });
  };
  const online = s.voiceEngine === 'online' && !!voiceStatus?.online.keySet;
  const localReady = !!voiceStatus?.models?.[voiceModel(s.naturalVoice)]?.downloaded;
  const hear = (id: PersonalityId) => {
    const p = PERSONALITIES[id];
    const line = !s.allowSwearing && p.cleanSample ? p.cleanSample : p.sample;
    void speak(line, s, { personality: id, speed: p.speed, engine: online ? 'online' : 'natural' });
  };
  const voiceLabel = (id: PersonalityId) => {
    const p = PERSONALITIES[id];
    if (online) {
      const list = ONLINE_VOICES[s.onlineVoiceProvider];
      return `${list.find((v) => v.id === p.voices[s.onlineVoiceProvider])?.label.split(' (')[0] ?? 'custom'} (online)`;
    }
    return NATURAL_VOICES.find((v) => v.id === personaVoice(p, voiceModel(s.naturalVoice)))?.label.split(' (')[0];
  };
  const chatReady = s.aiProvider === 'openai' || !!st?.local.downloaded;
  return (
    <section>
      <h2>Personality</h2>
      <p className="sub">How Parley talks to you: in spoken replies, in the chat, and in the words around every command. Facts like times and names are always said plainly.</p>
      <div className="persona-grid" role="radiogroup" aria-label="Personality">
        {(Object.keys(PERSONALITIES) as PersonalityId[]).map((id) => {
          const p = PERSONALITIES[id];
          return (
            <div key={id} role="radio" aria-checked={s.personality === id} tabIndex={0} className={`persona-card ${s.personality === id ? 'on' : ''}`}
              onClick={() => choose(id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(id); } }}>
              <div className="persona-head">
                <b>{p.name}</b>
                {id === 'chad' ? <span className="badge warn">{s.allowSwearing ? 'Swears' : 'Clean'}</span> : null}
              </div>
              <p className="sub">{p.tagline}</p>
              <p className="persona-sample">“{!s.allowSwearing && p.cleanSample ? p.cleanSample : p.sample}”</p>
              <div className="persona-foot">
                <span className="sub">Voice: {voiceLabel(id)}</span>
                <button className="btn tiny" disabled={!online && !localReady} title={online || localReady ? '' : 'Download the natural voice first (Voice & listening)'}
                  onClick={(e) => { e.stopPropagation(); hear(id); }}>Hear it</button>
              </div>
            </div>
          );
        })}
      </div>
      <Row title="Allow swearing" desc="Lets the Chad personality curse. Turn off for a clean version, for example when you share your screen." keywords="profanity explicit clean">
        <Toggle label="Allow swearing" checked={s.allowSwearing} onChange={(v) => update({ allowSwearing: v })} />
      </Row>
      <Row title="Keep the conversation going" desc="After Parley answers a spoken question, it listens again for a few seconds so you can reply without pressing anything. Stay quiet and it goes back to sleep." keywords="follow up conversation talk chat interactive">
        <Toggle label="Keep the conversation going" checked={s.followUp} onChange={(v) => update({ followUp: v })} />
      </Row>
      <Row title="Chat model" desc={chatReady ? 'Parley can chat about anything. Change it under AI provider.' : 'To chat about anything (not just commands), Parley needs a chat model. Until then it only knows a few phrases.'} keywords="llm conversation brain">
        <LocalModelControl st={st} />
      </Row>
    </section>
  );
}

const PRESETS = [
  { name: 'OpenAI', url: 'https://api.openai.com/v1', model: 'gpt-4o-mini', key: true },
  { name: 'Ollama (this PC)', url: 'http://localhost:11434/v1', model: 'llama3.2', key: false },
];

export function ChatModelSection({ s, update }: { s: Settings; update: Update }) {
  const [st, setSt] = useAIStatus();
  const [url, setUrl] = useState(s.apiBaseUrl);
  const [model, setModel] = useState(s.apiModel);
  const [key, setKey] = useState('');
  const [test, setTest] = useState<{ busy: boolean; text?: string; ok?: boolean }>({ busy: false });
  useEffect(() => { setUrl(s.apiBaseUrl); setModel(s.apiModel); }, [s.apiBaseUrl, s.apiModel]);
  const runTest = async () => {
    setTest({ busy: true });
    const r = await api.invoke('ai:test');
    setTest({ busy: false, ok: r.ok, text: r.ok ? `“${r.reply}” (${((r.ms ?? 0) / 1000).toFixed(1)} s)` : r.error });
  };
  const saveKey = async () => {
    try {
      setSt(await api.invoke('ai:setApiKey', key));
      setKey('');
    } catch (e) {
      setTest({ busy: false, ok: false, text: (e as Error).message });
    }
  };
  const validUrl = /^https:\/\/\S+$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/\S*)?$/.test(url.trim());
  return (
    <section>
      <h2>AI provider</h2>
      <p className="sub">What Parley thinks with when you chat or ask a question. Commands like reminders and opening apps never depend on it, and they are always checked against a fixed list before anything runs.</p>
      <Row title={LOCAL_CHAT_MODEL.label} desc="Private and offline: nothing leaves this computer. It's a small model, so it's good for chatting and quick ideas, but it can get facts wrong. Replies take a few seconds." keywords="local offline gemma llm">
        <div className="col">
          <input type="radio" name="provider" aria-label="Chat model on this computer" checked={s.aiProvider === 'local' || s.aiProvider === 'mock'} onChange={() => update({ aiProvider: 'local' })} />
          <LocalModelControl st={st} />
        </div>
      </Row>
      <Row title="OpenAI-compatible service" desc="Much smarter conversation. Works with OpenAI, Azure OpenAI, Groq or OpenRouter, or with Ollama and LM Studio running on this PC. With an online service, what you say to Parley in chat is sent there." keywords="openai api key ollama lm studio groq gpt">
        <input type="radio" name="provider" aria-label="OpenAI-compatible service" checked={s.aiProvider === 'openai'} onChange={() => update({ aiProvider: 'openai' })} />
      </Row>
      {s.aiProvider === 'openai' ? (
        <div className="api-box">
          <div className="row-gap">
            {PRESETS.map((p) => (
              <button key={p.name} className="btn tiny" onClick={() => { setUrl(p.url); setModel(p.model); update({ apiBaseUrl: p.url, apiModel: p.model }); }}>{p.name}</button>
            ))}
          </div>
          <label className="field">Server address
            <input value={url} onChange={(e) => setUrl(e.target.value)} onBlur={() => validUrl && update({ apiBaseUrl: url.trim() })} placeholder="https://api.openai.com/v1" aria-label="Server address" />
          </label>
          {!validUrl ? <span className="error-text">Use an https:// address, or http://localhost for a server on this PC.</span> : null}
          <label className="field">Model
            <input value={model} onChange={(e) => setModel(e.target.value)} onBlur={() => model.trim() && update({ apiModel: model.trim() })} placeholder="gpt-4o-mini" aria-label="Model" />
          </label>
          <label className="field">API key {st?.apiKeySet ? <span className="badge ok">Saved, encrypted</span> : <span className="sub">(not needed for Ollama)</span>}
            <div className="row-gap">
              <input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder={st?.apiKeySet ? 'Enter a new key to replace it' : 'sk-…'} aria-label="API key" autoComplete="off" />
              <button className="btn small" disabled={!key.trim()} onClick={() => void saveKey()}>Save key</button>
              {st?.apiKeySet ? <button className="btn small ghost" onClick={() => void api.invoke('ai:setApiKey', '').then(setSt)}>Remove</button> : null}
            </div>
          </label>
          <div className="row-gap">
            <button className="btn small accent" disabled={test.busy} onClick={() => void runTest()}>{test.busy ? 'Testing…' : 'Test'}</button>
            {test.text ? <span className={test.ok ? 'heard' : 'error-text'}>{test.text}</span> : null}
          </div>
          <p className="sub">If the service is unreachable, Parley uses the chat model on this computer when it's downloaded.</p>
        </div>
      ) : null}
      {[
        { label: 'Microsoft 365 Copilot', desc: 'Phase 2. Needs a work account, a Copilot licence and IT approval.' },
        { label: 'Azure OpenAI with vision', desc: "Phase 3. Runs in your company's Azure tenant; adds circle-to-ask." },
      ].map((p) => (
        <Row key={p.label} title={p.label} desc={p.desc} keywords="provider copilot azure">
          <input type="radio" name="provider" aria-label={p.label} checked={false} disabled />
        </Row>
      ))}
    </section>
  );
}
