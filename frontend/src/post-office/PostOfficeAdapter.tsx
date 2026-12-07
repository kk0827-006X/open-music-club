import { useEffect, useRef } from 'react';
import type { SearchItem } from '../shared/music.ts';
import { useLatest } from '../shared/react/hooks.ts';
import { mountPostOfficePage } from './post-office-page.ts';

type Props = {
  active: boolean;
  role?: 'user' | 'admin';
  play: (song: SearchItem) => Promise<void> | void;
  enqueue: (song: SearchItem) => void;
  openFriends: () => void;
};

export default function PostOfficeAdapter({
  active,
  role = 'user',
  play,
  enqueue,
  openFriends,
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const page = useRef<ReturnType<typeof mountPostOfficePage> | null>(null);
  const commands = useLatest({ play, enqueue, openFriends });

  useEffect(() => {
    if (!host.current) return;
    const mounted = mountPostOfficePage(host.current, {
      active: false,
      role,
      play: (song) => commands.current.play(song),
      enqueue: (song) => commands.current.enqueue(song),
      openFriends: () => commands.current.openFriends(),
    });
    page.current = mounted;
    return () => {
      mounted.destroy();
      page.current = null;
    };
  }, [commands, role]);

  useEffect(() => {
    page.current?.setActive(active);
  }, [active, role]);

  return <div ref={host} />;
}
