import {
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import {
  IMAGE_PROVIDER_CAPABILITIES,
  TRIAL_CREDIT_CATALOG,
  quoteCredits,
  compileCommerceSlot,
  type CommerceScene,
  type CreditItem,
  type UploadReference,
} from "@zimage/domain";
import { CommerceWizard } from "@/features/commerce/CommerceWizard";
import { CommerceDetailPreview } from "@/features/commerce/CommerceDetailPreview";
import { loadCommerceDraft, saveCommerceDraft } from "@/features/commerce/commerce-draft-storage";
import { createTestGateway } from "./workspace-test-fixtures";

const attachments = vi.hoisted(() => ({
  load: vi.fn(),
  save: vi.fn(),
  clear: vi.fn(),
}));
vi.mock("@/store/composer-attachments", () => ({
  loadAttachments: attachments.load,
  saveAttachments: attachments.save,
  clearAttachments: attachments.clear,
}));
vi.mock("@/features/commerce/CommerceSelect", () => ({
  CommerceSelect: ({
    children,
    onChange,
    ...props
  }: {
    children: ReactNode;
    onChange: (value: string) => void;
  }) => (
    <select {...props} onChange={(event) => onChange(event.target.value)}>
      {children}
    </select>
  ),
}));
vi.mock("@/features/credits/CreditsProvider", () => ({
  useCredits: () => ({
    catalog: TRIAL_CREDIT_CATALOG,
    wallet: { availableMinor: 1000000 },
    confirm: (items: CreditItem[]) => {
      const quote = quoteCredits(TRIAL_CREDIT_CATALOG, items);
      return { version: quote.version, totalMinor: quote.totalMinor };
    },
  }),
  CreditFee: () => <span>费用预览</span>,
}));
const settings = {
  provider: "openai",
  model: "gpt-image-2.6-flare",
  aspectRatio: "1:1" as const,
  resolution: "1K" as const,
};
const ref = (name: string): UploadReference => ({
  id: crypto.randomUUID(),
  name,
  size: 1,
  mimeType: "image/png",
  status: "ready",
});
beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  attachments.load.mockResolvedValue([]);
  attachments.save.mockResolvedValue(undefined);
  attachments.clear.mockResolvedValue(undefined);
  URL.revokeObjectURL = vi.fn();
});
async function wizard(scene: CommerceScene, references = [ref("product.png")]) {
  const gateway = createTestGateway();
  const session = await gateway.createSession();
  const onSaved = vi.fn();
  const props = {
    scene,
    references,
    gateway: gateway.commerce,
    sessionId: session.id,
    draftKey: "unit-draft",
    settings,
    capabilities: IMAGE_PROVIDER_CAPABILITIES,
    onSaved,
    onClose: vi.fn(),
    onReferenceAdd: vi.fn(),
    onReferenceRemove: vi.fn(),
    onReferenceUploaded: vi.fn(),
    promotedStyleIds: scene === "clone" ? references.map((r) => r.id!) : [],
  };
  const view = render(<CommerceWizard {...props} />);
  if (scene !== "product-main" || references.length)
    fireEvent.change(screen.getByLabelText("商品描述"), {
      target: { value: "真实陶瓷杯，已确认材质为陶瓷。" },
    });
  return { ...view, props, gateway, session, onSaved };
}

