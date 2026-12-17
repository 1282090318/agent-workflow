import { useRef, useState, type FormEvent, type RefObject } from 'react';
import Icon from '../primitives/Icon';
import { simpleError, workflowNameProblem } from './logic';
import { useModalDialog } from './useModalDialog';

type Props = {
  trigger: RefObject<HTMLElement | null>;
  defaultName: string;
  onClose: () => void;
  onCreate: (name: string) => Promise<void>;
};

export default function NewWorkflowDialog({ trigger, defaultName, onClose, onCreate }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(defaultName);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const busyRef = useRef(false);
  busyRef.current = busy;
  const requestClose = () => {
    if (!busyRef.current) onClose();
  };
  const onCancel = useModalDialog({ dialog, trigger, initialFocus: input, onClose: requestClose });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const invalid = workflowNameProblem(name);
    if (invalid) {
      setProblem(invalid);
      input.current?.focus();
      return;
    }
    setBusy(true);
    setProblem('');
    try {
      await onCreate(name.trim());
    } catch (error) {
      setProblem(simpleError(error, '无法新建工作流，请重试。'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="proj-dialog proj-small-dialog"
      aria-labelledby="proj-new-workflow-title"
      aria-describedby="proj-new-workflow-description"
      onCancel={onCancel}
    >
      <form className="proj-dialog-layout" onSubmit={submit} noValidate>
        <header className="proj-dialog-head">
          <h2 id="proj-new-workflow-title">新建工作流</h2>
          <p id="proj-new-workflow-description">
            新工作流使用空白图（开始 → 结束），创建后可在画布上编辑并保存版本。
          </p>
        </header>
        <div className="proj-dialog-body">
          {problem && (
            <p className="proj-alert" role="alert">
              {problem}
            </p>
          )}
          <div className="proj-field">
            <label className="proj-label" htmlFor="proj-new-workflow-name">
              工作流名称 <span className="proj-required">必填</span>
            </label>
            <input
              ref={input}
              id="proj-new-workflow-name"
              type="text"
              autoComplete="off"
              value={name}
              disabled={busy}
              onFocus={(event) => event.currentTarget.select()}
              onChange={(event) => {
                setName(event.target.value);
                if (problem) setProblem('');
              }}
            />
          </div>
        </div>
        <footer className="proj-dialog-foot">
          <p className="proj-foot-status" role="status">
            {busy ? '正在创建工作流…' : ''}
          </p>
          <button
            type="button"
            className="proj-btn"
            aria-disabled={busy || undefined}
            onClick={requestClose}
          >
            取消
          </button>
          <button
            type="submit"
            className="proj-btn primary"
            disabled={busy}
            aria-disabled={busy || undefined}
          >
            <Icon name="plus-lg" size={14} />
            {busy ? '正在创建…' : '创建工作流'}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
