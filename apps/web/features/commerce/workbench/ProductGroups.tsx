'use client';
import Link from 'next/link';
import { useState } from 'react';
import { formatCredits, type CommerceGateway, type CreditCatalog } from '@zimage/domain';
import { formItems, quote } from './billing';
import type { Change, Form, Photo } from './draft';
import { usesPhoto } from './draft';
import { groupProblem, needsSplit, primaries, productGroup, scopedIntent } from './groups';
import { outputCount } from './plans';
import { Reference } from './Fields';
import { draftLink, savedDrafts } from './storage';
import { SubjectRegion } from './SubjectRegion';
import s from './workbench.module.css';

export function Siblings({ owner, family, except }: { owner: string; family?: string; except?: string }) {
  if (!family) return null;
  const related = savedDrafts(owner)
    .map((r) => r.draft)
    .filter((d) => d.family === family && d.id !== except);
  if (!related.length) return null;
  return (
    <div className={s.inline}>
      同批待确认
      {related.map((d) => (
        <Link className={s.link} key={d.id} href={draftLink(d)}>
          {d.photos[0]?.name} · {outputCount(d)} 张
        </Link>
      ))}
    </div>
  );
}
export function groupQuote(form: Form, catalog?: CreditCatalog) {
  const groups = primaries(form).map((photo) => {
    const group = productGroup(form, photo);
    return { photo, count: outputCount(group), price: quote(catalog, formItems(group))?.totalMinor };
  });
  return {
    groups,
    count: groups.reduce((n, g) => n + g.count, 0),
    total: groups.every((g) => g.price !== undefined) ? groups.reduce((n, g) => n + g.price!, 0) : undefined,
  };
}

