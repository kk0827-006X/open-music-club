import { Modal, ModalAction } from '../../shared/react/ui.tsx';
import type { ConfirmDialogState } from './types.ts';

export function ConfirmDeleteModal({
  dialog,
  active,
  busy,
  onClose,
  onConfirm,
}: {
  dialog: ConfirmDialogState;
  active: boolean;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const permanent = dialog?.kind === 'purge-trash' || dialog?.letter.status === 'draft';
  return (
    <Modal
      open={dialog !== null && active}
      busy={busy}
      onClose={onClose}
      closeButton={{ label: '取消操作', marker: 'data-post-confirm-close' }}
      className="user-create-dialog user-delete-dialog"
      data-post-confirm-modal
      aria-labelledby="post-confirm-title"
      aria-describedby="post-confirm-description"
    >
      <h2 id="post-confirm-title">
        {dialog?.kind === 'purge-trash'
          ? '彻底删除这封信？'
          : dialog?.letter.status === 'draft'
            ? '删除这份草稿？'
            : '把信件移入回收站？'}
      </h2>
      <p id="post-confirm-description">
        {permanent ? '此操作不可撤销。' : '移入回收站后 30 天内可以恢复。'}
      </p>
      <div className="user-dialog-actions">
        <ModalAction variant="cancel" autoFocus disabled={busy} onClick={onClose}>
          取消
        </ModalAction>
        <ModalAction variant="confirm" data-post-confirm-ok disabled={busy} onClick={onConfirm}>
          确认删除
        </ModalAction>
      </div>
    </Modal>
  );
}
