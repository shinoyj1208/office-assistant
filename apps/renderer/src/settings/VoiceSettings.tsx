// Settings > Voice & listening: which voice speaks Parley's replies.
import { useEffect, useState } from 'react';
import { PERSONALITIES } from '@parley/ai/src/personality';
import {
  LOCAL_VOICE_MODELS, NATURAL_VOICES, ONLINE_VOICES, voiceModel, type LocalVoiceModel, type Settings, type VoiceStatus,
} from '@parley/shared';
import { api } from '../api';
import { listVoices, speak } from '../audio/tts';
import { Row } from './controls';

type Update = (p: Partial<Settings>) => void;
const SAMPLE = "Hi! I've added that to your to-do list. Anything else?";

/** Download button or progress for one local voice model. */
export function VoiceControl({ status, model }: { status: VoiceStatus | null; model?: LocalVoiceModel }) {
  if (!status) return null;
  const m = model ?? status.model;
  const st = status.models?.[m] ?? status;
  const info = LOCAL_VOICE_MODELS[m];
  if (st.downloading) {
    return (
      <div className="progress-wrap">
        <div className="meter"><span style={{ width: `${Math.round(st.progress * 100)}%` }} /></div>
        <span className="sub">{Math.round(st.progress * 100)}%</span>
      </div>
    );
  }
  if (st.downloaded) return <span className="badge ok">Ready on this computer</span>;
  return (
    <div className="col">
      <button className="btn small accent" onClick={() => void api.invoke('voice:download', m)}>Download {info.label} ({info.size.replace('about ', '')})</button>
      <span className="sub">Until then, Parley uses the Windows voice.</span>
      {st.error ? <span className="error-text">{st.error}</span> : null}
    </div>
  );
}