describe("Meitu commerce workflow contracts", () => {
  it('starts a fresh social shoot in portrait, then keeps an explicitly chosen square', async () => {
    const view = await wizard('social');
    expect(screen.getByLabelText('创作平台')).toHaveValue('xiaohongshu');
    expect(screen.getByLabelText('电商画面比例')).toHaveValue('3:4');
    fireEvent.change(screen.getByLabelText('电商画面比例'), { target: { value: '1:1' } });
    const create = vi.spyOn(view.gateway.commerce, 'create');
    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0]![0].plan.slots.map(slot => slot.aspectRatio)).toEqual(['1:1', '1:1', '1:1']);
  });

  it('allows configuring product-main before upload and retains those settings on submission', async () => {
    const view = await wizard('product-main', []);
    expect(screen.getByLabelText('电商画面比例')).toBeVisible();
    fireEvent.change(screen.getByLabelText('电商画面比例'), { target: { value: '3:4' } });
    const create = vi.spyOn(view.gateway.commerce, 'create');
    expect(create).not.toHaveBeenCalled();
    view.rerender(<CommerceWizard {...view.props} references={[ref('product.png')]} />);
    fireEvent.change(screen.getByLabelText('商品描述'), { target: { value: '真实陶瓷杯' } });
    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0]![0].plan.slots[0]).toMatchObject({ aspectRatio: '3:4' });
  });

  it('persists explicit automatic, exact and no-text choices without stale copy taking precedence', async () => {
    const view = await wizard('detail');
    const create = vi.spyOn(view.gateway.commerce, 'create');
    fireEvent.click(screen.getByRole('button', { name: /下一步：确认模块内容/ }));
    fireEvent.change(screen.getByLabelText('品牌首屏模块文案'), { target: { value: '旧的指定文案' } });
    fireEvent.change(screen.getByLabelText('品牌首屏文字模式'), { target: { value: 'auto' } });
    fireEvent.change(screen.getByLabelText('核心卖点模块文案'), { target: { value: '确认文案' } });
    fireEvent.change(screen.getByLabelText('产品展示文字模式'), { target: { value: 'none' } });
    expect(screen.getByLabelText('产品展示模块文案')).toBeDisabled();
    view.unmount();
    render(<CommerceWizard {...view.props} />);
    expect(screen.getByLabelText('品牌首屏文字模式')).toHaveValue('auto');
    expect(screen.getByLabelText('核心卖点文字模式')).toHaveValue('exact');
    expect(screen.getByLabelText('产品展示文字模式')).toHaveValue('none');
    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    const plan = create.mock.calls[0]![0].plan;
    expect(plan.slots.find(slot => slot.module === '品牌首屏')).toMatchObject({ textMode: 'auto' });
    expect(plan.slots.find(slot => slot.module === '品牌首屏')?.exactText).not.toBe('旧的指定文案');
    expect(plan.slots.find(slot => slot.module === '核心卖点')).toMatchObject({ textMode: 'exact', exactText: '确认文案' });
    expect(plan.slots.find(slot => slot.module === '产品展示')).toMatchObject({ textMode: 'none', exactText: '' });
  });
  it('does not silently turn cleared exact copy into an image without text', async () => {
    const view = await wizard('detail');
    const create = vi.spyOn(view.gateway.commerce, 'create');
    fireEvent.click(screen.getByRole('button', { name: /下一步：确认模块内容/ }));
    fireEvent.change(screen.getByLabelText('品牌首屏模块文案'), { target: { value: '需要编辑' } });
    fireEvent.change(screen.getByLabelText('品牌首屏模块文案'), { target: { value: '' } });
    expect(screen.getByLabelText('品牌首屏文字模式')).toHaveValue('exact');
    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }));
    await screen.findByText('请填写「品牌首屏」的指定文案，或选择自动文案、不显示文字。');
    expect(create).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('品牌首屏文字模式'), { target: { value: 'auto' } });
    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0]![0].plan.slots.find(slot => slot.module === '品牌首屏')?.textMode).toBe('auto');
  });
  it('retains the meaning of untouched legacy empty and nonempty module copy', async () => {
    const view = await wizard('detail');
    view.unmount();
    const draft = loadCommerceDraft('unit-draft')!;
    saveCommerceDraft('unit-draft', { ...draft, editorStage: 'review', brief: { ...draft.brief, moduleCopy: { 品牌首屏: '', 核心卖点: '旧确认文案' } } });
    const create = vi.spyOn(view.gateway.commerce, 'create');
    render(<CommerceWizard {...view.props} />);
    expect(screen.getByLabelText('品牌首屏文字模式')).toHaveValue('none');
    expect(screen.getByLabelText('核心卖点文字模式')).toHaveValue('exact');
    expect(screen.getByLabelText('产品展示文字模式')).toHaveValue('auto');
    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    const slots = create.mock.calls[0]![0].plan.slots;
    expect(slots.find(slot => slot.module === '品牌首屏')?.textMode).toBe('none');
    expect(slots.find(slot => slot.module === '核心卖点')).toMatchObject({ textMode: 'exact', exactText: '旧确认文案' });
    expect(slots.find(slot => slot.module === '产品展示')?.textMode).toBe('auto');
  });
  it.each(['product-set', 'detail', 'clone', 'product-main'] as const)("keeps only output settings in %s without the technical plan editor", async scene => {
    await wizard(scene);
    expect(screen.queryByLabelText('创作平台')).toBeNull();
    expect(screen.queryByLabelText('目标地区')).toBeNull();
    expect(screen.queryByLabelText('画面语言')).toBeNull();
    expect(screen.queryByLabelText('电商生成模型')).toBeNull();
    expect(screen.queryByLabelText('文字优化模型')).toBeNull();
    expect(screen.queryByText('高级设置 · 平台、风格、数量与分图')).toBeNull();
    expect(screen.queryByRole('button', { name: '调整分图方案' })).toBeNull();
    expect(screen.getByLabelText('电商分辨率')).toHaveValue('1K');
    expect(screen.getByLabelText(scene === 'detail' ? 'A+ 输出规格' : '电商画面比例')).toBeVisible();
  });
  it("reuploads retained file bytes when a new local draft has an older session's reference ID", async () => {
    const view = await wizard("product-set");
    view.unmount();
    sessionStorage.clear();
    const file = new File(["product"], "product.png", { type: "image/png" });
    const newReferenceId = crypto.randomUUID();
    const upload = vi.spyOn(view.gateway.commerce, "upload").mockResolvedValue(newReferenceId);
    const create = vi.spyOn(view.gateway.commerce, "create");
    render(<CommerceWizard {...view.props} sessionId="commerce-draft:owner:product-set"
      ensureSession={async () => view.session.id}
      references={[{ ...ref(file.name), id: "previous-session-reference", file }]} />);
    fireEvent.change(screen.getByLabelText("商品描述"), { target: { value: "陶瓷杯" } });
    fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));
    await waitFor(() => expect(view.onSaved).toHaveBeenCalledTimes(1));
    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload.mock.calls[0]![1]).not.toHaveProperty("id");
    expect(create.mock.calls[0]![0].plan.brief.productReferenceIds).toEqual([newReferenceId]);
  });
  it("submits the new 1/3/2/1 defaults once, with only user references and selected locale", async () => {
    const { gateway, onSaved, props } = await wizard("product-set");
    const create = vi.spyOn(gateway.commerce, "create");
    const submit = vi.spyOn(gateway.commerce, "submit");
    expect(screen.getByLabelText("white图片数量")).toHaveValue(1);
    expect(screen.getByLabelText("selling图片数量")).toHaveValue(3);
    fireEvent.click(screen.getByRole("button", { name: "一键生成 7 张" }));
    fireEvent.click(screen.getByRole("button", { name: "正在准备…" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(submit).toHaveBeenCalledTimes(1);
    const plan = create.mock.calls[0]![0].plan;
    expect(plan.slots.every(slot => slot.provider === 'openai' && slot.model === 'gpt-image-2.6-flare' && slot.aspectRatio === '1:1' && slot.resolution === '1K')).toBe(true);
    expect(plan.brief).toMatchObject({
      platform: "taobao",
      region: "cn",
      language: "zh-CN",
    });
    expect(plan.slots.map((s) => s.category)).toEqual([
      "white",
      "selling",
      "selling",
      "selling",
      "scene",
      "scene",
      "other",
    ]);
    expect(
      plan.slots.every(
        (s) =>
          s.referenceIds.join() === props.references.map((r) => r.id).join(),
      ),
    ).toBe(true);
  });
  it('uses valid preset output options instead of the homepage selection', async () => {
    const view = await wizard('product-set');
    view.unmount();
    sessionStorage.clear();
    const capabilities = [{ provider: 'openai', models: [{ id: 'gpt-image-2.6-flare', label: 'GPT Image 2.6 Flare', maxImages: 4, aspectRatios: ['1:1', '3:4'] as const, resolutions: ['1K'] as const }] }];
    const create = vi.spyOn(view.gateway.commerce, 'create');
    render(<CommerceWizard {...view.props} capabilities={capabilities.map(provider => ({ ...provider, models: provider.models.map(model => ({ ...model, aspectRatios: [...model.aspectRatios], resolutions: [...model.resolutions] })) }))} settings={{ ...settings, aspectRatio: '16:9', resolution: '2K' }} />);
    fireEvent.change(screen.getByLabelText('商品描述'), { target: { value: '真实陶瓷杯' } });
    expect(screen.getByLabelText('电商画面比例')).toHaveValue('1:1');
    expect(screen.getByLabelText('电商分辨率')).toHaveValue('1K');
    expect(screen.getByLabelText('电商画面比例').querySelectorAll('option')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0]![0].plan.slots.every(slot => slot.provider === 'openai' && slot.model === 'gpt-image-2.6-flare')).toBe(true);
  });
  it("preserves detail copy across review, refresh, reorder and advanced desktop/mobile variants", async () => {
    const view = await wizard("detail");
    const create = vi.spyOn(view.gateway.commerce, "create");
    expect(screen.getAllByRole("checkbox")).toHaveLength(16);
    fireEvent.change(screen.getByLabelText("A+ 输出规格"), {
      target: { value: "advanced" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /下一步：确认模块内容/ }),
    );
    const text = screen
      .getAllByRole("textbox")
      .find((el) => el.getAttribute("aria-label")?.endsWith("模块文案"))!;
    const moduleName = text.getAttribute("aria-label")!.replace("模块文案", "");
    fireEvent.change(text, { target: { value: "Keep this exact copy" } });
    fireEvent.click(screen.getByRole("button", { name: `下移${moduleName}` }));
    expect(loadCommerceDraft("unit-draft")?.editorStage).toBe("review");
    view.unmount();
    render(<CommerceWizard {...view.props} />);
    expect(screen.getByLabelText(`${moduleName}模块文案`)).toHaveValue(
      "Keep this exact copy",
    );
    fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    const plan = create.mock.calls[0]![0].plan;
    expect(plan.slots).toHaveLength(12);
    const matching = plan.slots.filter((s) => s.module === moduleName);
    expect(
      matching.map((s) => [s.exactText, s.textMode, s.outputSpec]),
    ).toEqual([
      ["Keep this exact copy", "exact", "desktop"],
      ["Keep this exact copy", "exact", "mobile"],
    ]);
    expect(plan.slots[1]?.module).toBe(moduleName);
    expect(
      compileCommerceSlot(plan.brief, matching[0]!, plan.templateId),
    ).toContain("Keep this exact copy");
    await waitFor(() => expect(view.onSaved).toHaveBeenCalledTimes(1));
    view.unmount();
    render(<CommerceDetailPreview task={view.onSaved.mock.calls[0]![0]} />);
    fireEvent.click(screen.getByText("模块顺序与长图预览"));
    expect(
      screen.getByRole("region", { name: "desktop 模块顺序" }),
    ).toHaveTextContent(`2. ${moduleName}`);
    expect(
      screen.getByRole("region", { name: "mobile 模块顺序" }),
    ).toHaveTextContent(`2. ${moduleName}`);
  });
  it('switches between four and six detail modules without losing custom copy, order or output settings', async () => {
    const { props, unmount, gateway } = await wizard('detail');
    unmount();
    const create = vi.spyOn(gateway.commerce, 'create');
    render(<CommerceWizard {...props} listingMode />);
    expect(screen.queryByRole('combobox', { name: /模型/ })).toBeNull();
    fireEvent.click(screen.getByLabelText('编辑材质细节'));
    fireEvent.change(screen.getByLabelText('材质细节模块文案'), { target: { value: '保留亚麻纹理' } });
    fireEvent.click(screen.getByRole('button', { name: '精简 4 项' }));
    expect(screen.getByText('4 张图片 · 1K')).toBeVisible();
    expect(screen.queryByLabelText('编辑材质细节')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '完整 6 项' }));
    fireEvent.click(screen.getByLabelText('编辑材质细节'));
    expect(screen.getByLabelText('材质细节模块文案')).toHaveValue('保留亚麻纹理');
    fireEvent.click(screen.getByRole('button', { name: '下移材质细节' }));
    fireEvent.change(screen.getByLabelText('A+ 输出规格'), { target: { value: 'advanced' } });
    expect(screen.getByText('12 张图片 · 1K')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '核对模块内容' }));
    expect(screen.getByRole('button', { name: '确认生成 12 张' })).toBeVisible();
    const saved = loadCommerceDraft('unit-draft');
    expect(saved?.detailModules?.at(-1)).toBe('材质细节');
    expect(saved?.brief.moduleCopy?.['材质细节']).toBe('保留亚麻纹理');
    expect(create).not.toHaveBeenCalled();
  });

  it('uses full-array indices to replace and remove a style when product photos are interleaved', async () => {
    const first = ref('first.png'), original = ref('original.png'), second = ref('second.png');
    const { props, unmount } = await wizard('clone', [first, original, second]);
    unmount();
    render(<CommerceWizard {...props} listingMode promotedStyleIds={[first.id!, second.id!]} />);
    expect(screen.getByText('2 张成图')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '查看第 2 张原图' }));
    fireEvent.change(screen.getByLabelText('参考图 2 要求'), { target: { value: '保留左上角标题' } });
    const files = [new File(['new photo'], 'new.png', { type: 'image/png' })];
    fireEvent.change(screen.getByLabelText('更换参考'), { target: { files } });
    expect(props.onReferenceAdd).toHaveBeenCalledWith(files, 2);
    const file = files[0]!;
    const key = `${file.name}:${file.size}:${file.lastModified}`;
    expect(loadCommerceDraft('unit-draft')?.referenceInstructions?.[key]).toBe('保留左上角标题');
    fireEvent.click(screen.getByRole('button', { name: '移除参考图 3' }));
    expect(props.onReferenceRemove).toHaveBeenCalledWith(2);
    expect(screen.getByLabelText('上传风格参考图')).toHaveAttribute('multiple');
    expect(screen.queryByRole('combobox', { name: /模型/ })).toBeNull();
  });

  it('never typesets the fallback task name on reference-only clones', async () => {
    const { gateway } = await wizard('clone');
    const create = vi.spyOn(gateway.commerce, 'create');
    fireEvent.change(screen.getByLabelText('商品描述'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    const plan = create.mock.calls[0]![0].plan;
    expect(plan.brief.name).toBe('参考图复刻');
    expect(plan.slots[0]!.exactText).toBe('');
    const prompt = compileCommerceSlot(plan.brief, plan.slots[0]!, plan.templateId);
    expect(prompt).toContain('不添加营销文字');
    expect(prompt).not.toContain('参考图复刻');
  });
  it("pairs clone references with individual instructions and preserves link-import state", async () => {
    const { gateway, props } = await wizard("clone", [
      ref("first.png"),
      ref("second.png"),
    ]);
    const create = vi.spyOn(gateway.commerce, "create");
    fireEvent.change(screen.getByLabelText("统一复刻要求（选填）"), {
      target: { value: "统一蓝色背景" },
    });
    fireEvent.change(screen.getByLabelText("参考图 2 要求"), {
      target: { value: "仅第二张增加自然光" },
    });
    fireEvent.click(screen.getByRole("button", { name: "导入链接" }));
    expect(screen.getByLabelText("公开商品链接")).toBeVisible();
    expect(loadCommerceDraft("unit-draft")?.referenceSource).toBe("url");
    fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    const slots = create.mock.calls[0]![0].plan.slots;
    expect(slots.map((s) => s.referenceIds)).toEqual(
      props.references.map((r) => [r.id]),
    );
    expect(slots.map((s) => s.instruction)).toEqual([
      "统一蓝色背景",
      "统一蓝色背景\n仅第二张增加自然光",
    ]);
  });
  it("starts AI product images with upload and never submits the showcase image", async () => {
    const view = await wizard("product-main", []);
    const create = vi.spyOn(view.gateway.commerce, "create");
    expect(screen.getByText("在左侧上传或拖放商品图片，开始创作。")).toBeVisible();
    expect(screen.getByRole("img", { name: "自然氛围 · 原创示例" })).toBeVisible();
    expect(screen.getByRole("img", { name: "商品原图" })).toBeVisible();
    expect(screen.getByRole("img", { name: "影棚光影" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /一键生成/ })).toBeNull();
    view.rerender(
      <CommerceWizard {...view.props} references={[ref("real.png")]} />,
    );
    fireEvent.change(screen.getByLabelText("商品描述"), {
      target: { value: "陶瓷杯" },
    });
    fireEvent.change(screen.getByLabelText("方案图片数量"), {
      target: { value: "4" },
    });
    fireEvent.click(screen.getByRole("button", { name: "自定义" }));
    fireEvent.change(screen.getByLabelText("场景描述"), {
      target: { value: "木质桌面自然光" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0]![0].plan.slots).toHaveLength(4);
    expect(
      create.mock.calls[0]![0].plan.slots.every(
        (s) => s.instruction === "木质桌面自然光",
      ),
    ).toBe(true);
  });
});
