'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowUpRight, CircleX, Download, History, ImagePlus, Images, Layers3, Search } from 'lucide-react';
import { COMMERCE_SCENES, type CommerceGateway, type CommerceTask } from '@zimage/domain';
import { CommercePictureDialog } from '@/features/commerce/CommercePictureDialog';
import { SetImage } from '@/features/commerce/SetImage';
import { downloadCommerceFile } from '@/features/commerce/commerce-ui';
import { deliveryFor, listingProgress, readReferenceFile } from '@/features/commerce/product-set-delivery';
import { sessionHref } from '@/features/workspace/workspace-route';
import r from '@/features/workspace/records.module.css';
import s from './assets.module.css';

type Props = {
  owner: string;
  gateway?: CommerceGateway;
  tasks: CommerceTask[];
  loading: boolean;
  feedback: ReactNode;
  more: ReactNode;
  onReuse?: (file: File) => void;
};

function pictures(task: CommerceTask) {
  const type = COMMERCE_SCENES.find(scene => scene.id === task.scene)?.name ?? '电商创作';
  return listingProgress(task).rows.flatMap(({ image, slot }) => image ? [{
    image, task, slot, type, title: task.slots.length === 1 ? task.brief.name : slot.role,
    href: sessionHref(task.sessionId, task.id, 'results'),
  }] : []);
}
type Picture = ReturnType<typeof pictures>[number];

