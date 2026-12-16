'use client';

import Link from 'next/link';
import { Clock3, Download, Images, ArrowUpRight, ChevronRight, ImagePlus, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { isListingSet, type CommerceGateway, type CommerceTask, type Session } from '@zimage/domain';
import { SetImage } from '@/features/commerce/ProductSetResults';
import { mapInOrder } from '@/features/commerce/map-in-order';
import { deliveryFor, listingProgress } from '@/features/commerce/product-set-delivery';
import { downloadCommerceFile } from '@/features/commerce/commerce-ui';
import { ImageGallery } from '@/features/controls/PreviewImage';
import { sessionCategory } from './session-category';
import { sessionHref } from './workspace-route';
import s from './studio.module.css';

type Section = 'recent' | 'tasks' | 'assets';
type Props = { owner: string; sessions: Session[]; gateway?: CommerceGateway; section: Section; hasDraft?: boolean };

function Task({ task, gateway, section, order, owner }: { owner: string; order: number; task: CommerceTask; gateway: CommerceGateway; section: Section }) {
  const [downloading, setDownloading] = useState(false);
  const [notice, setNotice] = useState('');
  const { available, label, rows, finished } = listingProgress(task);
  const first = rows.find(row => row.image)?.image;
  const href = sessionHref(task.sessionId, task.id, task.runs.length ? 'results' : 'plan');
  const format = deliveryFor(owner, task)?.format ?? 'jpg';
  const downloadLabel = `下载${task.brief.name} · ${format.toUpperCase()} ZIP`;
  async function download() {
    setDownloading(true);
    setNotice('');
    try {
      await downloadCommerceFile(gateway, task, available, 'zip', format);
      setNotice('已发起下载');
    } catch { setNotice('下载失败，请打开任务重试。'); }
    finally { setDownloading(false); }
  }
  return <article className={s.task}>
    <div className={s.cover}>
      {first ? <SetImage order={order} gateway={gateway} generationId={first.generationId} key={first.generationId} src={first.url}
        alt={task.brief.name} /> : <Images size={26} />}
    </div>
    <div className={s.taskName}>
      <Link href={href}>{task.brief.name}</Link>
      <span>{isListingSet(task) ? '商品套图' : '电商创作'} · {task.slots.length} 张 · 方案 v{task.revision}</span>
      {notice && <small role="status">{notice}</small>}
    </div>
    <span className={s.taskState} data-ready={finished}>{label} · {available.length}/{task.slots.length}</span>
    {section !== 'recent' && <time dateTime={task.updatedAt}>{new Date(task.updatedAt).toLocaleDateString('zh-CN')}</time>}
    <div className={s.taskLinks}>
      {finished && <button type="button" disabled={downloading} onClick={() => void download()}
        aria-label={downloading ? '正在打包 ZIP' : downloadLabel} title={downloadLabel}>
        <Download size={15} />{section !== 'recent' && (downloading ? '打包中' : '下载 ZIP')}</button>}
      <Link href={href} aria-label={`打开${task.brief.name}`}>
        {section === 'recent' ? <ArrowUpRight size={16} /> : task.runs.length ? '查看结果' : '继续方案'}</Link>
    </div>
  </article>;
}

type LoadedTasks = {
  owner: string; gateway: CommerceGateway; scope: string; attempt: number;
  tasks: CommerceTask[]; failed: boolean; pending: boolean;
};

export default function CreationLibrary({ owner, sessions, gateway, section, hasDraft }: Props) {
  const recent = section === 'recent';
  const [limit, setLimit] = useState(recent ? 4 : 8);
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<LoadedTasks>();
  const previous = useRef<{ owner: string; gateway: CommerceGateway; attempt: number; groups: Map<string, CommerceTask[]> } | null>(null);
  const relevant = sessions.filter(session => session.status === 'active' && sessionCategory(session) === 'commerce');
  const scope = JSON.stringify(relevant.slice(0, limit).map(session => [session.id, session.updatedAt]));
  useEffect(() => {
    if (!gateway) return;
    let current = true;
    let failed = false;
    const selected: [string, string][] = JSON.parse(scope);
    const last = previous.current;
    // Reuse unchanged sessions while paging in this view only. Refresh and
    // identity changes always start a fresh read.
    const cache = last?.owner === owner && last.gateway === gateway && last.attempt === attempt ? last.groups : undefined;
    const groups = new Map<string, CommerceTask[]>();
    const missing = selected.filter(([id, updated]) => {
      const key = id + ':' + updated;
      const tasks = cache?.get(key);
      if (tasks) groups.set(key, tasks);
      return !tasks;
    });
    previous.current = { owner, gateway, attempt, groups };
    let pending = missing.length;
    function publish() {
      if (!current || !gateway) return;
      const tasks = [...groups.values()].flat().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      setLoaded({ owner, gateway, scope, attempt, tasks, failed, pending: pending > 0 });
    }
    queueMicrotask(() => {
      if (!current) return;
      publish();
      void mapInOrder(missing, 3, async ([id, updated]) => {
        if (!current) return;
        try {
          const tasks = await gateway.list(id);
          if (!current) return;
          groups.set(id + ':' + updated, tasks.filter(task => task.sessionId === id && !task.archived));
        } catch { failed = true; }
        pending--;
        publish();
      });
    });
    return () => { current = false; };
  }, [owner, gateway, scope, attempt]);
  const data = loaded?.owner === owner && loaded.gateway === gateway && loaded.scope === scope && loaded.attempt === attempt ? loaded : undefined;
  const tasks = data?.tasks.filter(task => section !== 'assets' || listingProgress(task).available.length) ?? [];
  const loading = !!gateway && (!data || data.pending);
  const title = recent ? '最近创作' : section === 'assets' ? '商品套图' : '任务记录';
  if (recent && !hasDraft && !loading && !tasks.length && !data?.failed && !sessions.length) return null;
  return <section className={s.library} data-section={section} aria-label={title}>
    <div className={s.sectionTitle}>
      <h2>{title}</h2>
      {recent ? <Link href="/workspace?view=tasks">查看全部<ChevronRight size={15} /></Link> :
        <button type="button" onClick={() => setAttempt(v => v + 1)}><RefreshCw size={15} />刷新</button>}
    </div>
    {data?.failed && <p role="alert">部分任务加载失败。<button type="button" onClick={() => setAttempt(v => v + 1)}>重试</button></p>}
    {loading && <p role="status">正在加载创作记录…</p>}
    <ImageGallery><div className={s.taskList}>
      {hasDraft && section !== 'assets' && <Link className={s.draft} href="/create/product-set"><ImagePlus size={21} />继续商品套图草稿<ChevronRight size={15} /></Link>}
      {gateway && tasks.slice(0, recent ? (hasDraft ? 3 : 4) : undefined).map((task, index) =>
        <Task owner={owner} order={index} key={task.id} task={task} section={section} gateway={gateway} />)}
      {recent && !loading && !tasks.length && sessions.slice(0, hasDraft ? 3 : 4).map(session =>
        <Link key={session.id} className={s.draft} href={sessionHref(session.id)}><Clock3 size={17} />
          <span>{session.title}</span><ChevronRight size={15} /></Link>)}
    </div></ImageGallery>
    {!loading && !recent && !tasks.length && !data?.failed && (!hasDraft || section === 'assets') && <div className={s.noTasks}>
      <Images size={30} />
      <strong>{section === 'assets' ? '还没有可下载的套图' : '还没有生成任务'}</strong>
      <Link href="/create/product-set">上传商品图做套图<ChevronRight size={16} /></Link>
    </div>}
    {!recent && relevant.length > limit && <button type="button" disabled={loading} className={s.more} onClick={() => setLimit(v => v + 8)}>加载更多</button>}
  </section>;
}
