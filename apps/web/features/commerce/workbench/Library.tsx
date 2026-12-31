'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  CircleAlert,
  History,
  Images,
  Info,
  Layers3,
  MessagesSquare,
  RefreshCw,
  Search,
} from 'lucide-react';
import type { CommerceGateway, CommerceTask, Session, WorkspaceGateway } from '@zimage/domain';
import { Shell, Notice } from './Shell';
import { draftNotice, numberOf, tools, toolFor } from './tools';
import { Transfer } from './Transfer';
import { Reference } from './Fields';
import { AssetCard, FreeCard, shortTime, Thumbnail } from './AssetCards';
import { nearestExpiry, taskActions } from './useTask';
import { outputsOf } from './delivery';
import { recordRows, loadLibrary, type Kind, type RecordRow } from './library-data';
import type { Navigate } from './Editor';
import s from './workbench.module.css';
import a from './library.module.css';

type Props = {
  area: 'tasks' | 'assets';
  taskId?: string;
  owner: string;
  gateway: WorkspaceGateway;
  sessions: Session[];
  onNew: () => void;
  navigate: Navigate;
  onReference: (file: File) => void;
};
type Data = Awaited<ReturnType<typeof loadLibrary>>;
const empty: Data = { tasks: [], groups: [], missed: 0 };
const noSessions: Session[] = [];
function useLibrary(gateway: WorkspaceGateway, sessions: Session[], kind: Kind, owner: string) {
  const [data, show] = useState<Data>(empty);
  const [busy, mark] = useState(true);
  const [error, fail] = useState('');
  const saved = useRef<Data>(empty);
  const [attempt, reload] = useState(0);
  const refresh = useCallback(() => reload((n) => n + 1), []);
  useEffect(() => {
    let live = true;
    const load = async () => {
      mark(true);
      fail('');
      try {
        const value = await loadLibrary(gateway, kind, sessions, () => live, owner, saved.current.tasks);
        if (live) {
          saved.current = value;
          show(value);
        }
      } catch {
        if (live) fail('加载失败，请检查网络后重试。');
      } finally {
        if (live) mark(false);
      }
    };
    const timer = setTimeout(() => void load(), 0);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [attempt, gateway, sessions, kind, owner]);
  useEffect(() => {
    if (busy) return;
    const dates = [
      ...data.groups.flatMap((group) => group.images.map((i) => i.expiresAt)),
      ...data.tasks.flatMap((task) => [
        ...Object.values(task.referenceExpiresAt ?? {}),
        ...task.runs.flatMap((r) => r.items.map((i) => i.assetExpiresAt)),
      ]),
    ];
    const expiry = nearestExpiry(dates);
    const tracking = data.tasks.some((task) => {
      const { receipt, review, pending } = taskActions(task);
      return !!receipt || review || pending;
    });
    const visible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    const delay = Math.min(
      expiry ? Math.max(200, expiry - Date.now() + 100) : Infinity,
      tracking ? 15000 : Infinity,
    );
    const timer = Number.isFinite(delay) ? setTimeout(visible, Math.min(delay, 2_147_483_647)) : undefined;
    window.addEventListener('online', visible);
    document.addEventListener('visibilitychange', visible);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('online', visible);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [data, busy, refresh]);
  return { ...data, error, busy, refresh };
}

function TypeFilter({ value, change }: { value: string; change: (value: string) => void }) {
  return (
    <select aria-label="作品类型" value={value} onChange={(e) => change(e.target.value)}>
      <option value="">全部类型</option>
      {tools.map((t) => (
        <option key={t.id} value={t.id}>
          {t.title}
        </option>
      ))}
    </select>
  );
}
function RecordThumb({ row, gateway }: { row: RecordRow; gateway: CommerceGateway }) {
  const task = row.task;
  const output = task && outputsOf(task).find((row) => row.image);
  const photo = row.photo ?? task?.brief.productReferenceIds[0];
  return (
    <div className={a.thumb}>
      {output ? (
        <Thumbnail key={output.image?.generationId} gateway={gateway} item={output} />
      ) : photo ? (
        <Reference key={photo} id={photo} name="原图" gateway={gateway} />
      ) : (
        <Images size={18} />
      )}
    </div>
  );
}
const states = {
  draft: '草稿',
  pending: '生成中',
  review: '待核对',
  failed: '有失败',
  completed: '已完成',
  expired: '已过期',
};
function Records({
  owner,
  tasks,
  gateway,
  reuse,
  blank,
}: {
  owner: string;
  tasks: CommerceTask[];
  gateway: CommerceGateway;
  reuse: (t: CommerceTask) => void;
  blank: boolean;
}) {
  const [type, filter] = useState('');
  const [state, choose] = useState('');
  const [limit, setLimit] = useState(20);
  const rows = recordRows(owner, tasks);
  const filtered = rows.filter((r) => (!type || type === r.tool) && (!state || state === r.state));
  const issue = filtered.find((r) => r.state === 'review' || r.state === 'failed');
  const outputs = issue?.task ? outputsOf(issue.task) : [];
  const affected = outputs.filter((item) => item.review || item.latest?.status === 'failed');
  const ready = outputs.filter((item) => item.image).length;
  function locate(row: RecordRow) {
    setLimit(Math.max(limit, filtered.indexOf(row) + 1));
    requestAnimationFrame(() => {
      const target = document.getElementById('task-' + row.key);
      target?.focus({ preventScroll: true });
      target?.scrollIntoView?.({ block: 'center' });
    });
  }
  if (blank && !rows.length) return null;
  return (
    <>
      {issue && (
        <aside className={a.issue}>
          <RecordThumb row={issue} gateway={gateway} />
          <div className={s.grow}>
            <div className={s.row}>
              <strong>{issue.title}</strong>
              <span className={s.tag} data-level="warning">
                <CircleAlert size={14} />
                优先处理
              </span>
            </div>
            <div className={a.issueDetail}>
              {affected.length ? (
                affected.slice(0, 4).map((item) => (
                  <span
                    key={item.id}
                    className={s.tag}
                    data-level={item.review ? 'warning' : 'danger'}
                    title={item.label}
                  >
                    {numberOf(item.index)} {item.review ? '待核对' : '生成失败'}
                  </span>
                ))
              ) : (
                <span>{issue.info}</span>
              )}
              {affected.length > 4 && <span>另有 {affected.length - 4} 张异常</span>}
              {ready > 0 && <span>{ready} 张已完成，可先下载。</span>}
            </div>
          </div>
          <button type="button" className={s.secondary} onClick={() => locate(issue)}>
            <ArrowRight size={16} />
            定位异常
          </button>
        </aside>
      )}
      <section className={a.records}>
        <div className={a.filters}>
          <h3>
            全部记录 <span className={s.tag}>{filtered.length}</span>
          </h3>
          <span className={s.grow} />
          <TypeFilter value={type} change={filter} />
          <select value={state} aria-label="任务状态" onChange={(e) => choose(e.target.value)}>
            <option value="">全部状态</option>
            {Object.entries(states).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </div>
        {filtered.length ? (
          <div>
            <div className={a.head}>
              <span>商品 / 任务</span>
              <span>场景</span>
              <span>状态</span>
              <span>出图进度</span>
              <span>最近更新</span>
              <span>操作</span>
            </div>
            {filtered.slice(0, limit).map((row) => (
              <article
                key={row.key}
                className={a.record}
                id={'task-' + row.key}
                tabIndex={-1}
                aria-label={row.title}
              >
                <div className={a.product}>
                  <RecordThumb row={row} gateway={gateway} />
                  <div>
                    <Link className={a.title} href={row.href}>
                      {row.title}
                    </Link>
                    <small>{row.info}</small>
                  </div>
                </div>
                <span className={s.tag}>{toolFor(row.tool)?.title}</span>
                <span className={a.state} data-status={row.state}>
                  {row.label}
                </span>
                <span>{row.progress}</span>
                <time dateTime={row.updatedAt}>{shortTime(row.updatedAt)}</time>
                <div className={a.links}>
                  <Link className={row.state === 'draft' ? s.softButton : s.link} href={row.href}>
                    {row.action}
                  </Link>
                  {row.task && !!row.task.runs.length && taskActions(row.task).canReuse && (
                    <button type="button" className={s.softButton} onClick={() => reuse(row.task!)}>
                      复用配置做新款
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        ) : (
          <Blank
            kind="tasks"
            filtered={!!(type || state)}
            clear={() => {
              filter('');
              choose('');
            }}
          />
        )}
        <div className={a.foot}>
          <Info size={15} />
          {draftNotice}
          <span className={s.grow} />
          {filtered.length > limit ? (
            <button type="button" className={s.link} onClick={() => setLimit((n) => n + 20)}>
              加载更多
            </button>
          ) : (
            <span>已显示全部 {filtered.length} 条记录</span>
          )}
        </div>
      </section>
    </>
  );
}

const emptyState = {
  tasks: {
    heading: '还没有创作任务',
    text: '选一个电商场景，开始制作第一张商品图。',
    action: '去选电商场景',
    href: '/create',
    Icon: History,
  },
  commerce: {
    heading: '还没有生成图片',
    text: '第一张成图会自动保存在这里。',
    action: '去电商生图',
    href: '/create',
    Icon: Images,
  },
  images: {
    heading: '还没有自由生图',
    text: '自由生图的作品会按会话保存在这里。',
    action: '去自由生图',
    href: '/workspace?view=image',
    Icon: MessagesSquare,
  },
};
function Blank({
  kind,
  filtered,
  clear,
  progress = false,
}: {
  kind: keyof typeof emptyState;
  filtered: boolean;
  clear: () => void;
  progress?: boolean;
}) {
  const { heading, text, action, href, Icon } = emptyState[kind];
  return (
    <div className={a.empty}>
      {filtered ? <Search size={26} /> : <Icon size={30} />}
      <h2>{filtered ? '搜索无结果' : progress ? '图片正在生成' : heading}</h2>
      <p>{filtered ? '换个关键词或清空筛选后再试。' : progress ? '完成后可在这里预览和下载。' : text}</p>
      {filtered ? (
        <button className={s.primary} type="button" onClick={clear}>
          清空筛选
        </button>
      ) : (
        <Link className={s.primary} href={progress ? '/workspace?view=tasks' : href}>
          <ArrowRight size={16} />
          {progress ? '查看进度' : action}
        </Link>
      )}
    </div>
  );
}
function Panel({
  owner,
  area,
  taskId,
  kind,
  switchTo,
  gateway,
  sessions,
  navigate,
  onReference,
  onNew,
}: Props & { kind: Kind; switchTo: (k: Kind) => void }) {
  const { error, busy, refresh, tasks, groups, missed } = useLibrary(
    gateway,
    gateway.getLibrary ? noSessions : sessions,
    kind,
    owner,
  );
  const commerce = gateway.commerce;
  const [reuse, transfer] = useState<CommerceTask>();
  const [type, filter] = useState('');
  const [query, search] = useState('');
  const [order, sort] = useState('new');
  const images = kind === 'images';
  const [limit, setLimit] = useState(images ? 4 : 6);
  const title = new Map(sessions.map((s) => [s.id, s.title]));
  const titleOf = (id: string) => title.get(id) ?? '自由生图';
  const matches = (text: string) => text.toLowerCase().includes(query.trim().toLowerCase());
  const works = tasks.filter(
    (t) =>
      (!type || type === toolFor(t.scene)?.id) &&
      matches(t.brief.name) &&
      t.runs.some((r) => r.items.some((i) => i.status === 'succeeded')),
  );
  const gallery = groups.filter((group) => matches(titleOf(group.sessionId)));
  if (order === 'old') {
    works.reverse();
    gallery.reverse();
  }
  const count = images ? gallery.length : works.length;
  const records = area === 'tasks';
  const targetIndex =
    taskId && !records && !images && !type && !query && order === 'new'
      ? works.findIndex((t) => t.id === taskId)
      : -1;
  const pageLimit = Math.max(limit, Math.ceil((targetIndex + 1) / 6) * 6);
  const located = useRef(false);
  useEffect(() => {
    if (targetIndex < 0 || located.current) return;
    const target = document.getElementById('work-' + taskId);
    if (!target) return;
    located.current = true;
    target.focus({ preventScroll: true });
    target.scrollIntoView?.({ block: 'center' });
  }, [targetIndex, taskId]);
  const toolbar = records ? (
    <button type="button" className={s.link} onClick={refresh} disabled={busy}>
      <RefreshCw size={16} />
      刷新记录
    </button>
  ) : (
    <Link href="/workspace?view=tasks" className={s.link}>
      <History size={16} />
      查看任务记录
    </Link>
  );
  const blank = busy || !!error || !!missed;
  const label = images ? '搜索会话名称' : '搜索商品名称';
  return (
    <Shell title={records ? '任务记录' : '资产库'} area={area} toolbar={toolbar} onNew={onNew}>
      <div className={a.body}>
        {!records && (
          <div className={a.tabs}>
            <button type="button" aria-pressed={!images} onClick={() => switchTo('tasks')}>
              <Layers3 size={18} />
              电商作品
            </button>
            <button type="button" aria-pressed={images} onClick={() => switchTo('images')}>
              <MessagesSquare size={18} />
              自由生图会话
            </button>
          </div>
        )}
        {!records && (
          <div className={a.filters}>
            <label className={a.search}>
              <Search size={16} />
              <input
                type="search"
                value={query}
                placeholder={label}
                aria-label={label}
                onChange={(e) => search(e.target.value)}
              />
            </label>
            {!images && <TypeFilter value={type} change={filter} />}
            <span className={s.grow} />
            <span>
              {count} {images ? '个会话' : '组作品'}
            </span>
            <select aria-label="排序" value={order} onChange={(e) => sort(e.target.value)}>
              <option value="new">{images ? '最近更新' : '最近生成'}</option>
              <option value="old">最早优先</option>
            </select>
          </div>
        )}
        {busy && !count && <p role="status">正在读取{records ? '任务记录' : '作品'}…</p>}
        {(!commerce || error || !!missed) && (
          <Notice
            level="danger"
            text={
              !commerce ? '暂时无法连接图片服务。' : error || missed + ' 条记录暂时无法读取，请刷新重试。'
            }
            retry={refresh}
          />
        )}
        {commerce &&
          (records ? (
            <Records owner={owner} tasks={tasks} gateway={commerce} reuse={transfer} blank={blank} />
          ) : (
            <>
              {!count && !blank && (
                <Blank
                  kind={images ? 'images' : 'commerce'}
                  filtered={!!(type || query)}
                  clear={() => {
                    search('');
                    filter('');
                  }}
                  progress={!images && tasks.some((t) => taskActions(t).pending)}
                />
              )}
              <div className={images ? a.groups : a.assets}>
                {images
                  ? gallery
                      .slice(0, limit)
                      .map((group) => (
                        <FreeCard
                          key={group.sessionId}
                          title={titleOf(group.sessionId)}
                          group={group}
                          gateway={commerce}
                        />
                      ))
                  : works
                      .slice(0, pageLimit)
                      .map((task) => (
                        <AssetCard
                          key={task.id}
                          owner={owner}
                          gateway={commerce}
                          task={task}
                          priority={task.id === taskId}
                          reuse={() => transfer(task)}
                          onReference={onReference}
                        />
                      ))}
              </div>
              {pageLimit < count && (
                <button
                  type="button"
                  className={s.secondary}
                  onClick={() => setLimit(pageLimit + (images ? 4 : 6))}
                >
                  加载更多（{pageLimit} / {count}）
                </button>
              )}
            </>
          ))}
        {reuse && commerce && (
          <Transfer
            task={reuse}
            mode="reuse"
            owner={owner}
            gateway={commerce}
            navigate={navigate}
            close={() => transfer(undefined)}
          />
        )}
      </div>
    </Shell>
  );
}
export function Library(props: Props) {
  const [kind, switchTo] = useState<Kind>('tasks');
  return <Panel key={kind} {...props} kind={kind} switchTo={switchTo} />;
}