export function ProductAssets({ owner, gateway, tasks, loading, feedback, more, onReuse }: Props) {
  const [preview, setPreview] = useState<string>();
  const [query, setQuery] = useState('');
  const [groupId, setGroupId] = useState('');
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const groups = tasks.map(pictures).filter(group => group.length);
  const group = groups.find(items => items[0]?.task.id === groupId);
  const current = group?.find(item => item.image.generationId === selected) ?? group?.[0];
  // Keep the current set or one recent set visible next to the search box.
  const suggested = group ?? groups.find(items => items.length > 1);
  const context = useRef<object | null>(null);
  useEffect(() => {
    context.current = {};
    return () => { context.current = null; };
  }, [gateway, owner, current?.image.generationId]);
  const keyword = query.trim().toLocaleLowerCase();
  const visible = group ?? groups.flat().filter(({ task, type, slot }) =>
    [task.brief.name, type, slot.role].some(text => text.toLocaleLowerCase().includes(keyword)));

  function select(item?: Picture) {
    setGroupId(item?.task.id ?? '');
    setSelected(item?.image.generationId ?? '');
    setQuery(item?.task.brief.name ?? '');
    setMessage('');
  }
  async function download({ task, slot }: Picture, archive = false) {
    if (!gateway || busy) return;
    setBusy(true);
    setMessage('');
    try {
      const ids = archive ? listingProgress(task).available : [slot.id];
      await downloadCommerceFile(gateway, task, ids, archive ? 'zip' : 'single', deliveryFor(owner, task)?.format ?? 'jpg');
      setMessage('已发起下载');
    } catch { setMessage('下载失败，请打开原任务重试。'); }
    finally { setBusy(false); }
  }
  async function reuse({ task, slot, image }: Picture) {
    const requested = context.current;
    if (!requested || !onReuse || !gateway?.previewForDelivery || busy) return;
    setBusy(true);
    setMessage('');
    try {
      const file = await readReferenceFile(gateway, task, slot, image.generationId);
      if (context.current === requested) onReuse(file);
    } catch (cause) {
      if (context.current === requested) setMessage(cause instanceof Error ? cause.message : '暂时无法读取图片。');
    }
    finally { setBusy(false); }
  }
  return <section className={r.page} aria-label="最近作品">
    <div className={r.head}>
      <div>
        <h1>{current?.task.brief.name ?? '最近作品'}</h1>
        <p>{current ? `${current.type} · ${visible.length} 张原图 · 选中作品可预览和下载` : '按商品找回作品。点开图片即可下载或继续创作。'}</p>
      </div>
      {current ? <button type="button" className={`${r.button} ${r.primary}`} disabled={busy} onClick={() => void download(current, true)}>
        <Download size={16} />打包下载 {visible.length} 张</button>
        : <Link className={r.button} href="/workspace?view=tasks"><History size={16} />查看任务记录</Link>}
    </div>
    <div className={s.filters}>
      <div role="group" aria-label="按商品筛选">
        <button type="button" aria-pressed={!current && !query} onClick={() => select()}><Images size={17} />全部作品</button>
        {suggested?.[0] && <button type="button" onClick={() => select(suggested[0])}
          aria-pressed={Boolean(group)} title={suggested[0].task.brief.name}>
          <Layers3 size={17} /><span>{suggested[0].task.brief.name}</span> · {suggested.length}
        </button>}
        {(query || current) && <button type="button" className={s.clear} onClick={() => select()}><CircleX size={16} />清除筛选</button>}
      </div>
      <label className={s.search}><Search size={17} /><input aria-label="搜索商品或任务" placeholder="搜索商品或任务" type="search" value={query}
        onChange={event => { setGroupId(''); setQuery(event.target.value); setMessage(''); }} /></label>
    </div>
    {feedback}
    {message && <p role="status">{message}</p>}
    {gateway && current && <div className={`${r.panel} ${s.reuse}`}>
      <div className={r.photo}><SetImage gateway={gateway} onPreview={() => setPreview(current.image.generationId)} key={current.image.generationId} generationId={current.image.generationId}
        src={current.image.url} alt={current.title} /></div>
      <div>
        <span className={r.status} data-state="ready">来自{current.type}</span>
        <h2>继续使用这组图片</h2>
        <p>从原会话调整分图，也可以把{current.title}带入生图工作台。<br />不用重新上传商品图。</p>
        <div className={s.actions}>
          <Link className={r.button} href={current.href}><History size={16} />返回原会话</Link>
          {onReuse && gateway.previewForDelivery && <button type="button" className={r.button} disabled={busy}
            onClick={() => void reuse(current)}><ImagePlus size={16} />用作参考</button>}
        </div>
      </div>
    </div>}
    <div className={s.grid}>
      {gateway && visible.map(item => {
        const { task, image, title, type } = item;
        return <article key={image.generationId} className={s.card}>
          <div className={r.photo}>
            <SetImage gateway={gateway} generationId={image.generationId} onPreview={() => setPreview(image.generationId)} src={image.url}
              alt={task.slots.length === 1 ? title : `${task.brief.name} · ${title}`} />
            <button type="button" className={s.download} disabled={busy} onClick={() => void download(item)}
              aria-label={`下载${title}`}><Download size={17} /></button>
          </div>
          {task.slots.length > 1 ? <button type="button" className={s.caption} aria-label={`选择${task.brief.name} · ${title}`} onClick={() => select(item)}
            aria-pressed={image.generationId === current?.image.generationId}>
            <span>{title}<small>{type}</small></span><ArrowUpRight size={15} />
          </button> : <Link href={item.href} className={s.caption}>
            <span>{title}<small>{type}</small></span><ArrowUpRight size={15} />
          </Link>}
        </article>;
      })}
    </div>
    {gateway && preview && <CommercePictureDialog gateway={gateway} pictures={visible} currentId={preview}
      onSelect={setPreview} onClose={() => setPreview(undefined)} onReuse={onReuse} />}
    {!loading && !visible.length && <div className={r.empty}><Images size={28} />
      <strong>{keyword ? '没有匹配的商品或任务' : '还没有可下载的商品图'}</strong>
      {keyword ? <button type="button" onClick={() => select()}>清除搜索</button> : <Link href="/create/product-set">上传商品图做套图</Link>}
    </div>}
    {more}
  </section>;
}
