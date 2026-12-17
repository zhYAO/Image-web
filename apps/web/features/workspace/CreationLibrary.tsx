'use client';

import Link from 'next/link';
import { Clock3, Download, Images, ArrowUpRight, ChevronRight, History, ImagePlus, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { COMMERCE_SCENES, type CommerceGateway, type CommerceTask, type Session } from '@zimage/domain';
import { SetImage } from '@/features/commerce/SetImage';
import { mapInOrder } from '@/features/commerce/map-in-order';
import { deliveryFor, listingProgress } from '@/features/commerce/product-set-delivery';
import { downloadCommerceFile } from '@/features/commerce/commerce-ui';
import { ImageGallery } from '@/features/controls/PreviewImage';
import { sessionCategory } from './session-category';
import { sessionHref } from './workspace-route';
import s from './studio.module.css';
import r from './records.module.css';
import { RecentReferences, type ReferencePicker } from './RecentReferences';
import { ProductAssets } from '@/features/assets/ProductAssets';

type Section = 'recent' | 'tasks' | 'assets' | 'references';
type Props = { owner: string; sessions: Session[]; gateway?: CommerceGateway; section: Section; picker?: ReferencePicker; hasDraft?: boolean; onReuse?: (file: File) => void };

function taskName(task: CommerceTask) {
  return COMMERCE_SCENES.find(scene => scene.id === task.scene)?.name ?? '电商创作';
}

function Task({ task, gateway, section, order, owner }: { owner: string; order: number; task: CommerceTask; gateway: CommerceGateway; section: Section }) {
  const [downloading, setDownloading] = useState(false);
  const [notice, setNotice] = useState('');
  const { available, label, rows, finished, review } = listingProgress(task);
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
  const cover = <div className={section === 'recent' ? s.cover : r.thumb}>
      {first ? <SetImage order={order} gateway={gateway} generationId={first.generationId} key={first.generationId} src={first.url}
        alt={task.brief.name} /> : <Images size={26} />}
    </div>;
  const downloadButton = finished && <button type="button" disabled={downloading} onClick={() => void download()}
    aria-label={downloading ? '正在打包 ZIP' : downloadLabel} title={downloadLabel}>
    <Download size={16} /></button>;
  if (section === 'tasks') {
    const state = finished ? 'ready' : review ? 'review' : label === '部分完成' || label === '未完成' ? 'failed' : 'normal';
    return <tr>
      <td><div className={r.product}>{cover}<div><Link href={href}>{task.brief.name}</Link>
        {notice && <small role="status">{notice}</small>}</div></div></td>
      <td>{taskName(task)}</td>
      <td><span className={r.status} data-state={state}>{label} · {available.length}/{task.slots.length}</span></td>
      <td><time dateTime={task.updatedAt}>{new Date(task.updatedAt).toLocaleString('zh-CN', {
        month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
      })}</time></td>
      <td><div className={r.actions}>{downloadButton}<Link href={href} aria-label={`打开${task.brief.name}`}>
        {review ? '查看原任务' : task.runs.length ? '查看结果' : '继续方案'}<ChevronRight size={14} /></Link></div></td>
    </tr>;
  }
  return <article className={s.task}>
    {cover}
    <div className={s.taskName}>
      <Link href={href}>{task.brief.name}</Link>
      <span>{taskName(task)} · {task.slots.length} 张</span>
      {notice && <small role="status">{notice}</small>}
    </div>
    {!finished && <span className={s.taskState}>{label} · {available.length}/{task.slots.length}</span>}
    <div className={s.taskLinks}>
      {downloadButton}
      <Link href={href} aria-label={`打开${task.brief.name}`}><ArrowUpRight size={16} /></Link>
    </div>
  </article>;
}

function Exceptions({ tasks, gateway }: { tasks: CommerceTask[]; gateway: CommerceGateway }) {
  const alerts = tasks.flatMap(task => {
    const { available, review, pending, rows } = listingProgress(task);
    const failed = rows.filter(row => row.latest?.status === 'failed' && !row.image);
    if (!review && (pending || !failed.length)) return [];
    const href = sessionHref(task.sessionId, task.id, 'results');
    const first = rows.find(row => row.image)?.image;
    return <article key={task.id}>
      <div className={r.product}>
        <div className={r.thumb}>{first ? <SetImage gateway={gateway} generationId={first.generationId} src={first.url} alt={task.brief.name} /> : <Images size={22} />}</div>
        <div><h2>{task.brief.name} · 第 {task.revision} 版</h2>
          <p>{review ? '部分图片的结果待核对，请查看原任务。' : `${failed.length} 张生成失败，已完成的图片仍可使用。`}</p></div>
        <span className={r.status} data-state={review ? 'review' : 'failed'}>{review ? '待核对' : '生成失败'}</span>
      </div>
      <div className={r.actions}>
        {available.length > 0 && <Link href={href}>查看已完成的 {available.length} 张<ChevronRight size={15} /></Link>}
        <Link className={`${r.button} ${review ? '' : r.primary}`} href={href}><History size={16} />查看原任务</Link>
      </div>
    </article>;
  }).slice(0, 2);
  return alerts.length ? <div className={r.alerts}>{alerts}</div> : null;
}

type LoadedTasks = {
  owner: string; gateway: CommerceGateway; scope: string; attempt: number;
  tasks: CommerceTask[]; failed: boolean; pending: boolean;
};

export default function CreationLibrary({ owner, sessions, gateway, section, hasDraft, onReuse, picker }: Props) {
  const recent = section === 'recent' || section === 'references';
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
  const feedback = <>
    {data?.failed && <p role="alert">部分任务加载失败。<button type="button" onClick={() => setAttempt(v => v + 1)}>重试</button></p>}
    {loading && <p role="status">正在加载创作记录…</p>}
  </>;
  const more = !recent && relevant.length > limit && <button type="button" disabled={loading} className={`${r.button} ${r.more}`} onClick={() => setLimit(v => v + 8)}>加载更多</button>;
  if (section === 'assets') return <ProductAssets owner={owner} tasks={tasks} gateway={gateway}
    loading={loading} feedback={feedback} more={more} onReuse={onReuse} />;
  if (section === 'tasks') return <section className={r.page} aria-label="任务记录">
    <div className={r.head}>
      <div><h1>最近任务</h1><p>先处理异常。已完成的图片随时可以下载。</p></div>
      {hasDraft ? <Link className={r.button} href="/create/product-set"><History size={16} />最近草稿</Link>
        : <button type="button" className={r.button} disabled={loading} onClick={() => setAttempt(v => v + 1)}><RefreshCw size={15} />刷新</button>}
    </div>
    {feedback}
    {gateway && <ImageGallery><Exceptions tasks={tasks} gateway={gateway} /></ImageGallery>}
    <div className={r.subhead}><h2>全部记录</h2><span>最近更新在前</span>
      {hasDraft && <button type="button" aria-label="刷新" disabled={loading} onClick={() => setAttempt(v => v + 1)}><RefreshCw size={15} /></button>}
      <Link href="/assets">查看资产库<ChevronRight size={15} /></Link>
    </div>
    <ImageGallery>
      {(hasDraft || tasks.length > 0) && <div className={r.tableWrap}><table className={r.table} aria-label="全部记录">
        <thead><tr>{['商品与任务', '类型', '状态', '最近更新', '操作'].map(text => <th key={text} scope="col">{text}</th>)}</tr></thead>
        <tbody>
          {hasDraft && <tr><td><div className={r.product}><div className={r.thumb}><ImagePlus size={18} /></div>商品套图草稿</div></td>
            <td>商品套图</td><td><span className={r.status}>草稿</span></td><td>本地草稿</td><td><Link href="/create/product-set">继续草稿</Link></td></tr>}
          {gateway && tasks.map((task, index) => <Task key={task.id} section="tasks" order={index} owner={owner} task={task} gateway={gateway} />)}
        </tbody>
      </table></div>}
    </ImageGallery>
    {!loading && !tasks.length && !data?.failed && !hasDraft && <div className={r.empty}>
      <Images size={30} /><strong>还没有生成任务</strong>
      <Link href="/create/product-set">上传商品图做套图<ChevronRight size={16} /></Link>
    </div>}
    {more}
  </section>;
  const references = picker && <RecentReferences picker={picker} gateway={gateway} owner={owner} tasks={tasks} feedback={feedback} />;
  if (section === 'references' || (!hasDraft && !loading && !tasks.length && !data?.failed && !sessions.length)) return references ?? null;
  return <section className={s.library} data-section={section} aria-label="最近创作">
    {references}
    <div className={s.sectionTitle}><h2>最近创作</h2><Link href="/workspace?view=tasks">查看全部<ChevronRight size={15} /></Link></div>
    {feedback}
    <ImageGallery><div className={s.taskList}>
      {hasDraft && <Link className={s.draft} href="/create/product-set"><ImagePlus size={21} />继续商品套图草稿<ChevronRight size={15} /></Link>}
      {gateway && tasks.slice(0, hasDraft ? 3 : 4).map((task, index) =>
        <Task owner={owner} order={index} key={task.id} task={task} section={section} gateway={gateway} />)}
      {!loading && !tasks.length && sessions.slice(0, hasDraft ? 3 : 4).map(session =>
        <Link key={session.id} className={s.draft} href={sessionHref(session.id)}><Clock3 size={17} />
          <span>{session.title}</span><ChevronRight size={15} /></Link>)}
    </div></ImageGallery>
  </section>;
}
