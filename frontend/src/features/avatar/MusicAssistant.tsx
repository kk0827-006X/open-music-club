import { useEffect, useRef, useState } from 'react';
import { answer, type Adjust } from './music/assistant.ts';
import type { SongAnalysis } from './music/use-song-outfit.ts';

export function MusicAssistant({
  analysis,
  onAdjust,
  onWorkshop,
  disabled,
}: {
  analysis: SongAnalysis;
  onAdjust: Adjust;
  onWorkshop: () => void;
  disabled: boolean;
}) {
  const [input, setInput] = useState('');
  const [turns, setTurns] = useState<{ question: string; reply: string }[]>([]);
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [turns]);
  function send(question: string) {
    if (disabled || !question.trim()) return;
    const result = answer(question, analysis);
    if (result.workshop) return onWorkshop();
    let reply = result.reply;
    if (result.values !== undefined) {
      const next = onAdjust(result.values, result.reroll);
      reply = next
        ? reply + ' 当前穿搭为' + next.label + '风格。'
        : '没有可更换的部件，请先检查自动换装的锁定设置。';
    }
    setTurns((prev) => [...prev.slice(-19), { question, reply }]);
    setInput('');
  }
  return (
    <details className="auto-panel music-chat">
      <summary>
        问问音乐小人 <small>本地规则助手</small>
      </summary>
      <div role="log" aria-label="音乐小人对话" ref={log}>
        {turns.length === 0 && <p>试试「怎么更像爵士」或「把能量调到 0.8」。对话仅在本页保留。</p>}
        {turns.map(({ question, reply }, i) => (
          <div key={i}>
            <p>{question}</p>
            <p>{reply}</p>
          </div>
        ))}
      </div>
      <div className="music-quick">
        {['什么风格？', '为什么这么搭？', '换一套', '恢复原样', '帮助'].map((q) => (
          <button key={q} type="button" disabled={disabled} onClick={() => send(q)}>
            {q}
          </button>
        ))}
      </div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          send(input.trim());
        }}
      >
        <input
          aria-label="向音乐小人提问"
          placeholder="输入问题或换装指令"
          maxLength={160}
          value={input}
          disabled={disabled}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault();
          }}
        />
        <button type="submit" className="btn btn--primary" disabled={disabled || !input.trim()}>
          发送
        </button>
      </form>
    </details>
  );
}
