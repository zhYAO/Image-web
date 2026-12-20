'use client';

import {
  ArrowLeft,
  ArrowUpRight,
  ChevronRight,
  CircleCheck,
  CopyPlus,
  History,
  Images,
  Layers3,
  Menu,
  PanelsTopLeft,
  Plus,
  Shirt,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useId, useRef, useState, type ReactNode } from 'react';
import { CreditBalance } from '@/features/credits/CreditsProvider';
import { BrandMark } from '@/features/brand/BrandMark';
import { useDialogLifecycle } from '@/features/controls/NativeControls';
import { commerceHref } from '@/features/workspace/workspace-route';
import Image from '../PublicExampleImage';
import { draftNotice, tools, type ToolId } from './tools';
import s from './workbench.module.css';

export function Modal({
  title,
  children,
  onClose,
  wide = false,
  toolbar,
  onArrow,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  toolbar?: ReactNode;
  onArrow?: (delta: number) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useDialogLifecycle(ref);
  return (
    <dialog
      className={s.modal}
      ref={ref}
      aria-labelledby={id}
      data-wide={wide}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={(e) => {
        if (!onArrow || (e.target as HTMLElement).matches('input,textarea,select')) return;
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault();
          onArrow(e.key === 'ArrowRight' ? 1 : -1);
        }
      }}
    >
      <div className={toolbar ? s.modalToolbar : s.between}>
        <h2 id={id}>{title}</h2>
        {toolbar}
        <button type="button" aria-label="关闭" className={s.icon} onClick={onClose}>
          <X size={19} />
        </button>
      </div>
      {children}
    </dialog>
  );
}

export type Area = ToolId | 'workspace' | 'assets' | 'tasks' | 'catalogue';
const navigation = [
  { href: '/workspace', name: '工作台', Icon: PanelsTopLeft, id: 'workspace' },
  { href: '/workspace?view=tasks', name: '任务记录', Icon: History, id: 'tasks' },
  { href: '/assets', name: '资产库', Icon: Images, id: 'assets' },
] as const;
const icons = { 'product-set': Layers3, clone: CopyPlus, detail: PanelsTopLeft, 'apparel-catalog': Shirt };
function Sidebar({ area, onNew, close }: { area: Area; onNew?: () => void; close: () => void }) {
  return (
    <div className={s.sidebar}>
      <Link className={s.brand} href="/workspace" onClick={close}>
        <BrandMark width={34} height={34} />
        ZImage
      </Link>
      <Link
        className={s.primary}
        href="/workspace"
        onClick={(event) => {
          if (onNew && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
            event.preventDefault();
            onNew();
          }
          close();
        }}
      >
        <Plus size={17} />
        新建创作
      </Link>
      <nav aria-label="工作区">
        {navigation.map(({ href, name, Icon, id }) => (
          <Link aria-current={area === id ? 'page' : undefined} key={href} href={href} onClick={close}>
            <Icon size={18} />
            {name}
          </Link>
        ))}
        <Link className={s.sectionLink} href="/create" onClick={close}>
          电商工具
        </Link>
        {tools.map((tool) => {
          const Icon = icons[tool.id];
          return (
            <Link
              key={tool.id}
              aria-current={area === tool.id ? 'page' : undefined}
              href={commerceHref(tool.id)}
              onClick={close}
            >
              <Icon size={18} />
              {tool.title}
            </Link>
          );
        })}
      </nav>
      <Link className={s.account} href="/account" onClick={close}>
        <b>Z</b>
        <span>
          个人账户<small>积分明细</small>
        </span>
        <ChevronRight size={16} />
      </Link>
    </div>
  );
}

export function Shell({
  title,
  area,
  toolbar,
  editor,
  children,
  footer,
  onNew,
  guest = false,
}: {
  title: ReactNode;
  area: Area;
  toolbar?: ReactNode;
  editor?: boolean;
  children: ReactNode;
  footer?: ReactNode;
  onNew?: () => void;
  guest?: boolean | 'checking';
}) {
  const [nav, showNav] = useState(false);
  const sidebar = <Sidebar area={area} onNew={onNew} close={() => showNav(false)} />;
  return (
    <div className={s.shell} data-workspace-shell="true" data-home-theme="light">
      <aside className={s.rail}>{sidebar}</aside>
      {nav && (
        <Modal title="导航" onClose={() => showNav(false)}>
          {sidebar}
        </Modal>
      )}
      <main className={s.main}>
        <header className={s.header}>
          <button aria-label="打开导航" type="button" className={s.menu} onClick={() => showNav(true)}>
            <Menu size={20} />
          </button>
          {editor && (
            <Link aria-label="返回工具目录" href="/create" className={s.back}>
              <ArrowLeft size={18} />
            </Link>
          )}
          <h1>{title}</h1>
          {editor && (
            <span className={s.draftNote}>
              <CircleCheck size={15} />
              {draftNotice}
            </span>
          )}
          {toolbar && <div className={s.headerActions}>{toolbar}</div>}
          {guest === 'checking' ? null : guest ? (
            <Link href="/login?returnTo=%2Fcreate">登录</Link>
          ) : (
            <CreditBalance />
          )}
        </header>
        <div className={s.viewport}>{children}</div>
        {footer && <div className={s.footer}>{footer}</div>}
      </main>
    </div>
  );
}

export function ToolCards({ title = '电商生图' }: { title?: string }) {
  return (
    <section className={s.tools} aria-label="电商工具目录">
      <h2>{title}</h2>
      <div className={s.toolGrid}>
        {tools.map((tool) => (
          <Link
            key={tool.id}
            href={commerceHref(tool.id)}
            aria-label={`开始${tool.title} →`}
            className={s.toolCard}
          >
            <Image
              src={`/commerce/${tool.image}.webp`}
              width={480}
              height={288}
              alt={tool.title + '原创示例'}
              sizes="(max-width: 800px) 45vw, 280px"
            />
            <strong>
              {tool.title}
              <ArrowUpRight size={16} />
            </strong>
            <p>{tool.description}</p>
          </Link>
        ))}
      </div>
    </section>
  );
}
export function Notice({
  text,
  retry,
  level = 'warning',
}: {
  text: string;
  retry?: () => void;
  level?: 'warning' | 'success' | 'danger';
}) {
  return (
    <div role={level === 'danger' ? 'alert' : 'status'} className={s.notice} data-level={level}>
      {text}
      {retry && (
        <button type="button" className={s.link} onClick={retry}>
          重试
        </button>
      )}
    </div>
  );
}