export function ProductGroups({
  form,
  change,
  catalog,
  gateway,
}: {
  form: Form;
  change: Change;
  catalog?: CreditCatalog;
  gateway: CommerceGateway;
}) {
  const [regionKey, select] = useState<string>();
  const photos = form.photos.filter((p) => p.role === 'product');
  if (form.tool === 'apparel-catalog' || !photos.length) return null;
  const selected = photos.find((p) => p.key === regionKey);
  const roots = primaries(form),
    multi = needsSplit(form);
  const { groups } = groupQuote(form, catalog);
  const issue = groupProblem(form);
  const patch = (photo: Photo, data: Partial<Photo>) =>
    change((d) => ({ ...d, photos: d.photos.map((p) => (p.key === photo.key ? { ...p, ...data } : p)) }));
  const references = form.photos.filter((p) => p.role !== 'product' && usesPhoto(form, p));
  const first = photos[0]!;
  const eligible = roots.filter((p) => p.purpose !== 'apparel');
  const garment =
    /衬衫|成衣|毛衣|卫衣|T恤|外套|裙子|裤子|连衣裙|夹克|上衣|针织衫|\b(shirt|dress|jacket|pants)\b/iu.test(
      form.description,
    );
  return (
    <details className={s.bindings} open={multi || !!issue || garment || form.reviewedLegacy === false}>
      <summary>
        商品与原图 · {roots.length} 件商品　{photos.length} 张原图
      </summary>
      {garment && <p>描述中可能包含成衣，可将对应用途改为服装，按系列出图。</p>}
      <p>
        默认逐件生成。不同颜色或型号请保持独立，鞋、包和腕表可直接使用商品工具。多主体照片可框选或指定套装件数。
      </p>
      {photos.length > 1 && (
        <div className={s.inline}>
          <button
            type="button"
            className={s.secondary}
            onClick={() =>
              change((d) => ({
                ...d,
                reviewedLegacy: true,
                photos: d.photos.map((p) =>
                  p.role !== 'product' || p.purpose === 'excluded'
                    ? p
                    : { ...p, bindTo: undefined, purpose: 'primary' },
                ),
              }))
            }
          >
            逐图独立生成
          </button>
          {first.purpose !== 'excluded' && (
            <button
              type="button"
              className={s.secondary}
              onClick={() =>
                change((d) => ({
                  ...d,
                  reviewedLegacy: true,
                  description: first.facts ?? d.description,
                  photos: d.photos.map((p) =>
                    p.role !== 'product'
                      ? { ...p, bindTo: undefined }
                      : p.purpose === 'excluded'
                        ? p
                        : {
                            ...p,
                            facts: undefined,
                            bindTo: p.key === first.key ? undefined : first.key,
                            purpose: p.key === first.key ? 'primary' : 'supplement',
                          },
                  ),
                }))
              }
            >
              同款多角度，合为一件
            </button>
          )}
        </div>
      )}
      {multi && form.description.trim() && (
        <p className={s.reason}>请把已有描述分配到对应商品。拆分后仅使用每件下方的描述。</p>
      )}
      {scopedIntent(form) && (eligible.length > 1 || !!form.intentScope) && (
        <div className={s.group}>
          <label>
            拍摄要求和指定文案的适用范围　
            <select
              aria-label="拍摄要求和指定文案的适用范围"
              value={form.intentScope ?? ''}
              onChange={(e) => {
                const intentScope = e.target.value || undefined;
                change((d) => ({ ...d, intentScope }));
              }}
            >
              <option value="">请选择适用商品</option>
              <option value="all">所有非服装商品共用</option>
              {eligible.map((p) => (
                <option key={p.key} value={p.key}>
                  仅原图 {photos.indexOf(p) + 1} · {p.name}
                </option>
              ))}
            </select>
          </label>
          <small>未选中的商品会清空手写拍摄要求、朝向和指定文案，拆分后可单独修改。</small>
        </div>
      )}
      {photos.map((p, i) => {
        const primary = roots.includes(p),
          group = groups.find((g) => g.photo === p);
        const orphan = p.bindTo && !roots.some((r) => r.key === p.bindTo);
        return (
          <div className={s.bindingRow} key={p.key}>
            {p.id && <Reference passive gateway={gateway} name={'商品原图 ' + (i + 1)} id={p.id} />}
            <div className={s.grow}>
              <div className={s.inline}>
                <b>
                  {i + 1} · {p.name}
                </b>
                <select
                  aria-label={'原图 ' + (i + 1) + ' 用途'}
                  value={p.bindTo ? p.purpose + '|' + p.bindTo : (p.purpose ?? 'primary')}
                  onChange={(e) => {
                    const [purpose, bindTo] = e.target.value.split('|');
                    patch(p, {
                      purpose: purpose as Photo['purpose'],
                      bindTo,
                      pieces: bindTo ? undefined : p.pieces,
                    });
                  }}
                >
                  {orphan && <option value={p.purpose + '|' + p.bindTo}>请重新指定主图</option>}
                  <option value="primary">独立商品</option>
                  {roots
                    .filter((r) => r !== p)
                    .flatMap((r) => [
                      <option key={'s' + r.key} value={'supplement|' + r.key}>
                        补充原图 {photos.indexOf(r) + 1} 的视角
                      </option>,
                      <option key={'k' + r.key} value={'member|' + r.key}>
                        与原图 {photos.indexOf(r) + 1} 组成套装
                      </option>,
                    ])}
                  <option value="apparel">服装 · 另建系列</option>
                  <option value="excluded">排除，不生成</option>
                </select>
                {p.purpose !== 'excluded' && p.purpose !== 'apparel' && (
                  <>
                    <select
                      aria-label={'原图 ' + (i + 1) + ' 视角'}
                      value={p.view ?? 'visible'}
                      onChange={(e) => patch(p, { view: e.target.value as Photo['view'] })}
                    >
                      {Object.entries({
                        visible: '按图可见面',
                        front: '正面',
                        side: '侧面',
                        back: '背面',
                        detail: '局部',
                        packaging: '包装',
                      }).map(([id, label]) => (
                        <option value={id} key={id}>
                          {label}
                        </option>
                      ))}
                    </select>
                    {primary && (
                      <label>
                        件数{' '}
                        <input
                          type="number"
                          min={1}
                          max={100}
                          placeholder="按图"
                          value={p.pieces ?? ''}
                          onChange={(e) =>
                            patch(p, {
                              pieces: e.target.value
                                ? Math.max(1, Math.min(100, Math.round(Number(e.target.value))))
                                : undefined,
                            })
                          }
                        />
                      </label>
                    )}
                    {p.id && (
                      <button type="button" className={s.link} onClick={() => select(p.key)}>
                        {p.region ? '调整选区 / 再选一件' : '框选主体'}
                      </button>
                    )}
                  </>
                )}
                {primary && group && (
                  <small>
                    {group.count} 张 ·{' '}
                    {group.price === undefined ? '等待报价' : formatCredits(group.price) + ' 积分'}
                  </small>
                )}
              </div>
              {primary && (multi || p.facts !== undefined) && (
                <div className={s.inline}>
                  <input
                    aria-label={'商品 ' + (i + 1) + ' 描述'}
                    maxLength={4000}
                    className={s.grow}
                    value={p.facts ?? ''}
                    placeholder="仅这件商品的描述"
                    onChange={(e) => patch(p, { facts: e.target.value })}
                  />
                  {!multi && (
                    <button className={s.link} type="button" onClick={() => patch(p, { facts: undefined })}>
                      恢复使用下方描述
                    </button>
                  )}
                  {form.description && (
                    <button
                      className={s.link}
                      type="button"
                      onClick={() => patch(p, { facts: form.description })}
                    >
                      沿用已有描述
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        );
      })}
      {references
        .filter((p) => roots.length > 1 || p.bindTo)
        .map((p) => (
          <label key={p.key}>
            {p.name} 的适用范围　
            <select
              value={p.bindTo ?? ''}
              onChange={(e) => patch(p, { bindTo: e.target.value || undefined })}
            >
              <option value="">全部非服装商品</option>
              {roots
                .filter((r) => r.purpose !== 'apparel')
                .map((r) => (
                  <option value={r.key} key={r.key}>
                    原图 {photos.indexOf(r) + 1} · {r.name}
                  </option>
                ))}
            </select>
          </label>
        ))}
      {issue && <p className={s.reason}>{issue}</p>}
      {selected?.id && (
        <SubjectRegion
          photo={selected}
          gateway={gateway}
          close={() => select(undefined)}
          canSplit={photos.length < 6 && !form.taskId && roots.includes(selected)}
          save={(region, split) => {
            const next = {
              ...selected,
              region,
              report: undefined,
              otherDraftScenes: undefined,
              otherDraftCameras: undefined,
              priorShoot: undefined,
              observationFailed: false,
            };
            if (split)
              change((d) => ({
                ...d,
                photos: [...d.photos, { ...next, key: crypto.randomUUID(), facts: '', pieces: undefined }],
              }));
            else patch(selected, next);
            select(undefined);
          }}
        />
      )}
    </details>
  );
}
