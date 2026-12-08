import { useState } from 'react';
import { Modal, ModalAction } from '../../shared/react/ui.tsx';
import SquishSwitch from '../../shared/react/react-bits/SquishSwitch.tsx';
import {
  formatDate,
  type PostBlock,
  type PostMember,
  type PostSettings,
} from '../../services/post-office.ts';

export function PreferencesModal({
  open,
  busy,
  settings,
  blocks,
  members,
  status,
  onClose,
  onToggleNotify,
  onBlock,
  onUnblock,
}: {
  open: boolean;
  busy: boolean;
  settings: PostSettings | null;
  blocks: PostBlock[];
  members: PostMember[];
  status: { text: string; error: boolean };
  onClose: () => void;
  onToggleNotify: (enabled: boolean) => void;
  onBlock: (userId: number) => void;
  onUnblock: (userId: number) => void;
}) {
  const [selectedId, setSelectedId] = useState('');
  const blockedIds = new Set(blocks.map((item) => item.id));
  const candidates = members.filter((member) => !blockedIds.has(member.id));

  return (
    <Modal
      open={open}
      busy={busy}
      onClose={onClose}
      closeButton={{ label: '关闭邮局偏好', marker: 'data-post-prefs-close' }}
      className="user-create-dialog post-prefs-dialog"
      data-post-prefs-modal
      aria-labelledby="post-prefs-title"
      aria-describedby="post-prefs-description"
    >
      <h2 id="post-prefs-title">提醒与拒收名单</h2>
      <p id="post-prefs-description">拒收只拦截新的投递，不会删除已有历史信件。</p>

      <div className="post-prefs-row">
        <div>
          <strong>站内未读提醒</strong>
          <small>在左侧信箱与切换栏显示未读数量</small>
        </div>
        <SquishSwitch
          ariaLabel="站内未读提醒"
          width={56}
          height={28}
          radius={14}
          checked={settings?.notifyInApp ?? true}
          disabled={busy || !settings}
          onChange={onToggleNotify}
        />
      </div>

      <div className="post-prefs-blocks">
        <h4>拒收名单</h4>
        <ul className="post-block-list">
          {blocks.length ? (
            blocks.map((block) => (
              <li key={block.id}>
                <span>{block.nickname}</span>
                <small>{formatDate(block.createdAt)} 加入</small>
                <button
                  type="button"
                  className="post-ghost-button"
                  data-post-unblock={block.id}
                  disabled={busy}
                  onClick={() => onUnblock(block.id)}
                >
                  解除拒收
                </button>
              </li>
            ))
          ) : (
            <li className="post-empty">还没有拒收任何成员。</li>
          )}
        </ul>

        <div className="post-block-add">
          <select
            data-post-block-select
            aria-label="选择要拒收的成员"
            value={selectedId}
            disabled={busy || !candidates.length}
            onChange={(event) => setSelectedId(event.target.value)}
          >
            <option value="">{candidates.length ? '选择成员' : '暂无可添加成员'}</option>
            {candidates.map((member) => (
              <option key={member.id} value={String(member.id)}>
                {member.nickname}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="post-ghost-button"
            data-post-block-add
            disabled={busy || !selectedId}
            onClick={() => {
              const id = Number(selectedId);
              if (Number.isSafeInteger(id) && id > 0) {
                onBlock(id);
                setSelectedId('');
              }
            }}
          >
            加入拒收
          </button>
        </div>
      </div>

      {status.text && (
        <p
          className="post-field-hint"
          data-post-prefs-status
          data-error={status.error}
          role="status"
        >
          {status.text}
        </p>
      )}

      <div className="user-dialog-actions">
        <ModalAction variant="confirm" disabled={busy} onClick={onClose}>
          完成
        </ModalAction>
      </div>
    </Modal>
  );
}
