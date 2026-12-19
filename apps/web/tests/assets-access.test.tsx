import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { WorkspaceHost } from "@/app/workspace-host";
import AssetsPage from "@/app/assets/page";
const identity = vi.hoisted(() => ({
  status: "authorized",
  ownerId: "local",
  refresh: vi.fn(),
}));
const replace = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ usePathname: () => "/assets", useRouter: () => ({replace}) }));
vi.mock("@/features/auth/AuthStatusProvider", () => ({
  useAuthStatus: () => identity,
}));
// Stub only the lazy application, so the real identity gate is exercised.
vi.mock("next/dynamic", () => ({
  default: () => () => <div>私有工作区</div>,
}));
vi.mock("@/features/credits/CreditsProvider", () => ({
  CreditBalance: () => null,
}));
describe("private asset entry", () => {
  it("keeps the private runtime closed for a guest", () => {
    identity.status = "guest";
    window.history.replaceState({}, "", "/assets?tab=images#recent");
    render(
      <WorkspaceHost>
        <AssetsPage />
      </WorkspaceHost>,
    );
    expect(screen.queryByText("私有工作区")).not.toBeInTheDocument();
    expect(replace).toHaveBeenCalledWith("/login?returnTo=%2Fassets%3Ftab%3Dimages%23recent");
    window.history.replaceState({}, "", "/");
  });
  it("uses the existing runtime for verified formal authentication", () => {
    identity.status = "authorized";
    render(
      <WorkspaceHost>
        <AssetsPage />
      </WorkspaceHost>,
    );
    expect(screen.getByText("私有工作区")).toBeVisible();
    expect(
      screen.queryByRole("link", { name: "登录并查看作品" }),
    ).not.toBeInTheDocument();
  });
});
