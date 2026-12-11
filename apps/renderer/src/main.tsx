import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { Island } from './island/Island';
import { SettingsApp } from './settings/Settings';

const hash = window.location.hash.replace(/^#/, '');
const isIsland = hash === 'island';
document.documentElement.dataset.view = isIsland ? 'island' : 'settings';

createRoot(document.getElementById('root')!).render(
  <StrictMode>{isIsland ? <Island /> : <SettingsApp initialSection={hash.split(':')[1] ?? 'welcome'} />}</StrictMode>,
);
