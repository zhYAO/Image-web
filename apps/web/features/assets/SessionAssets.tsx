"use client";

import { ImageGallery } from '@/features/controls/PreviewImage';
import { CommerceSelect } from "@/features/commerce/CommerceSelect";

import { useEffect, useMemo, useState, useRef } from "react";
import Link from "next/link";

import { ArrowUpRight, ChevronDown, Download, FolderOpen, Grid2X2, Search } from "lucide-react";
import type { Session, TimelineItem, WorkspaceGateway } from "@zimage/domain";
import { VisibleAsset } from "@/features/workspace/WorkspaceTimeline";
import { sessionHref } from "@/features/workspace/workspace-route";
import { downloadImages } from "@/features/workspace/download-images";
import r from "@/features/workspace/records.module.css";
import styles from "./assets.module.css";

/** Session-backed view: no synthetic library, saved URL or second session store. */
export function SessionAssets({
  gateway,
  sessions,
  ownerKey,
  loading,
  error,
  onRetry,
}: {
  gateway: WorkspaceGateway;
  sessions: Session[];
  ownerKey: string;
  loading?: boolean;
  error?: string;
  onRetry?: () => void;
}) {
  const [selected, setSelected] = useState("");
  const [search, setSearch] = useState("");
  const [attempt, setAttempt] = useState(0);
  const session =
    sessions.find((item) => item.id === selected && item.status === "active") ??
    sessions.find((item) => item.status === "active");
  const sessionId = session?.id;
  const scope = JSON.stringify([ownerKey, sessionId, attempt]);
  const [result, setResult] = useState<{
    scope: string;
    gateway: WorkspaceGateway;
    items?: TimelineItem[];
    failed?: boolean;
  }>();
  const current =
    result?.scope === scope && result.gateway === gateway ? result : undefined;
  const resolveAssetUrl = useMemo(
    () => gateway.getGenerationAssetUrl?.bind(gateway),
    [gateway],
  );
  useEffect(() => {
    if (!sessionId || loading || error) return;
    let active = true;
    void gateway.getTimeline(sessionId).then(
      (items) => {
        if (active) setResult({ scope, gateway, items });
      },
      () => {
        if (active) setResult({ scope, gateway, failed: true });
      },
    );
    return () => {
      active = false;
    };
  }, [gateway, sessionId, scope, loading, error]);
  const assets = (current?.items ?? []).flatMap((item) =>
    item.type === "generation"
      ? item.batch.assets
          .filter((asset) => asset.status === "succeeded")
          .map((asset) => ({ asset, batch: item.batch }))
      : [],
  );
  const visible = assets.filter(({ batch }) =>
    batch.prompt
      .toLocaleLowerCase()
      .includes(search.trim().toLocaleLowerCase()),
  );
  const [expanded, setExpanded] = useState(true);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const downloadScope = useRef<object | null>(null);
  useEffect(() => {
    downloadScope.current = {};
    return () => { downloadScope.current = null; };
  }, [scope, gateway]);

  async function download({ asset, batch }: typeof assets[number]) {
    const context = downloadScope.current;
    if (!context || busy) return;
    const current = () => downloadScope.current === context;
    setBusy(true);
    setNotice("");
    try {
      const url = await resolveAssetUrl?.(asset.id, true) ?? asset.url;
      if (!current()) return;
      const { downloaded } = await downloadImages({ ...batch, assets: [{ ...asset, url }] }, current);
      if (current()) setNotice(downloaded ? "已发起下载" : "下载失败，请从原会话重试。");
    } catch {
      if (current()) setNotice("图片暂时无法下载，请从原会话重试。");
    } finally { setBusy(false); }
  }

  return (
    <section className={`${r.page} ${styles.sessions}`} aria-label="会话素材">
      <h2><button type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
        <Grid2X2 size={19} />会话作品<ChevronDown size={17} /></button></h2>
      <div hidden={!expanded}>
      <div className={styles.toolbar}>
        <label>
          选择会话
          <CommerceSelect aria-label="选择会话"
            value={sessionId ?? ""}
            onChange={(value) => { setNotice(""); setSelected(value); }}
            disabled={!sessionId}
          >
            <option value="" disabled>
              {loading || error || sessionId ? "请选择会话" : "暂无会话"}
            </option>
            {sessions
              .filter((item) => item.status === "active")
              .map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
          </CommerceSelect>
        </label>
        <label className={styles.search}>
          <Search size={17} />
          <input
            aria-label="搜索当前会话作品"
            placeholder="搜索创作描述"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        {session && (
          <Link href={sessionHref(session.id)}>
            查看原会话 <ArrowUpRight size={16} />
          </Link>
        )}
      </div>
      {notice && <p role="status">{notice}</p>}
      {error ? (
        <div className={styles.empty} role="alert">
          <p>暂时无法读取会话列表。{error}</p>
          <button onClick={onRetry}>重试会话列表</button>
        </div>
      ) : loading ? (
        <div className={styles.empty} role="status">
          正在读取会话列表…
        </div>
      ) : !sessionId ? (
        <div className={styles.empty}>
          <FolderOpen size={32} />
          <h2>作品从一次创作开始</h2>
          <p>生成的图片会随会话出现在这里。</p>
          <Link href="/workspace">开始创作</Link>
        </div>
      ) : current?.failed ? (
        <div className={styles.empty} role="alert">
          <p>暂时无法读取此会话的作品。</p>
          <button onClick={() => setAttempt((value) => value + 1)}>重试</button>
        </div>
      ) : !current?.items ? (
        <div className={styles.empty} role="status">
          正在整理会话作品…
        </div>
      ) : (
        <>
          <p className={styles.count}>{visible.length} 张作品 · 当前会话</p>
          <ImageGallery >
            <div className={styles.grid}>
              {visible.map(({ asset, batch }) => (
                <article className={styles.card} key={asset.id}>
                  <div className={r.photo}>
                    {asset.expired ? (
                      <p>图片已过期</p>
                    ) : (
                      <VisibleAsset
                        key={`${ownerKey}:${asset.id}`}
                        id={asset.id}
                        initialUrl={asset.url}
                        alt={batch.prompt}
                        resolveAssetUrl={resolveAssetUrl}
                      />
                    )}
                    {!asset.expired && <button type="button" className={styles.download} disabled={busy}
                      aria-label={`下载${batch.prompt}`} onClick={() => void download({ asset, batch })}><Download size={17} /></button>}
                  </div>
                  <div className={styles.caption}>
                    <p title={batch.prompt}>{batch.prompt}</p>
                    <span>
                      {new Date(batch.createdAt).toLocaleDateString("zh-CN")}
                    </span>
                  </div>
                </article>
              ))}
            </div>
          </ImageGallery>
          {!visible.length && (
            <div className={styles.empty}>
              {assets.length
                ? "未找到匹配作品，请调整搜索。"
                : "此会话还没有成功生成的图片。"}
            </div>
          )}
        </>
      )}
      </div>
    </section>
  );
}
