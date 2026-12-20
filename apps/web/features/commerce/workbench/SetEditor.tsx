'use client';
import { useState } from 'react';
import { Check, Images, Pencil, RefreshCw } from 'lucide-react';
import { PRODUCT_SET_SHOTS } from '@zimage/domain';
import Image from '../PublicExampleImage';
import { Card, Choices, Description, EditInstruction, Pictures, Ratios, type EditorFields } from './Fields';
import { customExample, examples, outputCount } from './plans';
import { numberOf } from './tools';
import s from './workbench.module.css';

export function SetEditor({ form, change, uploads, onMode }: EditorFields) {
  const { set } = form,
    { mode } = set;
  const custom = mode === 'custom';
  const [edit, setEdit] = useState<number>();
  const update = (patch: Partial<typeof set>) => change((d) => ({ ...d, set: { ...d.set, ...patch } }));
  const shots = Array.from({ length: outputCount(form) }, (_, i) => {
    const shot = PRODUCT_SET_SHOTS[i]!;
    const sample = customExample(form, i);
    return custom
      ? {
          role: sample.caption,
          image: sample.image,
          caption:
            set.source === 'custom'
              ? set.prompt || '补充本张要求'
              : set.source === 'background'
                ? '采用背景参考图'
                : sample.prompt,
        }
      : { ...shot, image: 'kit-' + shot.example };
  });
  const edits = set.edits[mode];
  return (
    <>
      <Card
        title="商品资料"
        foot={
          !custom && (
            <>
              <RefreshCw size={14} />
              更换原图只影响当前草稿。
            </>
          )
        }
      >
        <Pictures title="商品原图" role="product" form={form} uploads={uploads} />
        <Description form={form} change={change} />
        {custom && (
          <div className={s.group}>
            <b>场景来源</b>
            <Choices
              name="场景来源"
              value={set.source}
              options={[
                ['recommended', '推荐场景'],
                ['custom', '自定义'],
                ['background', '背景参考图'],
              ]}
              onSelect={(source) => update({ source })}
            />
            {set.source === 'recommended' ? (
              <div className={s.samples}>
                {examples.slice(0, 3).map((ex, sceneIndex) => (
                  <button
                    type="button"
                    key={ex.title}
                    aria-pressed={set.sceneIndex === sceneIndex}
                    onClick={() => update({ sceneIndex })}
                  >
                    <Image width={160} height={108} src={'/commerce/meitu-v1/' + ex.image + '.webp'} alt="" />
                    {ex.title}
                    {set.sceneIndex === sceneIndex && <Check size={18} />}
                  </button>
                ))}
              </div>
            ) : set.source === 'custom' ? (
              <textarea
                aria-label="自定义场景要求"
                rows={2}
                maxLength={2000}
                placeholder="描述要使用的背景、氛围或光线"
                value={set.prompt}
                onChange={(e) => update({ prompt: e.target.value })}
              />
            ) : (
              <Pictures title="背景参考图" role="background" form={form} uploads={uploads} compact />
            )}
            <small>背景参考只用于自定义，不会代替商品原图或带入其他模式。</small>
          </div>
        )}
        <Ratios form={form} change={change} />
        {custom && (
          <div className={s.inlineChoice}>
            <b>生成张数</b>
            <Choices
              name="生成张数"
              adjustPrice
              value={String(set.count)}
              options={[1, 2, 3, 4].map((n) => [String(n), n + ' 张'])}
              onSelect={(n) => update({ count: Number(n) })}
            />
          </div>
        )}
      </Card>
      <Card
        title="出图方案"
        actions={
          <Choices
            name="出图方案"
            adjustPrice={!custom}
            value={mode}
            options={[
              ['custom', '自定义'],
              ['compact', '精简 3 张'],
              ['listing', '上架 5 张'],
            ]}
            onSelect={(next) => {
              setEdit(undefined);
              update({ mode: next });
              onMode?.(next);
            }}
          />
        }
        foot={
          <>
            <Images size={15} />
            {custom
              ? '确认生成时使用商品原图，示例图片不会作为参考图提交。'
              : '构图示意仅作参考，尚未生成，不扣费。'}
          </>
        }
      >
        {custom ? (
          <>
            <div className={s.group}>
              <div className={s.between}>
                <h3>构图示意</h3>
                <span className={s.tag}>
                  {set.count} 张 · {form.settings.aspectRatio}
                </span>
              </div>
              <small>以下均为构图示例，尚未生成，不扣费。</small>
              <div className={s.sampleGrid} role="group" aria-label="构图示例" data-count={shots.length}>
                {shots.map((shot, i) => (
                  <figure key={i}>
                    <Image
                      src={'/commerce/meitu-v1/' + shot.image + '.webp'}
                      width={420}
                      height={336}
                      alt={shot.role + '构图示意'}
                    />
                    <figcaption className={s.sampleLabel}>示例</figcaption>
                  </figure>
                ))}
              </div>
            </div>
            <div className={s.between}>
              <h3>单张画面要求</h3>
              <small>点击卡片微调</small>
            </div>
          </>
        ) : (
          <p className={s.muted}>点击任意一张可微调要求，其他图片保持不变。</p>
        )}
        <div className={custom ? s.sampleGrid : s.lines}>
          {shots.map((shot, i) => (
            <button
              type="button"
              key={i}
              className={s.shot}
              onClick={() => setEdit(i)}
              aria-label={'编辑第' + (i + 1) + '张 ' + shot.role}
            >
              <span className={s.ordinal}>{numberOf(i)}</span>
              {!custom && (
                <Image
                  src={'/commerce/meitu-v1/' + shot.image + '.webp'}
                  width={106}
                  height={106}
                  alt={shot.role + '构图示意'}
                />
              )}
              <span className={s.grow}>
                <strong>
                  {shot.role}
                  {edits[i]?.trim() && <span className={s.tag}>已修改</span>}
                </strong>
                <span className={s.hint}>{edits[i]?.trim() || shot.caption}</span>
              </span>
              <span className={s.icon}>
                <Pencil size={16} />
              </span>
            </button>
          ))}
        </div>
        {edit !== undefined && shots[edit] && (
          <EditInstruction
            title={numberOf(edit) + ' ' + shots[edit].role}
            value={edits[edit] ?? ''}
            sample={
              <div className={s.row}>
                <Image
                  className={s.thumb}
                  width={120}
                  height={120}
                  src={'/commerce/meitu-v1/' + shots[edit].image + '.webp'}
                  alt="免费构图示例"
                />
                <p className={s.grow}>{shots[edit].caption}</p>
              </div>
            }
            close={() => setEdit(undefined)}
            onChange={(value) => {
              const next = Array.from({ length: Math.max(edits.length, shots.length) }, (_, i) =>
                i === edit ? value : (edits[i] ?? ''),
              );
              update({ edits: { ...set.edits, [mode]: next } });
            }}
          />
        )}
      </Card>
    </>
  );
}
