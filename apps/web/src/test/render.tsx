import { QueryClient } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { ApiClient } from "../api/client";
import { App } from "../App";

/** Renders the whole app at `path` against a fake fetch. */
export function renderApp(path: string, fetchImpl: typeof fetch) {
  const client = new ApiClient("/api/v1", fetchImpl);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const utils = render(
    <MemoryRouter initialEntries={[path]}>
      <App queryClient={queryClient} client={client} />
    </MemoryRouter>,
  );
  return { ...utils, client, queryClient };
}