function LocalVoicePicker({ s, update, status, backup }: { s: Settings; update: Update; status: VoiceStatus | null; backup: boolean }) {
  const model = voiceModel(s.naturalVoice);
  const ready = !!status?.models?.[model]?.downloaded;
  return (
    <>
      <Row
        title={backup ? 'Backup voice' : 'Voice'}
        desc={backup ? "Runs on this computer. Used when you're offline or the online voice doesn't answer." : `${LOCAL_VOICE_MODELS[model].label}: ${LOCAL_VOICE_MODELS[model].desc}`}
        keywords="speaker tts kokoro supertonic natural"
      >
        <div className="col">
          <div className="row-gap">
            <select value={s.naturalVoice} onChange={(e) => update({ naturalVoice: e.target.value })} aria-label="Voice on this computer">
              {(Object.keys(LOCAL_VOICE_MODELS) as LocalVoiceModel[]).map((m) => (
                <optgroup key={m} label={`${LOCAL_VOICE_MODELS[m].label}${status?.models?.[m]?.downloaded ? '' : ' (download needed)'}`}>
                  {NATURAL_VOICES.filter((v) => v.model === m).map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
                </optgroup>
              ))}
            </select>
            <button className="btn small" disabled={!ready} onClick={() => void speak(SAMPLE, s, { engine: 'natural', voice: s.naturalVoice })}>Play</button>
          </div>
          <VoiceControl status={status} model={model} />
        </div>
      </Row>
      <Row title="Speaking speed" desc={`${s.voiceSpeed.toFixed(2)}× (voices on this computer)`} keywords="rate">
        <input type="range" min={0.8} max={1.3} step={0.05} value={s.voiceSpeed} aria-label="Speaking speed" onChange={(e) => update({ voiceSpeed: Number(e.target.value) })} />
      </Row>
    </>
  );
}

function OnlineVoice({ s, update, status }: { s: Settings; update: Update; status: VoiceStatus | null }) {
  const provider = s.onlineVoiceProvider;
  const [url, setUrl] = useState(s.onlineVoiceBaseUrl);
  const [model, setModel] = useState(s.onlineVoiceModel);
  const [customId, setCustomId] = useState(s.onlineVoiceName);
  const [key, setKey] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setUrl(s.onlineVoiceBaseUrl); setModel(s.onlineVoiceModel); setCustomId(s.onlineVoiceName); }, [s.onlineVoiceBaseUrl, s.onlineVoiceModel, s.onlineVoiceName]);
  const persona = PERSONALITIES[s.personality] ?? PERSONALITIES.classic;
  const personaVoice = persona.voices[provider];
  const known = ONLINE_VOICES[provider];
  const validUrl = /^https:\/\/\S+$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/\S*)?$/.test(url.trim());
  const keySet = !!status?.online.keySet;
  const setProvider = (p: Settings['onlineVoiceProvider']) =>
    update({ onlineVoiceProvider: p, onlineVoiceModel: p === 'openai' ? 'gpt-4o-mini-tts' : 'eleven_flash_v2_5', onlineVoiceName: '' });
  const saveKey = async (k: string) => {
    try {
      await api.invoke('voice:setOnlineKey', provider, k);
      setKey('');
      setMsg(null);
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
  };
  const test = async () => {
    setBusy(true);
    const r = await api.invoke('voice:testOnline');
    setBusy(false);
    setMsg(r.ok ? { ok: true, text: `Working. First sound after ${((r.ms ?? 0) / 1000).toFixed(1)} s.` } : { ok: false, text: r.error ?? 'It failed.' });
    if (r.ok) void speak(persona.sample, s, { engine: 'online' });
  };
  return (
    <div className="api-box">
      <label className="field">Service
        <div className="row-gap">
          <select value={provider} onChange={(e) => setProvider(e.target.value as Settings['onlineVoiceProvider'])} aria-label="Voice service">
            <option value="openai">OpenAI (or compatible)</option>
            <option value="elevenlabs">ElevenLabs</option>
          </select>
        </div>
      </label>
      {provider === 'openai' ? (
        <label className="field">Server address
          <input value={url} onChange={(e) => setUrl(e.target.value)} onBlur={() => validUrl && update({ onlineVoiceBaseUrl: url.trim() })} aria-label="Voice server address" />
          {!validUrl ? <span className="error-text">Use an https:// address, or http://localhost for a server on this PC.</span> : null}
        </label>
      ) : null}
      <label className="field">Model
        <input value={model} onChange={(e) => setModel(e.target.value)} onBlur={() => model.trim() && update({ onlineVoiceModel: model.trim() })} aria-label="Voice model" />
        <span className="sub">{provider === 'openai' ? 'gpt-4o-mini-tts speaks in each personality\'s style (calm, upbeat or cocky). About 1.5 cents per minute of speech.' : 'eleven_flash_v2_5 is fast and natural; eleven_multilingual_v2 is richer but slower.'}</span>
      </label>
      <label className="field">Voice
        <div className="row-gap">
          <select
            value={known.some((v) => v.id === s.onlineVoiceName) || !s.onlineVoiceName ? s.onlineVoiceName : '__custom'}
            onChange={(e) => e.target.value !== '__custom' && update({ onlineVoiceName: e.target.value })}
            aria-label="Online voice"
          >
            <option value="">Match the personality ({known.find((v) => v.id === personaVoice)?.label ?? personaVoice})</option>
            {known.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
            {provider === 'elevenlabs' ? <option value="__custom">Another voice ID…</option> : null}
          </select>
        </div>
        {provider === 'elevenlabs' ? (
          <input value={customId} onChange={(e) => setCustomId(e.target.value)} onBlur={() => update({ onlineVoiceName: customId.trim() })} placeholder="Or paste a voice ID from your ElevenLabs voice library" aria-label="ElevenLabs voice ID" />
        ) : null}
      </label>
      <label className="field">API key {keySet ? <span className="badge ok">Saved, encrypted</span> : null}
        <div className="row-gap">
          <input type="password" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" aria-label="Voice API key"
            placeholder={keySet ? 'Enter a new key to replace it' : provider === 'openai' ? 'sk-… (or leave empty to reuse the chat key for the same server)' : 'Your ElevenLabs API key'} />
          <button className="btn small" disabled={!key.trim()} onClick={() => void saveKey(key)}>Save key</button>
          {keySet ? <button className="btn small ghost" onClick={() => void saveKey('')}>Remove</button> : null}
        </div>
      </label>
      <div className="row-gap">
        <button className="btn small accent" disabled={busy || !keySet} onClick={() => void test()}>{busy ? 'Testing…' : 'Test and play'}</button>
        {msg ? <span className={msg.ok ? 'heard' : 'error-text'}>{msg.text}</span> : status?.online.error ? <span className="error-text">Last reply used the backup voice: {status.online.error}</span> : null}
      </div>
      <p className="sub">The text of each spoken reply is sent to {provider === 'openai' ? 'the server above' : 'ElevenLabs'} to be turned into speech. Your voice recordings never are: listening always stays on this computer.</p>
    </div>
  );
}

export function VoiceOutputSettings({ s, update, status }: { s: Settings; update: Update; status: VoiceStatus | null }) {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  useEffect(() => { void listVoices().then((v) => setVoices(v.filter((x) => x.lang.startsWith('en')))); }, []);
  return (
    <>
      <Row title="Voice type" desc="Natural voices run on this computer and sound like a person. Online voices sound the most human but need the internet and a paid account." keywords="speaker tts humanized robotic online openai elevenlabs">
        <select value={s.voiceEngine} onChange={(e) => update({ voiceEngine: e.target.value as Settings['voiceEngine'] })} aria-label="Voice type">
          <option value="natural">Natural, on this computer (recommended)</option>
          <option value="online">Online voice (most human)</option>
          <option value="system">Windows voice</option>
        </select>
      </Row>
      {s.voiceEngine === 'online' ? <OnlineVoice s={s} update={update} status={status} /> : null}
      {s.voiceEngine !== 'system' ? (
        <LocalVoicePicker s={s} update={update} status={status} backup={s.voiceEngine === 'online'} />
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
    </>
  );
}
