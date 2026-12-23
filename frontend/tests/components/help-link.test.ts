import { render, screen } from "@testing-library/svelte";
import { expect, it, vi } from "vitest";

import App from "../../src/App.svelte";
import { jsonResponse, pathFromInput } from "./helpers";

it("the top bar links the workbench documentation, outside the app (#577)", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL) =>
      Promise.resolve(jsonResponse(200, pathFromInput(input) === "/api/provider-schemas" ? { providers: {} } : [])),
    ),
  );
  history.replaceState({}, "", "/");
  render(App);

  const help = await screen.findByRole("link", { name: "Help" });
  expect(help).toHaveAttribute("href", "https://anolishq.github.io/repos/anolis-workbench/");
  // The desktop shell opens only target="_blank" links in the system browser.
  expect(help).toHaveAttribute("target", "_blank");
  expect(help).toHaveAttribute("rel", "noopener noreferrer");
});
