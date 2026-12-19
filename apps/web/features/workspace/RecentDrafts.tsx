import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ChevronRight, History, ImageIcon } from 'lucide-react';
import type { Session } from '@zimage/domain';
import { ContentDialog } from '@/features/controls/NativeControls';
import { PreviewImage } from '@/features/controls/PreviewImage';
import { recordRows } from '@/features/commerce/workbench/library-data';
import { toolFor } from '@/features/commerce/workbench/tools';
import type { ComposerState } from '@/store/workspace-store';
import { sessionHref } from './workspace-route';
import s from './studio.module.css';

type Props = {
  owner: string;
  composers: Record<string, ComposerState>;
  sessions: Session[];
  onClose: () => void;
};

type Item = { title: string; subtitle: string; src?: string; savedAt: number; href: string };

export default function RecentDrafts({ owner, composers, sessions, onClose }: Props) {
  const [list, setList] = useState<{ owner: string; items: Item[] }>();
  useEffect(() => {
    let live = true;
    const urls: string[] = [];
    void Promise.resolve().then(() => {
      if (!live) return;
      const items: Item[] = recordRows(owner, []).map((row) => ({
        title: row.title,
        subtitle: [toolFor(row.tool)?.title, row.info].filter(Boolean).join(' · '),
        savedAt: Date.parse(row.updatedAt),
        href: row.href,
      }));
      for (const session of sessions) {
        const composer = composers[session.id];
        if (
          session.status !== 'active' ||
          !composer ||
          (!composer.draft.trim() && !composer.references.length)
        )
          continue;
        const file = composer.references[0]?.file;
        const src = file && URL.createObjectURL(file);
        if (src) urls.push(src);
        items.push({
          title: session.title,
          subtitle: composer.explicitImageToolEnabled ? '生图草稿' : '对话草稿',
          savedAt: Date.parse(session.updatedAt),
          href: sessionHref(session.id),
          src,
        });
      }
      setList({ owner, items: items.sort((a, b) => b.savedAt - a.savedAt) });
    });
    return () => {
      live = false;
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [owner, composers, sessions]);
  const drafts = list?.owner === owner ? list.items : undefined;
  return (
    <ContentDialog open title="最近草稿" className={s.picker} width={500} onClose={onClose} footer={null}>
      <div className={s.drafts}>
        {drafts?.map((item) => (
          <Link href={item.href} key={item.href} onClick={onClose}>
            {item.src ? (
              <PreviewImage src={item.src} previewEnabled={false} alt="" />
            ) : (
              <ImageIcon size={24} />
            )}
            <span>
              <strong>{item.title}</strong>
              <small>{item.subtitle}</small>
            </span>
            <ChevronRight size={18} />
          </Link>
        ))}
        {!drafts ? <p role="status">正在读取草稿…</p> : !drafts.length && <p>还没有可继续的草稿</p>}
      </div>
      <Link href="/workspace?view=tasks" className={s.allDrafts} onClick={onClose}>
        <History size={17} />
        查看全部任务
      </Link>
    </ContentDialog>
  );
}
