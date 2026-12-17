import { PencilLine } from 'lucide-react';
import { DETAIL_MODULES } from '@zimage/domain';
import Image from './PublicExampleImage';
import type { CommerceEditorProps } from './CommerceEditor';
import type { ReactNode } from 'react';
import css from './commerce-studio.module.css';

const examples = ['hero', 'selling', 'angle', 'scene', 'texture', 'atmosphere'];
const descriptions = [
  '展现商品整体外观和品牌调性', '突出商品的核心卖点', '呈现商品的造型与配件',
  '展示日常使用场景', '呈现材质与表面细节', '说明主要功能和使用方式',
];

export function StudioModules({ p, edit }: {
  p: CommerceEditorProps;
  edit: (module: string, index: number) => ReactNode;
}) {
  return <div className={css.modules} data-short={p.modules.length <= 4}>
    <div className={css.heading}>
      <h2>模块内容</h2>
      <div className={css.switcher}>
        {[4, 6].map(size => <button key={size} type="button"
          aria-pressed={p.modules.length === size && p.modules.every((name, i) => name === DETAIL_MODULES[i])}
          onClick={() => p.setModules([...DETAIL_MODULES.slice(0, size)])}>
          {size === 4 ? '精简' : '完整'} {size} 项
        </button>)}
      </div>
    </div>
    <p>按下方顺序拼接长图。点击任一行可编辑文案或调整顺序。缩略图为构图示例。</p>
    {!p.modules.length && <p role="status">请选择模块或切换到精简、完整方案。</p>}
    {p.modules.map((module, index) => {
      const kind = DETAIL_MODULES.findIndex(key => key === module);
      const example = examples[kind];
      const mode = p.brief.moduleTextModes?.[module];
      const text = mode === 'none' ? '不显示文字' : mode === 'auto' ? '' : p.brief.moduleCopy?.[module];
      return <details key={module} className={css.module}>
        <summary aria-label={`编辑${module}`}>
          <span>{String(index + 1).padStart(2, '0')}</span>
          {example
            ? <Image width={146} height={90} src={`/commerce/meitu-v1/detail-${example}.webp`} alt={`${module}构图示例`} />
            : <span className={css.blank}>{module}</span>}
          <span><strong>{module}</strong><small>{text || descriptions[kind] || '根据已确认的商品资料编排'}</small></span>
          <PencilLine size={18} />
        </summary>
        {edit(module, index)}
      </details>;
    })}
  </div>;
}
