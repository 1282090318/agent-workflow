import { useLayoutEffect, useState } from 'react';
import Icon from '../primitives/Icon';

export default function ThemePicker() {
  const [choice, set] = useState(() => localStorage.getItem('weave.theme') || 'system');
  useLayoutEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)');
    const sync = () => {
      document.documentElement.dataset.theme =
        choice === 'system' ? (media.matches ? 'dark' : 'light') : choice;
    };
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, [choice]);
  return (
    <label className="theme-picker">
      <Icon name={choice === 'system' ? 'display' : choice === 'dark' ? 'moon-stars' : 'sun'} size={15} />
      <select
        aria-label="外观主题"
        value={choice}
        onChange={(e) => {
          localStorage.setItem('weave.theme', e.target.value);
          set(e.target.value);
        }}
      >
        <option value="system">跟随系统</option>
        <option value="light">浅色</option>
        <option value="dark">深色</option>
      </select>
    </label>
  );
}
