import { useEffect, useState } from 'react';
import Icon from './Icon';

export default function CopyButton({ label, value }: { label: string; value: string | (() => string) }) {
  const [feedback, set] = useState('');
  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => set(''), 2400);
    return () => clearTimeout(timer);
  }, [feedback]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(typeof value === 'string' ? value : value());
      set('已复制');
    } catch {
      set('复制失败，请手动复制');
    }
  }
  return (
    <button type="button" onClick={copy} aria-live="polite">
      <Icon name="copy" size={13} /> {feedback || label}
    </button>
  );
}
