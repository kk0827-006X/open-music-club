import LineSidebar from '../../shared/react/LineSidebar.tsx';

export type FootprintTab = 'timeline' | 'milestone' | 'studio' | 'square';

export const footprintTabs = [
  { id: 'timeline', label: '时光轴', english: 'TIMELINE', title: '音乐足迹时光轴' },
  { id: 'milestone', label: '听歌里程', english: 'MILESTONE', title: '我的听歌里程' },
  { id: 'studio', label: '回忆卡片', english: 'CARD STUDIO', title: '回忆卡片工坊' },
  { id: 'square', label: '足迹广场', english: 'SQUARE', title: '足迹广场' },
] as const;

export type FootprintSidebarItem = {
  id: string;
  label: string;
  english: string;
  data: Record<`data-${string}`, string>;
  unread?: number;
  select: () => void;
};

export function FootprintSidebar({
  active,
  enabled,
  onChange,
  postItems = [],
}: {
  active?: string;
  enabled: boolean;
  onChange: (tab: FootprintTab) => void;
  postItems?: FootprintSidebarItem[];
}) {
  const items: FootprintSidebarItem[] = [
    ...footprintTabs.map((tab) => ({
      ...tab,
      data: { 'data-fp-tab': tab.id },
      select: () => onChange(tab.id),
    })),
    ...postItems,
  ];
  return (
    <>
      <p className="fp-eyebrow">MUSIC FOOTPRINT / 音乐足迹</p>
      <LineSidebar
        ariaLabel="音乐足迹功能"
        items={items.map((item) => item.label)}
        activeIndex={items.findIndex((item) => item.id === active)}
        enabled={enabled}
        showIndex={false}
        markerLength={26}
        markerGap={12}
        maxShift={12}
        itemGap={20}
        fontSize={0.83}
        className="member-line-sidebar fp-sidebar-nav"
        getItemProps={(index) => ({
          ...items[index].data,
          title: items[index].label,
        })}
        renderLabel={(label, index) => (
          <>
            <strong>
              {label}
              {Boolean(items[index].unread) && (
                <em className="fp-sidebar-unread">{items[index].unread}</em>
              )}
            </strong>
            <small>{items[index].english}</small>
          </>
        )}
        onItemClick={(index) => items[index].select()}
      />
      <p className="fp-sidebar-foot">
        <i />
        听过、写过、分享过
        <br />
        都算数。
      </p>
    </>
  );
}
