import {
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import {
  buildCommerceSlots,
  IMAGE_PROVIDER_CAPABILITIES,
  type CommerceBrief,
} from "@zimage/domain";
import { describe, expect, it, vi } from "vitest";
import { cloneElement } from 'react';
import { CommerceWorkspace } from "@/features/commerce/CommerceWorkspace";
import {
  createTestGateway,
  setupWorkspaceTest,
} from "./workspace-test-fixtures";

describe("persistent commerce workbench", () => {
  setupWorkspaceTest();
  it('carries only product originals into a poster in the same session without a charge, reupload or extra session', async () => {
    const gateway = createTestGateway();
    const { commerce } = gateway;
    const session = await gateway.createSession('合用原图');
    const [product, style] = await Promise.all(['product', 'style'].map(name => commerce.upload(session.id, {
      name: name + '.jpg', mimeType: 'image/jpeg', size: 1, status: 'ready', file: new File(['x'], name + '.jpg'),
    })));
    const settings = { provider: 'openai', model: 'gpt-image-2.6-flare', aspectRatio: '1:1', resolution: '1K' } as const;
    const brief: CommerceBrief = { name: '白杯', description: '素面白杯', facts: '圆口', sellingPoints: '杯身光滑',
      platform: 'taobao', placement: '日常', productReferenceIds: [product!], styleReferenceIds: [style!] };
    await commerce.create({ requestId: crypto.randomUUID(), sessionId: session.id,
      plan: { scene: 'product-main', templateId: 'white-main', brief, slots: buildCommerceSlots(brief, 'product-main', 1, settings) } });
    const upload = vi.spyOn(commerce, 'upload');
    const create = vi.spyOn(commerce, 'create');
    const submit = vi.spyOn(commerce, 'submit');
    const ensure = vi.fn();
    const adopt = vi.fn(() => true);
    const page = <CommerceWorkspace ref={null} gateway={commerce} sessionId={session.id} items={[]} references={[]}
      capabilities={IMAGE_PROVIDER_CAPABILITIES} settings={settings} onReferenceAdd={vi.fn()} onReferenceRemove={vi.fn()}
      onReferenceUploaded={vi.fn()} onReferencesAdopt={adopt} ensureSession={ensure} renderTimeline={() => null} />;
    const view = render(page);
    fireEvent.click(await screen.findByRole('combobox', { name: '用原图继续' }));
    fireEvent.click(await screen.findByRole('option', { name: '小红书海报' }));
    expect(adopt).toHaveBeenCalledWith([expect.objectContaining({ id: product })], session.id, [product, style]);
    view.rerender(cloneElement(page, { references: [{ id: product, name: '商品原图 1', mimeType: '', size: 0, status: 'ready' }] }));
    expect(await screen.findByRole('textbox', { name: '商品描述' })).toHaveValue('素面白杯');
    expect(screen.getByRole('combobox', { name: '海报内容类型' })).toHaveTextContent('商品种草');
    expect(screen.getByText(/3:4 竖版/)).toBeVisible();
    expect(create).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0]![0]).toMatchObject({ sessionId: session.id, plan: { scene: 'xhs-poster',
      brief: { platform: 'xiaohongshu', productReferenceIds: [product], styleReferenceIds: [] } } });
    expect(ensure).not.toHaveBeenCalled();
    expect(upload).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });
  it("selects current-session history and switches plan/results without losing the task", async () => {
    const gateway = createTestGateway();
    const session = await gateway.createSession("商品历史");
    const id = await gateway.commerce.upload(session.id, {
      name: "cup.png",
      mimeType: "image/png",
      size: 1,
      status: "ready",
      file: new File(["x"], "cup.png", { type: "image/png" }),
    });
    const brief: CommerceBrief = {
      name: "白杯",
      facts: "陶瓷",
      sellingPoints: "",
      platform: "taobao",
      placement: "商品展示",
      productReferenceIds: [id],
      styleReferenceIds: [],
    };
    const settings = {
      provider: "openai",
      model: "gpt-image-2.6-flare",
      aspectRatio: "1:1",
      resolution: "1K",
    } as const;
    for (const name of ["白杯", "蓝杯"])
      await gateway.commerce.create({
        requestId: crypto.randomUUID(),
        sessionId: session.id,
        plan: {
          scene: "product-main",
          brief: { ...brief, name },
          templateId: "white-main",
          slots: buildCommerceSlots(
            { ...brief, name },
            "product-main",
            1,
            settings,
          ),
        },
      });
    const workbench = (
      <CommerceWorkspace
        ref={null}
        gateway={gateway.commerce}
        sessionId={session.id}
        items={[]}
        references={[]}
        capabilities={IMAGE_PROVIDER_CAPABILITIES}
        settings={settings}
        onReferenceAdd={() => {}}
        onReferenceRemove={() => {}}
        onReferenceUploaded={() => {}}
        onReferencesAdopt={() => true}
        renderTimeline={(_items, tail, hasCommerce, loading) =>
          tail && hasCommerce && !loading ? (
            <div role="alert">历史加载失败，请重试</div>
          ) : null
        }
      />
    );
    const view = render(workbench);
    const history = await screen.findByRole("combobox", {
      name: "当前会话任务",
    });
    expect(screen.getByRole("alert", { name: "" })).toHaveTextContent(
      "历史加载失败，请重试",
    );
    fireEvent.click(history);
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(2);
    const white = options.find((option) =>
      option.textContent?.includes("白杯"),
    )!;
    const whiteId = white.getAttribute('data-value')!;
    fireEvent.click(white);
    expect(
      screen.getByRole("complementary", { name: "已保存商品资料" }),
    ).toHaveTextContent("白杯");
    fireEvent.click(screen.getByRole("button", { name: "结果" }));
    expect(
      (await screen.findAllByText("等待生成")).filter((el) => !el.closest("[hidden]")),
    ).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "方案" }));
    expect(screen.getByRole("button", { name: "确认生成 1 张" })).toBeEnabled();
    await waitFor(() =>
      expect(
        screen
          .getAllByTestId("commerce-task")
          .filter((el) => !el.closest("[hidden]")),
      ).toHaveLength(1),
    );
    expect(
      (await gateway.commerce.list(session.id)).every(
        (task) => task.runs.length === 0,
      ),
    ).toBe(true);
    view.rerender(cloneElement(workbench, { routeDriven: true, requestedTaskId: whiteId, requestedView: 'examples' }));
    expect(screen.getByRole('button', { name: '示例' })).toHaveAttribute('aria-pressed', 'true');
    view.rerender(cloneElement(workbench, { routeDriven: true }));
    expect(screen.getByRole('button', { name: '方案' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('combobox', { name: '当前会话任务' })).toHaveTextContent((await gateway.commerce.list(session.id)).at(-1)!.brief.name);
  });
});
