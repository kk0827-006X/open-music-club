import { useState, type Dispatch, type SetStateAction } from 'react';
import type {
  CardStyle,
  MemoryCard,
  createFootprintClient,
} from '../../services/music/footprint.ts';

type Setter<T> = Dispatch<SetStateAction<T>>;
type Options = {
  api: ReturnType<typeof createFootprintClient>;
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

// 只有草稿能修改配色；保存成功后展示服务器返回的快照。
export function useCardStyles(options: Options) {
  const {
    api,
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
    value: style,
    change: setStyle,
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
