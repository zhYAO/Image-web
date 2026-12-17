import Link from 'next/link';
import { useEffect, useState } from 'react';
import { loadAttachments } from '@/store/composer-attachments';
import { ChevronRight, History, ImageIcon } from 'lucide-react';
import { COMMERCE_SCENES, type Session } from '@zimage/domain';
import { ContentDialog } from '@/features/controls/NativeControls';
import { PreviewImage } from '@/features/controls/PreviewImage';
import { hasApparelDetails, readApparelDraft } from '@/features/commerce/apparel-draft-storage';
import { readCommerceDraft } from '@/features/commerce/commerce-draft-storage';
import { productNameFromFile } from '@/features/commerce/product-set-draft';
import type { ComposerState } from '@/store/workspace-store';
import { commerceHref, sessionHref } from './workspace-route';
import s from './studio.module.css';

type Props = { owner: string; composers: Record<string, ComposerState>; sessions: Session[]; onClose: () => void };

type Item = { title: string; subtitle: string; src?: string; savedAt: number; href: string };

export default function RecentDrafts({ owner, composers, sessions, onClose }: Props) {
  const [list, setList] = useState<{ owner: string; items: Item[] }>();
  useEffect(() => {
    let live = true;
    const urls: string[] = [];
    // A previously assigned photo role may remain after removal. Check actual
    // files in this tab, and release only the previews created for the dialog.
    async function localDraft({ id, name }: typeof COMMERCE_SCENES[number]): Promise<Item | undefined> {
      const key = `commerce-draft:${owner}:${id}`;
      const product = id === 'apparel-catalog' ? undefined : readCommerceDraft(owner + ':' + key);
      const apparel = id === 'apparel-catalog' ? readApparelDraft(owner + ':' + key + ':new') : undefined;
      const doc = product ?? apparel;
      if (!doc) return;
      const cached = composers[key];
      const photo = cached ? cached.references[0] : (await loadAttachments(key, 1))?.[0];
      const src = cached && photo?.file ? URL.createObjectURL(photo.file) : photo?.previewUrl;
      if (src && (!cached || photo?.file)) {
        if (!live) { URL.revokeObjectURL(src); return; }
        urls.push(src);
      }
      const title = doc.draft.brief.name.trim() || product?.draft.brief.description?.trim().split(/[。！？\n]/)[0] ||
        productNameFromFile(photo?.name);
      const hasInfo = product?.draft.instruction || product?.draft.creation || product?.draft.packageRecovery ||
        product?.draft.brief.sourceUrl || product?.draft.brief.facts || product?.draft.listing?.edits.some(Boolean) ||
        Object.values(product?.draft.brief.moduleCopy ?? {}).some(Boolean) || (apparel && hasApparelDetails(apparel.draft));
      if (!title && !photo && !hasInfo) return;
      const size = product?.draft.listing?.size;
      const subtitle = size ? name + ' · ' + size + ' 张方案' : apparel ? '服装商品图 · 拍摄描述' : name;
      return { title: title || (photo ? photo.name : '未命名商品'), subtitle, src, savedAt: doc.savedAt, href: commerceHref(id) };
    }

    void Promise.all(COMMERCE_SCENES.map(localDraft)).then(results => {
      if (!live) return;
      const items = results.filter((item): item is Item => !!item);
      for (const session of sessions) {
        const composer = composers[session.id];
        if (session.status !== 'active' || !composer || (!composer.draft.trim() && !composer.references.length)) continue;
        const file = composer.references[0]?.file;
        const src = file && URL.createObjectURL(file);
        if (src) urls.push(src);
        items.push({ title: session.title, subtitle: composer.explicitImageToolEnabled ? '生图草稿' : '对话草稿',
          savedAt: Date.parse(session.updatedAt), href: sessionHref(session.id), src });
      }
      setList({ owner, items: items.sort((a,b) => b.savedAt - a.savedAt) });
    });
    return () => {
      live = false;
      urls.forEach(url => URL.revokeObjectURL(url));
    };
  }, [owner, composers, sessions]);
  const drafts = list?.owner === owner ? list.items : undefined;
  return <ContentDialog open title="最近草稿" className={s.picker} width={500} onClose={onClose} footer={null}>
    <div className={s.drafts}>
      {drafts?.map(item =>
        <Link href={item.href} key={item.href} onClick={onClose}>
          {item.src ? <PreviewImage src={item.src} previewEnabled={false} alt="" /> : <ImageIcon size={24} />}
          <span><strong>{item.title}</strong><small>{item.subtitle}</small></span>
          <ChevronRight size={18} />
        </Link>)}
      {!drafts ? <p role="status">正在读取草稿…</p> : !drafts.length && <p>还没有可继续的草稿</p>}
    </div>
    <Link href="/workspace?view=tasks" className={s.allDrafts} onClick={onClose}><History size={17} />查看全部任务</Link>
  </ContentDialog>;
}
