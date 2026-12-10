import type { ReactNode } from "react";
import { NavigationProvider } from "../src/platform/navigation";
import { cleanup, fireEvent, render as renderUI, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApparelWorkspace } from '../../web/features/commerce/ApparelWorkspace';

const render = (ui: ReactNode) => renderUI(<NavigationProvider>{ui}</NavigationProvider>);

const props = { ownerKey: 'owner-A', sessionId: '00000000-0000-4000-8000-000000000009', references: [], onReferenceAdd: vi.fn(), onReferenceRemove: vi.fn() };
beforeEach(() => { window.sessionStorage.clear(); vi.clearAllMocks(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("does not transfer old owner data after changing the apparel workspace owner", () => {
  const prepare = vi.fn(() => true);
  const old = render(<ApparelWorkspace {...props} onPrepareModelPrompt={prepare} />);
  fireEvent.change(screen.getByLabelText("商品名称"), { target: { value: "owner A private shirt" } });
  fireEvent.change(screen.getByLabelText("颜色"), { target: { value: "white" } });
  fireEvent.change(screen.getByLabelText("面料成分"), { target: { value: "linen" } });
  fireEvent.change(screen.getByLabelText("洗涤方式"), { target: { value: "cold wash" } });
  fireEvent.change(screen.getByLabelText("上架尺码"), { target: { value: "M" } });
  fireEvent.change(screen.getByLabelText("衣长"), { target: { value: "65" } });
  fireEvent.change(screen.getByLabelText("胸围"), { target: { value: "100" } });
  fireEvent.change(screen.getByLabelText("肩宽"), { target: { value: "40" } });
  fireEvent.change(screen.getByLabelText("袖长"), { target: { value: "58" } });
  fireEvent.change(screen.getByLabelText("体重推荐"), { target: { value: "45-55kg" } });
  fireEvent.change(screen.getByLabelText("Design"), { target: { value: "simple" } });
  fireEvent.change(screen.getByLabelText("Fabric"), { target: { value: "linen" } });
  old.unmount();
  render(<ApparelWorkspace {...props} ownerKey="owner-B" onPrepareModelPrompt={prepare} />);
  fireEvent.click(screen.getByRole("button", { name: "前往生图工作台" }));
  expect(prepare).not.toHaveBeenCalled();
});
