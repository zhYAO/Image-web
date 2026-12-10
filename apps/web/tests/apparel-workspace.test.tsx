import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  cleanup,
  within,
} from "@testing-library/react";
import { ApparelWorkspace } from "@/features/commerce/ApparelWorkspace";

const props = {
  sessionId: "draft:apparel",
  ownerKey: "account-a",
  references: [],
  onReferenceAdd: vi.fn(),
  onReferenceRemove: vi.fn(),
  onPrepareModelPrompt: vi.fn(() => true),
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

  it("shows inspectable AI examples without adopting fictional product data", () => {
    render(<ApparelWorkspace {...props} />);
    const example = screen.getByRole("img", {
      name: "原创 AI 服装示例 · 主图 1",
    });
    expect(screen.getByText(/虚构商品，仅作视觉效果参考/)).toBeInTheDocument();
    fireEvent.click(example);
    expect(screen.getByLabelText("商品名称")).toHaveValue("");
    expect(screen.getByLabelText("面料成分")).toHaveValue("");
    expect(screen.getByLabelText("上架尺码")).toHaveValue("");
    expect(props.onReferenceAdd).not.toHaveBeenCalled();
    expect(props.onPrepareModelPrompt).not.toHaveBeenCalled();
  });

  it("keeps eleven inspectable examples compact while retaining expandable notes", () => {
    render(<ApparelWorkspace {...props} />);
    const examples = screen.getByRole("region", { name: "服装排版效果示例" });
    const notes = within(examples).getByText("示例说明").closest("details");
    expect(notes).not.toHaveAttribute("open");
    expect(within(examples).getAllByRole("button", { name: /^预览 原创 AI 服装示例/ })).toHaveLength(11);
    expect(notes).toHaveTextContent("虚构商品，仅作视觉效果参考");
    expect(notes).toHaveTextContent("前往生图工作台后可编辑");
    fireEvent.click(within(examples).getByRole("button", { name: "预览 原创 AI 服装示例 · 主图 1" }));
    expect(screen.getByText("1 / 11")).toBeInTheDocument();
    expect(screen.getByRole("dialog").querySelector("img")).toHaveAttribute("src", expect.stringContaining("main-1.jpg"));
    expect(screen.getByLabelText("商品名称")).toHaveValue("");
    expect(props.onReferenceAdd).not.toHaveBeenCalled();
    expect(props.onPrepareModelPrompt).not.toHaveBeenCalled();
  });

  it("uses upload/form inputs, preserves fields on refresh and isolates accounts", () => {
    const first = render(<ApparelWorkspace {...props} />);
    expect(screen.getByLabelText("主图 1")).toHaveAttribute(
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
    fireEvent.change(screen.getByLabelText("主图 1"), {
      target: { files: [file] },
    });
    expect(props.onReferenceAdd).toHaveBeenCalledWith([file]);
  });

  it("prepares an editable Chinese draft prompt for valid product information", () => {
    const onPrepareModelPrompt = vi.fn(() => true);
    render(<ApparelWorkspace {...props} onPrepareModelPrompt={onPrepareModelPrompt} />);
    fireEvent.change(screen.getByLabelText("商品名称"), { target: { value: "亚麻宽松衬衫" } });
    fireEvent.change(screen.getByLabelText("颜色"), { target: { value: "米白色" } });
    fireEvent.change(screen.getByLabelText("面料成分"), { target: { value: "100% 亚麻" } });
    fireEvent.change(screen.getByLabelText("洗涤方式"), { target: { value: "冷水轻柔手洗" } });
    fireEvent.change(screen.getByLabelText("上架尺码"), { target: { value: "S/M/L" } });
    fireEvent.change(screen.getByLabelText("衣长"), { target: { value: "66cm" } });
    fireEvent.change(screen.getByLabelText("胸围"), { target: { value: "108cm" } });
    fireEvent.change(screen.getByLabelText("肩宽"), { target: { value: "44cm" } });
    fireEvent.change(screen.getByLabelText("袖长"), { target: { value: "58cm" } });
    fireEvent.change(screen.getByLabelText("体重推荐"), { target: { value: "45-60kg" } });
    fireEvent.change(screen.getByLabelText("Design"), { target: { value: "落肩宽松剪裁" } });
    fireEvent.change(screen.getByLabelText("Fabric"), { target: { value: "透气亚麻平纹布" } });
    expect(onPrepareModelPrompt).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "前往生图工作台" }));
    expect(onPrepareModelPrompt).toHaveBeenCalledWith(expect.stringContaining("亚麻宽松衬衫"), []);
  });

  it("does not prepare a prompt for invalid product information", () => {
    const onPrepareModelPrompt = vi.fn();
    render(<ApparelWorkspace {...props} onPrepareModelPrompt={onPrepareModelPrompt} />);
    fireEvent.click(screen.getByRole("button", { name: "前往生图工作台" }));
    expect(screen.getByRole("alert")).toBeVisible();
    expect(onPrepareModelPrompt).not.toHaveBeenCalled();
  });
});
