import { useState, type Dispatch, type SetStateAction } from 'react';
import type {
  CardStyle,
  MemoryCard,
  createFootprintClient,
} from '../../services/music/footprint.ts';

type Setter<T> = Dispatch<SetStateAction<T>>;
type Options = {
  api: ReturnType<typeof createFootprintClient>;
  preview: MemoryCard | null;
  setPreview: Setter<MemoryCard | null>;
  setCards: Setter<MemoryCard[]>;
  setCardTotal: Setter<number>;
  setSelected: Setter<number[]>;
  title: string;
  selected: number[];
  day?: string;
  onSaved: () => void;
  mutate: (
    action: (signal: AbortSignal) => Promise<unknown>,
    message: string,
    after?: () => void,
    refresh?: boolean,
  ) => Promise<void>;
};

// 写请求复用页面代数和取消机制；收到服务器确认后才更新卡面，失败保留原颜色。
export function useCardStyles(options: Options) {
  const {
    api,
    preview,
    setPreview,
    setCards,
    setCardTotal,
    setSelected,
    title,
    selected,
    day,
    onSaved,
    mutate,
  } = options;
  const [draft, setDraft] = useState<MemoryCard | null>(null);
  const [style, setStyle] = useState<CardStyle>('auto');
  const value = preview ? (preview.data.style ?? 'auto') : style;
  const change = (style: CardStyle) => {
    if (!preview) {
      setStyle(style);
      return;
    }
    void mutate(
      async (signal) => {
        const card = await api.updateCardStyle(preview.id, style, signal);
        if (signal.aborted) return;
        setPreview((previous) => (previous?.id === card.id ? card : previous));
        setCards((previous) => previous.map((item) => (item.id === card.id ? card : item)));
      },
      '卡片风格已保存',
      undefined,
      false,
    );
  };
  const generate = () =>
    mutate(
      async (signal) => {
        const card = await api.previewCard(selected, signal, day);
        if (signal.aborted) return;
        setStyle('auto');
        setDraft(card);
      },
      '回忆卡片预览已就绪',
      undefined,
      false,
    );
  const save = () =>
    mutate(
      async (signal) => {
        const card = await api.createCard(
          title.trim() || '我的听歌回忆',
          selected,
          signal,
          style,
          day,
        );
        if (signal.aborted) return;
        setPreview(card);
        setDraft(null);
        setCards((previous) => [card, ...previous.filter((item) => item.id !== card.id)]);
        setCardTotal((total) => total + 1);
        setSelected([]);
        onSaved();
      },
      '回忆卡片已生成',
      undefined,
      false,
    );
  return {
    value,
    change,
    generate,
    save,
    discard: () => setDraft(null),
    draft: draft && {
      ...draft,
      title: title.trim() || draft.title,
      data: { ...draft.data, style },
    },
  };
}
