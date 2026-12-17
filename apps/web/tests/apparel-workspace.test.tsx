import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  cleanup,
  waitFor,
  within,
} from "@testing-library/react";
import { ApparelWorkspace } from "@/features/commerce/ApparelWorkspace";
import { APPAREL_DRAFT_PREFIX } from "@/features/commerce/apparel-draft-storage";
import { buildApparelModelPrompt, editApparelPhotoNotes } from "@/features/commerce/apparel-model-prompt";
import { apparelTaskSchema, type ApparelGateway } from "@zimage/domain";
import { apparelFixture, apparelIds } from "./apparel-fixtures";
const props = {
  sessionId: "draft:apparel",
  ownerKey: "account-a",
  references: [],
  onReferenceAdd: vi.fn(),
  onReferenceRemove: vi.fn(),
  onPrepareModelPrompt: vi.fn<(prompt: string, references: unknown[]) => boolean>(() => true),
};
describe("apparel form in the shared commerce workspace", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    sessionStorage.clear();
  });
  it("excludes expired gallery URLs and resets visibility when the whole run changes", async () => {
    vi.stubEnv("NEXT_PUBLIC_APPAREL_VISIBLE_LOADING_ENABLED", "true");
    vi.stubGlobal(
      "IntersectionObserver",
      vi.fn(function () {
        return { observe: vi.fn(), disconnect: vi.fn() };
      }),
    );
    const asset = (id: string, name: string, expired = false) => ({
      id,
      name,
      expired,
      url: `/private/${id}`,
      width: 750,
      height: 1000,
      mimeType: "image/jpeg",
      expiresAt: "2026-10-14T00:00:00Z",
    });
    const task = apparelTaskSchema.parse({
      id: apparelIds[7],
      sessionId: "session",
      engine: "apparel-catalog",
      revision: 1,
      plan: apparelFixture,
      createdAt: "now",
      updatedAt: "now",
      runs: [
        {
          id: apparelIds[3],
          requestId: apparelIds[4],
          revision: 1,
          status: "succeeded",
          createdAt: "now",
          assets: [
            asset(apparelIds[0]!, "首图/1.jpg"),
            asset(apparelIds[1]!, "末图.jpg"),
            asset(apparelIds[2]!, "过期图.jpg", true),
          ],
        },
      ],
    });
    const view = render(<ApparelWorkspace {...props} task={task} />);
    expect(screen.getByText("结果已过期")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "加载 过期图.jpg" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "下载原始 JPEG ZIP" }),
    ).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "加载 首图/1.jpg" }));
    fireEvent.click(screen.getByRole("img", { name: "首图/1.jpg" }));
    await waitFor(() => expect(screen.getByText("1 / 2")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "关闭图片" }));
    const replacement = {
      ...task,
      runs: [{ ...task.runs[0]!, id: apparelIds[5]! }],
    };
    view.rerender(<ApparelWorkspace {...props} task={replacement} />);
    expect(screen.queryByRole("img", { name: "首图/1.jpg" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "加载 首图/1.jpg" }),
    ).toBeInTheDocument();
  });
  it("shows inspectable AI layout examples without adopting fictional product data", () => {
    render(<ApparelWorkspace {...props} />);
    const example = screen.getByRole("img", {
      name: "原创 AI 服装示例 · 主图 1",
    });
    expect(screen.getByText(/虚构商品，仅展示历史固定排版/)).toBeInTheDocument();
    fireEvent.click(example);
    expect(screen.getByLabelText("商品名称")).toHaveValue("");
    expect(screen.getByLabelText("面料成分")).toHaveValue("");
    expect(screen.queryByLabelText("第 1 行尺码")).toBeNull();
    expect(props.onReferenceAdd).not.toHaveBeenCalled();
    expect(props.onPrepareModelPrompt).not.toHaveBeenCalled();
  });
  it("keeps eleven inspectable examples compact while retaining expandable business notes", () => {
    render(<ApparelWorkspace {...props} />);
    const examples = screen.getByRole("region", { name: "服装排版效果示例" });
    const notes = within(examples).getByText("示例与历史成品说明").closest("details");
    expect(notes).not.toHaveAttribute("open");
    expect(within(examples).getAllByRole("button", { name: /^预览 原创 AI 服装示例/ })).toHaveLength(11);
    expect(notes).toHaveTextContent("虚构商品，仅展示历史固定排版");
    expect(notes).toHaveTextContent("带入生图工作台后可编辑");
    expect(notes).toHaveTextContent("历史固定排版成品原定保留 90 天");
    expect(notes).toHaveTextContent("未过期的成品仍可下载");
    fireEvent.click(within(examples).getByRole("button", { name: "预览 原创 AI 服装示例 · 主图 1" }));
    expect(screen.getByText("1 / 11")).toBeInTheDocument();
    expect(screen.getByRole("dialog").querySelector("img")).toHaveAttribute("src", expect.stringContaining("main-1.jpg"));
    expect(screen.getByLabelText("商品名称")).toHaveValue("");
    expect(props.onReferenceAdd).not.toHaveBeenCalled();
    expect(props.onPrepareModelPrompt).not.toHaveBeenCalled();
  });
  it("uses upload/form inputs, preserves fields on refresh and isolates accounts", () => {
    const first = render(<ApparelWorkspace {...props} />);
    expect(screen.getByLabelText("主图")).toHaveAttribute(
      "accept",
      "image/jpeg",
    );
    expect(screen.getByLabelText("透明 PNG Logo")).toHaveAttribute(
      "accept",
      "image/png",
    );
    fireEvent.change(screen.getByLabelText("商品名称"), {
      target: { value: "亚麻衬衫" },
    });
    first.unmount();
    const second = render(<ApparelWorkspace {...props} />);
    expect(screen.getByLabelText("商品名称")).toHaveValue("亚麻衬衫");
    second.unmount();
    render(<ApparelWorkspace {...props} ownerKey="account-b" />);
    expect(screen.getByLabelText("商品名称")).toHaveValue("");
    expect(screen.queryByLabelText("模型")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("面料裁切左")).not.toBeInTheDocument();
  });
  it("assigns uploaded photos through shared reference callbacks", () => {
    render(<ApparelWorkspace {...props} />);
    const file = new File(["jpeg"], "1.jpg", { type: "image/jpeg" });
    fireEvent.change(screen.getByLabelText("主图"), {
      target: { files: [file] },
    });
    expect(props.onReferenceAdd).toHaveBeenCalledWith([file]);
  });
  it("keeps a stale form intact and lets the user load the newer whole-set revision", () => {
    const task = apparelTaskSchema.parse({
      id: apparelIds[7],
      sessionId: "session",
      engine: "apparel-catalog",
      revision: 1,
      plan: apparelFixture,
      createdAt: "2026-10-06",
      updatedAt: "2026-10-06",
      runs: [],
    });
    const gateway = {} as ApparelGateway;
    const view = render(
      <ApparelWorkspace {...props} gateway={gateway} task={task} />,
    );
    fireEvent.change(screen.getByLabelText("颜色"), {
      target: { value: "本地编辑" },
    });
    const latest = {
      ...task,
      revision: 2,
      plan: { ...task.plan, brief: { ...task.plan.brief, color: "最新白色" } },
    };
    view.rerender(
      <ApparelWorkspace {...props} gateway={gateway} task={latest} />,
    );
    expect(screen.getByLabelText("颜色")).toHaveValue("本地编辑");
    fireEvent.click(screen.getByRole("button", { name: "加载最新方案" }));
    expect(screen.getByLabelText("颜色")).toHaveValue("最新白色");
  });
  it("prepares an editable Chinese draft without creating tasks, submitting or uploading", () => {
    const onPrepareModelPrompt = vi.fn(() => true);
    const gateway = { create: vi.fn(), save: vi.fn(), upload: vi.fn(), submit: vi.fn() };
    const task = apparelTaskSchema.parse({ id: apparelIds[7], sessionId: "session", engine: "apparel-catalog",
      revision: 1, plan: apparelFixture, createdAt: "2026-10-06", updatedAt: "2026-10-06", runs: [] });
    render(<ApparelWorkspace {...props} task={task} gateway={gateway as unknown as ApparelGateway} onPrepareModelPrompt={onPrepareModelPrompt} />);
    expect(onPrepareModelPrompt).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "带入生图工作台" }));
    expect(onPrepareModelPrompt).toHaveBeenCalledWith(expect.stringContaining(apparelFixture.brief.name), []);
    for (const operation of Object.values(gateway)) expect(operation).not.toHaveBeenCalled();
  });
  it("does not prepare a prompt for invalid product information", () => {
    const onPrepareModelPrompt = vi.fn();
    render(<ApparelWorkspace {...props} onPrepareModelPrompt={onPrepareModelPrompt} />);
    fireEvent.click(screen.getByRole("button", { name: "带入生图工作台" }));
    expect(screen.getByRole("alert")).toHaveTextContent("请上传服装照片或填写商品名称");
    expect(onPrepareModelPrompt).not.toHaveBeenCalled();
  });
  it("prepares a photo alone without inventing a title, measurements or materials", () => {
    const file = new File(["jpeg"], "garment.jpg", { type: "image/jpeg" });
    const photo = { name: file.name, size: file.size, status: "ready" as const, mimeType: file.type, file };
    const onPrepareModelPrompt = vi.fn(() => true);
    const view = render(<ApparelWorkspace {...props} onPrepareModelPrompt={onPrepareModelPrompt} />);
    fireEvent.change(screen.getByLabelText("主图"), { target: { files: [file] } });
    view.rerender(<ApparelWorkspace {...props} references={[photo]} onPrepareModelPrompt={onPrepareModelPrompt} />);
    fireEvent.click(screen.getByRole("button", { name: "带入生图工作台" }));
    expect(onPrepareModelPrompt).toHaveBeenCalledWith(expect.stringContaining("不加标题"), [photo]);
    expect(onPrepareModelPrompt).not.toHaveBeenCalledWith(expect.stringMatching(/商品名称：|面料成分：|胸围：/), expect.anything());
  });
  it("accepts just a name while respecting length limits and keeping a logo distinct from clothing", () => {
    const onPrepareModelPrompt = vi.fn(() => true);
    render(<ApparelWorkspace {...props} onPrepareModelPrompt={onPrepareModelPrompt} />);
    fireEvent.change(screen.getByLabelText("商品名称"), { target: { value: "  圆领短袖  " } });
    fireEvent.click(screen.getByRole("button", { name: "带入生图工作台" }));
    expect(onPrepareModelPrompt).toHaveBeenCalledWith(expect.stringContaining('商品名称："圆领短袖"'), []);
    expect(screen.getByLabelText("商品名称")).toHaveAttribute("maxlength", "160");
    expect(() => buildApparelModelPrompt({ ...apparelFixture.brief, name: " " }, ["logo"])).toThrow(/服装照片/);
    expect(() => buildApparelModelPrompt({ ...apparelFixture.brief, composition: "麻".repeat(1001) }, [])).toThrow(/面料成分最多填写 1000/);
  });
  it("adds several main photos at once and keeps removal and prompt order aligned", () => {
    const files = ["一个非常长的文件名不应挤开删除按钮.jpg", "second.jpg", ...Array.from({ length: 8 }, (_, i) => (i + 3) + ".jpg")]
      .map(name => new File(["jpeg"], name, { type: "image/jpeg" }));
    const references = files.map(file => ({ name: file.name, file, size: file.size, mimeType: file.type,
      previewUrl: "blob:" + file.name, status: "ready" as const }));
    const view = render(<ApparelWorkspace {...props} />);
    const picker = screen.getByLabelText("主图");
    expect(picker).toHaveAttribute("multiple");
    expect(screen.queryByLabelText("主图 2")).toBeNull();
    fireEvent.change(picker, { target: { files: files.slice(0, 2) } });
    view.rerender(<ApparelWorkspace {...props} references={references.slice(0, 2)} />);
    expect(screen.getByRole("img", { name: files[0]!.name }).parentElement?.parentElement)
      .toContainElement(screen.getByRole("button", { name: "移除 " + files[0]!.name }));
    fireEvent.change(screen.getByLabelText("主图"), { target: { files: files.slice(2) } });
    view.rerender(<ApparelWorkspace {...props} references={references} />);
    expect(screen.queryByLabelText("主图")).toBeNull();
    expect(screen.queryByLabelText("透明 PNG Logo")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "移除 second.jpg" }));
    expect(props.onReferenceRemove).toHaveBeenCalledWith(1);
    const rest = references.filter((_, index) => index !== 1);
    view.rerender(<ApparelWorkspace {...props} references={rest} />);
    expect(screen.getByLabelText("主图")).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "带入生图工作台" }));
    expect(props.onPrepareModelPrompt).toHaveBeenCalledWith(expect.stringContaining("参考图 9：商品主视觉"), rest);
  });
  it("renumbers display and logo references without overwriting manually edited instructions", () => {
    const prompt = buildApparelModelPrompt(apparelFixture.brief, ["main", "display", "logo"]);
    const changed = editApparelPhotoNotes(prompt, 3, { remove: 0 });
    expect(changed).toContain("参考图 1：商品上身或展示\n参考图 2：品牌 Logo");
    expect(changed).not.toContain("参考图 3：");
    const manual = prompt.replace("商品上身或展示", "使用第二张的姿势");
    expect(editApparelPhotoNotes(manual, 3, { remove: 1 })).toBe(manual);
    expect(editApparelPhotoNotes(prompt, 0, { append: 3 })).toBe(prompt);
  });
  it("stages shooting changes and resets only when applied", () => {
    render(<ApparelWorkspace {...props} />);
    const field = screen.getByLabelText("陈列与拍摄");
    const open = () => fireEvent.click(screen.getByRole("button", { name: "修改陈列与拍摄" }));
    fireEvent.change(field, { target: { value: "自然光" } });
    open();
    const dialog = within(screen.getByRole("dialog", { name: "陈列与拍摄" }));
    fireEvent.click(dialog.getByRole("button", { name: "恢复默认" }));
    expect(dialog.getByLabelText("拍摄要求")).toHaveValue("");
    fireEvent.click(dialog.getByRole("button", { name: "取消" }));
    expect(field).toHaveValue("自然光");
    open();
    fireEvent.change(screen.getByLabelText("拍摄要求"), { target: { value: "米白色背景" } });
    expect(field).toHaveValue("自然光");
    fireEvent.click(screen.getByRole("button", { name: "应用修改" }));
    expect(field).toHaveValue("米白色背景");
    expect(props.onPrepareModelPrompt).not.toHaveBeenCalled();
  });
  it("keeps size rows independent across refresh and omits empty facts from the prompt", () => {
    const first = render(<ApparelWorkspace {...props} />);
    function type(label: string, value: string) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    }
    type("商品名称", "短袖");
    type("陈列与拍摄", "平铺拍摄");
    for (const size of ["S", "M", ""]) {
      fireEvent.click(screen.getByRole("button", { name: "添加尺码" }));
      if (size) type("第 " + (size === "S" ? 1 : 2) + " 行尺码", size);
    }
    type("第 1 行衣长", "63.5");
    type("第 2 行胸围", "98");
    type("第 2 行体重推荐", "50–60 kg");
    first.unmount();
    render(<ApparelWorkspace {...props} />);
    expect(screen.getByLabelText("第 2 行尺码")).toHaveValue("M");
    fireEvent.click(screen.getByRole("button", { name: "带入生图工作台" }));
    const prompt = vi.mocked(props.onPrepareModelPrompt).mock.calls[0]?.[0];
    expect(prompt).toMatch(/尺码："S".*衣长："63.5"/);
    expect(prompt).toMatch(/尺码："M".*胸围："98".*体重推荐："50–60 kg"/);
    expect(prompt).toContain("平铺拍摄");
    expect(prompt).not.toMatch(/肩宽：|袖长：|尺码：""/);
    fireEvent.click(screen.getByRole("button", { name: "删除第 1 行尺码" }));
    expect(screen.getByLabelText("第 1 行胸围")).toHaveValue("98");
    fireEvent.click(screen.getByRole("button", { name: "带入生图工作台" }));
    expect(props.onPrepareModelPrompt).toHaveBeenLastCalledWith(expect.not.stringContaining("63.5"), []);
  });

  it("uses the first main photo as the cover even when a logo was chosen first", () => {
    const files = [
      new File(["png"], "logo.png", { type: "image/png" }),
      new File(["jpeg"], "wear.jpg", { type: "image/jpeg" }),
      new File(["jpeg"], "front.jpg", { type: "image/jpeg" }),
      new File(["jpeg"], "back.jpg", { type: "image/jpeg" }),
    ];
    const refs = files.map(file => ({ file, name: file.name, size: file.size, mimeType: file.type, status: "ready" as const }));
    const view = render(<ApparelWorkspace {...props} />);
    const pick = (label: string, start: number, end: number) => {
      fireEvent.change(screen.getByLabelText(label), { target: { files: files.slice(start, end) } });
      view.rerender(<ApparelWorkspace {...props} references={refs.slice(0, end)} />);
    };
    pick("透明 PNG Logo", 0, 1);
    pick("展示照片（可选）", 1, 2);
    pick("主图", 2, 4);
    fireEvent.click(screen.getByRole("button", { name: "带入生图工作台" }));
    expect(props.onPrepareModelPrompt).toHaveBeenCalledWith(
      expect.stringMatching(/参考图 1：商品主视觉\n参考图 2：商品主视觉\n参考图 3：商品上身或展示\n参考图 4：品牌 Logo/),
      [refs[2], refs[3], refs[1], refs[0]],
    );
    fireEvent.click(screen.getByRole("button", { name: "移除 logo.png" }));
    expect(props.onReferenceRemove).toHaveBeenCalledWith(0);
  });
  it("counts main, display and logo files together and keeps the existing set on rejected selections", () => {
    const jpg = (name: string) => new File(["jpeg"], name, { type: "image/jpeg" });
    const logo = new File(["png"], "logo.png", { type: "image/png" });
    const photos = Array.from({ length: 8 }, (_, i) => jpg(`main-${i}.jpg`));
    const display = jpg("front.jpg");
    const refs = [...photos, display, logo].map(file => ({ file, name: file.name, size: file.size, mimeType: file.type, status: "ready" as const }));
    const view = render(<ApparelWorkspace {...props} />);
    const pick = (label: string, files: File[]) => fireEvent.change(screen.getByLabelText(label), { target: { files } });
    pick("主图", photos);
    view.rerender(<ApparelWorkspace {...props} references={refs.slice(0, 8)} />);
    pick("主图", [photos[0]!]);
    expect(screen.getByRole("alert")).toHaveTextContent("不同素材");
    pick("展示照片（可选）", [display, jpg("side.jpg"), jpg("back.jpg")]);
    expect(screen.getByRole("alert")).toHaveTextContent("最多支持 10 张");
    expect(props.onReferenceAdd).toHaveBeenCalledTimes(1);
    pick("展示照片（可选）", [display]);
    view.rerender(<ApparelWorkspace {...props} references={refs.slice(0, 9)} />);
    expect(screen.getByLabelText("透明 PNG Logo")).not.toHaveAttribute("multiple");
    pick("透明 PNG Logo", [logo]);
    view.rerender(<ApparelWorkspace {...props} references={refs} />);
    fireEvent.click(screen.getByRole("button", { name: "带入生图工作台" }));
    expect(props.onPrepareModelPrompt).toHaveBeenCalledWith(expect.stringMatching(/参考图 9：商品上身或展示\n参考图 10：品牌 Logo/), refs);
    expect(screen.queryByLabelText("主图")).toBeNull();
  });
  it("migrates a v1 draft once, keeping numbered main photos and honoring deletion of the last size", () => {
    const file = new File(["jpeg"], "one.jpg", { type: "image/jpeg" });
    const refs = [{ file, name: file.name, size: file.size, mimeType: file.type, status: "ready" as const }];
    sessionStorage.setItem(APPAREL_DRAFT_PREFIX + props.ownerKey + ":" + props.sessionId + ":new", JSON.stringify({
      savedAt: Date.now(), draft: { brief: apparelFixture.brief, crop: apparelFixture.fabricCrop, removed: [],
        sessionRequest: crypto.randomUUID(), roles: { [`${file.name}:${file.size}:${file.lastModified}`]: "main-3" } },
    }));
    const page = <ApparelWorkspace {...props} references={refs} />;
    const view = render(page);
    expect(screen.getByLabelText("第 1 行尺码")).toHaveValue("M");
    expect(screen.getByLabelText("第 1 行衣长")).toHaveValue("65");
    expect(screen.getByRole("button", { name: "移除 one.jpg" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "删除第 1 行尺码" }));
    view.unmount();
    render(page);
    expect(screen.queryByLabelText("第 1 行尺码")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "带入生图工作台" }));
    expect(props.onPrepareModelPrompt).toHaveBeenLastCalledWith(expect.not.stringContaining("尺码信息 ·"), refs);
  });
  it("supports user-defined measurements without requiring garment-specific fields", () => {
    render(<ApparelWorkspace {...props} />);
    const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
    const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
    type("商品名称", "直筒裤");
    click("添加尺码");
    expect(screen.getByLabelText("第 1 行尺码")).toHaveFocus();
    type("第 1 行尺码", "L");
    click("自定义尺寸");
    expect(screen.getByLabelText("第 1 行自定义尺寸 1 名称")).toHaveFocus();
    type("第 1 行自定义尺寸 1 数值", "76 cm");
    click("带入生图工作台");
    expect(screen.getByRole("alert")).toHaveTextContent("自定义尺寸的名称");
    expect(props.onPrepareModelPrompt).not.toHaveBeenCalled();
    type("第 1 行自定义尺寸 1 名称", "腰围");
    click("带入生图工作台");
    expect(props.onPrepareModelPrompt).toHaveBeenCalledWith(expect.stringContaining('尺码："L"，"腰围"："76 cm"'), []);
    click("删除第 1 行自定义尺寸 1");
    click("带入生图工作台");
    expect(props.onPrepareModelPrompt).toHaveBeenLastCalledWith(expect.not.stringContaining("腰围"), []);
  });
});
