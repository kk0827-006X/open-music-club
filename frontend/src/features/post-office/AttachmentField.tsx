import { useRef, type ChangeEvent } from 'react';
import { Icon, IconButton } from '../../shared/react/ui.tsx';
import type { PostAttachment } from '../../services/post-office.ts';
import { formatFileSize } from './helpers.ts';

export type AttachmentItem = PostAttachment & { pending?: boolean };

export function AttachmentField({
  attachments,
  busy,
  status,
  onSelectFiles,
  onRemove,
}: {
  attachments: AttachmentItem[];
  busy: boolean;
  status: { text: string; error: boolean };
  onSelectFiles: (files: FileList | null) => void;
  onRemove: (item: AttachmentItem) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.currentTarget.files;
    onSelectFiles(files);
    event.currentTarget.value = '';
  };

  return (
    <div className="post-field">
      <span className="post-field-row">
        <span>附件</span>
        <small>最多 3 个 · 图片 / PDF / TXT / ZIP / DOCX · 单个 5MB</small>
      </span>
      <div className="post-attachment-bar">
        <input
          ref={inputRef}
          type="file"
          data-compose-files
          multiple
          hidden
          disabled={busy}
          accept="image/jpeg,image/png,image/webp,image/gif,application/pdf,text/plain,application/zip,.docx"
          onChange={handleChange}
        />
        <button
          type="button"
          className="post-ghost-button"
          disabled={busy || attachments.length >= 3}
          onClick={() => inputRef.current?.click()}
        >
          <Icon name="upload" />
          <span>添加图片或文件</span>
        </button>
        {status.text && (
          <span
            className="post-field-hint"
            data-compose-attachment-status
            data-error={status.error}
            role="status"
          >
            {status.text}
          </span>
        )}
      </div>
      {attachments.length > 0 && (
        <div className="post-attachment-list" data-compose-attachments>
          {attachments.map((item) => (
            <div key={item.id} className="post-attachment-chip" data-attachment-id={item.id}>
              {item.kind === 'image' ? (
                <img src={item.url} alt={item.name} loading="lazy" />
              ) : (
                <span className="post-attachment-icon" aria-hidden="true">
                  ▤
                </span>
              )}
              <span className="post-attachment-copy">
                <strong>{item.name}</strong>
                <small>{formatFileSize(item.size)}</small>
              </span>
              <IconButton
                icon="close"
                className="post-icon-button"
                data-compose-remove-attachment={item.id}
                disabled={busy}
                aria-label={`移除 ${item.name}`}
                onClick={() => onRemove(item)}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
